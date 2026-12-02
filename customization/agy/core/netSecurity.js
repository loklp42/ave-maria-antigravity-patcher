"use strict";

const net = require("net");
const dns = require("dns");
const http = require("http");
const https = require("https");
const tls = require("tls");

/**
 * Strict magic-byte MIME detector for PNG, JPEG, WEBP and GIF image buffers.
 */
function strictDetectImageMime(buf, { minBytes = 16 } = {}) {
    if (!Buffer.isBuffer(buf) || buf.length < minBytes) return null;
    if (
        buf.length >= 8 &&
        buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
        buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
    ) {
        return "image/png";
    }
    if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
        return "image/jpeg";
    }
    if (
        buf.length >= 12 &&
        buf.subarray(0, 4).toString("ascii") === "RIFF" &&
        buf.subarray(8, 12).toString("ascii") === "WEBP"
    ) {
        return "image/webp";
    }
    if (buf.length >= 6) {
        const gifSig = buf.subarray(0, 6).toString("ascii");
        if (gifSig === "GIF87a" || gifSig === "GIF89a") return "image/gif";
    }
    return null;
}

/**
 * Expand an IPv6 address (including embedded IPv4 dotted suffix) into 8 numeric 16-bit hextets.
 */
function expandIpv6Hextets(ip) {
    let s = String(ip || "").trim().toLowerCase();
    if (!s) return null;
    if (s.includes(".")) {
        const lastColon = s.lastIndexOf(":");
        if (lastColon < 0) return null;
        const ipv4Part = s.slice(lastColon + 1);
        if (!net.isIPv4(ipv4Part)) return null;
        const octets = ipv4Part.split(".").map((n) => parseInt(n, 10));
        if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
        const hHigh = ((octets[0] << 8) | octets[1]).toString(16);
        const hLow = ((octets[2] << 8) | octets[3]).toString(16);
        s = s.slice(0, lastColon + 1) + hHigh + ":" + hLow;
    }
    const doubleColonParts = s.split("::");
    if (doubleColonParts.length > 2) return null;
    let groups;
    if (doubleColonParts.length === 2) {
        const left = doubleColonParts[0] ? doubleColonParts[0].split(":") : [];
        const right = doubleColonParts[1] ? doubleColonParts[1].split(":") : [];
        const fillCount = 8 - (left.length + right.length);
        if (fillCount < 1) return null;
        groups = [...left, ...new Array(fillCount).fill("0"), ...right];
    } else {
        groups = s.split(":");
    }
    if (groups.length !== 8) return null;
    const nums = [];
    for (const g of groups) {
        if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
        nums.push(parseInt(g, 16));
    }
    return nums;
}

function hextetsToIpv4(hHi, hLo) {
    return `${(hHi >> 8) & 0xff}.${hHi & 0xff}.${(hLo >> 8) & 0xff}.${hLo & 0xff}`;
}

/**
 * SSRF IP guard rejecting loopback, RFC1918, CGNAT, link-local, metadata, IPv4-mapped/translated & NAT64 addresses.
 */
