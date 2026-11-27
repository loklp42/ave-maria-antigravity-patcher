"use strict";
const fs = require("fs");
const path = require("path");
const os = require("os");
const crypto = require("crypto");
const net = require("net");
const tls = require("tls");
const dgram = require("dgram");
const http = require("http");
const https = require("https");
let http2 = null;
try { http2 = require("http2"); } catch {}
const { spawn, execFile, execFileSync } = require("child_process");

let electronApp = null;
let electronSession = null;
try {
    const electron = require("electron");
    electronApp = electron.app || null;
    electronSession = electron.session || null;
} catch {}

const ACCOUNTS_DATA_ROOT = "C:\\ProgramData\\AntigravityAccounts";
const MAX_WIN_USERNAME_LEN = 20; // Windows NetBIOS SAM account name limit

// Legacy constant names kept for backward compatibility (never blindly port-probed)
const UNLOCKER_DEFAULT_PROXY_HOST = "127.0.0.1";
const UNLOCKER_DEFAULT_PROXY_PORT = 10809;
const PROXY_NO_PROXY_LIST = "localhost,127.0.0.1,::1,[::1],*.local";
const PROXY_WININET_OVERRIDE = "localhost;127.0.0.1;::1;[::1];<local>";
const PROXY_CACHE_TTL_MS = 10000;
const PROXY_PROBE_TIMEOUT_MS = 600;
const DIAL_DEFAULT_TIMEOUT_MS = 15000;
const INTERNET_SETTINGS_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings";
const USER_ENV_KEY = "HKCU\\Environment";

const ALLOWED_PROXY_PROTOCOLS = new Set(["http", "https", "socks", "socks5", "socks5h", "socks4", "socks4a"]);
const NETWORK_MODES = new Set(["auto", "dns_ai", "direct", "custom"]);

const DEFAULT_PROVIDER_ORDER = Object.freeze(["dns-ai.ru", "custom"]);
const DEFAULT_NETWORK_CONFIG = Object.freeze({
    enabled: true,
    mode: "auto",
    customProxyUrl: "",
    bypass400: true,
    loginUnlock: true,
    dnsAiEnabled: false,
    dnsRotation: false,
    customDnsServers: [],
    dnsProviderOrder: ["dns-ai.ru", "custom"],
});

const GATE_HOSTS = new Set([
    "cloudcode-pa.googleapis.com",
    "daily-cloudcode-pa.googleapis.com",
    "aicode.googleapis.com",
]);

const DNS_AI_ENDPOINT = Object.freeze({
    name: "dns-ai.ru",
    host: "dns.dns-ai.ru",
    path: "/dns-query",
    addrs: Object.freeze([
        "194.87.196.13",
        "45.15.184.29",
        "2a00:b700:5::3:62",
        "2a12:5940:d4ef::2",
    ]),
    feedUrl: "https://github.com/confeden/DNS-AI/raw/refs/heads/main/endpoints.json",
    builtinSerial: 9,
});

const REFERENCE_DNS_V4 = Object.freeze(["8.8.8.8", "1.1.1.1"]);
const DPI_STUB_IPS = new Set(["0.0.0.0", "127.0.0.1", "255.255.255.255", "::", "::1"]);
const DNS_AI_REFRESH_MS = 24 * 60 * 60 * 1000;
const DNS_AI_RETRY_COOLDOWN_MS = 10 * 60 * 1000;
const GATE_POOL_TTL_MS = 10 * 60 * 1000;
const PENALTY_STEPS_MS = Object.freeze([2 * 60 * 1000, 10 * 60 * 1000, 60 * 60 * 1000, 6 * 60 * 60 * 1000]);

let _proxyCache = { value: null, ts: 0, resolved: false };
let _proxyRefreshPromise = null;
let _regProxySettingsCache = { ts: 0, value: null, resolved: false };
let _regProxySettingsInFlight = null;
let _hkcuEnvCache = { ts: 0, agLsProxy: "" };
let _usersGroupCache = { ts: 0, members: null };
let _netConfigCache = { file: "", mtimeMs: -1, size: -1, value: null };
const _netConfigListeners = new Set();
const _accountBridges = new Map(); // accountId -> bridgeHandle
const _startingBridges = new Map(); // accountId -> Promise<bridgeHandle>
const _activeBridgePorts = new Set();
const _lastRouteByAccount = new Map(); // accountId -> { kind, label, proxyUrl, updatedAt }
const _lastGateEndpointByAccount = new Map(); // accountId -> { gateHost, ip, kind, ts }
const _deadLoopbackProxies = new Map(); // hostPort -> failedAtMs
const _gatePoolCache = new Map(); // gateHost -> { updatedAt, candidates: [] }
const _gateNodeHealth = new Map(); // `${host}|${ip}` -> { fails, benchUntil, lastErr, last400At }
const _dnsAiAddrHealth = new Map(); // ip -> { fails, benchUntil }
let _dnsAiFeedCache = { loaded: false, serial: DNS_AI_ENDPOINT.builtinSerial, addrs: [...DNS_AI_ENDPOINT.addrs], fetchedAt: 0, lastAttemptAt: 0 };
let _dnsAiWarmPromise = null;
let _dnsWarmTimer = null;
let _telemetryFlushTimer = null;
const _telemetryState = {
    lastModelAnswerAt: 0,
    lastModelAnswerRoute: "",
    lastTestAt: 0,
    lastTestOk: null,
    lastTestLatencyMs: 0,
    lastTestRoute: "",
    lastRefusal400At: 0,
    statusHint: "idle",
    statusModel: "",
    events: [],
};
const DEAD_LOOPBACK_TTL_MS = 10000;
const MAX_HTTP_RETRY_BODY_BYTES = 2 * 1024 * 1024;
let _netProbeSession = null;

function isLoopbackHost(host) {
    const h = String(host || "").trim().toLowerCase().replace(/^\[|\]$/g, "");
    if (!h) return false;
    if (h === "localhost" || h === "::1" || h === "0:0:0:0:0:0:0:1" || h.endsWith(".localhost")) return true;
    if (/^127(?:\.\d{1,3}){3}$/.test(h)) return true;
    if (/^::ffff:127(?:\.\d{1,3}){3}$/.test(h)) return true;
    if (/^::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}$/.test(h)) return true;
    return false;
}

function tlsServernameForHost(host) {
    const clean = String(host || "").trim().replace(/^\[|\]$/g, "");
    if (!clean || net.isIP(clean)) return undefined;
    return clean;
}

function markLoopbackProxyDead(proxy) {
    if (!proxy || !proxy.isLoopback || !proxy.hostPort) return;
    _deadLoopbackProxies.set(proxy.hostPort.toLowerCase(), Date.now());
}

function isLoopbackProxyMarkedDead(proxy) {
    if (!proxy || !proxy.isLoopback || !proxy.hostPort) return false;
    const key = proxy.hostPort.toLowerCase();
    const ts = _deadLoopbackProxies.get(key);
    if (!ts) return false;
    if (Date.now() - ts >= DEAD_LOOPBACK_TTL_MS) {
        _deadLoopbackProxies.delete(key);
        return false;
    }
    return true;
}

function formatHostPort(host, port) {
    const clean = String(host || "").trim().replace(/^\[|\]$/g, "");
    const h = clean.includes(":") ? `[${clean}]` : clean;
    return `${h}:${port}`;
}

