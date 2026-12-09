"use strict";
const fs = require("fs");
const path = require("path");
let electron = require("electron");
let { BaseWindow, WebContentsView, app, session, globalShortcut, desktopCapturer, webContents } = electron;

const bootstrap = require("../core/bootstrap");
const accountsStore = require("./accountsStore");
const winIsolation = require("./winIsolation");
const proxyForwarding = require("./proxyForwarding");
const mediaScanner = require("./mediaScanner");

const _hostDeps = {
    constants: null,
    windowState: null,
    utils: null,
    languageServer: null,
    authBootstrap: null,
    customScheme: null,
    externalUrl: null,
    debugConsole: null,
    keybindings: null,
    previewViewers: null,
    wsl: null,
    mainActuator: null,
    paths: null,
    wcvBrowserRegistry: null,
    wallpaperEngine: null,
    accounts: null,
    proxyForwarding: null,
    globalShortcut: null,
};

function setHostDeps(next = {}) {
    if (!next || typeof next !== "object") return;
    if (next.electron && typeof next.electron === "object") {
        electron = next.electron;
        if (electron.BaseWindow) BaseWindow = electron.BaseWindow;
        if (electron.WebContentsView) WebContentsView = electron.WebContentsView;
        if (electron.app) app = electron.app;
        if (electron.session) session = electron.session;
        if (electron.desktopCapturer) desktopCapturer = electron.desktopCapturer;
        if (electron.webContents) webContents = electron.webContents;
        if ("globalShortcut" in electron) globalShortcut = electron.globalShortcut;
    }
    if ("globalShortcut" in next) {
        globalShortcut = next.globalShortcut || null;
    }
    const descs = {};
    for (const k of Object.keys(_hostDeps)) {
        if (k in next) {
            descs[k] = Object.getOwnPropertyDescriptor(next, k);
        }
    }
    if (Object.keys(descs).length > 0) {
        Object.defineProperties(_hostDeps, descs);
    }
}

const getConstantsDep = () => _hostDeps.constants || bootstrap.getService("constants") || { WINDOW_ORIGIN: "https://127.0.0.1" };
const getWindowStateDep = () => _hostDeps.windowState || bootstrap.getService("windowState") || { MIN_WINDOW_WIDTH: 800, MIN_WINDOW_HEIGHT: 600, resolveInitialWindowState: () => ({ width: 1280, height: 800 }), trackWindowState: () => {} };
const getUtilsDep = () => _hostDeps.utils || bootstrap.getService("windowRegistry") || bootstrap.getService("utils") || {};
const getLsDep = () => _hostDeps.languageServer || bootstrap.getService("lsPool") || bootstrap.getService("languageServer") || {};
const getAuthBootstrapDep = () => _hostDeps.authBootstrap || bootstrap.getService("lsPool") || bootstrap.getService("authBootstrap") || {};
const getCustomSchemeDep = () => _hostDeps.customScheme || bootstrap.getService("schemeAndIpc") || bootstrap.getService("customScheme") || {};
const getExternalUrlDep = () => _hostDeps.externalUrl || bootstrap.getService("externalUrl") || { isSameOrigin: () => false, openExternalSafely: () => {} };
const getDebugConsoleDep = () => _hostDeps.debugConsole || bootstrap.getService("debugConsole") || { isDebugConsoleEnabled: () => false };
const getKeybindingsDep = () => _hostDeps.keybindings || bootstrap.getService("keybindings") || { registerKeybindings: () => {} };
const getPreviewViewersDep = () => _hostDeps.previewViewers || bootstrap.getService("previewViewers") || { registerPreviewViewer: () => {} };
const getWslDep = () => _hostDeps.wsl || bootstrap.getService("wsl") || {};
const getMainActuatorDep = () => _hostDeps.mainActuator || bootstrap.getService("mainActuator") || {};
const getPathsDep = () => _hostDeps.paths || bootstrap.getService("paths") || null;
const getWcvRegistryDep = () => {
    const m = _hostDeps.wcvBrowserRegistry || bootstrap.getService("wcvBrowserRegistry") || null;
    return m?.wcvBrowserRegistry || m;
};
const getAccountsDep = () => _hostDeps.accounts || accountsStore;
const getProxyForwardingDep = () => _hostDeps.proxyForwarding || bootstrap.getService("proxyForwarding") || proxyForwarding;
const getWallpaperDep = () => {
    const defaults = {
        readAppearanceConfig: mediaScanner.readAppearanceConfig,
        ensureLocalServer: bootstrap.ensureLocalServer,
        getLocalServerPort: bootstrap.getLocalServerPort,
        getLocalServerToken: bootstrap.getLocalServerToken,
        getShellServerToken: bootstrap.getShellServerToken,
        attachWallpaperCspToSession: bootstrap.attachWallpaperCspToSession,
        injectWallpaperUi: bootstrap.injectRendererIntoHub,
    };
    const wp = _hostDeps.wallpaperEngine || bootstrap.getService("wallpaperPlugin");
    return wp && typeof wp === "object" ? { ...defaults, ...wp } : defaults;
};

const DEFAULT_TAB_BAR_HEIGHT = 40;
const MIN_TAB_BAR_HEIGHT = 34;
const MAX_TAB_BAR_HEIGHT = 56;

function resolveUiScaleFactorFromConfig(cfg = null) {
    const raw = cfg && typeof cfg === "object" ? Number(cfg.fontSizePx) : NaN;
    const f = Number.isFinite(raw) ? Math.max(12, Math.min(18, Math.round(raw))) : 14;
    return Math.max(0.75, Math.min(1.5, Math.round((f / 14) * 10000) / 10000));
}

let _mainWin = null;
let _storageManager = null;
let _tabBarView = null;
let _pickerView = null;
let _curtainView = null;
let _uiScaleFactor = 1;
let _cachedTabUserZoomLevel = null;
let _tabBarVisible = true;
try {
    const _initCfg = mediaScanner.readAppearanceConfig();
    if (typeof _initCfg.showTopTabBar === "boolean") _tabBarVisible = _initCfg.showTopTabBar;
    _uiScaleFactor = resolveUiScaleFactorFromConfig(_initCfg);
} catch {}
let _tabBarHeight = Math.round(Math.max(MIN_TAB_BAR_HEIGHT, Math.min(MAX_TAB_BAR_HEIGHT, DEFAULT_TAB_BAR_HEIGHT * _uiScaleFactor)));
const _tabUserZoomLevelMap = new WeakMap();
const _lastViewBoundsMap = new WeakMap();
const _lastViewVisibleMap = new WeakMap();
const _lastVisibilityByWc = new WeakMap();
const _lastAudioAllowedByWc = new WeakMap();
const _lastAppliedProxySig = new WeakMap();
const _hiddenViewDetachTimers = new WeakMap();
const _detachedHiddenViews = new WeakSet();
const _lastBgThrottlingByWc = new WeakMap();
const HIDDEN_VIEW_DETACH_DELAY_MS = 15000;
const WINDOW_REVEAL_FALLBACK_MS = 1400;
const TAB_UI_READY_GRACE_MS = 450;
const TAB_SPLASH_MEDIA_GRACE_MS = 1000;
const BG_RESTORE_AFTER_PRIMARY_GRACE_MS = 2200;
const PICKER_IDLE_PREWARM_DELAY_MS = 450;
let _mainWinRevealed = false;
let _mainWinRevealTimer = null;
let _mainWinTabGraceTimer = null;
let _pickerIdlePrewarmTimer = null;
let _mainWinRevealFn = null;
let _mainWinMaybeRevealFn = null;
let _pickerEverRevealed = false;
let _pickerUrlLoaded = false;
let _pickerUrl = "";
let _curtainShowingSplash = false;
let _lastKnownCursorNorm = { nx: 0, ny: 0 };
let _lastCommittedParallaxNorm = null;
const _localFxEpochs = { videoEpochMs: Date.now(), weatherEpochMs: Date.now() };
let _mainWinReadyState = { tabbar: false, picker: false, initialAccountId: "", initialTabReady: false };
let _unsubUiReady = null;
let _lastMainWindowTitle = "";
let _viewMode = "picker"; // "picker" | "tab"
let _activeAccountId = "";
let _pendingActivationAccountId = "";
let _pendingActivationSeq = 0;
let _tabOrder = [];
let _onActiveLsChanged = null;
let _lastOverlaySymbolColor = "#f1f5f9";
let _lastCurtainColor = "";
let _isQuitting = false;
let _sessionPersistFrozen = false;
let _pendingRestoreIds = new Set();
let _restoringOrderRank = null;
const _restoreGraceFinishers = new Set();
let _lastSavedSessionSig = "";
let _detachResizeListeners = null;
let _proxyRefreshTimer = null;
let _focusDwellAccountId = "";
let _focusDwellStartTs = 0;

function flushActiveTabDwellTime(nextActiveAccountId = null) {
    const now = Date.now();
    if (_focusDwellAccountId && _focusDwellStartTs > 0) {
        const elapsed = now - _focusDwellStartTs;
        if (elapsed >= 1000) {
            try {
                getAccountsDep().recordUsageEvent?.({
                    accountId: _focusDwellAccountId,
                    activeMs: elapsed,
                });
            } catch {}
        }
    }
    if (nextActiveAccountId !== null) {
        _focusDwellAccountId = String(nextActiveAccountId || "").trim();
        _focusDwellStartTs = _focusDwellAccountId && _mainWindowFocused ? now : 0;
    } else if (_focusDwellAccountId && _mainWindowFocused) {
        _focusDwellStartTs = now;
    } else {
        _focusDwellStartTs = 0;
    }
}
let _oauthSeq = 0;
const _pendingOAuthQueue = []; // Array<{ tokenId: string, accountId: string, state: string, ts: number }>

function pruneExpiredOAuth(maxAgeMs, now) {
    for (let i = _pendingOAuthQueue.length - 1; i >= 0; i--) {
        if (now - _pendingOAuthQueue[i].ts > maxAgeMs) {
            _pendingOAuthQueue.splice(i, 1);
        }
    }
}

function extractOAuthStateParam(rawUrl) {
    try {
        return new URL(String(rawUrl || "")).searchParams.get("state") || "";
    } catch {
        return "";
    }
}

function recordOAuthInitiator(accountId, url, now = Date.now()) {
    try {
        const u = new URL(String(url || ""));
        if (u.protocol === "https:" && /(?:^|\.)accounts\.google\.com$/i.test(u.hostname)) {
            pruneExpiredOAuth(30 * 60 * 1000, now);
            const state = u.searchParams.get("state") || "";
            const entry = {
                tokenId: String(++_oauthSeq),
                accountId: String(accountId || "default"),
                state,
                ts: now,
            };
            _pendingOAuthQueue.push(entry);
            while (_pendingOAuthQueue.length > 32) {
                _pendingOAuthQueue.shift();
            }
            return true;
        }
    } catch {}
    return false;
}

function peekOAuthInitiator(maxAgeMs = 5 * 60 * 1000, now = Date.now(), callbackUrl = "") {
    pruneExpiredOAuth(maxAgeMs, now);
    if (_pendingOAuthQueue.length === 0) return null;
    const cbState = callbackUrl ? extractOAuthStateParam(callbackUrl) : "";
    if (cbState) {
        const matched = _pendingOAuthQueue.find((x) => x.state && x.state === cbState);
        if (matched) return { tokenId: matched.tokenId, accountId: matched.accountId };
        const stateless = _pendingOAuthQueue.find((x) => !x.state);
        return stateless ? { tokenId: stateless.tokenId, accountId: stateless.accountId } : null;
    }
    const head = _pendingOAuthQueue[0];
    return head ? { tokenId: head.tokenId, accountId: head.accountId } : null;
}

function consumeOAuthInitiator(maxAgeMs = 5 * 60 * 1000, now = Date.now(), callbackUrl = "", tokenId = "") {
    pruneExpiredOAuth(maxAgeMs, now);
    if (_pendingOAuthQueue.length === 0) return "";
    if (tokenId) {
        const idx = _pendingOAuthQueue.findIndex((x) => x.tokenId === tokenId);
        if (idx >= 0) {
            const [item] = _pendingOAuthQueue.splice(idx, 1);
            return item.accountId;
        }
        return "";
    }
    const cbState = callbackUrl ? extractOAuthStateParam(callbackUrl) : "";
    if (cbState) {
        const idx = _pendingOAuthQueue.findIndex((x) => x.state && x.state === cbState);
        if (idx >= 0) {
            const [item] = _pendingOAuthQueue.splice(idx, 1);
            return item.accountId;
        }
        const statelessIdx = _pendingOAuthQueue.findIndex((x) => !x.state);
        if (statelessIdx >= 0) {
            const [item] = _pendingOAuthQueue.splice(statelessIdx, 1);
            return item.accountId;
        }
        return "";
    }
    const head = _pendingOAuthQueue.shift();
    return head ? head.accountId : "";
}

// Map<accountId, TabEntry>
const _tabs = new Map();
// WeakMap<WebContents, accountId> and Map<webContentsId, accountId>
const _accountIdByWc = new WeakMap();
const _accountIdByWcId = new Map();
// Map<accountId, Promise> to serialize tab creation per account
const _openingPromises = new Map();
// Monotonic operation sequence per accountId to resolve open/close/delete races
const _tabOpSeq = new Map();
const bumpTabOpSeq = (id) => {
    const n = (_tabOpSeq.get(id) || 0) + 1;
    _tabOpSeq.set(id, n);
    return n;
};
let _creatingWindowPromise = null;
let _privacyModHeld = false;
let _bareAltPending = false;
const _attachedPrivacyInputWcs = new WeakSet();
let _privacyModRevealCache = { initialized: false, gen: -1, enabled: false };

function computePrivacyModifierRevealEnabled(cfg) {
    if (!cfg || typeof cfg !== "object" || !cfg.privacyMode) return false;
    const rev = cfg.privacyRevealMode || "modifier";
    return rev === "modifier";
}

function isPrivacyModifierRevealEnabled() {
    try {
        const readFn = getWallpaperDep().readAppearanceConfig;
        if (typeof readFn !== "function") return false;
        if (readFn === mediaScanner.readAppearanceConfig) {
            const gen = typeof mediaScanner.getAppearanceConfigGeneration === "function"
                ? mediaScanner.getAppearanceConfigGeneration()
                : -1;
            if (_privacyModRevealCache.initialized && _privacyModRevealCache.gen === gen) {
                return _privacyModRevealCache.enabled;
            }
            const cfg = readFn() || {};
            const postGen = typeof mediaScanner.getAppearanceConfigGeneration === "function"
                ? mediaScanner.getAppearanceConfigGeneration()
                : gen;
            const enabled = computePrivacyModifierRevealEnabled(cfg);
            _privacyModRevealCache = { initialized: true, gen: postGen, enabled };
            return enabled;
        }
        return computePrivacyModifierRevealEnabled(readFn() || {});
    } catch {
        return false;
    }
}

function getAllPrivacyTargetWebContents() {
    const out = [];
    const seen = new Set();
    const push = (wc) => {
        if (wc && !wc.isDestroyed?.() && !seen.has(wc)) {
            seen.add(wc);
            out.push(wc);
        }
    };
    push(_tabBarView?.webContents);
    push(_pickerView?.webContents);
    for (const tab of _tabs.values()) {
        if (!tab.destroyed) push(tab.view?.webContents);
    }
    if (!hasMainWindow()) {
        try {
            const wins = getUtilsDep().getLocalHubWindows?.() || [];
            for (const w of wins) {
                const hubWcs = getUtilsDep().getAllHubWebContents?.(w) || [];
                for (const wc of hubWcs) push(wc);
            }
        } catch {}
    }
    return out;
}

function broadcastPrivacyModHeld(held, targetWc = null) {
    const active = Boolean(held);
    const js = `try{window.__agyHostModSync=true;window.dispatchEvent(new CustomEvent("agy-mod-held",{detail:{held:${active},source:"host"}}));}catch{}`;
    const targets = targetWc ? [targetWc] : getAllPrivacyTargetWebContents();
    for (const wc of targets) {
        if (!wc || wc.isDestroyed?.()) continue;
        try {
            const res = wc.executeJavaScript?.(js, true);
            if (res && typeof res.catch === "function") res.catch(() => {});
        } catch {}
    }
}

let _mainWindowFocused = true;
function broadcastHostWindowFocus(focused, targetWc = null) {
    const active = Boolean(focused);
    const js = `try{window.__agyHostFocusSync=true;window.__agyHostWindowFocused=${active};window.dispatchEvent(new CustomEvent("agy-host-focus",{detail:{focused:${active},source:"host"}}));}catch{}`;
    const targets = targetWc ? [targetWc] : getAllPrivacyTargetWebContents();
    for (const wc of targets) {
        if (!wc || wc.isDestroyed?.()) continue;
        try {
            const res = wc.executeJavaScript?.(js, true);
            if (res && typeof res.catch === "function") res.catch(() => {});
        } catch {}
    }
}

function setPrivacyModHeld(nextHeld) {
    const next = Boolean(nextHeld) && isPrivacyModifierRevealEnabled();
    if (next === _privacyModHeld) return _privacyModHeld;
    _privacyModHeld = next;
    broadcastPrivacyModHeld(_privacyModHeld);
    return _privacyModHeld;
}

function resetPrivacyModHeld() {
    _bareAltPending = false;
    const hadHeld = _privacyModHeld;
    _privacyModHeld = false;
    if (hadHeld || isPrivacyModifierRevealEnabled()) {
        broadcastPrivacyModHeld(false);
    }
}

function syncPrivacyInputState() {
    _privacyModRevealCache = { initialized: false, gen: -1, enabled: false };
    if (!isPrivacyModifierRevealEnabled()) {
        resetPrivacyModHeld();
    }
}

function attachPrivacyInputSync(wc) {
    if (!wc || typeof wc.on !== "function" || wc.isDestroyed?.()) return;
    if (_attachedPrivacyInputWcs.has(wc)) return;
    _attachedPrivacyInputWcs.add(wc);

    const onBeforeInput = (event, input) => {
        if (!input || typeof input !== "object") return;
        const type = String(input.type || "");
        const key = String(input.key || "");
        const isAltKey = key === "Alt" || key === "AltGraph";
        const isCtrlKey = key === "Control";
        const isModifierOnly = isAltKey || isCtrlKey || key === "Shift" || key === "Meta";
        const modActiveNow = isPrivacyModifierRevealEnabled();

        if (!modActiveNow) {
            _bareAltPending = false;
            if (_privacyModHeld) {
                _privacyModHeld = false;
                broadcastPrivacyModHeld(false);
            }
            return;
        }

        if (type === "keyDown" || type === "rawKeyDown") {
            if (isAltKey && !input.control && !input.shift && !input.meta) {
                _bareAltPending = true;
            } else if (!isModifierOnly) {
                _bareAltPending = false;
            }
            const held = Boolean(input.alt || input.control || isAltKey || isCtrlKey);
            if (held) {
                setPrivacyModHeld(true);
            } else if (_privacyModHeld && !isModifierOnly) {
                setPrivacyModHeld(false);
            }
        } else if (type === "keyUp") {
            if (isAltKey && _bareAltPending && process.platform === "win32") {
                _bareAltPending = false;
                try { event?.preventDefault?.(); } catch {}
            } else if (isAltKey) {
                _bareAltPending = false;
            }
            const stillHeld = isAltKey
                ? Boolean(input.control)
                : (isCtrlKey ? Boolean(input.alt) : Boolean(input.alt || input.control));
            setPrivacyModHeld(stillHeld);
        }
    };

    wc.on("before-input-event", onBeforeInput);
    wc.once?.("destroyed", () => {
        try { wc.off?.("before-input-event", onBeforeInput); } catch {}
    });
}

