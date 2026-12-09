"use strict";

const fs = require("fs");
const net = require("net");
const path = require("path");
const { execFile, execFileSync } = require("child_process");
const { mergeNoProxyList, buildProxyEnv } = require("../core/netSecurity");
const bootstrap = require("../core/bootstrap");

let electronSession = null;
try {
    electronSession = require("electron").session || null;
} catch {}

const PROXY_CACHE_TTL_MS = 15000;
const PROXY_NULL_CACHE_TTL_MS = 2000;
const PROXY_PROBE_TIMEOUT_MS = 1200;
const INTERNET_SETTINGS_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings";
const USER_ENV_KEY = "HKCU\\Environment";
const SUPPORTED_PROXY_PROTOCOLS = new Set(["http", "https", "socks5", "socks4"]);

let _proxyCache = { value: null, ts: 0, resolved: false };
let _proxyRefreshPromise = null;
let _regProxySettingsCache = { ts: 0, value: null, resolved: false };
let _regProxySettingsInFlight = null;
let _hkcuEnvCache = { ts: 0, agLsProxy: "" };

function isLoopbackHost(host) {
    const h = String(host || "").trim().toLowerCase().replace(/^\[|\]$/g, "");
    return h === "127.0.0.1" || h === "localhost" || h === "::1" || h === "0:0:0:0:0:0:0:1";
}

function buildCanonicalProxyUrl(protocol, host, port, username = "", password = "", redact = false) {
    const cleanHost = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
    let authPart = "";
    if (username || password) {
        if (redact) {
            authPart = "***@";
        } else {
            const u = encodeURIComponent(username);
            const p = encodeURIComponent(password);
            authPart = password ? `${u}:${p}@` : `${u}@`;
        }
    }
    return `${protocol}://${authPart}${cleanHost}:${port}`;
}

function makeProxyDescriptor(protocol, host, port, username = "", password = "", source = "") {
    const proto = String(protocol || "http").trim().toLowerCase();
    if (!SUPPORTED_PROXY_PROTOCOLS.has(proto)) return null;
    const hRaw = String(host || "").trim().toLowerCase();
    const hUnwrapped = hRaw.replace(/^\[|\]$/g, "");
    const p = Number(port);
    if (!hUnwrapped || hUnwrapped.length > 253 || !Number.isInteger(p) || p < 1 || p > 65535) return null;
    const validDomainOrIp = /^[a-z0-9.-]{1,253}$/.test(hUnwrapped) || /^[0-9a-f:]{2,45}$/i.test(hUnwrapped);
    if (!validDomainOrIp) return null;
    const hostPort = `${hUnwrapped.includes(":") ? `[${hUnwrapped}]` : hUnwrapped}:${p}`;
    return {
        protocol: proto,
        host: hUnwrapped,
        port: p,
        hostPort,
        username: String(username || ""),
        password: String(password || ""),
        url: buildCanonicalProxyUrl(proto, hUnwrapped, p, username, password, false),
        redactedUrl: buildCanonicalProxyUrl(proto, hUnwrapped, p, username, password, true),
        isLoopback: isLoopbackHost(hUnwrapped),
        source: String(source || ""),
    };
}

/**
 * Validates and normalizes HTTP / HTTPS / SOCKS5 / SOCKS4 proxy URLs or host:port strings.
 */
function parseProxyUrl(raw, source = "env") {
    const text = String(raw || "").trim();
    if (!text || text.length > 512 || /[\r\n\0]/.test(text)) return null;
    const candidate = /^[a-z0-9+.-]+:\/\//i.test(text) ? text : `http://${text}`;
    let parsed = null;
    try {
        parsed = new URL(candidate);
    } catch {
        return null;
    }
    const rawProto = parsed.protocol.replace(/:$/, "").toLowerCase();
    const protocol = rawProto === "socks" ? "socks5" : rawProto;
    if (!SUPPORTED_PROXY_PROTOCOLS.has(protocol)) return null;
    if (parsed.pathname && parsed.pathname !== "/") return null;
    const host = parsed.hostname;
    const portNum = parsed.port
        ? Number(parsed.port)
        : (protocol === "https" ? 443 : (protocol === "http" ? 80 : 0));
    if (!portNum || !Number.isInteger(portNum) || portNum < 1 || portNum > 65535) return null;
    let username = "";
    let password = "";
    try {
        username = parsed.username ? decodeURIComponent(parsed.username) : "";
        password = parsed.password ? decodeURIComponent(parsed.password) : "";
    } catch {
        return null;
    }
    return makeProxyDescriptor(protocol, host, portNum, username, password, source);
}