function isSafeHostname(host) {
    const clean = String(host || "").trim().replace(/^\[|\]$/g, "");
    if (!clean || clean.length > 253) return false;
    if (/[\r\n\t\s"'`\\<>|;&]/.test(clean)) return false;
    if (net.isIP(clean)) return true;
    return /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/i.test(clean);
}

function buildCanonicalProxyUrl(protocol, host, port, username, password, redact = false) {
    const proto = protocol === "socks" ? "socks5" : protocol;
    const hp = formatHostPort(host, port);
    let auth = "";
    if (username || password) {
        if (redact) {
            auth = "***@";
        } else {
            const u = encodeURIComponent(username || "");
            const p = password ? `:${encodeURIComponent(password)}` : "";
            auth = `${u}${p}@`;
        }
    }
    return `${proto}://${auth}${hp}`;
}

function makeProxyDescriptor(host, port, source, extra = {}) {
    const rawHost = String(host || "").trim().replace(/^\[|\]$/g, "");
    const p = Number(port);
    if (!isSafeHostname(rawHost) || !Number.isInteger(p) || p < 1 || p > 65535) return null;
    const h = net.isIP(rawHost) ? rawHost.toLowerCase() : rawHost.toLowerCase();
    const rawProto = String(extra.protocol || "http").trim().toLowerCase();
    const protocol = rawProto === "socks" ? "socks5" : (ALLOWED_PROXY_PROTOCOLS.has(rawProto) ? rawProto : "http");
    const username = typeof extra.username === "string" && !/[\r\n]/.test(extra.username) ? extra.username : "";
    const password = typeof extra.password === "string" && !/[\r\n]/.test(extra.password) ? extra.password : "";
    const hostPort = formatHostPort(h, p);
    return {
        protocol,
        host: h,
        port: p,
        hostPort,
        username,
        password,
        url: buildCanonicalProxyUrl(protocol, h, p, username, password, false),
        redactedUrl: buildCanonicalProxyUrl(protocol, h, p, username, password, true),
        isLoopback: isLoopbackHost(h),
        source: String(source || ""),
    };
}

/**
 * Universal proxy URL parser:
 * Supports http://, https://, socks5://, socks5h://, socks4://, socks4a://, socks://,
 * optional user:pass@ credentials, IPv4, IPv6 [::1], and bare host:port.
 */
function parseProxyUrl(raw, source = "custom") {
    let s = String(raw || "").trim();
    if (!s || s.length > 512 || /[\r\n\t\s"'`\\<>|;&]/.test(s)) return null;
    if (!/^[a-z0-9+.-]+:\/\//i.test(s)) {
        // Bare proxy syntax without scheme must explicitly specify :port (e.g. 127.0.0.1:7890 or [::1]:10808)
        if (!/:(\d{1,5})$/.test(s)) return null;
        s = `http://${s}`;
    }
    let u;
    try {
        u = new URL(s);
    } catch {
        return null;
    }
    const proto = String(u.protocol || "").replace(/:$/, "").toLowerCase();
    if (!ALLOWED_PROXY_PROTOCOLS.has(proto)) return null;
    const host = String(u.hostname || "").replace(/^\[|\]$/g, "");
    const defaultPort = proto === "https" ? 443 : (proto.startsWith("socks") ? 1080 : 80);
    const port = u.port ? Number(u.port) : defaultPort;
    if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
    let username = "";
    let password = "";
    try { username = u.username ? decodeURIComponent(u.username) : ""; } catch { return null; }
    try { password = u.password ? decodeURIComponent(u.password) : ""; } catch { return null; }
    return makeProxyDescriptor(host, port, source, { protocol: proto, username, password });
}

function redactProxyUrl(raw) {
    const parsed = typeof raw === "object" && raw && raw.redactedUrl ? raw : parseProxyUrl(raw, "redact");
    return parsed ? parsed.redactedUrl : "";
}

function isSelfBridgeProxy(proxy) {
    if (!proxy || !proxy.port) return false;
    return Boolean(isLoopbackHost(proxy.host) && _activeBridgePorts.has(Number(proxy.port)));
}

/**
 * Parses WinINET ProxyServer value: "127.0.0.1:7890", "http://127.0.0.1:7890",
 * "socks5://127.0.0.1:10808", or per-scheme "http=...;https=...;socks=...".
 * Prefers https= -> http= -> plain entry -> socks= (mapped to socks5://).
 */
function parseWinInetProxyServer(raw) {
    const entries = String(raw || "").split(";").map((s) => s.trim()).filter(Boolean);
    const byScheme = {};
    let plain = "";
    for (const e of entries) {
        const eq = e.indexOf("=");
        if (eq === -1) {
            if (!plain) plain = e;
            continue;
        }
        const scheme = e.slice(0, eq).trim().toLowerCase();
        const val = e.slice(eq + 1).trim();
        if (scheme && val && !byScheme[scheme]) byScheme[scheme] = val;
    }
    const ordered = [
        [byScheme.https, "http"],
        [byScheme.http, "http"],
        [plain, ""],
        [byScheme.socks, "socks5"],
        [byScheme.socks5, "socks5"],
        [byScheme.socks4, "socks4"],
    ];
    for (const [cand, forcedScheme] of ordered) {
        if (!cand) continue;
        const cleaned = cand.replace(/\/+$/, "");
        const withScheme = /^[a-z0-9+.-]+:\/\//i.test(cleaned)
            ? cleaned
            : (forcedScheme ? `${forcedScheme}://${cleaned}` : cleaned);
        const desc = parseProxyUrl(withScheme, "registry");
        if (desc && !isSelfBridgeProxy(desc)) return desc;
    }
    return null;
}

function parseInternetSettingsRegOutput(stdout) {
    const out = { enabled: false, server: "", autoConfigUrl: "", override: "" };
    for (const line of String(stdout || "").split(/\r?\n/)) {
        const m = line.match(/^\s*(ProxyEnable|ProxyServer|AutoConfigURL|ProxyOverride)\s+(REG_\w+)\s+(.*?)\s*$/i);
        if (!m) continue;
        const key = m[1].toLowerCase();
        if (key === "proxyenable") {
            out.enabled = Number.parseInt(m[3], /^0x/i.test(m[3]) ? 16 : 10) === 1;
        } else if (key === "proxyserver") {
            out.server = m[3].trim();
        } else if (key === "autoconfigurl") {
            out.autoConfigUrl = m[3].trim();
        } else if (key === "proxyoverride") {
            out.override = m[3].trim();
        }
    }
    return out;
}

/**
 * Parses Electron/Chromium session.resolveProxy() string:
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
        if (desc && !isSelfBridgeProxy(desc)) {
            hops.push({ kind: "proxy", proxy: desc, source });
        }
    }
    return hops;
}

function readPrimaryProxySettingsSync() {
    if (process.platform !== "win32") return null;
    if (_regProxySettingsCache.resolved && Date.now() - _regProxySettingsCache.ts < PROXY_CACHE_TTL_MS) {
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
    if (!opts.force && _regProxySettingsCache.resolved && Date.now() - _regProxySettingsCache.ts < PROXY_CACHE_TTL_MS) {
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

function readAgUnlockerPortFile(opts = {}) {
    try {
        const progData = opts.programData || process.env.PROGRAMDATA || "C:\\ProgramData";
        const portFile = path.join(progData, "AGUnlocker", "proxy_port");
        if (fs.existsSync(portFile)) {
            const rawPort = Number(fs.readFileSync(portFile, "utf8").trim());
            if (Number.isInteger(rawPort) && rawPort >= 1024 && rawPort <= 65535 && !_activeBridgePorts.has(rawPort)) {
                return makeProxyDescriptor("127.0.0.1", rawPort, "agunlocker-port-file");
            }
        }
    } catch {}
    return null;
}

function readPrimaryAgLsProxyEnvAsync(opts = {}) {
    const directEnv = process.env.AG_LS_PROXY || process.env.ag_ls_proxy || "";
    if (directEnv) {
        const parsed = parseProxyUrl(directEnv, "ag-ls-proxy-env");
        if (parsed && !isSelfBridgeProxy(parsed)) return Promise.resolve(parsed);
    }
    if (process.platform !== "win32" && !opts.forceWin32) return Promise.resolve(null);
    const now = Date.now();
    if (!opts.force && now - _hkcuEnvCache.ts < PROXY_CACHE_TTL_MS) {
        const cached = _hkcuEnvCache.agLsProxy ? parseProxyUrl(_hkcuEnvCache.agLsProxy, "ag-ls-proxy-hkcu") : null;
        if (cached && !isSelfBridgeProxy(cached)) return Promise.resolve(cached);
        return Promise.resolve(readAgUnlockerPortFile(opts));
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
        if (parsed && !isSelfBridgeProxy(parsed)) {
            return parsed;
        }
        return readAgUnlockerPortFile(opts);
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
        if (parsed && !isSelfBridgeProxy(parsed)) return parsed;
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

/**
 * Resolves live OS / external unlocker proxy WITHOUT blind hardcoded port hijacking:
 *  1. External AG_LS_PROXY / explicit env proxy (excluding own bridges)
 *  2. Windows HKCU Internet Settings (ProxyEnable=1 + ProxyServer, incl. HTTP/HTTPS/SOCKS5)
 *  3. Electron system proxy / PAC resolver (cross-platform: Windows/Linux/macOS + AutoConfigURL)
 *  4. Otherwise null (clean Direct / VPN TUN networking!)
 * Returns normalized proxy descriptor | null. Cached for PROXY_CACHE_TTL_MS.
 */
async function resolveUnlockerProxy(opts = {}) {
    if (!opts.force && _proxyCache.resolved && Date.now() - _proxyCache.ts < PROXY_CACHE_TTL_MS) {
        return _proxyCache.value;
    }
    if (!opts.force && _proxyRefreshPromise) return _proxyRefreshPromise;
    const readSettings = opts.readSettings || readPrimaryProxySettings;
    const readAgLs = opts.readAgLsProxy || readPrimaryAgLsProxyEnvAsync;
    const probe = opts.probe || probeTcpPort;
    const resolveSystemPac = opts.resolveSystemProxy || resolveSystemProxyViaElectron;
    const p = (async () => {
        let value = null;
        // 1. Live external unlocker (AG_LS_PROXY) or explicit external env proxy
        try {
            const extEnv = opts.env ? readExternalEnvProxy(opts.env) : (opts.readSettings ? null : readExternalEnvProxy(process.env));
            if (extEnv) {
                const alive = !extEnv.isLoopback || Boolean(await probe(extEnv.host, extEnv.port));
                if (alive) value = extEnv;
            }
        } catch {}
        if (!value && !opts.readSettings) {
            try {
                const agLs = await readAgLs();
                if (agLs) {
                    const alive = !agLs.isLoopback || Boolean(await probe(agLs.host, agLs.port));
                    if (alive) value = agLs;
                }
            } catch {}
        }
        // 2. OS WinINET registry settings (HTTP / HTTPS / SOCKS5)
        if (!value) {
            try {
                const settings = await readSettings();
                const regProxy = proxyFromSettings(settings);
                if (regProxy) {
                    value = regProxy;
                }
            } catch {}
        }
        // 3. Cross-platform OS System Proxy & PAC (AutoConfigURL / GNOME / KDE / macOS)
        if (!value && typeof resolveSystemPac === "function") {
            try {
                const hops = await resolveSystemPac("https://daily-cloudcode-pa.googleapis.com");
                const firstProxy = hops.find((h) => h.kind === "proxy" && h.proxy);
                if (firstProxy) value = firstProxy.proxy;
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

/**
 * Synchronous variant for spawn paths: fresh cache -> env -> registry -> last async result.
 */
function getUnlockerProxySync(opts = {}) {
    if (_proxyCache.resolved && Date.now() - _proxyCache.ts < PROXY_CACHE_TTL_MS) {
        return _proxyCache.value;
    }
    const fromEnv = opts.readSettingsSync ? null : readExternalEnvProxy(opts.env || process.env);
    let fromRegistry = null;
    try { fromRegistry = proxyFromSettings((opts.readSettingsSync || readPrimaryProxySettingsSync)()); } catch {}
    void resolveUnlockerProxy({ force: true, readSettings: opts.readSettings, probe: opts.probe }).catch(() => {});
    if (fromEnv) return fromEnv;
    if (fromRegistry) return fromRegistry;
    return _proxyCache.resolved ? _proxyCache.value : null;
}

function resetUnlockerProxyCache() {
    _proxyCache = { value: null, ts: 0, resolved: false };
    _proxyRefreshPromise = null;
    _regProxySettingsCache = { ts: 0, value: null, resolved: false };
    _regProxySettingsInFlight = null;
    _hkcuEnvCache = { ts: 0, agLsProxy: "" };
    _deadLoopbackProxies.clear();
}

function mergeNoProxyList(existing) {
    const parts = String(existing || "").split(/[,;]/).map((s) => s.trim()).filter(Boolean);
    for (const h of PROXY_NO_PROXY_LIST.split(",")) {
        if (!parts.some((p) => p.toLowerCase() === h.toLowerCase())) parts.push(h);
    }
    return parts.join(",");
}

/** Env vars for Go/Node children (supports both standard HTTPS_PROXY and external unlocker AG_LS_PROXY). */
function buildProxyEnv(proxy) {
    if (!proxy || !proxy.url) return {};
    return {
        HTTP_PROXY: proxy.url,
        HTTPS_PROXY: proxy.url,
        ALL_PROXY: proxy.url,
        AG_LS_PROXY: proxy.url,
        NO_PROXY: PROXY_NO_PROXY_LIST,
    };
}

/**
 * Applies the resolved proxy to a regular child-process environment.
 * When proxy is our own dynamic Smart Network Bridge (`source === "agy-bridge"`), it always
 * takes ownership of HTTP(S)_PROXY / ALL_PROXY / AG_LS_PROXY because the bridge itself routes
 * dynamically (per-account, custom, external AG_LS_PROXY, system/PAC, Geo-DNS, or VPN/TUN).
 * For non-bridge descriptors, an explicitly configured parent proxy wins.
 */
function applyProxyEnv(env, proxy) {
    if (!env || typeof env !== "object") return env;
    const existingNoProxy = env.NO_PROXY || env.no_proxy;
    if (proxy && proxy.url && proxy.source === "agy-bridge") {
        Object.assign(env, buildProxyEnv(proxy));
        for (const lower of ["http_proxy", "https_proxy", "all_proxy", "ag_ls_proxy"]) {
            if (Object.prototype.hasOwnProperty.call(env, lower)) env[lower] = proxy.url;
        }
        const merged = mergeNoProxyList(existingNoProxy || env.NO_PROXY || env.no_proxy);
        env.NO_PROXY = merged;
        if (Object.prototype.hasOwnProperty.call(env, "no_proxy")) env.no_proxy = merged;
        return env;
    }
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

/**
 * Plans WinINET proxy sync for the isolated user's own HKCU (applied by the runner under that user).
 * A marker file remembers that we enabled it, so we disable it again once no proxy is active.
 */
function planIsolatedProxyRegistry(markerPath, proxy) {
    if (proxy && proxy.hostPort && (proxy.protocol === "http" || proxy.protocol === "https" || !proxy.protocol)) {
        try { fs.writeFileSync(markerPath, proxy.hostPort, "utf8"); } catch {}
        return { enable: true, server: proxy.hostPort, override: PROXY_WININET_OVERRIDE };
    }
    try {
        if (markerPath && fs.existsSync(markerPath)) {
            fs.unlinkSync(markerPath);
            return { enable: false };
        }
    } catch {}
    return null;
}

// ===== Network Engine: Config, System Proxy / PAC, SOCKS5/HTTP Dialers & Local Bridge =====

function getNetworkConfigPath() {
    return path.join(getSharedAppDir(), "agy_network.json");
}

function getTelemetryPath() {
    return path.join(getSharedAppDir(), "agy_net_telemetry.json");
}

function getDnsAiCachePath() {
    return path.join(getSharedAppDir(), "agy_dns_ai_endpoints.json");
}

function parseCustomDnsToken(raw) {
    const s = String(raw || "").trim();
    if (!s || s.length > 512 || /[\r\n\t\s"'`\\<>|;&]/.test(s)) return null;
    const low = s.toLowerCase();
    if (low.startsWith("https://")) {
        const rest = s.slice(8);
        const slash = rest.indexOf("/");
        const authority = slash === -1 ? rest : rest.slice(0, slash);
        const pathPart = slash === -1 ? "/dns-query" : (rest.slice(slash) || "/dns-query");
        if (!authority || authority.includes("@")) return null;
        let host = "";
        let port = 443;
        if (authority.startsWith("[")) {
            const end = authority.indexOf("]");
            if (end === -1) return null;
            host = authority.slice(1, end);
            const after = authority.slice(end + 1);
            if (after) {
                if (!after.startsWith(":")) return null;
                port = Number(after.slice(1));
            }
        } else {
            const colon = authority.lastIndexOf(":");
            if (colon !== -1) {
                host = authority.slice(0, colon);
                port = Number(authority.slice(colon + 1));
            } else {
                host = authority;
            }
        }
        if (!isSafeHostname(host) || !Number.isInteger(port) || port < 1 || port > 65535) return null;
        const cleanHost = host.toLowerCase();
        const cleanPath = pathPart === "/" ? "/dns-query" : pathPart;
        return {
            kind: "doh",
            raw: port === 443 ? `https://${cleanHost}${cleanPath}` : `https://${cleanHost}:${port}${cleanPath}`,
            host: cleanHost,
            port,
            path: cleanPath,
        };
    }
    if (low.startsWith("tls://")) {
        const rest = s.slice(6);
        if (!rest || rest.includes("/") || rest.includes("@")) return null;
        let host = "";
        let port = 853;
        if (rest.startsWith("[")) {
            const end = rest.indexOf("]");
            if (end === -1) return null;
            host = rest.slice(1, end);
            const after = rest.slice(end + 1);
            if (after) {
                if (!after.startsWith(":")) return null;
                port = Number(after.slice(1));
            }
        } else {
            const colon = rest.lastIndexOf(":");
            if (colon !== -1) {
                host = rest.slice(0, colon);
                port = Number(rest.slice(colon + 1));
            } else {
                host = rest;
            }
        }
        if (!isSafeHostname(host) || !Number.isInteger(port) || port < 1 || port > 65535) return null;
        const cleanHost = host.toLowerCase();
        return {
            kind: "dot",
            raw: port === 853 ? `tls://${cleanHost}` : `tls://${cleanHost}:${port}`,
            host: cleanHost,
            port,
        };
    }
    let ip = s;
    let port = 53;
    const colon = s.lastIndexOf(":");
    if (colon !== -1) {
        ip = s.slice(0, colon);
        port = Number(s.slice(colon + 1));
    }
    if (!net.isIPv4(ip) || !Number.isInteger(port) || port < 1 || port > 65535) return null;
    return {
        kind: "udp",
        raw: port === 53 ? ip : `${ip}:${port}`,
        host: ip,
        port,
    };
}

function parseCustomDnsList(input, opts = {}) {
    const items = Array.isArray(input)
        ? input
        : (typeof input === "string" ? input.split(/[\s,]+/) : []);
    const out = [];
    const seen = new Set();
    for (const entry of items) {
        for (const tok of String(entry || "").split(/[\s,]+/)) {
            const t = tok.trim();
            if (!t) continue;
            const parsed = parseCustomDnsToken(t);
            if (!parsed) {
                if (opts.strict) return { ok: false, error: "invalid_custom_dns", badToken: t };
                continue;
            }
            if (!seen.has(parsed.raw)) {
                seen.add(parsed.raw);
                out.push(parsed.raw);
            }
        }
    }
    return opts.strict ? { ok: true, servers: out } : out;
}

function sanitizeProviderOrder(raw) {
    const out = [];
    if (Array.isArray(raw)) {
        for (const x of raw) {
            const n = String(x || "").trim().toLowerCase();
            if ((n === "dns-ai.ru" || n === "custom") && !out.includes(n)) out.push(n);
        }
    }
    for (const def of DEFAULT_PROVIDER_ORDER) {
        if (!out.includes(def)) out.push(def);
    }
    return out;
}

function sanitizeNetworkConfig(raw) {
    const src = raw && typeof raw === "object" ? raw : {};
    const enabled = src.enabled === undefined ? true : Boolean(src.enabled);
    const rawMode = String(src.mode || "auto").trim().toLowerCase();
    const mode = NETWORK_MODES.has(rawMode) ? rawMode : "auto";
    const parsedProxy = src.customProxyUrl ? parseProxyUrl(src.customProxyUrl, "custom") : null;
    const customDnsServers = parseCustomDnsList(src.customDnsServers);
    const dnsAiEnabled = src.dnsAiEnabled === undefined
        ? (mode === "dns_ai" && customDnsServers.length === 0)
        : Boolean(src.dnsAiEnabled);
    const dnsRotation = src.dnsRotation === undefined ? false : Boolean(src.dnsRotation);
    return {
        enabled,
        mode,
        customProxyUrl: parsedProxy ? parsedProxy.url : "",
        bypass400: src.bypass400 === undefined ? true : Boolean(src.bypass400),
        loginUnlock: src.loginUnlock === undefined ? true : Boolean(src.loginUnlock),
        dnsAiEnabled,
        dnsRotation,
        customDnsServers,
        dnsProviderOrder: sanitizeProviderOrder(src.dnsProviderOrder),
    };
}

function loadNetworkConfig(opts = {}) {
    const file = opts.filePath || getNetworkConfigPath();
    if (!opts.force && _netConfigCache.file === file && _netConfigCache.value) {
        try {
            const st = fs.statSync(file);
            if (st.mtimeMs === _netConfigCache.mtimeMs && st.size === _netConfigCache.size) {
                return { ..._netConfigCache.value };
            }
        } catch {
            if (!fs.existsSync(file)) return { ...DEFAULT_NETWORK_CONFIG, customDnsServers: [], dnsProviderOrder: [...DEFAULT_PROVIDER_ORDER] };
        }
    }
    let parsed = null;
    try {
        if (fs.existsSync(file)) {
            parsed = JSON.parse(fs.readFileSync(file, "utf8"));
            const st = fs.statSync(file);
            const clean = sanitizeNetworkConfig(parsed);
            _netConfigCache = { file, mtimeMs: st.mtimeMs, size: st.size, value: clean };
            return { ...clean };
        }
    } catch {}
    return { ...DEFAULT_NETWORK_CONFIG, customDnsServers: [], dnsProviderOrder: [...DEFAULT_PROVIDER_ORDER] };
}

function onNetworkConfigChanged(listener) {
    if (typeof listener !== "function") return () => {};
    _netConfigListeners.add(listener);
    return () => _netConfigListeners.delete(listener);
}

function redactNetworkConfig(cfg) {
    const clean = sanitizeNetworkConfig(cfg);
    const parsedCustom = clean.customProxyUrl ? parseProxyUrl(clean.customProxyUrl, "custom") : null;
    const hasCustomProxyAuth = Boolean(parsedCustom && (parsedCustom.username || parsedCustom.password));
    return {
        ...clean,
        customProxyUrl: hasCustomProxyAuth ? "" : clean.customProxyUrl,
        customProxyRedacted: redactProxyUrl(clean.customProxyUrl),
        hasCustomProxyAuth,
        hasCustomProxy: Boolean(clean.customProxyUrl),
    };
}

function saveNetworkConfig(patch, opts = {}) {
    const file = opts.filePath || getNetworkConfigPath();
    const current = loadNetworkConfig({ filePath: file, force: true });
    const safeCurrent = redactNetworkConfig(current);
    const raw = patch && typeof patch === "object" ? patch : {};
    const mergedRaw = { ...current, ...raw };
    if (raw.customProxyUrl !== undefined) {
        const trimmedProxy = String(raw.customProxyUrl || "").trim();
        if (trimmedProxy === "") {
            if (raw.keepExistingProxy === true && current.customProxyUrl) {
                mergedRaw.customProxyUrl = current.customProxyUrl;
            } else {
                mergedRaw.customProxyUrl = "";
            }
        } else if (!parseProxyUrl(trimmedProxy, "custom")) {
            return { ok: false, error: "invalid_proxy_url", config: safeCurrent };
        }
    }
    if (raw.customDnsServers !== undefined) {
        const parsedDns = parseCustomDnsList(raw.customDnsServers, { strict: true });
        if (!parsedDns.ok) {
            return { ok: false, error: "invalid_custom_dns", badToken: parsedDns.badToken, config: safeCurrent };
        }
        mergedRaw.customDnsServers = parsedDns.servers;
    }
    const next = sanitizeNetworkConfig(mergedRaw);
    if (next.mode === "custom" && !next.customProxyUrl) {
        return { ok: false, error: "invalid_proxy_url", config: safeCurrent };
    }
    try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(next, null, 2), { encoding: "utf8", mode: 0o600 });
        fs.renameSync(tmp, file);
        const st = fs.statSync(file);
        _netConfigCache = { file, mtimeMs: st.mtimeMs, size: st.size, value: next };
    } catch (err) {
        return { ok: false, error: "save_failed", message: String(err?.message || err), config: safeCurrent };
    }
    resetUnlockerProxyCache();
    resetDnsBypassCache();
    for (const fn of [..._netConfigListeners]) {
        try { fn({ ...next }); } catch {}
    }
    return { ok: true, config: { ...next }, redactedConfig: redactNetworkConfig(next) };
}

function getNetProbeSession() {
    if (!electronSession || typeof electronSession.fromPartition !== "function") return null;
    if (_netProbeSession) return _netProbeSession;
    try {
        const ses = electronSession.fromPartition("agy_net_probe", { cache: false });
        if (ses && typeof ses.setProxy === "function") {
            void ses.setProxy({ mode: "system" }).catch(() => {});
        }
        _netProbeSession = ses;
        return ses;
    } catch {
        return null;
    }
}

async function resolveSystemProxyViaElectron(targetUrl) {
    const ses = getNetProbeSession();
    if (!ses || typeof ses.resolveProxy !== "function") return [];
    try {
        const raw = await Promise.race([
            ses.resolveProxy(targetUrl),
            new Promise((r) => setTimeout(() => r("DIRECT"), 1200)),
        ]);
        return parseElectronResolveProxy(raw, "system");
    } catch {
        return [];
    }
}

function getAccountProxyOverride(accountId) {
    const id = sanitizeId(accountId);
    try {
        const accMod = require("./agyAccounts");
        const acc = accMod && typeof accMod.getAccountProxyConfig === "function"
            ? accMod.getAccountProxyConfig(id)
            : (accMod && typeof accMod.getAccountById === "function" ? accMod.getAccountById(id) : null);
        if (!acc) return { mode: "inherit", proxy: null };
        const rawMode = String(acc.proxyMode || "inherit").trim().toLowerCase();
        if (rawMode === "direct") return { mode: "direct", proxy: null };
        if (rawMode === "custom") {
            const p = parseProxyUrl(acc.proxyUrl || "", "account");
            if (p && !isSelfBridgeProxy(p)) return { mode: "custom", proxy: p };
        }
    } catch {}
    return { mode: "inherit", proxy: null };
}

function ipv6ToBuffer(ip) {
    const clean = String(ip || "").replace(/^\[|\]$/g, "").split("%")[0];
    const halves = clean.split("::");
    if (halves.length > 2) return null;
    const parseGroups = (part) => {
        if (!part) return [];
        const items = part.split(":");
        const out = [];
        for (const it of items) {
            if (it.includes(".")) {
                const v4 = it.split(".").map(Number);
                if (v4.length !== 4 || v4.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
                out.push((v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]);
            } else {
                const n = Number.parseInt(it, 16);
                if (!Number.isInteger(n) || n < 0 || n > 0xffff) return null;
                out.push(n);
            }
        }
        return out;
    };
    const left = parseGroups(halves[0]);
    if (!left) return null;
    const right = halves.length === 2 ? parseGroups(halves[1]) : [];
    if (!right) return null;
    const missing = 8 - (left.length + right.length);
    if (missing < 0 || (halves.length === 1 && missing !== 0)) return null;
    const groups = [...left, ...new Array(missing).fill(0), ...right];
    const buf = Buffer.alloc(16);
    for (let i = 0; i < 8; i++) buf.writeUInt16BE(groups[i], i * 2);
    return buf;
}

function readExactBytes(socket, count, timeoutMs = DIAL_DEFAULT_TIMEOUT_MS) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let total = 0;
        let settled = false;
        const cleanup = () => {
            clearTimeout(timer);
            socket.off("data", onData);
            socket.off("error", onErr);
            socket.off("close", onClose);
            socket.off("end", onEnd);
        };
        const finish = (err, buf) => {
            if (settled) return;
            settled = true;
            cleanup();
            if (err) reject(err);
            else resolve(buf);
        };
        const onData = (chunk) => {
            if (settled) return;
            const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            chunks.push(b);
            total += b.length;
            if (total >= count) {
                settled = true;
                cleanup();
                socket.pause();
                const full = Buffer.concat(chunks, total);
                const want = full.subarray(0, count);
                const rest = full.subarray(count);
                if (rest.length > 0) socket.unshift(rest);
                resolve(want);
            }
        };
        const onErr = (err) => finish(err);
        const onClose = () => finish(new Error("socket_closed_during_handshake"));
        const onEnd = () => finish(new Error("socket_ended_during_handshake"));
        const timer = setTimeout(() => finish(Object.assign(new Error("handshake_timeout"), { code: "ETIMEDOUT" })), timeoutMs);
        socket.on("data", onData);
        socket.once("error", onErr);
        socket.once("close", onClose);
        socket.once("end", onEnd);
        socket.resume();
    });
}

function readUntilHeaderEnd(socket, maxBytes = 16384, timeoutMs = DIAL_DEFAULT_TIMEOUT_MS) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let total = 0;
        let settled = false;
        const cleanup = () => {
            clearTimeout(timer);
            socket.off("data", onData);
            socket.off("error", onErr);
            socket.off("close", onClose);
            socket.off("end", onEnd);
        };
        const finish = (err, head) => {
            if (settled) return;
            settled = true;
            cleanup();
            if (err) reject(err);
            else resolve(head);
        };
        const onData = (chunk) => {
            if (settled) return;
            const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            chunks.push(b);
            total += b.length;
            const full = Buffer.concat(chunks, total);
            const idx = full.indexOf("\r\n\r\n");
            if (idx !== -1) {
                settled = true;
                cleanup();
                socket.pause();
                const head = full.subarray(0, idx).toString("latin1");
                const rest = full.subarray(idx + 4);
                if (rest.length > 0) socket.unshift(rest);
                resolve(head);
                return;
            }
            if (total > maxBytes) finish(new Error("proxy_header_too_large"));
        };
        const onErr = (err) => finish(err);
        const onClose = () => finish(new Error("proxy_closed_during_connect"));
        const onEnd = () => finish(new Error("proxy_ended_during_connect"));
        const timer = setTimeout(() => finish(Object.assign(new Error("proxy_connect_timeout"), { code: "ETIMEDOUT" })), timeoutMs);
        socket.on("data", onData);
        socket.once("error", onErr);
        socket.once("close", onClose);
        socket.once("end", onEnd);
        socket.resume();
    });
}

function connectRawSocket(host, port, opts = {}) {
    const timeoutMs = Number.isFinite(Number(opts.timeoutMs)) ? Number(opts.timeoutMs) : DIAL_DEFAULT_TIMEOUT_MS;
    const useTls = Boolean(opts.tls);
    return new Promise((resolve, reject) => {
        let settled = false;
        let sock = null;
        const finish = (err, s) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            if (err) {
                try { s?.destroy(); } catch {}
                reject(err);
            } else {
                try { s.setNoDelay(true); } catch {}
                resolve(s);
            }
        };
        const timer = setTimeout(() => {
            finish(Object.assign(new Error(`connect_timeout:${host}:${port}`), { code: "ETIMEDOUT" }), sock);
        }, timeoutMs);
        try {
            if (useTls) {
                sock = tls.connect({
                    host,
                    port: Number(port),
                    servername: opts.servername || (net.isIP(host) ? undefined : host),
                    rejectUnauthorized: opts.rejectUnauthorized !== false,
                }, () => finish(null, sock));
            } else {
                sock = net.connect({ host, port: Number(port) }, () => finish(null, sock));
            }
            sock.once("error", (err) => finish(err, sock));
        } catch (err) {
            finish(err, sock);
        }
    });
}

function tagProxyError(err, proxy) {
    const e = err instanceof Error ? err : new Error(String(err || "proxy_error"));
    e.isProxyError = true;
    e.proxyLoopback = Boolean(proxy && proxy.isLoopback);
    e.proxyUrl = proxy ? proxy.redactedUrl : "";
    return e;
}

async function dialDirect(targetHost, targetPort, opts = {}) {
    const connectHost = opts.overrideIp || targetHost;
    return connectRawSocket(connectHost, targetPort, { timeoutMs: opts.timeoutMs });
}

async function dialViaHttpProxy(proxy, targetHost, targetPort, opts = {}) {
    const timeoutMs = Number.isFinite(Number(opts.timeoutMs)) ? Number(opts.timeoutMs) : DIAL_DEFAULT_TIMEOUT_MS;
    let sock;
    try {
        sock = await connectRawSocket(proxy.host, proxy.port, {
            timeoutMs,
            tls: proxy.protocol === "https",
            servername: tlsServernameForHost(proxy.host),
        });
    } catch (err) {
        throw tagProxyError(err, proxy);
    }
    try {
        const targetAddr = formatHostPort(targetHost, targetPort);
        const lines = [
            `CONNECT ${targetAddr} HTTP/1.1`,
            `Host: ${targetAddr}`,
            "Proxy-Connection: Keep-Alive",
        ];
        if (proxy.username || proxy.password) {
            const b64 = Buffer.from(`${proxy.username || ""}:${proxy.password || ""}`, "utf8").toString("base64");
            lines.push(`Proxy-Authorization: Basic ${b64}`);
        }
        lines.push("", "");
        sock.write(lines.join("\r\n"));
        const headerText = await readUntilHeaderEnd(sock, 16384, timeoutMs);
        const statusLine = headerText.split(/\r?\n/, 1)[0] || "";
        const m = statusLine.match(/^HTTP\/\d\.\d\s+(\d{3})/i);
        const statusCode = m ? Number(m[1]) : 0;
        if (statusCode !== 200) {
            throw Object.assign(new Error(`proxy_connect_http_${statusCode}`), { code: "EPROXYCONNECT", statusCode });
        }
        return sock;
    } catch (err) {
        try { sock.destroy(); } catch {}
        throw tagProxyError(err, proxy);
    }
}

async function dialViaSocks5Proxy(proxy, targetHost, targetPort, opts = {}) {
    const timeoutMs = Number.isFinite(Number(opts.timeoutMs)) ? Number(opts.timeoutMs) : DIAL_DEFAULT_TIMEOUT_MS;
    let sock;
    try {
        sock = await connectRawSocket(proxy.host, proxy.port, { timeoutMs });
    } catch (err) {
        throw tagProxyError(err, proxy);
    }
    try {
        const hasAuth = Boolean(proxy.username || proxy.password);
        const greeting = hasAuth ? Buffer.from([0x05, 0x02, 0x00, 0x02]) : Buffer.from([0x05, 0x01, 0x00]);
        sock.write(greeting);
        const methodReply = await readExactBytes(sock, 2, timeoutMs);
        if (methodReply[0] !== 0x05) throw new Error("socks5_invalid_version");
        const chosenMethod = methodReply[1];
        if (chosenMethod === 0xff) throw Object.assign(new Error("socks5_no_acceptable_auth"), { code: "ESOCKSAUTH" });
        if (chosenMethod === 0x02) {
            if (!hasAuth) throw Object.assign(new Error("socks5_auth_required"), { code: "ESOCKSAUTH" });
            const uBuf = Buffer.from(proxy.username || "", "utf8");
            const pBuf = Buffer.from(proxy.password || "", "utf8");
            if (uBuf.length > 255 || pBuf.length > 255) throw new Error("socks5_credentials_too_long");
            const authReq = Buffer.concat([
                Buffer.from([0x01, uBuf.length]),
                uBuf,
                Buffer.from([pBuf.length]),
                pBuf,
            ]);
            sock.write(authReq);
            const authRep = await readExactBytes(sock, 2, timeoutMs);
            if (authRep[1] !== 0x00) throw Object.assign(new Error("socks5_auth_failed"), { code: "ESOCKSAUTH" });
        } else if (chosenMethod !== 0x00) {
            throw new Error(`socks5_unsupported_method_${chosenMethod}`);
        }

        const cleanHost = String(targetHost || "").replace(/^\[|\]$/g, "");
        let addrPart;
        if (net.isIPv4(cleanHost)) {
            addrPart = Buffer.from([0x01, ...cleanHost.split(".").map(Number)]);
        } else if (net.isIPv6(cleanHost)) {
            const v6 = ipv6ToBuffer(cleanHost);
            if (!v6) throw new Error("socks5_invalid_ipv6");
            addrPart = Buffer.concat([Buffer.from([0x04]), v6]);
        } else {
            const hostBuf = Buffer.from(cleanHost, "utf8");
            if (hostBuf.length === 0 || hostBuf.length > 255) throw new Error("socks5_invalid_domain");
            addrPart = Buffer.concat([Buffer.from([0x03, hostBuf.length]), hostBuf]);
        }
        const portBuf = Buffer.alloc(2);
        portBuf.writeUInt16BE(Number(targetPort), 0);
        sock.write(Buffer.concat([Buffer.from([0x05, 0x01, 0x00]), addrPart, portBuf]));

        const repHead = await readExactBytes(sock, 4, timeoutMs);
        if (repHead[0] !== 0x05) throw new Error("socks5_invalid_reply_version");
        if (repHead[1] !== 0x00) throw Object.assign(new Error(`socks5_connect_failed_0x${repHead[1].toString(16)}`), { code: "ESOCKSCONNECT" });
        const atyp = repHead[3];
        if (atyp === 0x01) {
            await readExactBytes(sock, 6, timeoutMs);
        } else if (atyp === 0x04) {
            await readExactBytes(sock, 18, timeoutMs);
        } else if (atyp === 0x03) {
            const lenBuf = await readExactBytes(sock, 1, timeoutMs);
            await readExactBytes(sock, lenBuf[0] + 2, timeoutMs);
        } else {
            throw new Error(`socks5_unknown_atyp_${atyp}`);
        }
        return sock;
    } catch (err) {
        try { sock.destroy(); } catch {}
        throw tagProxyError(err, proxy);
    }
}

async function dialViaSocks4Proxy(proxy, targetHost, targetPort, opts = {}) {
    const timeoutMs = Number.isFinite(Number(opts.timeoutMs)) ? Number(opts.timeoutMs) : DIAL_DEFAULT_TIMEOUT_MS;
    let sock;
    try {
        sock = await connectRawSocket(proxy.host, proxy.port, { timeoutMs });
    } catch (err) {
        throw tagProxyError(err, proxy);
    }
    try {
        const cleanHost = String(targetHost || "").replace(/^\[|\]$/g, "");
        const portBuf = Buffer.alloc(2);
        portBuf.writeUInt16BE(Number(targetPort), 0);
        const userBuf = Buffer.from(proxy.username || "", "utf8");
        let reqBuf;
        if (net.isIPv4(cleanHost)) {
            reqBuf = Buffer.concat([
                Buffer.from([0x04, 0x01]),
                portBuf,
                Buffer.from(cleanHost.split(".").map(Number)),
                userBuf,
                Buffer.from([0x00]),
            ]);
        } else {
            // SOCKS4a domain resolution on proxy
            reqBuf = Buffer.concat([
                Buffer.from([0x04, 0x01]),
                portBuf,
                Buffer.from([0x00, 0x00, 0x00, 0x01]),
                userBuf,
                Buffer.from([0x00]),
                Buffer.from(cleanHost, "utf8"),
                Buffer.from([0x00]),
            ]);
        }
        sock.write(reqBuf);
        const rep = await readExactBytes(sock, 8, timeoutMs);
        if (rep[1] !== 0x5a) throw Object.assign(new Error(`socks4_rejected_0x${rep[1].toString(16)}`), { code: "ESOCKSCONNECT" });
        return sock;
    } catch (err) {
        try { sock.destroy(); } catch {}
        throw tagProxyError(err, proxy);
    }
}

async function dialUpstreamProxy(proxy, targetHost, targetPort, opts = {}) {
    if (!proxy || !proxy.host || !proxy.port) throw new Error("invalid_upstream_proxy");
    if (proxy.protocol === "socks5" || proxy.protocol === "socks5h" || proxy.protocol === "socks") {
        return dialViaSocks5Proxy(proxy, targetHost, targetPort, opts);
    }
    if (proxy.protocol === "socks4" || proxy.protocol === "socks4a") {
        return dialViaSocks4Proxy(proxy, targetHost, targetPort, opts);
    }
    return dialViaHttpProxy(proxy, targetHost, targetPort, opts);
}

// ===== Dynamic Route Resolution & Per-Account Local Loopback Bridge =====

function recordAccountRoute(accountId, info) {
    const id = sanitizeId(accountId);
    _lastRouteByAccount.set(id, {
        kind: String(info.kind || "direct"),
        label: String(info.label || "Direct / VPN"),
        proxyUrl: String(info.proxyUrl || ""),
        updatedAt: Date.now(),
    });
}

function getAccountLastRoute(accountId) {
    const id = sanitizeId(accountId);
    return _lastRouteByAccount.get(id) || null;
}

function isGateHost(host) {
    const clean = String(host || "").trim().toLowerCase().replace(/\.+$/, "");
    return GATE_HOSTS.has(clean);
}

function redactTelemetryText(text) {
    return String(text || "").replace(/([a-z0-9+.-]+:\/\/)([^/\s"'`@]+@)/gi, "$1***@");
}

function appendTelemetryEvent(level, text, route = "", persistOpts = {}) {
    const ts = Math.floor(Date.now() / 1000);
    _telemetryState.events.push({
        ts,
        level: String(level || "info"),
        text: redactTelemetryText(text),
        route: redactTelemetryText(route),
    });
    if (_telemetryState.events.length > 60) {
        _telemetryState.events.splice(0, _telemetryState.events.length - 60);
    }
    scheduleTelemetryPersist(persistOpts);
}

function scheduleTelemetryPersist(opts = {}) {
    if (opts.skipPersist) return;
    if (opts.immediate) {
        if (_telemetryFlushTimer) {
            clearTimeout(_telemetryFlushTimer);
            _telemetryFlushTimer = null;
        }
        persistTelemetryNow();
        return;
    }
    if (_telemetryFlushTimer) return;
    _telemetryFlushTimer = setTimeout(() => {
        _telemetryFlushTimer = null;
        persistTelemetryNow();
    }, 300);
    _telemetryFlushTimer.unref?.();
}

function persistTelemetryNow() {
    try {
        const file = getTelemetryPath();
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(_telemetryState, null, 2), { encoding: "utf8", mode: 0o600 });
        fs.renameSync(tmp, file);
    } catch {}
}

function getNetworkTelemetrySnapshot() {
    return {
        ..._telemetryState,
        events: _telemetryState.events.map((e) => ({ ...e })),
    };
}

function observeLsLogLine(profileKey, line) {
    const raw = String(line || "");
    if (!raw) return null;
    const low = raw.toLowerCase();
    const key = sanitizeId(profileKey || "default");
    const lastGate = _lastGateEndpointByAccount.get(key) || _lastGateEndpointByAccount.get("default") || null;
    const activeRoute = _lastRouteByAccount.get(key)?.label || lastGate?.label || "";

    if (low.includes("streamgeneratecontent") && low.includes("responseid:")) {
        _telemetryState.lastModelAnswerAt = Math.floor(Date.now() / 1000);
        _telemetryState.lastModelAnswerRoute = redactTelemetryText(activeRoute);
        _telemetryState.statusHint = "ok";
        _telemetryState.statusModel = "";
        appendTelemetryEvent("success", "Модель успешно ответила", activeRoute);
        return "answer";
    }
    if (
        low.includes("user location is not supported") ||
        low.includes("\"reason\": \"unsupported_location\"") ||
        low.includes("\"reason\":\"unsupported_location\"") ||
        (low.includes("onboarduser") && low.includes("403"))
    ) {
        _telemetryState.lastRefusal400At = Math.floor(Date.now() / 1000);
        _telemetryState.statusHint = "refused_400";
        if (lastGate && lastGate.gateHost && lastGate.ip) {
            noteGateNodeOutcome(lastGate.gateHost, lastGate.ip, { refused400: true, err: "region_400" });
        }
        appendTelemetryEvent("warn", "Зафиксирован отказ 400/геоблок — переключение узла обхода", activeRoute);
        return "refused_400";
    }
    if (low.includes("401") && (low.includes("unauthorized") || low.includes("unauthenticated"))) {
        _telemetryState.statusHint = "unauthorized_401";
        appendTelemetryEvent("warn", "Истекла авторизация аккаунта (HTTP 401)", activeRoute);
        return "unauthorized_401";
    }
    if (low.includes("429") && (low.includes("resource_exhausted") || low.includes("quota"))) {
        _telemetryState.statusHint = "quota_429";
        return "quota_429";
    }
    if (low.includes("503") && (low.includes("no capacity") || low.includes("unavailable") || low.includes("overloaded"))) {
        _telemetryState.statusHint = "overload_503";
        return "overload_503";
    }
    return null;
}

// ===== Wire-format DNS, DoH (HTTP/2), DoT (RFC 7858), DNS-AI Feed & Smart Verification =====

function buildDnsQueryPacket(hostname, qtype = 1, txId = crypto.randomInt(1, 0xffff)) {
    const clean = String(hostname || "").trim().replace(/\.+$/, "");
    const labels = clean ? clean.split(".").filter(Boolean) : [];
    const nameParts = [];
    for (const lbl of labels) {
        const b = Buffer.from(lbl, "ascii");
        if (b.length === 0 || b.length > 63) throw new Error("invalid_dns_label");
        nameParts.push(Buffer.from([b.length]), b);
    }
    nameParts.push(Buffer.from([0x00]));
    const header = Buffer.alloc(12);
    header.writeUInt16BE(txId & 0xffff, 0);
    header.writeUInt16BE(0x0100, 2); // Standard query, Recursion Desired
    header.writeUInt16BE(1, 4); // QDCOUNT
    const tail = Buffer.alloc(4);
    tail.writeUInt16BE(qtype, 0);
    tail.writeUInt16BE(1, 2); // IN class
    return Buffer.concat([header, ...nameParts, tail]);
}

function skipDnsName(buf, offset) {
    let pos = offset;
    let jumps = 0;
    while (pos < buf.length && jumps++ < 64) {
        const len = buf[pos];
        if (len === 0) return pos + 1;
        if ((len & 0xc0) === 0xc0) {
            return pos + 2 <= buf.length ? pos + 2 : -1;
        }
        pos += 1 + len;
    }
    return -1;
}

function parseDnsAnswerPacket(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 12) return { records: [], minTtl: 0 };
    const qdcount = buf.readUInt16BE(4);
    const ancount = buf.readUInt16BE(6);
    let pos = 12;
    for (let i = 0; i < qdcount; i++) {
        pos = skipDnsName(buf, pos);
        if (pos < 0 || pos + 4 > buf.length) return { records: [], minTtl: 0 };
        pos += 4;
    }
    const records = [];
    let minTtl = 300;
    for (let i = 0; i < ancount && pos < buf.length; i++) {
        pos = skipDnsName(buf, pos);
        if (pos < 0 || pos + 10 > buf.length) break;
        const rtype = buf.readUInt16BE(pos);
        const rclass = buf.readUInt16BE(pos + 2);
        const ttl = buf.readUInt32BE(pos + 4);
        const rdlen = buf.readUInt16BE(pos + 8);
        pos += 10;
        if (pos + rdlen > buf.length) break;
        if (rclass === 1 && rtype === 1 && rdlen === 4) {
            const ip = `${buf[pos]}.${buf[pos + 1]}.${buf[pos + 2]}.${buf[pos + 3]}`;
            records.push({ type: "A", address: ip, ttl });
            if (ttl > 0 && ttl < minTtl) minTtl = ttl;
        } else if (rclass === 1 && rtype === 28 && rdlen === 16) {
            const parts = [];
            for (let g = 0; g < 16; g += 2) {
                parts.push(buf.readUInt16BE(pos + g).toString(16));
            }
            const ip = parts.join(":");
            records.push({ type: "AAAA", address: ip, ttl });
            if (ttl > 0 && ttl < minTtl) minTtl = ttl;
        }
        pos += rdlen;
    }
    return { records, minTtl: Math.max(15, Math.min(300, minTtl)) };
}

function isPublicIp(ip) {
    const s = String(ip || "").trim().toLowerCase();
    const kind = net.isIP(s);
    if (!kind || DPI_STUB_IPS.has(s)) return false;
    if (kind === 4) {
        const p = s.split(".").map(Number);
        if (p[0] === 10 || p[0] === 127 || p[0] === 0) return false;
        if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return false;
        if (p[0] === 192 && p[1] === 168) return false;
        if (p[0] === 169 && p[1] === 254) return false;
        if (p[0] === 100 && p[1] >= 64 && p[1] <= 127) return false;
        if (p[0] >= 224) return false;
        return true;
    }
    if (s === "::1" || s === "::" || s.startsWith("fe80:") || s.startsWith("fc") || s.startsWith("fd") || s.startsWith("ff")) {
        return false;
    }
    return true;
}

function ipNetblock16(ip) {
    if (net.isIPv4(ip)) {
        const p = ip.split(".");
        return `4:${p[0]}.${p[1]}`;
    }
    const buf = ipv6ToBuffer(ip);
    if (!buf) return "";
    return `6:${buf.subarray(0, 6).toString("hex")}`;
}

/**
 * Classifies candidate DNS answer IPs against reference resolvers (8.8.8.8 / 1.1.1.1)
 * and known proxy sets, mirroring ref_unlocker::resolvers::classify.
 */
function classifyDnsIps(candidateIps, referenceIps, knownProxyIps = []) {
    const cleanCand = (candidateIps || []).filter(isPublicIp);
    const cleanRef = (referenceIps || []).filter(isPublicIp);
    if (cleanCand.length === 0) return "unknown";
    const knownSet = new Set((knownProxyIps || []).filter(isPublicIp).map((x) => x.toLowerCase()));
    if (cleanCand.some((ip) => knownSet.has(ip.toLowerCase()))) return "substituted";
    if (cleanRef.length === 0) return "unknown";
    const refBlocks = new Set(cleanRef.map(ipNetblock16));
    if (cleanCand.some((ip) => refBlocks.has(ipNetblock16(ip)))) {
        return "passthrough";
    }
    return knownSet.size === 0 ? "substituted" : "sibling";
}

function parseDnsAiEndpointsPayload(rawInput) {
    let data = rawInput;
    if (typeof rawInput === "string" || Buffer.isBuffer(rawInput)) {
        data = JSON.parse(String(rawInput));
    }
    if (!data || typeof data !== "object") throw new Error("invalid_endpoints_json");
    const serial = Number(data.serial || 0);
    if (!Number.isInteger(serial) || serial < 1) throw new Error("invalid_endpoints_serial");
    let pathVal = DNS_AI_ENDPOINT.path;
    if (typeof data.path === "string" && data.path.startsWith("/") && data.path.length <= 128) {
        pathVal = data.path;
    }
    const addrs = [];
    const seen = new Set();
    const rawList = Array.isArray(data.addrs) ? data.addrs : (Array.isArray(data.ips) ? data.ips : []);
    for (const item of rawList) {
        const ip = String(item || "").trim();
        if (isPublicIp(ip) && !seen.has(ip)) {
            seen.add(ip);
            addrs.push(ip);
            if (addrs.length >= 16) break;
        }
    }
    if (addrs.length === 0) throw new Error("empty_endpoints_addrs");
    return { serial, path: pathVal, addrs };
}

function loadDnsAiFeedFromDisk() {
    if (_dnsAiFeedCache.loaded) return;
    _dnsAiFeedCache.loaded = true;
    try {
        const p = getDnsAiCachePath();
        if (fs.existsSync(p)) {
            const parsed = JSON.parse(fs.readFileSync(p, "utf8"));
            if (parsed && Number(parsed.serial) >= DNS_AI_ENDPOINT.builtinSerial && Array.isArray(parsed.addrs) && parsed.addrs.length > 0) {
                const validAddrs = parsed.addrs.filter(isPublicIp);
                if (validAddrs.length > 0) {
                    _dnsAiFeedCache.serial = Number(parsed.serial);
                    _dnsAiFeedCache.addrs = validAddrs;
                    _dnsAiFeedCache.fetchedAt = Number(parsed.fetchedAt || 0);
                }
            }
        }
    } catch {}
}

async function refreshDnsAiEndpointsIfNeeded(opts = {}) {
    loadDnsAiFeedFromDisk();
    const now = Date.now();
    if (!opts.force && _dnsAiFeedCache.fetchedAt > 0 && now - _dnsAiFeedCache.fetchedAt < DNS_AI_REFRESH_MS) {
        return _dnsAiFeedCache.addrs;
    }
    if (!opts.force && _dnsAiFeedCache.lastAttemptAt > 0 && now - _dnsAiFeedCache.lastAttemptAt < DNS_AI_RETRY_COOLDOWN_MS) {
        return _dnsAiFeedCache.addrs;
    }
    _dnsAiFeedCache.lastAttemptAt = now;
    try {
        const fetchUrlLimited = (urlStr, depth = 0) => new Promise((resolve, reject) => {
            const req = https.get(urlStr, {
                timeout: 6000,
                headers: { "User-Agent": "AveMariaPatcher/1.0", Accept: "application/json" },
            }, (res) => {
                if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && depth < 2) {
                    res.resume();
                    let loc;
                    try { loc = new URL(res.headers.location, urlStr); } catch (e) { reject(e); return; }
                    if (!/^(?:raw\.githubusercontent\.com|github\.com)$/i.test(loc.hostname)) {
                        reject(new Error("disallowed_redirect_host"));
                        return;
                    }
                    fetchUrlLimited(loc.toString(), depth + 1).then(resolve, reject);
                    return;
                }
                if (res.statusCode !== 200) {
                    res.resume();
                    reject(new Error(`http_${res.statusCode || 0}`));
                    return;
                }
                const ch = [];
                let total = 0;
                res.on("data", (d) => {
                    total += d.length;
                    if (total <= 65536) ch.push(d);
                });
                res.on("end", () => resolve(Buffer.concat(ch).toString("utf8")));
                res.once("error", reject);
            });
            req.once("timeout", () => { try { req.destroy(new Error("timeout")); } catch {} });
            req.once("error", reject);
        });
        const fetchBody = typeof opts.fetchEndpointsJson === "function"
            ? await opts.fetchEndpointsJson(DNS_AI_ENDPOINT.feedUrl)
            : await fetchUrlLimited(DNS_AI_ENDPOINT.feedUrl, 0);
        const parsed = parseDnsAiEndpointsPayload(fetchBody);
        if (parsed.serial >= DNS_AI_ENDPOINT.builtinSerial) {
            _dnsAiFeedCache.serial = parsed.serial;
            _dnsAiFeedCache.addrs = parsed.addrs;
            _dnsAiFeedCache.fetchedAt = Date.now();
            try {
                const file = getDnsAiCachePath();
                fs.mkdirSync(path.dirname(file), { recursive: true });
                const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
                fs.writeFileSync(tmp, JSON.stringify({
                    serial: parsed.serial,
                    addrs: parsed.addrs,
                    fetchedAt: Math.floor(_dnsAiFeedCache.fetchedAt / 1000),
                }, null, 2), { encoding: "utf8", mode: 0o600 });
                fs.renameSync(tmp, file);
            } catch {}
            appendTelemetryEvent("info", `Обновлены узлы DNS-AI (серия #${parsed.serial}, узлов: ${parsed.addrs.length})`);
        }
    } catch {}
    return _dnsAiFeedCache.addrs;
}

function queryUdpDns(ip, port, queryBuf, timeoutMs = 1800) {
    return new Promise((resolve, reject) => {
        let settled = false;
        const sock = dgram.createSocket(net.isIPv6(ip) ? "udp6" : "udp4");
        const finish = (err, res) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            try { sock.close(); } catch {}
            if (err) reject(err);
            else resolve(res);
        };
        const timer = setTimeout(() => finish(new Error("udp_dns_timeout")), timeoutMs);
        sock.once("error", (err) => finish(err));
        sock.once("message", (msg) => finish(null, parseDnsAnswerPacket(msg)));
        sock.send(queryBuf, Number(port || 53), ip, (err) => {
            if (err) finish(err);
        });
    });
}

function queryDotServer(host, port, queryBuf, timeoutMs = 2500, opts = {}) {
    return new Promise((resolve, reject) => {
        let settled = false;
        let sock = null;
        const finish = (err, val) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            try { sock?.destroy(); } catch {}
            if (err) reject(err);
            else resolve(val);
        };
        const timer = setTimeout(() => finish(new Error("dot_timeout")), timeoutMs);
        const lenBuf = Buffer.alloc(2);
        lenBuf.writeUInt16BE(queryBuf.length, 0);
        const frame = Buffer.concat([lenBuf, queryBuf]);
        let chunks = [];
        let total = 0;
        let expected = -1;
        try {
            sock = tls.connect({
                host: opts.connectIp || host,
                port: Number(port || 853),
                servername: tlsServernameForHost(host),
                rejectUnauthorized: opts.rejectUnauthorized !== false,
            }, () => {
                sock.write(frame);
            });
            sock.on("data", (d) => {
                const b = Buffer.isBuffer(d) ? d : Buffer.from(d);
                chunks.push(b);
                total += b.length;
                const full = Buffer.concat(chunks, total);
                if (expected === -1 && full.length >= 2) {
                    expected = full.readUInt16BE(0);
                }
                if (expected >= 0 && full.length >= 2 + expected) {
                    finish(null, parseDnsAnswerPacket(full.subarray(2, 2 + expected)));
                }
            });
            sock.once("error", (e) => finish(e));
            sock.once("end", () => {
                if (!settled) finish(new Error("dot_eof"));
            });
        } catch (err) {
            finish(err);
        }
    });
}

function queryDohServer(connectIp, sniHost, port, reqPath, queryBuf, timeoutMs = 2500, opts = {}) {
    const tryH2 = Boolean(http2 && opts.forceHttp1 !== true);
    if (tryH2) {
        return new Promise((resolve, reject) => {
            let settled = false;
            let client = null;
            let rawTlsSock = null;
            const finish = (err, val) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                try { client?.close(); client?.destroy(); } catch {}
                try { rawTlsSock?.destroy(); } catch {}
                if (err) reject(err);
                else resolve(val);
            };
            const timer = setTimeout(() => finish(new Error("doh_h2_timeout")), timeoutMs);
            try {
                const authority = `https://${formatHostPort(sniHost, port || 443)}`;
                client = http2.connect(authority, {
                    rejectUnauthorized: opts.rejectUnauthorized !== false,
                    createConnection: () => {
                        rawTlsSock = tls.connect({
                            host: connectIp || sniHost,
                            port: Number(port || 443),
                            servername: tlsServernameForHost(sniHost),
                            ALPNProtocols: ["h2"],
                            rejectUnauthorized: opts.rejectUnauthorized !== false,
                        });
                        rawTlsSock.once("error", () => {});
                        return rawTlsSock;
                    },
                });
                client.once("error", (err) => finish(err));
                const req = client.request({
                    ":method": "POST",
                    ":path": reqPath || "/dns-query",
                    "content-type": "application/dns-message",
                    accept: "application/dns-message",
                    "content-length": queryBuf.length,
                });
                const chunks = [];
                let status = 0;
                req.once("response", (headers) => {
                    status = Number(headers[":status"] || 0);
                });
                req.on("data", (d) => chunks.push(d));
                req.once("end", () => {
                    if (status !== 200) {
                        finish(new Error(`doh_http_${status}`));
                        return;
                    }
                    finish(null, parseDnsAnswerPacket(Buffer.concat(chunks)));
                });
                req.once("error", (err) => finish(err));
                req.end(queryBuf);
            } catch (err) {
                finish(err);
            }
        });
    }
    return new Promise((resolve, reject) => {
        let settled = false;
        const finish = (err, val) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            if (err) reject(err);
            else resolve(val);
        };
        const req = https.request({
            host: connectIp || sniHost,
            port: Number(port || 443),
            servername: tlsServernameForHost(sniHost),
            method: "POST",
            path: reqPath || "/dns-query",
            headers: {
                Host: sniHost,
                "Content-Type": "application/dns-message",
                Accept: "application/dns-message",
                "Content-Length": queryBuf.length,
            },
            rejectUnauthorized: opts.rejectUnauthorized !== false,
        }, (res) => {
            const chunks = [];
            res.on("data", (d) => chunks.push(d));
            res.once("end", () => {
                if (res.statusCode !== 200) {
                    finish(new Error(`doh_http_${res.statusCode || 0}`));
                    return;
                }
                finish(null, parseDnsAnswerPacket(Buffer.concat(chunks)));
            });
            res.once("error", (e) => finish(e));
        });
        const timer = setTimeout(() => { try { req.destroy(); } catch {} finish(new Error("doh_http1_timeout")); }, timeoutMs);
        req.once("error", (e) => finish(e));
        req.end(queryBuf);
    });
}

