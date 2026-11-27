"use strict";
const path = require("path");
const electron = require("electron");
const { BaseWindow, WebContentsView, View, app, session } = electron;

const constants = require("./constants");
const windowState = require("./windowState");
const utils = require("./utils");
const languageServer = require("./languageServer");
const authBootstrap = require("./authBootstrap");
const customScheme = require("./customScheme");
const externalUrl = require("./externalUrl");
const debugConsole = require("./debugConsole");
const keybindings = require("./keybindings");
const previewViewers = require("./computer/previewViewers");
const wsl = require("./wsl");
const agyAccounts = require("./agyAccounts");
const mainActuator = require("./actuator/mainClient");

const DEFAULT_TAB_BAR_HEIGHT = 40;
const MIN_TAB_BAR_HEIGHT = 34;
const MAX_TAB_BAR_HEIGHT = 56;

let _mainWin = null;
let _storageManager = null;
let _tabBarView = null;
let _pickerView = null;
let _curtainView = null;
let _tabBarHeight = DEFAULT_TAB_BAR_HEIGHT;
let _tabBarVisible = true;
try {
    const _wpInit = getWallpaperEngine();
    const _initCfg = typeof _wpInit.readAppearanceConfig === "function" ? _wpInit.readAppearanceConfig() : {};
    if (typeof _initCfg.showTopTabBar === "boolean") _tabBarVisible = _initCfg.showTopTabBar;
} catch {}
let _viewMode = "picker"; // "picker" | "tab"
let _activeAccountId = "";
let _pendingActivationAccountId = "";
let _pendingActivationSeq = 0;
let _tabOrder = [];
let _onActiveLsChanged = null;
let _lastOverlaySymbolColor = "#f1f5f9";
let _lastCurtainColor = "";
let _isQuitting = false;
let _detachResizeListeners = null;
let _proxyRefreshTimer = null;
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

