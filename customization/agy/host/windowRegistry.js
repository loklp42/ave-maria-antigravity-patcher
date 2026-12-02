"use strict";

const bootstrap = require("../core/bootstrap");

const tabHostWindows = new WeakSet();
const tabBarHeightByWindow = new WeakMap();
const accountTabWebContentsByWindow = new WeakMap();
const accountTabWebContentsSet = new WeakSet();
const hubSurfaceTransparentByView = new WeakMap();
const singleWindowHubContentsSet = new Set();
const singleWindowUserZoomFactorMap = new WeakMap();
const singleWindowRestoringZoom = new WeakSet();
const singleDisplayMediaSessions = new WeakSet();
let _singleWindowUiScale = 1;

function attachSingleWindowLoopbackHandler(ses) {
    if (!ses || typeof ses.setDisplayMediaRequestHandler !== "function" || singleDisplayMediaSessions.has(ses)) {
        return false;
    }
    singleDisplayMediaSessions.add(ses);
    try {
        const electronMod = require("electron");
        const dc = electronMod?.desktopCapturer;
        const wcMod = electronMod?.webContents;
        ses.setDisplayMediaRequestHandler((request, callback) => {
            if (typeof callback !== "function") return;
            const frameWc = (request?.frame && wcMod && typeof wcMod.fromFrame === "function")
                ? wcMod.fromFrame(request.frame)
                : null;
            const reqWc = request?.webContents || request?.frame?.webContents || frameWc || null;
            if (!reqWc || reqWc.isDestroyed?.() || (reqWc.hostWebContents && reqWc.hostWebContents !== reqWc) || !singleWindowHubContentsSet.has(reqWc)) {
                try { callback({}); } catch {}
                return;
            }
            let urlStr = "";
            try { urlStr = String(reqWc.getURL?.() || ""); } catch {}
            if (urlStr && !/^(?:https?:\/\/127\.0\.0\.1(?::\d+)?(?:\/|$)|vscode-file:\/\/|file:\/\/|about:blank)/i.test(urlStr)) {
                try { callback({}); } catch {}
                return;
            }
            if (dc && typeof dc.getSources === "function") {
                dc.getSources({ types: ["screen"], thumbnailSize: { width: 0, height: 0 } })
                    .then((sources) => {
                        const src = Array.isArray(sources) && sources[0] ? sources[0] : null;
                        if (src) callback({ video: src, audio: "loopback" });
                        else if (request && request.videoRequested === false) callback({ audio: "loopback" });
                        else callback({});
                    })
                    .catch(() => { try { callback({}); } catch {} });
            } else if (request && request.videoRequested === false) {
                callback({ audio: "loopback" });
            } else {
                callback({});
            }
        });
        return true;
    } catch {
        return false;
    }
}

function resolveSingleWindowUiScale(cfg = null) {
    let src = cfg;
    if (!src || typeof src !== "object") {
        try { src = require("../services/mediaScanner").readAppearanceConfig(); } catch { src = {}; }
    }
    const raw = Number(src?.fontSizePx);
    const f = Number.isFinite(raw) ? Math.max(12, Math.min(18, Math.round(raw))) : 14;
    return Math.max(0.75, Math.min(1.5, Math.round((f / 14) * 10000) / 10000));
}

function applyZoomToSingleHubWebContents(wc, nextUiScale) {
    if (!wc || wc.isDestroyed?.()) return;
    const scale = Number.isFinite(nextUiScale) && nextUiScale > 0 ? nextUiScale : 1;
    const userFactor = singleWindowUserZoomFactorMap.get(wc) || 1;
    const target = Math.max(0.5, Math.min(3.0, userFactor * scale));
    if (target === 1 && typeof wc.getZoomFactor === "function" && Math.abs(wc.getZoomFactor() - 1) < 0.001) return;
    singleWindowRestoringZoom.add(wc);
    try {
        wc.setZoomFactor?.(target);
    } catch {} finally {
        singleWindowRestoringZoom.delete(wc);
    }
}

function applyUiScaleToSingleWindows(cfg = null) {
    const nextScale = resolveSingleWindowUiScale(cfg);
    _singleWindowUiScale = nextScale;
    for (const wc of singleWindowHubContentsSet) {
        if (!wc || wc.isDestroyed?.()) {
            singleWindowHubContentsSet.delete(wc);
            continue;
        }
        applyZoomToSingleHubWebContents(wc, nextScale);
    }
    return nextScale;
}

let _utilsState = null;

function bindUtilsState(state) {
    _utilsState = state || null;
}

function isTabHostWindow(win) {
    return Boolean(win && typeof win === "object" && tabHostWindows.has(win));
}

function getTabBarHeightForWindow(win) {
    return (win && typeof win === "object" ? tabBarHeightByWindow.get(win) : 0) || 0;
}