function decodeHttpChunkedBody(rawBody) {
    const out = [];
    let pos = 0;
    while (pos < rawBody.length) {
        const lineEnd = rawBody.indexOf("\r\n", pos);
        if (lineEnd === -1) return null;
        const sizeHex = rawBody.slice(pos, lineEnd).split(";")[0].trim();
        const size = Number.parseInt(sizeHex, 16);
        if (!Number.isFinite(size) || size < 0) return null;
        pos = lineEnd + 2;
        if (size === 0) return Buffer.concat(out).toString("utf8");
        if (pos + size + 2 > rawBody.length) return null;
        out.push(Buffer.from(rawBody.slice(pos, pos + size), "latin1"));
        pos += size + 2;
    }
    return null;
}

/**
 * Probes a candidate IP:port with target gate host SNI (`POST /v1internal:loadCodeAssist`),
 * verifying real certificate AND absence of `User location is not supported` HTTP 400.
 */
function probeGateSniEndpoint(gateHost, ip, port = 443, opts = {}) {
    const timeoutMs = Number(opts.timeoutMs || 3500);
    const started = Date.now();
    return new Promise((resolve) => {
        let settled = false;
        let sock = null;
        const finish = (res) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            try { sock?.destroy(); } catch {}
            resolve({ ...res, latencyMs: Math.max(1, Date.now() - started) });
        };
        const timer = setTimeout(() => finish({ ok: false, refused400: false, statusCode: 0, error: "probe_timeout" }), timeoutMs);
        try {
            sock = tls.connect({
                host: ip,
                port: Number(port || 443),
                servername: tlsServernameForHost(gateHost),
                rejectUnauthorized: opts.rejectUnauthorized !== false,
            }, () => {
                sock.write(
                    `POST /v1internal:loadCodeAssist HTTP/1.1\r\n` +
                    `Host: ${gateHost}\r\n` +
                    `Content-Type: application/json\r\n` +
                    `Content-Length: 2\r\n` +
                    `Accept-Encoding: identity\r\n` +
                    `Connection: close\r\n\r\n{}`
                );
            });
            let raw = "";
            const checkDone = (ended = false) => {
                const hdrEnd = raw.indexOf("\r\n\r\n");
                if (hdrEnd === -1) return;
                const head = raw.slice(0, hdrEnd);
                const statusMatch = head.split(/\r?\n/, 1)[0]?.match(/^HTTP\/\d\.\d\s+(\d{3})/i);
                const statusCode = statusMatch ? Number(statusMatch[1]) : 0;
                const body = raw.slice(hdrEnd + 4);
                const lowerHead = head.toLowerCase();
                let decodedBody = body;
                if (lowerHead.includes("transfer-encoding:") && lowerHead.includes("chunked")) {
                    const dec = decodeHttpChunkedBody(body);
                    if (dec === null && !ended) return;
                    if (dec !== null) decodedBody = dec;
                } else {
                    const clMatch = lowerHead.match(/^content-length:\s*(\d+)/m);
                    if (clMatch) {
                        const need = Number(clMatch[1]);
                        if (body.length < need && !ended) return;
                    }
                }
                const lowBody = decodedBody.toLowerCase();
                const refused400 =
                    lowBody.includes("user location is not supported") ||
                    lowBody.includes("unsupported_location") ||
                    (statusCode === 403 && lowBody.includes("country"));
                const blockedHttp = refused400 || statusCode === 407 || statusCode === 451;
                finish({
                    ok: statusCode > 0 && !blockedHttp,
                    refused400,
                    statusCode,
                    error: refused400 ? "http_400_geoblocked" : "",
                });
            };
            sock.on("data", (d) => {
                if (raw.length < 16384) {
                    raw += d.toString("latin1");
                    checkDone(false);
                }
            });
            sock.once("end", () => checkDone(true));
            sock.once("error", (err) => finish({ ok: false, refused400: false, statusCode: 0, error: String(err?.code || err?.message || err) }));
        } catch (err) {
            finish({ ok: false, refused400: false, statusCode: 0, error: String(err?.message || err) });
        }
    });
}

