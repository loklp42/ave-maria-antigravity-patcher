"use strict";

const childProcess = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const readline = require("readline");
const stream = require("stream");
const { promisify } = require("util");
const bootstrap = require("../core/bootstrap");
const pluginHost = require("../core/pluginHost");
const winIsolation = require("../services/winIsolation");
const proxyForwarding = require("../services/proxyForwarding");
const accountsStore = require("../services/accountsStore");
const schemeAndIpc = require("./schemeAndIpc");

let electronApp = null;
let electronSession = null;
try {
    const el = require("electron");
    electronApp = el.app || null;
    electronSession = el.session || null;
} catch {}

const LS_STARTUP_TIMEOUT_MS = 60000;
const RESTART_WINDOW_MS = 60000;
const MAX_RESTARTS = 3;
const RESTART_COOLDOWN_MS = 2000;
const MAX_STDERR_BUFFER = 100000;
const LS_RESTART_EXIT_CODE = 42;
const PORT_PATTERN = /listening on \w+ port at (\d+) for HTTP(S)?\b/i;
const AUTH_URL_PATTERN = /https:\/\/accounts\.google\.com\/o\/oauth2\/auth\S+/;
const OPEN_URL_PATTERN = /ANTIGRAVITY_OPEN_URL: (\S+)/;
const CRASH_TRIGGER_PHRASES = [
    "panic:",
    "fatal error:",
    "unexpected fault address",
    "runtime:",
    "running GoogleExitFunction",
    "panic serving",
];

let _hostDeps = {
    electron: null,
    authBootstrap: null,
    paths: null,
    utils: null,
    wsl: null,
    lsDefaults: null,
    loginShellEnvReads: null,
    externalUrl: null,
    lsBinary: "",
};

function bindLsHostDeps(next = {}) {
    _hostDeps = { ..._hostDeps, ...(next || {}) };
    if (next?.lsBinary) LS_BINARY_OVERRIDE = next.lsBinary;
}

let LS_BINARY_OVERRIDE = "";
let _lsProcess = null;
let _intentionalTermination = false;
let _lsStdinIsLiveness = false;
let _killLsPromise = null;
let _lastStartParams = null;
let _profileSwitchPromise = null;
let _profileSwitchTarget = "";
let _forceRootReload = false;
let _cachedShellEnv = null;
let _shellEnvPromise = null;
let _shellEnvReads = null;

const _profileServers = new Map();
const _inFlightProcs = new Map(); // proc -> stdinIsLiveness
const _startingPromises = new Map();
const _restartCounters = new Map();
const _profileGenerations = new Map();
const _profileQueues = new Map();
const _pendingRestartTimers = new Map();
const trustedSessions = new WeakSet();
let _poolBaseOptions = null;

function getLsBinaryPath() {
    if (LS_BINARY_OVERRIDE) return LS_BINARY_OVERRIDE;
    const isWin = process.platform === "win32";
    const binName = isWin ? "language_server.exe" : "language_server";
    const appRef = _hostDeps.electron?.app || electronApp;
    return appRef?.isPackaged && process.resourcesPath
        ? path.join(process.resourcesPath, "bin", binName)
        : process.env.CODEIUM_LANGUAGE_SERVER_BIN || path.join(__dirname, "../../..", "bin", binName);
}

function getShellEnvReader() {
    if (_hostDeps.loginShellEnvReads) return _hostDeps.loginShellEnvReads;
    return _shellEnvReads;
}

function setShellEnvReader(reader) {
    _shellEnvReads = reader;
}

/**
 * Replaces the patched authBootstrap helper directly in L3 lsPool.
 */
async function mintBootstrapTokenForInstance(port, csrfToken, authBootstrapOverride = null) {
    const ab = authBootstrapOverride || _hostDeps.authBootstrap || bootstrap.getService("authBootstrap");
    if (!ab || typeof ab.mintBootstrapTokenWithRetry !== "function") return undefined;
    const winOrigin = "https://127.0.0.1";
    const serverBaseUrl = port > 0 ? `${winOrigin}:${port}` : undefined;
    const token = csrfToken || undefined;
    if (!serverBaseUrl || !token) return undefined;
    return ab.mintBootstrapTokenWithRetry({
        serverBaseUrl,
        csrfToken: token,
        attemptTimeoutMs: ab.ACTIVE_LS_MINT_ATTEMPT_TIMEOUT_MS,
        maxWaitMs: ab.ACTIVE_LS_MINT_MAX_WAIT_MS,
        retryDelayMs: ab.ACTIVE_LS_MINT_RETRY_DELAY_MS,
    });
}

function normalizeProfileKey(raw) {
    const clean = String(raw || "").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
    return clean || "default";
}

function getProfileGeneration(key) {
    return _profileGenerations.get(key) || 0;
}

function cancelPendingRestart(key) {
    const pending = _pendingRestartTimers.get(key);
    if (pending) {
        _pendingRestartTimers.delete(key);
        try { pending.cancel(); } catch {}
    }
}

function bumpProfileGeneration(key) {
    const next = getProfileGeneration(key) + 1;
    _profileGenerations.set(key, next);
    cancelPendingRestart(key);
    return next;
}

function enqueueProfileOp(key, fn) {
    const prev = _profileQueues.get(key) || Promise.resolve();
    const next = prev.catch(() => {}).then(fn);
    const tail = next.catch(() => {});
    _profileQueues.set(key, tail);
    tail.finally(() => {
        if (_profileQueues.get(key) === tail) _profileQueues.delete(key);
    });
    return next;
}

function isServerEntryAlive(entry) {
    if (!entry || !entry.process || !entry.port) return false;
    const p = entry.process;
    return (p.exitCode ?? null) === null && (p.signalCode ?? null) === null && !p.killed;
}

function getActiveProfileKey() {
    const fn = _hostDeps.paths?.getActiveProfileName || schemeAndIpc.getActiveProfileName;
    return normalizeProfileKey(fn());
}

