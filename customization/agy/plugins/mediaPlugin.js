"use strict";

const { readJsonBody, sendJson } = require("../core/netSecurity");
const bootstrap = require("../core/bootstrap");
const { mediaDaemon, bindMediaLifecycle, fetchLyrics, getCoverByHash, _test: mediaDaemonTest } = require("../services/mediaDaemon");
const { registerSharedExtrasSurface, readExtrasConfigSync } = require("./extrasPlugin");

let electronApp = null;
try { electronApp = require("electron").app; } catch {}

const VALID_MEDIA_UI_ACTIONS = new Set([
    "toggle-card",
    "open-card",
    "close-card",
    "open-fullscreen",
    "hover-enter",
    "hover-leave",
    "card-state",
    "vol-hover-enter",
    "vol-hover-leave",
    "vol-pop-state",
]);
const VALID_MEDIA_UI_SOURCES = new Set(["tabbar", "sidebar", "widget"]);
const POLL_INTERVAL_PLAYING_MS = 1300;
const POLL_INTERVAL_PAUSED_MS = 3500;
const POLL_INTERVAL_IDLE_MS = 4500;

let _pollTimer = null;
let _pollRunning = false;
let _pollPendingFast = null;
let _lastBroadcastSig = "";
let _lastBroadcastPos = 0;
let _lastBroadcastTs = 0;
let _lastStatusData = null;
let _unsubSse = null;
let _unsubExtras = null;
let _unsubCover = null;
let _pluginActive = false;

function runAsyncRoute(res, fn) {
    try {
        Promise.resolve(fn()).catch((err) => {
            console.error("[MediaPlugin] Async route error:", err?.message || err);
            sendJson(res, 500, { ok: false, error: "internal_error", message: String(err?.message || err) });
        });
    } catch (err) {
        console.error("[MediaPlugin] Route error:", err?.message || err);
        sendJson(res, 500, { ok: false, error: "internal_error", message: String(err?.message || err) });
    }
}

async function readJsonBodyStrict(req, res, maxBytes = 200000) {
    const parsed = await readJsonBody(req, maxBytes);
    if (!parsed || !parsed.ok) {
        const errCode = parsed?.error === "bad_json" ? "invalid_json" : (parsed?.error || "invalid_json");
        sendJson(res, parsed?.status || 400, { ok: false, error: errCode });
        return null;
    }
    return parsed.data;
}

function isPlayerSettingEnabled() {
    try {
        const readExtras = bootstrap.getService("readExtrasConfigSync");
        if (typeof readExtras === "function") {
            const cfg = readExtras();
            if (cfg && typeof cfg.showPlayer === "boolean") return cfg.showPlayer;
        }
    } catch {}
    return true;
}

function shouldRunMediaPoller() {
    if (!_pluginActive) return false;
    if (!isPlayerSettingEnabled()) return false;
    const count = typeof bootstrap.getSseClientCount === "function" ? bootstrap.getSseClientCount() : 0;
    return count > 0;
}

function computeMediaBroadcastSig(d) {
    if (!d || typeof d !== "object" || !d.title) {
        const sess = Array.isArray(d?.sessions) ? d.sessions.map((s) => `${s.app}:${s.status}`).join(",") : "";
        return `idle|${sess}`;
    }
    const sess = Array.isArray(d.sessions)
        ? d.sessions.map((s) => `${s.app}:${s.status}:${s.title || ""}`).join(",")
        : "";
    return [
        d.title || "",
        d.artist || "",
        d.app || "",
        d.status || "",
        Math.round((Number(d.dur) || 0) * 10),
        d.canSeek ? 1 : 0,
        d.canNext ? 1 : 0,
        d.canPrev ? 1 : 0,
        Number.isFinite(Number(d.volume)) ? Math.round(Number(d.volume)) : -1,
        d.muted ? 1 : 0,
        d.coverKey || "",
        d.coverRev || "",
        sess,
    ].join("|");
}

function getNextPollDelayMs(d) {
    if (d && d.title && d.status === "Playing") return POLL_INTERVAL_PLAYING_MS;
    if (d && d.title) return POLL_INTERVAL_PAUSED_MS;
    return POLL_INTERVAL_IDLE_MS;
}