function redactProxyUrl(raw) {
    const parsed = typeof raw === "object" && raw && raw.redactedUrl ? raw : parseProxyUrl(raw, "redact");
    return parsed ? parsed.redactedUrl : "";
}

/**
 * Parses WinINET ProxyServer value: "127.0.0.1:10809", "http://127.0.0.1:10809",
 * or per-scheme "http=...;https=...;socks=...".
 * Prefers https= -> http= -> socks= -> plain entry.
 */
function parseWinInetProxyServer(raw) {
    const entries = String(raw || "").split(";").map((s) => s.trim()).filter(Boolean);
    const byScheme = {};
    let plain = "";
    for (const e of entries) {
        const eq = e.indexOf("=");
        if (eq > 0) {
            const k = e.slice(0, eq).trim().toLowerCase();
            const v = e.slice(eq + 1).trim();
            if (v && !byScheme[k]) byScheme[k] = v;
        } else if (!plain) {
            plain = e;
        }
    }
    const ordered = [
        byScheme.https ? { val: byScheme.https, defaultScheme: "http" } : null,
        byScheme.http ? { val: byScheme.http, defaultScheme: "http" } : null,
        byScheme.socks ? { val: byScheme.socks, defaultScheme: "socks5" } : null,
        plain ? { val: plain, defaultScheme: "http" } : null,
    ].filter(Boolean);
    for (const item of ordered) {
        const withScheme = /^[a-z0-9+.-]+:\/\//i.test(item.val)
            ? item.val
            : `${item.defaultScheme}://${item.val}`;
        const desc = parseProxyUrl(withScheme, "registry");
        if (desc) return desc;
    }
    return null;
}

function parseInternetSettingsRegOutput(stdout) {
    const out = { enabled: false, server: "" };
    for (const line of String(stdout || "").split(/\r?\n/)) {
        const m = line.match(/^\s*(ProxyEnable|ProxyServer)\s+(REG_\w+)\s+(.*?)\s*$/i);
        if (!m) continue;
        if (/^ProxyEnable$/i.test(m[1])) {
            out.enabled = Number.parseInt(m[3], /^0x/i.test(m[3]) ? 16 : 10) === 1;
        } else {
            out.server = m[3];
        }
    }
    return out;
}

/**
 * Parses Electron/Chromium session.resolveProxy() output:
 * e.g. "PROXY 127.0.0.1:7890; SOCKS5 127.0.0.1:10808; DIRECT"
 */
function parseElectronResolveProxy(raw, source = "system") {
    const hops = [];
    const parts = String(raw || "").split(";").map((s) => s.trim()).filter(Boolean);
    for (const part of parts) {
        if (/^DIRECT$/i.test(part)) {
            hops.push({ kind: "direct", source });
            continue;
        }
        const m = part.match(/^(PROXY|HTTP|HTTPS|SOCKS5|SOCKS4|SOCKS)\s+(.+)$/i);
        if (!m) continue;
        const kind = m[1].toUpperCase();
        const addr = m[2].trim();
        const proto = kind === "HTTPS"
            ? "https"
            : (kind === "SOCKS4" ? "socks4" : (kind === "SOCKS5" || kind === "SOCKS" ? "socks5" : "http"));
        const desc = parseProxyUrl(`${proto}://${addr}`, source);
        if (desc) hops.push({ kind: "proxy", proxy: desc, source });
    }
    return hops;
}