function configureLanguageServerPool(options = {}) {
    _poolBaseOptions = { ...(options || {}) };
    if (!_lastStartParams) {
        _lastStartParams = { port: 0, csrf: crypto.randomUUID(), options: _poolBaseOptions };
    } else {
        _lastStartParams.options = { ..._lastStartParams.options, ..._poolBaseOptions };
    }
}

function formatPoolEntryInfo(entry, extra = {}) {
    return {
        profileKey: entry.profileKey,
        port: entry.port,
        csrf: entry.csrf,
        baseUrl: `https://127.0.0.1:${entry.port}`,
        winUser: entry.winUser || "",
        geminiDir: entry.geminiDir || "",
        ...extra,
    };
}

function getProfileServerInfo(profileId) {
    const entry = _profileServers.get(normalizeProfileKey(profileId));
    return entry && isServerEntryAlive(entry) ? formatPoolEntryInfo(entry, { running: true }) : null;
}

function activateEntryInLsHost(entry, authBootstrapOverride) {
    const authBootstrap = authBootstrapOverride || _hostDeps.authBootstrap || bootstrap.getService("authBootstrap") || {};
    _lsProcess = entry.process;
    _lsStdinIsLiveness = entry.stdinIsLiveness;
    authBootstrap.setActiveLanguageServerAuth?.({ port: entry.port, csrfToken: entry.csrf });
}

function computeProxySig(proxy) {
    if (!proxy || typeof proxy !== "object") return "";
    const proto = String(proxy.protocol || "http").toLowerCase();
    const hp = String(proxy.hostPort || (proxy.host && proxy.port ? `${proxy.host}:${proxy.port}` : "") || "");
    return hp ? `${proto}://${hp}` : String(proxy.url || "");
}

function buildPoolEntry(profileKey, generation, handle, csrf, opts = {}) {
    return {
        profileKey,
        generation,
        process: handle.process,
        port: handle.port,
        csrf,
        exitPromise: handle.exitPromise,
        stdinIsLiveness: handle.stdinIsLiveness,
        intentionalStop: false,
        winUser: handle.winUser || opts.winUser || "",
        geminiDir: handle.geminiDir || opts.geminiDir || "",
        launchProxySig: typeof handle.launchProxySig === "string"
            ? handle.launchProxySig
            : computeProxySig(opts.resolvedProxy || null),
        startedAt: Date.now(),
        proxyRecovered: Boolean(opts.proxyRecovered),
    };
}

function resolveProfileIsolationMeta(profileKey, options = {}) {
    const pathsMod = _hostDeps.paths || schemeAndIpc;
    let winUser = typeof options.winUser === "string" ? options.winUser.trim() : "";
    let geminiDir = typeof options.geminiDir === "string" ? options.geminiDir.trim() : "";
    let isolated = profileKey !== "default" || Boolean(options.isolated || winUser || geminiDir);
    if (profileKey === "default" && !isolated && typeof pathsMod.isDefaultProfileIsolated === "function") {
        isolated = Boolean(pathsMod.isDefaultProfileIsolated());
    }
    if ((isolated || profileKey !== "default") && (!winUser || !geminiDir)) {
        try {
            const acc = accountsStore.getRawAccountById?.(profileKey) ?? accountsStore.getAccountById(profileKey);
            if (acc && (profileKey !== "default" || acc.isolated || (acc.isolationMode && acc.isolationMode !== "native"))) {
                if (!winUser && typeof acc.winUser === "string") winUser = acc.winUser.trim();
                if (!geminiDir && typeof acc.geminiDir === "string") geminiDir = acc.geminiDir.trim();
            }
        } catch {}
    }
    const profileArg = (profileKey !== "default" || isolated) ? profileKey : "";
    const useWinIsolation = Boolean(process.platform === "win32" && profileArg && winUser);
    const resolvedGeminiDir = profileArg
        ? (geminiDir || (useWinIsolation ? winIsolation.getIsolatedGeminiDir(profileArg) : pathsMod.getGeminiDirForProfile(profileArg)))
        : "";
    return { winUser, geminiDir, isolated, profileArg, useWinIsolation, resolvedGeminiDir };
}

function setActiveProfileServer(profileId) {
    const key = normalizeProfileKey(profileId);
    const entry = _profileServers.get(key);
    const setProf = _hostDeps.paths?.setActiveProfileName || schemeAndIpc.setActiveProfileName;
    setProf(key === "default" ? "" : key, false);
    if (entry && isServerEntryAlive(entry)) {
        activateEntryInLsHost(entry);
        return { ok: true, port: entry.port, csrf: entry.csrf, profileKey: key };
    }
    return { ok: false, profileKey: key };
}

function getRunningProfiles() {
    const out = [];
    for (const [key, entry] of _profileServers.entries()) {
        if (isServerEntryAlive(entry)) out.push(key);
    }
    return out;
}

function consumeForceRootReload() {
    const v = _forceRootReload;
    _forceRootReload = false;
    return v;
}

function getLsProcess() {
    return _lsProcess;
}

function clearLsProcess() {
    _lsProcess = null;
}

function setIntentionalTermination(value) {
    _intentionalTermination = value;
}

function extractOpenUrl(line) {
    const m = OPEN_URL_PATTERN.exec(line);
    if (!m || !URL.canParse(m[1])) return null;
    return /^https?:$/.test(new URL(m[1]).protocol) ? m[1] : null;
}

function extractCrashStackTrace(stderr) {
    const lines = String(stderr || "").split("\n");
    const crashLines = [];
    let foundTrigger = false;
    for (const line of lines) {
        if (CRASH_TRIGGER_PHRASES.some((phrase) => line.includes(phrase))) foundTrigger = true;
        if (foundTrigger) crashLines.push(line);
    }
    return crashLines.length > 0 ? crashLines.join("\n") : undefined;
}