function maybeBroadcastMedia(data, force = false) {
    if (!data || typeof data !== "object") return false;
    _lastStatusData = data;
    const now = Date.now();
    const sig = computeMediaBroadcastSig(data);
    let posDrift = 0;
    if (data.title && data.status === "Playing" && _lastBroadcastTs > 0) {
        const expected = _lastBroadcastPos + (now - _lastBroadcastTs) / 1000;
        posDrift = Math.abs((Number(data.pos) || 0) - expected);
    } else if (data.title) {
        posDrift = Math.abs((Number(data.pos) || 0) - _lastBroadcastPos);
    }
    if (!force && sig === _lastBroadcastSig && posDrift < 1.5) {
        return false;
    }
    _lastBroadcastSig = sig;
    _lastBroadcastPos = Number(data.pos) || 0;
    _lastBroadcastTs = now;
    bootstrap.broadcastSseEvent("media", data);
    return true;
}

function syncLinuxSpectrumState(mediaData) {
    if (process.platform !== "linux" || typeof mediaDaemon.startSpectrumMonitor !== "function") return;
    const exCfg = typeof readExtrasConfigSync === "function" ? readExtrasConfigSync() : {};
    const wantAudio = Boolean(exCfg.showPlayer !== false && (exCfg.audioSpectrumEnabled !== false || exCfg.audioBorderPulseEnabled !== false));
    const playing = Boolean(mediaData && mediaData.status === "Playing");
    if (_pluginActive && wantAudio && playing && bootstrap.getSseClientCount() > 0) {
        void mediaDaemon.startSpectrumMonitor((snap) => {
            if (_pluginActive && bootstrap.getSseClientCount() > 0) {
                bootstrap.broadcastSseEvent("media-spectrum", snap);
            }
        });
    } else if (typeof mediaDaemon.stopSpectrumMonitor === "function") {
        mediaDaemon.stopSpectrumMonitor();
    }
}

function stopMediaPoller() {
    if (typeof mediaDaemon.stopSpectrumMonitor === "function") {
        mediaDaemon.stopSpectrumMonitor();
    }
    if (_pollTimer) {
        clearTimeout(_pollTimer);
        _pollTimer = null;
    }
    if (_pollPendingFast) {
        clearTimeout(_pollPendingFast);
        _pollPendingFast = null;
    }
}

function scheduleNextPoll(delayMs) {
    if (!shouldRunMediaPoller()) {
        stopMediaPoller();
        return;
    }
    if (_pollTimer) {
        clearTimeout(_pollTimer);
        _pollTimer = null;
    }
    _pollTimer = setTimeout(() => {
        _pollTimer = null;
        void runMediaPollTick(false);
    }, Math.max(250, Number(delayMs) || POLL_INTERVAL_IDLE_MS));
    if (typeof _pollTimer.unref === "function") _pollTimer.unref();
}

async function runMediaPollTick(forceDaemon = false, forceBroadcast = false) {
    if (!shouldRunMediaPoller()) {
        stopMediaPoller();
        return;
    }
    if (_pollRunning) return;
    _pollRunning = true;
    try {
        const data = await mediaDaemon.getStatus(forceDaemon);
        if (!_pluginActive || !shouldRunMediaPoller()) {
            stopMediaPoller();
            return;
        }
        maybeBroadcastMedia(data, forceBroadcast);
        syncLinuxSpectrumState(data);
        scheduleNextPoll(getNextPollDelayMs(data));
    } catch {
        if (_pluginActive && shouldRunMediaPoller()) {
            scheduleNextPoll(POLL_INTERVAL_IDLE_MS);
        }
    } finally {
        _pollRunning = false;
    }
}

function syncMediaPoller(immediate = false) {
    if (!shouldRunMediaPoller()) {
        stopMediaPoller();
        return;
    }
    if (immediate) {
        if (_pollTimer) {
            clearTimeout(_pollTimer);
            _pollTimer = null;
        }
        void runMediaPollTick(false, true);
        return;
    }
    if (!_pollTimer && !_pollRunning) {
        scheduleNextPoll(120);
    }
}

function scheduleFastControlRefresh(delayMs = 180) {
    if (!shouldRunMediaPoller()) return;
    if (_pollPendingFast) clearTimeout(_pollPendingFast);
    _pollPendingFast = setTimeout(() => {
        _pollPendingFast = null;
        void runMediaPollTick(true, true);
    }, Math.max(0, Number(delayMs) || 0));
    if (typeof _pollPendingFast.unref === "function") _pollPendingFast.unref();
}