function isPrivateOrReservedIp(rawIp) {
    let ip = String(rawIp || "").trim().toLowerCase();
    if (!ip) return true;
    if (ip.startsWith("[") && ip.endsWith("]")) ip = ip.slice(1, -1);
    const zoneIdx = ip.indexOf("%");
    if (zoneIdx >= 0) ip = ip.slice(0, zoneIdx);

    if (ip.startsWith("::ffff:")) {
        const mapped = ip.slice(7);
        if (net.isIPv4(mapped)) return isPrivateOrReservedIp(mapped);
    }

    if (net.isIPv4(ip)) {
        const parts = ip.split(".").map((n) => parseInt(n, 10));
        if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
        const [a, b] = parts;
        if (a === 0 || a === 10 || a === 127) return true;
        if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
        if (a === 169 && b === 254) return true; // Link-local / cloud metadata
        if (a === 172 && b >= 16 && b <= 31) return true;
        if (a === 192 && b === 168) return true;
        if (a >= 224) return true; // Multicast & reserved
        return false;
    }

    if (net.isIPv6(ip)) {
        const hextets = expandIpv6Hextets(ip);
        if (!hextets) return true;
        const isAllZeroPrefix = hextets[0] === 0 && hextets[1] === 0 && hextets[2] === 0 && hextets[3] === 0;
        if (isAllZeroPrefix && hextets[4] === 0 && hextets[5] === 0xffff) {
            return isPrivateOrReservedIp(hextetsToIpv4(hextets[6], hextets[7]));
        }
        if (isAllZeroPrefix && hextets[4] === 0xffff && hextets[5] === 0) {
            return isPrivateOrReservedIp(hextetsToIpv4(hextets[6], hextets[7]));
        }
        if (isAllZeroPrefix && hextets[4] === 0 && hextets[5] === 0) {
            if (hextets[6] === 0 && hextets[7] <= 1) return true;
            return isPrivateOrReservedIp(hextetsToIpv4(hextets[6], hextets[7]));
        }
        if (hextets[0] === 0x0064 && hextets[1] === 0xff9b && (hextets[2] === 0 || hextets[2] === 1)) {
            return isPrivateOrReservedIp(hextetsToIpv4(hextets[6], hextets[7]));
        }
        const h0 = hextets[0];
        if ((h0 & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
        if ((h0 & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
        if ((h0 & 0xff00) === 0xff00) return true; // ff00::/8 multicast
        return false;
    }

    return true;
}

/**
 * Validate a public HTTP/HTTPS URL before DNS resolution (scheme, credentials, localhost/internal suffix, literal IPs).
 */
function isSafePublicHttpUrl(urlStr, { httpsOnly = false, disallowCredentials = false } = {}) {
    try {
        const parsed = new URL(String(urlStr || "").trim());
        if (httpsOnly) {
            if (parsed.protocol !== "https:") return false;
        } else if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
            return false;
        }
        if (disallowCredentials && (parsed.username || parsed.password)) return false;
        let host = parsed.hostname.toLowerCase();
        if (!host) return false;
        if (host.startsWith("[") && host.endsWith("]")) host = host.slice(1, -1);
        host = host.replace(/\.+$/, "");
        if (!host) return false;
        if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
            return false;
        }
        if (net.isIP(host)) {
            return !isPrivateOrReservedIp(host);
        }
        return true;
    } catch {
        return false;
    }
}

/**
 * Resolve hostname via DNS and verify every returned address is public/routable (DNS-rebinding protection).
 */
async function resolvePublicHost(hostname, lookupFn = null) {
    let host = String(hostname || "").trim().toLowerCase();
    if (host.startsWith("[") && host.endsWith("]")) host = host.slice(1, -1);
    host = host.replace(/\.+$/, "");
    if (!host) return null;
    if (net.isIP(host)) {
        if (isPrivateOrReservedIp(host)) return null;
        return { address: host, family: net.isIPv6(host) ? 6 : 4 };
    }
    try {
        const lookup = typeof lookupFn === "function"
            ? lookupFn
            : (h) => dns.promises.lookup(h, { all: true, verbatim: true });
        const addrs = await lookup(host);
        if (!Array.isArray(addrs) || addrs.length === 0) return null;
        for (const a of addrs) {
            if (!a || !a.address || isPrivateOrReservedIp(a.address)) return null;
        }
        return { address: addrs[0].address, family: addrs[0].family || (net.isIPv6(addrs[0].address) ? 6 : 4) };
    } catch {
        return null;
    }
}

async function hasPrivateDnsResolution(hostname, lookupFn = null) {
    let host = String(hostname || "").trim().toLowerCase();
    if (host.startsWith("[") && host.endsWith("]")) host = host.slice(1, -1);
    host = host.replace(/\.+$/, "");
    if (!host) return true;
    if (net.isIP(host)) return isPrivateOrReservedIp(host);
    try {
        const lookup = typeof lookupFn === "function"
            ? lookupFn
            : (h) => dns.promises.lookup(h, { all: true, verbatim: true });
        const addrs = await lookup(host);
        if (!Array.isArray(addrs) || addrs.length === 0) return false;
        return addrs.some((a) => !a || !a.address || isPrivateOrReservedIp(a.address));
    } catch {
        return false;
    }
}

/**
 * Send a JSON HTTP response safely when headers have not yet been sent.
 */
function sendJson(res, status, obj) {
    if (!res || res.headersSent || res.writableEnded || res.destroyed) return;
    try {
        const hdrs = {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store",
        };
        if (status === 413) hdrs["Connection"] = "close";
        res.writeHead(status, hdrs);
        res.end(JSON.stringify(obj));
    } catch {}
}

/**
 * Read a bounded JSON object body from an IncomingMessage, rejecting oversized payloads with 413.
 */
function readJsonBody(req, maxBytes = 200000) {
    return new Promise((resolve) => {
        const chunks = [];
        let totalBytes = 0;
        let done = false;
        const finish = (val) => {
            if (done) return;
            done = true;
            resolve(val);
        };
        req.on("data", (chunk) => {
            if (done) return;
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk || ""), "utf8");
            totalBytes += buf.length;
            if (totalBytes > maxBytes) {
                try { req.pause?.(); } catch {}
                finish({ ok: false, status: 413, error: "payload_too_large" });
                return;
            }
            chunks.push(buf);
        });
        req.on("end", () => {
            if (done) return;
            const raw = Buffer.concat(chunks).toString("utf8");
            if (!raw.trim()) {
                finish({ ok: true, data: {} });
                return;
            }
            try {
                const parsed = JSON.parse(raw);
                if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
                    finish({ ok: false, status: 400, error: "invalid_json_object" });
                    return;
                }
                finish({ ok: true, data: parsed });
            } catch {
                finish({ ok: false, status: 400, error: "bad_json" });
            }
        });
        req.on("error", () => finish({ ok: false, status: 400, error: "request_error" }));
    });
}