function readPrimaryProxySettingsSync() {
    if (process.platform !== "win32") return null;
    const regTtl = (_regProxySettingsCache.value && _regProxySettingsCache.value.enabled) ? PROXY_CACHE_TTL_MS : PROXY_NULL_CACHE_TTL_MS;
    if (_regProxySettingsCache.resolved && Date.now() - _regProxySettingsCache.ts < regTtl) {
        return _regProxySettingsCache.value;
    }
    try {
        const stdout = execFileSync("reg.exe", ["query", INTERNET_SETTINGS_KEY], {
            windowsHide: true,
            timeout: 3000,
            encoding: "utf8",
            stdio: ["ignore", "pipe", "ignore"],
        });
        const parsed = parseInternetSettingsRegOutput(stdout);
        _regProxySettingsCache = { ts: Date.now(), value: parsed, resolved: true };
        return parsed;
    } catch {
        _regProxySettingsCache = { ts: Date.now(), value: null, resolved: true };
        return null;
    }
}

function readPrimaryProxySettings(opts = {}) {
    if (process.platform !== "win32") return Promise.resolve(null);
    const regTtl = (_regProxySettingsCache.value && _regProxySettingsCache.value.enabled) ? PROXY_CACHE_TTL_MS : PROXY_NULL_CACHE_TTL_MS;
    if (!opts.force && _regProxySettingsCache.resolved && Date.now() - _regProxySettingsCache.ts < regTtl) {
        return Promise.resolve(_regProxySettingsCache.value);
    }
    if (!opts.force && _regProxySettingsInFlight) return _regProxySettingsInFlight;
    const p = new Promise((resolve) => {
        execFile("reg.exe", ["query", INTERNET_SETTINGS_KEY], { windowsHide: true, timeout: 3000 }, (error, stdout) => {
            const parsed = error ? null : parseInternetSettingsRegOutput(stdout);
            _regProxySettingsCache = { ts: Date.now(), value: parsed, resolved: true };
            resolve(parsed);
        });
    });
    _regProxySettingsInFlight = p;
    return p.finally(() => {
        if (_regProxySettingsInFlight === p) _regProxySettingsInFlight = null;
    });
}

function isTrustedUnlockerAclInfo(aclInfo) {
    if (!aclInfo || typeof aclInfo !== "object") return false;
    const owner = String(aclInfo.owner || "").trim();
    const curUser = String(aclInfo.currentUser || "").trim();
    if (!owner) return false;
    if (/(?:^|\\)AgyAcc_/i.test(owner) && (!curUser || owner.toLowerCase() !== curUser.toLowerCase())) {
        return false;
    }
    const rules = Array.isArray(aclInfo.writeIdentities) ? aclInfo.writeIdentities : [];
    for (const id of rules) {
        const s = String(id || "").trim();
        if (!s) continue;
        if (
            /^S-1-5-32-545$/i.test(s) ||
            /^S-1-1-0$/i.test(s) ||
            /^S-1-5-11$/i.test(s) ||
            /(?:^|\\)(?:Users|Everyone|Все|Authenticated Users|Прошедшие проверку|AgyAcc_)/i.test(s)
        ) {
            if (curUser && s.toLowerCase() === curUser.toLowerCase()) continue;
            return false;
        }
    }
    return true;
}

const _winAclCache = new Map();
const _winAclInFlight = new Map();
const WIN_ACL_CACHE_TTL_MS = 120000;

function buildWinAclCheckPsScript() {
    return [
        "$p = $env:AGY_ACL_CHECK_PATH",
        "$acl = Get-Acl -LiteralPath $p",
        "$cur = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name",
        "$writeMask = [int]([System.Security.AccessControl.FileSystemRights]::Write -bor [System.Security.AccessControl.FileSystemRights]::Modify -bor [System.Security.AccessControl.FileSystemRights]::FullControl -bor [System.Security.AccessControl.FileSystemRights]::TakeOwnership -bor [System.Security.AccessControl.FileSystemRights]::ChangePermissions)",
        "$writers = @()",
        "foreach ($r in $acl.Access) {",
        "  if ($r.AccessControlType -ne [System.Security.AccessControl.AccessControlType]::Allow) { continue }",
        "  if (([int]$r.FileSystemRights -band $writeMask) -eq 0) { continue }",
        "  $sid = try { $r.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value } catch { $r.IdentityReference.Value }",
        "  $writers += $sid",
        "}",
        "[Console]::Out.WriteLine((@{ owner = $acl.Owner; currentUser = $cur; writeIdentities = $writers } | ConvertTo-Json -Compress))",
    ].join("; ");
}