function sanitizeMediaUiPayload(body) {
    if (!body || typeof body !== "object" || Array.isArray(body)) return null;
    const action = typeof body.action === "string" ? body.action.trim() : "";
    if (!VALID_MEDIA_UI_ACTIONS.has(action)) return null;
    const out = { action };
    if (typeof body.source === "string" && VALID_MEDIA_UI_SOURCES.has(body.source)) {
        out.source = body.source;
    }
    for (const numKey of ["anchorRightPx", "anchorLeftPx", "anchorTopPx", "anchorBottomPx", "anchorWidthPx", "anchorCenterX", "viewportWidth"]) {
        if (body[numKey] !== undefined && Number.isFinite(Number(body[numKey]))) {
            out[numKey] = Math.max(0, Math.min(8192, Math.round(Number(body[numKey]))));
        }
    }
    if (typeof body.open === "boolean") {
        out.open = body.open;
    }
    return out;
}

function handleMediaRequest({ reqUrl, req, res, broadcastSseEvent }) {
    const p = reqUrl.pathname;

    if (p === "/media/rich") {
        const force = reqUrl.searchParams.get("force") === "1";
        runAsyncRoute(res, async () => {
            const data = await mediaDaemon.getStatus(force);
            _lastStatusData = data;
            sendJson(res, 200, data);
        });
        return true;
    }

    if (p === "/media/cover") {
        const key = reqUrl.searchParams.get("key") || "";
        const entry = getCoverByHash(key);
        if (!entry || !entry.buf) {
            if (!res.headersSent) { res.writeHead(404); res.end(); }
            return true;
        }
        if (!res.headersSent) {
            res.writeHead(200, {
                "Content-Type": entry.mime || "image/jpeg",
                "Content-Length": String(entry.buf.length),
                "Cache-Control": "private, max-age=3600",
            });
            res.end(entry.buf);
        }
        return true;
    }

    if (p === "/media/playpause" || p === "/media/next" || p === "/media/prev") {
        if (req.method !== "POST") {
            sendJson(res, 405, { ok: false, error: "method_not_allowed" });
            return true;
        }
        const cmd = p.slice("/media/".length);
        runAsyncRoute(res, async () => {
            const r = await mediaDaemon.control(cmd);
            scheduleFastControlRefresh(180);
            sendJson(res, 200, r || { ok: true });
        });
        return true;
    }

    if (p === "/media/seek" && req.method === "POST") {
        runAsyncRoute(res, async () => {
            const body = await readJsonBodyStrict(req, res);
            if (!body) return;
            const sec = Number(body.sec);
            if (!Number.isFinite(sec) || sec < 0) {
                sendJson(res, 400, { ok: false, error: "invalid_sec" });
                return;
            }
            const r = await mediaDaemon.control("seek", { sec });
            scheduleFastControlRefresh(200);
            sendJson(res, 200, r || { ok: true });
        });
        return true;
    }

    if (p === "/media/volume" && req.method === "POST") {
        runAsyncRoute(res, async () => {
            const body = await readJsonBodyStrict(req, res);
            if (!body) return;
            const r = await mediaDaemon.setVolume({
                volume: body.volume,
                muted: typeof body.muted === "boolean" ? body.muted : undefined,
            });
            if (r && r.ok && _lastStatusData && _lastStatusData.title) {
                const updated = {
                    ..._lastStatusData,
                    volume: r.volume,
                    muted: r.muted,
                    volumeScope: r.volumeScope || _lastStatusData.volumeScope,
                    serverTimeMs: Date.now(),
                };
                maybeBroadcastMedia(updated, true);
            }
            sendJson(res, 200, r || { ok: false });
        });
        return true;
    }

    if (p === "/media/select-session" && req.method === "POST") {
        runAsyncRoute(res, async () => {
            const body = await readJsonBodyStrict(req, res);
            if (!body) return;
            const resObj = mediaDaemon.selectSession(body.app || "");
            scheduleFastControlRefresh(60);
            sendJson(res, 200, resObj);
        });
        return true;
    }

    if (p === "/media/ui") {
        if (req.method !== "POST") {
            sendJson(res, 405, { ok: false, error: "method_not_allowed" });
            return true;
        }
        runAsyncRoute(res, async () => {
            const body = await readJsonBodyStrict(req, res);
            if (!body) return;
            const clean = sanitizeMediaUiPayload(body);
            if (!clean) {
                sendJson(res, 400, { ok: false, error: "invalid_action" });
                return;
            }
            const emitFn = typeof broadcastSseEvent === "function" ? broadcastSseEvent : bootstrap.broadcastSseEvent;
            emitFn("media-ui", clean);
            sendJson(res, 200, { ok: true, ...clean });
        });
        return true;
    }

    if (p === "/media/spectrum" && req.method === "GET") {
        const snap = typeof mediaDaemon.getSpectrumSnapshot === "function"
            ? mediaDaemon.getSpectrumSnapshot()
            : {
                ok: true,
                platform: process.platform,
                mode: process.platform === "win32" ? "loopback-renderer" : "idle",
                active: false,
                bass: 0,
                energy: 0,
                bands: [],
            };
        sendJson(res, 200, snap);
        return true;
    }

    if (p === "/media/lyrics") {
        const artist = reqUrl.searchParams.get("artist") || "";
        const title = reqUrl.searchParams.get("title") || "";
        const duration = Number(reqUrl.searchParams.get("duration") || 0);
        runAsyncRoute(res, async () => {
            const data = await fetchLyrics(artist, title, duration);
            sendJson(res, 200, data);
        });
        return true;
    }

    return false;
}