function applyChromeDevtoolsMcpEnv(env) {
    const appRef = _hostDeps.electron?.app || electronApp;
    const base = appRef?.isPackaged
        ? path.join(process.resourcesPath, "app.asar.unpacked", "node_modules")
        : path.join(__dirname, "../../..", "node_modules");
    env["CHROME_DEVTOOLS_MCP_JS"] = path.join(base, "chrome-devtools-mcp", "build", "src", "bin", "chrome-devtools-mcp.js");
    env["CHROME_DEVTOOLS_MCP_NO_CONFIG_DISCOVERY"] = "1";
    env["CHROME_DEVTOOLS_MCP_NO_USAGE_STATISTICS"] = "1";
    env["CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS"] = "1";
}

function setupLocalCertTrustForSession(targetSession) {
    if (!targetSession || trustedSessions.has(targetSession)) return;
    trustedSessions.add(targetSession);
    targetSession.setCertificateVerifyProc((request, callback) => {
        if (request.hostname === "127.0.0.1" || request.hostname === "localhost") {
            callback(0);
        } else {
            callback(-3);
        }
    });
}

function setupLocalCertTrust() {
    const ses = _hostDeps.electron?.session?.defaultSession || electronSession?.defaultSession;
    setupLocalCertTrustForSession(ses);
}

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

async function killSingleProcess(proc, stdinIsLiveness) {
    if (!proc) return;
    if ((proc.exitCode ?? null) !== null || (proc.signalCode ?? null) !== null) return;
    const pid = proc.pid;
    const exitPromise = new Promise((resolve) => {
        proc.once("exit", () => resolve());
    });
    if (stdinIsLiveness && proc.stdin && !proc.stdin.destroyed) {
        try { proc.stdin.end(); } catch {}
        const graceful = await Promise.race([
            exitPromise.then(() => "exited"),
            sleep(process.platform === "win32" ? 2000 : 5000).then(() => "timeout"),
        ]);
        if (graceful === "exited") return;
    }
    if (process.platform === "win32" && pid !== undefined) {
        await promisify(childProcess.execFile)("taskkill", ["/pid", String(pid), "/T", "/F"], {
            timeout: 5000,
            windowsHide: true,
        }).catch(() => {
            try { proc.kill("SIGTERM"); } catch {}
        });
    } else {
        try { proc.kill("SIGTERM"); } catch {}
    }
    const result = await Promise.race([
        exitPromise.then(() => "exited"),
        sleep(5000).then(() => "timeout"),
    ]);
    if (result === "timeout" && pid !== undefined) {
        console.warn(`Language server (PID ${pid}) did not exit gracefully within 5s. Sending SIGKILL.`);
        try { process.kill(pid, "SIGKILL"); } catch {}
    }
}