function buildWinMultiAclCheckPsScript() {
    return [
        "$raw = $env:AGY_ACL_CHECK_PATHS",
        "$paths = $raw -split '\\r?\\n' | Where-Object { $_ -and $_.Trim().Length -gt 0 }",
        "$cur = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name",
        "$writeMask = [int]([System.Security.AccessControl.FileSystemRights]::Write -bor [System.Security.AccessControl.FileSystemRights]::Modify -bor [System.Security.AccessControl.FileSystemRights]::FullControl -bor [System.Security.AccessControl.FileSystemRights]::TakeOwnership -bor [System.Security.AccessControl.FileSystemRights]::ChangePermissions)",
        "$res = @()",
        "foreach ($p in $paths) {",
        "  $acl = Get-Acl -LiteralPath $p",
        "  $writers = @()",
        "  foreach ($r in $acl.Access) {",
        "    if ($r.AccessControlType -ne [System.Security.AccessControl.AccessControlType]::Allow) { continue }",
        "    if (([int]$r.FileSystemRights -band $writeMask) -eq 0) { continue }",
        "    $sid = try { $r.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value } catch { $r.IdentityReference.Value }",
        "    $writers += $sid",
        "  }",
        "  $res += @{ path = $p; owner = $acl.Owner; currentUser = $cur; writeIdentities = $writers }",
        "}",
        "[Console]::Out.WriteLine(($res | ConvertTo-Json -Compress))",
    ].join("; ");
}

function checkWindowsPathsTrustedAsync(targetPaths) {
    const list = Array.isArray(targetPaths) ? targetPaths.filter(Boolean) : [];
    if (process.platform !== "win32" || list.length === 0) return Promise.resolve(true);
    const now = Date.now();
    const uncached = [];
    for (const p of list) {
        const key = String(p).toLowerCase();
        const cached = _winAclCache.get(key);
        if (cached && now - cached.ts < WIN_ACL_CACHE_TTL_MS) {
            if (!cached.ok) return Promise.resolve(false);
        } else {
            uncached.push(p);
        }
    }
    if (uncached.length === 0) return Promise.resolve(true);
    const flightKey = uncached.map((p) => String(p).toLowerCase()).sort().join("\n");
    if (_winAclInFlight.has(flightKey)) {
        return _winAclInFlight.get(flightKey);
    }
    const flightPromise = new Promise((resolve) => {
        try {
            execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", buildWinMultiAclCheckPsScript()], {
                windowsHide: true,
                timeout: 6000,
                encoding: "utf8",
                env: { ...process.env, AGY_ACL_CHECK_PATHS: uncached.join("\n") },
            }, (err, stdout) => {
                if (err) {
                    const isTimeout = Boolean(err.killed || err.signal === "SIGTERM" || err.code === "ETIMEDOUT");
                    if (!isTimeout) {
                        for (const p of uncached) _winAclCache.set(String(p).toLowerCase(), { ts: Date.now(), ok: false });
                    }
                    resolve(false);
                    return;
                }
                let allOk = false;
                try {
                    const rawParsed = JSON.parse(String(stdout || "").trim());
                    const arr = Array.isArray(rawParsed) ? rawParsed : (rawParsed && typeof rawParsed === "object" ? [rawParsed] : []);
                    if (arr.length === uncached.length) {
                        allOk = true;
                        for (let i = 0; i < uncached.length; i++) {
                            const ok = isTrustedUnlockerAclInfo(arr[i]);
                            _winAclCache.set(String(uncached[i]).toLowerCase(), { ts: Date.now(), ok });
                            if (!ok) allOk = false;
                        }
                    }
                } catch {
                    allOk = false;
                }
                resolve(allOk);
            });
        } catch {
            resolve(false);
        }
    }).finally(() => {
        _winAclInFlight.delete(flightKey);
    });
    _winAclInFlight.set(flightKey, flightPromise);
    return flightPromise;
}