function isPrivacyModifierRevealEnabled() {
    try {
        const cfg = getWallpaperEngine().readAppearanceConfig?.() || {};
        if (!cfg.privacyMode) return false;
        const rev = cfg.privacyRevealMode || "modifier";
        return rev === "modifier";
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
            const wins = utils.getLocalHubWindows?.() || [];
            for (const w of wins) {
                const hubWcs = utils.getAllHubWebContents?.(w) || [];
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

function setPrivacyModHeld(nextHeld) {
    const next = Boolean(nextHeld) && isPrivacyModifierRevealEnabled();
    if (next === _privacyModHeld) return _privacyModHeld;
    _privacyModHeld = next;
    broadcastPrivacyModHeld(_privacyModHeld);
    return _privacyModHeld;
}

function resetPrivacyModHeld() {
    _bareAltPending = false;
    if (_privacyModHeld) {
        _privacyModHeld = false;
        broadcastPrivacyModHeld(false);
    }
}

function syncPrivacyInputState() {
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

function safeCloseView(view, hostContentView) {
    if (!view) return;
    if (hostContentView) {
        try {
            hostContentView.removeChildView?.(view);
        } catch {}
    }
    try {
        const wc = view.webContents;
        if (wc) {
            try { utils.unregisterWindowWebContents?.(_mainWin, wc); } catch {}
        }
        if (wc && !wc.isDestroyed?.()) {
            if (typeof wc.destroy === "function") wc.destroy();
            else wc.close?.({ waitForBeforeUnload: false });
        }
    } catch {}
}

function teardownAllViews(opts = {}) {
    const isQuit = Boolean(opts.isQuit);
    if (isQuit) _isQuitting = true;

    const detach = _detachResizeListeners;
    _detachResizeListeners = null;
    if (typeof detach === "function") {
        try { detach(); } catch {}
    }
    if (_proxyRefreshTimer) {
        clearInterval(_proxyRefreshTimer);
        _proxyRefreshTimer = null;
    }
    if (isQuit && typeof _netConfigUnsub === "function") {
        try { _netConfigUnsub(); } catch {}
        _netConfigUnsub = null;
    }

    const win = _mainWin;
    let hostContentView = null;
    if (win && !win.isDestroyed?.()) {
        try { hostContentView = win.contentView || null; } catch {}
    }

    const tabsSnapshot = [..._tabs.entries()];
    const shellViews = [_tabBarView, _pickerView, _curtainView];

    _tabs.clear();
    _tabOrder = [];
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
        try {
            agyAccounts.updateRuntimeState(accId, { tabOpen: false }, false);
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
        try { agyAccounts.emitAccountsChanged("window-closed"); } catch {}
    }
}

function closeAllViewsForQuit() {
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

function getWallpaperEngine() {
    return require("./wallpaperEngine");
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
    const [w, h] = _mainWin.getContentSize();
    const width = Math.max(0, Math.round(w || 0));
    const height = Math.max(0, Math.round(h || 0));
    const barH = _tabBarVisible ? Math.min(height, Math.max(MIN_TAB_BAR_HEIGHT, _tabBarHeight)) : 0;
    const bodyH = Math.max(0, height - barH);
    return { width, height, barH, bodyH };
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
            _tabBarView.setVisible?.(_tabBarVisible);
            _tabBarView.setBounds(_tabBarVisible ? { x: 0, y: 0, width, height: barH } : { x: 0, y: 0, width: 0, height: 0 });
        } catch {}
    }
    if (_curtainView && !_curtainView.webContents?.isDestroyed?.()) {
        try { _curtainView.setBounds({ x: 0, y: barH, width, height: bodyH }); } catch {}
    }
    if (_pickerView && !_pickerView.webContents?.isDestroyed?.()) {
        try { _pickerView.setBounds({ x: 0, y: barH, width, height: bodyH }); } catch {}
    }
    for (const tab of _tabs.values()) {
        if (!tab.destroyed && tab.view && !tab.view.webContents?.isDestroyed?.()) {
            try { tab.view.setBounds({ x: 0, y: barH, width, height: bodyH }); } catch {}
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
        const cfg = getWallpaperEngine().readAppearanceConfig?.() || {};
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
        const cfg = getWallpaperEngine().readAppearanceConfig?.() || {};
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
        return utils.getHubCurtainColor?.(_mainWin) || "#0c0e14";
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
        try {
            if (typeof utils.buildHubCurtainDataUrl === "function") {
                void Promise.resolve(_curtainView.webContents.loadURL(utils.buildHubCurtainDataUrl(nextColor))).catch(() => {});
            }
        } catch {}
    }
    if (_pickerView && !_pickerView.webContents?.isDestroyed?.()) {
        try { _pickerView.setBackgroundColor?.(nextColor); } catch {}
    }
    if (_tabBarView && !_tabBarView.webContents?.isDestroyed?.()) {
        try { _tabBarView.setBackgroundColor?.(nextColor); } catch {}
    }
}

function updateTitleBarOverlay(symbolColor) {
    if (!hasMainWindow() || utils.isMacOS()) return;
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

function setTabBarHeight(requestedPx) {
    const n = Number(requestedPx);
    if (!Number.isFinite(n)) return _tabBarHeight;
    const clamped = Math.round(Math.max(MIN_TAB_BAR_HEIGHT, Math.min(MAX_TAB_BAR_HEIGHT, n)));
    if (clamped === _tabBarHeight) return _tabBarHeight;
    _tabBarHeight = clamped;
    if (hasMainWindow()) {
        utils.setTabBarHeightForWindow?.(_mainWin, _tabBarVisible ? _tabBarHeight : 0);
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
        utils.setTabBarHeightForWindow?.(_mainWin, _tabBarVisible ? _tabBarHeight : 0);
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
        const cfg = getWallpaperEngine().readAppearanceConfig?.() || {};
        privacyMode = Boolean(cfg.privacyMode);
        if (typeof cfg.privacyHidePaths === "boolean") privacyHidePaths = cfg.privacyHidePaths;
    } catch {}
    const acc = _activeAccountId ? agyAccounts.getAccountById(_activeAccountId) : null;
    const allDisplayNames = [];
    try {
        const list = agyAccounts.loadAccounts?.();
        if (Array.isArray(list)) {
            for (const a of list) {
                if (a?.displayName) allDisplayNames.push(a.displayName);
            }
        }
    } catch {}
    if (acc?.displayName) allDisplayNames.push(acc.displayName);

    let wslBadge = wsl.getActiveWslDistro?.() ? ` (WSL: ${wsl.getActiveWslDistro()})` : "";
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
    _mainWin.setTitle(`${baseName} — ${label}${wslBadge}`);
}

function notifyTabVisibility(wc, visible) {
    if (!wc || wc.isDestroyed?.()) return;
    try {
        wc.executeJavaScript(
            `try{window.dispatchEvent(new CustomEvent("agy-tab-visibility",{detail:{visible:${Boolean(visible)}}}));}catch{}`,
            true
        ).catch(() => {});
    } catch {}
}

function hideBrowserViewsNotOwnedBy(activeWcId) {
    let hasVisibleOwned = false;
    try {
        const { wcvBrowserRegistry } = require("./wcvBrowserRegistry");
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
    const wp = getWallpaperEngine();
    const port = wp.getLocalServerPort?.() || 0;
    return port > 0 ? `http://127.0.0.1:${port}` : "";
}

async function waitForWallpaperServerPort(maxWaitMs = 5000) {
    const wp = getWallpaperEngine();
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
        const acc = agyAccounts.getAccountById?.("default");
        if (acc && typeof acc.isolated === "boolean") return acc.isolated;
        if (acc && typeof acc.isolationMode === "string") return acc.isolationMode !== "native";
    } catch {}
    try {
        const pathsMod = require("./paths");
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

function configureAccountSession(accountId) {
    const partition = getPartitionForAccount(accountId);
    const ses = partition ? session.fromPartition(partition) : session.defaultSession;
    languageServer.setupLocalCertTrustForSession(ses);
    customScheme.registerCustomSchemeHandlersForSession(ses);
    try {
        getWallpaperEngine().attachWallpaperCspToSession?.(ses);
    } catch {}
    return ses;
}

const ISOLATED_PROXY_BYPASS_RULES = "localhost,127.0.0.1,::1,[::1],<local>";
const _proxiedSessions = new WeakSet();
let _netConfigUnsub = null;

function getWinIsolation() {
    try { return require("./agyWinUserIsolation"); } catch { return null; }
}

function needsDefaultSessionBridge(accountId) {
    const winIso = getWinIsolation();
    if (!winIso || typeof winIso.ensureAccountNetworkBridge !== "function") return false;
    try {
        const acc = agyAccounts.getAccountById?.(accountId);
        if (acc && (acc.proxyMode === "custom" || acc.proxyMode === "direct")) return true;
    } catch {}
    try {
        const cfg = typeof winIso.loadNetworkConfig === "function" ? winIso.loadNetworkConfig() : null;
        if (cfg && cfg.enabled !== false) {
            const hasCustomDns = Array.isArray(cfg.customDnsServers) && cfg.customDnsServers.length > 0;
            if (
                cfg.mode === "custom" ||
                cfg.mode === "direct" ||
                cfg.mode === "dns_ai" ||
                cfg.mode === "geodns" ||
                cfg.geoDnsEnabled ||
                (cfg.bypass400 !== false && (cfg.dnsAiEnabled === true || hasCustomDns))
            ) {
                return true;
            }
        }
    } catch {}
    return false;
}

function ensureNetworkConfigSubscription() {
    const winIso = getWinIsolation();
    if (!_netConfigUnsub && winIso && typeof winIso.onNetworkConfigChanged === "function") {
        _netConfigUnsub = winIso.onNetworkConfigChanged(() => {
            if (!_isQuitting) {
                void syncAllTabProxies(true);
            }
        });
    }
}

/**
 * Routes an account session through its per-account Local Loopback Network Bridge
 * (loopback LS / local-server traffic bypassed). Native defaultSession stays untouched
 * unless an explicit global or per-account network override is active.
 */
async function applyAccountSessionProxy(ses, accountId, opts = {}) {
    if (!ses || typeof ses.setProxy !== "function") return null;
    const isolated = isAccountIsolated(accountId) && ses !== session?.defaultSession;
    const winIso = getWinIsolation();
    let useSmartBridge = true;
    if (winIso) {
        try {
            const netCfg = typeof winIso.loadNetworkConfig === "function" ? winIso.loadNetworkConfig() : null;
            const acc = agyAccounts.getAccountById?.(accountId);
            const hasAccountOverride = Boolean(acc && (acc.proxyMode === "custom" || acc.proxyMode === "direct"));
            if (netCfg && netCfg.enabled === false && !hasAccountOverride) {
                useSmartBridge = false;
            }
        } catch {}
    }
    if (!isolated) {
        if (!needsDefaultSessionBridge(accountId)) {
            if (_proxiedSessions.has(ses)) {
                try {
                    await ses.setProxy({ mode: "system" });
                    _proxiedSessions.delete(ses);
                } catch {}
            }
            return null;
        }
    }
    let proxy = null;
    if (useSmartBridge && winIso && typeof winIso.ensureAccountNetworkBridge === "function") {
        try { proxy = await winIso.ensureAccountNetworkBridge(accountId); } catch {}
    }
    if (!proxy && isolated) {
        try { proxy = (await winIso?.resolveUnlockerProxy?.(opts)) || null; } catch {}
    }
    // Chromium session.setProxy proxyRules does not accept user:pass@ credentials;
    // upgrade to local loopback bridge when fallback upstream proxy carries credentials.
    if (proxy && proxy.source !== "agy-bridge" && (proxy.username || proxy.password)) {
        if (winIso && typeof winIso.ensureAccountNetworkBridge === "function") {
            try {
                const bridged = await winIso.ensureAccountNetworkBridge(accountId);
                if (bridged && bridged.url) proxy = bridged;
            } catch {}
        }
    }
    try {
        if (proxy && proxy.url) {
            const safeRuleUrl = (proxy.source !== "agy-bridge" && (proxy.username || proxy.password) && proxy.protocol && proxy.hostPort)
                ? `${proxy.protocol}://${proxy.hostPort}`
                : proxy.url;
            await ses.setProxy({ proxyRules: safeRuleUrl, proxyBypassRules: ISOLATED_PROXY_BYPASS_RULES });
            _proxiedSessions.add(ses);
        } else if (_proxiedSessions.has(ses)) {
            await ses.setProxy({ mode: "system" });
            _proxiedSessions.delete(ses);
        }
    } catch (err) {
        console.warn(`[TabManager] setProxy failed for [${accountId}]: ${err?.message || err}`);
    }
    return proxy;
}

async function refreshAccountSessionProxy(accountId) {
    const id = String(accountId || "").trim().toLowerCase() || "default";
    const tab = _tabs.get(id);
    if (tab && !tab.destroyed && tab.session) {
        return applyAccountSessionProxy(tab.session, id, { force: true });
    }
    if (id === "default" && session?.defaultSession) {
        if (isAccountIsolated("default")) {
            if (_proxiedSessions.has(session.defaultSession)) {
                try {
                    await session.defaultSession.setProxy({ mode: "system" });
                    _proxiedSessions.delete(session.defaultSession);
                } catch {}
            }
            return null;
        }
        return applyAccountSessionProxy(session.defaultSession, "default", { force: true });
    }
    return null;
}

async function syncAllTabProxies(force = false) {
    ensureNetworkConfigSubscription();
    const winIso = getWinIsolation();
    const entries = [..._tabs.entries()].filter(
        ([, t]) => t && !t.destroyed && t.session
    );
    if (force && winIso && typeof winIso.resetUnlockerProxyCache === "function") {
        winIso.resetUnlockerProxyCache();
    }
    const jobs = entries.map(([id, t]) => applyAccountSessionProxy(t.session, id, { force }));
    if (session?.defaultSession) {
        if (isAccountIsolated("default")) {
            if (_proxiedSessions.has(session.defaultSession)) {
                jobs.push(
                    Promise.resolve(session.defaultSession.setProxy({ mode: "system" }))
                        .then(() => { _proxiedSessions.delete(session.defaultSession); })
                        .catch(() => {})
                );
            }
        } else if (!entries.some(([, t]) => t.session === session.defaultSession)) {
            jobs.push(applyAccountSessionProxy(session.defaultSession, "default", { force }));
        }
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
    _storageManager = storageManager || _storageManager;
    const wpPort = await waitForWallpaperServerPort();
    const shellBase = `http://127.0.0.1:${wpPort}`;

    const initialWindowState = windowState.resolveInitialWindowState({
        state: options?.initialState,
    });
    const curtainColor = resolveCurtainColor() || utils.getHubCurtainColor();
    _lastCurtainColor = curtainColor;
    const wslBadge = wsl.getActiveWslDistro?.() ? ` (WSL: ${wsl.getActiveWslDistro()})` : "";

    const baseWin = new BaseWindow({
        ...(initialWindowState.x !== undefined && initialWindowState.y !== undefined
            ? { x: initialWindowState.x, y: initialWindowState.y }
            : {}),
        width: initialWindowState.width,
        height: initialWindowState.height,
        ...(initialWindowState.isFullScreen ? { fullscreen: true } : {}),
        minWidth: windowState.MIN_WINDOW_WIDTH,
        minHeight: windowState.MIN_WINDOW_HEIGHT,
        title: app.getName() + wslBadge,
        icon: path.join(__dirname, "..", "icon.png"),
        titleBarStyle: "hidden",
        titleBarOverlay: utils.isMacOS()
            ? false
            : {
                color: "#00000000",
                symbolColor: resolveOverlaySymbolColor(),
                height: _tabBarVisible ? _tabBarHeight : 32,
            },
        backgroundColor: curtainColor,
        trafficLightPosition: { x: 12, y: 12 },
    });

    _mainWin = baseWin;

    // Background curtain below tabBar
    _curtainView = new WebContentsView({
        webPreferences: { sandbox: true, javascript: false },
    });
    _curtainView.setBackgroundColor(curtainColor);
    void Promise.resolve(_curtainView.webContents.loadURL(utils.buildHubCurtainDataUrl(curtainColor))).catch(() => {});

    // Account Picker WebContentsView
    _pickerView = new WebContentsView({
        webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true,
            devTools: debugConsole.isDebugConsoleEnabled(),
            transparent: false,
            partition: "agy_shell",
        },
    });
    _pickerView.setBackgroundColor(curtainColor);
    _pickerView.webContents.setWindowOpenHandler((details) => {
        void externalUrl.openExternalSafely(details.url, "unconfirmed");
        return { action: "deny" };
    });

    // Top Tab Bar WebContentsView
    _tabBarView = new WebContentsView({
        webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true,
            devTools: debugConsole.isDebugConsoleEnabled(),
            transparent: false,
            partition: "agy_shell",
        },
    });
    _tabBarView.setBackgroundColor(curtainColor);
    _tabBarView.webContents.setWindowOpenHandler(() => ({ action: "deny" }));

    baseWin.contentView.addChildView(_curtainView);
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

    utils.registerTabHostWindow(baseWin, {
        initialView: _pickerView,
        curtainView: _curtainView,
        curtainColor,
        tabBarHeight: _tabBarVisible ? _tabBarHeight : 0,
    });
    utils.registerWindowWebContents(baseWin, _pickerView.webContents);
    utils.registerWindowWebContents(baseWin, _tabBarView.webContents);
    attachPrivacyInputSync(_pickerView.webContents);
    attachPrivacyInputSync(_tabBarView.webContents);

    syncAllViewBounds();

    const onResize = () => syncAllViewBounds();
    const onFocusSyncProxy = () => {
        if (!_isQuitting && _tabs.size > 0) {
            void syncAllTabProxies(true);
        }
    };
    const onWindowBlurResetMod = () => resetPrivacyModHeld();
    const hostContentView = baseWin.contentView;
    baseWin.on("resize", onResize);
    baseWin.on("focus", onFocusSyncProxy);
    baseWin.on("blur", onWindowBlurResetMod);
    hostContentView?.on?.("bounds-changed", onResize);
    let unsubAccountsTitle = null;
    try {
        if (typeof agyAccounts.onAccountsChanged === "function") {
            unsubAccountsTitle = agyAccounts.onAccountsChanged(() => {
                if (hasMainWindow()) updateWindowTitle();
            });
        }
    } catch {}
    ensureNetworkConfigSubscription();
    void syncAllTabProxies(false);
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
                hostContentView?.off?.("bounds-changed", onResize);
            }
        } catch {}
    };

    if (initialWindowState.isFullScreen) {
        if (!baseWin.isFullScreen?.()) baseWin.setFullScreen?.(true);
        syncAllViewBounds();
    } else if (initialWindowState.isMaximized) {
        baseWin.maximize?.();
        syncAllViewBounds();
    }

    if (options?.persistBounds !== false) {
        windowState.trackWindowState(baseWin, initialWindowState);
    }

    keybindings.registerKeybindings(baseWin, {
        createNewWindow: () => {
            showPicker();
        },
        onQuitRequested: () => {
            utils.setShowQuitConfirmation(true);
            app.quit();
        },
    });

    baseWin.on("closed", () => {
        if (_mainWin === baseWin) {
            teardownAllViews({ isQuit: _isQuitting, keepMainWinRef: false });
        }
    });

    const wpShellToken = getWallpaperEngine().getShellServerToken?.() || getWallpaperEngine().getLocalServerToken?.() || "";
    const tokenQs = wpShellToken ? `?t=${encodeURIComponent(wpShellToken)}` : "";
    _tabBarView.webContents.on("did-finish-load", () => {
        if (_privacyModHeld && isPrivacyModifierRevealEnabled()) {
            broadcastPrivacyModHeld(true, _tabBarView?.webContents);
        }
    });
    void _tabBarView.webContents.loadURL(`${shellBase}/shell/tabbar${tokenQs}`).catch(() => {});
    void _pickerView.webContents.loadURL(`${shellBase}/shell/picker${tokenQs}`).catch(() => {});

    const initialAccountId = typeof options?.initialAccountId === "string" ? options.initialAccountId.trim() : "";
    _pickerView.webContents.on("did-finish-load", () => {
        if (_viewMode !== "picker" && !_pickerView?.webContents?.isDestroyed?.()) {
            notifyTabVisibility(_pickerView.webContents, false);
        }
        if (_privacyModHeld && isPrivacyModifierRevealEnabled()) {
            broadcastPrivacyModHeld(true, _pickerView?.webContents);
        }
    });
    if (initialAccountId) {
        _pickerView.setVisible(false);
        notifyTabVisibility(_pickerView.webContents, false);
        _viewMode = "tab";
        _activeAccountId = initialAccountId;
    } else {
        _viewMode = "picker";
        _activeAccountId = "";
    }
    updateWindowTitle();
    agyAccounts.emitAccountsChanged("window-ready");
    return baseWin;
}

function showPicker() {
    if (!hasMainWindow()) return false;
    _pendingActivationSeq++;
    _pendingActivationAccountId = "__picker__";
    const prevTab = (_viewMode === "tab" && _activeAccountId) ? _tabs.get(_activeAccountId) : null;
    _viewMode = "picker";
    // Show Picker & align bounds FIRST before hiding the previous tab to prevent any 1-frame curtain flash (FOUC)
    if (_pickerView && !_pickerView.webContents?.isDestroyed?.()) {
        syncAllViewBounds();
        _pickerView.setVisible(true);
        ensureTabBarOnTop();
        notifyTabVisibility(_pickerView.webContents, true);
        utils.setActiveHubViewForWindow(_mainWin, _pickerView, _tabBarVisible ? _tabBarHeight : 0);
        utils.setHubSurfaceTransparent?.(_mainWin, false);
        try { _pickerView.webContents.focus(); } catch {}
    }
    hideBrowserViewsNotOwnedBy(null);
    if (prevTab && !prevTab.destroyed && prevTab.view) {
        prevTab.view.setVisible(false);
        notifyTabVisibility(prevTab.view.webContents, false);
    }
    updateWindowTitle();
    agyAccounts.emitAccountsChanged("show-picker");
    return true;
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

    _viewMode = "tab";
    _activeAccountId = accountId;
    _pendingActivationAccountId = accountId;
    if (expectedSeq === null) {
        _pendingActivationSeq++;
    }
    tab.activatedOnce = true;

    // Align bounds and reveal target tab BEFORE hiding previous views to prevent 1-frame FOUC flash
    syncAllViewBounds();
    tab.view.setVisible(true);
    ensureTabBarOnTop();
    utils.setActiveHubViewForWindow(_mainWin, tab.view, _tabBarVisible ? _tabBarHeight : 0);
    const hasVisibleBrowser = hideBrowserViewsNotOwnedBy(tab.wcId ?? tab.view.webContents.id);
    utils.setHubSurfaceTransparent?.(_mainWin, hasVisibleBrowser);
    notifyTabVisibility(tab.view.webContents, true);
    try { tab.view.webContents.focus(); } catch {}

    // Hide picker & pause its live wallpaper video after target tab is visible
    if (_pickerView && !_pickerView.webContents?.isDestroyed?.()) {
        _pickerView.setVisible(false);
        notifyTabVisibility(_pickerView.webContents, false);
    }

    // Hide all other account tabs & pause their wallpaper videos
    for (const [id, other] of _tabs.entries()) {
        if (id === accountId || other.destroyed || !other.view) continue;
        other.view.setVisible(false);
        notifyTabVisibility(other.view.webContents, false);
    }

    // Retarget active LS pointer, actuator, mendel sync & refresh unlocker/network proxy
    languageServer.setActiveProfileServer(accountId);
    if (tab.session) {
        void applyAccountSessionProxy(tab.session, accountId);
    }
    if (tab.lsPort > 0 && tab.lsCsrf) {
        try { mainActuator.startMainActuatorClient(tab.lsPort, tab.lsCsrf); } catch {}
        _onActiveLsChanged?.(accountId, tab.lsPort, tab.lsCsrf);
    }

    updateWindowTitle();
    agyAccounts.emitAccountsChanged("activate-tab");
    return true;
}

async function loadTabWithBootstrap(tab, targetUrl) {
    if (!tab || tab.destroyed || !tab.view?.webContents || tab.view.webContents.isDestroyed?.()) {
        return;
    }
    const token = await authBootstrap.mintBootstrapTokenForInstance(tab.lsPort, tab.lsCsrf);
    if (tab.destroyed || tab.view.webContents.isDestroyed?.()) return;
    const finalUrl = authBootstrap.withBootstrapTokenFragment(targetUrl, token);
    console.log(`[TabManager] Loading [${tab.accountId}]: ${authBootstrap.redactUrlTokens(finalUrl)}`);
    try {
        await tab.view.webContents.loadURL(finalUrl);
    } catch (err) {
        if (err?.code === "ERR_ABORTED" || err?.errno === -3 || tab.destroyed) return;
        console.warn(`[TabManager] loadURL failed for [${tab.accountId}]: ${err?.message || err}`);
    }
}

async function createAccountTabView(accountId, lsInfo, activationSeq = null) {
    const ses = configureAccountSession(accountId);
    const curtainColor = utils.getHubCurtainColor(_mainWin);
    const partition = getPartitionForAccount(accountId);

    const view = new WebContentsView({
        webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            preload: path.join(__dirname, "preload.js"),
            devTools: debugConsole.isDebugConsoleEnabled(),
            webviewTag: true,
            transparent: true,
            backgroundThrottling: false,
            ...(partition ? { partition } : {}),
        },
    });
    view.setBackgroundColor("#00000000");

    const wc = view.webContents;
    const wcId = typeof wc.id === "number" ? wc.id : null;
    const lsOrigin = `${constants.WINDOW_ORIGIN}:${lsInfo.port}`;

    const tab = {
        accountId,
        view,
        wcId,
        session: ses,
        lsPort: lsInfo.port,
        lsCsrf: lsInfo.csrf,
        lsOrigin,
        destroyed: false,
    };

    _accountIdByWc.set(wc, accountId);
    if (wcId !== null) {
        _accountIdByWcId.set(wcId, accountId);
    }
    utils.registerWindowWebContents(_mainWin, wc);
    utils.registerAccountTabWebContents(_mainWin, wc);
    attachPrivacyInputSync(wc);

    // Navigation guard: keep same-origin on this tab's LS port, send external links (like Google OAuth!) to OS browser
    const guardNav = (event) => {
        if (!event.isMainFrame || tab.destroyed || wc.isDestroyed?.()) return;
        const currentUrl = wc.getURL();
        if (externalUrl.isSameOrigin(event.url, tab.lsOrigin) || (currentUrl && externalUrl.isSameOrigin(event.url, currentUrl))) {
            return;
        }
        event.preventDefault();
        recordOAuthInitiator(accountId, event.url);
        void externalUrl.openExternalSafely(event.url, "unconfirmed");
    };
    wc.setWindowOpenHandler((details) => {
        recordOAuthInitiator(accountId, details.url);
        void externalUrl.openExternalSafely(details.url, "unconfirmed");
        return { action: "deny" };
    });
    wc.on("will-navigate", guardNav);
    wc.on("will-redirect", guardNav);

    // Inject wallpaperEngine + agyExtras bound explicitly to this tab's accountId (deduplicated per navigation)
    let lastInjectedUrl = "";
    let lastInjectPromise = null;
    wc.on("did-start-navigation", (e) => {
        if (e && e.isMainFrame) {
            lastInjectedUrl = "";
            lastInjectPromise = null;
        }
    });
    const handleInject = () => {
        if (tab.destroyed || !hasMainWindow() || wc.isDestroyed?.()) return;
        const curUrl = wc.getURL() || "";
        if (curUrl && curUrl === lastInjectedUrl) return;
        lastInjectedUrl = curUrl;
        const injectRes = getWallpaperEngine().injectWallpaperUi(wc, accountId);
        if (injectRes && typeof injectRes.then === "function") {
            lastInjectPromise = injectRes;
        }
        // Allow pre-warming tab to buffer its initial wallpaper frame; only pause other background tabs
        const isVis = (_viewMode === "tab" && _activeAccountId === accountId) || !tab.activatedOnce;
        notifyTabVisibility(wc, isVis);
        if (_viewMode === "tab" && _activeAccountId === accountId) {
            try { wc.focus(); } catch {}
        }
    };
    wc.on("dom-ready", handleInject);
    wc.on("did-finish-load", () => {
        handleInject();
        if (_privacyModHeld && isPrivacyModifierRevealEnabled()) {
            broadcastPrivacyModHeld(true, wc);
        }
    });

    // Restore & sync shared zoom level
    if (_storageManager) {
        const ZOOM_KEY = "zoomLevel";
        let restoring = false;
        wc.on("did-finish-load", async () => {
            if (tab.destroyed || wc.isDestroyed?.()) return;
            try {
                const items = await _storageManager.getItems();
                const stored = parseFloat(items[ZOOM_KEY]);
                if (!Number.isNaN(stored) && !tab.destroyed && !wc.isDestroyed?.()) {
                    restoring = true;
                    try {
                        wc.setZoomLevel(stored);
                    } finally {
                        restoring = false;
                    }
                }
            } catch {}
        });
        wc.on("zoom-changed", () => {
            if (restoring || tab.destroyed || wc.isDestroyed?.()) return;
            void _storageManager.updateItems({ [ZOOM_KEY]: String(wc.getZoomLevel()) });
        });
    }

    wc.once("destroyed", () => {
        tab.destroyed = true;
        if (wcId !== null) _accountIdByWcId.delete(wcId);
    });

    previewViewers.registerPreviewViewer(wc);

    if (!hasMainWindow()) {
        tab.destroyed = true;
        safeCloseView(view, null);
        return null;
    }

    // Mount below tabBarView; keep Picker visible only until dom-ready so there is zero blank flash
    view.setVisible(false);
    _mainWin.contentView.addChildView(view);
    ensureTabBarOnTop();

    _tabs.set(accountId, tab);
    if (!_tabOrder.includes(accountId)) {
        _tabOrder.push(accountId);
    }

    agyAccounts.updateRuntimeState(accountId, { tabOpen: true, status: "ready", lastError: "" });
    let activated = false;
    const finishActivate = () => {
        if (activated || tab.destroyed || !hasMainWindow()) return;
        activated = true;
        if (_pendingActivationAccountId && _pendingActivationAccountId !== accountId) {
            return;
        }
        if (activationSeq !== null && _pendingActivationSeq !== activationSeq && _pendingActivationAccountId !== accountId) {
            return;
        }
        activateTabView(accountId, activationSeq);
    };
    const activateNow = () => {
        if (activated || tab.destroyed || !hasMainWindow()) return;
        if (lastInjectPromise && typeof lastInjectPromise.then === "function") {
            let guardTimer = null;
            const guard = new Promise((r) => {
                guardTimer = setTimeout(r, 450);
                guardTimer.unref?.();
            });
            Promise.race([lastInjectPromise.catch(() => {}), guard]).then(() => {
                if (guardTimer) clearTimeout(guardTimer);
                finishActivate();
            });
            return;
        }
        finishActivate();
    };
    wc.once("dom-ready", activateNow);
    const fallbackTimer = setTimeout(finishActivate, 1500);
    await loadTabWithBootstrap(tab, `${tab.lsOrigin}/`);
    clearTimeout(fallbackTimer);
    activateNow();
    return tab;
}

async function openOrActivateAccount(accountId) {
    const id = String(accountId || "").trim().toLowerCase() || "default";
    const existing = _tabs.get(id);
    if (existing && !existing.destroyed && existing.view && !existing.view.webContents?.isDestroyed?.()) {
        if (!hasMainWindow()) {
            await createMainTabWindow(_storageManager);
        }
        const seqNow = ++_pendingActivationSeq;
        _pendingActivationAccountId = id;
        activateTabView(id, seqNow);
        return { ok: true, reused: true, accountId: id };
    }

    let initialAcc = agyAccounts.getAccountById(id);
    if (!initialAcc) {
        if (hasMainWindow() && getOpenAccountIds().length === 0) showPicker();
        return { ok: false, error: "not_found", message: "Account not found" };
    }

    const activationSeq = ++_pendingActivationSeq;
    _pendingActivationAccountId = id;

    if (!hasMainWindow()) {
        await createMainTabWindow(_storageManager);
    }

    const existingAfterWin = _tabs.get(id);
    if (existingAfterWin && !existingAfterWin.destroyed && existingAfterWin.view && !existingAfterWin.view.webContents?.isDestroyed?.()) {
        activateTabView(id, activationSeq);
        return { ok: true, reused: true, accountId: id };
    }

    if (_openingPromises.has(id)) {
        return _openingPromises.get(id);
    }

    const openPromise = (async () => {
        const seq = bumpTabOpSeq(id);
        let acc = agyAccounts.getAccountById(id) || initialAcc;
        if (!acc) {
            if (_pendingActivationSeq === activationSeq) _pendingActivationAccountId = _activeAccountId;
            if (getOpenAccountIds().length === 0 && hasMainWindow()) showPicker();
            return { ok: false, error: "not_found", message: "Account not found" };
        }

        // If an isolated account on Windows lacks isolated user provisioning, run one-time provisioning first
        if (isAccountIsolated(id) && acc?.isolationMode !== "legacy" && process.platform === "win32" && !acc.isolationReady) {
            agyAccounts.updateRuntimeState(id, { status: "starting", lastError: "" });
            const rep = await agyAccounts.repairAccountIsolation(id);
            if (_tabOpSeq.get(id) !== seq || _isQuitting) {
                return { ok: false, error: "cancelled", message: "Tab operation superseded" };
            }
            if (!rep.ok) {
                if (_pendingActivationSeq === activationSeq) _pendingActivationAccountId = _activeAccountId;
                agyAccounts.updateRuntimeState(id, { status: "error", lastError: rep.message || rep.error || "Provision failed" });
                if (getOpenAccountIds().length === 0 && hasMainWindow()) showPicker();
                return { ok: false, error: rep.error || "winuser_provision_failed", message: rep.message || "Windows isolation setup failed" };
            }
            acc = agyAccounts.getAccountById(id);
        }

        agyAccounts.updateRuntimeState(id, { status: "starting", lastError: "" });
        // Pre-configure session, local cert trust, CSP and unlocker proxy before LS finishes booting
        try {
            const preSes = configureAccountSession(id);
            await applyAccountSessionProxy(preSes, id);
        } catch {}

        try {
            const lsInfo = await languageServer.ensureProfileServer(id, {
                winUser: acc?.winUser || "",
                geminiDir: acc?.geminiDir || "",
                isolated: isAccountIsolated(id),
            });
            if (!hasMainWindow() || _isQuitting || _tabOpSeq.get(id) !== seq) {
                return { ok: false, error: "cancelled", message: "Window closed or tab closed while starting" };
            }
            const created = await createAccountTabView(id, lsInfo, activationSeq);
            if (!created) {
                if (getOpenAccountIds().length === 0 && hasMainWindow()) showPicker();
                return { ok: false, error: "window_closed", message: "Window was closed" };
            }
            if (_tabOpSeq.get(id) !== seq || _isQuitting) {
                // Close arrived during createAccountTabView; tear down immediately without resurrecting tab
                created.destroyed = true;
                _tabs.delete(id);
                _tabOrder = _tabOrder.filter((x) => x !== id);
                if (typeof created.wcId === "number") _accountIdByWcId.delete(created.wcId);
                let hostCv = null;
                try { hostCv = hasMainWindow() ? _mainWin.contentView : null; } catch {}
                safeCloseView(created.view, hostCv);
                return { ok: false, error: "cancelled", message: "Tab closed while loading" };
            }
            return { ok: true, reused: false, accountId: id, port: lsInfo.port };
        } catch (err) {
            if (_pendingActivationSeq === activationSeq) _pendingActivationAccountId = _activeAccountId;
            const msg = String(err?.message || err);
            console.error(`[TabManager] Failed to open account [${id}]:`, msg);
            agyAccounts.updateRuntimeState(id, { tabOpen: false, status: "error", lastError: msg });
            if (getOpenAccountIds().length === 0 && hasMainWindow()) showPicker();
            return { ok: false, error: "profile_start_failed", message: msg };
        }
    })().finally(() => {
        _openingPromises.delete(id);
    });

    _openingPromises.set(id, openPromise);
    return openPromise;
}

async function closeAccountTab(accountId, opts = {}) {
    const id = String(accountId || "").trim().toLowerCase();
    const seq = bumpTabOpSeq(id);
    let defaultStop = true;
    try {
        const _wpClose = getWallpaperEngine();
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
        const closedWcId = tab.wcId ?? tab.view?.webContents?.id;
        tab.destroyed = true;
        _tabs.delete(id);
        _tabOrder = _tabOrder.filter((x) => x !== id);

        if (typeof closedWcId === "number") {
            try {
                const { wcvBrowserRegistry } = require("./wcvBrowserRegistry");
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
    }

    if (stopServer) {
        try {
            await languageServer.stopProfileServer(id, { allowActive: true });
        } catch {}
        if (_tabOpSeq.get(id) !== seq) {
            return { ok: true, closed: id, superseded: true };
        }
        agyAccounts.updateRuntimeState(id, {
            tabOpen: false,
            status: "stopped",
            activeAgentCount: 0,
            waitingForUser: false,
            isLiveQuota: false,
            lastError: "",
        });
    } else {
        agyAccounts.updateRuntimeState(id, { tabOpen: false });
    }

    if (_viewMode === "tab" && _activeAccountId === id) {
        const remaining = getOpenAccountIds();
        if (remaining.length > 0) {
            activateTabView(remaining[remaining.length - 1]);
        } else {
            _activeAccountId = "";
            if (stopServer) {
                try { mainActuator.stopMainActuatorClient?.(); } catch {}
                try { _onActiveLsChanged?.("", 0, ""); } catch {}
            }
            showPicker();
        }
    } else {
        agyAccounts.emitAccountsChanged("close-tab");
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
    tab.lsOrigin = `${constants.WINDOW_ORIGIN}:${newPort}`;
    languageServer.setupLocalCertTrustForSession(tab.session);

    const currentUrl = tab.view.webContents.getURL();
    const targetUrl = authBootstrap.buildLsRestartWindowUrl(currentUrl, tab.lsOrigin) || `${tab.lsOrigin}/`;
    void loadTabWithBootstrap(tab, targetUrl);

    if (_viewMode === "tab" && _activeAccountId === accountId) {
        try { mainActuator.startMainActuatorClient(newPort, newCsrf); } catch {}
        _onActiveLsChanged?.(accountId, newPort, newCsrf);
    }
}

function handleInstanceExited(accountId) {
    const tab = _tabs.get(accountId);
    if (!tab || tab.destroyed) {
        agyAccounts.updateRuntimeState(accountId, {
            tabOpen: false,
            status: "stopped",
            activeAgentCount: 0,
            waitingForUser: false,
            isLiveQuota: false,
        });
        return;
    }
    agyAccounts.updateRuntimeState(accountId, {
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
        activateTabView(accId);
    }
    if (payload && senderWc && !senderWc.isDestroyed?.()) {
        try { senderWc.send("notification:clicked", payload); } catch {}
    }
    return true;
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
    for (const acc of agyAccounts.loadAccounts()) {
        total += Number(acc.activeAgentCount || 0);
    }
    return total;
}

module.exports = {
    DEFAULT_TAB_BAR_HEIGHT,
    hasMainWindow,
    getMainWindow,
    getViewMode,
    getActiveAccountId,
    getOpenAccountIds,
    getTabBarHeight,
    setTabBarHeight,
    setTabBarVisible,
    resolveCurtainColor,
    updateThemeChrome,
    updateTitleBarOverlay,
    updateWindowTitle,
    getAccountIdForWebContents,
    getTabWebContents,
    getAllTabWebContents,
    getTotalActiveAgentCount,
    setActiveLsChangedCallback,
    createMainTabWindow,
    showPicker,
    openOrActivateAccount,
    isAccountIsolated,
    getPartitionForAccount,
    activateTabView,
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
    refreshAccountSessionProxy,
    syncAllTabProxies,
    attachPrivacyInputSync,
    syncPrivacyInputState,
    resetPrivacyModHeld,
    getPrivacyModHeld: () => _privacyModHeld,
};