function gateHealthKey(host, ip) {
    return `${String(host || "").toLowerCase()}|${String(ip || "").toLowerCase()}`;
}

function noteGateNodeOutcome(host, ip, outcome = {}) {
    const key = gateHealthKey(host, ip);
    if (outcome.ok) {
        _gateNodeHealth.delete(key);
        return;
    }
    const prev = _gateNodeHealth.get(key) || { fails: 0, benchUntil: 0, lastErr: "", last400At: 0 };
    const nextFails = prev.fails + 1;
    const step = Math.min(PENALTY_STEPS_MS.length - 1, Math.max(0, nextFails - 1));
    const benchMs = outcome.refused400 ? Math.max(PENALTY_STEPS_MS[step], 10 * 60 * 1000) : PENALTY_STEPS_MS[step];
    _gateNodeHealth.set(key, {
        fails: nextFails,
        benchUntil: Date.now() + benchMs,
        lastErr: String(outcome.err || ""),
        last400At: outcome.refused400 ? Date.now() : prev.last400At,
    });
}

function isGateNodeBenched(host, ip) {
    const st = _gateNodeHealth.get(gateHealthKey(host, ip));
    if (!st) return false;
    if (Date.now() >= st.benchUntil) return false;
    return true;
}

function resetDnsBypassCache() {
    _gatePoolCache.clear();
    _gateNodeHealth.clear();
    _dnsAiWarmPromise = null;
}

function stopDnsBypassWarmLoop() {
    if (_dnsWarmTimer) {
        clearInterval(_dnsWarmTimer);
        _dnsWarmTimer = null;
    }
}

async function queryProviderForHost(providerName, host, netCfg, opts = {}) {
    const q = buildDnsQueryPacket(host, 1);
    if (providerName === "dns-ai.ru") {
        const addrs = Array.isArray(opts.dnsAiAddrs) ? opts.dnsAiAddrs : await refreshDnsAiEndpointsIfNeeded(opts);
        const v4Addrs = addrs.filter((a) => net.isIPv4(a) && !isDnsAiAddrBenched(a));
        const v6Addrs = addrs.filter((a) => net.isIPv6(a) && !isDnsAiAddrBenched(a));
        for (const ip of [...v4Addrs, ...v6Addrs]) {
            try {
                const res = await queryDohServer(ip, DNS_AI_ENDPOINT.host, 443, DNS_AI_ENDPOINT.path, q, net.isIPv6(ip) ? 1200 : 2200, opts);
                const ips = res.records.filter((r) => r.type === "A" && isPublicIp(r.address)).map((r) => r.address);
                if (ips.length > 0) return ips;
            } catch {
                _dnsAiAddrHealth.set(ip, { fails: (_dnsAiAddrHealth.get(ip)?.fails || 0) + 1, benchUntil: Date.now() + 60000 });
            }
        }
        return [];
    }
    if (providerName === "custom") {
        const specs = (netCfg.customDnsServers || []).map(parseCustomDnsToken).filter(Boolean);
        for (const spec of specs) {
            try {
                let res;
                if (spec.kind === "doh") res = await queryDohServer(null, spec.host, spec.port, spec.path, q, 2500, opts);
                else if (spec.kind === "dot") res = await queryDotServer(spec.host, spec.port, q, 2500, opts);
                else res = await queryUdpDns(spec.host, spec.port, q, 1800);
                const ips = res.records.filter((r) => r.type === "A" && isPublicIp(r.address)).map((r) => r.address);
                if (ips.length > 0) return ips;
            } catch {}
        }
    }
    return [];
}

function isDnsAiAddrBenched(ip) {
    const h = _dnsAiAddrHealth.get(ip);
    return Boolean(h && Date.now() < h.benchUntil);
}

async function resolveVerifiedGateCandidates(targetHost, netCfg, opts = {}) {
    const cleanHost = String(targetHost || "").trim().toLowerCase().replace(/\.+$/, "");
    if (!isGateHost(cleanHost)) return [];
    const customList = Array.isArray(netCfg.customDnsServers) ? netCfg.customDnsServers : [];
    const wantCustom = customList.length > 0;
    const wantDnsAi = netCfg.dnsAiEnabled === true || (netCfg.mode === "dns_ai" && !wantCustom);
    if (!wantDnsAi && !wantCustom) return [];

    const qRef = buildDnsQueryPacket(cleanHost, 1);
    const refServers = Array.isArray(opts.referenceDns) ? opts.referenceDns : REFERENCE_DNS_V4;
    const refPromise = refServers.length > 0
        ? Promise.all(
            refServers.map((srv) => queryUdpDns(srv, 53, qRef, 1200).then((r) => r.records.map((x) => x.address)).catch(() => []))
        ).then((lists) => [...new Set(lists.flat().filter(isPublicIp))])
        : Promise.resolve([]);

    const order = sanitizeProviderOrder(netCfg.dnsProviderOrder).filter((name) => {
        if (name === "dns-ai.ru") return wantDnsAi;
        if (name === "custom") return wantCustom;
        return false;
    });

    const acceptVerdict = (providerName, verdict, refIps) => {
        if (verdict === "substituted") return true;
        if (providerName === "custom" && verdict !== "unknown") return true;
        return verdict === "unknown" && refIps.length === 0;
    };

    const providerHits = [];
    if (netCfg.dnsRotation === true) {
        const results = await Promise.all(
            order.map((name) => queryProviderForHost(name, cleanHost, netCfg, opts).then((ips) => ({ name, ips })))
        );
        const refIps = await refPromise;
        for (const r of results) {
            if (r.ips.length === 0) continue;
            const verdict = classifyDnsIps(r.ips, refIps);
            if (acceptVerdict(r.name, verdict, refIps)) {
                for (const ip of r.ips) {
                    providerHits.push({ ip, provider: r.name, verdict });
                }
            }
        }
    } else if (order.length > 0) {
        const firstName = order[0];
        const [ips, refIps] = await Promise.all([queryProviderForHost(firstName, cleanHost, netCfg, opts), refPromise]);
        const verdict = classifyDnsIps(ips, refIps);
        if (acceptVerdict(firstName, verdict, refIps)) {
            for (const ip of ips) {
                providerHits.push({ ip, provider: firstName, verdict });
            }
        }
    }

    const dedup = [];
    const seenIp = new Set();
    for (const h of providerHits) {
        if (seenIp.has(h.ip) || isGateNodeBenched(cleanHost, h.ip)) continue;
        seenIp.add(h.ip);
        dedup.push(h);
    }

    const verified = [];
    for (const entry of dedup) {
        const probeFn = typeof opts.probeGateFn === "function" ? opts.probeGateFn : probeGateSniEndpoint;
        const p = await probeFn(cleanHost, entry.ip, 443, opts);
        if (p.ok && !p.refused400) {
            noteGateNodeOutcome(cleanHost, entry.ip, { ok: true });
            verified.push({
                kind: "dns_sni",
                overrideIp: entry.ip,
                provider: entry.provider,
                verdict: entry.verdict,
                latencyMs: p.latencyMs,
                allowFailover: true,
                source: entry.provider,
                label: entry.provider === "custom"
                    ? `Custom DNS (${entry.ip})`
                    : `DNS-AI DoH (${entry.ip})`,
            });
        } else {
            noteGateNodeOutcome(cleanHost, entry.ip, { refused400: p.refused400, err: p.error || `http_${p.statusCode}` });
        }
    }
    verified.sort((a, b) => a.latencyMs - b.latencyMs);
    if (verified.length > 0) {
        _gatePoolCache.set(cleanHost, { updatedAt: Date.now(), candidates: verified });
    }
    return verified;
}

function warmDnsBypass(netCfgInput = null, opts = {}) {
    const cfg = sanitizeNetworkConfig(netCfgInput || loadNetworkConfig());
    if (!cfg.enabled || !cfg.bypass400 || (!cfg.dnsAiEnabled && cfg.customDnsServers.length === 0)) {
        return Promise.resolve([]);
    }
    if (_dnsAiWarmPromise && !opts.force) return _dnsAiWarmPromise;
    _dnsAiWarmPromise = (async () => {
        try {
            const out = [];
            for (const h of GATE_HOSTS) {
                const c = await resolveVerifiedGateCandidates(h, cfg, opts);
                if (c.length > 0) out.push(...c);
            }
            return out;
        } finally {
            _dnsAiWarmPromise = null;
        }
    })();
    return _dnsAiWarmPromise;
}

function startDnsBypassWarmLoop() {
    if (_dnsWarmTimer) return;
    void warmDnsBypass().catch(() => {});
    _dnsWarmTimer = setInterval(() => {
        void warmDnsBypass().catch(() => {});
    }, GATE_POOL_TTL_MS);
    _dnsWarmTimer.unref?.();
}

function getCachedVerifiedGateCandidates(host) {
    const cleanHost = String(host || "").trim().toLowerCase().replace(/\.+$/, "");
    const cached = _gatePoolCache.get(cleanHost);
    if (!cached || Date.now() - cached.updatedAt > GATE_POOL_TTL_MS) return [];
    return cached.candidates.filter((c) => !isGateNodeBenched(cleanHost, c.overrideIp));
}

function isRetryableProxyError(err) {
    if (!err || (!err.isProxyError && !err.isDnsRouteError)) return false;
    const code = String(err.code || "").toUpperCase();
    if (code === "ECONNREFUSED" || code === "EHOSTUNREACH" || code === "ENETUNREACH" || code === "ETIMEDOUT" || code === "ECONNRESET") {
        return true;
    }
    if (code === "EPROXYCONNECT" && err.proxyLoopback) {
        const st = Number(err.statusCode || 0);
        return st === 502 || st === 503 || st === 504;
    }
    return Boolean(err.isDnsRouteError);
}