function checkWindowsPathTrustedSync(targetPath) {
    if (process.platform !== "win32") return true;
    const key = String(targetPath || "").toLowerCase();
    const cached = _winAclCache.get(key);
    if (cached && Date.now() - cached.ts < WIN_ACL_CACHE_TTL_MS) return cached.ok;
    try {
        const out = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", buildWinAclCheckPsScript()], {
            windowsHide: true,
            timeout: 5000,
            encoding: "utf8",
            env: { ...process.env, AGY_ACL_CHECK_PATH: targetPath },
            stdio: ["ignore", "pipe", "ignore"],
        });
        const info = JSON.parse(String(out || "").trim());
        const ok = isTrustedUnlockerAclInfo(info);
        _winAclCache.set(key, { ts: Date.now(), ok });
        return ok;
    } catch (err) {
        const isTimeout = Boolean(err && (err.killed || err.signal === "SIGTERM" || err.code === "ETIMEDOUT"));
        if (!isTimeout) _winAclCache.set(key, { ts: Date.now(), ok: false });
        return false;
    }
}

function checkWindowsPathTrustedAsync(targetPath) {
    return checkWindowsPathsTrustedAsync([targetPath]);
}

function prepareAgUnlockerPortCandidate(opts = {}) {
    const progData = opts.programData || process.env.PROGRAMDATA || "C:\\ProgramData";
    const agDir = path.join(progData, "AGUnlocker");
    const portFile = path.join(agDir, "proxy_port");
    const dirSt = fs.lstatSync(agDir);
    if (!dirSt.isDirectory() || dirSt.isSymbolicLink()) return null;
    const st = fs.lstatSync(portFile);
    if (!st.isFile() || st.isSymbolicLink() || st.size <= 0 || st.size > 64) return null;
    const realDir = fs.realpathSync(agDir);
    const realFile = fs.realpathSync(portFile);
    const rel = path.relative(realDir, realFile);
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return null;
    if (process.platform !== "win32") {
        if ((dirSt.mode & 0o022) !== 0 || (st.mode & 0o022) !== 0) return null;
        const myUid = typeof process.getuid === "function" ? process.getuid() : -1;
        if (myUid >= 0 && st.uid !== 0 && st.uid !== myUid) return null;
    }
    return { agDir, portFile, realFile };
}

function readAgUnlockerPortDescriptor(realFile) {
    const rawPort = Number(fs.readFileSync(realFile, "utf8").trim());
    if (Number.isInteger(rawPort) && rawPort >= 1024 && rawPort <= 65535) {
        return makeProxyDescriptor("http", "127.0.0.1", rawPort, "", "", "agunlocker-port-file");
    }
    return null;
}

function readAgUnlockerPortFile(opts = {}) {
    try {
        const cand = prepareAgUnlockerPortCandidate(opts);
        if (!cand) return null;
        if (process.platform === "win32" && (opts.verifyWindowsAcl === true || (!opts.programData && opts.verifyWindowsAcl !== false))) {
            if (typeof opts.getWinAcl === "function") {
                if (!isTrustedUnlockerAclInfo(opts.getWinAcl(cand.agDir)) || !isTrustedUnlockerAclInfo(opts.getWinAcl(cand.portFile))) {
                    return null;
                }
            } else if (!checkWindowsPathTrustedSync(cand.agDir) || !checkWindowsPathTrustedSync(cand.portFile)) {
                return null;
            }
        }
        return readAgUnlockerPortDescriptor(cand.realFile);
    } catch {}
    return null;
}