function setTabBarHeightForWindow(win, height) {
    if (win && typeof win === "object" && Number.isFinite(height) && height >= 0) {
        tabBarHeightByWindow.set(win, Math.round(height));
    }
}

const hostWindowFocusMap = new WeakMap();

function broadcastHostFocusToWebContents(targets, focused) {
    const active = Boolean(focused);
    const js = `try{window.__agyHostFocusSync=true;window.__agyHostWindowFocused=${active};window.dispatchEvent(new CustomEvent("agy-host-focus",{detail:{focused:${active},source:"host"}}));}catch{}`;
    for (const wc of targets) {
        if (!wc || wc.isDestroyed?.()) continue;
        try {
            const res = wc.executeJavaScript?.(js, true);
            if (res && typeof res.catch === "function") res.catch(() => {});
        } catch {}
    }
}

function registerTabHostWindow(win, opts = {}) {
    if (!win || typeof win !== "object") return;
    const st = _utilsState;
    st?.hubWindows?.add(win);
    tabHostWindows.add(win);
    accountTabWebContentsByWindow.set(win, new Set());
    hostWindowFocusMap.set(win, typeof win.isFocused === "function" ? Boolean(win.isFocused()) : true);
    if (opts.initialView) st?.hubViewByWindow?.set(win, opts.initialView);
    if (opts.curtainView) st?.hubCurtainViewByWindow?.set(win, opts.curtainView);
    if (opts.curtainColor) st?.hubCurtainColorByWindow?.set(win, opts.curtainColor);
    if (typeof opts.tabBarHeight === "number") {
        tabBarHeightByWindow.set(win, Math.round(opts.tabBarHeight));
    }
    if (st && typeof st.onFocus === "function") {
        win.on?.("focus", () => st.onFocus(win));
    }
    if (st && typeof st.notifyHubFocusChange === "function") {
        win.on?.("focus", st.notifyHubFocusChange);
        win.on?.("blur", st.notifyHubFocusChange);
    }
    win.on?.("focus", () => {
        hostWindowFocusMap.set(win, true);
        broadcastHostFocusToWebContents(getAllHubWebContents(win), true);
    });
    win.on?.("blur", () => {
        hostWindowFocusMap.set(win, false);
        broadcastHostFocusToWebContents(getAllHubWebContents(win), false);
    });
    win.once?.("closed", () => {
        try { st?.notifyHubFocusChange?.(); } catch {}
        st?.hubViewByWindow?.delete(win);
        st?.hubCurtainViewByWindow?.delete(win);
        st?.hubCurtainColorByWindow?.delete(win);
        tabBarHeightByWindow.delete(win);
        accountTabWebContentsByWindow.delete(win);
        if (st?.windowByWebContentsId) {
            for (const [id, mappedWin] of st.windowByWebContentsId.entries()) {
                if (mappedWin === win) st.windowByWebContentsId.delete(id);
            }
        }
    });
}

function setActiveHubViewForWindow(win, view, tabBarHeight) {
    if (!win || typeof win !== "object" || !view) return;
    const st = _utilsState;
    st?.hubViewByWindow?.set(win, view);
    if (typeof tabBarHeight === "number") {
        tabBarHeightByWindow.set(win, Math.round(tabBarHeight));
    }
    if (view.webContents && st?.registerWindowWebContents) {
        st.registerWindowWebContents(win, view.webContents);
    }
    const isTransparent = Boolean(hubSurfaceTransparentByView.get(view));
    st?.hubSurfaceTransparentByWindow?.set(win, isTransparent);
    if (!view.webContents?.isDestroyed?.() && st?.getHubCurtainColor) {
        view.setBackgroundColor?.(isTransparent ? "#00000000" : st.getHubCurtainColor(win));
    }
}

function registerAccountTabWebContents(win, contents) {
    if (!win || !contents || typeof contents !== "object") return;
    const st = _utilsState;
    st?.registerWindowWebContents?.(win, contents);
    accountTabWebContentsSet.add(contents);
    let set = accountTabWebContentsByWindow.get(win);
    if (!set) {
        set = new Set();
        accountTabWebContentsByWindow.set(win, set);
    }
    set.add(contents);
    contents.once?.("destroyed", () => {
        set.delete(contents);
    });
}

function unregisterWindowWebContents(win, contents) {
    if (!contents || typeof contents !== "object") return;
    const st = _utilsState;
    st?.windowByWebContents?.delete(contents);
    if (typeof contents.id === "number") {
        st?.windowByWebContentsId?.delete(contents.id);
    }
    accountTabWebContentsSet.delete(contents);
    if (win && typeof win === "object") {
        accountTabWebContentsByWindow.get(win)?.delete(contents);
    }
}

function isRegisteredAccountTabWebContents(contents) {
    return Boolean(contents && typeof contents === "object" && accountTabWebContentsSet.has(contents));
}