/**
 * Read a bounded JSON object body and either invoke `onJson(parsed)` or reply with 400/413 JSON errors.
 */
function readLimitedJsonBody(req, res, maxBytes, onJson) {
    void readJsonBody(req, maxBytes)
        .then((result) => {
            if (!result.ok) {
                if (!res.headersSent) {
                    sendJson(res, result.status || 400, { ok: false, error: result.error || "bad_json" });
                }
                return;
            }
            if (res.headersSent) return;
            try {
                onJson(result.data);
            } catch {
                if (!res.headersSent) {
                    sendJson(res, 500, { ok: false, error: "internal_error" });
                }
            }
        })
        .catch(() => {
            if (!res.headersSent) {
                sendJson(res, 500, { ok: false, error: "internal_error" });
            }
        });
}

/**
 * Parse single-range HTTP `Range: bytes=...` headers against a known file byte length.
 */
function parseByteRangeHeader(rangeHeader, fileSize) {
    const size = Number(fileSize);
    if (!Number.isFinite(size) || size <= 0) return { ok: false };
    const raw = String(rangeHeader || "").trim();
    const m = /^bytes=(\d*)-(\d*)$/i.exec(raw);
    if (!m || (!m[1] && !m[2])) return { ok: false };
    let start;
    let end;
    if (!m[1] && m[2]) {
        const suffixLen = Number(m[2]);
        if (!Number.isSafeInteger(suffixLen) || suffixLen <= 0) return { ok: false };
        start = Math.max(0, size - suffixLen);
        end = size - 1;
    } else {
        start = Number(m[1]);
        end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= size || start > end) {
            return { ok: false };
        }
    }
    return { ok: true, start, end };
}