function cancelHiddenViewDetach(view) {
    if (!view) return;
    const tid = _hiddenViewDetachTimers.get(view);
    if (tid) {
        clearTimeout(tid);
        _hiddenViewDetachTimers.delete(view);
    }
}

function syncViewBackgroundThrottling(wc, throttled) {
    if (!wc || wc.isDestroyed?.() || typeof wc.setBackgroundThrottling !== "function") return;
    const next = Boolean(throttled);
    if (_lastBgThrottlingByWc.get(wc) === next) return;
    _lastBgThrottlingByWc.set(wc, next);
    try { wc.setBackgroundThrottling(next); } catch {}
}

async function confirmCompositorFrame(wc, timeoutMs = 160) {
    if (!wc || wc.isDestroyed?.() || typeof wc.capturePage !== "function") return false;
    let tid = null;
    try {
        const cap = Promise.resolve(wc.capturePage({ x: 0, y: 0, width: 1, height: 1 })).then(() => true, () => false);
        const guard = new Promise((r) => {
            tid = setTimeout(() => r(false), Math.max(24, Number(timeoutMs) || 160));
            tid.unref?.();
        });
        return Boolean(await Promise.race([cap, guard]));
    } catch {
        return false;
    } finally {
        if (tid) clearTimeout(tid);
    }
}

function ensureChildViewAttached(view) {
    if (!view || !hasMainWindow()) return false;
    cancelHiddenViewDetach(view);
    const cv = _mainWin.contentView;
    if (!cv || typeof cv.addChildView !== "function") return false;
    const wasDetached = _detachedHiddenViews.has(view);
    const children = Array.isArray(cv.children) ? cv.children : null;
    if (!wasDetached && children && children.includes(view)) return false;
    if (wasDetached || (children && !children.includes(view))) {
        insertChildViewBeforeTabBar(view);
        _detachedHiddenViews.delete(view);
        if (wasDetached) _lastViewBoundsMap.delete(view);
        return true;
    }
    return false;
}

function insertChildViewBeforeTabBar(view, targetIndex = null) {
    if (!view || !hasMainWindow() || !_mainWin.contentView) return false;
    const cv = _mainWin.contentView;
    const children = Array.isArray(cv.children) ? cv.children : null;
    if (children && children.includes(view)) return false;
    try {
        if (children) {
            const barIdx = (_tabBarView && _tabBarVisible) ? children.indexOf(_tabBarView) : -1;
            let idx = (typeof targetIndex === "number" && targetIndex >= 0) ? targetIndex : children.length;
            if (barIdx >= 0 && idx > barIdx) idx = barIdx;
            idx = Math.max(0, Math.min(children.length, idx));
            cv.addChildView(view, idx);
        } else {
            cv.addChildView(view);
            ensureTabBarOnTop();
        }
        return true;
    } catch {}
    return false;
}

function scheduleHiddenViewDetach(view, delayMs = HIDDEN_VIEW_DETACH_DELAY_MS) {
    if (!view || !hasMainWindow()) return;
    cancelHiddenViewDetach(view);
    const ms = Math.max(0, Number(delayMs) || 0);
    const tid = setTimeout(() => {
        _hiddenViewDetachTimers.delete(view);
        if (!hasMainWindow() || _isQuitting) return;
        if (_lastViewVisibleMap.get(view) !== false) return;
        if (view.webContents?.isDestroyed?.()) return;
        if (_viewMode === "picker" && view === _pickerView) return;
        if (_viewMode === "tab" && _activeAccountId) {
            const activeTab = _tabs.get(_activeAccountId);
            if (activeTab && activeTab.view === view) return;
        }
        // Keep live tabs & Picker stably attached in BaseWindow.contentView (NEVER removeChildView on live views:
        // re-attaching a removed WebContentsView on Windows Electron/DWM causes 5-frame/83ms pure black screens).
        // Throttling + setVisible(false) + renderer hidden-tab <video> pause already reclaim GPU/decoder budget.
        setViewVisibleIfChanged(view, false);
        syncViewBackgroundThrottling(view.webContents, true);
    }, ms);
    tid.unref?.();
    _hiddenViewDetachTimers.set(view, tid);
}

function safeCloseView(view, hostContentView) {
    if (!view) return;
    cancelHiddenViewDetach(view);
    _detachedHiddenViews.delete(view);
    if (hostContentView) {
        try {
            hostContentView.removeChildView?.(view);
        } catch {}
    }
    try {
        const wc = view.webContents;
        if (wc) {
            try { getUtilsDep().unregisterWindowWebContents?.(_mainWin, wc); } catch {}
        }
        if (wc && !wc.isDestroyed?.()) {
            if (typeof wc.destroy === "function") wc.destroy();
            else wc.close?.({ waitForBeforeUnload: false });
        }
    } catch {}
}

const _registeredShortcuts = new Set();
let _shortcutStatus = { enabled: false, available: false, items: [], conflicts: [] };

function getGlobalShortcutRef() {
    return _hostDeps.globalShortcut || globalShortcut || electron?.globalShortcut || null;
}

function resolveTargetWindowForShortcut() {
    if (hasMainWindow()) return _mainWin;
    try {
        const utils = getUtilsDep();
        const focused = utils.getFocusedHubWindow?.();
        if (focused && !focused.isDestroyed?.()) return focused;
        const list = utils.getLocalHubWindows?.();
        if (Array.isArray(list) && list.length > 0 && !list[0]?.isDestroyed?.()) return list[0];
    } catch {}
    return null;
}

function focusWindowForShortcut(win) {
    if (!win || win.isDestroyed?.()) return false;
    try {
        if (win.isMinimized?.()) win.restore?.();
        win.show?.();
        win.focus?.();
        app?.focus?.({ steal: true });
        return true;
    } catch {
        return false;
    }
}

function handleShortcutSwitchTab(slotIdx) {
    const win = resolveTargetWindowForShortcut();
    if (win) focusWindowForShortcut(win);
    const openIds = getOpenAccountIds();
    if (slotIdx >= 0 && slotIdx < openIds.length) {
        return activateTabView(openIds[slotIdx]);
    }
    return false;
}

function handleShortcutTogglePrivacy() {
    try {
        const wpDep = getWallpaperDep();
        const readFn = typeof wpDep.readAppearanceConfig === "function" ? wpDep.readAppearanceConfig : mediaScanner.readAppearanceConfig;
        const writeFn = typeof wpDep.writeAppearanceConfig === "function" ? wpDep.writeAppearanceConfig : mediaScanner.writeAppearanceConfig;
        const cur = mediaScanner.sanitizeAppearanceConfig(readFn() || {});
        const nextCfg = { ...cur, privacyMode: !Boolean(cur.privacyMode) };
        writeFn(nextCfg);
        updateWindowTitle();
        syncPrivacyInputState();
        bootstrap.broadcastSseEvent("config", nextCfg);
        return nextCfg.privacyMode;
    } catch {
        return null;
    }
}

function handleShortcutSummonWindow() {
    const win = resolveTargetWindowForShortcut();
    if (!win || win.isDestroyed?.()) return false;
    try {
        const visible = typeof win.isVisible === "function" ? win.isVisible() : true;
        const focused = typeof win.isFocused === "function" ? win.isFocused() : false;
        const minimized = typeof win.isMinimized === "function" ? win.isMinimized() : false;
        if (visible && focused && !minimized) {
            win.minimize?.();
            return "minimized";
        }
        focusWindowForShortcut(win);
        return "focused";
    } catch {
        return false;
    }
}

function unregisterGlobalShortcuts() {
    const gs = getGlobalShortcutRef();
    for (const acc of [..._registeredShortcuts]) {
        try { gs?.unregister?.(acc); } catch {}
    }
    _registeredShortcuts.clear();
    _shortcutStatus = {
        enabled: false,
        available: Boolean(gs && typeof gs.register === "function"),
        items: [],
        conflicts: [],
    };
    return _shortcutStatus;
}

function unregisterAllGlobalShortcuts() {
    const gs = getGlobalShortcutRef();
    unregisterGlobalShortcuts();
    try { gs?.unregisterAll?.(); } catch {}
    return _shortcutStatus;
}

function syncGlobalShortcuts(cfgOverride = null) {
    const gs = getGlobalShortcutRef();
    unregisterGlobalShortcuts();
    let cfg = cfgOverride;
    if (!cfg || typeof cfg !== "object") {
        try {
            cfg = getWallpaperDep().readAppearanceConfig?.() || {};
        } catch {
            cfg = {};
        }
    }
    const enabled = Boolean(cfg.globalShortcutsEnabled);
    const available = Boolean(gs && typeof gs.register === "function");
    if (!enabled) {
        _shortcutStatus = { enabled: false, available, items: [], conflicts: [] };
        return _shortcutStatus;
    }
    if (!available) {
        _shortcutStatus = { enabled: true, available: false, items: [], conflicts: [] };
        return _shortcutStatus;
    }

    const tabsOn = cfg.globalShortcutTabs !== false;
    const privacyOn = cfg.globalShortcutPrivacy !== false;
    const summonOn = cfg.globalShortcutSummon !== false;
    const items = [];
    const conflicts = [];

    const tryRegister = (id, group, accelerator, handler) => {
        let registered = false;
        let conflict = false;
        try {
            if (typeof gs.isRegistered === "function" && gs.isRegistered(accelerator)) {
                conflict = true;
            } else {
                registered = Boolean(gs.register(accelerator, handler));
                if (registered) _registeredShortcuts.add(accelerator);
                else conflict = true;
            }
        } catch {
            registered = false;
            conflict = true;
        }
        if (conflict) conflicts.push(accelerator);
        items.push({ id, group, accelerator, registered, conflict });
    };

    if (tabsOn) {
        for (let i = 1; i <= 9; i++) {
            const idx = i - 1;
            tryRegister(`tab_${i}`, "tabs", `Alt+Shift+${i}`, () => handleShortcutSwitchTab(idx));
        }
    }
    if (privacyOn) {
        tryRegister("privacy", "privacy", "Alt+Shift+P", () => handleShortcutTogglePrivacy());
    }
    if (summonOn) {
        tryRegister("summon", "summon", "Alt+Shift+Space", () => handleShortcutSummonWindow());
    }

    _shortcutStatus = { enabled: true, available: true, items, conflicts };
    return _shortcutStatus;
}

function getGlobalShortcutsStatus() {
    return {
        enabled: Boolean(_shortcutStatus.enabled),
        available: Boolean(_shortcutStatus.available),
        items: _shortcutStatus.items.map((x) => ({ ...x })),
        conflicts: _shortcutStatus.conflicts.slice(),
    };
}

function applyRestoreTabOrder() {
    if (!_restoringOrderRank || _restoringOrderRank.size === 0 || _tabOrder.length <= 1) return;
    const curIndex = new Map();
    _tabOrder.forEach((id, i) => curIndex.set(id, i));
    _tabOrder.sort((a, b) => {
        const ra = _restoringOrderRank.has(a) ? _restoringOrderRank.get(a) : Number.MAX_SAFE_INTEGER;
        const rb = _restoringOrderRank.has(b) ? _restoringOrderRank.get(b) : Number.MAX_SAFE_INTEGER;
        if (ra !== rb) return ra - rb;
        return (curIndex.get(a) ?? 0) - (curIndex.get(b) ?? 0);
    });
}

function getSessionSnapshotForPersist() {
    const openLive = getOpenAccountIds();
    const merged = openLive.slice();
    for (const id of _pendingRestoreIds) {
        if (id && !merged.includes(id)) merged.push(id);
    }
    if (_restoringOrderRank && _restoringOrderRank.size > 0 && merged.length > 1) {
        const baseIdx = new Map();
        merged.forEach((id, i) => baseIdx.set(id, i));
        merged.sort((a, b) => {
            const ra = _restoringOrderRank.has(a) ? _restoringOrderRank.get(a) : Number.MAX_SAFE_INTEGER;
            const rb = _restoringOrderRank.has(b) ? _restoringOrderRank.get(b) : Number.MAX_SAFE_INTEGER;
            if (ra !== rb) return ra - rb;
            return (baseIdx.get(a) ?? 0) - (baseIdx.get(b) ?? 0);
        });
    }
    const activeId = (_activeAccountId && merged.includes(_activeAccountId))
        ? _activeAccountId
        : (merged[0] || "");
    const viewMode = _viewMode === "picker" ? "picker" : (merged.length > 0 ? "tab" : "picker");
    return { openIds: merged, activeId, viewMode };
}

function persistTabSessionSnapshot(force = false) {
    if (_sessionPersistFrozen || _isQuitting) return;
    if (!force && _pendingRestoreIds.size > 0) return;
    const snap = getSessionSnapshotForPersist();
    const sig = JSON.stringify([snap.openIds, snap.activeId, snap.viewMode]);
    if (!force && sig === _lastSavedSessionSig) return;
    _lastSavedSessionSig = sig;
    try { getAccountsDep().saveTabSessionState?.(snap); } catch {}
}

function freezeAndPersistTabSession() {
    if (_sessionPersistFrozen) return;
    if (hasMainWindow() || _tabs.size > 0 || _tabOrder.length > 0 || _pendingRestoreIds.size > 0) {
        const snap = getSessionSnapshotForPersist();
        _lastSavedSessionSig = JSON.stringify([snap.openIds, snap.activeId, snap.viewMode]);
        try { getAccountsDep().saveTabSessionState?.(snap); } catch {}
    }
    _sessionPersistFrozen = true;
}

function teardownAllViews(opts = {}) {
    flushActiveTabDwellTime("");
    freezeAndPersistTabSession();
    const isQuit = Boolean(opts.isQuit);
    if (isQuit) {
        _isQuitting = true;
        unregisterAllGlobalShortcuts();
    }

    const detach = _detachResizeListeners;
    _detachResizeListeners = null;
    if (typeof detach === "function") {
        try { detach(); } catch {}
    }
    if (_proxyRefreshTimer) {
        clearInterval(_proxyRefreshTimer);
        _proxyRefreshTimer = null;
    }
    if (_mainWinRevealTimer) {
        clearTimeout(_mainWinRevealTimer);
        _mainWinRevealTimer = null;
    }
    if (_mainWinTabGraceTimer) {
        clearTimeout(_mainWinTabGraceTimer);
        _mainWinTabGraceTimer = null;
    }
    if (_pickerIdlePrewarmTimer) {
        clearTimeout(_pickerIdlePrewarmTimer);
        _pickerIdlePrewarmTimer = null;
    }
    if (typeof _unsubUiReady === "function") {
        try { _unsubUiReady(); } catch {}
        _unsubUiReady = null;
    }
    _mainWinRevealed = false;
    _mainWinRevealFn = null;
    _mainWinMaybeRevealFn = null;
    _pickerEverRevealed = false;
    _pickerUrlLoaded = false;
    _pickerUrl = "";
    _curtainShowingSplash = false;
    _mainWinReadyState = { tabbar: false, picker: false, initialAccountId: "", initialTabReady: false };

    const win = _mainWin;
    let hostContentView = null;
    if (win && !win.isDestroyed?.()) {
        try { hostContentView = win.contentView || null; } catch {}
    }

    const tabsSnapshot = [..._tabs.entries()];
    const shellViews = [_tabBarView, _pickerView, _curtainView];

    _tabs.clear();
    _tabOrder = [];
    _pendingRestoreIds.clear();
    _restoringOrderRank = null;
    for (const finishFn of [..._restoreGraceFinishers]) {
        try { finishFn(); } catch {}
    }
    _restoreGraceFinishers.clear();
    _activeAccountId = "";
    _pendingActivationAccountId = "";
    _pendingActivationSeq++;
    _viewMode = "picker";
    _tabBarView = null;
    _pickerView = null;
    _curtainView = null;
    _privacyModHeld = false;
    _bareAltPending = false;
    if (!opts.keepMainWinRef) {
        _mainWin = null;
    }

    for (const [accId, tab] of tabsSnapshot) {
        if (!tab) continue;
        tab.destroyed = true;
        if (tab._uiReadyTimer) {
            clearTimeout(tab._uiReadyTimer);
            tab._uiReadyTimer = null;
        }
        if (tab._bgWarmupTimer) {
            clearTimeout(tab._bgWarmupTimer);
            tab._bgWarmupTimer = null;
        }
        tab._onUiReady = null;
        try {
            getAccountsDep().updateRuntimeState(accId, { tabOpen: false }, false);
        } catch {}
        if (typeof tab.wcId === "number") {
            _accountIdByWcId.delete(tab.wcId);
        }
        safeCloseView(tab.view, hostContentView);
    }

    for (const v of shellViews) {
        safeCloseView(v, hostContentView);
    }

    if (!isQuit && !_isQuitting) {
        try { getAccountsDep().emitAccountsChanged("window-closed"); } catch {}
    }
}

function closeAllViewsForQuit() {
    freezeAndPersistTabSession();
    const sessionsToClose = new Set();
    for (const tab of _tabs.values()) {
        if (tab?.session && tab.session !== session?.defaultSession) {
            sessionsToClose.add(tab.session);
        }
    }
    for (const v of [_pickerView, _tabBarView]) {
        const ses = v?.webContents?.session;
        if (ses && ses !== session?.defaultSession) {
            sessionsToClose.add(ses);
        }
    }
    teardownAllViews({ isQuit: true, keepMainWinRef: true });
    return Promise.all(
        [...sessionsToClose].map((ses) =>
            Promise.resolve(ses.closeAllConnections?.()).catch(() => {})
        )
    );
}



function hasMainWindow() {
    return Boolean(_mainWin && !_mainWin.isDestroyed?.());
}

function getMainWindow() {
    return hasMainWindow() ? _mainWin : null;
}

function getViewMode() {
    return _viewMode;
}

function getActiveAccountId() {
    return _activeAccountId;
}

function getOpenAccountIds() {
    return _tabOrder.filter((id) => {
        const t = _tabs.get(id);
        return Boolean(t && !t.destroyed && t.view && !t.view.webContents?.isDestroyed?.());
    });
}

function getDisplayTabOrder() {
    const live = getOpenAccountIds();
    if (_pendingRestoreIds.size === 0) return live;
    const merged = [...live];
    for (const id of _pendingRestoreIds) {
        if (!merged.includes(id)) merged.push(id);
    }
    if (_restoringOrderRank && _restoringOrderRank.size > 0 && merged.length > 1) {
        merged.sort((a, b) => {
            const ra = _restoringOrderRank.has(a) ? _restoringOrderRank.get(a) : Number.MAX_SAFE_INTEGER;
            const rb = _restoringOrderRank.has(b) ? _restoringOrderRank.get(b) : Number.MAX_SAFE_INTEGER;
            return ra - rb;
        });
    }
    return merged;
}

function getTabBarHeight() {
    return hasMainWindow() ? _tabBarHeight : 0;
}

function getAccountIdForWebContents(wc) {
    if (!wc || typeof wc !== "object") return "";
    const direct = _accountIdByWc.get(wc);
    if (direct) return direct;
    if (typeof wc.id === "number") {
        const byId = _accountIdByWcId.get(wc.id);
        if (byId) return byId;
    }
    if (wc.hostWebContents && wc.hostWebContents !== wc) {
        return getAccountIdForWebContents(wc.hostWebContents);
    }
    return "";
}

function getTabWebContents(accountId) {
    const tab = _tabs.get(accountId);
    if (!tab || tab.destroyed || !tab.view?.webContents || tab.view.webContents.isDestroyed?.()) {
        return null;
    }
    return tab.view.webContents;
}

function setActiveLsChangedCallback(cb) {
    _onActiveLsChanged = typeof cb === "function" ? cb : null;
}