function getAllHubWebContents(win) {
    const out = [];
    const seen = new Set();
    const active = _utilsState?.getHubWebContents?.(win);
    if (active && !active.isDestroyed?.()) {
        seen.add(active);
        out.push(active);
    }
    const tabSet = win && typeof win === "object" ? accountTabWebContentsByWindow.get(win) : undefined;
    if (tabSet) {
        for (const wc of tabSet) {
            if (wc && !wc.isDestroyed?.() && !seen.has(wc)) {
                seen.add(wc);
                out.push(wc);
            }
        }
    }
    return out;
}

function registerWindowWebContentsWithStableId(contents, hubWin, windowByWebContentsId) {
    if (typeof contents?.id !== "number" || !windowByWebContentsId) return;
    const contentsId = contents.id;
    windowByWebContentsId.set(contentsId, hubWin);
    contents.once?.("destroyed", () => {
        if (windowByWebContentsId.get(contentsId) === hubWin) {
            windowByWebContentsId.delete(contentsId);
        }
    });
}

function isHubSurfaceTransparentForWindow(win, hubViewByWindow, hubSurfaceTransparentByWindow) {
    if (!win || typeof win !== "object") return false;
    const hubView = hubViewByWindow?.get(win);
    if (hubView) {
        return Boolean(hubSurfaceTransparentByView.get(hubView));
    }
    return Boolean(hubSurfaceTransparentByWindow?.get(win));
}

function setHubSurfaceTransparentForWindow(win, transparent, { hubViewByWindow, hubSurfaceTransparentByWindow, getHubCurtainColor }) {
    if (!win || typeof win !== "object" || win.isDestroyed?.()) return;
    const hubView = hubViewByWindow?.get(win);
    const next = Boolean(transparent);
    if (
        !hubView ||
        hubView.webContents?.isDestroyed?.() ||
        (Boolean(hubSurfaceTransparentByView.get(hubView)) === next && hubSurfaceTransparentByWindow?.get(win) === next)
    ) {
        return;
    }
    hubSurfaceTransparentByView.set(hubView, next);
    hubSurfaceTransparentByWindow?.set(win, next);
    hubView.setBackgroundColor?.(next ? "#00000000" : getHubCurtainColor(win));
}

function windowHasHubOrAccountTabWebContents(win, contents, getHubWebContentsFn) {
    return getHubWebContentsFn(win) === contents || Boolean(accountTabWebContentsByWindow.get(win)?.has(contents));
}

function attachSingleWindowInjector(win, hubContents) {
    if (!win || !hubContents) return;
    let lastInjectedUrl = "";
    hostWindowFocusMap.set(win, typeof win.isFocused === "function" ? Boolean(win.isFocused()) : true);
    singleWindowHubContentsSet.add(hubContents);
    attachSingleWindowLoopbackHandler(hubContents.session);
    _singleWindowUiScale = resolveSingleWindowUiScale();
    const onHubZoomChanged = () => {
        if (singleWindowRestoringZoom.has(hubContents) || hubContents.isDestroyed?.()) return;
        const cur = typeof hubContents.getZoomFactor === "function" ? Number(hubContents.getZoomFactor()) : 1;
        const rel = _singleWindowUiScale > 0 ? (cur / _singleWindowUiScale) : cur;
        if (Number.isFinite(rel) && rel > 0) {
            singleWindowUserZoomFactorMap.set(hubContents, Math.abs(rel - 1) < 0.01 ? 1 : rel);
        }
    };
    hubContents.on?.("zoom-changed", onHubZoomChanged);
    const onWinFocus = () => {
        hostWindowFocusMap.set(win, true);
        broadcastHostFocusToWebContents([hubContents], true);
    };
    const onWinBlur = () => {
        hostWindowFocusMap.set(win, false);
        broadcastHostFocusToWebContents([hubContents], false);
    };
    win.on?.("focus", onWinFocus);
    win.on?.("blur", onWinBlur);
    const handleDidStartNav = (e) => {
        if (e && e.isMainFrame && !e.isSameDocument) {
            lastInjectedUrl = "";
            bootstrap.invalidateInjectedCssForWebContents?.(hubContents);
        }
    };
    const handleInject = () => {
        if (win.isDestroyed?.() || hubContents.isDestroyed?.()) return;
        applyZoomToSingleHubWebContents(hubContents, resolveSingleWindowUiScale());
        const focusedNow = hostWindowFocusMap.has(win) ? hostWindowFocusMap.get(win) : true;
        broadcastHostFocusToWebContents([hubContents], focusedNow);
        const curUrl = String(hubContents.getURL?.() || "").split("#")[0];
        if (curUrl && curUrl === lastInjectedUrl) return;
        lastInjectedUrl = curUrl;
        void Promise.resolve(bootstrap.injectRendererIntoHub(hubContents))
            .then(() => {
                const f = hostWindowFocusMap.has(win) ? hostWindowFocusMap.get(win) : true;
                broadcastHostFocusToWebContents([hubContents], f);
            })
            .catch(() => {});
    };
    hubContents.on?.("did-start-navigation", handleDidStartNav);
    hubContents.on?.("dom-ready", handleInject);
    hubContents.on?.("did-finish-load", handleInject);
    win.on?.("closed", () => {
        singleWindowHubContentsSet.delete(hubContents);
        win.off?.("focus", onWinFocus);
        win.off?.("blur", onWinBlur);
        hubContents.off?.("zoom-changed", onHubZoomChanged);
        hubContents.off?.("did-start-navigation", handleDidStartNav);
        hubContents.off?.("dom-ready", handleInject);
        hubContents.off?.("did-finish-load", handleInject);
    });
}