function dedupeRouteCandidates(candidates) {
    const seen = new Set();
    const out = [];
    for (const c of candidates) {
        const key = c.kind === "proxy" && c.proxy
            ? `proxy:${c.proxy.protocol}:${c.proxy.hostPort}:${c.proxy.username || ""}`
            : `${c.kind}:${c.overrideIp || ""}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(c);
    }
    return out;
}

/**
 * Resolves an ordered list of outbound route candidates for (accountId, targetHost, targetPort).
 * Respects:
 *  0. Loopback target -> ALWAYS direct
 *  1. Per-account override (`direct` | `custom` | `inherit`)
 *  2. Global `agy_network.json` (`auto` | `dns_ai` | `direct` | `custom`)
 *  3. OAuth hosts NEVER go through DNS-AI IP substitution; only 3 gate hosts use DNS-AI / Custom DNS SNI
 */
async function resolveRouteCandidates(accountId, targetHost, targetPort = 443, opts = {}) {
    if (isLoopbackHost(targetHost)) {
        return [{ kind: "direct", source: "loopback", label: "Loopback" }];
    }
    const netCfg = opts.networkConfig ? sanitizeNetworkConfig(opts.networkConfig) : loadNetworkConfig();
    const accOverride = opts.accountProxy !== undefined
        ? opts.accountProxy
        : getAccountProxyOverride(accountId);

    const makeDirectCandidate = (baseLabel = "Direct / VPN") => (
        { kind: "direct", source: "direct", label: baseLabel }
    );

    // Priority 1: Per-Account Proxy Override
    if (accOverride && accOverride.mode === "direct") {
        return [makeDirectCandidate("Account Direct / VPN")];
    }
    if (accOverride && accOverride.mode === "custom" && accOverride.proxy && !isSelfBridgeProxy(accOverride.proxy)) {
        return [{
            kind: "proxy",
            proxy: accOverride.proxy,
            allowFailover: false,
            source: "account",
            label: `Account ${accOverride.proxy.protocol.toUpperCase()} (${accOverride.proxy.hostPort})`,
        }];
    }

    const canDnsBypass = Boolean(
        netCfg.enabled &&
        netCfg.bypass400 !== false &&
        Number(targetPort) === 443 &&
        isGateHost(targetHost) &&
        (netCfg.dnsAiEnabled === true || netCfg.mode === "dns_ai" || (Array.isArray(netCfg.customDnsServers) && netCfg.customDnsServers.length > 0))
    );

    const gatherDnsCandidates = async () => {
        if (!canDnsBypass) return [];
        if (typeof opts.resolveDnsAi === "function") {
            return (await opts.resolveDnsAi(targetHost, netCfg, opts)) || [];
        }
        const cached = getCachedVerifiedGateCandidates(targetHost);
        if (cached.length > 0) return cached;
        if (opts.probeDnsAi) {
            return await resolveVerifiedGateCandidates(targetHost, netCfg, opts);
        }
        return [];
    };

    // Priority 2: Explicit Global Network Mode (skipped when disabled -> falls through to OS/env proxy + Direct)
    if (netCfg.enabled) {
        if (netCfg.mode === "direct") {
            return [makeDirectCandidate("Direct / VPN")];
        }

        if (netCfg.mode === "custom") {
            const customProxy = parseProxyUrl(netCfg.customProxyUrl, "custom");
            if (customProxy && !isSelfBridgeProxy(customProxy)) {
                return [{
                    kind: "proxy",
                    proxy: customProxy,
                    allowFailover: false,
                    source: "custom",
                    label: `Custom ${customProxy.protocol.toUpperCase()} (${customProxy.hostPort})`,
                }];
            }
            return [makeDirectCandidate("Direct / VPN")];
        }

        if (netCfg.mode === "dns_ai") {
            const dnsCands = await gatherDnsCandidates();
            const out = [...dnsCands, makeDirectCandidate("Direct / VPN")];
            return dedupeRouteCandidates(out);
        }
    }

    // Priority 3: Auto Mode (External Env/AG_LS_PROXY -> System Proxy & PAC -> Verified DNS-AI / Custom DNS -> Direct VPN/TUN)
    const candidates = [];
    const skipDead = (proxy) => !opts.skipDeadCache && isLoopbackProxyMarkedDead(proxy);

    // 3a. Live external AG_LS_PROXY / explicit env proxy (skipped during standalone preflight test)
    const extEnv = opts.env ? readExternalEnvProxy(opts.env) : readExternalEnvProxy(process.env);
    if (extEnv && !isSelfBridgeProxy(extEnv) && !skipDead(extEnv)) {
        if (!opts.ignoreExternalUnlocker || !extEnv.source.includes("ag-ls")) {
            candidates.push({
                kind: "proxy",
                proxy: extEnv,
                allowFailover: extEnv.isLoopback || netCfg.mode === "auto",
                source: extEnv.source,
                label: `${extEnv.source.includes("ag-ls") ? "AGUnlocker" : "Env Proxy"} (${extEnv.hostPort})`,
            });
        }
    }
    if (!opts.ignoreExternalUnlocker) {
        const readAgLs = opts.readAgLsProxy || readPrimaryAgLsProxyEnvAsync;
        if (typeof readAgLs === "function") {
            try {
                const agLs = await readAgLs();
                if (agLs && !isSelfBridgeProxy(agLs) && !skipDead(agLs)) {
                    candidates.push({
                        kind: "proxy",
                        proxy: agLs,
                        allowFailover: agLs.isLoopback,
                        source: agLs.source,
                        label: `AGUnlocker (${agLs.hostPort})`,
                    });
                }
            } catch {}
        }
    }

    // 3b. Live OS System Proxy / PAC via Electron resolveProxy (cross-platform!)
    const targetUrl = `https://${formatHostPort(targetHost, targetPort)}`;
    const resolveSys = opts.resolveSystemProxy || resolveSystemProxyViaElectron;
    let systemHops = [];
    if (typeof resolveSys === "function") {
        try { systemHops = await resolveSys(targetUrl); } catch { systemHops = []; }
    }
    let systemExplicitDirectFirst = false;
    for (const hop of systemHops) {
        if (hop.kind === "direct") {
            if (!candidates.some((c) => c.kind === "direct")) {
                candidates.push(makeDirectCandidate("Direct / VPN"));
                if (candidates.length === 1) systemExplicitDirectFirst = true;
            }
            continue;
        }
        if (hop.kind === "proxy" && hop.proxy && !isSelfBridgeProxy(hop.proxy) && !skipDead(hop.proxy)) {
            candidates.push({
                kind: "proxy",
                proxy: hop.proxy,
                allowFailover: hop.proxy.isLoopback || netCfg.mode === "auto",
                source: "system",
                label: `System ${hop.proxy.protocol.toUpperCase()} (${hop.proxy.hostPort})`,
            });
        }
    }

    // 3c. WinINET registry fallback ONLY when Electron resolveProxy returned nothing
    if (systemHops.length === 0 && !systemExplicitDirectFirst && candidates.length === 0 && (process.platform === "win32" || opts.readSettings)) {
        try {
            const reg = await (opts.readSettings || readPrimaryProxySettings)();
            const regProxy = proxyFromSettings(reg);
            if (regProxy && !isSelfBridgeProxy(regProxy) && !skipDead(regProxy)) {
                candidates.push({
                    kind: "proxy",
                    proxy: regProxy,
                    allowFailover: regProxy.isLoopback || netCfg.mode === "auto",
                    source: "registry",
                    label: `System ${regProxy.protocol.toUpperCase()} (${regProxy.hostPort})`,
                });
            }
        } catch {}
    }

    // 3d. Verified DNS-AI / Custom DNS SNI candidates for gate hosts (when opted-in)
    const dnsCands = await gatherDnsCandidates();
    if (dnsCands.length > 0) {
        if (systemExplicitDirectFirst && candidates.length === 1 && candidates[0].kind === "direct") {
            // Put verified DNS-AI ahead of plain direct so 400 geo-block is bypassed cleanly
            candidates.unshift(...dnsCands);
        } else {
            candidates.push(...dnsCands);
        }
    }

    // 3e. Always include final Direct fallback for dead loopback failover or pure VPN/TUN
    candidates.push(makeDirectCandidate("Direct / VPN"));
    return dedupeRouteCandidates(candidates);
}

async function dialThroughNetworkEngine(accountId, targetHost, targetPort, opts = {}) {
    const candidates = await resolveRouteCandidates(accountId, targetHost, targetPort, opts);
    let lastErr = null;
    for (let i = 0; i < candidates.length; i++) {
        const cand = candidates[i];
        try {
            const socket = cand.kind === "proxy"
                ? await dialUpstreamProxy(cand.proxy, targetHost, targetPort, opts)
                : await dialDirect(targetHost, targetPort, { ...opts, overrideIp: cand.overrideIp });
            if (opts.recordRoute !== false) {
                recordAccountRoute(accountId, {
                    kind: cand.kind,
                    label: cand.label,
                    proxyUrl: cand.proxy ? cand.proxy.redactedUrl : "",
                });
                if (isGateHost(targetHost)) {
                    _lastGateEndpointByAccount.set(sanitizeId(accountId), {
                        gateHost: String(targetHost).toLowerCase(),
                        ip: cand.overrideIp || "",
                        kind: cand.kind,
                        label: cand.label,
                        ts: Date.now(),
                    });
                }
            }
            return { socket, candidate: cand };
        } catch (err) {
            if (err && typeof err === "object") {
                if (!err.failedRouteLabel) err.failedRouteLabel = cand.label || "";
                if (!err.failedRouteKind) err.failedRouteKind = cand.kind || "error";
                if (!err.failedProxyRedacted && cand.proxy) err.failedProxyRedacted = cand.proxy.redactedUrl || "";
            }
            if (cand.kind === "dns_sni" && cand.overrideIp) {
                err.isDnsRouteError = true;
                noteGateNodeOutcome(targetHost, cand.overrideIp, { err: err.code || err.message || "dial_failed" });
            }
            lastErr = err;
            const hasMore = i < candidates.length - 1;
            const canFailover =
                (cand.kind === "proxy" && cand.allowFailover && isRetryableProxyError(err)) ||
                (cand.kind === "dns_sni" && cand.allowFailover);
            if (canFailover && cand.proxy && cand.proxy.isLoopback) {
                markLoopbackProxyDead(cand.proxy);
            }
            if (hasMore && canFailover) {
                continue;
            }
            throw err;
        }
    }
    throw lastErr || new Error("no_route_candidates");
}

function parseConnectAuthority(raw) {
    const s = String(raw || "").trim();
    if (!s) return null;
    if (s.startsWith("[")) {
        const idx = s.indexOf("]:");
        if (idx === -1) return null;
        const host = s.slice(1, idx);
        const port = Number(s.slice(idx + 2));
        if (!isSafeHostname(host) || !Number.isInteger(port) || port < 1 || port > 65535) return null;
        return { host, port };
    }
    const lastColon = s.lastIndexOf(":");
    if (lastColon === -1) return null;
    const host = s.slice(0, lastColon);
    const port = Number(s.slice(lastColon + 1));
    if (!isSafeHostname(host) || !Number.isInteger(port) || port < 1 || port > 65535) return null;
    return { host, port };
}

function bufferHttpRequestForRetry(req, limitBytes = MAX_HTTP_RETRY_BODY_BYTES) {
    const cl = Number(req.headers["content-length"]);
    if (Number.isFinite(cl) && cl > limitBytes) {
        return Promise.resolve({ buffered: false, body: null, prefix: null, aborted: false });
    }
    // Check only readableEnded (NOT req.complete): Node's llhttp sets req.complete=true
    // while buffered body bytes are still waiting to be consumed from IncomingMessage.
    if (req.readableEnded) {
        return Promise.resolve({ buffered: true, body: Buffer.alloc(0), prefix: null, aborted: false });
    }
    return new Promise((resolve) => {
        const chunks = [];
        let total = 0;
        let done = false;
        const finish = (result) => {
            if (done) return;
            done = true;
            req.off("data", onData);
            req.off("end", onEnd);
            req.off("error", onErr);
            req.off("aborted", onAborted);
            resolve(result);
        };
        const onData = (chunk) => {
            const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            chunks.push(b);
            total += b.length;
            if (total > limitBytes) {
                req.pause();
                finish({ buffered: false, body: null, prefix: Buffer.concat(chunks, total), aborted: false });
            }
        };
        const onEnd = () => finish({ buffered: true, body: Buffer.concat(chunks, total), prefix: null, aborted: false });
        const onErr = () => finish({ buffered: false, body: null, prefix: null, aborted: true });
        const onAborted = () => finish({ buffered: false, body: null, prefix: null, aborted: true });
        req.on("data", onData);
        req.once("end", onEnd);
        req.once("error", onErr);
        req.once("aborted", onAborted);
    });
}

function createAccountNetworkBridge(accountId, opts = {}) {
    const id = sanitizeId(accountId);
    const server = http.createServer((req, res) => {
        (async () => {
            let targetUrl;
            try {
                if (/^https?:\/\//i.test(req.url || "")) {
                    targetUrl = new URL(req.url);
                } else {
                    const hostHeader = req.headers.host || "";
                    targetUrl = new URL(`http://${hostHeader}${req.url || "/"}`);
                }
            } catch {
                res.writeHead(400);
                res.end("Bad Request");
                return;
            }
            const targetHost = targetUrl.hostname;
            const targetPort = Number(targetUrl.port || (targetUrl.protocol === "https:" ? 443 : 80));
            const candidates = await resolveRouteCandidates(id, targetHost, targetPort, opts);
            const cleanHeaders = { ...req.headers };
            delete cleanHeaders["proxy-connection"];
            delete cleanHeaders["proxy-authorization"];

            let bodyState = { buffered: false, body: null, prefix: null, aborted: false };
            if (candidates.length > 1) {
                bodyState = await bufferHttpRequestForRetry(req, opts.maxRetryBodyBytes || MAX_HTTP_RETRY_BODY_BYTES);
                if (bodyState.aborted || res.destroyed) return;
            }
            let bodyStreamConsumed = false;
            const sendBodyTo = (proxyReq) => {
                if (bodyState.buffered) {
                    if (bodyState.body && bodyState.body.length > 0) {
                        proxyReq.end(bodyState.body);
                    } else {
                        proxyReq.end();
                    }
                    return;
                }
                bodyStreamConsumed = true;
                if (bodyState.prefix && bodyState.prefix.length > 0) {
                    proxyReq.write(bodyState.prefix);
                }
                req.pipe(proxyReq);
                req.resume();
            };

            let lastErr = null;
            for (let i = 0; i < candidates.length; i++) {
                const cand = candidates[i];
                try {
                    await new Promise((resolveReq, rejectReq) => {
                        let settled = false;
                        let proxyReq = null;
                        let activeTunnelSock = null;
                        const settle = (err) => {
                            if (settled) return;
                            settled = true;
                            res.off("close", onClientClose);
                            if (err) {
                                try { proxyReq?.destroy(); } catch {}
                                try { activeTunnelSock?.destroy(); } catch {}
                                rejectReq(err);
                            } else {
                                resolveReq();
                            }
                        };
                        const onClientClose = () => {
                            if (!res.writableEnded) {
                                try { proxyReq?.destroy(); } catch {}
                                try { activeTunnelSock?.destroy(); } catch {}
                                settle(null);
                            }
                        };
                        res.once("close", onClientClose);
                        const handleProxyResponse = (proxyRes, routeInfo) => {
                            try { proxyReq?.setTimeout?.(0); } catch {}
                            recordAccountRoute(id, routeInfo);
                            res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
                            proxyRes.pipe(res);
                            proxyRes.once("end", () => settle(null));
                            proxyRes.once("error", () => {
                                try { res.destroy(); } catch {}
                                settle(null);
                            });
                        };

                        const isTargetHttps = targetUrl.protocol === "https:";
                        if (cand.kind === "proxy" && (cand.proxy.protocol === "http" || cand.proxy.protocol === "https")) {
                            const headers = { ...cleanHeaders };
                            if (cand.proxy.username || cand.proxy.password) {
                                const b64 = Buffer.from(`${cand.proxy.username || ""}:${cand.proxy.password || ""}`, "utf8").toString("base64");
                                headers["proxy-authorization"] = `Basic ${b64}`;
                            }
                            const mod = cand.proxy.protocol === "https" ? https : http;
                            const reqOpts = {
                                host: cand.proxy.host,
                                port: cand.proxy.port,
                                method: req.method,
                                path: targetUrl.toString(),
                                headers,
                                agent: false,
                                timeout: DIAL_DEFAULT_TIMEOUT_MS,
                            };
                            if (cand.proxy.protocol === "https") {
                                reqOpts.servername = tlsServernameForHost(cand.proxy.host);
                            }
                            proxyReq = mod.request(reqOpts, (proxyRes) => {
                                handleProxyResponse(proxyRes, { kind: "proxy", label: cand.label, proxyUrl: cand.proxy.redactedUrl });
                            });
                            proxyReq.once("error", (err) => settle(tagProxyError(err, cand.proxy)));
                            proxyReq.once("timeout", () => {
                                settle(tagProxyError(Object.assign(new Error("http_proxy_timeout"), { code: "ETIMEDOUT" }), cand.proxy));
                            });
                            sendBodyTo(proxyReq);
                        } else if (cand.kind === "proxy") {
                            dialUpstreamProxy(cand.proxy, targetHost, targetPort, opts).then((tunnelSock) => {
                                if (settled || res.destroyed) {
                                    try { tunnelSock.destroy(); } catch {}
                                    return;
                                }
                                let connSock = tunnelSock;
                                if (isTargetHttps) {
                                    connSock = tls.connect({
                                        socket: tunnelSock,
                                        servername: tlsServernameForHost(targetHost),
                                        rejectUnauthorized: opts.rejectUnauthorized !== false,
                                    });
                                }
                                activeTunnelSock = connSock;
                                connSock.once("error", (err) => settle(tagProxyError(err, cand.proxy)));
                                const mod = isTargetHttps ? https : http;
                                proxyReq = mod.request({
                                    host: targetHost,
                                    port: targetPort,
                                    method: req.method,
                                    path: targetUrl.pathname + targetUrl.search,
                                    headers: { ...cleanHeaders, host: targetUrl.host },
                                    agent: false,
                                    createConnection: () => connSock,
                                    timeout: DIAL_DEFAULT_TIMEOUT_MS,
                                }, (proxyRes) => {
                                    handleProxyResponse(proxyRes, { kind: "proxy", label: cand.label, proxyUrl: cand.proxy.redactedUrl });
                                });
                                proxyReq.once("error", (err) => settle(tagProxyError(err, cand.proxy)));
                                proxyReq.once("timeout", () => {
                                    settle(tagProxyError(Object.assign(new Error("socks_http_timeout"), { code: "ETIMEDOUT" }), cand.proxy));
                                });
                                sendBodyTo(proxyReq);
                            }).catch((err) => settle(err));
                        } else {
                            const mod = isTargetHttps ? https : http;
                            const reqOpts = {
                                host: cand.overrideIp || targetHost,
                                port: targetPort,
                                method: req.method,
                                path: targetUrl.pathname + targetUrl.search,
                                headers: { ...cleanHeaders, host: targetUrl.host },
                                agent: false,
                                timeout: DIAL_DEFAULT_TIMEOUT_MS,
                            };
                            if (isTargetHttps) {
                                reqOpts.servername = tlsServernameForHost(targetHost);
                            }
                            proxyReq = mod.request(reqOpts, (proxyRes) => {
                                handleProxyResponse(proxyRes, { kind: cand.kind || "direct", label: cand.label, proxyUrl: "" });
                            });
                            proxyReq.once("error", (err) => settle(err));
                            proxyReq.once("timeout", () => {
                                settle(Object.assign(new Error("http_direct_timeout"), { code: "ETIMEDOUT" }));
                            });
                            sendBodyTo(proxyReq);
                        }
                    });
                    return;
                } catch (err) {
                    lastErr = err;
                    const hasMore = i < candidates.length - 1;
                    const canReplayBody = bodyState.buffered || !bodyStreamConsumed;
                    const canFailover = cand.kind === "proxy" && cand.allowFailover && isRetryableProxyError(err) && !res.headersSent && canReplayBody;
                    if (canFailover && cand.proxy && cand.proxy.isLoopback) {
                        markLoopbackProxyDead(cand.proxy);
                    }
                    if (hasMore && canFailover) continue;
                    break;
                }
            }
            if (!res.headersSent) {
                res.writeHead(502, { "Content-Type": "text/plain" });
                res.end(`Bad Gateway: ${lastErr?.message || "route_failed"}`);
            }
        })().catch(() => {
            try { if (!res.headersSent) { res.writeHead(502); res.end("Bad Gateway"); } } catch {}
        });
    });

    server.on("connect", (req, clientSocket, head) => {
        clientSocket.on("error", () => {});
        const target = parseConnectAuthority(req.url);
        if (!target) {
            try { clientSocket.end("HTTP/1.1 400 Bad Request\r\n\r\n"); } catch {}
            return;
        }
        dialThroughNetworkEngine(id, target.host, target.port, opts)
            .then(({ socket: upstream }) => {
                if (clientSocket.destroyed) {
                    try { upstream.destroy(); } catch {}
                    return;
                }
                upstream.on("error", () => {
                    try { clientSocket.destroy(); } catch {}
                });
                clientSocket.on("close", () => {
                    try { upstream.destroy(); } catch {}
                });
                upstream.on("close", () => {
                    try { clientSocket.destroy(); } catch {}
                });
                clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
                if (head && head.length > 0) upstream.write(head);
                upstream.pipe(clientSocket);
                clientSocket.pipe(upstream);
            })
            .catch(() => {
                try { clientSocket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n"); } catch {}
            });
    });

    return new Promise((resolve, reject) => {
        const onListenError = (err) => reject(err);
        server.once("error", onListenError);
        server.listen(0, "127.0.0.1", () => {
            server.off("error", onListenError);
            server.on("error", () => {});
            server.unref();
            const addr = server.address();
            const port = addr && typeof addr === "object" ? addr.port : 0;
            if (!port) {
                try { server.close(); } catch {}
                reject(new Error("bridge_listen_failed"));
                return;
            }
            _activeBridgePorts.add(port);
            const handle = {
                accountId: id,
                protocol: "http",
                host: "127.0.0.1",
                port,
                hostPort: `127.0.0.1:${port}`,
                url: `http://127.0.0.1:${port}`,
                redactedUrl: `http://127.0.0.1:${port}`,
                isLoopback: true,
                source: "agy-bridge",
                server,
                close: () => new Promise((resClose) => {
                    let closedDone = false;
                    const doneClose = () => {
                        if (closedDone) return;
                        closedDone = true;
                        clearTimeout(guardTimer);
                        resClose();
                    };
                    const guardTimer = setTimeout(doneClose, 1000);
                    guardTimer.unref?.();
                    _activeBridgePorts.delete(port);
                    if (_accountBridges.get(id) === handle) _accountBridges.delete(id);
                    try {
                        server.close(() => doneClose());
                        server.closeIdleConnections?.();
                        server.closeAllConnections?.();
                    } catch {
                        doneClose();
                    }
                }),
            };
            resolve(handle);
        });
    });
}

async function ensureAccountNetworkBridge(accountId = "default", opts = {}) {
    const id = sanitizeId(accountId);
    const existing = _accountBridges.get(id);
    if (existing && existing.server && existing.server.listening) {
        return existing;
    }
    const inflight = _startingBridges.get(id);
    if (inflight) {
        return inflight;
    }
    const startPromise = (async () => {
        const handle = await createAccountNetworkBridge(id, opts);
        _accountBridges.set(id, handle);
        if (!opts.skipDnsWarmLoop && process.env.AGY_DISABLE_AUTO_DNS_WARM !== "1" && !opts.networkConfig && !opts.resolveSystemProxy && !opts.resolveDnsAi) {
            try { startDnsBypassWarmLoop(); } catch {}
        }
        return handle;
    })().finally(() => {
        if (_startingBridges.get(id) === startPromise) {
            _startingBridges.delete(id);
        }
    });
    _startingBridges.set(id, startPromise);
    return startPromise;
}

function getAccountNetworkBridgeSync(accountId = "default") {
    const id = sanitizeId(accountId);
    const existing = _accountBridges.get(id);
    return existing && existing.server && existing.server.listening ? existing : null;
}

async function closeAccountNetworkBridge(accountId) {
    const id = sanitizeId(accountId);
    const inflight = _startingBridges.get(id);
    let closed = false;
    if (inflight) {
        try {
            const started = await inflight;
            if (started) {
                await started.close();
                closed = true;
            }
        } catch {}
    }
    const existing = _accountBridges.get(id);
    if (existing) {
        await existing.close();
        closed = true;
    }
    return closed;
}

async function closeAllNetworkBridges() {
    stopDnsBypassWarmLoop();
    const inflight = [..._startingBridges.values()];
    if (inflight.length > 0) {
        await Promise.all(inflight.map((p) => p.catch(() => null)));
    }
    const list = [..._accountBridges.values()];
    _accountBridges.clear();
    await Promise.all(list.map((h) => h.close().catch(() => {})));
}

/**
 * End-to-end connectivity probe to Google AI endpoint through the exact active route.
 */
async function testNetworkConnection(opts = {}) {
    const accountId = sanitizeId(opts.accountId || "default");
    const targetHost = String(opts.targetHost || "daily-cloudcode-pa.googleapis.com").trim();
    const targetPort = Number(opts.targetPort || 443);
    const timeoutMs = Number.isFinite(Number(opts.timeoutMs)) ? Number(opts.timeoutMs) : 6500;
    const started = Date.now();
    const recordTest = (resObj) => {
        if (opts.recordTelemetry) {
            _telemetryState.lastTestAt = Math.floor(Date.now() / 1000);
            _telemetryState.lastTestOk = Boolean(resObj.ok);
            _telemetryState.lastTestLatencyMs = Number(resObj.latencyMs || 0);
            _telemetryState.lastTestRoute = redactTelemetryText(resObj.routeLabel || "");
            appendTelemetryEvent(
                resObj.ok ? "success" : "error",
                resObj.ok
                    ? `Проверка связи: OK (${resObj.latencyMs} ms)`
                    : `Проверка связи: ${resObj.error || "unreachable"}`,
                resObj.routeLabel || "",
                { immediate: true }
            );
        }
        return resObj;
    };
    try {
        const dialOpts = {
            ...opts,
            recordRoute: opts.recordRoute === true,
            probeDnsAi: opts.probeDnsAi !== false && isGateHost(targetHost),
            ignoreExternalUnlocker: Boolean(opts.ignoreExternalUnlocker),
            timeoutMs,
        };
        const { socket, candidate } = await dialThroughNetworkEngine(accountId, targetHost, targetPort, dialOpts);
        const res = await new Promise((resolve, reject) => {
            let settled = false;
            let tlsSock = null;
            const finish = (err, val) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                try { tlsSock?.destroy(); } catch {}
                try { socket?.destroy(); } catch {}
                if (err) reject(err);
                else resolve(val);
            };
            const useGateProbe = isGateHost(targetHost);
            const timer = setTimeout(() => finish(new Error("tls_probe_timeout")), timeoutMs);
            tlsSock = tls.connect({
                socket,
                servername: tlsServernameForHost(targetHost),
                rejectUnauthorized: opts.rejectUnauthorized !== false,
            }, () => {
                if (useGateProbe) {
                    tlsSock.write(
                        `POST /v1internal:loadCodeAssist HTTP/1.1\r\n` +
                        `Host: ${targetHost}\r\n` +
                        `Content-Type: application/json\r\n` +
                        `Content-Length: 2\r\n` +
                        `Accept-Encoding: identity\r\n` +
                        `Connection: close\r\n\r\n{}`
                    );
                } else {
                    tlsSock.write(`HEAD / HTTP/1.1\r\nHost: ${targetHost}\r\nConnection: close\r\n\r\n`);
                }
            });
            let buf = "";
            const evaluate = (ended = false) => {
                const nl = buf.indexOf("\r\n");
                if (nl === -1) return;
                const m = buf.slice(0, nl).match(/^HTTP\/\d\.\d\s+(\d{3})/i);
                const statusCode = m ? Number(m[1]) : 0;
                if (!useGateProbe) {
                    finish(null, { statusCode, refused400: false });
                    return;
                }
                const hdrEnd = buf.indexOf("\r\n\r\n");
                if (hdrEnd === -1) return;
                const head = buf.slice(0, hdrEnd).toLowerCase();
                let body = buf.slice(hdrEnd + 4);
                if (head.includes("transfer-encoding:") && head.includes("chunked")) {
                    const dec = decodeHttpChunkedBody(body);
                    if (dec === null && !ended) return;
                    if (dec !== null) body = dec;
                } else {
                    const clMatch = head.match(/^content-length:\s*(\d+)/m);
                    if (clMatch) {
                        const need = Number(clMatch[1]);
                        if (body.length < need && !ended) return;
                    } else if (!ended) {
                        return;
                    }
                }
                const lowBody = body.toLowerCase();
                const refused400 =
                    lowBody.includes("user location is not supported") ||
                    lowBody.includes("unsupported_location");
                finish(null, { statusCode, refused400 });
            };
            tlsSock.on("data", (chunk) => {
                if (buf.length < 16384) {
                    buf += chunk.toString("latin1");
                    evaluate(false);
                }
            });
            tlsSock.once("error", (err) => finish(err));
            tlsSock.once("end", () => {
                evaluate(true);
                if (!settled) finish(null, { statusCode: 0, refused400: false });
            });
        });
        if (!res.statusCode) {
            return recordTest({
                ok: false,
                reachable: false,
                blocked: false,
                error: "empty_http_response",
                latencyMs: Date.now() - started,
                statusCode: 0,
                routeKind: candidate.kind,
                routeLabel: candidate.label,
                resolvedProxy: candidate.proxy ? candidate.proxy.redactedUrl : "",
            });
        }
        const isBlockedStatus =
            Boolean(res.refused400) ||
            res.statusCode === 403 ||
            res.statusCode === 407 ||
            res.statusCode === 451;
        return recordTest({
            ok: !isBlockedStatus,
            reachable: true,
            blocked: isBlockedStatus,
            ...(isBlockedStatus
                ? {
                    error: res.refused400
                        ? "http_400_geoblocked"
                        : (res.statusCode === 403 ? "http_403_geoblocked" : `http_${res.statusCode}`),
                }
                : {}),
            latencyMs: Date.now() - started,
            statusCode: res.statusCode,
            routeKind: candidate.kind,
            routeLabel: candidate.label,
            resolvedProxy: candidate.proxy ? candidate.proxy.redactedUrl : "",
        });
    } catch (err) {
        const baseErr = String(err?.code || err?.message || err);
        const failLbl = err?.failedRouteLabel ? String(err.failedRouteLabel) : "";
        return recordTest({
            ok: false,
            reachable: false,
            latencyMs: Date.now() - started,
            statusCode: 0,
            routeKind: String(err?.failedRouteKind || "error"),
            routeLabel: failLbl,
            resolvedProxy: String(err?.failedProxyRedacted || ""),
            error: failLbl ? `${baseErr} (${failLbl})` : baseErr,
        });
    }
}

async function getNetworkStatusSnapshot() {
    const cfg = loadNetworkConfig();
    let detected = null;
    try {
        const cands = await resolveRouteCandidates("default", "daily-cloudcode-pa.googleapis.com", 443, {
            networkConfig: cfg,
            accountProxy: { mode: "inherit", proxy: null },
        });
        for (const cand of cands) {
            if (cand.kind === "proxy" && cand.proxy && cand.proxy.isLoopback && cand.allowFailover) {
                const alive = await probeTcpPort(cand.proxy.host, cand.proxy.port, 300);
                if (!alive) {
                    markLoopbackProxyDead(cand.proxy);
                    continue;
                }
            }
            detected = cand;
            break;
        }
    } catch {}
    if ((!detected || detected.kind === "direct") && cfg.enabled && cfg.bypass400 && (cfg.dnsAiEnabled || cfg.customDnsServers.length > 0)) {
        const hasCustom = Array.isArray(cfg.customDnsServers) && cfg.customDnsServers.length > 0;
        detected = {
            kind: "dns_ai",
            label: hasCustom && cfg.dnsAiEnabled
                ? "DNS-AI + Custom DNS"
                : (hasCustom ? "Custom DNS (Smart Route)" : "DNS-AI (DoH) + Smart Route"),
            proxy: null,
        };
    }
    return {
        config: redactNetworkConfig(cfg),
        detectedRoute: detected ? {
            kind: detected.kind,
            label: detected.label,
            proxyUrl: detected.proxy ? detected.proxy.redactedUrl : "",
        } : { kind: "direct", label: "Direct / VPN", proxyUrl: "" },
        lastDefaultRoute: getAccountLastRoute("default"),
        telemetry: getNetworkTelemetrySnapshot(),
        activeBridges: _accountBridges.size,
        platform: process.platform,
    };
}

function getAppDataRoot() {
    if (electronApp && typeof electronApp.getPath === "function") {
        try { return electronApp.getPath("appData"); } catch {}
    }
    if (process.platform === "win32") {
        return process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
    }
    if (process.platform === "darwin") {
        return path.join(os.homedir(), "Library", "Application Support");
    }
    return process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
}

function getSharedAppDir() {
    return path.join(getAppDataRoot(), "Antigravity");
}

function getScriptsDir() {
    return path.join(getSharedAppDir(), "agy-scripts");
}

function getCredsDir() {
    return path.join(getSharedAppDir(), "agy_winuser_creds");
}

function getCredFilePath(accountId) {
    return path.join(getCredsDir(), `${sanitizeId(accountId)}.dpapi`);
}

function getIsolatedAccountRoot(accountId) {
    return path.join(ACCOUNTS_DATA_ROOT, sanitizeId(accountId));
}

function getIsolatedGeminiDir(accountId) {
    return path.join(getIsolatedAccountRoot(accountId), ".gemini");
}

function getIsolatedTempDir(accountId) {
    return path.join(getIsolatedAccountRoot(accountId), "tmp");
}

function sanitizeId(raw) {
    const clean = String(raw || "").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
    return clean || "default";
}

function buildWinUsername(accountId) {
    const clean = sanitizeId(accountId).replace(/[^a-z0-9]/g, "");
    const hash = crypto.createHash("sha1").update(clean).digest("hex").slice(0, 8);
    const name = `AgyAcc_${hash}`;
    return name.slice(0, MAX_WIN_USERNAME_LEN);
}

function generateStrongPassword() {
    // Guarantees uppercase, lowercase, digits, and safe symbols (no quotes/dollar/backtick)
    const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
    const lower = "abcdefghijkmnopqrstuvwxyz";
    const digits = "23456789";
    const syms = "!@#%^&*-_+=";
    const all = upper + lower + digits + syms;
    const bytes = crypto.randomBytes(32);
    const chars = [
        upper[bytes[0] % upper.length],
        lower[bytes[1] % lower.length],
        digits[bytes[2] % digits.length],
        syms[bytes[3] % syms.length],
    ];
    for (let i = 4; i < 28; i++) {
        chars.push(all[bytes[i] % all.length]);
    }
    return chars.join("");
}

function getAntigravityInstallDir() {
    try {
        if (electronApp?.isPackaged && process.resourcesPath) {
            return path.dirname(process.resourcesPath);
        }
    } catch {}
    return path.resolve(__dirname, "..");
}

function getAdminScriptPath() {
    return path.join(getScriptsDir(), "agy-winuser-admin.ps1");
}

function getRunnerScriptPath() {
    return path.join(getScriptsDir(), "agy-ls-runner.ps1");
}

function buildAdminScriptContent() {
    return String.raw`param(
    [Parameter(Mandatory=$true)][ValidateSet("provision","remove")][string]$Action,
    [string]$SpecPath = "",
    [string]$SpecJson = "",
    [Parameter(Mandatory=$true)][string]$ResultPath
)
$ErrorActionPreference = "Stop"

function Write-Result($obj) {
    try {
        $json = $obj | ConvertTo-Json -Depth 6 -Compress
        [System.IO.File]::WriteAllText($ResultPath, $json, [System.Text.Encoding]::UTF8)
    } catch {}
}

function Grant-TraverseParents([string]$TargetPath, [string]$AccountName) {
    try {
        $cur = Split-Path -Path $TargetPath -Parent
        $parents = @()
        while ($cur -and $cur.Length -gt 3) {
            $parents += $cur
            $next = Split-Path -Path $cur -Parent
            if ($next -eq $cur) { break }
            $cur = $next
        }
        foreach ($p in $parents) {
            & icacls.exe $p /grant ($AccountName + ":(NP)(X)") /C /Q | Out-Null
        }
    } catch {}
}

function Ensure-LocalGroupMember([string]$GroupSid, [string]$GroupLabel, $UserObj) {
    $members = @(Get-LocalGroupMember -SID $GroupSid -ErrorAction SilentlyContinue)
    if (-not ($members | Where-Object { $_.SID -and $_.SID.Value -eq $UserObj.SID.Value })) {
        Add-LocalGroupMember -SID $GroupSid -Member $UserObj.Name -ErrorAction Stop
    }
    $members = @(Get-LocalGroupMember -SID $GroupSid -ErrorAction SilentlyContinue)
    if (-not ($members | Where-Object { $_.SID -and $_.SID.Value -eq $UserObj.SID.Value })) {
        throw "Dedicated account is missing from the local $GroupLabel group: $($UserObj.Name)"
    }
}

try {
    $rawSpec = if ($SpecJson) { $SpecJson } else { Get-Content -Path $SpecPath -Raw -Encoding UTF8 }
    $spec = $rawSpec | ConvertFrom-Json
    $winUser = [string]$spec.winUser
    if ($winUser -notmatch '^AgyAcc_[a-zA-Z0-9]{4,12}$') {
        throw "Invalid Windows username: $winUser"
    }

    if ($Action -eq "provision") {
        $password = [string]$spec.password
        $primaryUser = [string]$spec.primaryUser
        $installDir = [string]$spec.installDir
        $accountRoot = [string]$spec.accountRoot
        $geminiDir = [string]$spec.geminiDir
        $tempDir = [string]$spec.tempDir
        $sharedBinDir = [string]$spec.sharedBinDir
        $nodeExecPath = [string]$spec.nodeExecPath

        $canonDataRoot = [System.IO.Path]::GetFullPath("C:\ProgramData\AntigravityAccounts")
        $canonRoot = [System.IO.Path]::GetFullPath($accountRoot)
        if ($canonRoot -notmatch '^C:\\ProgramData\\AntigravityAccounts\\[a-z0-9_-]+$') {
            throw "Unsafe accountRoot: $canonRoot"
        }
        $canonGemini = [System.IO.Path]::GetFullPath($geminiDir)
        $canonTemp = [System.IO.Path]::GetFullPath($tempDir)
        if (-not $canonGemini.StartsWith($canonRoot + "\", [System.StringComparison]::OrdinalIgnoreCase)) {
            throw "Unsafe geminiDir: $canonGemini"
        }
        if (-not $canonTemp.StartsWith($canonRoot + "\", [System.StringComparison]::OrdinalIgnoreCase)) {
            throw "Unsafe tempDir: $canonTemp"
        }
        $canonSharedBin = ""
        if ($sharedBinDir) {
            $canonSharedBin = [System.IO.Path]::GetFullPath($sharedBinDir)
            if ($canonSharedBin -ne "C:\ProgramData\AntigravityAccounts\bin") {
                throw "Unsafe sharedBinDir: $canonSharedBin"
            }
        }

        # 1. Ensure Secondary Logon service (seclogon) is available
        try {
            $svc = Get-Service -Name "seclogon" -ErrorAction SilentlyContinue
            if ($svc) {
                if ($svc.StartType -eq "Disabled") {
                    Set-Service -Name "seclogon" -StartupType Manual
                }
                if ($svc.Status -ne "Running") {
                    Start-Service -Name "seclogon" -ErrorAction SilentlyContinue
                }
            }
        } catch {}

        # 2. Create or update dedicated local Windows administrator user
        $securePwd = ConvertTo-SecureString -String $password -AsPlainText -Force
        $existing = Get-LocalUser -Name $winUser -ErrorAction SilentlyContinue
        if (-not $existing) {
            New-LocalUser -Name $winUser -Password $securePwd -FullName "Antigravity Account ($winUser)" -Description "Isolated Google Antigravity account profile" -PasswordNeverExpires -UserMayNotChangePassword | Out-Null
        } else {
            Set-LocalUser -Name $winUser -Password $securePwd -PasswordNeverExpires $true -UserMayChangePassword $false | Out-Null
            if (-not $existing.Enabled) {
                Enable-LocalUser -Name $winUser | Out-Null
            }
        }

        # Process.Start with alternate credentials requires a usable local logon account.
        # Ensure both Users (S-1-5-32-545) and Administrators (S-1-5-32-544) membership for new and existing accounts.
        $localUser = Get-LocalUser -Name $winUser -ErrorAction Stop
        $usersGroupSid = "S-1-5-32-545"
        $adminsGroupSid = "S-1-5-32-544"
        Ensure-LocalGroupMember -GroupSid $usersGroupSid -GroupLabel "Users" -UserObj $localUser
        Ensure-LocalGroupMember -GroupSid $adminsGroupSid -GroupLabel "Administrators" -UserObj $localUser

        # 3. Hide account from Windows sign-in screen
        $regPath = "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon\SpecialAccounts\UserList"
        if (-not (Test-Path $regPath)) {
            New-Item -Path $regPath -Force | Out-Null
        }
        New-ItemProperty -Path $regPath -Name $winUser -Value 0 -PropertyType DWord -Force | Out-Null

        # 4. Prepare isolated account directories with strict ACLs (no inherited Users write rights)
        foreach ($d in @($canonDataRoot, $canonRoot, $canonGemini, $canonTemp, $canonSharedBin)) {
            if ($d -and -not (Test-Path -LiteralPath $d)) {
                New-Item -ItemType Directory -Path $d -Force | Out-Null
            }
        }
        if ($canonSharedBin -and $nodeExecPath -and (Test-Path -LiteralPath $nodeExecPath)) {
            $wrapperPath = Join-Path $canonSharedBin "agy-node.cmd"
            $wrapperLines = @("@echo off", "set ELECTRON_RUN_AS_NODE=1", ('"' + $nodeExecPath + '" %*'))
            [System.IO.File]::WriteAllText($wrapperPath, ($wrapperLines -join [System.Environment]::NewLine) + [System.Environment]::NewLine, [System.Text.Encoding]::ASCII)
        }
        & icacls.exe $canonDataRoot /inheritance:r /grant "SYSTEM:(OI)(CI)F" /grant "*S-1-5-32-544:(OI)(CI)F" /grant "*S-1-5-32-545:(NP)(RX)" /C /Q | Out-Null
        & icacls.exe $canonRoot /inheritance:r /grant "SYSTEM:(OI)(CI)F" /grant "*S-1-5-32-544:(OI)(CI)F" /grant ($winUser + ":(OI)(CI)F") /C /Q | Out-Null
        if ($primaryUser) {
            & icacls.exe $canonRoot /grant ($primaryUser + ":(OI)(CI)F") /C /Q | Out-Null
        }
        if ($canonSharedBin) {
            & icacls.exe $canonSharedBin /inheritance:r /grant "SYSTEM:(OI)(CI)F" /grant "*S-1-5-32-544:(OI)(CI)F" /grant "*S-1-5-32-545:(OI)(CI)RX" /C /Q | Out-Null
        }

        # 5. Grant minimal read/execute access to Antigravity binaries without exposing primary user's home folder
        if ($installDir -and (Test-Path -LiteralPath $installDir)) {
            $canonInstall = [System.IO.Path]::GetFullPath($installDir)
            Grant-TraverseParents -TargetPath $canonInstall -AccountName $winUser
            & icacls.exe $canonInstall /grant ($winUser + ":(OI)(CI)RX") /C /Q | Out-Null
        }

        Write-Result @{ ok = $true; action = "provision"; winUser = $winUser }
        exit 0
    }

    if ($Action -eq "remove") {
        $accountRoot = [string]$spec.accountRoot
        $installDir = [string]$spec.installDir
        $sharedBinDir = [string]$spec.sharedBinDir
        $regPath = "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon\SpecialAccounts\UserList"
        if (Test-Path $regPath) {
            Remove-ItemProperty -Path $regPath -Name $winUser -ErrorAction SilentlyContinue
        }
        # Remove NTFS ACEs BEFORE Remove-LocalUser so no orphaned SIDs remain in ACLs
        foreach ($aclPath in @("C:\ProgramData\AntigravityAccounts", $sharedBinDir, $installDir, $accountRoot)) {
            if ($aclPath -and (Test-Path -LiteralPath $aclPath)) {
                & icacls.exe $aclPath /remove $winUser /C /Q | Out-Null
            }
        }
        $existing = Get-LocalUser -Name $winUser -ErrorAction SilentlyContinue
        if ($existing) {
            Remove-LocalUser -Name $winUser -ErrorAction SilentlyContinue
        }
        # Clean up Windows profile directory if created
        try {
            $prof = Get-CimInstance -ClassName Win32_UserProfile -ErrorAction SilentlyContinue | Where-Object { $_.LocalPath -and ($_.LocalPath -match ("\\" + [regex]::Escape($winUser) + "$")) }
            if ($prof) { Remove-CimInstance -InputObject $prof -ErrorAction SilentlyContinue }
        } catch {}
        if ($accountRoot) {
            $canonDel = [System.IO.Path]::GetFullPath($accountRoot)
            if ($canonDel -match '^C:\\ProgramData\\AntigravityAccounts\\[a-z0-9_-]+$' -and (Test-Path -LiteralPath $canonDel)) {
                $item = Get-Item -LiteralPath $canonDel -Force
                if (-not ($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint)) {
                    Remove-Item -LiteralPath $canonDel -Recurse -Force -ErrorAction SilentlyContinue
                }
            }
        }
        Write-Result @{ ok = $true; action = "remove"; winUser = $winUser }
        exit 0
    }
} catch {
    Write-Result @{ ok = $false; error = $_.Exception.Message }
    exit 1
}
`;
}

function buildRunnerScriptContent() {
    return String.raw`$ErrorActionPreference = "Stop"

$specB64 = $env:AGY_LS_LAUNCH_SPEC_B64
if (-not $specB64) {
    [Console]::Error.WriteLine("[AgyRunner] Missing AGY_LS_LAUNCH_SPEC_B64")
    exit 2
}
$specJson = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($specB64))
$spec = $specJson | ConvertFrom-Json

$credPath = [string]$spec.credPath
$winUser = [string]$spec.winUser
$binaryPath = [string]$spec.binaryPath
$workingDir = [string]$spec.workingDir
$tempDir = [string]$spec.tempDir
$parentPid = [int]$spec.parentPid
$stdinPayload = [string]$spec.stdinPayload

if (-not (Test-Path $credPath)) {
    [Console]::Error.WriteLine("[AgyRunner] Missing DPAPI credential file: $credPath")
    exit 3
}

$encrypted = (Get-Content -Path $credPath -Raw -Encoding UTF8).Trim()
$securePwd = ConvertTo-SecureString -String $encrypted

# Compile tiny native Job Object helper so child LS is ALWAYS terminated when runner exits
$jobHelperReady = $false
try {
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class AgyJobHelper {
    [StructLayout(LayoutKind.Sequential)]
    struct JOBOBJECT_BASIC_LIMIT_INFORMATION {
        public long PerProcessUserTimeLimit;
        public long PerJobUserTimeLimit;
        public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize;
        public UIntPtr MaximumWorkingSetSize;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint PriorityClass;
        public uint SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct IO_COUNTERS {
        public ulong ReadOperationCount;
        public ulong WriteOperationCount;
        public ulong OtherOperationCount;
        public ulong ReadTransferCount;
        public ulong WriteTransferCount;
        public ulong OtherTransferCount;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION {
        public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
        public IO_COUNTERS IoInfo;
        public UIntPtr ProcessMemoryLimit;
        public UIntPtr JobMemoryLimit;
        public UIntPtr PeakProcessMemoryUsed;
        public UIntPtr PeakJobMemoryUsed;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr CreateJobObject(IntPtr lpJobAttributes, string lpName);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool SetInformationJobObject(IntPtr hJob, int infoClass, IntPtr lpInfo, uint cbInfo);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool AssignProcessToJobObject(IntPtr hJob, IntPtr hProcess);

    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool CloseHandle(IntPtr hObject);

    public static IntPtr CreateKillOnCloseJob(IntPtr processHandle) {
        IntPtr job = CreateJobObject(IntPtr.Zero, null);
        if (job == IntPtr.Zero) return IntPtr.Zero;
        try {
            var info = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
            info.BasicLimitInformation.LimitFlags = 0x2000; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            int size = Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION));
            IntPtr ptr = Marshal.AllocHGlobal(size);
            try {
                Marshal.StructureToPtr(info, ptr, false);
                if (!SetInformationJobObject(job, 9, ptr, (uint)size)) {
                    CloseHandle(job);
                    return IntPtr.Zero;
                }
            } finally {
                Marshal.FreeHGlobal(ptr);
            }
            if (!AssignProcessToJobObject(job, processHandle)) {
                CloseHandle(job);
                return IntPtr.Zero;
            }
            return job;
        } catch {
            CloseHandle(job);
            return IntPtr.Zero;
        }
    }
}
"@ -ErrorAction Stop
$jobHelperReady = $true
} catch {
    [Console]::Error.WriteLine("[AgyRunner] Warning: AgyJobHelper compilation failed, relying on parent watchdog: " + $_.Exception.Message)
}

$expectedParentStartTicks = $null
if ($parentPid -gt 0) {
    try {
        $pInit = [System.Diagnostics.Process]::GetProcessById($parentPid)
        if ($pInit -and -not $pInit.HasExited) {
            $expectedParentStartTicks = $pInit.StartTime.ToUniversalTime().Ticks
        } else {
            [Console]::Error.WriteLine("[AgyRunner] Parent PID $parentPid already exited before LS launch")
            exit 5
        }
    } catch {
        [Console]::Error.WriteLine("[AgyRunner] Parent PID $parentPid no longer exists before LS launch")
        exit 5
    }
}

function Escape-WinArg([string]$a) {
    if ($null -eq $a -or $a.Length -eq 0) { return '""' }
    if ($a -notmatch '[\s"]') { return $a }
    $escaped = $a -replace '(\\*)"', '$1$1\"'
    $escaped = $escaped -replace '(\\+)$', '$1$1'
    return '"' + $escaped + '"'
}

# Sync WinINET proxy (Antigravity Unlocker 2) into the isolated user's own HKCU hive.
# Runs reg.exe AS the isolated user (LOGON_WITH_PROFILE loads its hive), so no admin rights are needed.
function Sync-IsolatedProxyRegistry($regSpec) {
    if ($null -eq $regSpec) { return }
    $key = "HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings"
    if ($regSpec.enable) {
        $server = [string]$regSpec.server
        $override = [string]$regSpec.override
        if ($server -notmatch '^(?:\[[0-9A-Fa-f:]+\]|[A-Za-z0-9.-]+):\d{1,5}$') { return }
        if ($override -notmatch '^[A-Za-z0-9.;:<>\[\]*-]+$') { return }
        $cmd = 'reg add "' + $key + '" /v ProxyEnable /t REG_DWORD /d 1 /f >nul && reg add "' + $key + '" /v ProxyServer /t REG_SZ /d "' + $server + '" /f >nul && reg add "' + $key + '" /v ProxyOverride /t REG_SZ /d "' + $override + '" /f >nul'
    } else {
        $cmd = 'reg add "' + $key + '" /v ProxyEnable /t REG_DWORD /d 0 /f >nul'
    }
    try {
        $rp = New-Object System.Diagnostics.ProcessStartInfo
        $rp.FileName = Join-Path $env:SystemRoot "System32\cmd.exe"
        $rp.Arguments = '/d /s /c "' + $cmd + '"'
        $rp.WorkingDirectory = $workingDir
        $rp.UserName = $winUser
        $rp.Domain = $env:COMPUTERNAME
        $rp.Password = $securePwd
        $rp.LoadUserProfile = $true
        $rp.UseShellExecute = $false
        $rp.CreateNoWindow = $true
        $rProc = [System.Diagnostics.Process]::Start($rp)
        if ($rProc) {
            if (-not $rProc.WaitForExit(15000)) { try { $rProc.Kill() } catch {} }
            $rProc.Dispose()
        }
    } catch {
        [Console]::Error.WriteLine("[AgyRunner] Proxy registry sync failed: " + $_.Exception.Message)
    }
}

Sync-IsolatedProxyRegistry $spec.proxyRegistry

$argLine = (@($spec.args) | ForEach-Object { Escape-WinArg ([string]$_) }) -join ' '

$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = $binaryPath
$psi.Arguments = $argLine
$psi.WorkingDirectory = $workingDir
$psi.UserName = $winUser
$psi.Domain = $env:COMPUTERNAME
$psi.Password = $securePwd
$psi.LoadUserProfile = $true
$psi.UseShellExecute = $false
$psi.CreateNoWindow = $true
$psi.RedirectStandardInput = $true
$psi.RedirectStandardOutput = $true
$psi.RedirectStandardError = $true

# Clear inherited primary-user environment completely and keep only minimal OS variables
$keepSys = @("SYSTEMROOT","WINDIR","COMSPEC","PATHEXT","OS","PROCESSOR_ARCHITECTURE","NUMBER_OF_PROCESSORS","SYSTEMDRIVE","PROGRAMDATA","PROGRAMFILES","PROGRAMFILES(X86)","COMMONPROGRAMFILES","ALLUSERSPROFILE","PUBLIC","COMPUTERNAME")
$savedSys = @{}
foreach ($k in $keepSys) {
    if ($psi.EnvironmentVariables.ContainsKey($k)) { $savedSys[$k] = $psi.EnvironmentVariables[$k] }
}
$psi.EnvironmentVariables.Clear()
foreach ($k in $savedSys.Keys) { $psi.EnvironmentVariables[$k] = $savedSys[$k] }

$sysDrive = if ($savedSys.ContainsKey("SYSTEMDRIVE")) { $savedSys["SYSTEMDRIVE"] } else { "C:" }
$userProf = Join-Path (Join-Path $sysDrive "Users") $winUser
$psi.EnvironmentVariables["USERNAME"] = $winUser
$psi.EnvironmentVariables["USERPROFILE"] = $userProf
$psi.EnvironmentVariables["HOME"] = $userProf
$psi.EnvironmentVariables["HOMEDRIVE"] = $sysDrive
$psi.EnvironmentVariables["HOMEPATH"] = "\Users\$winUser"
$psi.EnvironmentVariables["APPDATA"] = Join-Path $userProf "AppData\Roaming"
$psi.EnvironmentVariables["LOCALAPPDATA"] = Join-Path $userProf "AppData\Local"
if ($tempDir) {
    $psi.EnvironmentVariables["TEMP"] = $tempDir
    $psi.EnvironmentVariables["TMP"] = $tempDir
}

if ($spec.env) {
    foreach ($prop in $spec.env.PSObject.Properties) {
        if ($null -eq $prop.Value) {
            $psi.EnvironmentVariables.Remove($prop.Name)
        } else {
            $psi.EnvironmentVariables[$prop.Name] = [string]$prop.Value
        }
    }
}

$proc = New-Object System.Diagnostics.Process
$proc.StartInfo = $psi
$started = $proc.Start()
if (-not $started) {
    [Console]::Error.WriteLine("[AgyRunner] Failed to start language_server.exe for $winUser")
    exit 4
}

$jobHandle = [IntPtr]::Zero
if ($jobHelperReady) {
    try { $jobHandle = [AgyJobHelper]::CreateKillOnCloseJob($proc.Handle) } catch {}
    if ($jobHandle -eq [IntPtr]::Zero) {
        [Console]::Error.WriteLine("[AgyRunner] Warning: CreateKillOnCloseJob returned null handle; relying on watchdog cleanup")
    }
}

try {
    if ($stdinPayload -and $stdinPayload.Length -gt 0) {
        $proc.StandardInput.Write($stdinPayload)
        $proc.StandardInput.Flush()
    }
    $proc.StandardInput.Close()
} catch {}

# Relay stdout and stderr asynchronously without throttling ready lines
$outTask = $proc.StandardOutput.ReadLineAsync()
$errTask = $proc.StandardError.ReadLineAsync()

$outOpen = $true
$errOpen = $true

function Stop-ChildTree($childProc) {
    try {
        if (-not $childProc.HasExited) {
            & taskkill.exe /PID $childProc.Id /T /F 2>$null | Out-Null
            if (-not $childProc.HasExited) { $childProc.Kill() }
        }
    } catch {}
}

try {
    while (-not $proc.HasExited -or $outOpen -or $errOpen) {
        $drainedOut = $false
        while ($outOpen -and $outTask.IsCompleted) {
            $line = $null
            try { $line = $outTask.Result } catch {}
            if ($null -eq $line) {
                $outOpen = $false
            } else {
                [Console]::Out.WriteLine($line)
                $drainedOut = $true
                $outTask = $proc.StandardOutput.ReadLineAsync()
            }
        }
        if ($drainedOut) { [Console]::Out.Flush() }

        $drainedErr = $false
        while ($errOpen -and $errTask.IsCompleted) {
            $eline = $null
            try { $eline = $errTask.Result } catch {}
            if ($null -eq $eline) {
                $errOpen = $false
            } else {
                [Console]::Error.WriteLine($eline)
                $drainedErr = $true
                $errTask = $proc.StandardError.ReadLineAsync()
            }
        }
        if ($drainedErr) { [Console]::Error.Flush() }

        # Watch parent Electron PID (+ StartTime to defend against PID reuse) so we cleanly terminate child LS if parent disappears
        if ($parentPid -gt 0 -and -not $proc.HasExited) {
            $parentAlive = $true
            try {
                $pObj = [System.Diagnostics.Process]::GetProcessById($parentPid)
                if ($pObj.HasExited) {
                    $parentAlive = $false
                } elseif ($null -ne $expectedParentStartTicks -and $expectedParentStartTicks -gt 0) {
                    try {
                        if ($pObj.StartTime.ToUniversalTime().Ticks -ne $expectedParentStartTicks) {
                            $parentAlive = $false
                        }
                    } catch {}
                }
            } catch {
                $parentAlive = $false
            }
            if (-not $parentAlive) {
                Stop-ChildTree $proc
                break
            }
        }

        if ($proc.HasExited -and -not $outOpen -and -not $errOpen) {
            break
        }
        $waitList = New-Object System.Collections.Generic.List[System.Threading.Tasks.Task]
        if ($outOpen) { [void]$waitList.Add($outTask) }
        if ($errOpen) { [void]$waitList.Add($errTask) }
        if ($waitList.Count -gt 0) {
            [void][System.Threading.Tasks.Task]::WaitAny($waitList.ToArray(), 250)
        } else {
            Start-Sleep -Milliseconds 50
        }
    }
    $exitCode = 0
    if ($proc.HasExited) { $exitCode = $proc.ExitCode }
    exit $exitCode
} finally {
    Stop-ChildTree $proc
    if ($jobHandle -ne [IntPtr]::Zero -and $jobHelperReady) {
        try { [AgyJobHelper]::CloseHandle($jobHandle) | Out-Null } catch {}
    }
    try { $proc.Dispose() } catch {}
}
`;
}

function ensureHelperScripts() {
    const dir = getScriptsDir();
    fs.mkdirSync(dir, { recursive: true });
    fs.mkdirSync(getCredsDir(), { recursive: true });

    const adminPath = getAdminScriptPath();
    const adminContent = buildAdminScriptContent();
    if (!fs.existsSync(adminPath) || fs.readFileSync(adminPath, "utf8") !== adminContent) {
        fs.writeFileSync(adminPath, adminContent, "utf8");
    }

    const runnerPath = getRunnerScriptPath();
    const runnerContent = buildRunnerScriptContent();
    if (!fs.existsSync(runnerPath) || fs.readFileSync(runnerPath, "utf8") !== runnerContent) {
        fs.writeFileSync(runnerPath, runnerContent, "utf8");
    }

    return { adminPath, runnerPath };
}

function ensureSharedNodeWrapper() {
    const sharedBin = path.join(ACCOUNTS_DATA_ROOT, "bin");
    try {
        const wrapperPath = path.join(sharedBin, "agy-node.cmd");
        const content = `@echo off\r\nset ELECTRON_RUN_AS_NODE=1\r\n"${process.execPath}" %*\r\n`;
        if (fs.existsSync(wrapperPath)) {
            try {
                if (fs.readFileSync(wrapperPath, "utf8") === content) {
                    return sharedBin;
                }
            } catch {}
        }
        fs.mkdirSync(sharedBin, { recursive: true });
        fs.writeFileSync(wrapperPath, content, "utf8");
        return sharedBin;
    } catch {
        return fs.existsSync(sharedBin) ? sharedBin : "";
    }
}

function buildSanitizedChildPath(rawPath, homeDir, sharedBin = "") {
    const homeNorm = String(homeDir || "").trim().replace(/[\\/]+$/, "").toLowerCase();
    const segments = String(rawPath || "")
        .split(";")
        .map((s) => s.trim())
        .filter((seg) => {
            if (!seg) return false;
            if (!homeNorm) return true;
            const segNorm = seg.replace(/[\\/]+$/, "").toLowerCase();
            return segNorm !== homeNorm && !segNorm.startsWith(homeNorm + "\\") && !segNorm.startsWith(homeNorm + "/");
        });
    const sysPath = segments.join(";");
    return sharedBin ? (sysPath ? `${sharedBin};${sysPath}` : sharedBin) : sysPath;
}

function secureDeleteFile(filePath) {
    try {
        if (!filePath || !fs.existsSync(filePath)) return;
        try {
            const st = fs.lstatSync(filePath);
            if (st.isFile() && st.size > 0) {
                const fd = fs.openSync(filePath, "r+");
                try {
                    fs.writeSync(fd, Buffer.alloc(Math.min(st.size, 65536), 0), 0, Math.min(st.size, 65536), 0);
                    fs.fsyncSync(fd);
                } finally {
                    fs.closeSync(fd);
                }
            }
        } catch {}
        fs.unlinkSync(filePath);
    } catch {}
}

function escapePsSingleQuote(s) {
    return String(s || "").replace(/'/g, "''");
}

function buildElevatedBootstrapScript({ action, adminPath, adminSha256, specPath, specSha256, resultPath }) {
    const a = escapePsSingleQuote(action);
    const p1 = escapePsSingleQuote(adminPath);
    const h1 = escapePsSingleQuote(adminSha256);
    const p2 = escapePsSingleQuote(specPath);
    const h2 = escapePsSingleQuote(specSha256);
    const p3 = escapePsSingleQuote(resultPath);
    return `$ErrorActionPreference='Stop'
$s=[System.IO.File]::ReadAllBytes('${p1}')
$d=[System.IO.File]::ReadAllBytes('${p2}')
try{[System.IO.File]::WriteAllBytes('${p2}',(New-Object byte[] $d.Length));[System.IO.File]::Delete('${p2}')}catch{}
$sha=[System.Security.Cryptography.SHA256]::Create()
$c1=([BitConverter]::ToString($sha.ComputeHash($s))-replace'-','').ToLowerInvariant()
$c2=([BitConverter]::ToString($sha.ComputeHash($d))-replace'-','').ToLowerInvariant()
if($c1-ne'${h1}' -or $c2-ne'${h2}'){throw 'Admin script or spec integrity check failed'}
$sb=[scriptblock]::Create([System.Text.Encoding]::UTF8.GetString($s))
& $sb -Action '${a}' -SpecJson ([System.Text.Encoding]::UTF8.GetString($d)) -ResultPath '${p3}'`;
}

function runPowerShell(args, env = {}, timeoutMs = 120000) {
    return new Promise((resolve) => {
        execFile(
            "powershell.exe",
            ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", ...args],
            {
                windowsHide: true,
                timeout: timeoutMs,
                env: { ...process.env, ...env },
            },
            (error, stdout, stderr) => {
                resolve({
                    ok: !error,
                    code: error ? (error.code ?? 1) : 0,
                    stdout: String(stdout || ""),
                    stderr: String(stderr || ""),
                    error: error ? String(error.message || error) : "",
                });
            }
        );
    });
}

function runPowerShellScript(scriptText, env = {}, timeoutMs = 120000) {
    const encoded = Buffer.from(String(scriptText || ""), "utf16le").toString("base64");
    return runPowerShell(["-EncodedCommand", encoded], env, timeoutMs);
}

async function saveEncryptedCredential(accountId, plainPassword) {
    fs.mkdirSync(getCredsDir(), { recursive: true });
    const credPath = getCredFilePath(accountId);
    const ps = `
$ErrorActionPreference = "Stop"
$plain = [Console]::In.ReadToEnd()
$sec = ConvertTo-SecureString -String $plain -AsPlainText -Force
$enc = ConvertFrom-SecureString -SecureString $sec
[System.IO.File]::WriteAllText($env:AGY_CRED_OUT, $enc, [System.Text.Encoding]::UTF8)
`;
    const encoded = Buffer.from(ps, "utf16le").toString("base64");
    const res = await new Promise((resolve) => {
        const proc = spawn(
            "powershell.exe",
            ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded],
            {
                stdio: ["pipe", "pipe", "pipe"],
                windowsHide: true,
                env: { ...process.env, AGY_CRED_OUT: credPath },
            }
        );
        let stdout = "";
        let stderr = "";
        proc.stdin?.on?.("error", () => {});
        proc.stdout?.on?.("error", () => {});
        proc.stderr?.on?.("error", () => {});
        proc.stdout.on("data", (c) => { stdout += String(c); });
        proc.stderr.on("data", (c) => { stderr += String(c); });
        proc.on("error", (err) => resolve({ ok: false, stderr: String(err?.message || err) }));
        proc.on("close", (code) => resolve({ ok: code === 0, code: code ?? 1, stdout, stderr }));
        try {
            proc.stdin.end(String(plainPassword || ""), "utf8");
        } catch {}
    });
    if (!res.ok) {
        throw new Error(`Failed to store DPAPI credential: ${res.stderr || res.error}`);
    }
    return credPath;
}

async function runElevatedAdminAction(action, spec) {
    const { adminPath } = ensureHelperScripts();
    const privateDir = getCredsDir();
    fs.mkdirSync(privateDir, { recursive: true });
    const token = `${Date.now()}_${crypto.randomBytes(8).toString("hex")}`;
    const specPath = path.join(privateDir, `agy_spec_${token}.json`);
    const resultPath = path.join(privateDir, `agy_res_${token}.json`);

    const adminBytes = fs.readFileSync(adminPath);
    const specBytes = Buffer.from(JSON.stringify(spec), "utf8");
    const adminSha256 = crypto.createHash("sha256").update(adminBytes).digest("hex");
    const specSha256 = crypto.createHash("sha256").update(specBytes).digest("hex");

    fs.writeFileSync(specPath, specBytes);
    try {
        // Run elevated via integrity-verified -EncodedCommand bootstrap (eliminates UAC TOCTOU)
        const bootstrap = buildElevatedBootstrapScript({
            action,
            adminPath,
            adminSha256,
            specPath,
            specSha256,
            resultPath,
        });
        const bootstrapB64 = Buffer.from(bootstrap, "utf16le").toString("base64");
        const launcher = `
$ErrorActionPreference = "Stop"
$argList = @(
    "-NoProfile",
    "-NonInteractive",
    "-ExecutionPolicy", "Bypass",
    "-EncodedCommand", $env:AGY_ADMIN_BOOTSTRAP_B64
)
$p = Start-Process -FilePath "powershell.exe" -ArgumentList $argList -Verb RunAs -WindowStyle Hidden -Wait -PassThru
exit $p.ExitCode
`;
        const runRes = await runPowerShellScript(launcher, {
            AGY_ADMIN_BOOTSTRAP_B64: bootstrapB64,
        });

        let parsed = null;
        if (fs.existsSync(resultPath)) {
            try {
                parsed = JSON.parse(fs.readFileSync(resultPath, "utf8").replace(/^\uFEFF/, ""));
            } catch {}
        }

        if (parsed && parsed.ok) {
            return { ok: true, ...parsed };
        }
        if (parsed && !parsed.ok) {
            return { ok: false, error: "uac_action_failed", message: parsed.error || "Elevated setup failed" };
        }
        const rawErr = (runRes.stderr || runRes.error || "").trim();
        if (/cancel|отмен/i.test(rawErr)) {
            return { ok: false, error: "uac_cancelled", message: "UAC cancelled by user" };
        }
        return { ok: false, error: "uac_failed", message: rawErr || `Elevated process exited with code ${runRes.code}` };
    } finally {
        secureDeleteFile(specPath);
        secureDeleteFile(resultPath);
    }
}

async function checkWindowsUserExists(winUser) {
    if (process.platform !== "win32" || !winUser) return false;
    const res = await runPowerShell([
        "-Command",
        `if (Get-LocalUser -Name $env:AGY_CHECK_USER -ErrorAction SilentlyContinue) { Write-Output "YES" } else { Write-Output "NO" }`,
    ], { AGY_CHECK_USER: winUser });
    return res.ok && res.stdout.trim().includes("YES");
}

function isIsolatedAccountProvisionedSync(accountId, winUser) {
    if (process.platform !== "win32") return false;
    const id = sanitizeId(accountId);
    const credPath = getCredFilePath(id);
    const geminiDir = getIsolatedGeminiDir(id);
    if (!winUser || !fs.existsSync(credPath) || !fs.existsSync(geminiDir)) return false;
    const usersGroupMembers = getAgyUsersGroupMembersSync();
    return usersGroupMembers === null || usersGroupMembers.has(String(winUser).toLowerCase());
}

function parseAgyUsersGroupMembers(output) {
    const members = [];
    for (const line of String(output || "").split(/\r?\n/)) {
        const match = line.trim().match(/(?:^|\\)(AgyAcc_[a-zA-Z0-9]{4,12})$/);
        if (match) members.push(match[1]);
    }
    return [...new Set(members)];
}

/**
 * Builds the PowerShell snippet that outputs local accounts present in both
 * Users (S-1-5-32-545) and Administrators (S-1-5-32-544).
 */
function buildGroupMembersCheckScript() {
    return [
        "$u = @(Get-LocalGroupMember -SID 'S-1-5-32-545' -ErrorAction Stop | ForEach-Object { if ($_.Name) { $_.Name } })",
        "$a = @{}",
        "Get-LocalGroupMember -SID 'S-1-5-32-544' -ErrorAction Stop | ForEach-Object { if ($_.Name) { $a[$_.Name.ToLowerInvariant()] = $true } }",
        "$u | Where-Object { $a.ContainsKey($_.ToLowerInvariant()) }",
    ].join("; ");
}

/**
 * Returns cached set of AgyAcc_* accounts provisioned in both Users and Administrators.
 * Existing accounts lacking Administrators membership evaluate to false so repair promotes them.
 */
function getAgyUsersGroupMembersSync() {
    if (process.platform !== "win32") return null;
    if (_usersGroupCache.members && Date.now() - _usersGroupCache.ts < 5000) return _usersGroupCache.members;
    try {
        const script = buildGroupMembersCheckScript();
        const stdout = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
            windowsHide: true,
            timeout: 5000,
            encoding: "utf8",
            stdio: ["ignore", "pipe", "ignore"],
        });
        const members = new Set(parseAgyUsersGroupMembers(stdout).map((name) => name.toLowerCase()));
        _usersGroupCache = { ts: Date.now(), members };
        return members;
    } catch {
        return null;
    }
}