async function readAgUnlockerPortFileAsync(opts = {}) {
    try {
        const cand = prepareAgUnlockerPortCandidate(opts);
        if (!cand) return null;
        if (process.platform === "win32" && (opts.verifyWindowsAcl === true || (!opts.programData && opts.verifyWindowsAcl !== false))) {
            if (typeof opts.getWinAcl === "function") {
                if (!isTrustedUnlockerAclInfo(opts.getWinAcl(cand.agDir)) || !isTrustedUnlockerAclInfo(opts.getWinAcl(cand.portFile))) {
                    return null;
                }
            } else {
                const pathsOk = await checkWindowsPathsTrustedAsync([cand.agDir, cand.portFile]);
                if (!pathsOk) return null;
            }
        }
        return readAgUnlockerPortDescriptor(cand.realFile);
    } catch {}
    return null;
}

function readPrimaryAgLsProxyEnvAsync(opts = {}) {
    const directEnv = process.env.AG_LS_PROXY || process.env.ag_ls_proxy || "";
    if (directEnv) {
        const parsed = parseProxyUrl(directEnv, "ag-ls-proxy-env");
        if (parsed) return Promise.resolve(parsed);
    }
    if (process.platform !== "win32" && !opts.forceWin32) return Promise.resolve(null);
    const now = Date.now();
    const hkcuTtl = _hkcuEnvCache.agLsProxy ? PROXY_CACHE_TTL_MS : PROXY_NULL_CACHE_TTL_MS;
    if (!opts.force && now - _hkcuEnvCache.ts < hkcuTtl) {
        const cached = _hkcuEnvCache.agLsProxy ? parseProxyUrl(_hkcuEnvCache.agLsProxy, "ag-ls-proxy-hkcu") : null;
        if (cached) return Promise.resolve(cached);
        return readAgUnlockerPortFileAsync(opts);
    }
    const readHkcu = typeof opts.readHkcuAgLs === "function"
        ? () => Promise.resolve(opts.readHkcuAgLs()).catch(() => "")
        : () => new Promise((resReg) => {
            execFile("reg.exe", ["query", USER_ENV_KEY, "/v", "AG_LS_PROXY"], { windowsHide: true, timeout: 2500 }, (error, stdout) => {
                let val = "";
                if (!error && stdout) {
                    for (const line of String(stdout).split(/\r?\n/)) {
                        const m = line.match(/^\s*AG_LS_PROXY\s+REG_\w+\s+(.*?)\s*$/i);
                        if (m && m[1]) { val = m[1].trim(); break; }
                    }
                }
                resReg(val);
            });
        });
    return readHkcu().then((rawVal) => {
        const val = String(rawVal || "").trim();
        _hkcuEnvCache = { ts: Date.now(), agLsProxy: val };
        const parsed = val ? parseProxyUrl(val, "ag-ls-proxy-hkcu") : null;
        if (parsed) return parsed;
        return readAgUnlockerPortFileAsync(opts);
    });
}

function readExternalEnvProxy(envObj = process.env) {
    if (!envObj || typeof envObj !== "object") return null;
    const keys = [
        ["AG_LS_PROXY", "ag-ls-proxy-env"],
        ["ag_ls_proxy", "ag-ls-proxy-env"],
        ["HTTPS_PROXY", "env"],
        ["https_proxy", "env"],
        ["HTTP_PROXY", "env"],
        ["http_proxy", "env"],
        ["ALL_PROXY", "env"],
        ["all_proxy", "env"],
    ];
    for (const [k, src] of keys) {
        const val = envObj[k];
        if (!val) continue;
        const parsed = parseProxyUrl(val, src);
        if (parsed) return parsed;
    }
    return null;
}

function probeTcpPort(host, port, timeoutMs = PROXY_PROBE_TIMEOUT_MS) {
    return new Promise((resolve) => {
        let done = false;
        let sock = null;
        const finish = (ok) => {
            if (done) return;
            done = true;
            try { sock?.destroy(); } catch {}
            resolve(ok);
        };
        try {
            sock = net.connect({ host, port });
            sock.setTimeout(timeoutMs, () => finish(false));
            sock.once("connect", () => finish(true));
            sock.once("error", () => finish(false));
        } catch {
            finish(false);
        }
    });
}

function proxyFromSettings(settings) {
    return settings && settings.enabled && settings.server ? parseWinInetProxyServer(settings.server) : null;
}