function getContentBounds() {
    const effDefault = _tabBarVisible ? _tabBarHeight : 0;
    if (!hasMainWindow()) return { width: 1280, height: 800, barH: effDefault, bodyH: 800 - effDefault };
    const rawSz = typeof _mainWin.getContentSize === "function"
        ? _mainWin.getContentSize()
        : (typeof _mainWin.getBounds === "function"
            ? [_mainWin.getBounds()?.width, _mainWin.getBounds()?.height]
            : [1280, 800]);
    const [w, h] = Array.isArray(rawSz) ? rawSz : [1280, 800];
    const width = Math.max(0, Math.round(w || 0));
    const height = Math.max(0, Math.round(h || 0));
    const barH = _tabBarVisible ? Math.min(height, Math.max(MIN_TAB_BAR_HEIGHT, _tabBarHeight)) : 0;
    const bodyH = Math.max(0, height - barH);
    return { width, height, barH, bodyH };
}

function setViewBoundsIfChanged(view, nextBounds) {
    if (!view || !nextBounds) return false;
    const prev = _lastViewBoundsMap.get(view);
    if (
        prev &&
        prev.x === nextBounds.x &&
        prev.y === nextBounds.y &&
        prev.width === nextBounds.width &&
        prev.height === nextBounds.height
    ) {
        return false;
    }
    _lastViewBoundsMap.set(view, {
        x: nextBounds.x,
        y: nextBounds.y,
        width: nextBounds.width,
        height: nextBounds.height,
    });
    view.setBounds(nextBounds);
    return true;
}

function setViewVisibleIfChanged(view, nextVisible) {
    if (!view || typeof view.setVisible !== "function") return false;
    const vis = Boolean(nextVisible);
    if (_lastViewVisibleMap.get(view) === vis) return false;
    _lastViewVisibleMap.set(view, vis);
    view.setVisible(vis);
    return true;
}

function setCurtainViewVisible(nextVisible) {
    if (!_curtainView || _curtainView.webContents?.isDestroyed?.()) return false;
    const vis = Boolean(nextVisible);
    if (vis && hasMainWindow()) {
        try {
            const { width, bodyH, barH } = getContentBounds();
            if (width > 0 && bodyH > 0) {
                setViewBoundsIfChanged(_curtainView, { x: 0, y: barH, width, height: bodyH });
            }
        } catch {}
    }
    return setViewVisibleIfChanged(_curtainView, vis);
}

function dismissBootSplashIfNeeded(keepCurtainVisible = false) {
    if (!_curtainShowingSplash) {
        setCurtainViewVisible(Boolean(keepCurtainVisible));
        return false;
    }
    _curtainShowingSplash = false;
    setCurtainViewVisible(Boolean(keepCurtainVisible));
    if (_curtainView && !_curtainView.webContents?.isDestroyed?.()) {
        try {
            const color = _lastCurtainColor || resolveCurtainColor();
            if (typeof getUtilsDep().buildHubCurtainDataUrl === "function") {
                void Promise.resolve(_curtainView.webContents.loadURL(getUtilsDep().buildHubCurtainDataUrl(color))).catch(() => {});
            }
        } catch {}
    }
    return true;
}

function ensurePickerUrlLoaded() {
    if (_pickerUrlLoaded || !_pickerView || _pickerView.webContents?.isDestroyed?.() || !_pickerUrl) return false;
    _pickerUrlLoaded = true;
    if (_pickerIdlePrewarmTimer) {
        clearTimeout(_pickerIdlePrewarmTimer);
        _pickerIdlePrewarmTimer = null;
    }
    void Promise.resolve(_pickerView.webContents.loadURL(_pickerUrl)).catch(() => {});
    return true;
}

function schedulePickerIdlePrewarm() {
    if (_pickerUrlLoaded || _pickerIdlePrewarmTimer || !_pickerUrl || _isQuitting) return;
    _pickerIdlePrewarmTimer = setTimeout(() => {
        _pickerIdlePrewarmTimer = null;
        if (hasMainWindow() && !_isQuitting && !_pickerUrlLoaded) {
            ensurePickerUrlLoaded();
        }
    }, PICKER_IDLE_PREWARM_DELAY_MS);
    _pickerIdlePrewarmTimer.unref?.();
}

function getSharedFxEpochs() {
    try {
        const ep = getWallpaperDep().getFxEpochs?.();
        if (ep && Number.isFinite(ep.videoEpochMs) && Number.isFinite(ep.weatherEpochMs)) return ep;
    } catch {}
    return _localFxEpochs;
}

function computeHostCursorNorm() {
    try {
        const scr = electron?.screen;
        if (scr && typeof scr.getCursorScreenPoint === "function" && hasMainWindow() && typeof _mainWin.getContentBounds === "function") {
            const pt = scr.getCursorScreenPoint();
            const cb = _mainWin.getContentBounds();
            if (pt && cb && Number.isFinite(pt.x) && Number.isFinite(pt.y) && Number.isFinite(cb.width) && cb.width > 0 && Number.isFinite(cb.height) && cb.height > 0) {
                const barH = _tabBarVisible ? Math.min(cb.height, Math.max(MIN_TAB_BAR_HEIGHT, _tabBarHeight)) : 0;
                const bodyH = Math.max(1, cb.height - barH);
                const bodyW = Math.max(1, cb.width);
                const rawNx = ((pt.x - (Number(cb.x) || 0)) / bodyW - 0.5) * 2;
                const rawNy = ((pt.y - ((Number(cb.y) || 0) + barH)) / bodyH - 0.5) * 2;
                const nx = Math.max(-1, Math.min(1, Math.round(rawNx * 10000) / 10000));
                const ny = Math.max(-1, Math.min(1, Math.round(rawNy * 10000) / 10000));
                _lastKnownCursorNorm = { nx, ny };
                return _lastKnownCursorNorm;
            }
        }
    } catch {}
    return { ..._lastKnownCursorNorm };
}

function syncAllViewBounds() {
    if (!hasMainWindow()) return;
    let bounds;
    try {
        bounds = getContentBounds();
    } catch {
        return;
    }
    const { width, height, barH, bodyH } = bounds;
    if (width === 0 || height === 0) return;

    if (_tabBarView && !_tabBarView.webContents?.isDestroyed?.()) {
        try {
            setViewVisibleIfChanged(_tabBarView, _tabBarVisible);
            setViewBoundsIfChanged(_tabBarView, _tabBarVisible ? { x: 0, y: 0, width, height: barH } : { x: 0, y: 0, width: 0, height: 0 });
        } catch {}
    }
    if (_curtainView && !_curtainView.webContents?.isDestroyed?.() && _lastViewVisibleMap.get(_curtainView) !== false) {
        try { setViewBoundsIfChanged(_curtainView, { x: 0, y: barH, width, height: bodyH }); } catch {}
    }
    if (_pickerView && !_pickerView.webContents?.isDestroyed?.() && !_detachedHiddenViews.has(_pickerView)) {
        try { setViewBoundsIfChanged(_pickerView, { x: 0, y: barH, width, height: bodyH }); } catch {}
    }
    for (const tab of _tabs.values()) {
        if (!tab.destroyed && tab.view && !tab.view.webContents?.isDestroyed?.() && !_detachedHiddenViews.has(tab.view)) {
            try { setViewBoundsIfChanged(tab.view, { x: 0, y: barH, width, height: bodyH }); } catch {}
        }
    }
    if (_tabBarVisible) {
        ensureTabBarOnTop();
    }
}

function ensureTabBarOnTop() {
    if (!hasMainWindow() || !_tabBarView || !_tabBarVisible) return;
    try {
        const cv = _mainWin.contentView;
        const children = cv?.children || [];
        if (children[children.length - 1] !== _tabBarView) {
            if (children.includes(_tabBarView)) {
                cv.removeChildView(_tabBarView);
            }
            cv.addChildView(_tabBarView);
        }
    } catch {}
}

function resolveOverlaySymbolColor() {
    try {
        const cfg = getWallpaperDep().readAppearanceConfig?.() || {};
        const rawMode = String(cfg.themeMode || "dark").toLowerCase();
        if (rawMode === "light") return "#111827";
        if (rawMode === "system") {
            const { nativeTheme } = electron;
            if (nativeTheme && nativeTheme.shouldUseDarkColors === false) return "#111827";
        }
    } catch {}
    return "#f1f5f9";
}

function resolveCurtainColor() {
    try {
        const cfg = getWallpaperDep().readAppearanceConfig?.() || {};
        const rawMode = String(cfg.themeMode || "dark").toLowerCase();
        let effMode = rawMode === "light" || rawMode === "dark" ? rawMode : "dark";
        if (rawMode === "system") {
            const { nativeTheme } = electron;
            if (nativeTheme && typeof nativeTheme.shouldUseDarkColors === "boolean") {
                effMode = nativeTheme.shouldUseDarkColors ? "dark" : "light";
            }
        }
        const isLight = effMode === "light";
        const useBg = isLight
            ? (typeof cfg.lightUseCustomBg === "boolean" ? cfg.lightUseCustomBg : Boolean(cfg.useCustomBg))
            : (typeof cfg.darkUseCustomBg === "boolean" ? cfg.darkUseCustomBg : Boolean(cfg.useCustomBg));
        const customHex = isLight
            ? (cfg.lightCustomBgHex || cfg.customBgHex || "")
            : (cfg.darkCustomBgHex || cfg.customBgHex || "");
        if (useBg && typeof customHex === "string" && /^#[0-9a-fA-F]{6}$/.test(customHex.trim())) {
            return customHex.trim().toLowerCase();
        }
        return isLight ? "#fafbfe" : "#0c0e14";
    } catch {}
    try {
        return getUtilsDep().getHubCurtainColor?.(_mainWin) || "#0c0e14";
    } catch {
        return "#0c0e14";
    }
}

function updateThemeChrome() {
    updateTitleBarOverlay();
    if (!hasMainWindow()) return;
    const nextColor = resolveCurtainColor();
    if (!nextColor || nextColor === _lastCurtainColor) return;
    _lastCurtainColor = nextColor;
    try { _mainWin.setBackgroundColor?.(nextColor); } catch {}
    if (_curtainView && !_curtainView.webContents?.isDestroyed?.()) {
        try { _curtainView.setBackgroundColor?.(nextColor); } catch {}
        if (!_curtainShowingSplash) {
            try {
                if (typeof getUtilsDep().buildHubCurtainDataUrl === "function") {
                    void Promise.resolve(_curtainView.webContents.loadURL(getUtilsDep().buildHubCurtainDataUrl(nextColor))).catch(() => {});
                }
            } catch {}
        }
    }
    if (_pickerView && !_pickerView.webContents?.isDestroyed?.()) {
        try { _pickerView.setBackgroundColor?.(nextColor); } catch {}
    }
    if (_tabBarView && !_tabBarView.webContents?.isDestroyed?.()) {
        try { _tabBarView.setBackgroundColor?.(nextColor); } catch {}
    }
    const activeTransparent = Boolean(getUtilsDep().isHubSurfaceTransparent?.(_mainWin));
    for (const [id, tab] of _tabs.entries()) {
        if (!tab || tab.destroyed || !tab.view || tab.view.webContents?.isDestroyed?.()) continue;
        if (activeTransparent && _viewMode === "tab" && id === _activeAccountId) continue;
        try { tab.view.setBackgroundColor?.(nextColor); } catch {}
    }
}

function updateTitleBarOverlay(symbolColor) {
    if (!hasMainWindow() || getUtilsDep().isMacOS()) return;
    if (symbolColor) _lastOverlaySymbolColor = symbolColor;
    else _lastOverlaySymbolColor = resolveOverlaySymbolColor();
    try {
        _mainWin.setTitleBarOverlay({
            color: "#00000000",
            symbolColor: _lastOverlaySymbolColor || "#f1f5f9",
            height: _tabBarVisible ? _tabBarHeight : 32,
        });
    } catch {}
}

function applyUiScaleFromConfig(cfg = null) {
    const src = cfg && typeof cfg === "object" ? cfg : mediaScanner.readAppearanceConfig();
    const nextScale = resolveUiScaleFactorFromConfig(src);
    _uiScaleFactor = nextScale;
    const scaledBarH = Math.round(DEFAULT_TAB_BAR_HEIGHT * nextScale);
    if (_tabBarVisible) {
        setTabBarHeight(scaledBarH);
    } else {
        _tabBarHeight = Math.round(Math.max(MIN_TAB_BAR_HEIGHT, Math.min(MAX_TAB_BAR_HEIGHT, scaledBarH)));
    }
    for (const v of [_pickerView, _tabBarView]) {
        const vwc = v?.webContents;
        if (vwc && !vwc.isDestroyed?.()) {
            try { vwc.setZoomFactor?.(nextScale); } catch {}
        }
    }
    for (const tab of _tabs.values()) {
        const twc = tab?.view?.webContents;
        if (!tab.destroyed && twc && !twc.isDestroyed?.()) {
            const baseLvl = _tabUserZoomLevelMap.get(twc) || 0;
            try {
                if (typeof twc._agyApplyZoomWithUiScale === "function") twc._agyApplyZoomWithUiScale(baseLvl);
                else twc.setZoomFactor?.(nextScale);
            } catch {}
        }
    }
    return nextScale;
}

function setTabBarHeight(requestedPx) {
    const n = Number(requestedPx);
    if (!Number.isFinite(n)) return _tabBarHeight;
    const clamped = Math.round(Math.max(MIN_TAB_BAR_HEIGHT, Math.min(MAX_TAB_BAR_HEIGHT, n)));
    if (clamped === _tabBarHeight) return _tabBarHeight;
    _tabBarHeight = clamped;
    if (hasMainWindow()) {
        getUtilsDep().setTabBarHeightForWindow?.(_mainWin, _tabBarVisible ? _tabBarHeight : 0);
        updateTitleBarOverlay();
        syncAllViewBounds();
    }
    return _tabBarHeight;
}

function setTabBarVisible(visible) {
    const next = visible !== false;
    if (next === _tabBarVisible) return _tabBarVisible;
    _tabBarVisible = next;
    if (hasMainWindow()) {
        getUtilsDep().setTabBarHeightForWindow?.(_mainWin, _tabBarVisible ? _tabBarHeight : 0);
        updateTitleBarOverlay();
        syncAllViewBounds();
    }
    return _tabBarVisible;
}

function maskTitleEmail(email) {
    const s = String(email || "");
    const at = s.indexOf("@");
    if (at === -1) return "••••";
    const local = s.slice(0, at);
    const domain = s.slice(at + 1);
    const dot = domain.lastIndexOf(".");
    const tld = dot > 0 ? domain.slice(dot) : "";
    return (local.length > 1 ? local[0] : "•") + "••••@••••" + tld;
}

function sanitizeTitleTextForPrivacy(str, hidePaths, extraNames = []) {
    let out = String(str || "");
    out = out.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+(?:\.[A-Za-z]{2,}|\.[A-Za-z]?(?:\.\.\.|…))/g, (m) => maskTitleEmail(m));
    if (Array.isArray(extraNames) && extraNames.length > 0) {
        const sorted = [...extraNames].map((n) => String(n || "").trim()).filter(Boolean).sort((a, b) => b.length - a.length);
        for (const nm of sorted) {
            const escRe = nm.replace(/[.*+?^$()|[\]\\]/g, "\\$&");
            try {
                out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}_])${escRe}(?![\\p{L}\\p{N}_])`, "giu"), "Account");
            } catch {
                out = out.replace(new RegExp(escRe, "gi"), "Account");
            }
        }
    }
    if (hidePaths) {
        out = out
            .replace(/[A-Za-z]:[/\\]+Users[/\\]+[^\\/\s,;:"'<>|]+(?: [^\s\\/"'<>|:*?]+){0,2}(?=[/\\])|[A-Za-z]:[/\\]+Users[/\\]+[^\\/\s,;:"'<>|]+/gi, "~")
            .replace(/\/(?:home|Users)\/[^/\s,;:"'<>|]+/g, "~");
    }
    return out;
}

function updateWindowTitle() {
    if (!hasMainWindow()) return;
    let privacyMode = false;
    let privacyHidePaths = true;
    try {
        const cfg = getWallpaperDep().readAppearanceConfig?.() || {};
        privacyMode = Boolean(cfg.privacyMode);
        if (typeof cfg.privacyHidePaths === "boolean") privacyHidePaths = cfg.privacyHidePaths;
    } catch {}
    const acc = _activeAccountId ? (getAccountsDep().getRawAccountById?.(_activeAccountId) ?? getAccountsDep().getAccountById(_activeAccountId)) : null;
    const allDisplayNames = [];
    try {
        const list = getAccountsDep().loadRawAccounts?.() ?? getAccountsDep().loadAccounts?.();
        if (Array.isArray(list)) {
            for (const a of list) {
                if (a?.displayName) allDisplayNames.push(a.displayName);
            }
        }
    } catch {}
    if (acc?.displayName) allDisplayNames.push(acc.displayName);

    let wslBadge = getWslDep().getActiveWslDistro?.() ? ` (WSL: ${getWslDep().getActiveWslDistro()})` : "";
    if (privacyMode && wslBadge) {
        wslBadge = sanitizeTitleTextForPrivacy(wslBadge, privacyHidePaths, allDisplayNames);
    }
    const baseName = app.getName();
    if (_viewMode === "picker" || !_activeAccountId) {
        _mainWin.setTitle(`${baseName}${wslBadge}`);
        return;
    }
    const fallbackLabel = _activeAccountId === "default" ? "Primary" : (privacyMode ? "Account" : _activeAccountId);
    let label = "";
    if (privacyMode) {
        const custom = typeof acc?.customLabel === "string" ? acc.customLabel.trim() : "";
        const disp = typeof acc?.displayName === "string" ? acc.displayName.trim() : "";
        const customIsDisplay = Boolean(custom && disp && custom.toLowerCase() === disp.toLowerCase());
        if (custom && !customIsDisplay && !custom.includes("@")) {
            label = sanitizeTitleTextForPrivacy(custom, privacyHidePaths, allDisplayNames).trim();
        }
        if (!label || label.includes("@")) {
            label = fallbackLabel;
        }
    } else {
        label = acc?.customLabel || acc?.displayName || acc?.email || fallbackLabel;
    }
    const nextTitle = `${baseName} — ${label}${wslBadge}`;
    if (_lastMainWindowTitle !== nextTitle) {
        _lastMainWindowTitle = nextTitle;
        _mainWin.setTitle(nextTitle);
    }
}

function isWebContentsVisible(wc) {
    if (!wc || wc.isDestroyed?.()) return false;
    if (!hasMainWindow()) return true;
    if (_pickerView && wc === _pickerView.webContents) {
        return _viewMode === "picker";
    }
    const accountId = getAccountIdForWebContents(wc);
    if (!accountId) return true;
    if (_viewMode === "tab" && _activeAccountId === accountId) return true;
    const tab = _tabs.get(accountId);
    if (tab && !tab.destroyed && !tab.bgRestore && _pendingActivationAccountId === accountId) {
        return true;
    }
    if (tab && !tab.destroyed && !_activeAccountId && !tab.activatedOnce && !tab.bgRestore && (!_pendingActivationAccountId || _pendingActivationAccountId === accountId)) {
        return true;
    }
    return false;
}

function notifyTabVisibility(wc, visible, force = false, extraDetail = null) {
    if (!wc || wc.isDestroyed?.()) return false;
    const vis = Boolean(visible);
    if (!force && !extraDetail && _lastVisibilityByWc.get(wc) === vis) return false;
    _lastVisibilityByWc.set(wc, vis);
    const detail = { visible: vis };
    if (vis) {
        const epochs = getSharedFxEpochs();
        if (!extraDetail?.postShow) {
            detail.parallax = (_lastCommittedParallaxNorm && Number.isFinite(_lastCommittedParallaxNorm.nx) && Number.isFinite(_lastCommittedParallaxNorm.ny))
                ? { nx: _lastCommittedParallaxNorm.nx, ny: _lastCommittedParallaxNorm.ny }
                : computeHostCursorNorm();
        }
        detail.videoEpochMs = epochs.videoEpochMs;
        detail.weatherEpochMs = epochs.weatherEpochMs;
    }
    if (extraDetail && typeof extraDetail === "object") {
        Object.assign(detail, extraDetail);
    }
    try {
        const payload = JSON.stringify(detail);
        wc.executeJavaScript(
            `try{window.dispatchEvent(new CustomEvent("agy-tab-visibility",{detail:${payload}}));}catch{}`,
            true
        ).catch(() => {});
        return true;
    } catch {}
    return false;
}

function notifyViewReveal(wc, detail = {}) {
    if (!wc || wc.isDestroyed?.()) return false;
    try {
        const payload = JSON.stringify(detail && typeof detail === "object" ? detail : {});
        const res = wc.executeJavaScript?.(
            `try{window.dispatchEvent(new CustomEvent("agy-reveal",{detail:${payload}}));}catch{}`,
            true
        );
        if (res && typeof res.catch === "function") res.catch(() => {});
        return true;
    } catch {}
    return false;
}

function hideBrowserViewsNotOwnedBy(activeWcId) {
    let hasVisibleOwned = false;
    try {
        const wcvBrowserRegistry = getWcvRegistryDep();
        if (!wcvBrowserRegistry || !wcvBrowserRegistry.entries) return false;
        for (const entry of wcvBrowserRegistry.entries.values()) {
            if (!entry || entry.parentWindow !== _mainWin || !entry.view) continue;
            const owned = activeWcId !== null && entry.hubSender?.id === activeWcId;
            if (!owned && entry.visible) {
                entry._agyHiddenByTabSwitch = true;
                entry.view.setVisible?.(false);
            } else if (owned && entry.visible) {
                if (entry._agyHiddenByTabSwitch) {
                    entry._agyHiddenByTabSwitch = false;
                    entry.view.setVisible?.(true);
                }
                hasVisibleOwned = true;
            }
        }
    } catch {}
    return hasVisibleOwned;
}

function getShellServerBaseUrl() {
    const wp = getWallpaperDep();
    const port = wp.getLocalServerPort?.() || 0;
    return port > 0 ? `http://127.0.0.1:${port}` : "";
}