async function provisionIsolatedAccount(accountId, existingWinUser = "") {
    if (process.platform !== "win32") {
        return { ok: false, error: "unsupported_platform", message: "Windows user isolation requires Windows." };
    }
    const id = sanitizeId(accountId);

    const winUser = existingWinUser || buildWinUsername(id);
    const password = generateStrongPassword();
    const accountRoot = getIsolatedAccountRoot(id);
    const geminiDir = getIsolatedGeminiDir(id);
    const tempDir = getIsolatedTempDir(id);
    const sharedBinDir = path.join(ACCOUNTS_DATA_ROOT, "bin");
    const primaryUser = os.userInfo().username || process.env.USERNAME || "";
    const installDir = getAntigravityInstallDir();

    const adminRes = await runElevatedAdminAction("provision", {
        winUser,
        password,
        primaryUser,
        installDir,
        accountRoot,
        geminiDir,
        tempDir,
        sharedBinDir,
        nodeExecPath: process.execPath,
    });
    if (!adminRes.ok) {
        return adminRes;
    }

    _usersGroupCache = { ts: 0, members: null };
    await saveEncryptedCredential(id, password);
    ensureSharedNodeWrapper();
    scrubClonedIdentityArtifacts(geminiDir);

    return {
        ok: true,
        winUser,
        accountRoot,
        geminiDir,
        tempDir,
    };
}