async function startLanguageServer(port, csrf, options = {}) {
    const isWindows = process.platform === "win32";
    const { headless, hostBridgeUrl, hostBridgeToken, wsl, profileId } = options;
    const pathsMod = _hostDeps.paths || schemeAndIpc;
    const authBootstrap = _hostDeps.authBootstrap || bootstrap.getService("authBootstrap") || {};
    const appRef = _hostDeps.electron?.app || electronApp;
    const profileKey = normalizeProfileKey(profileId !== undefined ? profileId : pathsMod.getActiveProfileName());
    const {
        winUser: resolvedWinUser,
        profileArg,
        useWinIsolation,
        resolvedGeminiDir,
    } = resolveProfileIsolationMeta(profileKey, options);
    const isForActive = profileKey === getActiveProfileKey();

    let launchProxy = null;
    if (options.resolvedProxy !== undefined) {
        launchProxy = options.resolvedProxy || null;
    } else if (useWinIsolation || isWindows) {
        try {
            launchProxy = await proxyForwarding.resolveExternalProxy({ force: false });
        } catch {}
    }
    const launchProxySig = computeProxySig(launchProxy);

    const shellReader = getShellEnvReader();
    if (_cachedShellEnv === null && !_shellEnvPromise) {
        _shellEnvPromise = (shellReader ? Promise.resolve(shellReader.take()).catch(() => ({})) : Promise.resolve({}))
            .then((env) => {
                _cachedShellEnv = env || {};
                return _cachedShellEnv;
            })
            .finally(() => {
                _shellEnvPromise = null;
            });
    }
    const sesRef = _hostDeps.electron?.session || electronSession;
    const [loginShellEnv, wslEnvExports] = await Promise.all([
        _cachedShellEnv !== null ? Promise.resolve(_cachedShellEnv) : _shellEnvPromise,
        wsl && !useWinIsolation && typeof _hostDeps.wsl?.resolveWslServerEnvironment === "function"
            ? Promise.resolve(_hostDeps.wsl.resolveWslServerEnvironment({
                distro: wsl.distro,
                hostEnv: process.env,
                loadDistroLoginEnv: _hostDeps.wsl.loadWslLoginShellEnv,
                resolveSystemProxy: typeof sesRef?.defaultSession?.resolveProxy === "function"
                    ? (url) => sesRef.defaultSession.resolveProxy(url)
                    : undefined,
            })).catch(() => "")
            : Promise.resolve(""),
    ]);
    if (_intentionalTermination) {
        throw new Error("Language server startup aborted during shutdown");
    }

    const lsBinary = getLsBinaryPath();
    return new Promise((resolve, reject) => {
        let logStreamEnded = false;
        let logStreamBroken = false;
        const logStream = fs.createWriteStream(pathsMod.getLsLogPath(profileArg), { flags: "w" });
        logStream.on("error", (err) => {
            logStreamBroken = true;
            console.warn(`[LS] Log stream error [${profileKey}]:`, err?.message || err);
            try { logStream.destroy?.(); } catch {}
        });
        const closeLogStream = () => {
            if (!logStreamEnded) {
                logStreamEnded = true;
                if (!logStreamBroken) {
                    try { logStream.end(); } catch {}
                }
            }
        };
        if (isForActive) {
            authBootstrap.setActiveLanguageServerAuth?.({ csrfToken: csrf });
        }
        const args = [
            ...(_hostDeps.lsDefaults?.baseLsArgs?.({
                ideVersion: appRef?.getVersion?.() || "0.0.0",
                httpsServerPort: port,
                appDataDir: pathsMod.getAppDataDirName(profileArg),
                overrideIdeName: pathsMod.getOverrideIdeName(),
            }) || []),
            "--enable_sidecars",
        ];
        if (profileArg && resolvedGeminiDir) {
            try { fs.mkdirSync(resolvedGeminiDir, isWindows ? { recursive: true } : { recursive: true, mode: 0o700 }); } catch {}
            args.push(`--gemini_dir=${resolvedGeminiDir}`);
        }
        const hasHostBridgeToken = Boolean(hostBridgeUrl && hostBridgeToken);
        if (hasHostBridgeToken) {
            args.push(`--host_bridge_url=${hostBridgeUrl}`, "--read_host_bridge_token_from_stdin");
        }
        if (headless) args.push("--headless");

        let spawnCmd = lsBinary;
        let spawnArgs = args;
        const wslExportsVar = _hostDeps.wsl?.WSL_ENV_EXPORTS_VAR || "";
        if (wsl && !useWinIsolation && _hostDeps.wsl) {
            args.push("--exit_on_stdin_close");
            spawnCmd = _hostDeps.wsl.WSL_EXE;
            const wslBootstrap = wslEnvExports && wslExportsVar
                ? `eval "$${wslExportsVar}"; unset ${wslExportsVar}; ANTIGRAVITY_VSCODE_HOST=1 exec "${wsl.binaryPath}" "$@"`
                : `ANTIGRAVITY_VSCODE_HOST=1 exec "${wsl.binaryPath}" "$@"`;
            spawnArgs = _hostDeps.wsl.wslShellArgs(wsl.distro, wslBootstrap, args);
        }
        const env = { ...process.env, ...loginShellEnv };
        if (wslExportsVar) delete env[wslExportsVar];
        if (!useWinIsolation && launchProxy) {
            proxyForwarding.applyProxyEnv(env, launchProxy);
        }
        env["ANTIGRAVITY_SERVER_CSRF_TOKEN"] = csrf;
        env["AGY_REQUIRE_AUTHENTICATED_UI_BOOTSTRAP"] = "1";
        if (!isWindows && profileArg && resolvedGeminiDir) {
            const xdgBase = path.join(resolvedGeminiDir, ".xdg");
            for (const [k, sub] of [["XDG_CONFIG_HOME", "config"], ["XDG_DATA_HOME", "data"], ["XDG_CACHE_HOME", "cache"], ["XDG_STATE_HOME", "state"]]) {
                const dir = path.join(xdgBase, sub);
                try { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); } catch {}
                env[k] = dir;
            }
        }
        if (wsl && !useWinIsolation) {
            authBootstrap.appendWslAuthEnvForwarding?.(env);
            if (wslEnvExports && wslExportsVar) {
                env[wslExportsVar] = wslEnvExports;
                authBootstrap.appendWslAuthEnvForwarding?.(env, `${wslExportsVar}/u`);
            }
        }
        if (appRef?.commandLine?.hasSwitch?.("remote-debugging-port")) {
            env["AGY_BROWSER_ACTIVE_PORT_FILE"] = pathsMod.getActivePortFilePath();
        } else {
            delete env["AGY_BROWSER_ACTIVE_PORT_FILE"];
            delete env["AGY_BROWSER_WS_URL"];
        }
        if (!useWinIsolation) _hostDeps.utils?.setupNodeWrapper?.(env);
        applyChromeDevtoolsMcpEnv(env);

        const stdinPayload = hasHostBridgeToken && hostBridgeToken ? `${hostBridgeToken}\n\n` : "";
        const redactFn = authBootstrap.redactSensitiveArgsForLog || ((a) => a);
        let proc;
        try {
            if (useWinIsolation) {
                console.log(`Spawning [${profileKey}] isolated as Windows user "${resolvedWinUser}": ${lsBinary} ${redactFn(args).join(" ")}`);
                proc = winIsolation.spawnIsolatedLanguageServer({
                    accountId: profileKey,
                    winUser: resolvedWinUser,
                    binaryPath: lsBinary,
                    args,
                    env,
                    proxy: launchProxy,
                    stdinPayload,
                });
            } else {
                console.log(`Spawning [${profileKey}]: ${spawnCmd} ${redactFn(spawnArgs).join(" ")}`);
                proc = childProcess.spawn(spawnCmd, spawnArgs, { stdio: ["pipe", "pipe", "pipe"], env });
            }
        } catch (spawnErr) {
            closeLogStream();
            reject(spawnErr);
            return;
        }
        const stdinIsLiveness = Boolean((wsl && !useWinIsolation) || useWinIsolation);
        _inFlightProcs.set(proc, stdinIsLiveness);
        if (isForActive) {
            _lsProcess = proc;
            _lsStdinIsLiveness = stdinIsLiveness;
        }
        proc.stdin?.on?.("error", () => {});
        proc.stdout?.on?.("error", () => {});
        proc.stderr?.on?.("error", () => {});
        if (!useWinIsolation) {
            if (hasHostBridgeToken && hostBridgeToken) {
                if (wsl) proc.stdin?.write?.(`${hostBridgeToken}\n`);
                else if (headless) proc.stdin?.write?.(`${hostBridgeToken}\n\n`);
                else proc.stdin?.end?.(`${hostBridgeToken}\n\n`);
            } else if (!headless && !wsl) {
                proc.stdin?.end?.();
            }
        }
        const combined = new stream.PassThrough();
        combined.on("error", () => {});
        proc.stdout?.pipe(combined, { end: false });
        proc.stderr?.pipe(combined, { end: false });
        const stderrChunks = [];
        let stderrLength = 0;
        proc.stderr?.on("data", (data) => {
            const str = data.toString();
            stderrChunks.push(str);
            stderrLength += str.length;
            while (stderrChunks.length > 0 && stderrLength > MAX_STDERR_BUFFER) {
                stderrLength -= stderrChunks.shift().length;
            }
        });
        let resolved = false;
        let settledExit = false;
        const timer = setTimeout(() => {
            if (!resolved) {
                resolved = true;
                try { void killSingleProcess(proc, stdinIsLiveness); } catch {}
                reject(new Error(`Timeout: language server did not report its port within ${LS_STARTUP_TIMEOUT_MS / 1000}s`));
            }
        }, LS_STARTUP_TIMEOUT_MS);

        const rl = readline.createInterface({ input: combined, crlfDelay: Infinity });
        rl.on("error", () => {});
        rl.on("close", () => closeLogStream());
        rl.on("line", (line) => {
            if (!logStreamEnded && !logStreamBroken) {
                try { logStream.write(line + "\n"); } catch {}
            }
            if (!resolved) {
                const m = PORT_PATTERN.exec(line);
                if (m) {
                    resolved = true;
                    _inFlightProcs.delete(proc);
                    clearTimeout(timer);
                    const actualPort = parseInt(m[1], 10);
                    if (profileKey === getActiveProfileKey()) {
                        authBootstrap.setActiveLanguageServerAuth?.({ port: actualPort, csrfToken: csrf });
                    }
                    resolve({
                        port: actualPort,
                        process: proc,
                        exitPromise,
                        profileKey,
                        stdinIsLiveness,
                        winUser: resolvedWinUser,
                        geminiDir: resolvedGeminiDir,
                        launchProxySig,
                    });
                }
            }
            const authMatch = AUTH_URL_PATTERN.exec(line);
            if (authMatch) {
                const safeAuthUrl = authBootstrap.redactUrlTokens ? authBootstrap.redactUrlTokens(authMatch[0]) : authMatch[0];
                console.log("\n" + "=".repeat(60));
                console.log("  Please visit the following URL to authorize.");
                console.log("  After authorizing, paste the authorization code below.");
                console.log(`  ${safeAuthUrl}`);
                console.log("=".repeat(60) + "\n");
            }
            const openUrl = extractOpenUrl(line);
            if (openUrl) {
                const safeLog = authBootstrap.redactUrlTokens ? authBootstrap.redactUrlTokens(openUrl) : openUrl;
                let parsed = null;
                try { parsed = new URL(openUrl); } catch {}
                const isGoogleOAuth = Boolean(parsed && parsed.protocol === "https:" && /(?:^|\.)accounts\.google\.com$/i.test(parsed.hostname));
                if (!parsed || (useWinIsolation && !isGoogleOAuth)) {
                    console.warn(`[Isolation] Blocked non-OAuth openExternal from isolated LS [${profileKey}]: ${safeLog}`);
                } else {
                    console.log(`Opening URL requested by the language server: ${safeLog}`);
                    if (isGoogleOAuth) {
                        const tm = bootstrap.getService("tabManager");
                        try { tm?.recordOAuthInitiator?.(profileKey, openUrl); } catch {}
                    }
                    void _hostDeps.externalUrl?.openExternalSafely?.(openUrl, "unconfirmed");
                }
            }
        });
        const exitPromise = new Promise((exitResolve) => {
            const cleanupProcResources = () => {
                _inFlightProcs.delete(proc);
                if (_lsProcess === proc) clearLsProcess();
                const pooled = _profileServers.get(profileKey);
                if (pooled && pooled.process === proc) _profileServers.delete(profileKey);
                try { rl.close(); } catch {}
                closeLogStream();
            };
            proc.on("error", (err) => {
                cleanupProcResources();
                clearTimeout(timer);
                if (!resolved) {
                    resolved = true;
                    reject(new Error(`Failed to spawn language server (${spawnCmd}): ${err?.message || err}`));
                }
                if (!settledExit) {
                    settledExit = true;
                    exitResolve({ code: null, signal: null, error: err, crashStackTrace: undefined });
                }
            });
            proc.on("exit", (code, signal) => {
                cleanupProcResources();
                const crashStackTrace = extractCrashStackTrace(stderrChunks.join(""));
                if (!resolved) {
                    resolved = true;
                    clearTimeout(timer);
                    reject(new Error(`Language server exited unexpectedly (code=${code}, signal=${signal})`));
                }
                if (!settledExit) {
                    settledExit = true;
                    exitResolve({ code, signal, crashStackTrace });
                }
            });
        });
    });
}