async function resolveSystemProxyViaElectron(targetUrl = "https://daily-cloudcode-pa.googleapis.com", opts = {}) {
    let timer = null;
    try {
        const defSes = opts.session || (electronSession && electronSession.defaultSession);
        if (!defSes || typeof defSes.resolveProxy !== "function") return [];
        const timeoutMs = Number.isFinite(Number(opts.timeoutMs)) ? Math.max(50, Number(opts.timeoutMs)) : 2500;
        const resolvePromise = Promise.resolve(defSes.resolveProxy(String(targetUrl || "https://daily-cloudcode-pa.googleapis.com")));
        const timeoutPromise = new Promise((resolve) => {
            timer = setTimeout(() => resolve(""), timeoutMs);
            if (typeof timer.unref === "function") timer.unref();
        });
        const raw = await Promise.race([resolvePromise, timeoutPromise]);
        if (!raw) return [];
        return parseElectronResolveProxy(raw, "system");
    } catch {
        return [];
    } finally {
        if (timer) clearTimeout(timer);
    }
}

/**
 * Resolves the user's configured external proxy or local proxy port so native and isolated
 * accounts inherit standard OS, VPN client (Clash/v2rayN/etc.), PAC, or external unlocker ports:
 *  1. Environment vars (`AG_LS_PROXY`, `HTTPS_PROXY`, `HTTP_PROXY`, `ALL_PROXY`)
 *  2. Windows `HKCU\Environment\AG_LS_PROXY` or `%ProgramData%\AGUnlocker\proxy_port`
 *  3. Windows `HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings` (`ProxyEnable=1`)
 *  4. Electron OS/PAC resolver (`session.defaultSession.resolveProxy`)
 */
async function resolveExternalProxy(opts = {}) {
    const cacheTtl = _proxyCache.value ? PROXY_CACHE_TTL_MS : PROXY_NULL_CACHE_TTL_MS;
    if (!opts.force && _proxyCache.resolved && (_proxyCache.value || !opts.skipNullCache) && Date.now() - _proxyCache.ts < cacheTtl) {
        return _proxyCache.value;
    }
    if (!opts.force && _proxyRefreshPromise) return _proxyRefreshPromise;
    const readSettings = opts.readSettings || readPrimaryProxySettings;
    const readAgLs = opts.readAgLsProxy || readPrimaryAgLsProxyEnvAsync;
    const probe = opts.probe || probeTcpPort;
    const resolveSystemPac = opts.resolveSystemProxy || resolveSystemProxyViaElectron;

    const p = (async () => {
        let value = null;
        try {
            const extEnv = opts.env ? readExternalEnvProxy(opts.env) : (opts.readSettings ? null : readExternalEnvProxy(process.env));
            if (extEnv) {
                const alive = !extEnv.isLoopback || Boolean(await probe(extEnv.host, extEnv.port));
                if (alive) value = extEnv;
            }
        } catch {}
        if (!value) {
            const [agLsRes, regSettingsRes] = await Promise.all([
                (!opts.readSettings ? Promise.resolve().then(() => readAgLs()).catch(() => null) : Promise.resolve(null)),
                Promise.resolve().then(() => readSettings()).catch(() => null),
            ]);
            if (agLsRes) {
                try {
                    const alive = !agLsRes.isLoopback || Boolean(await probe(agLsRes.host, agLsRes.port));
                    if (alive) value = agLsRes;
                } catch {}
            }
            if (!value) {
                try {
                    const regProxy = proxyFromSettings(regSettingsRes);
                    if (regProxy) value = regProxy;
                } catch {}
            }
        }
        if (!value && typeof resolveSystemPac === "function") {
            try {
                const pacTimeoutMs = Number.isFinite(Number(opts.systemProxyTimeoutMs))
                    ? Math.max(50, Number(opts.systemProxyTimeoutMs))
                    : 800;
                const hops = await resolveSystemPac("https://daily-cloudcode-pa.googleapis.com", { timeoutMs: pacTimeoutMs });
                if (Array.isArray(hops) && hops.length > 0 && hops[0]?.kind !== "direct") {
                    const firstProxy = hops.find((h) => h.kind === "proxy" && h.proxy);
                    if (firstProxy) value = firstProxy.proxy;
                }
            } catch {}
        }
        _proxyCache = { value, ts: Date.now(), resolved: true };
        return value;
    })();
    _proxyRefreshPromise = p;
    try {
        return await p;
    } finally {
        if (_proxyRefreshPromise === p) _proxyRefreshPromise = null;
    }
}

