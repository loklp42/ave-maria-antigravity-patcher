"use strict";

const http = require("http");
const crypto = require("crypto");
const { isPluginEnabled } = require("./pluginHost");

let electronApp = null;
let electronSession = null;
try {
    const el = require("electron");
    electronApp = el.app || null;
    electronSession = el.session || null;
} catch {}

let serverPort = 0;
let serverStarted = false;
let activeServer = null;

const SERVER_TOKEN = crypto.randomBytes(32).toString("hex");
const SHELL_TOKEN = crypto.randomBytes(32).toString("hex");
const PROFILE_TOKEN_MAP = new Map([["default", SERVER_TOKEN]]);
const TOKEN_TO_PROFILE = new Map([[SERVER_TOKEN, "default"]]);

const sseClients = new Map(); // res -> { authRole }
const SHELL_ONLY_SSE_EVENTS = new Set(["network"]);

// Typed in-process Event Bus (breaks reverse module cycles across layers)
const _eventListeners = new Map(); // eventName -> Set<Function>
// DI service locator (allows L0/L1/L2 components to invoke upper/sibling hooks cleanly)
const _services = new Map(); // serviceName -> any
// HTTP route table populated dynamically by enabled L5 plugins
const _exactRoutes = new Map(); // exactPath -> { handler, pluginName }
const _prefixRoutes = []; // Array<{ prefix, handler, pluginName }>
// Renderer script/style injectors registered by enabled plugins
const _injectors = []; // Array<{ pluginName, priority, inject }>
const _injectedCssByWc = new WeakMap();
const _cssInvalidationHookedWc = new WeakSet();

function invalidateInjectedCssForWebContents(hubContents) {
    if (!hubContents || typeof hubContents !== "object") return false;
    return _injectedCssByWc.delete(hubContents);
}

function registerService(name, impl) {
    const key = String(name || "").trim();
    if (!key) throw new Error("Service name required");
    if (impl === undefined || impl === null) {
        _services.delete(key);
        return null;
    }
    _services.set(key, impl);
    return impl;
}

function getService(name) {
    return _services.get(String(name || "").trim()) ?? null;
}

function hasService(name) {
    return _services.has(String(name || "").trim());
}

function on(eventName, listener) {
    if (typeof listener !== "function") return () => {};
    const key = String(eventName || "").trim();
    let set = _eventListeners.get(key);
    if (!set) {
        set = new Set();
        _eventListeners.set(key, set);
    }
    set.add(listener);
    return () => off(key, listener);
}

function off(eventName, listener) {
    const key = String(eventName || "").trim();
    const set = _eventListeners.get(key);
    if (!set) return;
    set.delete(listener);
    if (set.size === 0) _eventListeners.delete(key);
}

function emit(eventName, payload) {
    const set = _eventListeners.get(String(eventName || "").trim());
    if (!set || set.size === 0) return;
    for (const fn of [...set]) {
        try {
            fn(payload);
        } catch (err) {
            console.warn(`[Bootstrap] Event listener error for [${eventName}]:`, err?.message || err);
        }
    }
}

function registerExactRoute(routePath, handler, pluginName = "") {
    if (typeof routePath !== "string" || typeof handler !== "function") return;
    const ownerName = String(pluginName || "");
    const existing = _exactRoutes.get(routePath);
    const owners = existing && existing.handler === handler && existing.owners
        ? new Set(existing.owners)
        : new Set();
    if (ownerName) owners.add(ownerName);
    _exactRoutes.set(routePath, { handler, pluginName: ownerName, owners });
}

function registerPrefixRoute(prefix, handler, pluginName = "") {
    if (typeof prefix !== "string" || typeof handler !== "function") return;
    const existingIdx = _prefixRoutes.findIndex((r) => r.prefix === prefix && r.pluginName === pluginName);
    const entry = { prefix, handler, pluginName };
    if (existingIdx >= 0) {
        _prefixRoutes[existingIdx] = entry;
    } else {
        _prefixRoutes.push(entry);
    }
}

function unregisterPluginRoutes(pluginName) {
    const ownerName = String(pluginName || "");
    for (const [p, entry] of [..._exactRoutes.entries()]) {
        if (entry.owners && entry.owners.size > 0) {
            entry.owners.delete(ownerName);
            if (entry.owners.size === 0) _exactRoutes.delete(p);
        } else if (entry.pluginName === pluginName) {
            _exactRoutes.delete(p);
        }
    }
    for (let i = _prefixRoutes.length - 1; i >= 0; i--) {
        if (_prefixRoutes[i].pluginName === pluginName) _prefixRoutes.splice(i, 1);
    }
}