function monitorLsCrashInternal(entry, port, csrf, options) {
    const profileKey = entry.profileKey || "default";
    const myGen = entry.generation ?? getProfileGeneration(profileKey);
    const authBootstrap = _hostDeps.authBootstrap || bootstrap.getService("authBootstrap") || {};
    void entry.exitPromise.then(async (exitInfo) => {
        const pooled = _profileServers.get(profileKey);
        if (pooled === entry) _profileServers.delete(profileKey);
        if (entry.intentionalStop || _intentionalTermination || getProfileGeneration(profileKey) !== myGen) {
            return;
        }
        const isStillActive = profileKey === getActiveProfileKey();
        if (isStillActive) {
            clearLsProcess();
            authBootstrap.setActiveLanguageServerAuth?.({ port: 0 });
            options.onExited?.();
        }
        options.onInstanceExited?.(profileKey, exitInfo);
        const { code, signal, crashStackTrace } = exitInfo;
        const isSelfRestart = code === LS_RESTART_EXIT_CODE && !signal;
        if (isSelfRestart) {
            console.log(`Language server [${profileKey}] exited for restart (code ${LS_RESTART_EXIT_CODE}). Restarting…`);
        } else {
            const summary = signal ? `killed by signal ${signal}` : `exited with code ${code}`;
            console.error(`\nLanguage server [${profileKey}] crashed: ${summary}`);
            if (crashStackTrace) {
                console.error("--- Crash Stack Trace ---");
                console.error(crashStackTrace);
                console.error("--- End Crash Stack trace ---");
            }
            const counter = _restartCounters.get(profileKey) || { count: 0, lastTime: 0 };
            const now = Date.now();
            if (now - counter.lastTime > RESTART_WINDOW_MS) counter.count = 0;
            counter.lastTime = now;
            if (counter.count >= MAX_RESTARTS) {
                console.error(`Language server [${profileKey}] crashed ${MAX_RESTARTS} times in a row. Giving up.`);
                if (isStillActive) authBootstrap.setActiveLanguageServerAuth?.({ port: 0, csrfToken: "" });
                options.onInstanceExited?.(profileKey, { ...exitInfo, permanentFailure: true });
                return;
            }
            counter.count++;
            _restartCounters.set(profileKey, counter);
            console.log(`Attempting restart [${profileKey}] ${counter.count}/${MAX_RESTARTS} in ${RESTART_COOLDOWN_MS / 1000}s...`);
            const cancelled = await new Promise((resolveSleep) => {
                cancelPendingRestart(profileKey);
                const timer = setTimeout(() => {
                    if (_pendingRestartTimers.get(profileKey)?.timer === timer) _pendingRestartTimers.delete(profileKey);
                    resolveSleep(false);
                }, RESTART_COOLDOWN_MS);
                _pendingRestartTimers.set(profileKey, {
                    timer,
                    cancel: () => { clearTimeout(timer); resolveSleep(true); },
                });
            });
            if (cancelled) return;
        }
        if (_intentionalTermination || entry.intentionalStop || getProfileGeneration(profileKey) !== myGen) return;
        await enqueueProfileOp(profileKey, async () => {
            if (_intentionalTermination || entry.intentionalStop || getProfileGeneration(profileKey) !== myGen || _profileServers.has(profileKey)) return;
            try {
                const nextCsrf = crypto.randomUUID();
                const spawnOpts = {
                    ...options,
                    profileId: profileKey,
                    winUser: entry.winUser || options.winUser || "",
                    geminiDir: entry.geminiDir || options.geminiDir || "",
                };
                const newHandle = await startLanguageServer(port, nextCsrf, spawnOpts);
                if (_intentionalTermination || entry.intentionalStop || getProfileGeneration(profileKey) !== myGen) {
                    await killSingleProcess(newHandle.process, newHandle.stdinIsLiveness).catch(() => {});
                    return;
                }
                const newEntry = buildPoolEntry(profileKey, myGen, newHandle, nextCsrf, spawnOpts);
                _profileServers.set(profileKey, newEntry);
                if (profileKey === getActiveProfileKey()) {
                    activateEntryInLsHost(newEntry, authBootstrap);
                    spawnOpts.onPortChanged?.(newEntry.port);
                }
                spawnOpts.onInstancePortChanged?.(profileKey, newEntry.port, nextCsrf);
                monitorLsCrashInternal(newEntry, port, nextCsrf, spawnOpts);
            } catch (err) {
                if (!_intentionalTermination) console.error(`Failed to restart language server [${profileKey}]: ${err.message}`);
                if (profileKey === getActiveProfileKey()) {
                    authBootstrap.setActiveLanguageServerAuth?.({ port: 0, csrfToken: "" });
                }
                if (!_intentionalTermination && !entry.intentionalStop && getProfileGeneration(profileKey) === myGen) {
                    options.onInstanceExited?.(profileKey, {
                        code: null,
                        signal: null,
                        permanentFailure: true,
                        error: err?.message || String(err),
                    });
                }
            }
        });
    });
}