const IDENTITY_ARTIFACT_FILENAMES = ["installation_id", "installation_uuid"];
const IDENTITY_CONFIG_KEYS = new Set([
    "installation_id",
    "installationid",
    "installation_uuid",
    "installationuuid",
    "remotecontrolhostname",
    "remote_control_hostname",
    "machineid",
    "machine_id",
    "deviceid",
    "device_id",
    "telemetrymachineid",
]);

function stripIdentityKeysDeep(val, seen = new WeakSet(), removedOut = null) {
    if (val === null || typeof val !== "object") return val;
    if (seen.has(val)) return Array.isArray(val) ? [] : {};
    seen.add(val);
    if (Array.isArray(val)) {
        return val.map((item) => stripIdentityKeysDeep(item, seen, removedOut));
    }
    const out = {};
    for (const [k, v] of Object.entries(val)) {
        if (IDENTITY_CONFIG_KEYS.has(String(k).toLowerCase())) {
            if (removedOut) removedOut.push(k);
            continue;
        }
        out[k] = stripIdentityKeysDeep(v, seen, removedOut);
    }
    return out;
}

/**
 * Removes accidentally cloned profile identity files (installation_id, installation_uuid)
 * and strips identity keys (installation_id, installation_uuid, remoteControlHostname)
 * from config JSON files inside an isolated profile's .gemini directory.
 */