function safeDetachKeybindings(hubContents, handleBeforeInput) {
    try {
        if (hubContents && !hubContents.isDestroyed?.()) {
            hubContents.off?.("before-input-event", handleBeforeInput);
        }
    } catch {}
}

function safeDisposeWindowState(win, handlers) {
    try {
        if (win && !win.isDestroyed?.()) {
            win.off?.("resize", handlers.scheduleSave);
            win.off?.("move", handlers.scheduleSave);
            win.off?.("maximize", handlers.scheduleSave);
            win.off?.("unmaximize", handlers.scheduleSave);
            win.off?.("enter-full-screen", handlers.scheduleSave);
            win.off?.("leave-full-screen", handlers.scheduleSave);
            win.off?.("close", handlers.handleClose);
            win.off?.("closed", handlers.dispose);
        }
    } catch {}
}

function broadcastStorageChangesToHubWindows(windows, changes, scopeFn, getHubWebContentsFn) {
    for (const win of windows || []) {
        const targets = _utilsState ? getAllHubWebContents(win) : [getHubWebContentsFn(win)];
        for (const hubContents of targets) {
            if (hubContents && !hubContents.isDestroyed?.()) {
                try {
                    const scoped = scopeFn(win, changes);
                    if (scoped && Object.keys(scoped).length > 0) {
                        hubContents.send("storage:changed", scoped);
                    }
                } catch (e) {
                    console.error("Error sending storage changes to a window:", e);
                }
            }
        }
    }
}

function adjustWcvBoundsForTabBar(entry, bounds) {
    const round = (value) => (typeof value === "number" && Number.isFinite(value) ? Math.round(value) : 0);
    const tabBarOffsetY = getTabBarHeightForWindow(entry?.parentWindow);
    return {
        x: round(bounds.x),
        y: round(bounds.y) + tabBarOffsetY,
        width: Math.max(0, round(bounds.width)),
        height: Math.max(0, round(bounds.height)),
    };
}

function isAuthorizedWcvSender(sender, resolveHubWindowFromWebContentsFn, getHubWebContentsFn) {
    if (!sender) return false;
    if (isRegisteredAccountTabWebContents(sender)) return true;
    const win = resolveHubWindowFromWebContentsFn?.(sender);
    const hub = win ? getHubWebContentsFn?.(win) : undefined;
    return Boolean(hub === sender || (typeof sender.id === "number" && hub?.id === sender.id));
}

function assertAuthorizedWcvSenderWindow(sender, resolveHubWindowFromWebContentsFn, getHubWebContentsFn) {
    const win = resolveHubWindowFromWebContentsFn?.(sender);
    const isTab = isRegisteredAccountTabWebContents(sender);
    if (!win || (!isTab && getHubWebContentsFn?.(win) !== sender)) {
        throw new Error("Unauthorized WCV IPC window sender");
    }
    return win;
}

const windowRegistryApi = {
    bindUtilsState,
    isTabHostWindow,
    getTabBarHeightForWindow,
    setTabBarHeightForWindow,
    registerTabHostWindow,
    setActiveHubViewForWindow,
    registerAccountTabWebContents,
    unregisterWindowWebContents,
    isRegisteredAccountTabWebContents,
    getAllHubWebContents,
    registerWindowWebContentsWithStableId,
    isHubSurfaceTransparentForWindow,
    setHubSurfaceTransparentForWindow,
    windowHasHubOrAccountTabWebContents,
    attachSingleWindowInjector,
    applyUiScaleToSingleWindows,
    safeDetachKeybindings,
    safeDisposeWindowState,
    broadcastStorageChangesToHubWindows,
    adjustWcvBoundsForTabBar,
    isAuthorizedWcvSender,
    assertAuthorizedWcvSenderWindow,
    isSingleHubWebContents: (wc) => singleWindowHubContentsSet.has(wc),
};

bootstrap.registerService("windowRegistry", windowRegistryApi);

module.exports = windowRegistryApi;