async function startAndMonitorLanguageServer(port, csrf, options = {}) {
    _lastStartParams = { port, csrf, options };
    setIntentionalTermination(false);
    const pathsMod = _hostDeps.paths || schemeAndIpc;
    const authBootstrap = _hostDeps.authBootstrap || bootstrap.getService("authBootstrap") || {};
    const profileKey = normalizeProfileKey(options.profileId !== undefined ? options.profileId : pathsMod.getActiveProfileName());
    const gen = bumpProfileGeneration(profileKey);
    const handle = await startLanguageServer(port, csrf, { ...options, profileId: profileKey });
    const entry = buildPoolEntry(profileKey, gen, handle, csrf, options);
    _profileServers.set(profileKey, entry);
    _restartCounters.set(profileKey, { count: 0, lastTime: 0 });
    if (profileKey === getActiveProfileKey()) {
        activateEntryInLsHost(entry, authBootstrap);
        options.onPortChanged?.(entry.port);
    }
    monitorLsCrashInternal(entry, port, csrf, options);
    return handle;
}

async function switchActiveProfileInPlace(targetProfileId) {
    const requestedProfile = String(targetProfileId ?? "").trim().toLowerCase();
    if (!requestedProfile || !/^[a-z0-9_-]+$/.test(requestedProfile)) throw new Error("invalid_profile_id");
    if (!_lastStartParams) throw new Error("Language server has not started yet");
    const targetKey = normalizeProfileKey(requestedProfile);
    while (_profileSwitchPromise) {
        if (_profileSwitchTarget === targetKey) return _profileSwitchPromise;
        try { await _profileSwitchPromise; } catch {}
    }
    const pathsMod = _hostDeps.paths || schemeAndIpc;
    const authBootstrap = _hostDeps.authBootstrap || bootstrap.getService("authBootstrap") || {};
    _profileSwitchTarget = targetKey;
    const gen = bumpProfileGeneration(targetKey);
    let switchPromise;
    switchPromise = enqueueProfileOp(targetKey, async () => {
        if (_intentionalTermination || getProfileGeneration(targetKey) !== gen || _profileSwitchTarget !== targetKey) {
            throw new Error("Profile switch superseded");
        }
        const prevKey = getActiveProfileKey();
        const existing = _profileServers.get(targetKey);
        if (targetKey === prevKey && isServerEntryAlive(existing)) {
            return { ok: true, same: true, profile: targetKey, port: existing.port, reused: true };
        }
        if (isServerEntryAlive(existing)) {
            pathsMod.setActiveProfileName(targetKey === "default" ? "" : targetKey, true);
            activateEntryInLsHost(existing, authBootstrap);
            _forceRootReload = true;
            _lastStartParams.options?.onPortChanged?.(existing.port);
            return { ok: true, profile: targetKey, port: existing.port, reused: true };
        }
        const meta = resolveProfileIsolationMeta(targetKey);
        if (meta.profileArg && meta.resolvedGeminiDir) {
            try { fs.mkdirSync(meta.resolvedGeminiDir, process.platform === "win32" ? { recursive: true } : { recursive: true, mode: 0o700 }); } catch {}
        }
        const spawnOptions = {
            ..._lastStartParams.options,
            profileId: targetKey,
            winUser: meta.winUser,
            geminiDir: meta.geminiDir,
            isolated: meta.isolated,
        };
        const freshCsrf = crypto.randomUUID();
        const handle = await startLanguageServer(0, freshCsrf, spawnOptions);
        if (_intentionalTermination || getProfileGeneration(targetKey) !== gen) {
            await killSingleProcess(handle.process, handle.stdinIsLiveness).catch(() => {});
            throw new Error("Profile switch superseded");
        }
        const entry = buildPoolEntry(targetKey, gen, handle, freshCsrf, spawnOptions);
        _profileServers.set(targetKey, entry);
        pathsMod.setActiveProfileName(meta.profileArg, true);
        activateEntryInLsHost(entry, authBootstrap);
        _restartCounters.set(targetKey, { count: 0, lastTime: 0 });
        _forceRootReload = true;
        monitorLsCrashInternal(entry, 0, entry.csrf, spawnOptions);
        spawnOptions.onPortChanged?.(entry.port);
        return { ok: true, profile: targetKey, port: entry.port, reused: false };
    }).finally(() => {
        if (_profileSwitchPromise === switchPromise) {
            _profileSwitchPromise = null;
            _profileSwitchTarget = "";
        }
    });
    _profileSwitchPromise = switchPromise;
    return switchPromise;
}