async function waitForWallpaperServerPort(maxWaitMs = 5000) {
    const wp = getWallpaperDep();
    wp.ensureLocalServer?.();
    const deadline = Date.now() + maxWaitMs;
    while (Date.now() < deadline) {
        const port = wp.getLocalServerPort?.() || 0;
        if (port > 0) return port;
        await new Promise((r) => setTimeout(r, 10));
    }
    return wp.getLocalServerPort?.() || 0;
}

function isAccountIsolated(accountId) {
    const id = String(accountId || "").trim().toLowerCase() || "default";
    if (id !== "default") return true;
    try {
        const acc = getAccountsDep().getRawAccountById?.("default") ?? getAccountsDep().getAccountById?.("default");
        if (acc && typeof acc.isolated === "boolean") return acc.isolated;
        if (acc && typeof acc.isolationMode === "string") return acc.isolationMode !== "native";
    } catch {}
    try {
        const pathsMod = getPathsDep();
        if (typeof pathsMod.isDefaultProfileIsolated === "function") {
            return Boolean(pathsMod.isDefaultProfileIsolated());
        }
    } catch {}
    return false;
}

function getPartitionForAccount(accountId) {
    const id = String(accountId || "").trim().toLowerCase() || "default";
    if (!isAccountIsolated(id)) return undefined;
    return `persist:agy_${id}`;
}

const _displayMediaSessions = new WeakSet();

function isTrustedAudioCaptureWebContents(wc) {
    if (!wc || wc.isDestroyed?.()) return false;
    if (wc.hostWebContents && wc.hostWebContents !== wc) return false;
    let urlStr = "";
    try { urlStr = String(wc.getURL?.() || ""); } catch {}
    if (urlStr && !/^(?:https?:\/\/127\.0\.0\.1(?::\d+)?(?:\/|$)|vscode-file:\/\/|file:\/\/|about:blank)/i.test(urlStr)) {
        return false;
    }
    if (_pickerView && !_pickerView.webContents?.isDestroyed?.() && _pickerView.webContents === wc) {
        return _viewMode === "picker";
    }
    if (_viewMode === "tab" && _activeAccountId) {
        const activeTab = _tabs.get(_activeAccountId);
        if (activeTab && !activeTab.destroyed && activeTab.view?.webContents === wc) {
            return true;
        }
    }
    if (getUtilsDep().isSingleHubWebContents?.(wc)) {
        return true;
    }
    return false;
}

function syncActiveAudioCaptureOwner() {
    const owner = _viewMode === "picker" ? "__picker__" : (_activeAccountId || "");
    const sendOwner = (wc, allowed) => {
        if (!wc || wc.isDestroyed?.()) return;
        const allowBool = Boolean(allowed);
        if (_lastAudioAllowedByWc.get(wc) === allowBool) return;
        _lastAudioAllowedByWc.set(wc, allowBool);
        try {
            wc.executeJavaScript(
                `try{window.dispatchEvent(new CustomEvent("agy-audio-capture-owner",{detail:{allowed:${allowBool},owner:${JSON.stringify(owner)}}}));}catch{}`,
                true
            ).catch(() => {});
        } catch {}
    };
    if (_viewMode !== "picker" && _pickerView && !_pickerView.webContents?.isDestroyed?.()) {
        sendOwner(_pickerView.webContents, false);
    }
    for (const [id, tab] of _tabs.entries()) {
        if (!tab || tab.destroyed || !tab.view?.webContents) continue;
        if (!(_viewMode === "tab" && id === _activeAccountId)) {
            sendOwner(tab.view.webContents, false);
        }
    }
    if (_viewMode === "picker" && _pickerView && !_pickerView.webContents?.isDestroyed?.()) {
        sendOwner(_pickerView.webContents, true);
    } else if (_viewMode === "tab" && _activeAccountId) {
        const activeTab = _tabs.get(_activeAccountId);
        if (activeTab && !activeTab.destroyed && activeTab.view?.webContents) {
            sendOwner(activeTab.view.webContents, true);
        }
    }
}

function attachDisplayMediaLoopbackHandler(ses) {
    if (!ses || typeof ses.setDisplayMediaRequestHandler !== "function" || _displayMediaSessions.has(ses)) {
        return false;
    }
    _displayMediaSessions.add(ses);
    try {
        ses.setDisplayMediaRequestHandler((request, callback) => {
            if (typeof callback !== "function") return;
            const frameWc = (request?.frame && webContents && typeof webContents.fromFrame === "function")
                ? webContents.fromFrame(request.frame)
                : null;
            const reqWc = request?.webContents || request?.frame?.webContents || frameWc || null;
            if (!isTrustedAudioCaptureWebContents(reqWc)) {
                try { callback({}); } catch {}
                return;
            }
            const finishWithScreen = () => {
                if (desktopCapturer && typeof desktopCapturer.getSources === "function") {
                    desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 0, height: 0 } })
                        .then((sources) => {
                            const src = Array.isArray(sources) && sources[0] ? sources[0] : null;
                            if (src) {
                                callback({ video: src, audio: "loopback" });
                            } else if (request && request.videoRequested === false) {
                                callback({ audio: "loopback" });
                            } else {
                                callback({});
                            }
                        })
                        .catch(() => { try { callback({}); } catch {} });
                } else if (request && request.videoRequested === false) {
                    callback({ audio: "loopback" });
                } else {
                    callback({});
                }
            };
            finishWithScreen();
        });
        return true;
    } catch {
        return false;
    }
}

function configureAccountSession(accountId) {
    const partition = getPartitionForAccount(accountId);
    const ses = partition ? session.fromPartition(partition) : session.defaultSession;
    getLsDep().setupLocalCertTrustForSession(ses);
    getCustomSchemeDep().registerCustomSchemeHandlersForSession(ses);
    try {
        getWallpaperDep().attachWallpaperCspToSession?.(ses);
    } catch {}
    attachDisplayMediaLoopbackHandler(ses);
    return ses;
}

const ISOLATED_PROXY_BYPASS_RULES = "localhost,127.0.0.1,::1,[::1],<local>";
const _proxiedSessions = new WeakSet();
const _sessionProxyAuth = new WeakMap();
const _registeredLoginApps = new WeakSet();

function resolveAppIconPath() {
    try {
        const hostIcon = getUtilsDep()?.getAppIconPath?.();
        if (typeof hostIcon === "string" && hostIcon && fs.existsSync(hostIcon)) {
            return hostIcon;
        }
    } catch {}
    const fallbackPng = path.join(__dirname, "..", "..", "..", "icon.png");
    const iconFile = process.platform === "win32" ? "icon.ico" : "icon.png";
    const candidates = [
        path.join(__dirname, "..", "..", "..", iconFile),
        fallbackPng,
        path.join(__dirname, "..", iconFile),
        path.join(__dirname, "..", "icon.png"),
    ];
    for (const p of candidates) {
        try {
            if (process.platform === "win32") {
                const unpacked = p.replace(/([\\/])app\.asar([\\/])/, "$1app.asar.unpacked$2");
                if (unpacked !== p && fs.existsSync(unpacked)) return unpacked;
            }
            if (fs.existsSync(p)) return p;
        } catch {}
    }
    return fallbackPng;
}

function resolvePreloadPath() {
    const candidates = [
        path.join(__dirname, "..", "..", "preload.js"),
        path.join(__dirname, "preload.js"),
    ];
    for (const p of candidates) {
        try {
            if (fs.existsSync(p)) return p;
        } catch {}
    }
    return candidates[0];
}

function handleSessionProxyLogin(event, webContents, _details, authInfo, callback) {
    if (!authInfo?.isProxy || !webContents || typeof callback !== "function") return false;
    const ses = webContents.session;
    const entry = ses ? _sessionProxyAuth.get(ses) : null;
    if (!entry || !entry.proxy) return false;
    const { proxy } = entry;
    if (!proxy.username && !proxy.password) return false;

    const reqHost = String(authInfo.host || "").toLowerCase().replace(/^\[|\]$/g, "");
    const proxyHost = String(proxy.host || "").toLowerCase().replace(/^\[|\]$/g, "");
    if (reqHost && proxyHost && reqHost !== proxyHost) return false;

    const reqPort = Number(authInfo.port || 0);
    const proxyPort = Number(proxy.port || 0);
    if (reqPort > 0 && proxyPort > 0 && reqPort !== proxyPort) return false;

    const challengeKey = `${reqHost}:${reqPort}`;
    if (entry.challengeKey !== challengeKey) {
        entry.challengeKey = challengeKey;
        entry.attempts = 0;
    }
    if (entry.attempts >= 2) return false;
    entry.attempts += 1;
    event?.preventDefault?.();
    callback(String(proxy.username || ""), String(proxy.password || ""));
    return true;
}

function ensureProxyAuthHandler(targetApp = app) {
    if (!targetApp || typeof targetApp.on !== "function") return;
    if (_registeredLoginApps.has(targetApp)) return;
    _registeredLoginApps.add(targetApp);
    targetApp.on("login", (event, webContents, details, authInfo, callback) => {
        try {
            handleSessionProxyLogin(event, webContents, details, authInfo, callback);
        } catch {}
    });
}

/**
 * Forwards the user's configured OS / env / PAC / external unlocker proxy port
 * to isolated WebContentsView sessions (keeping loopback LS traffic direct).
 * Chromium's native defaultSession is left untouched in system mode.
 */
async function applyAccountSessionProxy(ses, accountId, opts = {}) {
    if (!ses || typeof ses.setProxy !== "function") return null;
    ensureProxyAuthHandler();
    const isolated = isAccountIsolated(accountId) && ses !== session?.defaultSession;
    const pf = getProxyForwardingDep();
    if (!isolated) {
        _sessionProxyAuth.delete(ses);
        _lastAppliedProxySig.delete(ses);
        if (_proxiedSessions.has(ses)) {
            try {
                await ses.setProxy({ mode: "system" });
                _proxiedSessions.delete(ses);
            } catch {}
        }
        if (!opts.skipLsProxySync) {
            try {
                const syncDefaultLs = (p) => {
                    if (p && p.url) {
                        void Promise.resolve(getLsDep()?.syncProfileProxyIfNeeded?.(accountId, p, {
                            forceOnChange: Boolean(opts.force),
                        })).catch(() => {});
                    }
                };
                if (opts && "resolvedProxy" in opts) {
                    syncDefaultLs(opts.resolvedProxy);
                } else if (pf && typeof pf.resolveExternalProxy === "function") {
                    void Promise.resolve(pf.resolveExternalProxy(opts)).then(syncDefaultLs).catch(() => {});
                }
            } catch {}
        }
        return null;
    }
    let proxy = null;
    if (opts && "resolvedProxy" in opts) {
        proxy = opts.resolvedProxy || null;
    } else {
        try {
            proxy = (await pf?.resolveExternalProxy?.(opts)) || null;
        } catch {}
    }
    try {
        if (proxy && proxy.url) {
            const safeRuleUrl = proxy.protocol && proxy.hostPort
                ? `${proxy.protocol}://${proxy.hostPort}`
                : proxy.url;
            const proxySig = `${safeRuleUrl}\0${proxy.username || ""}\0${proxy.password || ""}`;
            if (!opts.force && _lastAppliedProxySig.get(ses) === proxySig && _proxiedSessions.has(ses)) {
                return proxy;
            }
            if (proxy.username || proxy.password) {
                _sessionProxyAuth.set(ses, { proxy, challengeKey: "", attempts: 0 });
            } else {
                _sessionProxyAuth.delete(ses);
            }
            await ses.setProxy({ proxyRules: safeRuleUrl, proxyBypassRules: ISOLATED_PROXY_BYPASS_RULES });
            _proxiedSessions.add(ses);
            _lastAppliedProxySig.set(ses, proxySig);
        } else {
            _sessionProxyAuth.delete(ses);
            _lastAppliedProxySig.delete(ses);
            if (_proxiedSessions.has(ses)) {
                await ses.setProxy({ mode: "system" });
                _proxiedSessions.delete(ses);
            }
        }
    } catch (err) {
        console.warn(`[TabManager] setProxy failed for [${accountId}]: ${err?.message || err}`);
    }
    if (proxy && proxy.url && !opts.skipLsProxySync) {
        try {
            void Promise.resolve(getLsDep()?.syncProfileProxyIfNeeded?.(accountId, proxy, {
                forceOnChange: Boolean(opts.force),
            })).catch(() => {});
        } catch {}
    }
    return proxy;
}

async function refreshAccountSessionProxy(accountId) {
    const id = String(accountId || "").trim().toLowerCase() || "default";
    const tab = _tabs.get(id);
    if (tab && !tab.destroyed && tab.session) {
        tab._lastProxySyncTs = Date.now();
        return applyAccountSessionProxy(tab.session, id, { force: true });
    }
    if (id === "default" && session?.defaultSession && _proxiedSessions.has(session.defaultSession)) {
        try {
            await session.defaultSession.setProxy({ mode: "system" });
            _proxiedSessions.delete(session.defaultSession);
        } catch {}
    }
    return null;
}

async function syncAllTabProxies(force = false) {
    const pf = getProxyForwardingDep();
    const entries = [..._tabs.entries()].filter(
        ([, t]) => t && !t.destroyed && t.session
    );
    if (force && pf && typeof pf.resetProxyCache === "function") {
        pf.resetProxyCache();
    }
    let jobs;
    const hasIsoTab = entries.some(([id]) => isAccountIsolated(id));
    if ((hasIsoTab || process.platform === "win32") && pf && typeof pf.resolveExternalProxy === "function") {
        let resolvedProxy = null;
        try {
            resolvedProxy = (await pf.resolveExternalProxy({ force })) || null;
        } catch {}
        jobs = entries.map(([id, t]) => {
            t._lastProxySyncTs = Date.now();
            return applyAccountSessionProxy(t.session, id, { resolvedProxy, force: Boolean(force) });
        });
        if (resolvedProxy && entries.every(([id]) => !isAccountIsolated(id))) {
            for (const [id] of entries) {
                try {
                    void Promise.resolve(getLsDep()?.syncProfileProxyIfNeeded?.(id, resolvedProxy, {
                        forceOnChange: Boolean(force),
                    })).catch(() => {});
                } catch {}
            }
        }
    } else {
        jobs = entries.map(([id, t]) => applyAccountSessionProxy(t.session, id, { force }));
    }
    if (session?.defaultSession && _proxiedSessions.has(session.defaultSession)) {
        jobs.push(
            Promise.resolve(session.defaultSession.setProxy({ mode: "system" }))
                .then(() => { _proxiedSessions.delete(session.defaultSession); })
                .catch(() => {})
        );
    }
    await Promise.all(jobs);
}

async function createMainTabWindow(storageManager, options = {}) {
    if (hasMainWindow()) {
        if (_mainWin.isMinimized()) _mainWin.restore();
        _mainWin.show();
        _mainWin.focus();
        return _mainWin;
    }
    if (_creatingWindowPromise) {
        return _creatingWindowPromise;
    }
    _creatingWindowPromise = _createMainTabWindowImpl(storageManager, options)
        .finally(() => { _creatingWindowPromise = null; });
    return _creatingWindowPromise;
}