function clearRoutes() {
    _exactRoutes.clear();
    _prefixRoutes.length = 0;
}

function registerInjector(entry) {
    if (!entry || typeof entry.inject !== "function") return;
    const item = {
        pluginName: String(entry.pluginName || ""),
        priority: Number.isFinite(Number(entry.priority)) ? Number(entry.priority) : 50,
        inject: entry.inject,
    };
    _injectors.push(item);
    _injectors.sort((a, b) => a.priority - b.priority);
}

function unregisterPluginInjectors(pluginName) {
    for (let i = _injectors.length - 1; i >= 0; i--) {
        if (_injectors[i].pluginName === pluginName) _injectors.splice(i, 1);
    }
}

function getRegisteredInjectors() {
    return _injectors.slice();
}

function getElectronApp() {
    const svc = getService("electron");
    if (svc?.app) return svc.app;
    try { return require("electron")?.app || electronApp; } catch { return electronApp; }
}

function getElectronSession() {
    const svc = getService("electron");
    if (svc?.session) return svc.session;
    try { return require("electron")?.session || electronSession; } catch { return electronSession; }
}

function getProfileServerToken(profileId = "default") {
    const pid = String(profileId || "default").trim() || "default";
    if (PROFILE_TOKEN_MAP.has(pid)) return PROFILE_TOKEN_MAP.get(pid);
    const tok = crypto.randomBytes(32).toString("hex");
    PROFILE_TOKEN_MAP.set(pid, tok);
    TOKEN_TO_PROFILE.set(tok, pid);
    return tok;
}

function getProfileIdForToken(tok) {
    return TOKEN_TO_PROFILE.get(String(tok || "")) || null;
}

function getShellServerToken() {
    return SHELL_TOKEN;
}

function getLocalServerPort() {
    return serverPort;
}

function getLocalServerToken() {
    return SERVER_TOKEN;
}