function handleCoverUpgraded(coverHash, opts = {}) {
    const daemon = opts.daemon || mediaDaemon;
    if (daemon && daemon.lastStatus) {
        daemon.lastStatus.ts = 0;
    }
    const cur = opts.statusData || _lastStatusData || daemon?.lastStatus?.data;
    if (cur && cur.title) {
        const makeHashFn = mediaDaemonTest?.makeCoverHash;
        const computedHash = typeof makeHashFn === "function" ? makeHashFn(cur.artist, cur.title) : "";
        const matchesTrack = !coverHash || cur.coverKey === coverHash || (computedHash && computedHash === coverHash);
        if (matchesTrack) {
            const nextKey = coverHash || cur.coverKey || computedHash || "";
            const updated = Object.assign({}, cur, {
                coverKey: nextKey,
                coverRev: "hr",
                serverTimeMs: Date.now(),
            });
            if (daemon && daemon.lastStatus) {
                daemon.lastStatus.data = updated;
            }
            maybeBroadcastMedia(updated, true);
        }
    }
    if (!opts.skipRefresh) {
        scheduleFastControlRefresh(120);
    }
}

const mediaPlugin = {
    name: "media",
    init(ctx) {
        _pluginActive = true;
        bindMediaLifecycle(electronApp);
        ctx.registerService("mediaPlugin", {
            mediaDaemon,
            fetchLyrics,
            getCoverByHash,
            handleMediaRequest,
            syncMediaPoller,
            getLastStatus: () => _lastStatusData || mediaDaemon?.lastStatus || null,
        });
        ctx.registerPrefixRoute("/media/", handleMediaRequest);
        registerSharedExtrasSurface(ctx, 25);
        if (_unsubSse) { try { _unsubSse(); } catch {} }
        if (_unsubExtras) { try { _unsubExtras(); } catch {} }
        if (_unsubCover) { try { _unsubCover(); } catch {} }
        _unsubSse = bootstrap.on("sse-clients-changed", ({ count } = {}) => {
            if (Number(count) > 0) syncMediaPoller(false);
            else stopMediaPoller();
        });
        _unsubExtras = bootstrap.on("extras-config-changed", () => {
            syncMediaPoller(false);
        });
        _unsubCover = bootstrap.on("media:cover-upgraded", (ev) => {
            handleCoverUpgraded(ev && ev.coverHash);
        });
        syncMediaPoller(false);
    },
    dispose() {
        _pluginActive = false;
        stopMediaPoller();
        if (_unsubSse) { try { _unsubSse(); } catch {} _unsubSse = null; }
        if (_unsubExtras) { try { _unsubExtras(); } catch {} _unsubExtras = null; }
        if (_unsubCover) { try { _unsubCover(); } catch {} _unsubCover = null; }
        try { mediaDaemon.dispose(); } catch {}
    },
};

module.exports = {
    ...mediaPlugin,
    mediaDaemon,
    fetchLyrics,
    getCoverByHash,
    handleMediaRequest,
    _test: {
        sanitizeMediaUiPayload,
        computeMediaBroadcastSig,
        maybeBroadcastMedia,
        syncLinuxSpectrumState,
        handleCoverUpgraded,
        setLastStatusDataForTest: (d) => { _lastStatusData = d || null; },
        getLastStatusDataForTest: () => _lastStatusData,
        getNextPollDelayMs,
        syncMediaPoller,
        stopMediaPoller,
        shouldRunMediaPoller,
        isPollerScheduled: () => Boolean(_pollTimer || _pollPendingFast),
        POLL_INTERVAL_PLAYING_MS,
        POLL_INTERVAL_PAUSED_MS,
        POLL_INTERVAL_IDLE_MS,
    },
};