async function _createMainTabWindowImpl(storageManager, options = {}) {
    if (hasMainWindow()) {
        if (_mainWin.isMinimized()) _mainWin.restore();
        _mainWin.show();
        _mainWin.focus();
        return _mainWin;
    }

    _isQuitting = false;
    _sessionPersistFrozen = false;
    _pendingRestoreIds.clear();
    _restoringOrderRank = null;
    _lastSavedSessionSig = "";
    _storageManager = storageManager || _storageManager;
    if (_storageManager && _cachedTabUserZoomLevel === null) {
        void Promise.resolve(_storageManager.getItems()).then((items) => {
            const z = parseFloat(items?.zoomLevel);
            if (!Number.isNaN(z)) _cachedTabUserZoomLevel = z;
        }).catch(() => {});
    }
    const wpPort = await waitForWallpaperServerPort();
    const shellBase = `http://127.0.0.1:${wpPort}`;

    const initialWindowState = getWindowStateDep().resolveInitialWindowState({
        state: options?.initialState,
    });
    const curtainColor = resolveCurtainColor() || getUtilsDep().getHubCurtainColor();
    _lastCurtainColor = curtainColor;
    const wslBadge = getWslDep().getActiveWslDistro?.() ? ` (WSL: ${getWslDep().getActiveWslDistro()})` : "";

    const baseWin = new BaseWindow({
        ...(initialWindowState.x !== undefined && initialWindowState.y !== undefined
            ? { x: initialWindowState.x, y: initialWindowState.y }
            : {}),
        width: initialWindowState.width,
        height: initialWindowState.height,
        ...(initialWindowState.isFullScreen ? { fullscreen: true } : {}),
        minWidth: getWindowStateDep().MIN_WINDOW_WIDTH,
        minHeight: getWindowStateDep().MIN_WINDOW_HEIGHT,
        title: app.getName() + wslBadge,
        icon: resolveAppIconPath(),
        titleBarStyle: "hidden",
        titleBarOverlay: getUtilsDep().isMacOS()
            ? false
            : {
                color: "#00000000",
                symbolColor: resolveOverlaySymbolColor(),
                height: _tabBarVisible ? _tabBarHeight : 32,
            },
        backgroundColor: curtainColor,
        show: options?.show === true,
        trafficLightPosition: { x: 12, y: 12 },
    });

    _mainWin = baseWin;
    _mainWinRevealed = options?.show === true;
    _pickerEverRevealed = false;
    _pickerUrlLoaded = false;
    _pickerUrl = "";
    _curtainShowingSplash = false;
    if (_mainWinRevealTimer) { clearTimeout(_mainWinRevealTimer); _mainWinRevealTimer = null; }
    if (_mainWinTabGraceTimer) { clearTimeout(_mainWinTabGraceTimer); _mainWinTabGraceTimer = null; }
    if (_pickerIdlePrewarmTimer) { clearTimeout(_pickerIdlePrewarmTimer); _pickerIdlePrewarmTimer = null; }
    if (typeof _unsubUiReady === "function") { try { _unsubUiReady(); } catch {} _unsubUiReady = null; }

    const initialAccountId = typeof options?.initialAccountId === "string" ? options.initialAccountId.trim() : "";
    const wpShellToken = getWallpaperDep().getShellServerToken?.() || getWallpaperDep().getLocalServerToken?.() || "";
    const tokenQs = wpShellToken ? `?t=${encodeURIComponent(wpShellToken)}` : "";

    // Background curtain below tabBar (displays zero-JS pure-CSS /shell/splash during cold tab startup)
    _curtainView = new WebContentsView({
        webPreferences: { sandbox: true, javascript: false },
    });
    _curtainView.setBackgroundColor(curtainColor);
    const wantBootSplash = Boolean(initialAccountId && wpPort > 0);
    if (wantBootSplash) {
        _curtainShowingSplash = true;
    } else {
        void Promise.resolve(_curtainView.webContents.loadURL(getUtilsDep().buildHubCurtainDataUrl(curtainColor))).catch(() => {});
    }

    // Account Picker WebContentsView
    _pickerView = new WebContentsView({
        webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true,
            devTools: getDebugConsoleDep().isDebugConsoleEnabled(),
            transparent: true,
            partition: "agy_shell",
        },
    });
    _pickerView.setBackgroundColor(curtainColor);
    try { _pickerView.webContents?.setZoomFactor?.(_uiScaleFactor); } catch {}
    _pickerView.webContents?.on?.("dom-ready", () => {
        try { _pickerView?.webContents?.setZoomFactor?.(_uiScaleFactor); } catch {}
    });
    attachDisplayMediaLoopbackHandler(_pickerView.webContents?.session);
    _pickerView.webContents.setWindowOpenHandler((details) => {
        void getExternalUrlDep().openExternalSafely(details.url, "unconfirmed");
        return { action: "deny" };
    });

    // Top Tab Bar WebContentsView
    _tabBarView = new WebContentsView({
        webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true,
            devTools: getDebugConsoleDep().isDebugConsoleEnabled(),
            transparent: false,
            partition: "agy_shell",
        },
    });
    _tabBarView.setBackgroundColor(curtainColor);
    try { _tabBarView.webContents?.setZoomFactor?.(_uiScaleFactor); } catch {}
    _tabBarView.webContents?.on?.("dom-ready", () => {
        try { _tabBarView?.webContents?.setZoomFactor?.(_uiScaleFactor); } catch {}
    });
    _tabBarView.webContents.setWindowOpenHandler(() => ({ action: "deny" }));

    _mainWinReadyState = {
        tabbar: !_tabBarVisible,
        picker: Boolean(initialAccountId),
        splash: !(initialAccountId && wpPort > 0),
        initialAccountId,
        initialTabReady: false,
    };

    const revealMainWindow = (reason = "ready") => {
        if (_mainWinRevealed || !hasMainWindow() || _mainWin !== baseWin) return false;
        _mainWinRevealed = true;
        if (_mainWinRevealTimer) {
            clearTimeout(_mainWinRevealTimer);
            _mainWinRevealTimer = null;
        }
        if (_mainWinTabGraceTimer) {
            clearTimeout(_mainWinTabGraceTimer);
            _mainWinTabGraceTimer = null;
        }
        try {
            if (initialWindowState.isFullScreen) {
                if (!baseWin.isFullScreen?.()) baseWin.setFullScreen?.(true);
            } else if (initialWindowState.isMaximized) {
                baseWin.maximize?.();
            }
        } catch {}
        syncAllViewBounds();
        try {
            if (options?.inactive) baseWin.showInactive?.();
            else baseWin.show?.();
        } catch {}
        _mainWindowFocused = !options?.inactive;
        broadcastHostWindowFocus(_mainWindowFocused);
        if (_tabBarVisible && _tabBarView && !_tabBarView.webContents?.isDestroyed?.()) {
            notifyViewReveal(_tabBarView.webContents, { cold: true, view: "tabbar", reason });
        }
        if (_viewMode === "picker" && _pickerView && !_pickerView.webContents?.isDestroyed?.()) {
            _pickerEverRevealed = true;
            notifyViewReveal(_pickerView.webContents, { cold: true, view: "picker", reason });
        } else if (_viewMode === "tab" && _activeAccountId) {
            const activeTab = _tabs.get(_activeAccountId);
            if (activeTab && !activeTab.destroyed && activeTab.view?.webContents) {
                if (activeTab.uiReady || reason === "fallback-timeout") {
                    activeTab.everRevealed = true;
                    notifyViewReveal(activeTab.view.webContents, { cold: true, view: "tab", accountId: _activeAccountId, reason });
                }
            }
        }
        return true;
    };
    const maybeRevealMainWindow = (source = "ready") => {
        if (_mainWinRevealed || !hasMainWindow() || _mainWin !== baseWin) return false;
        const tabbarOk = !_tabBarVisible || _mainWinReadyState.tabbar;
        if (!_mainWinReadyState.initialAccountId) {
            if (tabbarOk && _mainWinReadyState.picker) {
                return revealMainWindow(source);
            }
            return false;
        }
        // With pure-CSS /shell/splash in _curtainView, show BaseWindow immediately once TabBar AND splash are ready
        // (zero 1050ms dark delay and zero black void while initial LS/account finishes booting).
        if (tabbarOk && _mainWinReadyState.splash) {
            return revealMainWindow(source);
        }
        return false;
    };
    if (wantBootSplash && _curtainView && !_curtainView.webContents?.isDestroyed?.()) {
        let splashFallbackTimer = null;
        const markSplashReady = (reason) => {
            if (splashFallbackTimer) {
                clearTimeout(splashFallbackTimer);
                splashFallbackTimer = null;
            }
            if (!_mainWinReadyState.splash) {
                _mainWinReadyState.splash = true;
                maybeRevealMainWindow(reason);
            }
        };
        _curtainView.webContents.once?.("did-finish-load", () => markSplashReady("splash-did-finish-load"));
        splashFallbackTimer = setTimeout(() => markSplashReady("splash-fallback"), 180);
        splashFallbackTimer.unref?.();
        const sb = getContentBounds();
        const splashSizeParams = (sb.width >= 320 && sb.bodyH >= 240)
            ? `${tokenQs ? "&" : "?"}w=${Math.round(sb.width)}&h=${Math.round(sb.bodyH)}`
            : "";
        void Promise.resolve(_curtainView.webContents.loadURL(`${shellBase}/shell/splash${tokenQs}${splashSizeParams}`))
            .catch(() => {})
            .finally(() => markSplashReady("splash-load-settled"));
    }
    _mainWinRevealFn = revealMainWindow;
    _mainWinMaybeRevealFn = maybeRevealMainWindow;

    _unsubUiReady = bootstrap.on("ui-ready", (ev) => {
        if (!ev || typeof ev !== "object" || !hasMainWindow() || _mainWin !== baseWin) return;
        const v = ev.view;
        if (v === "tabbar") {
            _mainWinReadyState.tabbar = true;
            maybeRevealMainWindow("tabbar-ui-ready");
        } else if (v === "picker") {
            _mainWinReadyState.picker = true;
            maybeRevealMainWindow("picker-ui-ready");
        } else if (v === "tab") {
            const prof = String(ev.profile || "").trim().toLowerCase();
            if (prof) {
                const targetTab = _tabs.get(prof);
                if (targetTab && !targetTab.destroyed) {
                    const isDomConfirmed = ev.domReady !== false && !String(ev.reason || "").startsWith("timeout");
                    targetTab.uiReady = true;
                    if (isDomConfirmed) {
                        targetTab.domReady = true;
                        if (targetTab._bgWarmupTimer) {
                            clearTimeout(targetTab._bgWarmupTimer);
                            targetTab._bgWarmupTimer = null;
                        }
                        if ((_viewMode !== "tab" || _activeAccountId !== prof) && targetTab.view?.webContents) {
                            syncViewBackgroundThrottling(targetTab.view.webContents, true);
                        }
                        if (typeof targetTab._onUiReady === "function") {
                            const cb = targetTab._onUiReady;
                            targetTab._onUiReady = null;
                            try { cb("ui-ready"); } catch {}
                        }
                    }
                    if (_mainWinRevealed && _viewMode === "tab" && _activeAccountId === prof && !targetTab.everRevealed && targetTab.view?.webContents) {
                        targetTab.everRevealed = true;
                        notifyViewReveal(targetTab.view.webContents, { cold: true, firstReveal: true, view: "tab", accountId: prof, reason: "tab-ui-ready" });
                    }
                }
                if (_mainWinReadyState.initialAccountId && prof === _mainWinReadyState.initialAccountId) {
                    _mainWinReadyState.initialTabReady = true;
                    maybeRevealMainWindow("initial-tab-ui-ready");
                    schedulePickerIdlePrewarm();
                }
            }
        }
    });
    baseWin.once?.("ready-to-show", () => {
        maybeRevealMainWindow("ready-to-show");
    });
    if (!_mainWinRevealed) {
        const fallbackMs = Number.isFinite(Number(options?.revealFallbackMs))
            ? Math.max(0, Number(options.revealFallbackMs))
            : WINDOW_REVEAL_FALLBACK_MS;
        _mainWinRevealTimer = setTimeout(() => {
            _mainWinRevealTimer = null;
            revealMainWindow("fallback-timeout");
        }, fallbackMs);
        _mainWinRevealTimer.unref?.();
    }

    baseWin.contentView.addChildView(_curtainView);
    if (initialAccountId) {
        setViewVisibleIfChanged(_pickerView, false);
        syncViewBackgroundThrottling(_pickerView.webContents, true);
    }
    baseWin.contentView.addChildView(_pickerView);
    baseWin.contentView.addChildView(_tabBarView);

    // Expose webContents getter & loadURL on BaseWindow for legacy helpers
    Object.defineProperty(baseWin, "webContents", {
        get: () => {
            if (_viewMode === "tab" && _activeAccountId) {
                const wc = getTabWebContents(_activeAccountId);
                if (wc) return wc;
            }
            const pickerWc = _pickerView?.webContents;
            return pickerWc && !pickerWc.isDestroyed?.() ? pickerWc : undefined;
        },
        configurable: true,
    });
    baseWin.loadURL = (targetUrl, loadOpts) => {
        const wc = baseWin.webContents;
        return wc && !wc.isDestroyed?.() ? wc.loadURL(targetUrl, loadOpts) : Promise.resolve();
    };

    getUtilsDep().registerTabHostWindow(baseWin, {
        initialView: _pickerView,
        curtainView: _curtainView,
        setCurtainVisible: setCurtainViewVisible,
        skipHostFocusBroadcast: true,
        curtainColor,
        tabBarHeight: _tabBarVisible ? _tabBarHeight : 0,
    });
    getUtilsDep().registerWindowWebContents(baseWin, _pickerView.webContents);
    getUtilsDep().registerWindowWebContents(baseWin, _tabBarView.webContents);
    attachPrivacyInputSync(_pickerView.webContents);
    attachPrivacyInputSync(_tabBarView.webContents);

    syncAllViewBounds();

    _mainWindowFocused = !_mainWinRevealed
        ? (!options?.inactive)
        : (typeof baseWin.isFocused === "function" ? Boolean(baseWin.isFocused()) : true);
    let lastFocusProxySyncTs = 0;
    const onResize = () => syncAllViewBounds();
    const onFocusSyncProxy = () => {
        _mainWindowFocused = true;
        flushActiveTabDwellTime(_viewMode === "tab" ? _activeAccountId : "");
        broadcastHostWindowFocus(true);
        const nowFocusTs = Date.now();
        if (!_isQuitting && _tabs.size > 0 && (nowFocusTs - lastFocusProxySyncTs) >= 8000) {
            lastFocusProxySyncTs = nowFocusTs;
            void syncAllTabProxies(false);
        }
    };
    const onWindowBlurResetMod = () => {
        _mainWindowFocused = false;
        flushActiveTabDwellTime(null);
        broadcastHostWindowFocus(false);
        resetPrivacyModHeld();
    };
    const onWindowClose = () => {
        freezeAndPersistTabSession();
    };
    const hostContentView = baseWin.contentView;
    baseWin.on("resize", onResize);
    baseWin.on("focus", onFocusSyncProxy);
    baseWin.on("blur", onWindowBlurResetMod);
    baseWin.on("close", onWindowClose);
    const sendMaximizedToTabs = () => {
        if (baseWin.isDestroyed?.()) return;
        const maximized = baseWin.isMaximized?.() === true;
        for (const entry of _tabs.values()) {
            const wc = entry?.view?.webContents;
            if (wc && !wc.isDestroyed?.()) {
                try { wc.send?.("window:maximized-changed", maximized); } catch {}
            }
        }
    };
    baseWin.on("maximize", sendMaximizedToTabs);
    baseWin.on("unmaximize", sendMaximizedToTabs);
    baseWin.on("enter-full-screen", sendMaximizedToTabs);
    baseWin.on("leave-full-screen", sendMaximizedToTabs);
    hostContentView?.on?.("bounds-changed", onResize);
    let unsubAccountsTitle = null;
    try {
        if (typeof getAccountsDep().onAccountsChanged === "function") {
            unsubAccountsTitle = getAccountsDep().onAccountsChanged(() => {
                if (hasMainWindow()) updateWindowTitle();
            });
        }
    } catch {}
    if (_tabs.size > 0 || (session?.defaultSession && _proxiedSessions.has(session.defaultSession))) {
        void syncAllTabProxies(false);
    }
    if (!_proxyRefreshTimer) {
        _proxyRefreshTimer = setInterval(() => {
            if (!_isQuitting && _tabs.size > 0) {
                void syncAllTabProxies(false);
            }
        }, 30000);
        _proxyRefreshTimer.unref?.();
    }
    _detachResizeListeners = () => {
        try {
            if (typeof unsubAccountsTitle === "function") unsubAccountsTitle();
        } catch {}
        try {
            if (!baseWin.isDestroyed?.()) {
                baseWin.off?.("resize", onResize);
                baseWin.off?.("focus", onFocusSyncProxy);
                baseWin.off?.("blur", onWindowBlurResetMod);
                baseWin.off?.("close", onWindowClose);
                baseWin.off?.("maximize", sendMaximizedToTabs);
                baseWin.off?.("unmaximize", sendMaximizedToTabs);
                baseWin.off?.("enter-full-screen", sendMaximizedToTabs);
                baseWin.off?.("leave-full-screen", sendMaximizedToTabs);
                hostContentView?.off?.("bounds-changed", onResize);
            }
        } catch {}
    };

    if (_mainWinRevealed) {
        if (initialWindowState.isFullScreen) {
            if (!baseWin.isFullScreen?.()) baseWin.setFullScreen?.(true);
            syncAllViewBounds();
        } else if (initialWindowState.isMaximized) {
            baseWin.maximize?.();
            syncAllViewBounds();
        }
    }

    if (options?.persistBounds !== false) {
        getWindowStateDep().trackWindowState(baseWin, initialWindowState);
    }

    getKeybindingsDep().registerKeybindings(baseWin, {
        createNewWindow: () => {
            showPicker();
        },
        onQuitRequested: () => {
            getUtilsDep().setShowQuitConfirmation(true);
            app.quit();
        },
    });

    baseWin.on("closed", () => {
        if (_mainWin === baseWin) {
            teardownAllViews({ isQuit: _isQuitting, keepMainWinRef: false });
        }
    });

    // Seed initial viewMode, activeAccountId, and restored tab order BEFORE loading tabbar/picker HTML
    // so frame 0 renders exact tabs & active state with zero placeholder ("Выберите аккаунт") flash!
    const rawInitialOpenIds = Array.isArray(options?.initialOpenIds) ? options.initialOpenIds : [];
    const seededOpenIds = [];
    for (const rawId of rawInitialOpenIds) {
        const norm = String(rawId || "").trim().toLowerCase();
        if (norm && !seededOpenIds.includes(norm)) seededOpenIds.push(norm);
    }
    if (initialAccountId && !seededOpenIds.includes(initialAccountId)) {
        seededOpenIds.unshift(initialAccountId);
    }
    if (seededOpenIds.length > 0) {
        _restoringOrderRank = new Map();
        seededOpenIds.forEach((id, idx) => _restoringOrderRank.set(id, idx));
        _pendingRestoreIds = new Set(seededOpenIds);
    }
    if (initialAccountId) {
        setViewVisibleIfChanged(_pickerView, false);
        setCurtainViewVisible(true);
        notifyTabVisibility(_pickerView.webContents, false);
        syncViewBackgroundThrottling(_pickerView.webContents, true);
        _viewMode = "tab";
        _activeAccountId = initialAccountId;
        flushActiveTabDwellTime(initialAccountId);
    } else {
        setCurtainViewVisible(false);
        syncViewBackgroundThrottling(_pickerView.webContents, false);
        _viewMode = "picker";
        _activeAccountId = "";
        flushActiveTabDwellTime("");
    }

    _pickerUrl = `${shellBase}/shell/picker${tokenQs}`;
    _tabBarView.webContents.on("did-finish-load", () => {
        try { _tabBarView?.webContents?.setZoomFactor?.(_uiScaleFactor); } catch {}
        broadcastHostWindowFocus(_mainWindowFocused, _tabBarView?.webContents);
        if (_privacyModHeld && isPrivacyModifierRevealEnabled()) {
            broadcastPrivacyModHeld(true, _tabBarView?.webContents);
        }
        if (!_mainWinReadyState.tabbar) {
            const tbFallback = setTimeout(() => {
                if (!_mainWinReadyState.tabbar) {
                    _mainWinReadyState.tabbar = true;
                    maybeRevealMainWindow("tabbar-did-finish-load");
                }
            }, 140);
            tbFallback.unref?.();
        }
    });
    void _tabBarView.webContents.loadURL(`${shellBase}/shell/tabbar${tokenQs}`).catch(() => {});
    if (!initialAccountId) {
        ensurePickerUrlLoaded();
    }

    _pickerView.webContents.on("did-finish-load", () => {
        try { _pickerView?.webContents?.setZoomFactor?.(_uiScaleFactor); } catch {}
        broadcastHostWindowFocus(_mainWindowFocused, _pickerView?.webContents);
        if (!_pickerView?.webContents?.isDestroyed?.()) {
            if (_viewMode !== "picker") {
                notifyTabVisibility(_pickerView.webContents, false, true);
            } else {
                // Re-sync FX Continuity Bus (live cursor parallax + shared epochs) & reveal after lazy /shell/picker load
                notifyTabVisibility(_pickerView.webContents, true, true);
                if (_mainWinRevealed) {
                    _pickerEverRevealed = true;
                    notifyViewReveal(_pickerView.webContents, { cold: true, firstReveal: true, view: "picker", reason: "picker-did-finish-load" });
                }
            }
        }
        if (_privacyModHeld && isPrivacyModifierRevealEnabled()) {
            broadcastPrivacyModHeld(true, _pickerView?.webContents);
        }
        if (!_mainWinReadyState.picker && !_mainWinReadyState.initialAccountId) {
            const pkFallback = setTimeout(() => {
                if (!_mainWinReadyState.picker) {
                    _mainWinReadyState.picker = true;
                    maybeRevealMainWindow("picker-did-finish-load");
                }
            }, 220);
            pkFallback.unref?.();
        }
    });
    updateWindowTitle();
    getAccountsDep().emitAccountsChanged("window-ready");
    return baseWin;
}