const PROXY_NO_PROXY_LIST = "localhost,127.0.0.1,::1,[::1],*.local";
const PROXY_WININET_OVERRIDE = "localhost;127.0.0.1;::1;[::1];<local>";

/**
 * Merge local loopback exceptions into a comma/semicolon-separated NO_PROXY string without duplicates.
 */
function mergeNoProxyList(existing) {
    const parts = String(existing || "").split(/[,;]/).map((s) => s.trim()).filter(Boolean);
    for (const h of PROXY_NO_PROXY_LIST.split(",")) {
        if (!parts.some((p) => p.toLowerCase() === h.toLowerCase())) parts.push(h);
    }
    return parts.join(",");
}

/**
 * Build standard child-process proxy environment variables from a parsed proxy descriptor.
 */
function buildProxyEnv(proxy) {
    if (!proxy || !proxy.url) return {};
    return {
        HTTP_PROXY: proxy.url,
        http_proxy: proxy.url,
        HTTPS_PROXY: proxy.url,
        https_proxy: proxy.url,
        ALL_PROXY: proxy.url,
        all_proxy: proxy.url,
        AG_LS_PROXY: proxy.url,
        NO_PROXY: PROXY_NO_PROXY_LIST,
        no_proxy: PROXY_NO_PROXY_LIST,
    };
}

/**
 * Tunnel an HTTPS GET request through an HTTP CONNECT proxy (optionally Basic-authenticated).
 */
function requestHttpsBufferViaHttpProxy(urlObj, proxy, opts = {}) {
    const maxBytes = Number.isFinite(Number(opts.maxBytes)) ? Number(opts.maxBytes) : 2 * 1024 * 1024;
    const timeoutMs = Number.isFinite(Number(opts.timeoutMs)) ? Number(opts.timeoutMs) : 5000;
    const tooLargeError = opts.tooLargeError || "response_too_large";
    const targetPort = Number(urlObj.port || 443);
    const targetHost = urlObj.hostname;
    return new Promise((resolve) => {
        let settled = false;
        let tlsSocket = null;
        let rawSocket = null;
        const done = (val) => {
            if (settled) return;
            settled = true;
            try { tlsSocket?.destroy?.(); } catch {}
            try { rawSocket?.destroy?.(); } catch {}
            resolve(val);
        };
        const dialPromise = new Promise((resDial, rejDial) => {
            const headers = { Host: `${targetHost}:${targetPort}` };
            if (proxy.username || proxy.password) {
                const token = Buffer.from(`${proxy.username || ""}:${proxy.password || ""}`, "utf8").toString("base64");
                headers["Proxy-Authorization"] = `Basic ${token}`;
            }
            const dialMod = proxy.protocol === "https" ? https : http;
            const connectReq = dialMod.request({
                host: proxy.host,
                port: Number(proxy.port),
                method: "CONNECT",
                path: `${targetHost}:${targetPort}`,
                headers,
                timeout: timeoutMs,
            });
            connectReq.on("connect", (proxyRes, socket) => {
                if (!proxyRes || proxyRes.statusCode !== 200) {
                    try { socket?.destroy?.(); } catch {}
                    rejDial(new Error("proxy_connect_failed"));
                    return;
                }
                resDial(socket);
            });
            connectReq.on("timeout", () => { connectReq.destroy(); rejDial(new Error("timeout")); });
            connectReq.on("error", rejDial);
            connectReq.end();
        });
        dialPromise.then((socket) => {
            if (settled) { try { socket?.destroy?.(); } catch {} return; }
            rawSocket = socket;
            const cleanTargetHost = String(targetHost || "").replace(/^\[|\]$/g, "");
            tlsSocket = tls.connect({
                socket,
                servername: net.isIP(cleanTargetHost) ? undefined : cleanTargetHost,
                rejectUnauthorized: true,
            });
            const reqHeaders = {
                "Host": urlObj.host,
                "User-Agent": opts.userAgent || "Antigravity/1.0",
            };
            if (opts.accept) reqHeaders["Accept"] = opts.accept;
            const req = https.request({
                protocol: "https:",
                hostname: targetHost,
                port: targetPort,
                path: urlObj.pathname + urlObj.search,
                method: "GET",
                createConnection: () => tlsSocket,
                headers: reqHeaders,
                timeout: timeoutMs,
            }, (res) => {
                const status = res.statusCode || 0;
                if (status >= 300 && status < 400 && res.headers?.location) {
                    res.resume();
                    done({ ok: false, redirect: res.headers.location, status });
                    return;
                }
                if (status < 200 || status >= 300) {
                    res.resume();
                    done({ ok: false, error: `http_${status}`, status });
                    return;
                }
                const cl = Number(res.headers?.["content-length"] || 0);
                if (Number.isFinite(cl) && cl > maxBytes) {
                    res.destroy();
                    done({ ok: false, error: tooLargeError });
                    return;
                }
                const chunks = [];
                let total = 0;
                res.on("data", (chunk) => {
                    if (settled) return;
                    const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
                    total += b.length;
                    if (total > maxBytes) {
                        req.destroy();
                        res.destroy();
                        done({ ok: false, error: tooLargeError });
                        return;
                    }
                    chunks.push(b);
                });
                res.on("end", () => done({ ok: true, buf: Buffer.concat(chunks), status }));
                res.on("error", () => done({ ok: false, error: "response_error" }));
            });
            req.on("timeout", () => { req.destroy(); done({ ok: false, error: "timeout" }); });
            req.on("error", () => done({ ok: false, error: "network_error" }));
            req.end();
        }).catch((err) => done({ ok: false, error: err?.message === "timeout" ? "timeout" : "proxy_error" }));
    });
}