async function ensureProfileServer(profileId, extraOptions = {}) {
    const profileKey = normalizeProfileKey(profileId);
    const existing = _profileServers.get(profileKey);
    const authBootstrap = _hostDeps.authBootstrap || bootstrap.getService("authBootstrap") || {};
    if (!_profileQueues.has(profileKey) && isServerEntryAlive(existing)) {
        return formatPoolEntryInfo(existing, { ok: true, reused: true });
    }
    const pending = _startingPromises.get(profileKey);
    if (pending && pending._gen === getProfileGeneration(profileKey)) return pending;
    const startGen = bumpProfileGeneration(profileKey);
    const startPromise = enqueueProfileOp(profileKey, async () => {
        const queuedExisting = _profileServers.get(profileKey);
        if (isServerEntryAlive(queuedExisting)) {
            return formatPoolEntryInfo(queuedExisting, { ok: true, reused: true });
        }
        if (_intentionalTermination || getProfileGeneration(profileKey) !== startGen) {
            throw new Error(`Language server startup superseded for [${profileKey}]`);
        }
        setIntentionalTermination(false);
        const baseOpts = _poolBaseOptions || _lastStartParams?.options || {};
        const csrf = crypto.randomUUID();
        const mergedOptions = { ...baseOpts, ...extraOptions, profileId: profileKey };
        const targetPort = profileKey === "default" && Number(process.env.JETSKI_LS_PORT) > 0
            ? Number(process.env.JETSKI_LS_PORT)
            : 0;
        const handle = await startLanguageServer(targetPort, csrf, mergedOptions);
        if (_intentionalTermination || getProfileGeneration(profileKey) !== startGen) {
            await killSingleProcess(handle.process, handle.stdinIsLiveness).catch(() => {});
            throw new Error(`Language server startup superseded for [${profileKey}]`);
        }
        const entry = buildPoolEntry(profileKey, startGen, handle, csrf, mergedOptions);
        _profileServers.set(profileKey, entry);
        _restartCounters.set(profileKey, { count: 0, lastTime: 0 });
        if (profileKey === getActiveProfileKey()) {
            activateEntryInLsHost(entry, authBootstrap);
        }
        setupLocalCertTrust();
        monitorLsCrashInternal(entry, 0, csrf, mergedOptions);
        mergedOptions.onInstancePortChanged?.(profileKey, entry.port, csrf);
        return formatPoolEntryInfo(entry, { ok: true, reused: false });
    }).finally(() => {
        if (_startingPromises.get(profileKey) === startPromise) _startingPromises.delete(profileKey);
    });
    startPromise._gen = startGen;
    _startingPromises.set(profileKey, startPromise);
    return startPromise;
}

async function stopProfileServer(profileId, opts = {}) {
    const targetKey = normalizeProfileKey(profileId);
    if (!opts.allowActive && targetKey === getActiveProfileKey()) {
        return { ok: false, error: "cannot_stop_active" };
    }
    bumpProfileGeneration(targetKey);
    const current = _profileServers.get(targetKey);
    if (current) current.intentionalStop = true;
    return enqueueProfileOp(targetKey, async () => {
        const entry = _profileServers.get(targetKey);
        if (!entry) return { ok: true, stopped: false };
        entry.intentionalStop = true;
        _profileServers.delete(targetKey);
        await killSingleProcess(entry.process, entry.stdinIsLiveness);
        return { ok: true, stopped: true };
    });
}

async function killLanguageServer() {
    setIntentionalTermination(true);
    for (const key of [..._pendingRestartTimers.keys()]) bumpProfileGeneration(key);
    for (const key of [..._profileGenerations.keys()]) bumpProfileGeneration(key);
    if (_killLsPromise) return _killLsPromise;
    const authBootstrap = _hostDeps.authBootstrap || bootstrap.getService("authBootstrap") || {};
    _killLsPromise = (async () => {
        const targets = new Map();
        for (const entry of _profileServers.values()) {
            entry.intentionalStop = true;
            if (entry.process) targets.set(entry.process, entry.stdinIsLiveness);
        }
        _profileServers.clear();
        for (const [inFlightProc, liveness] of _inFlightProcs.entries()) {
            if (inFlightProc && !targets.has(inFlightProc)) targets.set(inFlightProc, liveness);
        }
        _inFlightProcs.clear();
        const activeProc = getLsProcess();
        if (activeProc && !targets.has(activeProc)) targets.set(activeProc, _lsStdinIsLiveness);
        try {
            if (targets.size > 0) {
                console.log(`Shutting down ${targets.size} language server instance(s)…`);
                await Promise.all(Array.from(targets.entries()).map(([proc, liveness]) => killSingleProcess(proc, liveness)));
            }
        } finally {
            clearLsProcess();
        }
    })().finally(() => {
        clearLsProcess();
        authBootstrap.setActiveLanguageServerAuth?.({ port: 0, csrfToken: "" });
        _killLsPromise = null;
    });
    return _killLsPromise;
}