function getCurrentOccluderView(excludeView = null) {
    if (!hasMainWindow()) return null;
    if (_curtainShowingSplash && _curtainView && _curtainView !== excludeView && !_curtainView.webContents?.isDestroyed?.()) {
        return _curtainView;
    }
    if (_viewMode === "picker" && _pickerView && _pickerView !== excludeView && !_pickerView.webContents?.isDestroyed?.()) {
        return _pickerView;
    }
    if (_viewMode === "tab" && _activeAccountId) {
        const curTab = _tabs.get(_activeAccountId);
        if (curTab && !curTab.destroyed && curTab.view && curTab.view !== excludeView && !curTab.view.webContents?.isDestroyed?.()) {
            return curTab.view;
        }
    }
    return null;
}

function mountViewOccludedBehindCurrent(view, occluderView) {
    if (!view || !hasMainWindow() || !_mainWin.contentView) return false;
    cancelHiddenViewDetach(view);
    const cv = _mainWin.contentView;
    try {
        const children = Array.isArray(cv.children) ? cv.children : null;
        if (children && children.includes(view)) {
            _detachedHiddenViews.delete(view);
            return true;
        }
        const occIdx = (children && occluderView && occluderView !== view) ? children.indexOf(occluderView) : -1;
        const insertAt = occIdx >= 0 ? occIdx : null;
        insertChildViewBeforeTabBar(view, insertAt);
        _detachedHiddenViews.delete(view);
        return true;
    } catch {}
    return false;
}

function captureOutgoingParallaxNorm(occluderView) {
    const fallback = (_lastCommittedParallaxNorm && Number.isFinite(_lastCommittedParallaxNorm.nx) && Number.isFinite(_lastCommittedParallaxNorm.ny))
        ? { ..._lastCommittedParallaxNorm }
        : computeHostCursorNorm();
    const wc = occluderView?.webContents;
    if (!wc || wc.isDestroyed?.() || typeof wc.executeJavaScript !== "function" || occluderView === _curtainView) {
        _lastCommittedParallaxNorm = fallback;
        return Promise.resolve(fallback);
    }
    let tid = null;
    const guard = new Promise((r) => {
        tid = setTimeout(() => r(null), 48);
        tid.unref?.();
    });
    const probe = Promise.resolve(
        wc.executeJavaScript(
            `typeof window.__agyGetParallaxNorm === "function" ? window.__agyGetParallaxNorm() : null`,
            true
        )
    ).catch(() => null);
    return Promise.race([probe, guard]).then((res) => {
        if (tid) clearTimeout(tid);
        if (res && Number.isFinite(Number(res.nx)) && Number.isFinite(Number(res.ny))) {
            _lastCommittedParallaxNorm = {
                nx: Math.max(-1, Math.min(1, Number(res.nx))),
                ny: Math.max(-1, Math.min(1, Number(res.ny))),
            };
            return { ..._lastCommittedParallaxNorm };
        }
        _lastCommittedParallaxNorm = fallback;
        return fallback;
    });
}

function raiseViewAboveContent(view) {
    if (!view || !hasMainWindow() || !_mainWin.contentView) return;
    cancelHiddenViewDetach(view);
    const cv = _mainWin.contentView;
    const children = Array.isArray(cv.children) ? cv.children : null;
    // Never re-parent an already attached view (re-adding triggers a 5-frame/83ms DWM blank on Windows Electron).
    if (children && children.includes(view)) {
        _detachedHiddenViews.delete(view);
        return;
    }
    insertChildViewBeforeTabBar(view);
    _detachedHiddenViews.delete(view);
}

async function preSyncTargetViewBeforeShow(view, wc, maxWaitMs = 120) {
    if (!view || !wc || wc.isDestroyed?.() || typeof wc.executeJavaScript !== "function") {
        return false;
    }
    try {
        const occluder = getCurrentOccluderView(view);
        const wasDetached = _detachedHiddenViews.has(view);
        // Wait briefly for lazy-loaded Picker HTML to finish initial parse before running __agyPreSyncFrame
        if (view === _pickerView && typeof wc.isLoadingMainFrame === "function" && wc.isLoadingMainFrame()) {
            await new Promise((resolve) => {
                let done = false;
                const finish = () => {
                    if (done) return;
                    done = true;
                    clearTimeout(ltid);
                    try { wc.off?.("did-finish-load", finish); wc.off?.("dom-ready", finish); } catch {}
                    resolve();
                };
                const ltid = setTimeout(finish, 320);
                ltid.unref?.();
                wc.once?.("did-finish-load", finish);
                wc.once?.("dom-ready", finish);
            });
            if (!hasMainWindow() || wc.isDestroyed?.()) return false;
        }
        // Read exact rendered parallax pose from the outgoing visible view BEFORE switching (0.00px wallpaper jump!)
        const outgoingParallax = await captureOutgoingParallaxNorm(occluder);
        if (!hasMainWindow() || wc.isDestroyed?.()) return false;
        if (occluder) {
            mountViewOccludedBehindCurrent(view, occluder);
        } else {
            ensureChildViewAttached(view);
        }
        const { width, bodyH, barH } = getContentBounds();
        if (width > 0 && bodyH > 0) setViewBoundsIfChanged(view, { x: 0, y: barH, width, height: bodyH });
        syncViewBackgroundThrottling(wc, false);
        const cv = _mainWin.contentView;
        const children = Array.isArray(cv?.children) ? cv.children : null;
        const occIdx = (children && occluder && occluder !== view) ? children.indexOf(occluder) : -1;
        const viewIdx = children ? children.indexOf(view) : -1;
        const isBehindOccluder = Boolean(occluder && (occIdx < 0 || (viewIdx >= 0 && viewIdx < occIdx)));
        const canTransparentPrepaintAbove = Boolean(
            occluder &&
            !isBehindOccluder &&
            !getUtilsDep().isHubSurfaceTransparent?.(_mainWin)
        );
        if (isBehindOccluder) {
            setViewVisibleIfChanged(view, true);
        } else if (canTransparentPrepaintAbove) {
            // Snap exact outgoing parallax BEFORE exposing the higher-z view above occluder (eliminates 1-frame horizontal wallpaper twitch on non-primary tabs!)
            let poseTid = null;
            const poseGuard = new Promise((r) => {
                poseTid = setTimeout(r, 32);
                poseTid.unref?.();
            });
            const posePayload = JSON.stringify(outgoingParallax);
            await Promise.race([
                Promise.resolve(
                    wc.executeJavaScript(
                        `typeof window.__agySyncParallaxImmediate === "function" ? window.__agySyncParallaxImmediate(${posePayload}) : false`,
                        true
                    )
                ).catch(() => false),
                poseGuard,
            ]);
            if (poseTid) clearTimeout(poseTid);
            if (!hasMainWindow() || wc.isDestroyed?.()) return false;
            // View sits above occluder: pre-paint cleanly with transparent backing over live outgoing view (0 black frames!)
            try { view.setBackgroundColor?.("#00000000"); } catch {}
            setViewVisibleIfChanged(view, true);
        }
        // Wake visibility BEFORE __agyPreSyncFrame so deferred video/img media starts loading/decoding behind occluder
        notifyTabVisibility(wc, true, true, { tabSwitch: Boolean(occluder) });
        const epochs = getSharedFxEpochs();
        const fastWarm = Number(maxWaitMs) > 0 && Number(maxWaitMs) <= 140;
        const effBudgetMs = occluder
            ? Math.max(wasDetached ? 380 : 280, Number(maxWaitMs) || 280)
            : Math.min(80, Math.max(32, Number(maxWaitMs) || 48));
        const detail = {
            parallax: outgoingParallax,
            videoEpochMs: epochs.videoEpochMs,
            weatherEpochMs: epochs.weatherEpochMs,
            fromTabSwitch: Boolean(occluder),
            skipPrepaintWait: Boolean(isBehindOccluder),
            maxWaitMs: effBudgetMs,
            noWaitPaint: false,
            fastWarm,
            skipVideoWait: fastWarm,
            syncWidgets: true,
        };
        const payload = JSON.stringify(detail);
        let tid = null;
        const guard = new Promise((r) => {
            tid = setTimeout(() => r(false), effBudgetMs);
            tid.unref?.();
        });
        const p = Promise.resolve(
            wc.executeJavaScript(
                `typeof window.__agyPreSyncFrame === "function" ? window.__agyPreSyncFrame(${payload}) : false`,
                true
            )
        ).catch(() => false);
        let readyRes = false;
        try {
            readyRes = Boolean(await Promise.race([p, guard]));
        } finally {
            if (tid) clearTimeout(tid);
        }
        if (occluder && !_isQuitting && hasMainWindow() && !wc.isDestroyed?.() && typeof wc.capturePage === "function") {
            await confirmCompositorFrame(wc, Math.min(180, Math.max(80, Math.round(effBudgetMs * 0.65))));
        }
        if (
            canTransparentPrepaintAbove &&
            !_isQuitting &&
            hasMainWindow() &&
            !wc.isDestroyed?.() &&
            !getUtilsDep().isHubSurfaceTransparent?.(_mainWin)
        ) {
            try { view.setBackgroundColor?.(resolveCurtainColor()); } catch {}
        }
        return readyRes;
    } catch {
        return false;
    }
}

function showPicker() {
    if (!hasMainWindow()) return false;
    flushActiveTabDwellTime("");
    _pendingActivationSeq++;
    _pendingActivationAccountId = "__picker__";
    const prevTab = (_viewMode === "tab" && _activeAccountId) ? _tabs.get(_activeAccountId) : null;
    _viewMode = "picker";
    // Show Picker & align bounds FIRST before hiding the previous tab to prevent any 1-frame curtain flash (FOUC)
    if (_pickerView && !_pickerView.webContents?.isDestroyed?.()) {
        ensurePickerUrlLoaded();
        raiseViewAboveContent(_pickerView);
        syncAllViewBounds();
        syncViewBackgroundThrottling(_pickerView.webContents, false);
        if (hasMainWindow() && typeof _mainWin.isFocused === "function") {
            try { _mainWindowFocused = Boolean(_mainWin.isFocused()); } catch {}
        }
        broadcastHostWindowFocus(_mainWindowFocused, _pickerView.webContents);
        const pickerPreSyncedVis = _lastVisibilityByWc.get(_pickerView.webContents) === true;
        notifyTabVisibility(_pickerView.webContents, true, !pickerPreSyncedVis, pickerPreSyncedVis ? null : { tabSwitch: Boolean(prevTab) });
        setViewVisibleIfChanged(_pickerView, true);
        if (pickerPreSyncedVis) {
            notifyTabVisibility(_pickerView.webContents, true, true, { tabSwitch: Boolean(prevTab), postShow: true });
        }
        dismissBootSplashIfNeeded(false);
        ensureTabBarOnTop();
        if (!_mainWinRevealed && typeof _mainWinRevealFn === "function") {
            _mainWinRevealFn("show-picker");
        } else if (!_pickerEverRevealed) {
            _pickerEverRevealed = true;
            if (!pickerPreSyncedVis) {
                notifyViewReveal(_pickerView.webContents, { cold: true, firstReveal: true, view: "picker", reason: "show-picker" });
            }
        }
        getUtilsDep().setActiveHubViewForWindow(_mainWin, _pickerView, _tabBarVisible ? _tabBarHeight : 0);
        getUtilsDep().setHubSurfaceTransparent?.(_mainWin, false);
        try { _pickerView.webContents.focus(); } catch {}
    } else if (!_mainWinRevealed && typeof _mainWinRevealFn === "function") {
        _mainWinRevealFn("show-picker");
    }
    hideBrowserViewsNotOwnedBy(null);
    if (prevTab && !prevTab.destroyed && prevTab.view) {
        setViewVisibleIfChanged(prevTab.view, false);
        notifyTabVisibility(prevTab.view.webContents, false);
        syncViewBackgroundThrottling(prevTab.view.webContents, true);
        scheduleHiddenViewDetach(prevTab.view);
    }
    updateWindowTitle();
    syncActiveAudioCaptureOwner();
    persistTabSessionSnapshot();
    getAccountsDep().emitAccountsChanged("show-picker");
    return true;
}

async function showPickerSmooth() {
    if (!hasMainWindow()) return false;
    if (_viewMode !== "picker" && _pickerView && !_pickerView.webContents?.isDestroyed?.()) {
        const seqBefore = _pendingActivationSeq;
        const coldFirst = !_pickerEverRevealed;
        ensurePickerUrlLoaded();
        await preSyncTargetViewBeforeShow(_pickerView, _pickerView.webContents, coldFirst ? 360 : 220);
        if (_pendingActivationSeq !== seqBefore) {
            setViewVisibleIfChanged(_pickerView, false);
            return false;
        }
    }
    return showPicker();
}

function activateTabView(accountId, expectedSeq = null) {
    const tab = _tabs.get(accountId);
    if (!hasMainWindow() || !tab || tab.destroyed || !tab.view || tab.view.webContents?.isDestroyed?.()) {
        return false;
    }
    if (
        expectedSeq !== null &&
        _pendingActivationSeq !== expectedSeq &&
        _pendingActivationAccountId !== accountId
    ) {
        return false;
    }

    const prevActiveTab = (_viewMode === "tab" && _activeAccountId && _activeAccountId !== accountId) ? _tabs.get(_activeAccountId) : null;
    const fromPicker = _viewMode === "picker";
    _viewMode = "tab";
    _activeAccountId = accountId;
    _pendingActivationAccountId = accountId;
    flushActiveTabDwellTime(accountId);
    if (expectedSeq === null) {
        _pendingActivationSeq++;
    }
    const isFirstReveal = !tab.everRevealed;
    tab.activatedOnce = true;
    const canDispatchRevealNow = Boolean(tab.uiReady || tab.bgRestore);
    if (canDispatchRevealNow) tab.everRevealed = true;

    // Align bounds, wake throttling & sync parallax BEFORE revealing (zero re-parenting when already pre-painted behind occluder)
    raiseViewAboveContent(tab.view);
    const hasVisibleBrowser = hideBrowserViewsNotOwnedBy(tab.wcId ?? tab.view.webContents.id);
    syncAllViewBounds();
    syncViewBackgroundThrottling(tab.view.webContents, false);
    if (hasMainWindow() && typeof _mainWin.isFocused === "function") {
        try { _mainWindowFocused = Boolean(_mainWin.isFocused()); } catch {}
    }
    broadcastHostWindowFocus(_mainWindowFocused, tab.view.webContents);
    const tabPreSyncedVis = _lastVisibilityByWc.get(tab.view.webContents) === true;
    notifyTabVisibility(tab.view.webContents, true, !tabPreSyncedVis, tabPreSyncedVis ? null : { tabSwitch: Boolean(prevActiveTab || fromPicker) });
    if (!hasVisibleBrowser) {
        try { tab.view.setBackgroundColor?.(resolveCurtainColor()); } catch {}
    }
    setViewVisibleIfChanged(tab.view, true);
    if (tabPreSyncedVis) {
        // Pre-sync sent visibility while view was still hidden (document.hidden===true); re-notify AFTER setVisible(true) so deferred/detached account video playback starts reliably
        notifyTabVisibility(tab.view.webContents, true, true, { tabSwitch: Boolean(prevActiveTab || fromPicker), postShow: true });
    }
    dismissBootSplashIfNeeded(hasVisibleBrowser);
    ensureTabBarOnTop();
    getUtilsDep().setActiveHubViewForWindow(_mainWin, tab.view, _tabBarVisible ? _tabBarHeight : 0);
    getUtilsDep().setHubSurfaceTransparent?.(_mainWin, hasVisibleBrowser);
    const wasWinRevealedBefore = _mainWinRevealed;
    if (!_mainWinRevealed && _mainWinReadyState.initialAccountId === accountId) {
        _mainWinReadyState.initialTabReady = true;
        _mainWinMaybeRevealFn?.("activate-initial-tab");
    }
    if (isFirstReveal && canDispatchRevealNow && (wasWinRevealedBefore || !_mainWinRevealed)) {
        // When revealMainWindow ran synchronously above, it already dispatched agy-reveal after baseWin.show();
        // dispatch here for already-visible windows (subsequent tabs / cold all_open first click).
        if (_mainWinRevealed) {
            notifyViewReveal(tab.view.webContents, { cold: true, firstReveal: true, view: "tab", accountId });
        }
    }
    try { tab.view.webContents.focus(); } catch {}

    // Hide picker & pause its live wallpaper video after target tab is visible
    if (_pickerView && !_pickerView.webContents?.isDestroyed?.()) {
        setViewVisibleIfChanged(_pickerView, false);
        notifyTabVisibility(_pickerView.webContents, false);
        syncViewBackgroundThrottling(_pickerView.webContents, true);
        scheduleHiddenViewDetach(_pickerView);
    }

    // Hide all other account tabs & pause their wallpaper videos
    for (const [id, other] of _tabs.entries()) {
        if (id === accountId || other.destroyed || !other.view) continue;
        setViewVisibleIfChanged(other.view, false);
        notifyTabVisibility(other.view.webContents, false);
        syncViewBackgroundThrottling(other.view.webContents, true);
        scheduleHiddenViewDetach(other.view);
    }

    // Retarget active LS pointer, actuator, mendel sync & refresh unlocker/network proxy
    getLsDep().setActiveProfileServer(accountId);
    if (tab.session) {
        const nowProxyTs = Date.now();
        if (!tab._lastProxySyncTs || (nowProxyTs - tab._lastProxySyncTs) >= 8000) {
            tab._lastProxySyncTs = nowProxyTs;
            void applyAccountSessionProxy(tab.session, accountId);
        }
    }
    if (tab.lsPort > 0 && tab.lsCsrf) {
        try { getMainActuatorDep().startMainActuatorClient(tab.lsPort, tab.lsCsrf); } catch {}
        _onActiveLsChanged?.(accountId, tab.lsPort, tab.lsCsrf);
    }

    updateWindowTitle();
    syncActiveAudioCaptureOwner();
    persistTabSessionSnapshot();
    getAccountsDep().emitAccountsChanged("activate-tab");
    return true;
}

async function loadTabWithBootstrap(tab, targetUrl) {
    if (!tab || tab.destroyed || !tab.view?.webContents || tab.view.webContents.isDestroyed?.()) {
        return;
    }
    const abDep = getAuthBootstrapDep();
    const mintFn = typeof abDep.mintBootstrapTokenForInstance === "function"
        ? (p, c) => abDep.mintBootstrapTokenForInstance(p, c)
        : (p, c) => getLsDep()?.mintBootstrapTokenForInstance?.(p, c);
    let token = await mintFn(tab.lsPort, tab.lsCsrf);
    if (!token && tab.lsPort > 0 && tab.lsCsrf && !tab.destroyed && !tab.view.webContents.isDestroyed?.()) {
        await new Promise((r) => setTimeout(r, 200));
        if (tab.destroyed || tab.view.webContents.isDestroyed?.()) return;
        token = await mintFn(tab.lsPort, tab.lsCsrf);
    }
    if (!token && tab.lsPort > 0 && tab.lsCsrf && !tab.destroyed && !tab.view.webContents.isDestroyed?.()) {
        await new Promise((r) => setTimeout(r, 450));
        if (tab.destroyed || tab.view.webContents.isDestroyed?.()) return;
        token = await mintFn(tab.lsPort, tab.lsCsrf);
    }
    if (tab.destroyed || tab.view.webContents.isDestroyed?.()) return;
    const finalUrl = getAuthBootstrapDep().withBootstrapTokenFragment(targetUrl, token);
    console.log(`[TabManager] Loading [${tab.accountId}]: ${getAuthBootstrapDep().redactUrlTokens(finalUrl)}`);
    try {
        await tab.view.webContents.loadURL(finalUrl);
    } catch (err) {
        if (err?.code === "ERR_ABORTED" || err?.errno === -3 || tab.destroyed) return;
        console.warn(`[TabManager] loadURL failed for [${tab.accountId}]: ${err?.message || err}`);
    }
}