/**
 * Fetch and parse a JSON payload from a validated public HTTPS URL (with optional HTTP CONNECT proxy and DNS-rebinding pin).
 */
async function fetchSafePublicHttpsJson(rawUrl, opts = {}) {
    if (typeof opts.fetchImpl === "function") {
        return opts.fetchImpl(rawUrl, opts);
    }
    const maxBytes = Number.isFinite(Number(opts.maxBytes)) ? Number(opts.maxBytes) : 512 * 1024;
    const timeoutMs = Number.isFinite(Number(opts.timeoutMs)) ? Number(opts.timeoutMs) : 6000;
    const redirectsLeft = Number.isFinite(Number(opts.redirectsLeft)) ? Number(opts.redirectsLeft) : 2;
    const allowedHosts = Array.isArray(opts.allowedHosts) ? new Set(opts.allowedHosts.map((h) => String(h).toLowerCase())) : null;

    if (!isSafePublicHttpUrl(rawUrl, { httpsOnly: true, disallowCredentials: true })) {
        return { ok: false, error: "invalid_url" };
    }
    let parsed;
    try { parsed = new URL(String(rawUrl)); } catch { return { ok: false, error: "invalid_url" }; }
    const hostLower = parsed.hostname.toLowerCase();
    if (allowedHosts && !allowedHosts.has(hostLower)) {
        return { ok: false, error: "disallowed_host" };
    }

    const proxy = opts.proxy && opts.proxy.host && opts.proxy.port &&
        (opts.proxy.protocol === "http" || opts.proxy.protocol === "https")
        ? opts.proxy
        : null;
    if (proxy) {
        const res = await requestHttpsBufferViaHttpProxy(parsed, proxy, {
            maxBytes,
            timeoutMs,
            userAgent: opts.userAgent || "Antigravity/1.0",
            accept: "application/json",
        });
        if (res && res.redirect && redirectsLeft > 0) {
            try {
                const nextUrl = new URL(res.redirect, parsed).toString();
                return fetchSafePublicHttpsJson(nextUrl, { ...opts, redirectsLeft: redirectsLeft - 1 });
            } catch {
                return { ok: false, error: "invalid_redirect" };
            }
        }
        if (!res || !res.ok) return { ok: false, error: res?.error || "proxy_fetch_failed", status: res?.status || 0 };
        try {
            return { ok: true, data: JSON.parse(res.buf.toString("utf8")) };
        } catch {
            return { ok: false, error: "invalid_json" };
        }
    }

    const resolved = await resolvePublicHost(hostLower, opts.lookupFn);
    if (!resolved) return { ok: false, error: "dns_or_ssrf_blocked" };
    const pinnedLookup = (_hostname, options, cb) => {
        if (typeof options === "function") {
            options(null, resolved.address, resolved.family);
            return;
        }
        if (options && options.all) {
            cb(null, [{ address: resolved.address, family: resolved.family }]);
            return;
        }
        cb(null, resolved.address, resolved.family);
    };

    return new Promise((resolve) => {
        let done = false;
        const finish = (val) => { if (done) return; done = true; resolve(val); };
        let req;
        try {
            req = https.get(
                parsed,
                {
                    timeout: timeoutMs,
                    lookup: pinnedLookup,
                    headers: {
                        "User-Agent": opts.userAgent || "Antigravity/1.0",
                        Accept: "application/json",
                    },
                },
                (res) => {
                    const status = res.statusCode || 0;
                    if (status >= 300 && status < 400 && res.headers?.location) {
                        res.resume();
                        if (redirectsLeft <= 0) { finish({ ok: false, error: "too_many_redirects" }); return; }
                        try {
                            const nextUrl = new URL(res.headers.location, parsed).toString();
                            fetchSafePublicHttpsJson(nextUrl, { ...opts, redirectsLeft: redirectsLeft - 1 }).then(finish);
                        } catch {
                            finish({ ok: false, error: "invalid_redirect" });
                        }
                        return;
                    }
                    if (status < 200 || status >= 300) {
                        res.resume();
                        finish({ ok: false, error: `http_${status}`, status });
                        return;
                    }
                    const cl = Number(res.headers?.["content-length"] || 0);
                    if (Number.isFinite(cl) && cl > maxBytes) {
                        res.destroy();
                        finish({ ok: false, error: "response_too_large" });
                        return;
                    }
                    const chunks = [];
                    let total = 0;
                    res.on("data", (chunk) => {
                        const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
                        total += b.length;
                        if (total > maxBytes) {
                            req.destroy();
                            res.destroy();
                            finish({ ok: false, error: "response_too_large" });
                            return;
                        }
                        chunks.push(b);
                    });
                    res.on("error", () => finish({ ok: false, error: "network_error" }));
                    res.on("end", () => {
                        try {
                            finish({ ok: true, data: JSON.parse(Buffer.concat(chunks).toString("utf8")) });
                        } catch {
                            finish({ ok: false, error: "invalid_json" });
                        }
                    });
                }
            );
        } catch {
            finish({ ok: false, error: "request_failed" });
            return;
        }
        req.on("timeout", () => { req.destroy(); finish({ ok: false, error: "timeout" }); });
        req.on("error", () => finish({ ok: false, error: "network_error" }));
    });
}

module.exports = {
    PROXY_NO_PROXY_LIST,
    PROXY_WININET_OVERRIDE,
    mergeNoProxyList,
    buildProxyEnv,
    strictDetectImageMime,
    expandIpv6Hextets,
    hextetsToIpv4,
    isPrivateOrReservedIp,
    isSafePublicHttpUrl,
    resolvePublicHost,
    hasPrivateDnsResolution,
    requestHttpsBufferViaHttpProxy,
    fetchSafePublicHttpsJson,
    sendJson,
    readJsonBody,
    readLimitedJsonBody,
    parseByteRangeHeader,
};