function getExternalProxySync(opts = {}) {
    const syncTtl = _proxyCache.value ? PROXY_CACHE_TTL_MS : PROXY_NULL_CACHE_TTL_MS;
    if (_proxyCache.resolved && Date.now() - _proxyCache.ts < syncTtl) {
        return _proxyCache.value;
    }
    const fromEnv = opts.readSettingsSync ? null : readExternalEnvProxy(opts.env || process.env);
    let fromRegistry = null;
    try { fromRegistry = proxyFromSettings((opts.readSettingsSync || readPrimaryProxySettingsSync)()); } catch {}
    void resolveExternalProxy({ force: true, readSettings: opts.readSettings, probe: opts.probe }).catch(() => {});
    if (fromEnv) return fromEnv;
    if (fromRegistry) return fromRegistry;
    return _proxyCache.resolved ? _proxyCache.value : null;
}

function resetProxyCache() {
    _proxyCache = { value: null, ts: 0, resolved: false };
    _proxyRefreshPromise = null;
    _regProxySettingsCache = { ts: 0, value: null, resolved: false };
    _regProxySettingsInFlight = null;
    _hkcuEnvCache = { ts: 0, agLsProxy: "" };
}

function applyProxyEnv(env, proxy) {
    if (!env || typeof env !== "object") return env;
    const existingNoProxy = env.NO_PROXY || env.no_proxy;
    const explicit = {
        HTTP_PROXY: env.HTTP_PROXY || env.http_proxy,
        HTTPS_PROXY: env.HTTPS_PROXY || env.https_proxy,
        ALL_PROXY: env.ALL_PROXY || env.all_proxy,
        AG_LS_PROXY: env.AG_LS_PROXY || env.ag_ls_proxy,
    };
    const hasExplicitProxy = Object.values(explicit).some(Boolean);
    if (proxy && !hasExplicitProxy) {
        Object.assign(env, buildProxyEnv(proxy));
    } else {
        for (const [key, value] of Object.entries(explicit)) {
            if (value) env[key] = String(value);
        }
    }
    if (proxy || hasExplicitProxy) {
        env.NO_PROXY = mergeNoProxyList(existingNoProxy || env.NO_PROXY || env.no_proxy);
    }
    return env;
}

const proxyForwardingApi = {
    PROXY_CACHE_TTL_MS,
    PROXY_NULL_CACHE_TTL_MS,
    PROXY_PROBE_TIMEOUT_MS,
    _clearWinAclCacheForTest: () => _winAclCache.clear(),
    checkWindowsPathsTrustedAsync,
    INTERNET_SETTINGS_KEY,
    USER_ENV_KEY,
    parseProxyUrl,
    redactProxyUrl,
    parseWinInetProxyServer,
    parseInternetSettingsRegOutput,
    parseElectronResolveProxy,
    probeTcpPort,
    readPrimaryProxySettings,
    readPrimaryProxySettingsSync,
    isTrustedUnlockerAclInfo,
    readAgUnlockerPortFile,
    readPrimaryAgLsProxyEnvAsync,
    readExternalEnvProxy,
    resolveSystemProxyViaElectron,
    resolveExternalProxy,
    getExternalProxySync,
    resetProxyCache,
    resolveUnlockerProxy: resolveExternalProxy,
    getUnlockerProxySync: getExternalProxySync,
    resetUnlockerProxyCache: resetProxyCache,
    mergeNoProxyList,
    buildProxyEnv,
    applyProxyEnv,
};

bootstrap.registerService("proxyForwarding", proxyForwardingApi);

module.exports = proxyForwardingApi;