async function createAccountTabView(accountId, lsInfo, activationSeq = null, opts = {}) {
    const autoActivate = opts?.activate !== false;
    const ses = configureAccountSession(accountId);
    const curtainColor = getUtilsDep().getHubCurtainColor(_mainWin);
    const partition = getPartitionForAccount(accountId);
    let explicitCustomControlsOverride;
    try {
        const items = typeof _storageManager?.getItemsSync === "function" ? _storageManager.getItemsSync() : null;
        const rawOverrides = items?.["jetski.developer.customFlagOverrides"];
        if (typeof rawOverrides === "string") {
            const parsed = JSON.parse(rawOverrides);
            if (parsed && typeof parsed === "object" && typeof parsed["enable-custom-window-controls"] === "boolean") {
                explicitCustomControlsOverride = parsed["enable-custom-window-controls"];
            }
        }
    } catch {}
    const useCustomWinControls = !getUtilsDep().isMacOS?.() && explicitCustomControlsOverride !== false;
    const tabAdditionalArgs = [
        ...(useCustomWinControls ? ["--agy-custom-window-controls=1"] : []),
        "--agy-mcp-app-views=1",
    ];

    const view = new WebContentsView({
        webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            preload: resolvePreloadPath(),
            devTools: getDebugConsoleDep().isDebugConsoleEnabled(),
            webviewTag: true,
            transparent: true,
            backgroundThrottling: !autoActivate,
            additionalArguments: tabAdditionalArgs,
            ...(partition ? { partition } : {}),
        },
    });
    view.setBackgroundColor(curtainColor);

    const wc = view.webContents;
    const wcId = typeof wc.id === "number" ? wc.id : null;
    const lsOrigin = `${(getConstantsDep()?.WINDOW_ORIGIN || "https://127.0.0.1")}:${lsInfo.port}`;

    const tab = {
        accountId,
        view,
        wcId,
        session: ses,
        lsPort: lsInfo.port,
        lsCsrf: lsInfo.csrf,
        lsOrigin,
        bgRestore: !autoActivate,
        uiReady: false,
        domReady: false,
        everRevealed: false,
        _uiReadyTimer: null,
        _bgWarmupTimer: null,
        _onUiReady: null,
        destroyed: false,
    };

    _accountIdByWc.set(wc, accountId);
    if (wcId !== null) {
        _accountIdByWcId.set(wcId, accountId);
    }
    getUtilsDep().registerWindowWebContents(_mainWin, wc);
    getUtilsDep().registerAccountTabWebContents(_mainWin, wc);
    attachPrivacyInputSync(wc);

    // Navigation guard: keep same-origin on this tab's LS port, send external links (like Google OAuth!) to OS browser
    const guardNav = (event) => {
        if (!event.isMainFrame || tab.destroyed || wc.isDestroyed?.()) return;
        const currentUrl = wc.getURL();
        if (getExternalUrlDep().isSameOrigin(event.url, tab.lsOrigin) || (currentUrl && getExternalUrlDep().isSameOrigin(event.url, currentUrl))) {
            return;
        }
        event.preventDefault();
        recordOAuthInitiator(accountId, event.url);
        void getExternalUrlDep().openExternalSafely(event.url, "unconfirmed");
    };
    wc.setWindowOpenHandler((details) => {
        recordOAuthInitiator(accountId, details.url);
        void getExternalUrlDep().openExternalSafely(details.url, "unconfirmed");
        return { action: "deny" };
    });
    wc.on("will-navigate", guardNav);
    wc.on("will-redirect", guardNav);

    // Inject wallpaperEngine + agyExtras bound explicitly to this tab's accountId (deduplicated per navigation)
    let lastInjectedUrl = "";
    let lastInjectPromise = null;
    let transientLoadRetries = 0;
    wc.on("did-start-navigation", (e) => {
        if (e && e.isMainFrame && !e.isSameDocument) {
            lastInjectedUrl = "";
            lastInjectPromise = null;
            tab.uiReady = false;
            getWallpaperDep().invalidateInjectedCssForWebContents?.(wc);
        }
    });
    wc.on("did-fail-load", (_event, errorCode, _errorDesc, validatedURL, isMainFrame) => {
        if (!isMainFrame || tab.destroyed || wc.isDestroyed?.()) return;
        // Retry transient local LS connection errors (refused/reset/empty/timeout) with fresh bootstrap token
        const retryableCodes = new Set([-102, -104, -105, -106, -118, -324]);
        if (!retryableCodes.has(Number(errorCode)) || transientLoadRetries >= 2) return;
        if (validatedURL && !getExternalUrlDep().isSameOrigin(validatedURL, tab.lsOrigin)) return;
        transientLoadRetries += 1;
        const retryUrl = getAuthBootstrapDep().buildLsRestartWindowUrl(validatedURL, tab.lsOrigin) || `${tab.lsOrigin}/`;
        setTimeout(() => {
            if (!tab.destroyed && !wc.isDestroyed?.()) {
                void loadTabWithBootstrap(tab, retryUrl);
            }
        }, 350);
    });
    const handleInject = () => {
        if (tab.destroyed || !hasMainWindow() || wc.isDestroyed?.()) return;
        broadcastHostWindowFocus(_mainWindowFocused, wc);
        const isVis = isWebContentsVisible(wc);
        const curUrl = String(wc.getURL() || "").split("#")[0];
        if (curUrl && curUrl === lastInjectedUrl) {
            notifyTabVisibility(wc, isVis, false);
            return;
        }
        lastInjectedUrl = curUrl;
        notifyTabVisibility(wc, isVis, true);
        const injectRes = getWallpaperDep().injectWallpaperUi(wc, accountId);
        if (injectRes && typeof injectRes.then === "function") {
            lastInjectPromise = injectRes;
            void injectRes.then(() => {
                if (!tab.destroyed && !wc.isDestroyed?.()) {
                    broadcastHostWindowFocus(_mainWindowFocused, wc);
                    notifyTabVisibility(wc, isWebContentsVisible(wc), true);
                }
            }).catch(() => {});
        }
        // Temporarily unthrottle cold background tabs after DOM starts hydrating so React IDE finishes mounting in background
        // (eliminates 4s white spinner when clicking restored tabs), then re-throttle on domReady ui-ready or after 8s failsafe.
        if (!autoActivate && !tab.domReady && (_viewMode !== "tab" || _activeAccountId !== accountId)) {
            syncViewBackgroundThrottling(wc, false);
            if (!tab._bgWarmupTimer) {
                tab._bgWarmupTimer = setTimeout(() => {
                    tab._bgWarmupTimer = null;
                    if (!tab.destroyed && !wc.isDestroyed?.() && (_viewMode !== "tab" || _activeAccountId !== accountId)) {
                        syncViewBackgroundThrottling(wc, true);
                    }
                }, 8000);
                tab._bgWarmupTimer.unref?.();
            }
        }
        if (_viewMode === "tab" && _activeAccountId === accountId) {
            try { wc.focus(); } catch {}
        }
    };
    wc.on("dom-ready", handleInject);
    wc.on("did-finish-load", () => {
        const loadedUrl = String(wc.getURL?.() || "");
        if (loadedUrl && !loadedUrl.startsWith("chrome-error://")) {
            transientLoadRetries = 0;
        }
        handleInject();
        broadcastHostWindowFocus(_mainWindowFocused, wc);
        if (_privacyModHeld && isPrivacyModifierRevealEnabled()) {
            broadcastPrivacyModHeld(true, wc);
        }
    });

    // Restore & sync shared zoom level combined with proportional UI scale factor
    {
        const ZOOM_KEY = "zoomLevel";
        let restoring = false;
        const applyCombinedZoom = (baseLvl = 0) => {
            if (tab.destroyed || wc.isDestroyed?.()) return;
            const userLvl = Number.isFinite(Number(baseLvl)) ? Number(baseLvl) : 0;
            _tabUserZoomLevelMap.set(wc, userLvl);
            const combinedFactor = Math.max(0.5, Math.min(3.0, Math.pow(1.2, userLvl) * (_uiScaleFactor || 1)));
            const curFactor = typeof wc.getZoomFactor === "function" ? Number(wc.getZoomFactor()) : NaN;
            if (Number.isFinite(curFactor) && Math.abs(curFactor - combinedFactor) < 0.002) return;
            restoring = true;
            try {
                if (typeof wc.setZoomFactor === "function") wc.setZoomFactor(combinedFactor);
                else if (typeof wc.setZoomLevel === "function") wc.setZoomLevel(userLvl + Math.log(_uiScaleFactor || 1) / Math.log(1.2));
            } finally {
                restoring = false;
            }
        };
        wc._agyApplyZoomWithUiScale = applyCombinedZoom;
        const applyPreloadZoom = () => {
            if (_cachedTabUserZoomLevel === null && _uiScaleFactor === 1) return;
            applyCombinedZoom(_cachedTabUserZoomLevel ?? 0);
        };
        applyPreloadZoom();
        wc.on("dom-ready", applyPreloadZoom);
        wc.on("did-finish-load", async () => {
            if (tab.destroyed || wc.isDestroyed?.()) return;
            try {
                let stored = NaN;
                if (_storageManager) {
                    const items = await _storageManager.getItems();
                    stored = parseFloat(items[ZOOM_KEY]);
                    if (!Number.isNaN(stored)) _cachedTabUserZoomLevel = stored;
                    if (!Number.isNaN(stored) && !tab.destroyed && !wc.isDestroyed?.() && (_uiScaleFactor === 1 || typeof wc.setZoomFactor !== "function")) {
                        _tabUserZoomLevelMap.set(wc, stored);
                        const curLvl = typeof wc.getZoomLevel === "function" ? Number(wc.getZoomLevel()) : NaN;
                        if (Number.isFinite(curLvl) && Math.abs(curLvl - stored) < 0.002) return;
                        restoring = true;
                        try {
                            wc.setZoomLevel(stored);
                        } finally {
                            restoring = false;
                        }
                        return;
                    }
                }
                const baseLvl = Number.isNaN(stored) ? 0 : stored;
                if (Number.isNaN(stored) && _uiScaleFactor === 1) return;
                applyCombinedZoom(baseLvl);
            } catch {}
        });
        wc.on("zoom-changed", () => {
            if (restoring || tab.destroyed || wc.isDestroyed?.()) return;
            const scale = _uiScaleFactor > 0 ? _uiScaleFactor : 1;
            const curFactor = typeof wc.getZoomFactor === "function"
                ? wc.getZoomFactor()
                : Math.pow(1.2, Number(wc.getZoomLevel?.() || 0));
            const relFactor = Math.max(0.25, Number(curFactor || 1) / scale);
            const relLvlRaw = Math.log(relFactor) / Math.log(1.2);
            const relLvl = Math.abs(relLvlRaw) < 0.01 ? 0 : Math.round(relLvlRaw * 1000) / 1000;
            _tabUserZoomLevelMap.set(wc, relLvl);
            _cachedTabUserZoomLevel = relLvl;
            for (const otherTab of _tabs.values()) {
                const otherWc = otherTab?.view?.webContents;
                if (!otherTab || otherTab.destroyed || !otherWc || otherWc === wc || otherWc.isDestroyed?.()) continue;
                try { otherWc._agyApplyZoomWithUiScale?.(relLvl); } catch {}
            }
            if (_storageManager) {
                void _storageManager.updateItems({ [ZOOM_KEY]: String(relLvl) });
            }
        });
    }

    wc.once("destroyed", () => {
        tab.destroyed = true;
        if (tab._bgWarmupTimer) {
            clearTimeout(tab._bgWarmupTimer);
            tab._bgWarmupTimer = null;
        }
        if (wcId !== null) _accountIdByWcId.delete(wcId);
    });

    getPreviewViewersDep().registerPreviewViewer(wc);

    if (!hasMainWindow()) {
        tab.destroyed = true;
        safeCloseView(view, null);
        return null;
    }

    // Mount stably in contentView ONCE (right before _tabBarView / behind occluder) so activating later never
    // calls addChildView/removeChildView (prevents Windows DWM 5-frame black screen); background tabs stay hidden & throttled.
    setViewVisibleIfChanged(view, false);
    try {
        const { width, bodyH, barH } = getContentBounds();
        if (width > 0 && bodyH > 0) setViewBoundsIfChanged(view, { x: 0, y: barH, width, height: bodyH });
    } catch {}
    if (autoActivate) {
        const occluder = getCurrentOccluderView(view);
        if (occluder) {
            mountViewOccludedBehindCurrent(view, occluder);
        } else {
            insertChildViewBeforeTabBar(view);
        }
    } else {
        insertChildViewBeforeTabBar(view);
        syncViewBackgroundThrottling(wc, true);
    }

    _tabs.set(accountId, tab);
    if (!_tabOrder.includes(accountId)) {
        _tabOrder.push(accountId);
        applyRestoreTabOrder();
    }
    _pendingRestoreIds.delete(accountId);

    getAccountsDep().updateRuntimeState(accountId, { tabOpen: true, status: "ready", lastError: "" });
    let activated = false;
    let activateStarted = false;
    const finishActivate = () => {
        if (activated || tab.destroyed || !hasMainWindow()) return;
        activated = true;
        const explicitlyRequested = _pendingActivationAccountId === accountId;
        if (!autoActivate && !explicitlyRequested) {
            persistTabSessionSnapshot();
            getAccountsDep().emitAccountsChanged("tab-ready");
            return;
        }
        if (_pendingActivationAccountId && _pendingActivationAccountId !== accountId) {
            return;
        }
        if (activationSeq !== null && _pendingActivationSeq !== activationSeq && _pendingActivationAccountId !== accountId) {
            return;
        }
        activateTabView(accountId, activationSeq);
    };
    const activateNow = () => {
        if (activated || activateStarted || tab.destroyed || !hasMainWindow()) return;
        activateStarted = true;
        if (lastInjectPromise && typeof lastInjectPromise.then === "function") {
            let guardTimer = null;
            const guard = new Promise((r) => {
                guardTimer = setTimeout(r, TAB_UI_READY_GRACE_MS);
                guardTimer.unref?.();
            });
            // Reveal tab.view immediately after injectAll() (plus first wallpaper frame when handing off from /shell/splash)
            // so seamless #agy-wallpaper-layer shows on frame 0 with zero blink.
            Promise.race([lastInjectPromise.catch(() => {}), guard]).then(async () => {
                if (guardTimer) clearTimeout(guardTimer);
                if (
                    autoActivate &&
                    !tab.destroyed &&
                    !wc.isDestroyed?.() &&
                    typeof wc.executeJavaScript === "function"
                ) {
                    const occluder = getCurrentOccluderView(view);
                    const outgoingParallax = await captureOutgoingParallaxNorm(occluder).catch(() => computeHostCursorNorm());
                    if (tab.destroyed || !hasMainWindow() || wc.isDestroyed?.()) return;
                    const waitDomBehindSplash = Boolean(_curtainShowingSplash);
                    const waitBudgetMs = waitDomBehindSplash ? 1200 : TAB_SPLASH_MEDIA_GRACE_MS;
                    const cv = _mainWin.contentView;
                    const children = Array.isArray(cv?.children) ? cv.children : null;
                    const occIdx = (children && occluder && occluder !== view) ? children.indexOf(occluder) : -1;
                    const viewIdx = children ? children.indexOf(view) : -1;
                    const isBehindOccluder = Boolean(occluder && (occIdx < 0 || (viewIdx >= 0 && viewIdx < occIdx)));
                    if (occluder) {
                        mountViewOccludedBehindCurrent(view, occluder);
                        syncViewBackgroundThrottling(wc, false);
                        if (isBehindOccluder) {
                            setViewVisibleIfChanged(view, true);
                        } else if (!getUtilsDep().isHubSurfaceTransparent?.(_mainWin)) {
                            try { view.setBackgroundColor?.("#00000000"); } catch {}
                            setViewVisibleIfChanged(view, true);
                        }
                    }
                    let mediaGuard = null;
                    const mediaWait = new Promise((r) => {
                        mediaGuard = setTimeout(r, waitBudgetMs);
                        mediaGuard.unref?.();
                    });
                    const waitOptsJson = JSON.stringify({
                        waitDom: waitDomBehindSplash,
                        parallax: outgoingParallax,
                        videoEpochMs: getSharedFxEpochs().videoEpochMs,
                        weatherEpochMs: getSharedFxEpochs().weatherEpochMs,
                    });
                    const probe = Promise.resolve(
                        wc.executeJavaScript(
                            `typeof window.__agyWaitFirstMediaFrame === "function" ? window.__agyWaitFirstMediaFrame(${waitBudgetMs}, ${waitOptsJson}) : true`,
                            true
                        )
                    ).catch(() => {});
                    Promise.race([probe, mediaWait]).then(() => {
                        if (mediaGuard) clearTimeout(mediaGuard);
                        if (!tab.destroyed && hasMainWindow() && !wc.isDestroyed?.() && typeof wc.capturePage === "function") {
                            void confirmCompositorFrame(wc, 160).then(() => finishActivate());
                            return;
                        }
                        finishActivate();
                    });
                    return;
                }
                finishActivate();
            });
            return;
        }
        finishActivate();
    };
    wc.once("dom-ready", activateNow);
    const fallbackTimer = setTimeout(finishActivate, _curtainShowingSplash ? 1700 : 1400);
    await loadTabWithBootstrap(tab, `${tab.lsOrigin}/`);
    clearTimeout(fallbackTimer);
    activateNow();
    return tab;
}