async function syncProfileProxyIfNeeded(profileId, resolvedProxy = null, opts = {}) {
    const profileKey = normalizeProfileKey(profileId);
    let proxyObj = resolvedProxy;
    if (!proxyObj) {
        try {
            proxyObj = await proxyForwarding.resolveExternalProxy({ force: Boolean(opts.force) });
        } catch {}
    }
    const nextSig = computeProxySig(proxyObj);
    if (!nextSig) return { ok: false, reason: "no_proxy" };

    const curEntry = _profileServers.get(profileKey);
    if (!isServerEntryAlive(curEntry)) return { ok: false, reason: "not_running" };
    if (curEntry.launchProxySig === nextSig) return { ok: true, unchanged: true };

    let acc = null;
    try {
        acc = accountsStore.getAccountById?.(profileKey) || null;
        if ((acc?.activeAgentCount || 0) > 0) return { ok: false, reason: "agent_busy" };
        if (acc?.isLiveQuota && !opts.restartLiveQuota) return { ok: false, reason: "already_live" };
    } catch {}

    const unauthenticated = !acc?.isLiveQuota;
    const coldRecoveryEligible = curEntry.launchProxySig === "" && (unauthenticated || (Date.now() - (curEntry.startedAt || 0)) < 180_000) && (unauthenticated || !curEntry.proxyRecovered);
    const explicitUpgrade = Boolean(opts.forceOnChange) && (unauthenticated || !curEntry.proxyRecovered);
    if (!coldRecoveryEligible && !explicitUpgrade) {
        return { ok: false, reason: "not_eligible" };
    }

    return enqueueProfileOp(profileKey, async () => {
        const entry = _profileServers.get(profileKey);
        if (_intentionalTermination || !isServerEntryAlive(entry)) return { ok: false, reason: "not_running" };
        if (entry.launchProxySig === nextSig) return { ok: true, unchanged: true };
        const baseOpts = _poolBaseOptions || _lastStartParams?.options || {};
        const mergedOpts = {
            ...baseOpts,
            profileId: profileKey,
            winUser: entry.winUser || "",
            geminiDir: entry.geminiDir || "",
            resolvedProxy: proxyObj,
            proxyRecovered: true,
        };
        const prevProc = entry.process;
        const prevLiveness = entry.stdinIsLiveness;
        entry.intentionalStop = true;
        _profileServers.delete(profileKey);
        const nextGen = bumpProfileGeneration(profileKey);
        await killSingleProcess(prevProc, prevLiveness).catch(() => {});
        if (_intentionalTermination || getProfileGeneration(profileKey) !== nextGen) {
            return { ok: false, reason: "superseded" };
        }
        const nextCsrf = crypto.randomUUID();
        const targetPort = profileKey === "default" && Number(process.env.JETSKI_LS_PORT) > 0
            ? Number(process.env.JETSKI_LS_PORT)
            : 0;
        const handle = await startLanguageServer(targetPort, nextCsrf, mergedOpts);
        if (_intentionalTermination || getProfileGeneration(profileKey) !== nextGen) {
            await killSingleProcess(handle.process, handle.stdinIsLiveness).catch(() => {});
            return { ok: false, reason: "superseded" };
        }
        const authBootstrap = _hostDeps.authBootstrap || bootstrap.getService("authBootstrap") || {};
        const newEntry = buildPoolEntry(profileKey, nextGen, handle, nextCsrf, mergedOpts);
        _profileServers.set(profileKey, newEntry);
        _restartCounters.set(profileKey, { count: 0, lastTime: 0 });
        if (profileKey === getActiveProfileKey()) {
            activateEntryInLsHost(newEntry, authBootstrap);
            mergedOpts.onPortChanged?.(newEntry.port);
        }
        monitorLsCrashInternal(newEntry, 0, nextCsrf, mergedOpts);
        mergedOpts.onInstancePortChanged?.(profileKey, newEntry.port, nextCsrf);
        return { ok: true, restarted: true, port: newEntry.port, proxySig: nextSig };
    });
}

function updateProfileServerWinUser(profileId, winUser) {
    const key = normalizeProfileKey(profileId);
    const entry = _profileServers.get(key);
    if (entry) entry.winUser = String(winUser || "");
}

const lsExports = {
    configureLanguageServerPool,
    ensureProfileServer,
    getProfileServerInfo,
    setActiveProfileServer,
    switchActiveProfileInPlace,
    stopProfileServer,
    getRunningProfiles,
    syncProfileProxyIfNeeded,
    consumeForceRootReload,
    setupLocalCertTrustForSession,
    mintBootstrapTokenForInstance,
    getLsProcess,
    clearLsProcess,
    setIntentionalTermination,
    startLanguageServer,
    startAndMonitorLanguageServer,
    killLanguageServer,
    setupLocalCertTrust,
};

const lsPoolApi = {
    bindLsHostDeps,
    setShellEnvReader,
    updateProfileServerWinUser,
    killSingleProcess,
    extractCrashStackTrace,
    extractOpenUrl,
    ...lsExports,
    lsExports,
};

bootstrap.registerService("lsPool", lsPoolApi);
bootstrap.registerService("isAllowedLsOrigin", (portStr) => {
    const running = getRunningProfiles();
    if (running.some((id) => String(getProfileServerInfo(id)?.port || "") === String(portStr))) return true;
    const ab = _hostDeps.authBootstrap || bootstrap.getService("authBootstrap");
    if (ab && typeof ab.getActiveLsPort === "function" && String(ab.getActiveLsPort() || "") === String(portStr)) {
        return true;
    }
    return false;
});

module.exports = lsPoolApi;