function scrubClonedIdentityArtifacts(geminiDir) {
    const removedFiles = [];
    const strippedKeys = [];
    if (!geminiDir || typeof geminiDir !== "string" || !fs.existsSync(geminiDir)) {
        return { ok: true, removedFiles, strippedKeys };
    }
    const root = path.resolve(geminiDir);
    const dirsToCheck = [root, path.join(root, "config")];
    for (const dir of dirsToCheck) {
        for (const fname of IDENTITY_ARTIFACT_FILENAMES) {
            const target = path.join(dir, fname);
            try {
                if (fs.existsSync(target) && !fs.lstatSync(target).isSymbolicLink()) {
                    fs.unlinkSync(target);
                    removedFiles.push(path.relative(root, target));
                }
            } catch {}
        }
    }
    const jsonCandidates = [
        path.join(root, "config", "config.json"),
        path.join(root, "config", "settings.json"),
        path.join(root, "settings.json"),
    ];
    for (const cfgFile of jsonCandidates) {
        try {
            if (!fs.existsSync(cfgFile) || fs.lstatSync(cfgFile).isSymbolicLink()) continue;
            const parsed = JSON.parse(fs.readFileSync(cfgFile, "utf8"));
            const found = [];
            const cleaned = stripIdentityKeysDeep(parsed, new WeakSet(), found);
            if (found.length > 0) {
                const tmp = `${cfgFile}.${process.pid}.${Date.now()}.tmp`;
                fs.writeFileSync(tmp, JSON.stringify(cleaned, null, 2), { encoding: "utf8", mode: 0o600 });
                fs.renameSync(tmp, cfgFile);
                strippedKeys.push(...found);
            }
        } catch {}
    }
    return { ok: true, removedFiles, strippedKeys };
}

async function removeIsolatedAccount(accountId, winUser) {
    const id = sanitizeId(accountId);
    const credPath = getCredFilePath(id);
    if (process.platform === "win32" && winUser) {
        const res = await runElevatedAdminAction("remove", {
            winUser,
            accountRoot: getIsolatedAccountRoot(id),
            installDir: getAntigravityInstallDir(),
            sharedBinDir: path.join(ACCOUNTS_DATA_ROOT, "bin"),
        });
        if (!res || !res.ok) {
            return res || { ok: false, error: "uac_failed" };
        }
    }
    try { if (fs.existsSync(credPath)) fs.unlinkSync(credPath); } catch {}
    try {
        const marker = getProxyMarkerPath(id);
        if (fs.existsSync(marker)) fs.unlinkSync(marker);
    } catch {}
    return { ok: true };
}

function isBlockedWorkspacePath(normPath) {
    const home = os.homedir();
    const appDataRoot = getAppDataRoot();
    const norm = String(normPath || "").toLowerCase().replace(/[\\\/]+$/, "");
    if (!norm || norm.length <= 3) return true;

    const cleanNorm = (p) => p ? path.resolve(p).toLowerCase().replace(/[\\\/]+$/, "") : "";
    const exactBlocked = [
        home,
        path.dirname(home),
        path.join(home, "AppData"),
        process.env.USERPROFILE,
        process.env.LOCALAPPDATA,
        process.env.PROGRAMDATA,
        process.env.PUBLIC,
        process.env.ALLUSERSPROFILE,
        "c:",
    ].map(cleanNorm).filter(Boolean);

    if (exactBlocked.includes(norm)) return true;

    const subtreeBlocked = [
        process.env.WINDIR,
        process.env.PROGRAMFILES,
        process.env["ProgramFiles(x86)"],
        process.env.CommonProgramFiles,
        process.env["CommonProgramFiles(x86)"],
        ACCOUNTS_DATA_ROOT,
        appDataRoot,
        getSharedAppDir(),
        getCredsDir(),
        getScriptsDir(),
        path.join(home, ".gemini"),
        path.join(home, ".gemini-profiles"),
        path.join(home, ".ssh"),
        path.join(home, ".aws"),
        path.join(home, ".gnupg"),
        path.join(home, ".kube"),
        path.join(home, ".docker"),
        path.join(home, ".azure"),
        path.join(home, ".config"),
        path.join(home, "AppData", "Roaming"),
        path.join(home, "AppData", "LocalLow"),
        path.join(home, "AppData", "Local", "Programs"),
        path.join(home, "AppData", "Local", "Google"),
        path.join(home, "AppData", "Local", "Microsoft"),
    ].map(cleanNorm).filter(Boolean);

    for (const prefix of subtreeBlocked) {
        if (norm === prefix || norm.startsWith(prefix + "\\")) {
            return true;
        }
    }

    // Also block if target is a parent directory containing sensitive roots
    for (const critical of [home, appDataRoot, process.env.WINDIR, process.env.PROGRAMFILES].map(cleanNorm).filter(Boolean)) {
        if (critical.startsWith(norm + "\\")) {
            return true;
        }
    }
    return false;
}

/**
 * Grants Modify (read/write) ACL on a user-selected workspace folder to the
 * secondary Windows account. Because the primary user owns folders inside
 * their home directory, icacls succeeds without UAC.
 */
async function grantWorkspaceAccess(winUser, folderPath) {
    if (process.platform !== "win32" || !winUser || !folderPath) {
        return { ok: true, skipped: true };
    }
    if (!/^AgyAcc_[a-zA-Z0-9]{4,12}$/.test(String(winUser))) {
        return { ok: false, error: "invalid_win_user" };
    }
    try {
        const resolved = path.resolve(folderPath);
        if (isBlockedWorkspacePath(resolved)) {
            return { ok: false, error: "blocked_sensitive_root" };
        }
        if (!fs.existsSync(resolved)) {
            return { ok: false, error: "folder_not_found" };
        }
        let realTarget = resolved;
        try {
            const lst = fs.lstatSync(resolved);
            if (lst.isSymbolicLink()) {
                return { ok: false, error: "blocked_sensitive_root" };
            }
            realTarget = fs.realpathSync(resolved);
        } catch {
            return { ok: false, error: "folder_not_found" };
        }
        if (isBlockedWorkspacePath(realTarget)) {
            return { ok: false, error: "blocked_sensitive_root" };
        }
        try {
            if (!fs.statSync(realTarget).isDirectory()) {
                return { ok: false, error: "folder_not_found" };
            }
        } catch {
            return { ok: false, error: "folder_not_found" };
        }
        // Grant non-inheriting Traverse (X) on parent directories if inside user profile,
        // and inheritable Modify (OI)(CI)M on the workspace folder itself (without slow /T walk).
        const ps = `
$ErrorActionPreference = "Stop"
$target = $env:AGY_GRANT_DIR
$user = $env:AGY_GRANT_USER
$cur = Split-Path -Path $target -Parent
while ($cur -and $cur.Length -gt 3) {
    & icacls.exe $cur /grant ($user + ":(NP)(X)") /C /Q | Out-Null
    $next = Split-Path -Path $cur -Parent
    if ($next -eq $cur) { break }
    $cur = $next
}
& icacls.exe $target /grant ($user + ":(OI)(CI)M") /C /Q | Out-Null
Write-Output "OK"
`;
        const res = await runPowerShellScript(ps, {
            AGY_GRANT_DIR: realTarget,
            AGY_GRANT_USER: winUser,
        }, 15000);
        return { ok: res.ok, stderr: res.stderr };
    } catch (err) {
        return { ok: false, error: String(err?.message || err) };
    }
}

function getProxyMarkerPath(accountId) {
    return path.join(getIsolatedAccountRoot(accountId), ".agy_proxy_registry");
}

const ISOLATED_ENV_FORWARD_KEYS = [
    "ANTIGRAVITY_SERVER_CSRF_TOKEN",
    "AGY_REQUIRE_AUTHENTICATED_UI_BOOTSTRAP",
    "CHROME_DEVTOOLS_MCP_JS",
    "CHROME_DEVTOOLS_MCP_NO_CONFIG_DISCOVERY",
    "CHROME_DEVTOOLS_MCP_NO_USAGE_STATISTICS",
    "CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS",
    "AGY_BROWSER_ACTIVE_PORT_FILE",
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "ALL_PROXY",
    "AG_LS_PROXY",
    "NO_PROXY",
    "http_proxy",
    "https_proxy",
    "all_proxy",
    "ag_ls_proxy",
    "no_proxy",
];

/**
 * Builds the minimal environment for the isolated LS (Windows env is case-insensitive).
 * When proxy is our own dynamic Smart Network Bridge (`source === "agy-bridge"`), it takes
 * ownership of HTTP(S)_PROXY / ALL_PROXY / AG_LS_PROXY so VPN/TUN, SOCKS5, PAC, AGUnlocker,
 * and Per-Account Proxy hot-switch dynamically without restarting LS.
 * For non-bridge descriptors, an explicit HTTP(S)_PROXY from the parent env wins.
 */
function buildIsolatedChildEnv({ env, proxy = null, rawPath = "", homeDir = "", sharedBin = "" } = {}) {
    const childEnv = {};
    for (const k of ISOLATED_ENV_FORWARD_KEYS) {
        if (env && env[k] !== undefined && env[k] !== null && String(env[k]) !== "") {
            childEnv[k.toUpperCase()] = String(env[k]);
        }
    }
    // Make LS print ANTIGRAVITY_OPEN_URL so Electron opens OAuth in the primary user's browser
    childEnv["ANTIGRAVITY_VSCODE_HOST"] = "1";

    if (proxy && proxy.url && proxy.source === "agy-bridge") {
        Object.assign(childEnv, buildProxyEnv(proxy));
        childEnv.NO_PROXY = mergeNoProxyList(childEnv.NO_PROXY);
    } else {
        const hasExplicitProxy = Boolean(childEnv.HTTP_PROXY || childEnv.HTTPS_PROXY || childEnv.ALL_PROXY || childEnv.AG_LS_PROXY);
        if (proxy && !hasExplicitProxy) {
            Object.assign(childEnv, buildProxyEnv(proxy));
        }
        if (proxy || hasExplicitProxy) {
            childEnv.NO_PROXY = mergeNoProxyList(childEnv.NO_PROXY);
        }
    }

    // Build clean PATH excluding primary user's profile directories
    const cleanPath = buildSanitizedChildPath(rawPath, homeDir, sharedBin);
    if (cleanPath) {
        childEnv["PATH"] = cleanPath;
    }
    return childEnv;
}

/**
 * Spawns language_server.exe under the account's dedicated local Windows user
 * via agy-ls-runner.ps1 (LOGON_WITH_PROFILE + Job Object).
 * Returns a standard ChildProcess whose stdout/stderr relay the LS output.
 */
function spawnIsolatedLanguageServer(opts) {
    const {
        accountId,
        winUser,
        binaryPath,
        args,
        env,
        stdinPayload = "",
    } = opts;

    const id = sanitizeId(accountId);
    const { runnerPath } = ensureHelperScripts();
    const credPath = getCredFilePath(id);
    const geminiDir = getIsolatedGeminiDir(id);
    const tempDir = getIsolatedTempDir(id);
    const sharedBin = ensureSharedNodeWrapper();

    if (!fs.existsSync(credPath)) {
        throw new Error(`Windows account credentials missing for ${id}. Re-provision this account.`);
    }
    try { fs.mkdirSync(geminiDir, { recursive: true }); } catch {}
    try { fs.mkdirSync(tempDir, { recursive: true }); } catch {}

    // Pass only safe/required overrides to child LS environment
    const basePathKey = Object.keys(process.env).find((k) => k.toUpperCase() === "PATH") || "PATH";
    const proxy = opts.proxy !== undefined
        ? opts.proxy
        : (getAccountNetworkBridgeSync(id) || getUnlockerProxySync());
    const childEnv = buildIsolatedChildEnv({
        env,
        proxy,
        rawPath: process.env[basePathKey] || "",
        homeDir: os.homedir(),
        sharedBin,
    });

    const spec = {
        accountId: id,
        winUser,
        credPath,
        binaryPath,
        workingDir: geminiDir,
        tempDir,
        parentPid: process.pid,
        args: Array.isArray(args) ? args : [],
        env: childEnv,
        stdinPayload: String(stdinPayload || ""),
        proxyRegistry: planIsolatedProxyRegistry(getProxyMarkerPath(id), proxy),
    };
    if (proxy) {
        console.log(`[AgyWinIsolation] [${id}] routing isolated LS via ${proxy.redactedUrl || proxy.url} (${proxy.source})`);
    }

    const specB64 = Buffer.from(JSON.stringify(spec), "utf8").toString("base64");
    const proc = spawn(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", runnerPath],
        {
            stdio: ["pipe", "pipe", "pipe"],
            windowsHide: true,
            env: {
                ...process.env,
                AGY_LS_LAUNCH_SPEC_B64: specB64,
            },
        }
    );
    proc.stdin?.on?.("error", () => {});
    proc.stdout?.on?.("error", () => {});
    proc.stderr?.on?.("error", () => {});
    proc.on?.("error", (err) => {
        console.error(`[AgyWinIsolation] [${id}] failed to spawn runner powershell.exe: ${err?.message || err}`);
    });
    return proc;
}

module.exports = {
    ACCOUNTS_DATA_ROOT,
    getSharedAppDir,
    getCredFilePath,
    getIsolatedAccountRoot,
    getIsolatedGeminiDir,
    getIsolatedTempDir,
    buildWinUsername,
    generateStrongPassword,
    parseAgyUsersGroupMembers,
    buildGroupMembersCheckScript,
    buildAdminScriptContent,
    buildRunnerScriptContent,
    buildSanitizedChildPath,
    buildElevatedBootstrapScript,
    isIsolatedAccountProvisionedSync,
    checkWindowsUserExists,
    provisionIsolatedAccount,
    removeIsolatedAccount,
    grantWorkspaceAccess,
    spawnIsolatedLanguageServer,
    ensureHelperScripts,
    UNLOCKER_DEFAULT_PROXY_HOST,
    UNLOCKER_DEFAULT_PROXY_PORT,
    PROXY_NO_PROXY_LIST,
    PROXY_WININET_OVERRIDE,
    DEFAULT_NETWORK_CONFIG,
    isLoopbackHost,
    parseProxyUrl,
    redactProxyUrl,
    parseWinInetProxyServer,
    parseInternetSettingsRegOutput,
    parseElectronResolveProxy,
    probeTcpPort,
    resolveUnlockerProxy,
    getUnlockerProxySync,
    readPrimaryProxySettings,
    readPrimaryAgLsProxyEnvAsync,
    resetUnlockerProxyCache,
    mergeNoProxyList,
    buildProxyEnv,
    applyProxyEnv,
    buildIsolatedChildEnv,
    planIsolatedProxyRegistry,
    scrubClonedIdentityArtifacts,
    getNetworkConfigPath,
    sanitizeNetworkConfig,
    redactNetworkConfig,
    loadNetworkConfig,
    saveNetworkConfig,
    onNetworkConfigChanged,
    getAccountProxyOverride,
    parseCustomDnsToken,
    parseCustomDnsList,
    isGateHost,
    buildDnsQueryPacket,
    parseDnsAnswerPacket,
    parseDnsAiEndpointsPayload,
    classifyDnsIps,
    queryUdpDns,
    queryDohServer,
    queryDotServer,
    probeGateSniEndpoint,
    noteGateNodeOutcome,
    resetDnsBypassCache,
    warmDnsBypass,
    observeLsLogLine,
    getNetworkTelemetrySnapshot,
    dialDirect,
    dialViaHttpProxy,
    dialViaSocks5Proxy,
    dialViaSocks4Proxy,
    dialUpstreamProxy,
    resolveRouteCandidates,
    dialThroughNetworkEngine,
    ensureAccountNetworkBridge,
    getAccountNetworkBridgeSync,
    closeAccountNetworkBridge,
    closeAllNetworkBridges,
    getAccountLastRoute,
    testNetworkConnection,
    getNetworkStatusSnapshot,
};