async function openOrActivateAccount(accountId, opts = {}) {
    const id = String(accountId || "").trim().toLowerCase() || "default";
    const shouldActivate = opts?.activate !== false;
    const existing = _tabs.get(id);
    if (existing && !existing.destroyed && existing.view && !existing.view.webContents?.isDestroyed?.()) {
        if (!hasMainWindow()) {
            await createMainTabWindow(_storageManager);
        }
        if (shouldActivate) {
            const seqNow = ++_pendingActivationSeq;
            _pendingActivationAccountId = id;
            if (_viewMode !== "tab" || _activeAccountId !== id) {
                const coldFirst = !existing.everRevealed;
                await preSyncTargetViewBeforeShow(existing.view, existing.view.webContents, coldFirst ? 280 : 220);
            }
            if (!activateTabView(id, seqNow) && (_viewMode !== "tab" || _activeAccountId !== id)) {
                setViewVisibleIfChanged(existing.view, false);
            }
        }
        return { ok: true, reused: true, accountId: id };
    }

    let initialAcc = getAccountsDep().getAccountById(id);
    if (!initialAcc) {
        if (shouldActivate && hasMainWindow() && getOpenAccountIds().length === 0) showPicker();
        return { ok: false, error: "not_found", message: "Account not found" };
    }

    const activationSeq = shouldActivate ? ++_pendingActivationSeq : null;
    if (shouldActivate) {
        _pendingActivationAccountId = id;
    }

    if (!hasMainWindow()) {
        await createMainTabWindow(_storageManager);
    }

    const existingAfterWin = _tabs.get(id);
    if (existingAfterWin && !existingAfterWin.destroyed && existingAfterWin.view && !existingAfterWin.view.webContents?.isDestroyed?.()) {
        if (shouldActivate) activateTabView(id, activationSeq);
        return { ok: true, reused: true, accountId: id };
    }

    const existingOpen = _openingPromises.get(id);
    if (existingOpen && existingOpen._opSeq === _tabOpSeq.get(id)) {
        return existingOpen;
    }

    const seq = bumpTabOpSeq(id);
    const openPromise = (async () => {
        let acc = getAccountsDep().getAccountById(id) || initialAcc;
        if (!acc) {
            if (shouldActivate && _pendingActivationSeq === activationSeq) _pendingActivationAccountId = _activeAccountId;
            if (shouldActivate && getOpenAccountIds().length === 0 && hasMainWindow()) showPicker();
            return { ok: false, error: "not_found", message: "Account not found" };
        }

        // If an isolated account on Windows lacks isolated user provisioning, run one-time provisioning first
        if (isAccountIsolated(id) && acc?.isolationMode !== "legacy" && process.platform === "win32" && !acc.isolationReady) {
            getAccountsDep().updateRuntimeState(id, { status: "starting", lastError: "" });
            const rep = await getAccountsDep().repairAccountIsolation(id);
            if (_tabOpSeq.get(id) !== seq || _isQuitting) {
                return { ok: false, error: "cancelled", message: "Tab operation superseded" };
            }
            if (!rep.ok) {
                if (shouldActivate && _pendingActivationSeq === activationSeq) _pendingActivationAccountId = _activeAccountId;
                getAccountsDep().updateRuntimeState(id, { status: "error", lastError: rep.message || rep.error || "Provision failed" });
                if (shouldActivate && getOpenAccountIds().length === 0 && hasMainWindow()) showPicker();
                return { ok: false, error: rep.error || "winuser_provision_failed", message: rep.message || "Windows isolation setup failed" };
            }
            acc = getAccountsDep().getAccountById(id);
        }

        getAccountsDep().updateRuntimeState(id, { status: "starting", lastError: "" });
        // Pre-configure session, local cert trust, CSP and unlocker proxy IN PARALLEL with LS boot
        let proxyPrepPromise = Promise.resolve(null);
        try {
            const preSes = configureAccountSession(id);
            proxyPrepPromise = Promise.resolve(applyAccountSessionProxy(preSes, id)).catch(() => null);
        } catch {}

        try {
            const [, lsInfo] = await Promise.all([
                proxyPrepPromise,
                getLsDep().ensureProfileServer(id, {
                    winUser: acc?.winUser || "",
                    geminiDir: acc?.geminiDir || "",
                    isolated: isAccountIsolated(id),
                }),
            ]);
            if (!hasMainWindow() || _isQuitting || _tabOpSeq.get(id) !== seq) {
                return { ok: false, error: "cancelled", message: "Window closed or tab closed while starting" };
            }
            const created = await createAccountTabView(id, lsInfo, activationSeq, { activate: shouldActivate });
            if (!created) {
                if (shouldActivate && getOpenAccountIds().length === 0 && hasMainWindow()) showPicker();
                return { ok: false, error: "window_closed", message: "Window was closed" };
            }
            if (_tabOpSeq.get(id) !== seq || _isQuitting) {
                // Close arrived during createAccountTabView; tear down immediately without resurrecting tab
                created.destroyed = true;
                _tabs.delete(id);
                _tabOrder = _tabOrder.filter((x) => x !== id);
                _pendingRestoreIds.delete(id);
                if (typeof created.wcId === "number") _accountIdByWcId.delete(created.wcId);
                let hostCv = null;
                try { hostCv = hasMainWindow() ? _mainWin.contentView : null; } catch {}
                safeCloseView(created.view, hostCv);
                return { ok: false, error: "cancelled", message: "Tab closed while loading" };
            }
            return { ok: true, reused: false, accountId: id, port: lsInfo.port };
        } catch (err) {
            _pendingRestoreIds.delete(id);
            if (shouldActivate && _pendingActivationSeq === activationSeq) _pendingActivationAccountId = _activeAccountId;
            const msg = String(err?.message || err);
            console.error(`[TabManager] Failed to open account [${id}]:`, msg);
            getAccountsDep().updateRuntimeState(id, { tabOpen: false, status: "error", lastError: msg });
            if (shouldActivate && getOpenAccountIds().length === 0 && hasMainWindow()) showPicker();
            return { ok: false, error: "profile_start_failed", message: msg };
        }
    })().finally(() => {
        if (_openingPromises.get(id) === openPromise) {
            _openingPromises.delete(id);
        }
    });

    openPromise._opSeq = seq;
    _openingPromises.set(id, openPromise);
    return openPromise;
}

async function restoreAccountTabs(accountIds = [], opts = {}) {
    const normalized = [];
    const seen = new Set();
    for (const raw of (Array.isArray(accountIds) ? accountIds : [])) {
        const id = String(raw || "").trim().toLowerCase();
        if (!id || seen.has(id)) continue;
        seen.add(id);
        normalized.push(id);
    }
    if (!normalized.length) return { ok: true, restored: [], failed: [], openIds: [] };

    const rawActive = typeof opts?.activeId === "string" ? opts.activeId.trim().toLowerCase() : "";
    const targetActiveId = (rawActive && normalized.includes(rawActive)) ? rawActive : normalized[0];
    const wantPicker = opts?.viewMode === "picker";

    _restoringOrderRank = new Map();
    normalized.forEach((id, idx) => _restoringOrderRank.set(id, idx));
    _pendingRestoreIds = new Set(normalized);

    if (!wantPicker && targetActiveId) {
        try { getLsDep().setActiveProfileServer?.(targetActiveId); } catch {}
    }

    const orderedLaunch = wantPicker
        ? normalized
        : [targetActiveId, ...normalized.filter((id) => id !== targetActiveId)];

    const restored = [];
    const failed = [];
    const launchOne = (id, isPrimaryFocus) => openOrActivateAccount(id, { activate: isPrimaryFocus })
        .then((res) => {
            if (res && res.ok) restored.push(id);
            else failed.push({ id, error: res?.error || "failed" });
            return res;
        })
        .catch((err) => {
            failed.push({ id, error: String(err?.message || err) });
            return { ok: false, error: "restore_error" };
        })
        .finally(() => {
            _pendingRestoreIds.delete(id);
        });

    try {
        // Launch the active foreground tab FIRST with 100% CPU/disk/network priority (zero thundering herd on cold start),
        // then hydrate remaining background tabs sequentially so they never starve the active tab or local VPN/proxy tunnel.
        if (!wantPicker && orderedLaunch.length > 0) {
            const [primaryId, ...bgIds] = orderedLaunch;
            await launchOne(primaryId, true);
            const primaryTab = _tabs.get(primaryId);
            if (bgIds.length > 0 && primaryTab && !primaryTab.destroyed && !primaryTab.domReady && hasMainWindow() && !_isQuitting) {
                const waitMs = Number.isFinite(Number(opts?.bgGraceMs))
                    ? Math.max(0, Number(opts.bgGraceMs))
                    : BG_RESTORE_AFTER_PRIMARY_GRACE_MS;
                if (waitMs > 0) {
                    await new Promise((resolve) => {
                        let done = false;
                        let tid = null;
                        const finish = () => {
                            if (done) return;
                            done = true;
                            _restoreGraceFinishers.delete(finish);
                            if (tid) clearTimeout(tid);
                            if (primaryTab._onUiReady === onReadyWrap) primaryTab._onUiReady = null;
                            resolve();
                        };
                        const prevCb = primaryTab._onUiReady;
                        const onReadyWrap = (reason) => {
                            try { prevCb?.(reason); } catch {}
                            finish();
                        };
                        primaryTab._onUiReady = onReadyWrap;
                        _restoreGraceFinishers.add(finish);
                        tid = setTimeout(finish, waitMs);
                    });
                }
            }
            for (let i = 0; i < bgIds.length; i++) {
                if (!hasMainWindow() || _isQuitting) break;
                await launchOne(bgIds[i], false);
            }
        } else {
            for (let i = 0; i < orderedLaunch.length; i++) {
                if (!hasMainWindow() || _isQuitting) break;
                await launchOne(orderedLaunch[i], false);
            }
        }
        if (hasMainWindow() && !_isQuitting && !_sessionPersistFrozen) {
            applyRestoreTabOrder();
            const openNow = getOpenAccountIds();
            if (!wantPicker) {
                if (targetActiveId && openNow.includes(targetActiveId)) {
                    if (_activeAccountId !== targetActiveId || _viewMode !== "tab") {
                        activateTabView(targetActiveId);
                    }
                } else if (openNow.length > 0) {
                    activateTabView(openNow[0]);
                } else {
                    showPicker();
                }
            } else if (openNow.length > 0) {
                getAccountsDep().emitAccountsChanged("restore-tabs");
            }
            persistTabSessionSnapshot(true);
        }
    } finally {
        _restoringOrderRank = null;
        _pendingRestoreIds.clear();
    }
    return { ok: true, restored, failed, openIds: getOpenAccountIds() };
}

async function closeAccountTab(accountId, opts = {}) {
    const id = String(accountId || "").trim().toLowerCase();
    const seq = bumpTabOpSeq(id);
    _pendingRestoreIds.delete(id);
    let defaultStop = true;
    try {
        const _wpClose = getWallpaperDep();
        const wpCfg = typeof _wpClose.readAppearanceConfig === "function"
            ? _wpClose.readAppearanceConfig()
            : {};
        if (typeof wpCfg.stopServerOnTabClose === "boolean") {
            defaultStop = wpCfg.stopServerOnTabClose;
        }
    } catch {}
    const stopServer = typeof opts.stopServer === "boolean" ? opts.stopServer : defaultStop;
    const tab = _tabs.get(id);

    if (tab) {
        if (id === _activeAccountId || id === _focusDwellAccountId) {
            flushActiveTabDwellTime("");
        }
        const closedWcId = tab.wcId ?? tab.view?.webContents?.id;
        tab.destroyed = true;
        _tabs.delete(id);
        _tabOrder = _tabOrder.filter((x) => x !== id);

        if (typeof closedWcId === "number") {
            try {
                const wcvBrowserRegistry = getWcvRegistryDep();
                if (wcvBrowserRegistry && wcvBrowserRegistry.entries) {
                    for (const [bKey, bEntry] of [...wcvBrowserRegistry.entries.entries()]) {
                        if (bEntry && bEntry.hubSender?.id === closedWcId) {
                            wcvBrowserRegistry.dispose?.(bKey);
                        }
                    }
                }
            } catch {}
        }

        let hostCv = null;
        if (hasMainWindow()) {
            try { hostCv = _mainWin.contentView || null; } catch {}
        }
        if (typeof tab.wcId === "number") {
            _accountIdByWcId.delete(tab.wcId);
        }
        safeCloseView(tab.view, hostCv);
        persistTabSessionSnapshot(true);
    }

    if (_viewMode === "tab" && _activeAccountId === id) {
        const remaining = getOpenAccountIds();
        if (remaining.length > 0) {
            activateTabView(remaining[remaining.length - 1]);
        } else {
            _activeAccountId = "";
            if (stopServer) {
                try { getMainActuatorDep().stopMainActuatorClient?.(); } catch {}
                try { _onActiveLsChanged?.("", 0, ""); } catch {}
            }
            if (!_pendingActivationAccountId || _pendingActivationAccountId === id) {
                showPicker();
            }
        }
    } else if (!stopServer) {
        persistTabSessionSnapshot(true);
        getAccountsDep().emitAccountsChanged("close-tab");
    }

    if (stopServer) {
        try {
            await getLsDep().stopProfileServer(id, { allowActive: true });
        } catch {}
        if (_tabOpSeq.get(id) !== seq) {
            return { ok: true, closed: id, superseded: true };
        }
        getAccountsDep().updateRuntimeState(id, {
            tabOpen: false,
            status: "stopped",
            activeAgentCount: 0,
            waitingForUser: false,
            isLiveQuota: false,
            lastError: "",
        });
    } else {
        getAccountsDep().updateRuntimeState(id, { tabOpen: false });
    }

    return { ok: true, closed: id };
}

function handleInstancePortChanged(accountId, newPort, newCsrf) {
    const tab = _tabs.get(accountId);
    if (!tab || tab.destroyed || !tab.view?.webContents || tab.view.webContents.isDestroyed?.()) {
        return;
    }
    if (tab.lsPort === newPort && tab.lsCsrf === newCsrf) {
        return;
    }
    tab.lsPort = newPort;
    tab.lsCsrf = newCsrf;
    tab.lsOrigin = `${(getConstantsDep()?.WINDOW_ORIGIN || "https://127.0.0.1")}:${newPort}`;
    getLsDep().setupLocalCertTrustForSession(tab.session);

    const currentUrl = tab.view.webContents.getURL();
    const targetUrl = getAuthBootstrapDep().buildLsRestartWindowUrl(currentUrl, tab.lsOrigin) || `${tab.lsOrigin}/`;
    void loadTabWithBootstrap(tab, targetUrl);

    if (_viewMode === "tab" && _activeAccountId === accountId) {
        try { getMainActuatorDep().startMainActuatorClient(newPort, newCsrf); } catch {}
        _onActiveLsChanged?.(accountId, newPort, newCsrf);
    }
}

function handleInstanceExited(accountId, exitInfo = null) {
    const tab = _tabs.get(accountId);
    if (!tab || tab.destroyed) {
        getAccountsDep().updateRuntimeState(accountId, {
            tabOpen: false,
            status: "stopped",
            activeAgentCount: 0,
            waitingForUser: false,
            isLiveQuota: false,
        });
        return;
    }
    if (exitInfo && exitInfo.permanentFailure) {
        const msg = exitInfo.signal
            ? `Language server stopped (${exitInfo.signal})`
            : `Language server crashed (code ${exitInfo.code ?? "unknown"})`;
        getAccountsDep().updateRuntimeState(accountId, {
            status: "error",
            lastError: msg,
            activeAgentCount: 0,
            waitingForUser: false,
        });
        return;
    }
    getAccountsDep().updateRuntimeState(accountId, {
        status: "starting",
        activeAgentCount: 0,
        waitingForUser: false,
    });
}

function focusAccountTabForNotification(senderWc, payload) {
    if (!hasMainWindow()) return false;
    if (_mainWin.isMinimized()) _mainWin.restore();
    _mainWin.show();
    _mainWin.focus();
    const accId = getAccountIdForWebContents(senderWc);
    if (accId && _tabs.has(accId)) {
        const targetTab = _tabs.get(accId);
        if (targetTab && !targetTab.destroyed && targetTab.view && !targetTab.view.webContents?.isDestroyed?.()) {
            const seqBefore = ++_pendingActivationSeq;
            _pendingActivationAccountId = accId;
            void Promise.resolve(preSyncTargetViewBeforeShow(targetTab.view, targetTab.view.webContents, 220))
                .catch(() => false)
                .then(() => activateTabView(accId, seqBefore));
        } else {
            activateTabView(accId);
        }
    }
    if (payload && senderWc && !senderWc.isDestroyed?.()) {
        try { senderWc.send("notification:clicked", payload); } catch {}
    }
    return true;
}

function forwardTabBarParallaxNorm(nx, ny) {
    if (!hasMainWindow()) return false;
    const cNx = Math.max(-1, Math.min(1, Number(nx) || 0));
    const cNy = Math.max(-1, Math.min(1, Number(ny) || 0));
    _lastKnownCursorNorm = { nx: cNx, ny: cNy };
    const targetView = (_viewMode === "picker")
        ? _pickerView
        : (_activeAccountId ? _tabs.get(_activeAccountId)?.view : null);
    const wc = targetView?.webContents;
    if (!wc || wc.isDestroyed?.() || typeof wc.executeJavaScript !== "function") return false;
    try {
        wc.executeJavaScript(
            `try{window.__agySetParallaxTarget?.(${cNx.toFixed(4)},${cNy.toFixed(4)});}catch{}`,
            true
        ).catch(() => {});
        return true;
    } catch {}
    return false;
}

function getAllTabWebContents() {
    const out = [];
    for (const tab of _tabs.values()) {
        if (!tab.destroyed && tab.view?.webContents && !tab.view.webContents.isDestroyed?.()) {
            out.push(tab.view.webContents);
        }
    }
    return out;
}

function getTotalActiveAgentCount() {
    let total = 0;
    const accDep = getAccountsDep();
    const rawList = typeof accDep.loadRawAccounts === "function" ? accDep.loadRawAccounts() : accDep.loadAccounts();
    for (const acc of rawList) {
        const rt = typeof accDep.getRuntimeState === "function" ? accDep.getRuntimeState(acc.id) : acc;
        total += Number(rt?.activeAgentCount || acc?.activeAgentCount || 0);
    }
    return total;
}

const tabManagerApi = {
    DEFAULT_TAB_BAR_HEIGHT,
    hasMainWindow,
    getMainWindow,
    getViewMode,
    getActiveAccountId,
    getOpenAccountIds,
    getDisplayTabOrder,
    getTabBarHeight,
    setTabBarHeight,
    setTabBarVisible,
    resolveUiScaleFactorFromConfig,
    applyUiScaleFromConfig,
    resolveCurtainColor,
    updateThemeChrome,
    updateTitleBarOverlay,
    updateWindowTitle,
    getAccountIdForWebContents,
    getTabWebContents,
    isWebContentsVisible,
    getAllTabWebContents,
    getTotalActiveAgentCount,
    setActiveLsChangedCallback,
    waitForWallpaperServerPort,
    createMainTabWindow,
    showPicker,
    openOrActivateAccount,
    restoreAccountTabs,
    persistTabSessionSnapshot,
    freezeAndPersistTabSession,
    getSessionSnapshotForPersist,
    isAccountIsolated,
    getPartitionForAccount,
    isTrustedAudioCaptureWebContents,
    attachDisplayMediaLoopbackHandler,
    syncActiveAudioCaptureOwner,
    activateTabView,
    showPickerSmooth,
    preSyncTargetViewBeforeShow,
    forwardTabBarParallaxNorm,
    closeAccountTab,
    closeAllViewsForQuit,
    handleInstancePortChanged,
    handleInstanceExited,
    focusAccountTabForNotification,
    syncAllViewBounds,
    recordOAuthInitiator,
    peekOAuthInitiator,
    consumeOAuthInitiator,
    applyAccountSessionProxy,
    ensureProxyAuthHandler,
    handleSessionProxyLogin,
    resolveAppIconPath,
    refreshAccountSessionProxy,
    syncAllTabProxies,
    attachPrivacyInputSync,
    syncPrivacyInputState,
    resetPrivacyModHeld,
    getPrivacyModHeld: () => _privacyModHeld,
    syncGlobalShortcuts,
    unregisterGlobalShortcuts,
    unregisterAllGlobalShortcuts,
    getGlobalShortcutsStatus,
    handleShortcutSwitchTab,
    handleShortcutTogglePrivacy,
    handleShortcutSummonWindow,
    isMainWindowRevealed: () => _mainWinRevealed,
    revealMainWindowForTest: (reason) => (typeof _mainWinRevealFn === "function" ? _mainWinRevealFn(reason) : false),
    getColdStartState: () => ({
        revealed: _mainWinRevealed,
        curtainShowingSplash: _curtainShowingSplash,
        pickerUrlLoaded: _pickerUrlLoaded,
        readyState: { ..._mainWinReadyState },
    }),
    computeHostCursorNorm,
    getLastParallaxNorm: () => (_lastCommittedParallaxNorm && Number.isFinite(_lastCommittedParallaxNorm.nx) && Number.isFinite(_lastCommittedParallaxNorm.ny))
        ? { ..._lastCommittedParallaxNorm }
        : computeHostCursorNorm(),
    getSharedFxEpochs,
};
tabManagerApi.setHostDeps = setHostDeps;
bootstrap.registerService("tabManager", tabManagerApi);
module.exports = tabManagerApi;