function safeEqualTokens(a, b) {
    const ba = Buffer.from(String(a || ""), "utf8");
    const bb = Buffer.from(String(b || ""), "utf8");
    return ba.length > 0 && ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

function isQueryTokenAllowedPath(pathname) {
    const p = String(pathname || "");
    if (p.startsWith("/fonts/")) {
        const sub = p.slice("/fonts/".length);
        return Boolean(
            sub &&
            !sub.includes("/") &&
            sub !== "list" &&
            sub !== "add" &&
            sub !== "upload" &&
            sub !== "open" &&
            sub !== "delete"
        );
    }
    if (p.startsWith("/accounts/avatar/")) {
        const sub = p.slice("/accounts/avatar/".length);
        return Boolean(sub && !sub.includes("/") && !sub.includes("\\") && !sub.includes(".."));
    }
    return p === "/events" || p.startsWith("/stream/") || p.startsWith("/poster/") || p === "/media/cover" || p.startsWith("/shell/");
}

function defaultIsAllowedOrigin(origin, port = serverPort) {
    if (!origin) return true;
    if (port > 0 && origin === `http://127.0.0.1:${port}`) return true;
    try {
        const u = new URL(origin);
        if (u.protocol !== "https:" || u.hostname !== "127.0.0.1" || !u.port) return false;
        const checker = getService("isAllowedLsOrigin");
        if (typeof checker === "function") {
            return Boolean(checker(u.port, origin));
        }
        return false;
    } catch {
        return false;
    }
}

function isShellOnlyPath(pathname) {
    const p = String(pathname || "");
    return (
        p.startsWith("/shell/") ||
        p === "/accounts/add" ||
        p === "/accounts/default-isolation" ||
        p === "/accounts/delete" ||
        p === "/accounts/grant-folder" ||
        p === "/accounts/isolation-disclaimer" ||
        p === "/accounts/repair-isolation" ||
        p === "/accounts/rename" ||
        p === "/accounts/stop-server" ||
        p === "/accounts/switch" ||
        p === "/stats/summary" ||
        p === "/stats/reset" ||
        p === "/stats/export-png" ||
        p === "/tabs/close" ||
        p === "/tabs/bar-height" ||
        p === "/tabs/tooltip" ||
        p === "/vault/acl/check" ||
        p === "/vault/acl/fix" ||
        p === "/vault/presets/save" ||
        p === "/vault/presets/delete"
    );
}

function validateLocalServerRequest(req, reqUrl, opts = {}) {
    const port = Number(opts.serverPort ?? serverPort);
    const token = String(opts.token ?? SERVER_TOKEN);
    const hasExplicitShellToken = typeof opts.shellToken === "string" && opts.shellToken.length > 0;
    const shellToken = hasExplicitShellToken ? opts.shellToken : "";
    const resolveProfileToken = typeof opts.resolveProfileToken === "function" ? opts.resolveProfileToken : null;
    const checkOrigin = typeof opts.isAllowedOrigin === "function"
        ? opts.isAllowedOrigin
        : (orig) => defaultIsAllowedOrigin(orig, port);

    const host = String(req?.headers?.host || "").toLowerCase();
    if (port > 0 && host !== `127.0.0.1:${port}`) {
        return { ok: false, status: 403, body: "Forbidden host", contentType: "text/plain; charset=utf-8" };
    }

    const origin = req?.headers?.origin ? String(req.headers.origin) : "";
    if (origin && !checkOrigin(origin)) {
        return { ok: false, status: 403, body: "Forbidden origin", contentType: "text/plain; charset=utf-8" };
    }

    if (req?.method === "OPTIONS") {
        return { ok: true, preflight: true, origin };
    }

    const pathname = String(reqUrl?.pathname || "");
    const headerTok = String(req?.headers?.["x-agy-token"] || "");
    const queryTok = reqUrl?.searchParams?.get("t") || "";
    const qAllowed = isQueryTokenAllowedPath(pathname);

    if (hasExplicitShellToken) {
        const isShellAuthed = safeEqualTokens(headerTok, shellToken) || (qAllowed && safeEqualTokens(queryTok, shellToken));
        if (isShellAuthed) {
            return { ok: true, preflight: false, origin, authRole: "shell", authProfile: null };
        }
    }

    const matchTabToken = (cand) => {
        if (!cand) return null;
        if (resolveProfileToken) {
            const p = resolveProfileToken(cand);
            if (p) return p;
        }
        if (safeEqualTokens(cand, token)) return "default";
        return null;
    };

    const matchedProfile = matchTabToken(headerTok) || (qAllowed ? matchTabToken(queryTok) : null);
    if (!matchedProfile) {
        return { ok: false, status: 401, body: '{"ok":false,"error":"unauthorized"}', contentType: "application/json; charset=utf-8" };
    }

    if (hasExplicitShellToken && isShellOnlyPath(pathname)) {
        return { ok: false, status: 403, body: '{"ok":false,"error":"shell_token_required"}', contentType: "application/json; charset=utf-8" };
    }

    return { ok: true, preflight: false, origin, authRole: "tab", authProfile: matchedProfile };
}

function buildShellCspHeader(port) {
    const origin = port > 0 ? `http://127.0.0.1:${port}` : "'self'";
    return [
        `default-src 'self' ${origin}`,
        `script-src 'self' 'unsafe-inline'`,
        `style-src 'self' 'unsafe-inline'`,
        `font-src 'self' ${origin} data: blob:`,
        `img-src 'self' ${origin} https: data: blob:`,
        `media-src 'self' ${origin} data: blob:`,
        `connect-src 'self' ${origin}`,
        `object-src 'none'`,
        `base-uri 'none'`,
        `frame-ancestors 'none'`,
    ].join("; ");
}

function getSseClientCount() {
    return sseClients.size;
}

function broadcastSseEvent(eventName, payload) {
    if (sseClients.size === 0) return;
    let msg = "";
    try {
        msg = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
    } catch {
        return;
    }
    const shellOnly = SHELL_ONLY_SSE_EVENTS.has(eventName);
    let pruned = false;
    for (const [res, meta] of [...sseClients.entries()]) {
        if (shellOnly && meta?.authRole !== "shell") continue;
        try {
            if (res.writableEnded || res.destroyed || (Number(res.writableLength) || 0) > 512 * 1024) {
                try { if ((Number(res.writableLength) || 0) > 512 * 1024) res.destroy?.(); } catch {}
                sseClients.delete(res);
                pruned = true;
                continue;
            }
            res.write(msg);
        } catch {
            sseClients.delete(res);
            pruned = true;
        }
    }
    if (pruned) {
        emit("sse-clients-changed", { count: sseClients.size });
    }
}

function dispatchHttpRoute(reqUrl, req, res, authCtx) {
    const pathname = String(reqUrl?.pathname || "");
    const routeCtx = {
        reqUrl,
        req,
        res,
        serverPort,
        broadcastSseEvent,
        authRole: authCtx?.authRole || "tab",
        authProfile: authCtx?.authProfile || null,
        authCtx,
    };

    const exact = _exactRoutes.get(pathname);
    if (exact && typeof exact.handler === "function") {
        const handled = exact.handler(routeCtx);
        if (handled !== false) return true;
    }
    for (const entry of _prefixRoutes) {
        if (pathname.startsWith(entry.prefix)) {
            const handled = entry.handler(routeCtx);
            if (handled !== false) return true;
        }
    }
    return false;
}

function handleHttpRequest(req, res) {
    try {
        const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
        const check = validateLocalServerRequest(req, reqUrl, {
            serverPort,
            token: SERVER_TOKEN,
            shellToken: SHELL_TOKEN,
            resolveProfileToken: getProfileIdForToken,
        });
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Referrer-Policy", "no-referrer");
        if (!check.ok) {
            res.writeHead(check.status, { "Content-Type": check.contentType || "text/plain; charset=utf-8" });
            res.end(check.body || "");
            return;
        }
        if (check.origin) {
            res.setHeader("Access-Control-Allow-Origin", check.origin);
            res.setHeader("Vary", "Origin");
        }
        res.setHeader("Access-Control-Allow-Methods", "GET, POST, HEAD, OPTIONS");
        res.setHeader("Access-Control-Allow-Headers", "Range, Content-Type, X-Agy-Token");
        res.setHeader("Access-Control-Expose-Headers", "Content-Range, Content-Length, Accept-Ranges");
        if (check.preflight) {
            res.writeHead(204);
            res.end();
            return;
        }

        if (reqUrl.pathname === "/events") {
            res.writeHead(200, {
                "Content-Type": "text/event-stream; charset=utf-8",
                "Cache-Control": "no-cache, no-store",
                "Connection": "keep-alive",
            });
            res.write(": connected\n\n");
            sseClients.set(res, { authRole: check.authRole || "tab" });
            emit("sse-clients-changed", { count: sseClients.size });
            const ping = setInterval(() => {
                if (res.writableEnded || res.destroyed || (Number(res.writableLength) || 0) > 512 * 1024) {
                    clearInterval(ping);
                    try { if ((Number(res.writableLength) || 0) > 512 * 1024) res.destroy?.(); } catch {}
                    if (sseClients.delete(res)) emit("sse-clients-changed", { count: sseClients.size });
                    return;
                }
                try { res.write(": ping\n\n"); } catch { clearInterval(ping); if (sseClients.delete(res)) emit("sse-clients-changed", { count: sseClients.size }); }
            }, 25000);
            if (typeof ping.unref === "function") ping.unref();
            const cleanupSse = () => {
                clearInterval(ping);
                if (sseClients.delete(res)) emit("sse-clients-changed", { count: sseClients.size });
            };
            req.on("close", cleanupSse);
            res.on("close", cleanupSse);
            return;
        }

        if (reqUrl.pathname === "/ui/ready") {
            if (req.method !== "POST") {
                res.writeHead(405, { "Content-Type": "application/json; charset=utf-8" });
                res.end('{"ok":false,"error":"method_not_allowed"}');
                return;
            }
            const chunks = [];
            let totalBytes = 0;
            let aborted = false;
            req.on("data", (chunk) => {
                if (aborted) return;
                totalBytes += chunk.length;
                if (totalBytes > 4096) {
                    aborted = true;
                    if (!res.headersSent) {
                        res.writeHead(413, { "Content-Type": "application/json; charset=utf-8" });
                        res.end('{"ok":false,"error":"payload_too_large"}');
                    }
                    try { req.destroy?.(); } catch {}
                    return;
                }
                chunks.push(chunk);
            });
            req.on("end", () => {
                if (aborted) return;
                let parsed = {};
                try {
                    const raw = Buffer.concat(chunks).toString("utf8").trim();
                    if (raw) parsed = JSON.parse(raw);
                } catch {
                    parsed = {};
                }
                const rawView = typeof parsed?.view === "string" ? parsed.view.trim().toLowerCase() : "";
                const validView = rawView === "tabbar" || rawView === "picker" || rawView === "tab" ? rawView : "";
                const isShell = check.authRole === "shell";
                if (!isShell && (rawView === "tabbar" || rawView === "picker")) {
                    if (!res.headersSent) {
                        res.writeHead(403, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
                        res.end('{"ok":false,"error":"forbidden_shell_view"}');
                    }
                    return;
                }
                const view = isShell ? (validView || "picker") : "tab";
                const profile = isShell
                    ? (typeof parsed?.profile === "string" ? parsed.profile.trim().toLowerCase().slice(0, 64) : "")
                    : String(check.authProfile || "default").trim().toLowerCase();
                const reason = typeof parsed?.reason === "string" ? parsed.reason.trim().slice(0, 48) : "ready";
                emit("ui-ready", {
                    view,
                    profile,
                    reason,
                    domReady: typeof parsed?.domReady === "boolean" ? parsed.domReady : undefined,
                    authRole: check.authRole || "tab",
                    ts: Date.now(),
                });
                if (!res.headersSent) {
                    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
                    res.end('{"ok":true}');
                }
            });
            return;
        }

        if (dispatchHttpRoute(reqUrl, req, res, check)) {
            return;
        }

        res.writeHead(404);
        res.end("Not found");
    } catch (err) {
        console.error("[Bootstrap] HTTP error:", err);
        if (!res.headersSent) res.writeHead(500);
        res.end();
    }
}

function ensureLocalServer() {
    if (serverStarted) return activeServer;
    serverStarted = true;
    const srv = http.createServer(handleHttpRequest);
    activeServer = srv;

    srv.on("error", (err) => {
        console.error("[Bootstrap] Local HTTP server error:", err?.message || err);
        serverStarted = false;
        serverPort = 0;
        if (activeServer === srv) activeServer = null;
    });
    const appRef = getElectronApp();
    if (appRef && typeof appRef.once === "function") {
        appRef.once("will-quit", () => {
            stopLocalServer();
        });
    }

    srv.listen(0, "127.0.0.1", () => {
        const addr = srv.address();
        if (addr && typeof addr === "object") {
            serverPort = addr.port;
            emit("server:listening", { port: serverPort });
        }
    });
    if (typeof srv.unref === "function") srv.unref();
    return srv;
}

function stopLocalServer() {
    const hadClients = sseClients.size > 0;
    for (const client of [...sseClients.keys()]) {
        try { client.end(); } catch {}
    }
    sseClients.clear();
    if (hadClients) emit("sse-clients-changed", { count: 0 });
    if (activeServer) {
        try { activeServer.close(); } catch {}
        activeServer = null;
    }
    serverStarted = false;
    serverPort = 0;
}

const cspHookedSessions = new WeakMap();

function rewriteCspHeaderForWallpaper(headers, explicitPort) {
    const out = { ...(headers || {}) };
    const effectivePort = Number(explicitPort) > 0 ? Number(explicitPort) : serverPort;
    const localOrigin = effectivePort > 0 ? `http://127.0.0.1:${effectivePort}` : "";
    if (!localOrigin) return out;
    const targets = [
        ["media-src", `${localOrigin} blob: data:`, `'self' ${localOrigin} blob: data:`],
        ["img-src", `${localOrigin} blob: data:`, `'self' ${localOrigin} https: blob: data:`],
        ["font-src", `${localOrigin} data: blob:`, `'self' ${localOrigin} data: blob:`],
        ["connect-src", `${localOrigin}`, `'self' ${localOrigin}`],
    ];
    for (const key of Object.keys(out)) {
        if (key.toLowerCase() === "content-security-policy" && Array.isArray(out[key])) {
            out[key] = out[key].map((csp) => {
                const directives = String(csp || "").split(";").map((d) => d.trim()).filter(Boolean);
                const seen = new Set();
                const patched = directives.map((dir) => {
                    const m = /^([a-z0-9-]+)(?:\s+(.*))?$/i.exec(dir);
                    if (!m) return dir;
                    const name = m[1].toLowerCase();
                    seen.add(name);
                    const spec = targets.find((t) => t[0] === name);
                    if (!spec) return dir;
                    const rest = m[2] || "";
                    const tokens = rest.split(/\s+/).filter(Boolean);
                    if (tokens.includes(localOrigin)) return dir;
                    const cleanedRest = tokens.filter((t) => t.toLowerCase() !== "'none'").join(" ");
                    return cleanedRest ? `${name} ${spec[1]} ${cleanedRest}` : `${name} ${spec[1]}`;
                });
                for (const [name, _inject, fallback] of targets) {
                    if (!seen.has(name)) {
                        patched.push(`${name} ${fallback}`);
                    }
                }
                return patched.join("; ");
            });
        }
    }
    return out;
}

function attachWallpaperCspToSession(targetSession) {
    if (!targetSession?.webRequest || cspHookedSessions.has(targetSession)) return;
    const webRequest = targetSession.webRequest;
    const origOnHeadersReceived = typeof webRequest.onHeadersReceived === "function"
        ? webRequest.onHeadersReceived.bind(webRequest)
        : null;
    if (!origOnHeadersReceived) return;

    const hookState = { externalListener: null };
    cspHookedSessions.set(targetSession, hookState);

    const urlMatchesExternalFilter = (url, filter) => {
        if (!filter || !Array.isArray(filter.urls) || filter.urls.length === 0) return true;
        const target = String(url || "");
        let parsed = null;
        try { parsed = new URL(target); } catch {}
        return filter.urls.some((pat) => {
            if (typeof pat !== "string" || !pat) return false;
            if (pat === "<all_urls>") return true;
            const m = /^(\*|https?|wss?|file|ftp):\/\/([^/]*)(\/.*)?$/i.exec(pat);
            if (m && parsed) {
                const patScheme = m[1].toLowerCase();
                const patHost = m[2];
                const patPath = m[3] || "/*";
                const urlScheme = parsed.protocol.replace(/:$/, "").toLowerCase();
                if (patScheme === "*") {
                    if (urlScheme !== "http" && urlScheme !== "https") return false;
                } else if (patScheme !== urlScheme) {
                    return false;
                }
                const hasPort = /:\d+$/.test(patHost) || patHost.endsWith(":*");
                const hostTarget = hasPort ? parsed.host : parsed.hostname;
                const hostRegex = new RegExp(`^${patHost.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`, "i");
                if (patHost && !hostRegex.test(hostTarget)) return false;
                const pathRegex = new RegExp(`^${patPath.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`);
                return pathRegex.test(parsed.pathname + parsed.search);
            }
            const escaped = pat.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
            try {
                return new RegExp(`^${escaped}$`).test(target);
            } catch {
                return false;
            }
        });
    };

    try {
        webRequest.onHeadersReceived = function chainedOnHeadersReceived(filterOrListener, maybeListener) {
            if (filterOrListener === null) {
                hookState.externalListener = null;
                return;
            }
            if (typeof filterOrListener === "function") {
                hookState.externalListener = { filter: null, fn: filterOrListener };
            } else if (typeof maybeListener === "function") {
                hookState.externalListener = { filter: filterOrListener, fn: maybeListener };
            } else {
                hookState.externalListener = null;
            }
        };

        origOnHeadersReceived(
            { urls: ["<all_urls>"] },
            (details, callback) => {
                const isLocalUrl = /^https?:\/\/127\.0\.0\.1(?::|\/|$)/i.test(String(details?.url || ""));
                let callbackFired = false;
                const finalize = (resultObj) => {
                    if (callbackFired) return;
                    callbackFired = true;
                    const base = resultObj && typeof resultObj === "object" ? resultObj : {};
                    if (base.cancel) {
                        callback(base);
                        return;
                    }
                    const headers = isLocalUrl
                        ? rewriteCspHeaderForWallpaper(base.responseHeaders || details?.responseHeaders || {})
                        : (base.responseHeaders || details?.responseHeaders);
                    callback({ ...base, responseHeaders: headers });
                };

                const ext = hookState.externalListener;
                if (ext && typeof ext.fn === "function" && urlMatchesExternalFilter(details?.url, ext.filter)) {
                    try {
                        ext.fn(details, finalize);
                        return;
                    } catch {}
                }
                finalize({ responseHeaders: details?.responseHeaders });
            }
        );
    } catch (err) {
        console.error("[Bootstrap] CSP hook error:", err);
    }
}

function registerWallpaperProtocol() {
    if (!isPluginEnabled("wallpaper")) return;
    ensureLocalServer();
    const sesMod = getElectronSession();
    if (sesMod?.defaultSession) {
        attachWallpaperCspToSession(sesMod.defaultSession);
    }
}

function resolveFallbackActiveProfile() {
    const fn = getService("getActiveProfileName");
    if (typeof fn === "function") {
        try { return fn() || "default"; } catch {}
    }
    return "default";
}

function injectRendererIntoHub(hubContents, explicitProfile) {
    if (!hubContents || hubContents.isDestroyed?.()) return Promise.resolve(false);
    const activeInjectors = _injectors.filter((inj) => !inj.pluginName || isPluginEnabled(inj.pluginName));
    if (activeInjectors.length === 0) {
        return Promise.resolve(true);
    }
    ensureLocalServer();
    return new Promise((resolve) => {
        const waitAndInject = (attempt = 0) => {
            if (!hubContents || hubContents.isDestroyed?.()) {
                resolve(false);
                return;
            }
            if (!serverPort) {
                if (attempt < 25) {
                    setTimeout(() => waitAndInject(attempt + 1), 100);
                } else {
                    console.warn("[Bootstrap] Skipping UI injection: local server port unavailable");
                    resolve(false);
                }
                return;
            }
            const curActiveInjectors = _injectors.filter((inj) => !inj.pluginName || isPluginEnabled(inj.pluginName));
            if (curActiveInjectors.length === 0) {
                resolve(true);
                return;
            }
            if (typeof hubContents.on === "function" && !_cssInvalidationHookedWc.has(hubContents)) {
                _cssInvalidationHookedWc.add(hubContents);
                hubContents.on("did-start-navigation", (e) => {
                    if (!e || (e.isMainFrame !== false && !e.isSameDocument)) {
                        _injectedCssByWc.delete(hubContents);
                    }
                });
                hubContents.on("render-process-gone", () => {
                    _injectedCssByWc.delete(hubContents);
                });
            }
            const profile = explicitProfile || resolveFallbackActiveProfile();
            const curUrl = typeof hubContents.getURL === "function" ? hubContents.getURL() : "";
            const cssVisitKey = String(curUrl || "").split("#")[0];
            const firstCssVisit = !cssVisitKey || _injectedCssByWc.get(hubContents) !== cssVisitKey;
            if (firstCssVisit && cssVisitKey) {
                _injectedCssByWc.set(hubContents, cssVisitKey);
            }
            const tabToken = getProfileServerToken(profile);
            const tmSvc = getService("tabManager");
            const initialTabVisible = (tmSvc && typeof tmSvc.isWebContentsVisible === "function")
                ? Boolean(tmSvc.isWebContentsVisible(hubContents))
                : true;
            const ctx = {
                hubContents,
                profile,
                port: serverPort,
                token: tabToken,
                curUrl,
                firstCssVisit,
                initialTabVisible,
            };

            let chain = Promise.resolve();
            for (const inj of curActiveInjectors) {
                chain = chain.then(() => {
                    if (!hubContents || hubContents.isDestroyed?.()) return false;
                    return Promise.resolve(inj.inject(ctx)).catch((e) => {
                        console.error(`[Bootstrap] Injector [${inj.pluginName || "core"}] error:`, e?.message || e);
                        return false;
                    });
                });
            }
            chain.then(() => resolve(!hubContents.isDestroyed?.())).catch(() => resolve(false));
        };
        waitAndInject();
    });
}

module.exports = {
    registerService,
    getService,
    hasService,
    on,
    off,
    emit,
    registerExactRoute,
    registerPrefixRoute,
    unregisterPluginRoutes,
    clearRoutes,
    registerInjector,
    unregisterPluginInjectors,
    getRegisteredInjectors,
    dispatchHttpRoute,
    getProfileServerToken,
    getProfileIdForToken,
    getShellServerToken,
    getLocalServerPort,
    getLocalServerToken,
    safeEqualTokens,
    isQueryTokenAllowedPath,
    defaultIsAllowedOrigin,
    isShellOnlyPath,
    validateLocalServerRequest,
    buildShellCspHeader,
    getSseClientCount,
    broadcastSseEvent,
    handleHttpRequest,
    ensureLocalServer,
    stopLocalServer,
    rewriteCspHeaderForWallpaper,
    attachWallpaperCspToSession,
    registerWallpaperProtocol,
    invalidateInjectedCssForWebContents,
    injectRendererIntoHub,
};
