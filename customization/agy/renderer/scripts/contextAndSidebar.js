// Context ring indicator, React Fiber/Redux telemetry, sidebar controls & onboarding dismissal
const __exBoot = (typeof window !== "undefined" && window.__AGY_EXTRAS_BOOT__) || globalThis.__AGY_EXTRAS_BOOT__ || {};
const PROFILE = __exBoot.profile || "default";
const BASE_URL = "http://127.0.0.1:" + Number(__exBoot.port || 0);
const API_TOKEN = String(__exBoot.apiToken ?? __exBoot.token ?? "");
const apiFetch = (pathOrUrl, opts = {}) => {
    const url = String(pathOrUrl).startsWith("http") ? pathOrUrl : (BASE_URL + pathOrUrl);
    const headers = Object.assign({}, opts.headers || {});
    if (API_TOKEN) headers["X-Agy-Token"] = API_TOKEN;
    return fetch(url, Object.assign({}, opts, { headers }));
};
const withToken = (url) => {
    if (!API_TOKEN) return url;
    return url + (url.includes("?") ? "&" : "?") + "t=" + encodeURIComponent(API_TOKEN);
};
const INITIAL_DISK_CONFIG = __exBoot.initialDiskConfig || {};
const EXT_WP_ENABLED = __exBoot.wallpaperEnabled !== false;
const EXT_MEDIA_ENABLED = __exBoot.mediaEnabled !== false;
const EXT_CONTEXT_ENABLED = __exBoot.contextEnabled !== false;
const EXT_ACCOUNTS_ENABLED = __exBoot.accountsEnabled !== false;
const EXT_PRIVACY_ENABLED = __exBoot.privacyEnabled !== undefined ? Boolean(__exBoot.privacyEnabled) : (EXT_WP_ENABLED || EXT_ACCOUNTS_ENABLED);
if (typeof window !== "undefined") {
    if (typeof window.__agyShowTopTabBar !== "boolean" && typeof __exBoot.showTopTabBar === "boolean") {
        window.__agyShowTopTabBar = __exBoot.showTopTabBar;
    }
    if (__exBoot.initialPrivacy && typeof document !== "undefined" && document.documentElement?.dataset && !document.documentElement.dataset.agyPrivacy) {
        const ip = __exBoot.initialPrivacy;
        if (ip.privacyMode) document.documentElement.dataset.agyPrivacy = "1";
        if (ip.privacyRevealMode) document.documentElement.dataset.agyPrivacyReveal = ip.privacyRevealMode;
        if (ip.privacyHideStyle) document.documentElement.dataset.agyPrivacyStyle = ip.privacyHideStyle;
        if (typeof ip.privacyHidePaths === "boolean") document.documentElement.dataset.agyPrivacyPaths = ip.privacyHidePaths ? "1" : "0";
    }
}
let isTabVisible = __exBoot.initialTabVisible !== false;
let deferredAccountsUiSync = false;
let _extrasRuntimeBooted = false;
const {
    parseRgb, relativeLuminance, contrastRatio, blendRgbOver, rgbToHex,
    getAccessibleTextPalette, ensureReadableAccentOnSurface, normalizeAdaptiveAccent,
    getAdaptiveThemeTokens, getContrastBoost, computeSurfaceLayers,
    computeEffectiveScrimOpacity, ensureReadableSyntaxColor, buildUiDesignTokens,
} = (typeof window !== "undefined" && window.__AgyContrast) || globalThis.__AgyContrast || {};

const EX_KEY = "agy_extras_v4";

const EX_DEFAULTS = {
    lang: "ru",
    showPlayer: true,
    playerPosition: "tabbar", // "tabbar" | "sidebar"
    tabbarPriority: "player", // "player" | "tabs"
    hidePlayerWhenIdle: false,
    widgetOpenMode: "click", // "click" | "hover" (unified across player, context ring & sidebar accounts)
    playerOpenMode: "click", // legacy alias kept in sync with widgetOpenMode
    hoverOpenPlayer: false,
    lyricsBarMode: "player", // "player" | "composer" | "off"
    showLyricsInBar: true,
    eqPosition: "composer", // "composer" | "header" | "off"
    composerEqSize: "small", // "small" | "large"
    composerLyricsPlacement: "overlay", // "overlay" | "above"
    composerLyricsFontSize: 13,
    composerLyricsFont: "system",
    showContextRing: true,
    showContextPercent: false,
    lyricsFontSize: 26,
    lyricsAlign: "center",
    lyricsOffsetSec: 0,
    agentPulse: true,
    audioSpectrumEnabled: true,
    audioBorderPulseEnabled: true,
    audioSensitivity: 1.0,
    sfxEnabled: false,
    sfxVolume: 0.5,
    sfxProfile: "soft", // "soft" | "glass" | "minimal"
    sfxTyping: true,
    sfxUiClicks: true,
    sfxAgentEvents: true,
};

function sanitizeComposerFontValue(raw) {
    if (typeof raw !== "string") return "";
    const clean = raw.trim().slice(0, 140);
    if (!clean || clean === "system") return "system";
    if (/[{};<>\\\r\n\0]/.test(clean) || /url\s*\(|expression\s*\(/i.test(clean)) return "";
    return clean;
}

const exState = {
    ...EX_DEFAULTS,
    onboardingDismissed: false,
    onboardingAcceptedV2: false,
    onboardingDismissedProfiles: {},
};

function getWidgetOpenMode() {
    const raw = exState.widgetOpenMode || exState.playerOpenMode;
    if (raw === "hover" || raw === "click") return raw;
    return exState.hoverOpenPlayer ? "hover" : "click";
}
function isHoverOpenMode() {
    return getWidgetOpenMode() === "hover";
}

const _popoverControllers = new Set();

function syncAllPopoverOpenModes() {
    for (const ctrl of _popoverControllers) {
        try { ctrl.syncMode(); } catch {}
    }
    if (typeof syncCardModeOnPrefChange === "function") {
        try { syncCardModeOnPrefChange(); } catch {}
    }
}

/**
 * Unified strict trigger controller for floating widget popovers:
 * - "click" mode: ONLY click / keyboard (Enter/Space) toggles open; hover NEVER opens or closes.
 * - "hover" mode: ONLY hover enter/leave opens & closes; trigger clicks / Enter / Space NEVER pin, toggle, or close.
 * - Live mode switch immediately clears stale pinned/hover state.
 */
function createPopoverTriggerController(opts) {
    const {
        getTrigger,
        getPopover,
        onOpen,
        onClose,
        isOpen,
        canCloseOnHoverLeave,
        openDelayMs = 45,
        closeDelayMs = 190,
        onStateChange,
    } = opts || {};
    let pinned = false;
    let hoverOpen = false;
    let openTimer = null;
    let closeTimer = null;

    const clearTimers = () => {
        if (openTimer) { clearTimeout(openTimer); openTimer = null; }
        if (closeTimer) { clearTimeout(closeTimer); closeTimer = null; }
    };
    const isHovered = () => {
        const t = typeof getTrigger === "function" ? getTrigger() : null;
        const p = typeof getPopover === "function" ? getPopover() : null;
        try {
            if (t && t.isConnected && typeof t.matches === "function" && t.matches(":hover")) return true;
            if (p && p.isConnected && typeof p.matches === "function" && p.matches(":hover")) return true;
        } catch {}
        return false;
    };
    const emitState = () => {
        if (typeof onStateChange === "function") {
            try { onStateChange({ pinned, hoverOpen, open: Boolean(isOpen?.()) }); } catch {}
        }
    };
    const openNow = (asPinned) => {
        clearTimers();
        if (isHoverOpenMode()) {
            pinned = false;
            hoverOpen = true;
        } else {
            pinned = Boolean(asPinned);
            hoverOpen = !pinned;
        }
        try { onOpen?.({ pinned, hoverOpen }); } catch {}
        emitState();
    };
    const closeNow = (force = false) => {
        clearTimers();
        if (!force && !isHoverOpenMode() && pinned) return;
        pinned = false;
        hoverOpen = false;
        try { onClose?.(); } catch {}
        emitState();
    };

    const ctrl = {
        isPinned: () => pinned,
        isHoverOpen: () => hoverOpen,
        clearTimers,
        handleTriggerClick(e) {
            if (e && typeof e.stopPropagation === "function") e.stopPropagation();
            if (isHoverOpenMode()) return false;
            if (pinned || Boolean(isOpen?.())) closeNow(true);
            else openNow(true);
            return true;
        },
        handleTriggerKeydown(e) {
            if (!e || (e.key !== "Enter" && e.key !== " ")) return false;
            e.preventDefault();
            if (isHoverOpenMode()) return false;
            return ctrl.handleTriggerClick(e);
        },
        handleTriggerEnter() {
            if (!isHoverOpenMode()) return false;
            if (closeTimer) { clearTimeout(closeTimer); closeTimer = null; }
            if (Boolean(isOpen?.())) {
                hoverOpen = true;
                pinned = false;
                return true;
            }
            if (openTimer) clearTimeout(openTimer);
            const delay = Math.max(0, Number(openDelayMs) || 0);
            if (delay === 0) {
                openNow(false);
            } else {
                openTimer = setTimeout(() => {
                    openTimer = null;
                    if (!isHoverOpenMode()) return;
                    openNow(false);
                }, delay);
            }
            return true;
        },
        handleTriggerLeave() {
            if (!isHoverOpenMode()) return false;
            if (openTimer) { clearTimeout(openTimer); openTimer = null; }
            if (closeTimer) clearTimeout(closeTimer);
            closeTimer = setTimeout(() => {
                closeTimer = null;
                if (!isHoverOpenMode()) return;
                if (typeof canCloseOnHoverLeave === "function" && !canCloseOnHoverLeave()) return;
                if (isHovered()) return;
                closeNow(true);
            }, Math.max(0, Number(closeDelayMs) || 0));
            return true;
        },
        handlePopoverEnter() {
            if (!isHoverOpenMode()) return false;
            if (closeTimer) { clearTimeout(closeTimer); closeTimer = null; }
            return true;
        },
        handlePopoverLeave() {
            if (!isHoverOpenMode()) return false;
            return ctrl.handleTriggerLeave();
        },
        handleOutsideMousedown(target) {
            if (!Boolean(isOpen?.())) return false;
            const t = typeof getTrigger === "function" ? getTrigger() : null;
            const p = typeof getPopover === "function" ? getPopover() : null;
            if ((t && t.contains && t.contains(target)) || (p && p.contains && p.contains(target))) return false;
            closeNow(true);
            return true;
        },
        handleEscape() {
            if (!Boolean(isOpen?.())) return false;
            closeNow(true);
            return true;
        },
        close(force = true) {
            closeNow(force);
        },
        syncMode() {
            clearTimers();
            if (isHoverOpenMode()) {
                if (pinned) {
                    pinned = false;
                    if (Boolean(isOpen?.()) && !isHovered()) {
                        closeNow(true);
                    } else if (Boolean(isOpen?.())) {
                        hoverOpen = true;
                        emitState();
                    }
                }
            } else {
                if (hoverOpen && !pinned && Boolean(isOpen?.())) {
                    closeNow(true);
                } else {
                    hoverOpen = false;
                    emitState();
                }
            }
        },
        destroy() {
            clearTimers();
            _popoverControllers.delete(ctrl);
        },
    };
    _popoverControllers.add(ctrl);
    return ctrl;
}

function applyWidgetOpenModeFromSource(src) {
    if (!src || typeof src !== "object") return false;
    let mode = null;
    if (src.widgetOpenMode === "click" || src.widgetOpenMode === "hover") mode = src.widgetOpenMode;
    else if (src.playerOpenMode === "click" || src.playerOpenMode === "hover") mode = src.playerOpenMode;
    else if (typeof src.hoverOpenPlayer === "boolean") mode = src.hoverOpenPlayer ? "hover" : "click";
    if (!mode) return false;
    exState.widgetOpenMode = mode;
    exState.playerOpenMode = mode;
    exState.hoverOpenPlayer = mode === "hover";
    return true;
}

if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
    document.addEventListener("keydown", (e) => {
        if (e.key !== "Escape") return;
        for (const ctrl of _popoverControllers) {
            try { ctrl.handleEscape(); } catch {}
        }
    });
}

function applySavedObject(src) {
    if (!src || typeof src !== "object") return;
    if (src.lang === "en" || src.lang === "ru") exState.lang = src.lang;
    if (typeof src.showPlayer === "boolean") exState.showPlayer = src.showPlayer;
    if (src.playerPosition === "tabbar" || src.playerPosition === "sidebar") exState.playerPosition = src.playerPosition;
    if (src.tabbarPriority === "player" || src.tabbarPriority === "tabs") exState.tabbarPriority = src.tabbarPriority;
    if (typeof src.hidePlayerWhenIdle === "boolean") exState.hidePlayerWhenIdle = src.hidePlayerWhenIdle;
    applyWidgetOpenModeFromSource(src);
    const srcLm = src.lyricsBarMode === "hidden" ? "off" : src.lyricsBarMode;
    if (srcLm === "player" || srcLm === "composer" || srcLm === "off") {
        exState.lyricsBarMode = srcLm;
        exState.showLyricsInBar = srcLm !== "off";
    } else if (typeof src.showLyricsInBar === "boolean") {
        exState.showLyricsInBar = src.showLyricsInBar;
        exState.lyricsBarMode = src.showLyricsInBar ? "player" : "off";
    }
    const srcEqPos = src.eqPosition === "player" ? "header" : (src.eqPosition === "hidden" ? "off" : src.eqPosition);
    if (srcEqPos === "composer" || srcEqPos === "header" || srcEqPos === "off") exState.eqPosition = srcEqPos;
    const srcEqSz = src.composerEqSize === "compact" ? "small" : src.composerEqSize;
    if (srcEqSz === "small" || srcEqSz === "large") exState.composerEqSize = srcEqSz;
    if (src.composerLyricsPlacement === "overlay" || src.composerLyricsPlacement === "above") exState.composerLyricsPlacement = src.composerLyricsPlacement;
    if (Number.isFinite(Number(src.composerLyricsFontSize))) exState.composerLyricsFontSize = Math.max(11, Math.min(20, Math.round(Number(src.composerLyricsFontSize))));
    if (typeof src.composerLyricsFont === "string") {
        const cleanFont = sanitizeComposerFontValue(src.composerLyricsFont);
        if (cleanFont) exState.composerLyricsFont = cleanFont;
    }
    if (typeof src.showContextRing === "boolean") exState.showContextRing = src.showContextRing;
    if (typeof src.showContextPercent === "boolean") exState.showContextPercent = src.showContextPercent;
    if (Number.isFinite(Number(src.lyricsFontSize))) exState.lyricsFontSize = Math.max(18, Math.min(36, Math.round(Number(src.lyricsFontSize))));
    if (src.lyricsAlign === "left" || src.lyricsAlign === "center") exState.lyricsAlign = src.lyricsAlign;
    if (Number.isFinite(Number(src.lyricsOffsetSec))) exState.lyricsOffsetSec = Math.max(-5, Math.min(5, Math.round(Number(src.lyricsOffsetSec) * 4) / 4));
    if (typeof src.agentPulse === "boolean") exState.agentPulse = src.agentPulse;
    if (typeof src.audioSpectrumEnabled === "boolean") exState.audioSpectrumEnabled = src.audioSpectrumEnabled;
    if (typeof src.audioBorderPulseEnabled === "boolean") exState.audioBorderPulseEnabled = src.audioBorderPulseEnabled;
    if (Number.isFinite(Number(src.audioSensitivity))) {
        exState.audioSensitivity = Math.max(0.2, Math.min(2.5, Math.round(Number(src.audioSensitivity) * 20) / 20));
    }
    if (typeof src.sfxEnabled === "boolean") exState.sfxEnabled = src.sfxEnabled;
    if (Number.isFinite(Number(src.sfxVolume))) exState.sfxVolume = Math.max(0, Math.min(1, Number(src.sfxVolume)));
    if (src.sfxProfile === "soft" || src.sfxProfile === "glass" || src.sfxProfile === "minimal") exState.sfxProfile = src.sfxProfile;
    if (typeof src.sfxTyping === "boolean") exState.sfxTyping = src.sfxTyping;
    if (typeof src.sfxUiClicks === "boolean") exState.sfxUiClicks = src.sfxUiClicks;
    if (typeof src.sfxAgentEvents === "boolean") exState.sfxAgentEvents = src.sfxAgentEvents;
    if (src.onboardingDismissed === true) exState.onboardingDismissed = true;
    if (src.onboardingAcceptedV2 === true) {
        exState.onboardingAcceptedV2 = true;
        exState.onboardingDismissed = true;
    }
    if (src.onboardingDismissedProfiles && typeof src.onboardingDismissedProfiles === "object") {
        exState.onboardingDismissedProfiles = Object.assign({}, exState.onboardingDismissedProfiles, src.onboardingDismissedProfiles);
    }
}

try {
    const saved = JSON.parse(localStorage.getItem(EX_KEY) || "{}");
    if (saved && typeof saved === "object") {
        if (typeof saved.showContextPercent === "boolean") exState.showContextPercent = saved.showContextPercent;
        applySavedObject(saved);
    }
} catch {}
// Disk config is shared across all dynamic ports and takes precedence
applySavedObject(INITIAL_DISK_CONFIG);

function syncOnboardingAcceptedFlag() {
    try {
        if (typeof document !== "undefined" && document.documentElement?.dataset) {
            document.documentElement.dataset.agyOnboardingAccepted = isOnboardingAccepted() ? "1" : "0";
        }
    } catch {}
}

function isOnboardingAccepted() {
    return Boolean(
        exState.onboardingDismissed ||
        exState.onboardingAcceptedV2 ||
        (exState.onboardingDismissedProfiles && exState.onboardingDismissedProfiles[PROFILE])
    );
}
syncOnboardingAcceptedFlag();

function markOnboardingAccepted() {
    exState.onboardingDismissed = true;
    exState.onboardingAcceptedV2 = true;
    if (!exState.onboardingDismissedProfiles || typeof exState.onboardingDismissedProfiles !== "object") {
        exState.onboardingDismissedProfiles = {};
    }
    exState.onboardingDismissedProfiles[PROFILE] = true;
    syncOnboardingAcceptedFlag();
    saveEx();
}

function computeExtrasSig(st) {
    if (!st || typeof st !== "object") return "";
    return [
        st.lang || "ru",
        st.showPlayer ? 1 : 0,
        st.playerPosition || "tabbar",
        st.tabbarPriority || "player",
        st.hidePlayerWhenIdle ? 1 : 0,
        st.widgetOpenMode || st.playerOpenMode || (st.hoverOpenPlayer ? "hover" : "click"),
        st.lyricsBarMode || (st.showLyricsInBar === false ? "off" : "player"),
        st.showLyricsInBar ? 1 : 0,
        st.eqPosition || "composer",
        st.composerEqSize || "small",
        st.composerLyricsPlacement || "overlay",
        Number(st.composerLyricsFontSize) || 13,
        st.composerLyricsFont || "system",
        st.showContextRing ? 1 : 0,
        st.showContextPercent ? 1 : 0,
        Number(st.lyricsFontSize) || 26,
        st.lyricsAlign || "center",
        Number(st.lyricsOffsetSec) || 0,
        st.agentPulse !== false ? 1 : 0,
        st.audioSpectrumEnabled !== false ? 1 : 0,
        st.audioBorderPulseEnabled !== false ? 1 : 0,
        Math.round(Math.max(0.2, Math.min(2.5, Number(st.audioSensitivity ?? 1.0))) * 20),
        st.sfxEnabled ? 1 : 0,
        Math.round(Math.max(0, Math.min(1, Number(st.sfxVolume ?? 0.5))) * 100),
        st.sfxProfile || "soft",
        st.sfxTyping !== false ? 1 : 0,
        st.sfxUiClicks !== false ? 1 : 0,
        st.sfxAgentEvents !== false ? 1 : 0,
        st.onboardingDismissed ? 1 : 0,
        st.onboardingAcceptedV2 ? 1 : 0,
    ].join("|");
}

let lastAppliedExtrasSig = computeExtrasSig(exState);

function saveEx(extraFlags = null) {
    lastAppliedExtrasSig = computeExtrasSig(exState);
    window.__agyLastExtrasSaveTs = Date.now();
    try { localStorage.setItem(EX_KEY, JSON.stringify(exState)); } catch {}
    const payload = extraFlags && extraFlags._reset === true
        ? Object.assign({}, exState, { _reset: true })
        : exState;
    try {
        apiFetch("/extras/config", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
        }).catch(() => {});
    } catch {}
}

const isRu = () => exState.lang !== "en";
const esc = (s) => String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const escHtml = esc;

if (window.__agyI18n) window.__agyI18n.setLang(exState.lang);

window.addEventListener("agy-set-lang", (e) => {
    const next = e.detail?.lang === "en" ? "en" : "ru";
    const changed = next !== exState.lang;
    exState.lang = next;
    if (window.__agyI18n) window.__agyI18n.setLang(next);
    if (e.detail?.persist !== false && changed) {
        saveEx();
    }
    refreshAllCustomLabels();
});

function notifyExtrasSynced() {
    try {
        window.dispatchEvent(new CustomEvent("agy-extras-synced", { detail: Object.assign({}, exState) }));
    } catch {}
}

window.addEventListener("agy-extras-pref", (e) => {
    const d = e.detail || {};
    if (typeof d.showPlayer === "boolean") exState.showPlayer = d.showPlayer;
    if (d.playerPosition === "tabbar" || d.playerPosition === "sidebar") exState.playerPosition = d.playerPosition;
    if (d.tabbarPriority === "player" || d.tabbarPriority === "tabs") exState.tabbarPriority = d.tabbarPriority;
    if (typeof d.hidePlayerWhenIdle === "boolean") exState.hidePlayerWhenIdle = d.hidePlayerWhenIdle;
    if (applyWidgetOpenModeFromSource(d)) {
        syncAllPopoverOpenModes();
    }
    const lmVal = d.lyricsBarMode === "hidden" ? "off" : d.lyricsBarMode;
    if (lmVal === "player" || lmVal === "composer" || lmVal === "off") {
        exState.lyricsBarMode = lmVal;
        exState.showLyricsInBar = lmVal !== "off";
    } else if (typeof d.showLyricsInBar === "boolean") {
        exState.showLyricsInBar = d.showLyricsInBar;
        exState.lyricsBarMode = d.showLyricsInBar ? "player" : "off";
    }
    const eqPosVal = d.eqPosition === "player" ? "header" : (d.eqPosition === "hidden" ? "off" : d.eqPosition);
    if (eqPosVal === "composer" || eqPosVal === "header" || eqPosVal === "off") exState.eqPosition = eqPosVal;
    const eqSzVal = d.composerEqSize === "compact" ? "small" : d.composerEqSize;
    if (eqSzVal === "small" || eqSzVal === "large") exState.composerEqSize = eqSzVal;
    if (d.composerLyricsPlacement === "overlay" || d.composerLyricsPlacement === "above") exState.composerLyricsPlacement = d.composerLyricsPlacement;
    if (Number.isFinite(Number(d.composerLyricsFontSize))) exState.composerLyricsFontSize = Math.max(11, Math.min(20, Math.round(Number(d.composerLyricsFontSize))));
    if (typeof d.composerLyricsFont === "string") {
        const cleanFont = sanitizeComposerFontValue(d.composerLyricsFont);
        if (cleanFont) exState.composerLyricsFont = cleanFont;
    }
    if (typeof d.showContextRing === "boolean") exState.showContextRing = d.showContextRing;
    if (typeof d.showContextPercent === "boolean") exState.showContextPercent = d.showContextPercent;
    if (Number.isFinite(Number(d.lyricsFontSize))) exState.lyricsFontSize = Math.max(18, Math.min(36, Math.round(Number(d.lyricsFontSize))));
    if (d.lyricsAlign === "left" || d.lyricsAlign === "center") exState.lyricsAlign = d.lyricsAlign;
    if (Number.isFinite(Number(d.lyricsOffsetSec))) exState.lyricsOffsetSec = Math.max(-5, Math.min(5, Math.round(Number(d.lyricsOffsetSec) * 4) / 4));
    if (typeof d.agentPulse === "boolean") exState.agentPulse = d.agentPulse;
    if (typeof d.audioSpectrumEnabled === "boolean") exState.audioSpectrumEnabled = d.audioSpectrumEnabled;
    if (typeof d.audioBorderPulseEnabled === "boolean") exState.audioBorderPulseEnabled = d.audioBorderPulseEnabled;
    if (Number.isFinite(Number(d.audioSensitivity))) {
        exState.audioSensitivity = Math.max(0.2, Math.min(2.5, Math.round(Number(d.audioSensitivity) * 20) / 20));
    }
    if (typeof d.sfxEnabled === "boolean") exState.sfxEnabled = d.sfxEnabled;
    if (Number.isFinite(Number(d.sfxVolume))) exState.sfxVolume = Math.max(0, Math.min(1, Number(d.sfxVolume)));
    if (d.sfxProfile === "soft" || d.sfxProfile === "glass" || d.sfxProfile === "minimal") exState.sfxProfile = d.sfxProfile;
    if (typeof d.sfxTyping === "boolean") exState.sfxTyping = d.sfxTyping;
    if (typeof d.sfxUiClicks === "boolean") exState.sfxUiClicks = d.sfxUiClicks;
    if (typeof d.sfxAgentEvents === "boolean") exState.sfxAgentEvents = d.sfxAgentEvents;
    if (exState.sfxEnabled) preloadSfxProfile(exState.sfxProfile);
    if (typeof applyLyricsPrefs === "function") applyLyricsPrefs();
    if (typeof updateProgressUi === "function") updateProgressUi(true);
    saveEx();
    applyExtrasVisibility();
    mountAndSyncComposerEq();
    updateContextRingUi();
    if (typeof syncAgentPulseState === "function") syncAgentPulseState(true);
    notifyExtrasSynced();
});

window.addEventListener("agy-extras-reset", (ev) => {
    const keepLang = ev?.detail?.preserveLang && (exState.lang === "ru" || exState.lang === "en")
        ? exState.lang
        : null;
    Object.assign(exState, EX_DEFAULTS);
    if (keepLang) exState.lang = keepLang;
    if (window.__agyI18n) window.__agyI18n.setLang(exState.lang);
    syncAllPopoverOpenModes();
    if (typeof applyLyricsPrefs === "function") applyLyricsPrefs();
    saveEx({ _reset: true });
    applyExtrasVisibility();
    mountAndSyncComposerEq();
    updateContextRingUi();
    refreshAllCustomLabels();
    if (typeof syncAgentPulseState === "function") syncAgentPulseState(true);
    if (typeof scheduleSidebarAndComposerSync === "function") scheduleSidebarAndComposerSync(true);
    notifyExtrasSynced();
});

window.addEventListener("agy-visual-vars-applied", () => {
    if (typeof scheduleSidebarAndComposerSync === "function") scheduleSidebarAndComposerSync(true);
});

window.addEventListener("agy-visual-sync", () => {
    if (typeof syncAgentPulseState === "function") syncAgentPulseState(true, { resetTransient: true });
    if (typeof syncPlayerPlacement === "function") syncPlayerPlacement();
});

window.__agyGetExtrasState = () => Object.assign({}, exState);

// ===== React Fiber / Redux Live Introspection =====
let cachedStore = null;

function getReactFiber(domEl) {
    if (!domEl) return null;
    for (const k of Object.keys(domEl)) {
        if (k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$")) return domEl[k];
    }
    return null;
}

function findReduxStore() {
    if (cachedStore && typeof cachedStore.getState === "function") return cachedStore;
    const root = document.getElementById("root");
    const start = getReactFiber(root) || getReactFiber(root && root.firstElementChild);
    if (!start) return null;
    const stack = [start];
    let visited = 0;
    while (stack.length && visited < 400) {
        const f = stack.pop();
        visited++;
        if (!f) continue;
        const val = f.memoizedProps?.value;
        if (val && typeof val === "object") {
            if (val.store && typeof val.store.getState === "function") { cachedStore = val.store; return cachedStore; }
            if (typeof val.getState === "function" && typeof val.dispatch === "function") { cachedStore = val; return cachedStore; }
        }
        if (f.memoizedProps?.store && typeof f.memoizedProps.store.getState === "function") { cachedStore = f.memoizedProps.store; return cachedStore; }
        if (f.child) stack.push(f.child);
        if (f.sibling) stack.push(f.sibling);
    }
    return null;
}

let cachedCascadeAnchorEl = null;
let cachedCascadeCtxVal = null;
let cachedCascadeCtxTs = 0;

function findCascadeContextFromDom(preferredAnchor = null) {
    const now = Date.now();
    if (
        cachedCascadeCtxVal &&
        cachedCascadeAnchorEl &&
        cachedCascadeAnchorEl.isConnected !== false &&
        (!preferredAnchor || preferredAnchor === cachedCascadeAnchorEl) &&
        (now - cachedCascadeCtxTs) < 1000
    ) {
        return cachedCascadeCtxVal;
    }
    const anchor = preferredAnchor || document.querySelector('.surface-composer') || document.querySelector('[data-testid="voice-live-pill"]') || document.querySelector('button[data-testid="send-button"]') || document.querySelector('[data-main-content-body]') || document.getElementById("root");
    let f = getReactFiber(anchor);
    let hops = 0;
    while (f && hops < 120) {
        hops++;
        const val = f.memoizedProps?.value;
        if (val && typeof val === "object" && val.cascadeContext && val.cascadeContext.state) {
            cachedCascadeAnchorEl = anchor;
            cachedCascadeCtxVal = val;
            cachedCascadeCtxTs = now;
            return val;
        }
        if (f.memoizedProps && f.memoizedProps.cascadeContext && f.memoizedProps.cascadeContext.state) {
            cachedCascadeAnchorEl = anchor;
            cachedCascadeCtxVal = f.memoizedProps;
            cachedCascadeCtxTs = now;
            return f.memoizedProps;
        }
        f = f.return;
    }
    cachedCascadeAnchorEl = null;
    cachedCascadeCtxVal = null;
    cachedCascadeCtxTs = 0;
    return null;
}

function inferModelMaxTokens(modelLabel) {
    const s = String(modelLabel || "").toLowerCase();
    if (s.includes("1m") || s.includes("1,000,000")) return 1000000;
    if (s.includes("2m")) return 2000000;
    if (s.includes("gemini")) return 1000000;
    if (s.includes("argon") || s.includes("carbon") || s.includes("neon") || s.includes("orchestrator") || s.includes("оркестратор")) return 1000000;
    if (s.includes("claude-3-5-sonnet") || s.includes("claude-3.5-sonnet") || s.includes("claude-3-7") || s.includes("claude-3.7") || s.includes("sonnet")) return 200000;
    if (s.includes("claude-3-opus") || s.includes("opus")) return 200000;
    if (s.includes("claude-3-haiku") || s.includes("haiku")) return 200000;
    if (s.includes("claude")) return 200000;
    if (s.includes("gpt-4.1") || s.includes("gpt-5")) return 1000000;
    if (s.includes("gpt-4o") || s.includes("o1") || s.includes("o3") || s.includes("o4")) return 200000;
    if (s.includes("deepseek")) return 128000;
    return 200000;
}

function detectAgentAttentionState(st) {
    let waitingForUser = false;
    let runningCount = null;
    try {
        const summaries = st?.cascade?.summaries || st?.trajectories?.summaries || st?.conversations?.byId || st?.conversations?.items || null;
        if (summaries && typeof summaries === "object") {
            let active = 0;
            const vals = Array.isArray(summaries) ? summaries : Object.values(summaries);
            for (const s of vals) {
                if (!s || typeof s !== "object") continue;
                const statusStr = String(s.status || s.runStatus || s.state || "").toUpperCase();
                if (statusStr.includes("WAITING") || statusStr.includes("PENDING_USER") || statusStr.includes("NEEDS_INPUT") || s.waitingForUser === true || s.needsUserAttention === true) {
                    waitingForUser = true;
                }
                if (statusStr.includes("RUNNING") || statusStr.includes("IN_PROGRESS") || s.isRunning === true) {
                    active++;
                }
            }
            if (active > 0) runningCount = active;
        }
    } catch {}
    if (!waitingForUser) {
        try {
            // Detect visible approval / proceed prompts in DOM outside Settings & Sidebar
            const waitingEls = document.querySelectorAll('[data-testid*="approval"] button, [data-testid="permission-prompt"] button, [data-status="waiting"]');
            for (let i = 0; i < waitingEls.length; i++) {
                const el = waitingEls[i];
                if (el && !el.disabled && !isProtectedAgyUiNode(el) && isNodeVisibleQuick(el)) {
                    waitingForUser = true;
                    break;
                }
            }
        } catch {}
    }
    return { waitingForUser, runningCount };
}

function getLiveUserInfo() {
    try {
        const store = findReduxStore();
        const st = store?.getState?.();
        const parsed = extractUserTelemetryFromUserStatus(st?.userStatus);
        if (parsed) {
            const attn = detectAgentAttentionState(st);
            return {
                ...parsed,
                waitingForUser: attn.waitingForUser,
                ...(attn.runningCount !== null ? { activeAgentCount: attn.runningCount } : {}),
            };
        }
    } catch {}
    try {
        const ctx = findCascadeContextFromDom();
        const parsed = extractUserTelemetryFromUserStatus(ctx?.userStatus);
        if (parsed) {
            return { ...parsed, waitingForUser: false };
        }
    } catch {}
    return null;
}

var contextDomTextDirty = true;
var cachedDomTextEstimate = { main: null, childCount: -1, lastChild: null, chars: 0, words: 0, usedEst: 0, ts: 0 };
var agentPulseDomDirty = true;
var lastFullAgentPollTs = 0;

function getLiveContextInfo() {
    if (!EXT_CONTEXT_ENABLED) {
        return { usedTokens: 0, maxTokens: 200000, pct: 0, leftTokens: 200000, isExact: false, modelLabel: "", tokenGroups: [], chars: 0, words: 0 };
    }
    let usedTokens = 0, maxTokens = 0, isExact = false, modelLabel = "", tokenGroups = [];
    try {
        const ctx = findCascadeContextFromDom();
        const asp = ctx?.cascadeContext?.state?.agentStateProvider;
        const aState = asp && typeof asp.getState === "function" ? asp.getState() : null;
        const cwu = aState?.contextWindowUsage;
        if (cwu) {
            const u = Number(cwu.estimatedTokensUsed || cwu.estimated_tokens_used || 0);
            const m = Number(cwu.maxContextTokens || cwu.max_context_tokens || 0);
            if (u > 0) { usedTokens = u; isExact = true; }
            if (m > 0) maxTokens = m;
            if (Array.isArray(cwu.tokenGroups) && cwu.tokenGroups.length) {
                tokenGroups = cwu.tokenGroups.filter((g) => Number(g.numTokens) > 0);
            }
        }
        const selModel = ctx?.cascadeContext?.state?.selectedModel;
        if (selModel) {
            modelLabel = typeof selModel === "string" ? selModel : (selModel.label || selModel.customLabel || "");
        }
    } catch {}

    try {
        const store = findReduxStore();
        const st = store?.getState?.();
        if (st) {
            const configs = st.userStatus?.cascadeModelConfigData?.clientModelConfigs || [];
            const ms = st.modelSelection;
            const byConv = ms?.byConversation || {};
            const selectedRow = document.querySelector('[data-selected="true"]');
            const selectedConvId = selectedRow ? selectedRow.getAttribute("data-conversation-id") : "";
            const activeConvKey = selectedConvId && Object.prototype.hasOwnProperty.call(byConv, selectedConvId) ? selectedConvId : undefined;
            const activeSel = (activeConvKey && byConv[activeConvKey]) || ms?.default;
            if (activeSel) {
                const cfgMatch = configs.find((c) => c.modelOrAlias?.value === activeSel.model || c.modelId === activeSel.model);
                if (!modelLabel) modelLabel = activeSel.customLabel || cfgMatch?.label || "";
                if (!maxTokens && activeSel.contextWindow) {
                    const parsed = parseInt(String(activeSel.contextWindow).replace(/[^0-9]/g, ""), 10);
                    if (String(activeSel.contextWindow).toLowerCase().includes("m") && parsed > 0 && parsed <= 10) maxTokens = parsed * 1000000;
                    else if (String(activeSel.contextWindow).toLowerCase().includes("k") && parsed > 0) maxTokens = parsed * 1000;
                }
            }
        }
    } catch {}

    if (!modelLabel) {
        const modelBtn = Array.from(document.querySelectorAll('.surface-composer button, [data-testid*="model"]'))
            .find((b) => /gemini|claude|gpt|deepseek|sonnet|opus|flash|pro|neon|argon|carbon|orchestrator/i.test(b.textContent || ""));
        if (modelBtn) modelLabel = (modelBtn.textContent || "").trim().replace(/\s+/g, " ").slice(0, 40);
    }

    if (!maxTokens) maxTokens = inferModelMaxTokens(modelLabel);

    const main = document.querySelector("[data-main-content-body]");
    const ctxPopEl = document.getElementById("agy-ctx-pop");
    const popVisible = ctxPopEl?.style.display === "block";
    const needDomEstimate = !usedTokens || popVisible;
    let chars = 0;
    let words = 0;
    if (main && needDomEstimate) {
        const curChildCount = main.childElementCount || 0;
        const curLastChild = main.lastElementChild || main.lastChild || null;
        const canReuseDomEst =
            !popVisible &&
            !contextDomTextDirty &&
            cachedDomTextEstimate.main === main &&
            cachedDomTextEstimate.childCount === curChildCount &&
            cachedDomTextEstimate.lastChild === curLastChild &&
            (Date.now() - cachedDomTextEstimate.ts) < 5000;
        if (canReuseDomEst) {
            chars = cachedDomTextEstimate.chars;
            words = cachedDomTextEstimate.words;
            if (!usedTokens) usedTokens = cachedDomTextEstimate.usedEst;
        } else {
            const rawText = (main.textContent || "").trim();
            chars = rawText.length;
            words = rawText ? rawText.split(/\s+/).length : 0;
            let estTokens = 0;
            if (chars > 0) {
                let cyrCount = 0;
                for (let i = 0; i < chars; i++) {
                    const cc = rawText.charCodeAt(i);
                    if (cc >= 0x0400 && cc <= 0x04FF) cyrCount++;
                }
                const otherCount = Math.max(0, chars - cyrCount);
                estTokens = Math.round(cyrCount / 2.8 + otherCount / 4.0);
            }
            cachedDomTextEstimate = { main, childCount: curChildCount, lastChild: curLastChild, chars, words, usedEst: estTokens, ts: Date.now() };
            contextDomTextDirty = false;
            if (!usedTokens) usedTokens = estTokens;
        }
    }

    const leftTokens = Math.max(0, maxTokens - usedTokens);
    const pct = maxTokens > 0 ? Math.min(100, Math.max(0, (usedTokens / maxTokens) * 100)) : 0;

    return { usedTokens, maxTokens, leftTokens, pct, isExact, modelLabel: cleanModelLabel(modelLabel) || "Default", tokenGroups, chars, words };
}

function classifyTierType(tier) {
    if (!tier) return "trial";
    const s = [
        typeof tier === "string" ? tier : "",
        tier.id,
        tier.name,
        tier.planName,
        tier.teamsTier,
    ].filter(Boolean).join(" ").toLowerCase();
    if (!s) return "trial";
    if (s.includes("ultra")) return "ultra";
    if (s.includes("pro") || s.includes("plus") || s.includes("paid") || s.includes("business") || s.includes("team") || s.includes("standard")) return "pro";
    return "trial";
}

function cleanModelLabel(label) {
    if (!label || typeof label !== "string") return "";
    let s = label.trim();

    if (/^(?:orchestrator|оркестратор)(?:\s|$|\(|\:|\-)/i.test(s)) {
        s = s.replace(/\s*\((?:neon|неон)\)/gi, "")
             .replace(/\s*-\s*(?:neon|неон)/gi, "")
             .replace(/\s*:\s*(?:neon|неон)/gi, "")
             .replace(/\b(?:gemini\s+4\s+neon|neon|неон)\b/gi, "")
             .trim();
    }

    s = s.replace(/\s*\((?:extra\s+high|ultra\s+high|high|medium|low|максимальный|высокий|средний|низкий)\)/gi, "")
         .replace(/\s*-\s*(?:extra\s+high|ultra\s+high|high|medium|low|максимальный|высокий|средний|низкий)$/gi, "")
         .replace(/\s*:\s*(?:extra\s+high|ultra\s+high|high|medium|low|максимальный|высокий|средний|низкий)$/gi, "")
         .replace(/\s+(?:extra\s+high|ultra\s+high|high|medium|low|максимальный|высокий|средний|низкий)$/gi, "")
         .trim();

    return s.replace(/\s+/g, " ");
}

function classifyFamily(lbl) {
    const s = String(lbl || "").toLowerCase();
    if (s.includes("claude") || s.includes("sonnet") || s.includes("opus") || s.includes("haiku") || s.includes("gpt") || /\bo[134]\b/.test(s)) {
        return "claude_gpt";
    }
    if (
        s.includes("gemini") ||
        s.includes("argon") ||
        s.includes("carbon") ||
        s.includes("hydrogen") ||
        s.includes("neon") ||
        s.includes("orchestrator") ||
        s.includes("оркестратор")
    ) {
        return "gemini";
    }
    return "other:" + s;
}

function normalizeQuotasForTier(quotas, tier) {
    if (!Array.isArray(quotas) || quotas.length === 0) return [];
    const hasTierInfo = Boolean(
        tier &&
        (typeof tier === "string"
            ? tier.trim()
            : [tier.id, tier.name, tier.planName, tier.teamsTier].some((v) => typeof v === "string" && v.trim()))
    );
    const tierType = hasTierInfo ? classifyTierType(tier) : "unknown";
    const out = [];
    const seen = new Set();
    let geminiGroup = null;
    let claudeGroup = null;

    const mergeIntoGroup = (group, q, defaultLabel) => {
        if (!group) return { ...q, label: defaultLabel };
        if (q.remainingFraction >= 0) {
            group.remainingFraction = group.remainingFraction < 0
                ? q.remainingFraction
                : Math.min(group.remainingFraction, q.remainingFraction);
        }
        if (!group.resetTime && q.resetTime) group.resetTime = q.resetTime;
        return group;
    };

    for (const q of quotas) {
        if (!q || typeof q !== "object") continue;
        const lbl = cleanModelLabel(String(q.label || q.modelId || ""));
        if (!lbl) continue;

        // Automatically hide locked/unavailable models (0% with no active resetTime, or 0% on Trial)
        if (q.remainingFraction === 0 && (!q.resetTime || tierType === "trial")) continue;

        const fam = classifyFamily(lbl);
        if (fam === "gemini") {
            geminiGroup = mergeIntoGroup(geminiGroup, q, "Gemini Models");
            continue;
        }
        if (fam === "claude_gpt") {
            claudeGroup = mergeIntoGroup(claudeGroup, q, "Claude & GPT");
            continue;
        }

        const normKey = lbl.toLowerCase();
        if (seen.has(normKey)) {
            const existing = out.find((item) => item.label.toLowerCase() === normKey);
            if (existing && q.remainingFraction >= 0) {
                existing.remainingFraction = existing.remainingFraction < 0
                    ? q.remainingFraction
                    : Math.min(existing.remainingFraction, q.remainingFraction);
            }
            continue;
        }
        seen.add(normKey);
        out.push({ ...q, label: lbl });
    }

    if (claudeGroup) out.push(claudeGroup);
    if (geminiGroup) out.unshift(geminiGroup);
    return out;
}

function extractUserTelemetryFromUserStatus(us) {
    if (!us || typeof us !== "object") return null;
    const displayName = String(us.name || "").trim();
    const email = String(us.email || "").trim();
    const avatar = String(us.profilePictureUrl || "").trim();

    let tier = null;
    const ut = us.userTier;
    const ps = us.planStatus;
    const pi = ps?.planInfo || us.planInfo;
    const tierName = String(ut?.name || pi?.planName || pi?.teamsTier || "").trim();
    const planName = String(pi?.planName || ut?.name || "").trim();
    if (tierName || planName) {
        tier = {
            id: String(ut?.id || "").trim(),
            name: tierName || planName,
            planName: planName || tierName,
            promptCreditsUsed: ps?.usedPromptCredits ?? null,
            promptCreditsAvail: ps?.availablePromptCredits ?? null,
            flowCreditsUsed: ps?.usedFlowCredits ?? null,
            flowCreditsAvail: ps?.availableFlowCredits ?? null,
        };
    }

    const normalizeResetTime = (raw) => {
        if (!raw) return "";
        const safeIso = (ms) => {
            const d = new Date(ms);
            return Number.isFinite(d.getTime()) ? d.toISOString() : "";
        };
        if (typeof raw === "string") return raw.trim();
        if (raw instanceof Date && Number.isFinite(raw.getTime())) return raw.toISOString();
        if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
            const ms = raw < 1e12 ? raw * 1000 : raw;
            return safeIso(ms);
        }
        if (typeof raw === "object") {
            const sec = Number(raw.seconds ?? raw.sec ?? raw.unixSeconds ?? 0);
            const nanos = Number(raw.nanos ?? raw.nanoseconds ?? 0);
            if (Number.isFinite(sec) && sec > 0) {
                const ms = sec * 1000 + (Number.isFinite(nanos) ? Math.floor(nanos / 1e6) : 0);
                return safeIso(ms);
            }
            if (typeof raw.iso === "string") return raw.iso.trim();
            if (typeof raw.value === "string") return raw.value.trim();
        }
        return "";
    };

    const tierType = classifyTierType(tier);
    const rawEntries = [];
    const configs = us.cascadeModelConfigData?.clientModelConfigs || [];
    if (Array.isArray(configs)) {
        for (const c of configs) {
            if (!c || typeof c !== "object") continue;
            const cleanLbl = cleanModelLabel(String(c.label || c.modelOrAlias?.value || c.modelId || ""));
            if (!cleanLbl) continue;
            const qi = c.quotaInfo;
            if (!qi || typeof qi !== "object") continue;
            const rawFrac = qi.remainingFraction ?? qi.remaining_fraction;
            const frac = (rawFrac === null || rawFrac === undefined || rawFrac === "") ? NaN : Number(rawFrac);
            const resetTime = normalizeResetTime(qi.resetTime ?? qi.reset_time);
            if (!Number.isFinite(frac) && !resetTime) continue;

            if (c.isAvailable === false || c.available === false ||
                c.isAllowed === false || c.allowed === false ||
                c.disabled === true || c.isDisabled === true ||
                c.supported === false || c.isSupported === false ||
                qi.isAvailable === false || qi.allowed === false || qi.hasQuota === false) {
                continue;
            }
            const avail = String(c.availability || c.availabilityStatus || "").toUpperCase();
            if (avail === "UNAVAILABLE" || avail === "DISABLED" || avail === "NOT_ALLOWED") continue;

            const fam = classifyFamily(cleanLbl);

            if (tierType === "trial" && fam !== "gemini") continue;
            if (tierType === "pro" && fam === "carbon") continue;
            if (tierType === "ultra" && fam === "carbon" && frac === 0 && !resetTime) continue;

            rawEntries.push({
                modelId: String(c.modelOrAlias?.value || c.modelId || cleanLbl),
                label: cleanLbl,
                remainingFraction: Number.isFinite(frac) ? Math.max(0, Math.min(1, frac)) : -1,
                resetTime,
            });
        }
    }

    const quotas = normalizeQuotasForTier(rawEntries, tier);

    if (!displayName && !email && !tier && quotas.length === 0) return null;
    return { displayName, email, avatar, tier, quotas };
}
// ===== 2. Seamless In-Window Multi-Account Manager + Sidebar Controls + Context Ring =====
let accountsList = Array.isArray(__exBoot.initialAccounts) ? __exBoot.initialAccounts.slice() : [];
const HAS_INITIAL_ACCOUNTS = accountsList.length > 0;
const HAS_INITIAL_DISK_CONFIG = Boolean(INITIAL_DISK_CONFIG && typeof INITIAL_DISK_CONFIG === "object" && Object.keys(INITIAL_DISK_CONFIG).length > 0);
const thisTabAccountId = PROFILE;
let activeAccountId = PROFILE;
let lastSyncedUserKey = "";
let lastSyncTs = 0;
let editingAccId = null;
let confirmDelId = null;
let switchOverlayTimer = null;
const _ctxMotionTimers = new WeakMap();
const _ctxActiveMotionTimers = new Set();

function isCtxReducedMotion() {
    if (typeof document !== "undefined" && document.documentElement?.getAttribute?.("data-agy-reduce-motion") === "1") return true;
    try {
        if (typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
            return true;
        }
    } catch {}
    return false;
}

function clearCtxMotionTimerFor(el) {
    if (!el) return;
    const prev = _ctxMotionTimers.get(el);
    if (prev) {
        clearTimeout(prev);
        _ctxMotionTimers.delete(el);
        _ctxActiveMotionTimers.delete(prev);
    }
}

function scheduleCtxMotionTimer(el, durationMs, fn) {
    clearCtxMotionTimerFor(el);
    if (typeof setTimeout !== "function") return null;
    const t = setTimeout(() => {
        if (el) _ctxMotionTimers.delete(el);
        _ctxActiveMotionTimers.delete(t);
        try { fn(); } catch {}
    }, durationMs);
    if (el) _ctxMotionTimers.set(el, t);
    _ctxActiveMotionTimers.add(t);
    return t;
}

function clearAllCtxMotionTimers() {
    for (const t of _ctxActiveMotionTimers) clearTimeout(t);
    _ctxActiveMotionTimers.clear();
}

function ensureCtxPopoverLightStyles() {
    if (typeof document === "undefined" || !document.head || document.getElementById("agy-ctx-pop-style")) return;
    const st = document.createElement("style");
    st.id = "agy-ctx-pop-style";
    st.textContent = `
        @keyframes agyCtxGlideIn {
            from { opacity: 0; transform: translate3d(0, 6px, 0) scale3d(0.975, 0.975, 1); }
            to { opacity: 1; transform: translate3d(0, 0, 0) scale3d(1, 1, 1); }
        }
        @keyframes agyCtxGlideOut {
            from { opacity: 1; transform: translate3d(0, 0, 0) scale3d(1, 1, 1); }
            to { opacity: 0; transform: translate3d(0, 5px, 0) scale3d(0.975, 0.975, 1); }
        }
        #agy-ctx-pop {
            background: transparent !important;
            border: none !important;
            box-shadow: none !important;
            backdrop-filter: none !important;
            -webkit-backdrop-filter: none !important;
        }
        #agy-ctx-pop::before,
        .agy-acc-side-popover::before {
            content: "";
            position: absolute;
            inset: 0;
            z-index: -1;
            border-radius: inherit;
            pointer-events: none;
            background: var(--agy-pop-bg, var(--agy-extras-surface-popover, rgba(var(--agy-tint-rgb, 14, 17, 24), 0.96)));
            backdrop-filter: var(--agy-pop-blur, blur(var(--agy-extras-panel-blur, 20px)));
            -webkit-backdrop-filter: var(--agy-pop-blur, blur(var(--agy-extras-panel-blur, 20px)));
            border: 1px solid var(--agy-pop-border, var(--agy-extras-border-strong, rgba(255, 255, 255, 0.16)));
            box-shadow: var(--agy-extras-shadow-panel, 0 18px 46px rgba(0, 0, 0, 0.56));
        }
        #agy-ctx-pop[data-agy-open="1"] {
            animation: agyCtxGlideIn var(--agy-dur-ui, 165ms) var(--agy-ease-out, cubic-bezier(0.16, 1, 0.3, 1));
        }
        #agy-ctx-pop[data-agy-closing="1"] {
            display: block !important;
            pointer-events: none !important;
            animation: agyCtxGlideOut var(--agy-dur-fast, 135ms) var(--agy-ease-in, cubic-bezier(0.4, 0, 1, 1)) forwards;
        }
        .agy-acc-side-popover {
            background: transparent !important;
            border: none !important;
            box-shadow: none !important;
            backdrop-filter: none !important;
            -webkit-backdrop-filter: none !important;
            animation: agyCtxGlideIn var(--agy-dur-ui, 165ms) var(--agy-ease-out, cubic-bezier(0.16, 1, 0.3, 1));
        }
        .agy-acc-side-popover.closing {
            pointer-events: none !important;
            animation: agyCtxGlideOut var(--agy-dur-fast, 135ms) var(--agy-ease-in, cubic-bezier(0.4, 0, 1, 1)) forwards;
        }
        html:is([data-agy-no-blur="1"], [data-agy-blur-skip="1"]) #agy-ctx-pop::before,
        html:is([data-agy-no-blur="1"], [data-agy-blur-skip="1"]) .agy-acc-side-popover::before {
            backdrop-filter: none !important;
            -webkit-backdrop-filter: none !important;
        }
        html[data-agy-reduce-motion="1"] #agy-ctx-pop,
        html[data-agy-reduce-motion="1"] #agy-ctx-pop *,
        html[data-agy-reduce-motion="1"] .agy-acc-side-popover,
        html[data-agy-reduce-motion="1"] .agy-acc-side-popover * {
            animation: none !important;
            transition: none !important;
        }
        @media (prefers-reduced-motion: reduce) {
            #agy-ctx-pop,
            #agy-ctx-pop *,
            .agy-acc-side-popover,
            .agy-acc-side-popover * {
                animation: none !important;
                transition: none !important;
            }
        }
    `;
    document.head.appendChild(st);
}

function showSwitchOverlay(msg) {
    if (typeof $s !== "function") return;
    clearTimeout(switchOverlayTimer);
    const txtEl = $s("#switch-overlay-text");
    const ovEl = $s("#switch-overlay");
    if (txtEl) txtEl.textContent = msg;
    if (ovEl) {
        if (typeof setPlClassStateWithClosing === "function") {
            setPlClassStateWithClosing(ovEl, true, "show", "closing", 160);
        } else {
            ovEl.classList.remove("closing");
            ovEl.classList.add("show");
        }
    }
    switchOverlayTimer = setTimeout(() => hideSwitchOverlay(), 25000);
}
function hideSwitchOverlay() {
    clearTimeout(switchOverlayTimer);
    if (typeof $s !== "function") return;
    const ovEl = $s("#switch-overlay");
    if (ovEl) {
        if (typeof setPlClassStateWithClosing === "function") {
            setPlClassStateWithClosing(ovEl, false, "show", "closing", 160);
        } else {
            ovEl.classList.remove("show");
        }
    }
}

function showAccountFeedback(message) {
    const feedback = document.getElementById("agy-acc-feedback");
    if (!feedback) return;
    feedback.textContent = message || "";
    feedback.style.display = message ? "block" : "none";
}

function formatAccountActionMessage(result) {
    const code = String(result?.code || result?.error || "");
    if (code === "invalid_account_id" || code === "not_found") {
        return isRu() ? "Профиль больше недоступен. Обновите список и попробуйте снова." : "That profile is no longer available. Refresh and try again.";
    }
    if (code === "uac_cancelled") {
        return isRu() ? "Запрос UAC отменён." : "UAC prompt cancelled.";
    }
    if (code === "profile_start_failed" || code === "switch_failed") {
        return isRu() ? "Не удалось запустить сервер профиля. Текущая сессия сохранена." : "Could not start the profile server. Your current session was preserved.";
    }
    if (result && result.message) return String(result.message);
    return isRu() ? "Не удалось выполнить действие с профилем." : "The profile action could not be completed.";
}

function fetchAccountsList(onDone) {
    if (!EXT_ACCOUNTS_ENABLED) {
        if (onDone) onDone();
        return;
    }
    apiFetch("/accounts/list")
        .then((r) => r.json())
        .then((res) => {
            if (res && Array.isArray(res.accounts)) {
                accountsList = res.accounts;
                if (typeof refreshPrivacyForKnownNames === "function") refreshPrivacyForKnownNames();
            }
            activeAccountId = thisTabAccountId;
            if (onDone) onDone();
        })
        .catch(() => {});
}

let syncUserInFlight = false;
let lastPrivacyPushedDisplayName = "";
function syncRealUserToServer() {
    if (!EXT_ACCOUNTS_ENABLED || syncUserInFlight) return;
    const u = getLiveUserInfo();
    if (!u) return;
    if (u.displayName) {
        const cleanName = String(u.displayName).trim();
        if (cleanName !== lastPrivacyPushedDisplayName) {
            lastPrivacyPushedDisplayName = cleanName;
            if (typeof window !== "undefined") window.__agyLivePrivacyDisplayName = cleanName;
            if (typeof setLivePrivacyDisplayName === "function") setLivePrivacyDisplayName(cleanName);
            if (typeof refreshPrivacyForKnownNames === "function") refreshPrivacyForKnownNames();
        }
    }
    const quotaSig = (u.quotas || []).map((q) => q.label + ":" + Math.round((q.remainingFraction || 0) * 100)).join(",");
    const tierSig = u.tier ? (u.tier.planName || u.tier.name || "") : "";
    const key = thisTabAccountId + "|" + u.displayName + "|" + u.email + "|" + u.avatar + "|" + tierSig + "|" + quotaSig + "|" + (u.waitingForUser ? "W" : "0") + "|" + (u.activeAgentCount ?? "");
    const now = Date.now();
    if (key === lastSyncedUserKey && now - lastSyncTs < 20000) return;
    syncUserInFlight = true;
    apiFetch("/accounts/sync-current", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...u, accountId: thisTabAccountId }),
    })
        .then((r) => {
            if (!r || !r.ok) return null;
            lastSyncedUserKey = key;
            lastSyncTs = now;
            return r.json();
        })
        .then((res) => {
            if (res && Array.isArray(res.accounts)) {
                accountsList = res.accounts;
                if (typeof refreshPrivacyForKnownNames === "function") refreshPrivacyForKnownNames();
                updateAccountButtonUi();
                renderAccountsMenu();
            }
        })
        .catch(() => {})
        .finally(() => { syncUserInFlight = false; });
}

function getAccountPrimaryTitle(acc) {
    if (!acc) return isRu() ? "Вход..." : "Signing in...";
    if (acc.customLabel) return acc.customLabel;
    if (acc.displayName) return acc.displayName;
    if (acc.email) return acc.email;
    return acc.id === "default" ? (isRu() ? "Основной аккаунт" : "Primary account") : (isRu() ? "Новый профиль" : "New profile");
}

function getAccountSubtitle(acc) {
    if (!acc) return "";
    if (acc.email) {
        if (acc.customLabel && acc.displayName && acc.customLabel !== acc.displayName) return acc.displayName + " — " + acc.email;
        return acc.email;
    }
    if (acc.id === "default" && !acc.isolated) return isRu() ? "Основная сессия" : "Primary session";
    return acc.running ? (isRu() ? "Работает в фоне" : "Running in background") : (isRu() ? "Изолированный профиль" : "Isolated profile");
}

function getInitials(acc) {
    const priv = typeof getPrivacyPrefs === "function" ? getPrivacyPrefs() : { enabled: false };
    const hasIdent = Boolean(acc && (acc.displayName || acc.customLabel || acc.label || acc.name || acc.email));
    if (priv.enabled && priv.hideStyle === "mask" && hasIdent) return "••";
    const s = (acc?.displayName || acc?.customLabel || acc?.label || acc?.name || acc?.email || "A").trim();
    const parts = s.split(/\s+/);
    return parts.length >= 2 ? (parts[0][0] + parts[1][0]).toUpperCase() : s.slice(0, 2).toUpperCase();
}

function buildLocalAvatarSrc(acc) {
    if (!acc || !acc.id || !acc.avatar) return "";
    const ver = acc.avatarKey || String(acc.avatar).length;
    return withToken(BASE_URL + "/accounts/avatar/" + encodeURIComponent(acc.id) + "?v=" + encodeURIComponent(ver));
}

function _ctxSafeHtml(el, html) {
    if (!el) return;
    if (typeof window !== "undefined" && window.__AgyContrast && typeof window.__AgyContrast.safeSetHtml === "function") {
        window.__AgyContrast.safeSetHtml(el, html);
        return;
    }
    const raw = String(html || "");
    if (!raw) {
        if (typeof el.replaceChildren === "function") el.replaceChildren();
        else el.textContent = "";
        return;
    }
    try { el.innerHTML = raw; } catch { el.textContent = ""; }
}

function mountAvatarImgWithFallback(container, src, fallbackText, imgStyle, blurFallback = false) {
    _ctxSafeHtml(container, "");
    const img = document.createElement("img");
    img.src = src;
    img.alt = "";
    img.style.cssText = imgStyle;
    img.addEventListener("error", () => {
        if (img.parentNode === container) {
            if (blurFallback) {
                const sp = document.createElement("span");
                sp.setAttribute("data-agy-spoiler", "1");
                sp.textContent = fallbackText;
                _ctxSafeHtml(container, "");
                container.appendChild(sp);
            } else {
                container.textContent = fallbackText;
            }
        }
    }, { once: true });
    container.appendChild(img);
}

function applyAccountSubtitlePrivacy(el, acc, subVal, priv) {
    if (!el) return;
    if (!priv.enabled || !acc || !acc.email) {
        applyElementPrivacyText(el, subVal, priv);
        return;
    }
    const hasCustomPlusName = Boolean(acc.customLabel && acc.displayName && acc.customLabel !== acc.displayName);
    if (priv.hideStyle === "mask") {
        const maskedSub = hasCustomPlusName
            ? (maskDisplayNameString(acc.displayName) + " — " + maskEmailString(acc.email))
            : maskSensitiveText(subVal, priv.hidePaths);
        el.removeAttribute("data-agy-spoiler");
        el.setAttribute("data-agy-privacy-masked", "1");
        el.textContent = maskedSub;
    } else {
        applyElementPrivacyText(el, subVal, priv, true);
    }
}

function updateAccountButtonUi() {
    const curName = document.getElementById("agy-acc-cur-name");
    const curSub = document.getElementById("agy-acc-cur-sub");
    const curAv = document.getElementById("agy-acc-cur-av");
    if (!curName || !curSub || !curAv) return;

    const live = getLiveUserInfo();
    const saved = accountsList.find((a) => a.id === activeAccountId) || { id: activeAccountId };
    const liveOwnedByOther = live && live.email && accountsList.some((a) => a.id !== activeAccountId && a.email && a.email.toLowerCase() === live.email.toLowerCase());
    const useLive = live && (!liveOwnedByOther || !saved.email);
    const merged = {
        id: activeAccountId,
        customLabel: saved.customLabel || "",
        displayName: (useLive && live.displayName) || saved.displayName || "",
        email: (useLive && live.email) || saved.email || "",
        avatar: (useLive && live.avatar) || saved.avatar || "",
        isolated: typeof saved.isolated === "boolean" ? saved.isolated : (activeAccountId !== "default"),
        running: Boolean(saved.running),
    };

    const priv = getPrivacyPrefs();
    const primRaw = getAccountPrimaryTitle(merged);
    const subRaw = getAccountSubtitle(merged);
    const isRealIdentity = Boolean(merged.customLabel || merged.displayName || merged.email);
    applyElementPrivacyText(curName, primRaw, priv);
    if (priv.enabled && isRealIdentity && !curName.hasAttribute("data-agy-spoiler") && !curName.hasAttribute("data-agy-privacy-masked")) {
        applyElementPrivacyText(curName, primRaw, priv, true);
    }
    applyAccountSubtitlePrivacy(curSub, merged, subRaw, priv);
    const primEmailFallback = priv.enabled && priv.hideStyle === "mask" && !merged.displayName && !merged.customLabel && merged.email;
    const fallbackInit = primEmailFallback ? "••" : getInitials(merged);
    const avSrc = buildLocalAvatarSrc({ id: merged.id, avatar: merged.avatar, avatarKey: saved.avatarKey || "" });
    if (avSrc) {
        mountAvatarImgWithFallback(curAv, avSrc, fallbackInit, "width:100%;height:100%;object-fit:cover;display:block;");
    } else {
        curAv.textContent = fallbackInit;
    }
}

function renderAccountsMenu() {
    const itemsEl = document.getElementById("agy-acc-items");
    if (!itemsEl) return;
    const ru = isRu();
    _ctxSafeHtml(itemsEl, "");

    const list = accountsList.length ? accountsList : [{ id: activeAccountId, running: true }];
    for (const acc of list) {
        const isActive = acc.id === activeAccountId;
        const isRunningBg = !isActive && acc.running === true;
        const row = document.createElement("div");
        row.style.cssText = "display:flex;align-items:center;gap:9px;padding:8px 9px;border-radius:var(--agy-radius-sm, 7px);background:" + (isActive ? "rgba(var(--agy-accent-rgb),0.20)" : "transparent") + ";border:1px solid " + (isActive ? "rgba(var(--agy-accent-rgb),0.48)" : "transparent") + ";transition:background 0.12s ease;";
        row.onmouseenter = () => { if (!isActive) row.style.background = "var(--agy-hover-bg, rgba(255,255,255,0.06))"; };
        row.onmouseleave = () => { if (!isActive) row.style.background = "transparent"; };

        const av = document.createElement("div");
        av.style.cssText = "position:relative;width:30px;height:30px;border-radius:var(--agy-radius-sm, 7px);flex-shrink:0;display:flex;align-items:center;justify-content:center;background:var(--agy-subtle-bg, rgba(255,255,255,0.10));color:var(--agy-extras-text-primary,#fff);font-size:0.78em;font-weight:600;overflow:visible;";
        const avPriv = getPrivacyPrefs();
        const avHasIdent = Boolean(acc.customLabel || acc.displayName || acc.label || acc.name || acc.email);
        const avBlurInit = Boolean(avPriv.enabled && avPriv.hideStyle !== "mask" && avHasIdent);
        const avInitTxt = getInitials(acc);
        const avSrc = buildLocalAvatarSrc(acc);
        if (avSrc) mountAvatarImgWithFallback(av, avSrc, avInitTxt, "width:100%;height:100%;object-fit:cover;display:block;border-radius:inherit;", avBlurInit);
        else if (avBlurInit) {
            const avSp = document.createElement("span");
            avSp.setAttribute("data-agy-spoiler", "1");
            avSp.textContent = avInitTxt;
            av.appendChild(avSp);
        } else av.textContent = avInitTxt;
        if (isRunningBg) {
            const dot = document.createElement("span");
            dot.setAttribute("data-agy-tip", ru ? "Открыт в фоновой вкладке" : "Open in background tab");
            dot.style.cssText = "position:absolute;right:-2px;bottom:-2px;width:8px;height:8px;border-radius:2px;background:rgb(var(--agy-accent-rgb));border:1.5px solid rgba(var(--agy-tint-rgb,14,17,24),0.95);";
            av.appendChild(dot);
        }

        const info = document.createElement("div");
        info.style.cssText = "flex:1;min-width:0;cursor:" + (isActive ? "default" : "pointer") + ";";
        if (editingAccId === acc.id) {
            const inp = document.createElement("input");
            inp.type = "text";
            inp.value = acc.customLabel || acc.displayName || "";
            inp.placeholder = ru ? "Название..." : "Label...";
            inp.style.cssText = "width:100%;min-height:28px;padding:0 7px;border-radius:calc(var(--agy-radius, 10px) * 0.6);border:1px solid rgba(var(--agy-accent-rgb),0.65);background:rgba(var(--agy-tint-rgb,14,17,24),0.96);color:var(--agy-extras-text-primary,#fff);font-size:0.90em;outline:none;";
            let editFinished = false;
            const cancel = () => {
                if (editFinished) return;
                editFinished = true;
                editingAccId = null;
                renderAccountsMenu();
            };
            const commit = () => {
                if (editFinished) return;
                editFinished = true;
                editingAccId = null;
                apiFetch("/accounts/rename", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ id: acc.id, label: inp.value }),
                }).then((r) => r.json()).then((res) => {
                    if (res.list) accountsList = res.list;
                    updateAccountButtonUi();
                    renderAccountsMenu();
                }).catch(() => renderAccountsMenu());
            };
            inp.onkeydown = (ev) => {
                if (ev.key === "Enter") { ev.preventDefault(); commit(); }
                if (ev.key === "Escape") { ev.preventDefault(); cancel(); }
            };
            inp.onblur = () => commit();
            info.appendChild(inp);
            setTimeout(() => inp.focus(), 10);
        } else {
            const priv = getPrivacyPrefs();
            const primTitle = getAccountPrimaryTitle(acc);
            const subVal = getAccountSubtitle(acc);
            const titleDiv = document.createElement("div");
            titleDiv.style.cssText = "font-size:0.93em;font-weight:600;line-height:1.25;color:var(--agy-extras-text-primary,#f8fafc);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;";
            applyElementPrivacyText(titleDiv, primTitle, priv);
            if (priv.enabled && (acc.customLabel || acc.displayName || acc.email) && !titleDiv.hasAttribute("data-agy-spoiler") && !titleDiv.hasAttribute("data-agy-privacy-masked")) {
                applyElementPrivacyText(titleDiv, primTitle, priv, true);
            }
            const subDiv = document.createElement("div");
            subDiv.style.cssText = "font-size:0.78em;line-height:1.25;color:var(--agy-extras-text-muted,#94a3b8);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:1px;";
            applyAccountSubtitlePrivacy(subDiv, acc, subVal, priv);
            info.append(titleDiv, subDiv);
            if (!isActive) {
                info.setAttribute("data-agy-tip", ru ? "Открыть/переключиться на вкладку этого аккаунта" : "Open or switch to this account tab");
                info.onclick = () => {
                    const menu = document.getElementById("agy-acc-menu");
                    if (menu) menu.style.display = "none";
                    if (!acc.tabOpen) {
                        const safeTitle = priv.enabled ? maskSensitiveText(primTitle, priv.hidePaths) : primTitle;
                        showSwitchOverlay(ru ? ("Запуск вкладки " + safeTitle + "...") : ("Opening tab " + safeTitle + "..."));
                    }
                    apiFetch("/tabs/open", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ id: acc.id }),
                    }).then((r) => r.json()).then((res) => {
                        hideSwitchOverlay();
                        if (!res || !res.ok) {
                            showAccountFeedback(formatAccountActionMessage(res));
                            const openMenu = document.getElementById("agy-acc-menu");
                            if (openMenu) openMenu.style.display = "flex";
                        }
                    }).catch((error) => {
                        hideSwitchOverlay();
                        showAccountFeedback(formatAccountActionMessage(error));
                        const openMenu = document.getElementById("agy-acc-menu");
                        if (openMenu) openMenu.style.display = "flex";
                    });
                };
            }
        }

        const acts = document.createElement("div");
        acts.style.cssText = "display:flex;align-items:center;gap:3px;flex-shrink:0;";

        if (isRunningBg) {
            const stopBtn = document.createElement("button");
            stopBtn.setAttribute("data-agy-tip", ru ? "Остановить фоновый процесс этого профиля" : "Stop background server for this profile");
            _ctxSafeHtml(stopBtn, '<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="1.5"/></svg>');
            stopBtn.style.cssText = "width:26px;height:26px;border-radius:var(--agy-radius-sm, 5px);border:none;background:transparent;color:var(--agy-extras-text-muted,#94a3b8);cursor:pointer;display:flex;align-items:center;justify-content:center;";
            stopBtn.onclick = (e) => {
                e.stopPropagation();
                apiFetch("/accounts/stop-server", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ id: acc.id }),
                }).then((r) => r.json()).then((res) => {
                    if (res.list) accountsList = res.list;
                    renderAccountsMenu();
                }).catch(() => {});
            };
            acts.appendChild(stopBtn);
        }

        if (!isActive) {
            const winBtn = document.createElement("button");
            winBtn.setAttribute("data-agy-tip", ru ? "Открыть в отдельном окне" : "Open in new window");
            _ctxSafeHtml(winBtn, '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>');
            winBtn.style.cssText = "width:26px;height:26px;border-radius:var(--agy-radius-sm, 5px);border:none;background:transparent;color:var(--agy-extras-text-muted,#94a3b8);cursor:pointer;display:flex;align-items:center;justify-content:center;";
            winBtn.onclick = (e) => {
                e.stopPropagation();
                const menu = document.getElementById("agy-acc-menu");
                if (menu) menu.style.display = "none";
                apiFetch("/accounts/switch", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ id: acc.id, openInNewWindow: true }),
                }).catch(() => {});
            };
            acts.appendChild(winBtn);
        }

        const renBtn = document.createElement("button");
        renBtn.setAttribute("data-agy-tip", ru ? "Переименовать" : "Rename");
        _ctxSafeHtml(renBtn, '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z"/></svg>');
        renBtn.style.cssText = "width:26px;height:26px;border-radius:var(--agy-radius-sm, 5px);border:none;background:transparent;color:var(--agy-extras-text-muted,#94a3b8);cursor:pointer;display:flex;align-items:center;justify-content:center;";
        renBtn.onclick = (e) => { e.stopPropagation(); confirmDelId = null; editingAccId = acc.id; renderAccountsMenu(); };
        acts.appendChild(renBtn);

        if (!isActive && acc.id !== "default") {
            const delBtn = document.createElement("button");
            const confirming = confirmDelId === acc.id;
            delBtn.setAttribute("data-agy-tip", confirming ? (ru ? "Подтвердить удаление" : "Confirm delete") : (ru ? "Удалить" : "Delete"));
            _ctxSafeHtml(delBtn, confirming
                ? '<span style="font-size:0.78em;font-weight:600;padding:0 4px;">' + (ru ? "Да?" : "Del?") + "</span>"
                : '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/></svg>');
            delBtn.style.cssText = "height:26px;min-width:26px;border-radius:var(--agy-radius-sm, 5px);border:1px solid " + (confirming ? "var(--agy-extras-danger-fg, #f87171)" : "transparent") + ";background:" + (confirming ? "var(--agy-extras-subtle-strong, rgba(239,68,68,0.18))" : "transparent") + ";color:var(--agy-extras-danger-fg, #f87171);cursor:pointer;display:flex;align-items:center;justify-content:center;";
            delBtn.onclick = (e) => {
                e.stopPropagation();
                if (!confirming) { confirmDelId = acc.id; renderAccountsMenu(); return; }
                confirmDelId = null;
                apiFetch("/accounts/delete", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ id: acc.id, purgeData: true }),
                }).then((r) => r.json()).then((res) => {
                    if (res.list) accountsList = res.list;
                    renderAccountsMenu();
                }).catch(() => {});
            };
            acts.appendChild(delBtn);
        }

        row.append(av, info, acts);
        itemsEl.appendChild(row);
    }

    const addBtn = document.getElementById("agy-acc-add");
    if (addBtn) addBtn.textContent = ru ? "+ Добавить" : "+ Add";
    const addInp = document.getElementById("agy-acc-new-name");
    if (addInp) addInp.placeholder = ru ? "Метка аккаунта..." : "Account label...";
    const pickerBtn = document.getElementById("agy-acc-open-picker");
    if (pickerBtn) pickerBtn.textContent = ru ? "Экран аккаунтов и лимитов" : "Accounts & Quotas Screen";
}

let lastMediaPlaying = false;

function ensureComposerEqStyles() {
    if (document.getElementById("agy-composer-eq-style")) return;
    const s = document.createElement("style");
    s.id = "agy-composer-eq-style";
    s.textContent = `
        #agy-composer-media-stage {
            position: relative;
            width: 100%;
            box-sizing: border-box;
            padding: 0 10px;
            margin: 0 0 1px 0;
            pointer-events: none;
            user-select: none;
        }
        #agy-composer-media-stage:not([data-stage-active="1"]) {
            display: none !important;
        }
        #agy-composer-media-stage[data-ly-pos="overlay"] {
            display: grid;
            grid-template-columns: minmax(0, 1fr);
            align-items: center;
        }
        #agy-composer-media-stage[data-ly-pos="overlay"][data-overlay-pair="1"] {
            min-height: 20px;
        }
        #agy-composer-media-stage[data-ly-pos="overlay"] > #agy-composer-eq {
            grid-row: 1;
            grid-column: 1;
            z-index: 1;
            align-self: end;
        }
        #agy-composer-media-stage[data-ly-pos="overlay"] > #agy-composer-lyrics {
            grid-row: 1;
            grid-column: 1;
            z-index: 2;
            align-self: center;
        }
        #agy-composer-media-stage[data-ly-pos="above"] {
            display: flex;
            flex-direction: column;
            gap: 1px;
        }
        #agy-composer-eq {
            display: flex;
            align-items: flex-end;
            justify-content: space-between;
            gap: 2px;
            width: 100%;
            box-sizing: border-box;
            height: 0;
            margin: 0;
            padding: 0;
            overflow: hidden;
            contain: layout style paint;
            pointer-events: none;
            user-select: none;
            opacity: 0;
            transition: opacity 0.22s ease, transform 0.24s var(--agy-ease-out, cubic-bezier(0.16, 1, 0.3, 1));
        }
        #agy-composer-eq.active {
            height: 14px;
            opacity: 0.56;
        }
        #agy-composer-eq[data-size="large"].active {
            height: 28px;
            opacity: 0.62;
        }
        #agy-composer-media-stage[data-ly-pos="overlay"][data-overlay-pair="1"] #agy-composer-eq.active {
            opacity: 0.38;
        }
        #agy-composer-media-stage[data-ly-pos="overlay"][data-overlay-pair="1"] #agy-composer-eq[data-size="large"].active {
            opacity: 0.42;
        }
        #agy-composer-eq.active.agent-busy {
            opacity: 0.20 !important;
            transform: scaleY(0.72);
        }
        #agy-composer-eq span {
            flex: 0 0 3px;
            width: 3px;
            height: 13px;
            border-radius: 1.5px 1.5px 0 0;
            background: rgb(var(--agy-accent-rgb, 96, 165, 250));
            transform-origin: bottom center;
            transform: scaleY(0.18);
            transition: transform 0.16s ease, opacity 0.16s ease;
        }
        #agy-composer-eq[data-size="large"] span {
            height: 26px;
        }
        #agy-composer-eq.active.css-fallback:not(.fft-live) span {
            animation: agyBeatWave var(--d, 0.95s) ease-in-out var(--dl, 0s) infinite alternate;
        }
        #agy-composer-eq.active:not(.fft-live):not(.css-fallback) span {
            transform: scaleY(0.14);
            opacity: 0.45;
        }
        #agy-composer-eq.active.fft-live span {
            animation: none !important;
            transition: none !important;
        }
        html[data-agy-reduce-motion="1"] #agy-composer-eq.active span {
            animation: none !important;
            transform: scaleY(0.45);
        }
        @keyframes agyBeatWave {
            0%   { transform: scaleY(0.18); opacity: 0.54; }
            50%  { transform: scaleY(var(--pk, 0.88)); opacity: 0.96; }
            100% { transform: scaleY(0.28); opacity: 0.68; }
        }
    `;
    (document.head || document.documentElement).appendChild(s);
}

function populateComposerEqBars(eqEl, widthPx) {
    if (!eqEl) return;
    const rawW = Number(widthPx) || 0;
    const w = rawW > 40 ? rawW : 640;
    // 3px bar + 2px gap = 5px slot -> dense edge-to-edge wave (contained in 1 layer without per-span will-change)
    const count = Math.max(36, Math.min(180, Math.floor((Math.max(180, w) + 2) / 5)));
    if (eqEl.children.length === count && eqEl.dataset?.barCount === String(count)) return;
    if (eqEl.dataset) eqEl.dataset.barCount = String(count);
    _ctxSafeHtml(eqEl, "");
    for (let i = 0; i < count; i++) {
        const bar = document.createElement("span");
        const norm = count > 1 ? i / (count - 1) : 0.5;
        const envelope = 0.72 + 0.28 * Math.sin(norm * Math.PI);
        const harmonic = 0.66 + 0.34 * Math.abs(Math.sin(i * 0.38));
        const pk = Math.max(0.42, Math.min(1.0, envelope * harmonic)).toFixed(2);
        const dur = (0.86 + 0.26 * Math.sin(i * 0.31)).toFixed(2);
        const delay = (-((i * 0.065) % 2.4)).toFixed(2);
        bar.style.setProperty("--pk", pk);
        bar.style.setProperty("--d", dur + "s");
        bar.style.setProperty("--dl", delay + "s");
        eqEl.appendChild(bar);
    }
}

let composerStageRo = null;
let lastObservedStageWidth = 0;
function bindComposerStageResize(stage) {
    if (!stage || typeof ResizeObserver !== "function") return;
    if (stage.dataset?.roBound === "1") return;
    if (stage.dataset) stage.dataset.roBound = "1";
    try {
        if (!composerStageRo) {
            composerStageRo = new ResizeObserver((entries) => {
                const entry = entries && entries[0];
                const nextW = entry?.contentRect?.width ? Math.round(entry.contentRect.width) : 0;
                if (nextW > 40 && Math.abs(nextW - lastObservedStageWidth) >= 5) {
                    lastObservedStageWidth = nextW;
                    const eqEl = document.getElementById("agy-composer-eq");
                    if (eqEl) populateComposerEqBars(eqEl, nextW);
                }
            });
        }
        composerStageRo.observe(stage);
    } catch {}
}

function findComposerEqInsertTarget() {
    const composer = document.querySelector(".surface-composer");
    if (!composer || !composer.parentElement) return null;
    // Walk upward over any sibling attachment / live-dock / queue strip sitting directly above .surface-composer
    let target = composer;
    let prev = target.previousElementSibling;
    while (prev) {
        if (prev.id === "agy-composer-media-stage" || prev.id === "agy-composer-eq" || prev.id === "agy-composer-lyrics") {
            prev = prev.previousElementSibling;
            continue;
        }
        const cls = String(prev.className || "");
        const tid = prev.getAttribute("data-testid") || "";
        const isComposerAttachmentOrDock =
            cls.includes("agy-live-dock-slot") ||
            cls.includes("attachment") ||
            tid.includes("live-dock") ||
            tid.includes("attachment") ||
            tid.includes("queue") ||
            prev.querySelector?.('[data-testid*="attachment"], [data-testid="live-docked"]');
        if (isComposerAttachmentOrDock) {
            target = prev;
            prev = target.previousElementSibling;
        } else {
            break;
        }
    }
    return target;
}

function ensureComposerMediaStage() {
    ensureComposerEqStyles();
    const target = findComposerEqInsertTarget();
    if (!target || !target.parentElement) return null;
    let stage = document.getElementById("agy-composer-media-stage");
    if (!stage) {
        stage = document.createElement("div");
        stage.id = "agy-composer-media-stage";
        stage.setAttribute("data-agy-no-i18n", "1");
        target.parentElement.insertBefore(stage, target);
    } else if (stage.parentElement !== target.parentElement || stage.nextElementSibling !== target) {
        target.parentElement.insertBefore(stage, target);
    }
    const lyPos = exState.composerLyricsPlacement === "above" ? "above" : "overlay";
    stage.setAttribute("data-ly-pos", lyPos);
    bindComposerStageResize(stage);
    return stage;
}

function syncComposerMediaStageFlags(stageArg = null) {
    const stage = stageArg || document.getElementById("agy-composer-media-stage");
    if (!stage) return;
    const lyPos = exState.composerLyricsPlacement === "above" ? "above" : "overlay";
    stage.setAttribute("data-ly-pos", lyPos);
    const eqEl = document.getElementById("agy-composer-eq");
    const lyEl = document.getElementById("agy-composer-lyrics");
    const hasEq = Boolean(eqEl && eqEl.classList.contains("active"));
    const hasLy = Boolean(lyEl && lyEl.classList.contains("active"));
    stage.setAttribute("data-stage-active", (hasEq || hasLy) ? "1" : "0");
    stage.setAttribute("data-overlay-pair", (lyPos === "overlay" && hasEq && hasLy) ? "1" : "0");
    if (lyEl) lyEl.classList.toggle("with-eq", hasEq);
}

function createComposerEqElement() {
    ensureComposerEqStyles();
    const el = document.createElement("div");
    el.id = "agy-composer-eq";
    el.setAttribute("data-agy-no-i18n", "1");
    el.setAttribute("data-size", exState.composerEqSize === "large" ? "large" : "small");
    el.setAttribute("aria-hidden", "true");
    const composer = document.querySelector(".surface-composer");
    const initW = typeof composer?.getBoundingClientRect === "function" ? Number(composer.getBoundingClientRect().width) : 0;
    populateComposerEqBars(el, initW > 40 ? Math.max(180, initW - 20) : 640);
    return el;
}

function mountAndSyncComposerEq() {
    if (!EXT_MEDIA_ENABLED) {
        const staleEq = document.getElementById("agy-composer-eq");
        if (staleEq) staleEq.remove();
        syncComposerMediaStageFlags();
        return;
    }
    const sideEq = document.getElementById("agy-side-pl-eq");
    const mode = exState.eqPosition || "composer";
    if (sideEq) {
        const showSideEq = Boolean(exState.showPlayer && mode === "header");
        sideEq.style.display = showSideEq ? "inline-flex" : "none";
        sideEq.classList.toggle("playing", showSideEq && Boolean(lastMediaPlaying));
    }
    let eqEl = document.getElementById("agy-composer-eq");
    if (!exState.showPlayer || mode !== "composer") {
        if (eqEl) eqEl.classList.remove("active");
        syncComposerMediaStageFlags();
        return;
    }
    const stage = ensureComposerMediaStage();
    if (!stage) return;
    // Phase 1: Batch geometry reads BEFORE DOM appends/writes
    const stageW = typeof stage.getBoundingClientRect === "function" ? Number(stage.getBoundingClientRect().width) : 0;
    const prevEqW = (eqEl && typeof eqEl.getBoundingClientRect === "function") ? Number(eqEl.getBoundingClientRect().width) : 0;
    if (!eqEl) {
        eqEl = createComposerEqElement();
        stage.appendChild(eqEl);
    } else if (eqEl.parentElement !== stage) {
        stage.appendChild(eqEl);
    }
    const wantEqSize = exState.composerEqSize === "large" ? "large" : "small";
    const measuredW = prevEqW > 40 ? prevEqW : (stageW > 40 ? Math.max(180, stageW - 20) : 0);
    const eqGeomKey = wantEqSize + ":" + Math.round(measuredW);
    if (measuredW > 40 && eqEl.dataset?.agyEqGeom !== eqGeomKey) {
        if (eqEl.dataset) eqEl.dataset.agyEqGeom = eqGeomKey;
        populateComposerEqBars(eqEl, measuredW);
    }
    if (eqEl.getAttribute("data-size") !== wantEqSize) eqEl.setAttribute("data-size", wantEqSize);
    const eqBusy = exState.agentPulse !== false && (agentPulseState === "working" || agentPulseState === "waiting" || agentPulseState === "error");
    const eqActive = Boolean(lastMediaPlaying);
    eqEl.classList.toggle("active", eqActive);
    eqEl.classList.toggle("agent-busy", eqBusy);
    eqEl.classList.toggle("css-fallback", Boolean(eqActive && !eqEl.classList.contains("fft-live") && typeof audioReactive !== "undefined" && audioReactive.status === "fallback_css"));
    syncComposerMediaStageFlags(stage);
}

function syncEqVisualState(playing) {
    lastMediaPlaying = Boolean(playing);
    mountAndSyncComposerEq();
}

function applyExtrasVisibility() {
    if (typeof syncPlayerPlacement === "function") syncPlayerPlacement();
    if (typeof mountAndSyncComposerLyrics === "function") mountAndSyncComposerLyrics();
    mountAndSyncComposerEq();
    const ring = document.getElementById("agy-ctx-ring");
    if (ring) {
        ring.style.display = (EXT_CONTEXT_ENABLED && exState.showContextRing) ? "inline-flex" : "none";
        if (!EXT_CONTEXT_ENABLED || !exState.showContextRing) {
            ctxPopCtrl.close(true);
        }
    }
    if (typeof syncMediaTimers === "function") syncMediaTimers();
    if (typeof syncAudioReactiveState === "function") syncAudioReactiveState();
}

function refreshAllCustomLabels() {
    const ru = isRu();
    const sBtn = document.getElementById("agy-style-side-btn-lbl");
    if (sBtn) sBtn.textContent = ru ? "Персонализация" : "Personalization";
    const sBtnWrap = document.getElementById("agy-style-side-btn");
    if (sBtnWrap) {
        sBtnWrap.setAttribute("data-agy-tip", ru ? "Персонализация, обои и оптимизация" : "Personalization, wallpapers & performance");
        sBtnWrap.removeAttribute("title");
    }
    const aBtn = document.getElementById("agy-accounts-side-btn-lbl");
    if (aBtn) aBtn.textContent = ru ? "Аккаунты" : "Accounts";
    const aBtnWrap = document.getElementById("agy-accounts-side-btn");
    if (aBtnWrap) {
        aBtnWrap.setAttribute("data-agy-tip", ru ? "Аккаунты и лимиты" : "Accounts & Quotas");
        aBtnWrap.removeAttribute("title");
    }
    const skBtn = document.getElementById("agy-skills-side-btn-lbl");
    if (skBtn) skBtn.textContent = ru ? "Навыки и проекты" : "Skills & Projects";
    const skBtnWrap = document.getElementById("agy-skills-side-btn");
    if (skBtnWrap) {
        skBtnWrap.setAttribute("data-agy-tip", ru ? "Общие навыки, правила для ИИ, проекты и наборы" : "Shared skills, AI rules, projects & kits");
        skBtnWrap.removeAttribute("title");
    }
    if (typeof renderIdeVaultModal === "function" && document.getElementById("agy-vault-modal")?.classList?.contains("open")) {
        renderIdeVaultModal();
    }
    const fsClose = typeof $s === "function" ? $s("#fs-close-lbl") : null;
    if (fsClose) fsClose.textContent = ru ? "Свернуть" : "Minimize";
    if (typeof refreshPlayerLabels === "function") refreshPlayerLabels();
    updateAccountButtonUi();
    renderAccountsMenu();
    mountAndSyncComposerEq();
    updateContextRingUi();
}

// ===== IDE Companion 3-Tab Unified Customizations, GEMINI.md Rules & Projects Hub Modal =====
const ideVaultState = {
    open: false,
    tab: "skills",
    ctxMode: "profile", // "shared" | "profile"
    ctxProfileId: PROFILE,
    tree: null,
    projects: [],
    ruleScope: "profile",
    ruleProfileId: PROFILE,
    ruleProjectRoot: "",
    rulePath: "GEMINI.md",
    ruleContent: "",
    ruleAudit: null,
    ruleForbidden: false,
    fileNotice: "",
    historyOpen: false,
    historyVersions: [],
    historyPreviewId: "",
    copyBoxOpen: false,
    copySource: null,
    copyTargets: {},
    projTargets: {},
    renameOpen: false,
    renameVal: "",
    renameWinChk: true,
    statusMsg: "",
    statusErr: false,
};

function computeIdeRuleMetrics(text) {
    const str = String(text || "");
    const byteLength = typeof TextEncoder !== "undefined" ? new TextEncoder().encode(str).length : str.length;
    const estTokens = str ? Math.max(1, Math.ceil(str.length / 4)) : 0;
    return {
        byteLength,
        maxBytes: 24000,
        estTokens,
        tokenBudget: 20000,
        overByteLimit: byteLength > 24000,
        overTokenBudget: estTokens > 20000,
    };
}

function ensureIdeVaultStyles() {
    if (typeof document === "undefined" || !document.head || document.getElementById("agy-vault-modal-style")) return;
    const st = document.createElement("style");
    st.id = "agy-vault-modal-style";
    st.textContent = `
        @keyframes agyVaultFadeIn { from { opacity: 0; } to { opacity: 1; } }
        @keyframes agyVaultFadeOut { from { opacity: 1; } to { opacity: 0; } }
        @keyframes agyVaultCardIn { from { opacity: 0; transform: translate3d(0, 10px, 0) scale3d(0.978, 0.978, 1); } to { opacity: 1; transform: translate3d(0, 0, 0) scale3d(1, 1, 1); } }
        @keyframes agyVaultCardOut { from { opacity: 1; transform: translate3d(0, 0, 0) scale3d(1, 1, 1); } to { opacity: 0; transform: translate3d(0, 8px, 0) scale3d(0.98, 0.98, 1); } }
        @keyframes agyVaultMenuIn { from { opacity: 0; transform: translate3d(0, -6px, 0) scale3d(0.97, 0.97, 1); } to { opacity: 1; transform: translate3d(0, 0, 0) scale3d(1, 1, 1); } }
        @keyframes agyVaultMenuOut { from { opacity: 1; transform: translate3d(0, 0, 0) scale3d(1, 1, 1); } to { opacity: 0; transform: translate3d(0, -4px, 0) scale3d(0.97, 0.97, 1); } }
        @keyframes agyVaultMenuUpIn { from { opacity: 0; transform: translate3d(0, 6px, 0) scale3d(0.97, 0.97, 1); } to { opacity: 1; transform: translate3d(0, 0, 0) scale3d(1, 1, 1); } }
        @keyframes agyVaultMenuUpOut { from { opacity: 1; transform: translate3d(0, 0, 0) scale3d(1, 1, 1); } to { opacity: 0; transform: translate3d(0, 4px, 0) scale3d(0.97, 0.97, 1); } }
        #agy-vault-modal { position:fixed; inset:0; z-index:2147483050; display:none; align-items:center; justify-content:center; padding:18px; background:transparent; backdrop-filter:none; -webkit-backdrop-filter:none; }
        #agy-vault-modal::before { content:""; position:fixed; inset:0; z-index:0; pointer-events:none; background:var(--agy-backdrop-bg,rgba(6,8,14,0.58)); }
        #agy-vault-modal.open { display:flex; }
        #agy-vault-modal.open::before { animation:agyVaultFadeIn var(--agy-dur-modal, 180ms) var(--agy-ease-out, cubic-bezier(0.16, 1, 0.3, 1)); }
        #agy-vault-modal.closing { display:flex; pointer-events:none !important; }
        #agy-vault-modal.closing::before { animation:agyVaultFadeOut var(--agy-dur-ui, 150ms) var(--agy-ease-in, cubic-bezier(0.4, 0, 1, 1)) forwards; }
        #agy-vault-modal .vm-card { position:relative; z-index:1; width:min(880px,96vw); max-height:calc(100vh - 36px); overflow:visible; display:flex; flex-direction:column; gap:12px; padding:18px 20px; border-radius:var(--agy-radius,12px); background:transparent; backdrop-filter:none; -webkit-backdrop-filter:none; border:none; box-shadow:none; color:var(--agy-fg,#f1f5f9); font-family:var(--agy-ui-font,'Segoe UI',system-ui,sans-serif); }
        #agy-vault-modal .vm-card::before { content:""; position:absolute; inset:0; z-index:-1; border-radius:inherit; pointer-events:none; background:var(--agy-surface-popover,var(--agy-surface-dialog,rgba(16,20,28,0.92))); backdrop-filter:blur(var(--agy-panel-blur,20px)); -webkit-backdrop-filter:blur(var(--agy-panel-blur,20px)); border:1px solid var(--agy-border-strong,rgba(255,255,255,0.2)); box-shadow:var(--agy-shadow-panel,0 16px 40px rgba(0,0,0,0.45)); }
        #agy-vault-modal.open .vm-card::before { animation:agyVaultFadeIn var(--agy-dur-modal, 185ms) var(--agy-ease-out, cubic-bezier(0.16, 1, 0.3, 1)); }
        #agy-vault-modal.open .vm-card > * { animation:agyVaultCardIn var(--agy-dur-modal, 195ms) var(--agy-ease-out, cubic-bezier(0.16, 1, 0.3, 1)); }
        #agy-vault-modal.closing .vm-card::before { animation:agyVaultFadeOut var(--agy-dur-ui, 150ms) var(--agy-ease-in, cubic-bezier(0.4, 0, 1, 1)) forwards; }
        #agy-vault-modal.closing .vm-card > * { animation:agyVaultCardOut var(--agy-dur-ui, 150ms) var(--agy-ease-in, cubic-bezier(0.4, 0, 1, 1)) forwards; }
        html[data-agy-surface="light"] #agy-vault-modal .vm-card::before { background:var(--agy-surface-popover,rgba(250,251,254,0.95)); }
        html[data-agy-no-blur="1"] #agy-vault-modal .vm-card::before, html[data-agy-blur-skip="1"] #agy-vault-modal .vm-card::before,
        html[data-agy-no-blur="1"] #agy-vault-modal .vm-cselect-menu, html[data-agy-blur-skip="1"] #agy-vault-modal .vm-cselect-menu { backdrop-filter:none !important; -webkit-backdrop-filter:none !important; }
        #agy-vault-modal .vm-head { position:relative; z-index:45; display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap; }
        #agy-vault-modal .vm-head-controls { position:relative; z-index:45; display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
        #agy-vault-modal .vm-title { font-size:15.5px; font-weight:700; margin:0; color:var(--agy-fg,#f1f5f9); }
        #agy-vault-modal .vm-tabs { display:flex; gap:6px; flex-wrap:wrap; border-bottom:1px solid var(--agy-divider,rgba(255,255,255,0.1)); padding-bottom:10px; }
        #agy-vault-modal .vm-tab { padding:6px 12px; border-radius:var(--agy-radius-sm,7px); border:1px solid var(--agy-border,rgba(255,255,255,0.14)); background:var(--agy-subtle-bg,rgba(255,255,255,0.04)); color:var(--agy-fg-muted,#94a3b8); font:inherit; font-size:12px; font-weight:600; cursor:pointer; transition:background .12s, border-color .12s, color .12s; }
        #agy-vault-modal .vm-tab:hover { background:var(--agy-hover-bg,rgba(255,255,255,0.08)); color:var(--agy-fg,#f1f5f9); }
        #agy-vault-modal .vm-tab.active { background:rgba(var(--agy-accent-rgb,96,165,250),0.22); border-color:rgba(var(--agy-accent-rgb,96,165,250),0.58); color:var(--agy-accent-text,rgb(var(--agy-accent-rgb,96,165,250))); }
        #agy-vault-modal .vm-toolbar { position:relative; z-index:35; display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap; }
        #agy-vault-modal .vm-body { position:relative; z-index:1; overflow-y:auto; display:flex; flex-direction:column; gap:10px; max-height:60vh; padding:2px 10px 14px 2px; scrollbar-width:auto; }
        #agy-vault-modal .vm-body::-webkit-scrollbar, #agy-vault-modal .vm-ed::-webkit-scrollbar, #agy-vault-modal .vm-cselect-menu::-webkit-scrollbar, #agy-vault-modal .vm-hist-list::-webkit-scrollbar { width:6px; height:6px; }
        #agy-vault-modal .vm-body::-webkit-scrollbar-button, #agy-vault-modal .vm-ed::-webkit-scrollbar-button, #agy-vault-modal .vm-cselect-menu::-webkit-scrollbar-button, #agy-vault-modal .vm-hist-list::-webkit-scrollbar-button { display:none; width:0; height:0; }
        #agy-vault-modal .vm-body::-webkit-scrollbar-track, #agy-vault-modal .vm-ed::-webkit-scrollbar-track, #agy-vault-modal .vm-cselect-menu::-webkit-scrollbar-track, #agy-vault-modal .vm-hist-list::-webkit-scrollbar-track { background:transparent; }
        #agy-vault-modal .vm-body::-webkit-scrollbar-thumb, #agy-vault-modal .vm-ed::-webkit-scrollbar-thumb, #agy-vault-modal .vm-cselect-menu::-webkit-scrollbar-thumb, #agy-vault-modal .vm-hist-list::-webkit-scrollbar-thumb { background:var(--agy-scrollbar-thumb,rgba(255,255,255,0.22)); border-radius:99px; }
        html[data-agy-surface="light"] #agy-vault-modal .vm-body::-webkit-scrollbar-thumb, html[data-agy-surface="light"] #agy-vault-modal .vm-ed::-webkit-scrollbar-thumb, html[data-agy-surface="light"] #agy-vault-modal .vm-cselect-menu::-webkit-scrollbar-thumb, html[data-agy-surface="light"] #agy-vault-modal .vm-hist-list::-webkit-scrollbar-thumb { background:rgba(15,23,42,0.24); }
        #agy-vault-modal .vm-priv { filter:blur(5px); transition:filter .14s; }
        html[data-agy-privacy-reveal="hover"] #agy-vault-modal .vm-priv:hover,
        html[data-agy-privacy-reveal="hover"] #agy-vault-modal .vm-check-pill:hover .vm-priv,
        html[data-agy-privacy-reveal="hover"] #agy-vault-modal .vm-list-row:hover .vm-priv,
        html[data-agy-privacy-reveal="modifier"][data-agy-mod-held="1"] #agy-vault-modal .vm-priv { filter:none; }
        #agy-vault-modal .vm-box { padding:12px 14px; border-radius:var(--agy-radius-sm,9px); background:var(--agy-subtle-bg,rgba(255,255,255,0.04)); border:1px solid var(--agy-divider,rgba(255,255,255,0.1)); display:flex; flex-direction:column; gap:9px; }
        #agy-vault-modal .vm-row { display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap; }
        #agy-vault-modal .vm-list-row { display:flex; align-items:center; justify-content:space-between; gap:10px; padding:8px 10px; border-radius:var(--agy-radius-sm,7px); background:var(--agy-subtle-bg,rgba(255,255,255,0.04)); border:1px solid var(--agy-divider,rgba(255,255,255,0.1)); flex-wrap:wrap; }
        #agy-vault-modal .vm-muted { font-size:12px; color:var(--agy-fg-muted,#94a3b8); line-height:1.45; }
        #agy-vault-modal .vm-warn { padding:8px 11px; border-radius:var(--agy-radius-sm,7px); border:1px solid rgba(245,158,11,0.55); background:rgba(245,158,11,0.11); color:var(--agy-warn-fg,#fbbf24); font-size:12px; line-height:1.4; }
        #agy-vault-modal .vm-btn { padding:6px 12px; border-radius:var(--agy-radius-sm,7px); border:1px solid var(--agy-border-strong,rgba(255,255,255,0.18)); background:var(--agy-subtle-bg,rgba(255,255,255,0.06)); color:var(--agy-fg,#f1f5f9); font:inherit; font-size:12px; font-weight:600; cursor:pointer; transition:background .12s, border-color .12s; }
        #agy-vault-modal .vm-btn:hover { background:var(--agy-hover-bg,rgba(255,255,255,0.12)); }
        #agy-vault-modal .vm-btn.sm { padding:4px 9px; font-size:11px; font-weight:500; }
        #agy-vault-modal .vm-btn.primary { background:rgba(var(--agy-accent-rgb,96,165,250),0.24); border-color:rgba(var(--agy-accent-rgb,96,165,250),0.6); color:var(--agy-on-tinted-accent,var(--agy-fg)); }
        #agy-vault-modal .vm-btn.primary:hover { background:rgba(var(--agy-accent-rgb,96,165,250),0.34); }
        #agy-vault-modal .vm-seg { display:inline-flex; padding:2px; border-radius:var(--agy-radius-sm,7px); background:var(--agy-subtle-bg,rgba(255,255,255,0.04)); border:1px solid var(--agy-border,rgba(255,255,255,0.14)); gap:2px; }
        #agy-vault-modal .vm-seg-btn { padding:4px 10px; border:none; border-radius:calc(var(--agy-radius-sm,7px) - 2px); background:transparent; color:var(--agy-fg-muted,#94a3b8); font:inherit; font-size:11px; font-weight:600; cursor:pointer; }
        #agy-vault-modal .vm-seg-btn.active { background:rgba(var(--agy-accent-rgb,96,165,250),0.22); color:var(--agy-accent-text,rgb(var(--agy-accent-rgb,96,165,250))); }
        #agy-vault-modal .vm-tag { display:inline-flex; align-items:center; padding:2px 8px; border-radius:999px; font-size:11px; font-weight:600; background:var(--agy-subtle-bg-strong,rgba(255,255,255,0.08)); border:1px solid var(--agy-border,rgba(255,255,255,0.14)); color:var(--agy-fg-muted,#cbd5e1); }
        #agy-vault-modal .vm-tag.ok { border-color:rgba(34,197,94,0.45); color:var(--agy-ok-fg,#22c55e); }
        #agy-vault-modal .vm-tag.danger { border-color:rgba(239,68,68,0.48); color:var(--agy-danger-fg,#f87171); }
        #agy-vault-modal .vm-copy-box { padding:10px 12px; border-radius:var(--agy-radius-sm,8px); background:var(--agy-subtle-bg-strong,rgba(255,255,255,0.08)); border:1px solid var(--agy-border,rgba(255,255,255,0.16)); display:flex; flex-direction:column; gap:8px; }
        #agy-vault-modal .vm-check-grid { display:flex; flex-wrap:wrap; gap:6px; }
        #agy-vault-modal .vm-check-pill { display:inline-flex; align-items:center; gap:6px; padding:5px 10px; border-radius:var(--agy-radius-sm,7px); background:var(--agy-subtle-bg,rgba(255,255,255,0.04)); border:1px solid var(--agy-border,rgba(255,255,255,0.14)); font-size:11.5px; cursor:pointer; transition:border-color .14s, background .14s; }
        #agy-vault-modal .vm-check-pill:hover { background:var(--agy-hover-bg,rgba(255,255,255,0.08)); }
        #agy-vault-modal .vm-check-pill.is-ok { border-color:rgba(34,197,94,0.45); background:rgba(34,197,94,0.08); }
        #agy-vault-modal .vm-check-pill.is-warn { border-color:rgba(245,158,11,0.55); background:rgba(245,158,11,0.10); }
        #agy-vault-modal .vm-pill-st { font-size:10.5px; opacity:0.84; }
        #agy-vault-modal .vm-check-pill.is-ok .vm-pill-st { color:var(--agy-ok-fg,#22c55e); opacity:1; }
        #agy-vault-modal .vm-check-pill.is-warn .vm-pill-st { color:var(--agy-warn-fg,#f59e0b); opacity:1; }
        #agy-vault-modal .vm-rename-bar { display:flex; align-items:center; gap:8px; flex-wrap:wrap; padding:9px 11px; border-radius:var(--agy-radius-sm,8px); background:var(--agy-subtle-bg-strong,rgba(255,255,255,0.08)); border:1px solid var(--agy-border,rgba(255,255,255,0.16)); }
        #agy-vault-modal .vm-inp { height:28px; padding:0 10px; border-radius:var(--agy-radius-sm,7px); border:1px solid var(--agy-border-strong,rgba(255,255,255,0.22)); background:rgba(0,0,0,0.26); color:var(--agy-fg,#f1f5f9); font:inherit; font-size:12px; outline:none; }
        html[data-agy-surface="light"] #agy-vault-modal .vm-inp { background:rgba(255,255,255,0.86); color:#111827; border-color:rgba(15,23,42,0.22); }
        #agy-vault-modal .vm-hist-list { display:flex; flex-direction:column; gap:6px; max-height:220px; overflow-y:auto; }
        #agy-vault-modal .vm-hist-item { padding:8px 10px; border-radius:var(--agy-radius-sm,7px); background:var(--agy-subtle-bg,rgba(255,255,255,0.04)); border:1px solid var(--agy-divider,rgba(255,255,255,0.1)); display:flex; flex-direction:column; gap:6px; }
        #agy-vault-modal .vm-hist-preview { margin:0; padding:8px 10px; border-radius:var(--agy-radius-sm,6px); background:rgba(0,0,0,0.22); border:1px solid var(--agy-divider,rgba(255,255,255,0.1)); font-family:var(--agy-mono-font,'Cascadia Code','JetBrains Mono',Consolas,monospace); font-size:11px; line-height:1.42; max-height:130px; overflow:auto; white-space:pre-wrap; word-break:break-word; }
        html[data-agy-surface="light"] #agy-vault-modal .vm-hist-preview { background:rgba(255,255,255,0.75); }
        #agy-vault-modal .vm-meter-wrap { display:flex; align-items:center; gap:8px; min-width:190px; }
        #agy-vault-modal .vm-meter-track { flex:1; min-width:70px; height:6px; border-radius:99px; background:var(--agy-divider,rgba(255,255,255,0.14)); overflow:hidden; }
        #agy-vault-modal .vm-meter-fill { width:100%; height:100%; border-radius:99px; background:var(--agy-ok-fg,#22c55e); transform-origin:left center; transform:scaleX(0); transition:transform .16s cubic-bezier(0.16, 1, 0.3, 1), background-color .14s ease; }
        #agy-vault-modal .vm-meter-fill.warn { background:var(--agy-warn-fg,#f59e0b); }
        #agy-vault-modal .vm-meter-fill.over { background:var(--agy-danger-fg,#ef4444); }
        #agy-vault-modal textarea.vm-ed { width:100%; min-height:220px; box-sizing:border-box; padding:11px 12px; border-radius:var(--agy-radius-sm,8px); border:1px solid var(--agy-border-strong,rgba(255,255,255,0.2)); background:rgba(0,0,0,0.26); color:var(--agy-fg,#f1f5f9); font-family:var(--agy-mono-font,'Cascadia Code','JetBrains Mono',Consolas,monospace); font-size:12px; line-height:1.5; resize:vertical; outline:none; }
        #agy-vault-modal textarea.vm-ed:focus { border-color:rgba(var(--agy-accent-rgb,96,165,250),0.75); }
        html[data-agy-surface="light"] #agy-vault-modal textarea.vm-ed { background:rgba(255,255,255,0.78); color:var(--agy-fg,#111827); border-color:var(--agy-border-strong,rgba(15,23,42,0.22)); }
        #agy-vault-modal .vm-cselect { position:relative; min-width:190px; z-index:30; }
        #agy-vault-modal .vm-cselect.open { z-index:220; }
        #agy-vault-modal .vm-cselect-btn { width:100%; height:32px; padding:0 11px; border-radius:var(--agy-radius-sm,7px); border:1px solid var(--agy-border-strong,rgba(255,255,255,0.22)); background:rgba(0,0,0,0.28); color:var(--agy-fg,#f1f5f9); font:inherit; font-size:12px; font-weight:500; cursor:pointer; display:flex; align-items:center; justify-content:space-between; gap:8px; text-align:left; }
        html[data-agy-surface="light"] #agy-vault-modal .vm-cselect-btn { background:rgba(255,255,255,0.88); color:var(--agy-fg,#111827); border-color:var(--agy-border-strong,rgba(15,23,42,0.24)); }
        #agy-vault-modal .vm-cselect-menu { position:absolute; left:0; right:0; top:calc(100% + 4px); z-index:240; border-radius:var(--agy-radius-sm,8px); background:var(--agy-surface-dropdown,rgba(15,18,28,0.97)) !important; backdrop-filter:none !important; -webkit-backdrop-filter:none !important; border:1px solid var(--agy-border-strong,rgba(255,255,255,0.24)); box-shadow:0 18px 42px rgba(0,0,0,0.58); padding:5px; display:none; flex-direction:column; gap:3px; max-height:220px; overflow-y:auto; scrollbar-width:auto; }
        #agy-vault-modal .vm-cselect-menu.flip-up { top:auto; bottom:calc(100% + 4px); }
        html[data-agy-surface="light"] #agy-vault-modal .vm-cselect-menu { background:var(--agy-surface-dropdown,rgba(252,253,255,0.98)) !important; border-color:rgba(15,23,42,0.22); box-shadow:0 16px 38px rgba(15,23,42,0.20), 0 0 0 1px rgba(15,23,42,0.06); }
        #agy-vault-modal .vm-cselect-menu.open { display:flex; animation:agyVaultMenuIn var(--agy-dur-ui, 145ms) var(--agy-ease-out, cubic-bezier(0.16, 1, 0.3, 1)); }
        #agy-vault-modal .vm-cselect-menu.flip-up.open { animation:agyVaultMenuUpIn var(--agy-dur-ui, 145ms) var(--agy-ease-out, cubic-bezier(0.16, 1, 0.3, 1)); }
        #agy-vault-modal .vm-cselect-menu.closing { display:flex; pointer-events:none !important; animation:agyVaultMenuOut var(--agy-dur-fast, 120ms) var(--agy-ease-in, cubic-bezier(0.4, 0, 1, 1)) forwards; }
        #agy-vault-modal .vm-cselect-menu.flip-up.closing { animation:agyVaultMenuUpOut var(--agy-dur-fast, 120ms) var(--agy-ease-in, cubic-bezier(0.4, 0, 1, 1)) forwards; }
        #agy-vault-modal .vm-cselect-opt { flex-shrink:0; min-height:31px; display:flex; align-items:center; padding:7px 10px; border:none; border-radius:calc(var(--agy-radius-sm,7px) * 0.75); background:transparent; color:var(--agy-fg,#f1f5f9); font:inherit; font-size:12px; line-height:1.3; text-align:left; cursor:pointer; transition:background .1s, color .1s; }
        html[data-agy-surface="light"] #agy-vault-modal .vm-cselect-opt { color:#111827; }
        #agy-vault-modal .vm-cselect-opt:hover { background:var(--agy-hover-bg,rgba(255,255,255,0.08)); color:var(--agy-fg); }
        #agy-vault-modal .vm-cselect-opt.active { background:rgba(var(--agy-accent-rgb,96,165,250),0.22); color:var(--agy-accent-text,rgb(var(--agy-accent-rgb,96,165,250))); font-weight:600; }
        html[data-agy-reduce-motion="1"] #agy-vault-modal *, html[data-agy-reduce-motion="1"] #agy-vault-modal *::before { animation:none !important; transition:none !important; }
        @media (prefers-reduced-motion: reduce) { #agy-vault-modal *, #agy-vault-modal *::before { animation:none !important; transition:none !important; } }
    `;
    document.head.appendChild(st);
}

function getIdeVaultAccounts() {
    if (Array.isArray(accountsList) && accountsList.length) return accountsList;
    if (Array.isArray(ideVaultState.tree?.accounts) && ideVaultState.tree.accounts.length) return ideVaultState.tree.accounts;
    return [{ id: PROFILE }];
}

function formatIdeVaultAccLabel(accId, ru) {
    const allAccs = getIdeVaultAccounts();
    const idx = allAccs.findIndex((a) => a && a.id === accId);
    const acc = (idx >= 0 ? allAccs[idx] : null) || { id: accId };
    const custom = String(acc.customLabel || "").trim();
    const disp = String(acc.displayName || "").trim();
    const email = String(acc.email || "").trim();
    const isPriv = typeof document !== "undefined" && document.documentElement?.dataset?.agyPrivacy === "1";
    const privStyle = (typeof document !== "undefined" && document.documentElement?.dataset?.agyPrivacyStyle) || "blur";
    if (isPriv) {
        if (privStyle !== "mask") {
            if (custom) return custom;
            if (disp) return disp;
            if (email) return email;
        }
        if (accId === "default") return ru ? "Основной" : "Primary";
        return idx >= 0 ? (ru ? `Аккаунт #${idx + 1}` : `Account #${idx + 1}`) : accId;
    }
    if (custom) return custom;
    if (disp && email && disp !== email) return `${disp} (${email})`;
    return disp || email || (accId === "default" ? (ru ? "Основной" : "Primary") : (idx >= 0 ? (ru ? `Аккаунт #${idx + 1}` : `Account #${idx + 1}`) : accId));
}

function renderIdeVaultAccLabelHtml(accId, ru, escFn) {
    const allAccs = getIdeVaultAccounts();
    const acc = allAccs.find((a) => a && a.id === accId) || { id: accId };
    const hasIdentity = Boolean(String(acc.customLabel || acc.displayName || acc.email || "").trim());
    const isPriv = typeof document !== "undefined" && document.documentElement?.dataset?.agyPrivacy === "1";
    const privStyle = (typeof document !== "undefined" && document.documentElement?.dataset?.agyPrivacyStyle) || "blur";
    const lbl = formatIdeVaultAccLabel(accId, ru);
    if (isPriv && privStyle !== "mask" && hasIdentity) {
        return `<span class="vm-priv">${escFn(lbl)}</span>`;
    }
    return escFn(lbl);
}

function formatIdeHistoryReason(reason, ru) {
    const mRu = { "save": "Сохранено", "before-edit": "До правки", "pre-overwrite": "Перед заменой", "pre-rollback": "Перед откатом", "rollback": "Откат", "copy": "Копия", "sync": "Синхронизация" };
    const mEn = { "save": "Saved", "before-edit": "Before edit", "pre-overwrite": "Before overwrite", "pre-rollback": "Before rollback", "rollback": "Rollback", "copy": "Copy", "sync": "Sync" };
    return (ru ? mRu : mEn)[reason] || reason || (ru ? "Версия" : "Version");
}

function formatIdeTs(ts, ru) {
    try {
        return new Date(Number(ts || 0)).toLocaleString(ru ? "ru-RU" : "en-US", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
    } catch { return ""; }
}

let _ideVaultFileSeq = 0;
let _ideVaultHistorySeq = 0;

function maskIdeWinUser(winUser) {
    const wu = String(winUser || "");
    if (!wu) return "";
    if (wu.startsWith("AgyAcc_")) return "AgyAcc_***";
    return wu.length > 3 ? wu.slice(0, 3) + "***" : "***";
}

function renderIdeWinUserHtml(winUser, escFn, prefix = "", suffix = "") {
    const wu = String(winUser || "");
    if (!wu) return "";
    const isPriv = typeof document !== "undefined" && document.documentElement?.dataset?.agyPrivacy === "1";
    const privStyle = (typeof document !== "undefined" && document.documentElement?.dataset?.agyPrivacyStyle) || "blur";
    if (isPriv) {
        if (privStyle === "mask") {
            return `${escFn(prefix)}Windows: ${escFn(maskIdeWinUser(wu))}${escFn(suffix)}`;
        }
        return `${escFn(prefix)}Windows: <span class="vm-priv">${escFn(wu)}</span>${escFn(suffix)}`;
    }
    return `${escFn(prefix)}Windows: ${escFn(wu)}${escFn(suffix)}`;
}

function loadIdeVaultHistory(scope, profileId, projectRoot, relPath) {
    const seq = ++_ideVaultHistorySeq;
    const qs = `?scope=${encodeURIComponent(scope)}&profileId=${encodeURIComponent(profileId || PROFILE)}&projectRoot=${encodeURIComponent(projectRoot || "")}&relPath=${encodeURIComponent(relPath)}`;
    return apiFetch("/vault/history" + qs)
        .then((r) => r.json())
        .then((res) => {
            if (seq !== _ideVaultHistorySeq) return;
            ideVaultState.historyVersions = res && res.ok && Array.isArray(res.versions) ? res.versions : [];
            if (ideVaultState.open) renderIdeVaultModal();
        })
        .catch(() => {});
}

function formatIdeVaultError(err, ru) {
    const code = String(err || "").trim();
    if (code === "forbidden_profile_binding") {
        return ru
            ? "Из вкладки аккаунта можно управлять только «Общие для всех» и текущим профилем. Для других аккаунтов используйте «Навыки» на экране выбора аккаунтов."
            : "From an account tab, only Shared and the active account can be edited. Use Skills in the Account Picker for other accounts.";
    }
    return code || (ru ? "Ошибка операции" : "Operation failed");
}

function loadIdeVaultFile(relPath, scope = "profile", profileId = ideVaultState.ctxProfileId || PROFILE, projectRoot = "") {
    const seq = ++_ideVaultFileSeq;
    const histSeq = ++_ideVaultHistorySeq;
    ideVaultState.ruleScope = scope;
    ideVaultState.ruleProfileId = profileId || PROFILE;
    ideVaultState.ruleProjectRoot = projectRoot || "";
    ideVaultState.rulePath = relPath;
    ideVaultState.ruleForbidden = false;
    ideVaultState.fileNotice = "";
    ideVaultState.fileNoticeHtml = "";
    ideVaultState.historyPreviewId = "";
    const qs = `?scope=${encodeURIComponent(scope)}&profileId=${encodeURIComponent(ideVaultState.ruleProfileId)}&projectRoot=${encodeURIComponent(ideVaultState.ruleProjectRoot)}&relPath=${encodeURIComponent(relPath)}`;
    return Promise.all([
        apiFetch("/vault/file" + qs).then((r) => r.json()),
        relPath.toLowerCase().endsWith(".md")
            ? apiFetch("/vault/history" + qs).then((r) => r.json()).catch(() => ({ ok: false }))
            : Promise.resolve({ ok: true, versions: [] }),
    ])
        .then(([res, histRes]) => {
            if (seq !== _ideVaultFileSeq) return;
            if (res && res.ok) {
                ideVaultState.ruleContent = String(res.content || "");
                ideVaultState.ruleAudit = res.audit || computeIdeRuleMetrics(ideVaultState.ruleContent);
                const isPriv = typeof document !== "undefined" && document.documentElement?.dataset?.agyPrivacy === "1";
                const privStyle = (typeof document !== "undefined" && document.documentElement?.dataset?.agyPrivacyStyle) || "blur";
                const hidePaths = document.documentElement?.dataset?.agyPrivacyPaths !== "0";
                const notes = [];
                const notesHtml = [];
                if (res.secretsRedactedCount > 0) {
                    const secMsg = isRu() ? `Ключи и пароли скрыты для безопасности (${res.secretsRedactedCount})` : `Secrets hidden for safety (${res.secretsRedactedCount})`;
                    notes.push(secMsg);
                    notesHtml.push(escHtml(secMsg));
                }
                if (Array.isArray(res.hardcodedUserPaths) && res.hardcodedUserPaths.length) {
                    const prefix = isRu() ? "Найдены ссылки на личную папку пользователя — другие аккаунты не смогут их открыть: " : "Personal user folder paths found (other accounts cannot open them): ";
                    const rawList = res.hardcodedUserPaths.join(", ");
                    const dispPaths = isPriv
                        ? res.hardcodedUserPaths.map((p) => maskSensitiveText(String(p), hidePaths))
                        : res.hardcodedUserPaths.map(String);
                    notes.push(prefix + dispPaths.join(", "));
                    if (isPriv && privStyle !== "mask") {
                        notesHtml.push(escHtml(prefix) + `<span class="vm-priv">${escHtml(rawList)}</span>`);
                    } else {
                        notesHtml.push(escHtml(prefix + dispPaths.join(", ")));
                    }
                }
                ideVaultState.fileNotice = notes.join(" · ");
                ideVaultState.fileNoticeHtml = notesHtml.join(" · ");
                if (histSeq === _ideVaultHistorySeq) {
                    ideVaultState.historyVersions = histRes && histRes.ok && Array.isArray(histRes.versions) ? histRes.versions : [];
                }
            } else {
                ideVaultState.ruleContent = "";
                ideVaultState.ruleAudit = computeIdeRuleMetrics("");
                ideVaultState.historyVersions = [];
                ideVaultState.ruleForbidden = res?.error === "forbidden_profile_binding";
                ideVaultState.statusMsg = formatIdeVaultError(res?.error || "Failed to load file", isRu());
                ideVaultState.statusErr = true;
            }
        })
        .catch((err) => {
            if (seq !== _ideVaultFileSeq) return;
            ideVaultState.ruleContent = "";
            ideVaultState.ruleAudit = computeIdeRuleMetrics("");
            ideVaultState.historyVersions = [];
            ideVaultState.statusMsg = String(err);
            ideVaultState.statusErr = true;
        })
        .finally(() => {
            if (seq === _ideVaultFileSeq && ideVaultState.open) renderIdeVaultModal();
        });
}

function isIdeVaultBusyInteracting() {
    if (!ideVaultState.open) return false;
    const modal = document.getElementById("agy-vault-modal");
    if (!modal) return false;
    if (ideVaultState.renameOpen || ideVaultState.copyBoxOpen) return true;
    const active = typeof document !== "undefined" ? document.activeElement : null;
    if (active && modal.contains?.(active)) {
        const tag = String(active.tagName || "").toUpperCase();
        if (tag === "TEXTAREA" || tag === "INPUT" || tag === "SELECT") return true;
    }
    if (modal.querySelector?.(".vm-cselect-menu.open")) return true;
    return false;
}

let _ideVaultDataSeq = 0;
let _lastIdeVaultDataSig = "";
function loadIdeVaultData(opts = {}) {
    if (!EXT_ACCOUNTS_ENABLED) return Promise.resolve();
    const seq = ++_ideVaultDataSeq;
    const background = Boolean(opts && opts.background);
    const reqProfileId = ideVaultState.ctxProfileId || PROFILE;
    return Promise.all([
        apiFetch("/vault/tree?profileId=" + encodeURIComponent(reqProfileId)).then((r) => r.json()).catch(() => null),
        apiFetch("/vault/projects").then((r) => r.json()).catch(() => ({ projects: [] })),
    ]).then(([treeRes, projRes]) => {
        if (seq !== _ideVaultDataSeq) return;
        let nextSig = "";
        try { nextSig = reqProfileId + "|" + JSON.stringify([treeRes, projRes]); } catch {}
        const changed = !nextSig || nextSig !== _lastIdeVaultDataSig;
        if (nextSig) _lastIdeVaultDataSig = nextSig;
        if (treeRes && treeRes.ok) ideVaultState.tree = treeRes;
        if (projRes && Array.isArray(projRes.projects)) ideVaultState.projects = projRes.projects;
        if (changed && ideVaultState.open && (!background || (!isIdeVaultBusyInteracting() && !(ideVaultState.tab === "rules" && document.getElementById("agy-vm-rule-text"))))) {
            renderIdeVaultModal();
        }
    });
}

function openIdeVaultModal(tab = "skills") {
    if (!EXT_ACCOUNTS_ENABLED) return;
    try { window.dispatchEvent(new CustomEvent("agy-close-settings")); } catch {}
    ensureIdeVaultStyles();
    ideVaultState.open = true;
    ideVaultState.tab = ["skills", "rules", "projects"].includes(tab) ? tab : "skills";
    ideVaultState.statusMsg = "";
    ideVaultState.statusErr = false;
    ideVaultState.copyBoxOpen = false;
    ideVaultState.copySource = null;
    renderIdeVaultModal();
    void loadIdeVaultData();
    if (ideVaultState.tab === "rules") {
        void loadIdeVaultFile(ideVaultState.rulePath || "GEMINI.md", ideVaultState.ruleScope || "profile", ideVaultState.ruleProfileId || PROFILE, ideVaultState.ruleProjectRoot || "");
    }
}

function closeIdeVaultModal() {
    ideVaultState.open = false;
    const el = document.getElementById("agy-vault-modal");
    if (!el) return;
    const wasOpen = Boolean(el.classList?.contains("open"));
    clearCtxMotionTimerFor(el);
    el.classList?.remove("open");
    if (wasOpen && !isCtxReducedMotion() && typeof setTimeout === "function") {
        el.classList?.add("closing");
        scheduleCtxMotionTimer(el, 155, () => {
            if (!ideVaultState.open && el.classList) el.classList.remove("closing");
        });
    } else {
        el.classList?.remove("closing");
    }
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("agy-close-vault", closeIdeVaultModal);
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("keydown", (e) => {
        if (e && e.key === "Escape" && ideVaultState.open) {
            const openMenu = document.querySelector("#agy-vault-modal .vm-cselect-menu.open");
            if (openMenu) {
                openMenu.classList.remove("open");
                if (!isCtxReducedMotion() && typeof setTimeout === "function") {
                    openMenu.classList.add("closing");
                    scheduleCtxMotionTimer(openMenu, 125, () => {
                        if (!openMenu.classList.contains("open")) openMenu.classList.remove("closing", "flip-up");
                    });
                } else {
                    openMenu.classList.remove("closing", "flip-up");
                }
                openMenu.closest(".vm-cselect")?.classList?.remove("open");
                return;
            }
            closeIdeVaultModal();
        }
    }, true);
}

function getIdeRuleFileOptions(ru) {
    const accounts = getIdeVaultAccounts();
    const projects = ideVaultState.projects || [];
    const activePid = ideVaultState.ctxMode === "profile" ? ideVaultState.ctxProfileId : "";
    const opts = [
        { scope: "shared", profileId: "default", projectRoot: "", relPath: "rules/GEMINI.md", lbl: ru ? "Общие правила · GEMINI.md" : "Shared Rules · GEMINI.md" },
        { scope: "shared", profileId: "default", projectRoot: "", relPath: "rules/AGENTS.md", lbl: ru ? "Общие правила · AGENTS.md" : "Shared Rules · AGENTS.md" },
    ];
    for (const o of opts) o.lblHtml = escHtml(o.lbl);
    const orderedAccs = activePid
        ? accounts.slice().sort((a, b) => (a.id === activePid ? -1 : b.id === activePid ? 1 : 0))
        : accounts;
    for (const acc of orderedAccs) {
        const title = formatIdeVaultAccLabel(acc.id, ru);
        const titleHtml = renderIdeVaultAccLabelHtml(acc.id, ru, escHtml);
        opts.push({ scope: "profile", profileId: acc.id, projectRoot: "", relPath: "GEMINI.md", lbl: `${title} · GEMINI.md`, lblHtml: `${titleHtml} · GEMINI.md` });
        opts.push({ scope: "profile", profileId: acc.id, projectRoot: "", relPath: "config/GEMINI.md", lbl: `${title} · config/GEMINI.md`, lblHtml: `${titleHtml} · config/GEMINI.md` });
        opts.push({ scope: "profile", profileId: acc.id, projectRoot: "", relPath: "config/mcp_config.json", lbl: `${title} · config/mcp_config.json`, lblHtml: `${titleHtml} · config/mcp_config.json` });
        opts.push({ scope: "profile", profileId: acc.id, projectRoot: "", relPath: "config/hooks.json", lbl: `${title} · config/hooks.json`, lblHtml: `${titleHtml} · config/hooks.json` });
    }
    const filteredProjs = activePid
        ? projects.filter((p) => Array.isArray(p.profiles) && p.profiles.includes(activePid))
        : projects;
    for (const pr of filteredProjs) {
        if (!pr.folderPath) continue;
        const agLbl = `${ru ? "Проект" : "Project"} «${pr.name || pr.id}» · AGENTS.md`;
        const gmLbl = `${ru ? "Проект" : "Project"} «${pr.name || pr.id}» · GEMINI.md`;
        opts.push({ scope: "project", profileId: activePid || "default", projectRoot: pr.folderPath, relPath: "AGENTS.md", lbl: agLbl, lblHtml: escHtml(agLbl) });
        opts.push({ scope: "project", profileId: activePid || "default", projectRoot: pr.folderPath, relPath: "GEMINI.md", lbl: gmLbl, lblHtml: escHtml(gmLbl) });
    }
    return opts;
}

function renderIdeVaultModal() {
    if (typeof document === "undefined" || !document.body) return;
    let modal = document.getElementById("agy-vault-modal");
    if (!modal) {
        modal = document.createElement("div");
        modal.id = "agy-vault-modal";
        modal.setAttribute("role", "dialog");
        modal.setAttribute("aria-modal", "true");
        modal.setAttribute("data-agy-no-i18n", "1");
        modal.addEventListener("click", (e) => { if (e.target === modal) closeIdeVaultModal(); });
        document.body.appendChild(modal);
    }
    clearCtxMotionTimerFor(modal);
    modal.classList.remove("closing");
    modal.classList.toggle("open", Boolean(ideVaultState.open));
    if (!ideVaultState.open) return;

    const ru = isRu();
    const t = ideVaultState.tab;
    const accounts = getIdeVaultAccounts();
    const tree = ideVaultState.tree || {};
    const shared = tree.shared || {};
    const profMap = tree.profiles || {};
    const isPriv = typeof document !== "undefined" && document.documentElement?.dataset?.agyPrivacy === "1";
    const hidePaths = document.documentElement?.dataset?.agyPrivacyPaths !== "0";
    const maskPath = (p) => {
        const s = String(p || "");
        if (!isPriv || !hidePaths) return s;
        return s.replace(/[A-Za-z]:[/\\]+Users[/\\]+[^\\/\s]+/gi, "C:\\Users\\***").replace(/\/(?:home|Users)\/[^/\s]+/g, "/home/***");
    };

    const ctxOpts = [
        { val: "shared:", lblHtml: escHtml(ru ? "Общие для всех" : "Shared for All") },
        ...accounts.map((acc) => ({ val: `profile:${acc.id}`, lblHtml: renderIdeVaultAccLabelHtml(acc.id, ru, escHtml) })),
    ];
    const curCtxVal = ideVaultState.ctxMode === "profile" ? `profile:${ideVaultState.ctxProfileId}` : "shared:";
    const activeCtxOpt = ctxOpts.find((o) => o.val === curCtxVal) || ctxOpts[0];

    const renderCopyBox = () => {
        if (!ideVaultState.copyBoxOpen || !ideVaultState.copySource) return "";
        const src = ideVaultState.copySource;
        const sharedLbl = ru ? "Общие для всех" : "Shared for All";
        const targets = [{ id: "shared", lbl: sharedLbl, lblHtml: escHtml(sharedLbl) }];
        for (const acc of accounts) {
            if (src.sourceScope === "profile" && acc.id === src.sourceProfileId) continue;
            targets.push({ id: acc.id, lbl: formatIdeVaultAccLabel(acc.id, ru), lblHtml: renderIdeVaultAccLabelHtml(acc.id, ru, escHtml) });
        }
        return `<div class="vm-copy-box">
            <div class="vm-row"><b>${ru ? `Скопировать «${src.titleHtml || escHtml(src.title || src.relPath)}» в:` : `Copy "${src.titleHtml || escHtml(src.title || src.relPath)}" to:`}</b><button type="button" class="vm-btn sm" id="agy-vm-copy-cancel">×</button></div>
            <div class="vm-check-grid">${targets.map((tg) => `<label class="vm-check-pill"><input type="checkbox" class="agy-vm-copy-chk" data-target-id="${escHtml(tg.id)}"${ideVaultState.copyTargets[tg.id] ? " checked" : ""}><span>${tg.lblHtml || escHtml(tg.lbl)}</span></label>`).join("")}</div>
            <div class="vm-row" style="justify-content:flex-end;">
                <button type="button" class="vm-btn sm" id="agy-vm-copy-all">${escHtml(ru ? "Выбрать все профили" : "Select All Profiles")}</button>
                <button type="button" class="vm-btn sm primary" id="agy-vm-copy-apply">${escHtml(ru ? "Скопировать" : "Copy Now")}</button>
            </div>
        </div>`;
    };

    let toolbarHtml = "";
    let ruleFileOpts = [];
    let activeRuleOpt = null;
    let ruleMetrics = null;
    let isJsonFile = false;
    if (t === "rules") {
        ruleMetrics = computeIdeRuleMetrics(ideVaultState.ruleContent);
        ruleFileOpts = getIdeRuleFileOptions(ru);
        const curRuleKey = `${ideVaultState.ruleScope}:${ideVaultState.ruleProfileId}:${ideVaultState.ruleProjectRoot}:${ideVaultState.rulePath}`;
        activeRuleOpt = ruleFileOpts.find((o) => `${o.scope}:${o.profileId}:${o.projectRoot}:${o.relPath}` === curRuleKey) || ruleFileOpts[0];
        const fillPct = Math.min(100, Math.round((ruleMetrics.byteLength / 24000) * 100));
        const fillCls = (ruleMetrics.overByteLimit || ruleMetrics.overTokenBudget) ? "over" : (fillPct > 80 ? "warn" : "");
        isJsonFile = ideVaultState.rulePath.toLowerCase().endsWith(".json");
        toolbarHtml = `<div class="vm-toolbar">
            <div class="vm-cselect" id="agy-vm-rule-cselect" style="flex:1;min-width:240px;">
                <button type="button" class="vm-cselect-btn" id="agy-vm-rule-btn" aria-haspopup="listbox" aria-expanded="false">
                    <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${activeRuleOpt ? (activeRuleOpt.lblHtml || escHtml(activeRuleOpt.lbl)) : escHtml(ideVaultState.rulePath)}</span>
                    <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
                </button>
                <div class="vm-cselect-menu" id="agy-vm-rule-menu" role="listbox">${ruleFileOpts.map((o, idx) => `<button type="button" class="vm-cselect-opt${activeRuleOpt === o ? " active" : ""}" data-vm-file-idx="${idx}">${o.lblHtml || escHtml(o.lbl)}</button>`).join("")}</div>
            </div>
            <div class="vm-meter-wrap">
                <div class="vm-meter-track"><div class="vm-meter-fill ${fillCls}" id="agy-vm-meter-fill" style="transform:scaleX(${(fillPct / 100).toFixed(4)});"></div></div>
                <span id="agy-vm-rule-meter" class="vm-muted">${ruleMetrics.byteLength} / 24000 ${ru ? "байт" : "B"}</span>
            </div>
        </div>`;
    }

    let bodyHtml = "";
    if (t === "skills") {
        const allSharedItems = [
            ...(shared.skills || []).map((x) => ({ ...x, cat: "skills", catLbl: ru ? "Навык" : "Skill" })),
            ...(shared.plugins || []).map((x) => ({ ...x, cat: "plugins", catLbl: ru ? "Плагин" : "Plugin" })),
            ...(shared.hooks || []).map((x) => ({ ...x, cat: "hooks", catLbl: ru ? "Хук" : "Hook" })),
            ...(shared.rules || []).map((x) => ({ ...x, cat: "rules", catLbl: ru ? "Правило" : "Rule" })),
        ];
        if (ideVaultState.ctxMode === "shared") {
            bodyHtml += `<div class="vm-box">
                <div class="vm-row">
                    <b>${escHtml(ru ? "Общая папка для всех аккаунтов" : "Shared Folder for All Accounts")}</b>
                    <div style="display:flex;gap:6px;flex-wrap:wrap;">
                        <button type="button" class="vm-btn sm" id="agy-vm-open-dir">${escHtml(ru ? "Открыть папку" : "Open Folder")}</button>
                        <button type="button" class="vm-btn sm primary" id="agy-vm-sync-now">${escHtml(ru ? "Синхронизировать все общие" : "Sync All Shared")}</button>
                    </div>
                </div>
                <div class="vm-muted">${escHtml(ru ? "Изменения в «Общих» сразу применяются ко всем аккаунтам с режимом «Общие». Аккаунты в режиме «Свои» не затрагиваются." : "Changes in Shared automatically apply to accounts in Shared mode. Accounts in Own mode are kept separate.")} · ${escHtml(maskPath(tree.sharedDir || ""))}</div>
                <label style="display:flex;align-items:center;gap:7px;font-size:12px;cursor:pointer;">
                    <input type="checkbox" id="agy-vm-auto-apply"${tree.autoApplySharedOnNew ? " checked" : ""}>
                    <span>${escHtml(ru ? "Автоматически применять общие навыки и правила к новым аккаунтам" : "Automatically apply shared skills & rules to new accounts")}</span>
                </label>`;
            if (allSharedItems.length) {
                for (const item of allSharedItems) {
                    bodyHtml += `<div class="vm-list-row">
                        <div><span class="vm-tag">${escHtml(item.catLbl)}</span> <b>${escHtml(item.name || item.relPath)}</b>${item.fileCount > 1 ? ` <span class="vm-muted">(${item.fileCount} ${ru ? "файлов" : "files"})</span>` : ""}</div>
                        <button type="button" class="vm-btn sm agy-vm-copy-item" data-scope="shared" data-pid="default" data-cat="${escHtml(item.cat)}" data-rel="${escHtml(item.relPath)}" data-title="${escHtml(item.name || item.relPath)}">${escHtml(ru ? "Скопировать в…" : "Copy to…")}</button>
                    </div>`;
                }
            } else {
                bodyHtml += `<div class="vm-muted">${escHtml(ru ? "В общей папке пока пусто. Выберите аккаунт вверху и нажмите «Сделать общим» у нужного навыка или правила, либо откройте папку вручную." : "Shared folder is empty. Select an account above and click Make Shared on any skill or rule, or open the folder.")}</div>`;
            }
            bodyHtml += `</div>`;
            bodyHtml += renderCopyBox();
            bodyHtml += `<div class="vm-box"><b>${escHtml(ru ? "Режим аккаунтов" : "Account Modes")}</b>`;
            for (const acc of accounts) {
                const pm = profMap[acc.id] || {};
                const cnt = (pm.skills || []).length + (pm.plugins || []).length;
                const winHintHtml = renderIdeWinUserHtml(acc.winUser, escHtml, " · ");
                bodyHtml += `<div class="vm-list-row">
                    <div><b>${renderIdeVaultAccLabelHtml(acc.id, ru, escHtml)}</b> <span class="vm-muted">· ${ru ? `элементов: ${cnt} · правил: ${(pm.rules || []).length}` : `${cnt} items · ${(pm.rules || []).length} rules`}${winHintHtml}</span></div>
                    <div class="vm-seg" role="group">
                        <button type="button" class="vm-seg-btn${!pm.override ? " active" : ""} agy-vm-mode-btn" data-acc-id="${escHtml(acc.id)}" data-ov="0">${escHtml(ru ? "Общие" : "Shared")}</button>
                        <button type="button" class="vm-seg-btn${pm.override ? " active" : ""} agy-vm-mode-btn" data-acc-id="${escHtml(acc.id)}" data-ov="1">${escHtml(ru ? "Свои" : "Own")}</button>
                    </div>
                </div>`;
            }
            bodyHtml += `</div>`;
        } else {
            const pid = ideVaultState.ctxProfileId;
            const accObj = accounts.find((a) => a && a.id === pid) || { id: pid };
            const pm = profMap[pid] || {};
            const profItems = [
                ...(pm.skills || []).map((x) => ({ ...x, cat: "skills", catLbl: ru ? "Навык" : "Skill" })),
                ...(pm.plugins || []).map((x) => ({ ...x, cat: "plugins", catLbl: ru ? "Плагин" : "Plugin" })),
                ...(pm.hooks || []).map((x) => ({ ...x, cat: "hooks", catLbl: ru ? "Хук" : "Hook" })),
                ...(pm.mcp || []).map((x) => ({ ...x, cat: "mcp", catLbl: "MCP" })),
            ];
            bodyHtml += `<div class="vm-box">
                <div class="vm-row">
                    <div>
                        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                            <b>${renderIdeVaultAccLabelHtml(pid, ru, escHtml)}</b>
                            <button type="button" class="vm-btn sm" id="agy-vm-rename-toggle">${escHtml(ru ? "Переименовать" : "Rename")}</button>
                        </div>
                        <div class="vm-muted">${renderIdeWinUserHtml(accObj.winUser, escHtml, "", " · ")}${escHtml(pm.override ? (ru ? "Режим «Свои»: общие обновления не перезаписывают этот аккаунт." : "Own mode: skipped during shared updates.") : (ru ? "Режим «Общие»: изменения из общей папки применяются сюда автоматически." : "Shared mode: receives updates from Shared automatically."))}</div>
                    </div>
                    <div class="vm-seg" role="group">
                        <button type="button" class="vm-seg-btn${!pm.override ? " active" : ""} agy-vm-mode-btn" data-acc-id="${escHtml(pid)}" data-ov="0">${escHtml(ru ? "Общие для всех" : "Use Shared")}</button>
                        <button type="button" class="vm-seg-btn${pm.override ? " active" : ""} agy-vm-mode-btn" data-acc-id="${escHtml(pid)}" data-ov="1">${escHtml(ru ? "Свои (не перезаписывать)" : "Keep Own")}</button>
                    </div>
                </div>`;
            if (ideVaultState.renameOpen) {
                bodyHtml += `<div class="vm-rename-bar">
                    <input type="text" class="vm-inp" id="agy-vm-rename-inp" maxlength="48" value="${escHtml(ideVaultState.renameVal || accObj.customLabel || "")}" placeholder="${escHtml(ru ? "Новое название профиля..." : "New profile name...")}" style="flex:1;min-width:170px;">
                    ${accObj.winUser ? `<label class="vm-check-pill"><input type="checkbox" id="agy-vm-rename-win"${ideVaultState.renameWinChk ? " checked" : ""}><span>${escHtml(ru ? "Переименовать пользователя Windows (UAC)" : "Rename Windows user (UAC)")}</span></label>` : ""}
                    <button type="button" class="vm-btn sm primary" id="agy-vm-rename-save">${escHtml(ru ? "Сохранить имя" : "Save Name")}</button>
                </div>`;
            }
            bodyHtml += `<div style="display:flex;gap:6px;flex-wrap:wrap;">
                    <button type="button" class="vm-btn sm primary" id="agy-vm-pull-shared">${escHtml(ru ? "Применить общие сюда" : "Apply Shared Here")}</button>
                    <button type="button" class="vm-btn sm" id="agy-vm-open-dir">${escHtml(ru ? "Открыть общую папку" : "Open Shared Folder")}</button>
                </div>
            </div>`;
            bodyHtml += `<div class="vm-box"><b>${escHtml(ru ? "Навыки, плагины и конфиги аккаунта" : "Account Skills, Plugins & Configs")}</b>`;
            if (profItems.length) {
                for (const item of profItems) {
                    const isCfg = item.cat === "mcp" || item.relPath.endsWith("hooks.json");
                    bodyHtml += `<div class="vm-list-row">
                        <div><span class="vm-tag">${escHtml(item.catLbl)}</span> <b>${escHtml(item.name || item.relPath)}</b>${item.fileCount > 1 ? ` <span class="vm-muted">(${item.fileCount} ${ru ? "файлов" : "files"})</span>` : ""}</div>
                        <div style="display:flex;gap:6px;flex-wrap:wrap;">
                            ${isCfg ? `<button type="button" class="vm-btn sm agy-vm-open-cfg" data-pid="${escHtml(pid)}" data-rel="${escHtml(item.relPath)}">${escHtml(ru ? "Открыть" : "View")}</button>` : `
                                <button type="button" class="vm-btn sm agy-vm-promote-item" data-pid="${escHtml(pid)}" data-cat="${escHtml(item.cat)}" data-rel="${escHtml(item.relPath)}">${escHtml(ru ? "Сделать общим" : "Make Shared")}</button>
                                <button type="button" class="vm-btn sm agy-vm-copy-item" data-scope="profile" data-pid="${escHtml(pid)}" data-cat="${escHtml(item.cat)}" data-rel="${escHtml(item.relPath)}" data-title="${escHtml(item.name || item.relPath)}">${escHtml(ru ? "Копировать в…" : "Copy to…")}</button>
                            `}
                        </div>
                    </div>`;
                }
            } else {
                bodyHtml += `<div class="vm-muted">${escHtml(ru ? "Пользовательских навыков и плагинов в этом аккаунте пока не найдено (в .gemini/config/)." : "No custom skills or plugins found in this account (.gemini/config/).")}</div>`;
            }
            bodyHtml += `</div>`;
            bodyHtml += renderCopyBox();
        }
    } else if (t === "rules") {
        const isReadonlyRule = isJsonFile || Boolean(ideVaultState.ruleForbidden);
        bodyHtml += `<div class="vm-box">`;
        if (ruleMetrics && (ruleMetrics.overByteLimit || ruleMetrics.overTokenBudget)) {
            bodyHtml += `<div class="vm-warn">${escHtml(ru ? "Файл слишком большой (больше 24 КБ или ~20 000 токенов) — сократите текст, иначе часть правил обрежется." : "File too large (> 24 KB or ~20,000 tokens) — shorten it so Antigravity doesn't cut off rules.")}</div>`;
        }
        if (ideVaultState.fileNoticeHtml || ideVaultState.fileNotice) {
            bodyHtml += `<div class="vm-warn">${ideVaultState.fileNoticeHtml || escHtml(ideVaultState.fileNotice)}</div>`;
        }
        bodyHtml += `<textarea class="vm-ed" id="agy-vm-rule-text"${isReadonlyRule ? " readonly" : ""} placeholder="${escHtml(ru ? "Введите правила для ИИ (Markdown)..." : "Write AI rules (Markdown)...")}">${escHtml(ideVaultState.ruleContent)}</textarea>`;
        bodyHtml += `<div class="vm-row">
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
                ${!isReadonlyRule ? `<button type="button" class="vm-btn sm" id="agy-vm-hist-toggle">${escHtml(ru ? `История версий (${(ideVaultState.historyVersions || []).length})` : `History (${(ideVaultState.historyVersions || []).length})`)}</button>` : ""}
                ${!isReadonlyRule && ideVaultState.ruleScope !== "shared" ? `<button type="button" class="vm-btn sm" id="agy-vm-rule-promote">${escHtml(ru ? "Сделать общим" : "Make Shared")}</button>` : ""}
                ${!isReadonlyRule ? `<button type="button" class="vm-btn sm" id="agy-vm-rule-copy">${escHtml(ru ? "Скопировать в профили…" : "Copy to Profiles…")}</button>` : ""}
            </div>
            ${isReadonlyRule ? "" : `<button type="button" class="vm-btn primary" id="agy-vm-save-rule">${escHtml(ru ? "Сохранить" : "Save")}</button>`}
        </div></div>`;
        bodyHtml += renderCopyBox();
        if (ideVaultState.historyOpen && !isJsonFile) {
            const vers = ideVaultState.historyVersions || [];
            bodyHtml += `<div class="vm-box"><div class="vm-row"><b>${escHtml(ru ? "История версий (без срока давности)" : "Version History (Permanent)")}</b><span class="vm-muted">${escHtml(ru ? "Создаётся при сохранении или перед перезаписью, если текст изменился" : "Saved on edit or before overwrite when content changes")}</span></div>`;
            if (!vers.length) {
                bodyHtml += `<div class="vm-muted">${escHtml(ru ? "Сохранённых версий для этого файла пока нет." : "No saved versions for this file yet.")}</div>`;
            } else {
                bodyHtml += `<div class="vm-hist-list">`;
                for (const v of vers) {
                    const isPrev = ideVaultState.historyPreviewId === v.id;
                    bodyHtml += `<div class="vm-hist-item">
                        <div class="vm-row">
                            <div><span class="vm-tag">${escHtml(formatIdeHistoryReason(v.reason, ru))}</span> <b>${escHtml(formatIdeTs(v.ts, ru))}</b> <span class="vm-muted">· ${v.byteLength} ${ru ? "байт" : "B"}${v.sourceLabel ? ` · ${escHtml(v.sourceLabel)}` : ""}</span></div>
                            <div style="display:flex;gap:6px;">
                                <button type="button" class="vm-btn sm agy-vm-hist-prev" data-vid="${escHtml(v.id)}">${escHtml(isPrev ? (ru ? "Скрыть" : "Hide") : (ru ? "Просмотр" : "Preview"))}</button>
                                <button type="button" class="vm-btn sm primary agy-vm-hist-roll" data-vid="${escHtml(v.id)}">${escHtml(ru ? "Откатить" : "Restore")}</button>
                            </div>
                        </div>
                        ${isPrev ? `<pre class="vm-hist-preview">${escHtml(v.content || "")}</pre>` : ""}
                    </div>`;
                }
                bodyHtml += `</div>`;
            }
            bodyHtml += `</div>`;
        }
    } else {
        const projs = ideVaultState.projects || [];
        const focusPid = ideVaultState.ctxMode === "profile" ? ideVaultState.ctxProfileId : "";
        const sortedProjs = focusPid
            ? projs.slice().sort((a, b) => (((a.profiles || []).includes(focusPid) ? 0 : 1) - ((b.profiles || []).includes(focusPid) ? 0 : 1)))
            : projs;
        bodyHtml += `<div class="vm-box"><div class="vm-row"><b>${escHtml(ru ? "Проекты и доступ по аккаунтам" : "Projects & Account Access")}</b><span class="vm-muted">${escHtml(ru ? "Отметьте нужные аккаунты — проект добавится в профиль и получит права Windows к папке (история чатов не переносится)" : "Select accounts to link the project and grant Windows folder access (no chat history copied)")}</span></div>`;
        if (!sortedProjs.length) {
            bodyHtml += `<div class="vm-muted">${escHtml(ru ? "Проекты в аккаунтах пока не найдены." : "No projects found in accounts yet.")}</div>`;
        } else {
            for (const pr of sortedProjs) {
                const uri = pr.folderUri || "";
                const dispPath = maskPath(pr.folderPath || uri);
                if (!ideVaultState.projTargets[uri]) {
                    const initMap = {};
                    for (const acc of accounts) {
                        const linked = (pr.profiles || []).includes(acc.id);
                        const acl = pr.aclStatus?.[acc.id];
                        if ((focusPid && acc.id === focusPid && (!linked || (acl && !acl.ok))) || (!focusPid && (!linked || (acl && !acl.ok)))) {
                            initMap[acc.id] = true;
                        }
                    }
                    ideVaultState.projTargets[uri] = initMap;
                }
                const selMap = ideVaultState.projTargets[uri];
                const pillsHtml = accounts.map((acc) => {
                    const linked = (pr.profiles || []).includes(acc.id);
                    const acl = pr.aclStatus?.[acc.id];
                    const ready = linked && (!acl || acl.ok);
                    const cls = ready ? "is-ok" : (linked && acl && !acl.ok ? "is-warn" : "");
                    const stIcon = ready ? "✓" : (linked && acl && !acl.ok ? "!" : "+");
                    const stText = ready ? (ru ? "готов" : "ready") : (linked && acl && !acl.ok ? (ru ? "нет прав" : "no access") : (ru ? "добавить" : "add"));
                    return `<label class="vm-check-pill ${cls}"><input type="checkbox" class="agy-vm-proj-chk" data-uri="${escHtml(uri)}" data-acc-id="${escHtml(acc.id)}"${selMap[acc.id] ? " checked" : ""}><span><b>${renderIdeVaultAccLabelHtml(acc.id, ru, escHtml)}</b></span><span class="vm-pill-st">${escHtml(stIcon)} ${escHtml(stText)}</span></label>`;
                }).join("");
                bodyHtml += `<div class="vm-list-row" style="flex-direction:column;align-items:stretch;gap:8px;">
                    <div class="vm-row">
                        <div style="min-width:220px;flex:1;">
                            <div><b>${escHtml(pr.name || pr.id)}</b></div>
                            <div class="vm-muted">${escHtml(dispPath)}</div>
                        </div>
                        <button type="button" class="vm-btn sm primary agy-vm-sync-proj" data-uri="${escHtml(uri)}">${escHtml(ru ? "Применить к выбранным" : "Apply to Selected")}</button>
                    </div>
                    <div class="vm-check-grid">${pillsHtml}</div>
                </div>`;
            }
        }
        bodyHtml += `</div>`;
    }

    const tabsHtml = [
        { id: "skills", lbl: ru ? "Навыки и расширения" : "Skills & Extensions" },
        { id: "rules", lbl: ru ? "Правила для ИИ" : "AI Rules" },
        { id: "projects", lbl: ru ? "Проекты и доступ" : "Projects & Access" },
    ].map((x) => `<button type="button" class="vm-tab${t === x.id ? " active" : ""}" data-vm-tab="${x.id}">${escHtml(x.lbl)}</button>`).join("");

    _ctxSafeHtml(modal, `<div class="vm-card">
        <div class="vm-head">
            <h3 class="vm-title">${escHtml(ru ? "Навыки, правила и проекты" : "Skills, Rules & Projects")}</h3>
            <div class="vm-head-controls">
                <div class="vm-cselect" id="agy-vm-ctx-cselect" style="min-width:195px;max-width:260px;">
                    <button type="button" class="vm-cselect-btn" id="agy-vm-ctx-btn" aria-haspopup="listbox" aria-expanded="false">
                        <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${activeCtxOpt.lblHtml}</span>
                        <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
                    </button>
                    <div class="vm-cselect-menu" id="agy-vm-ctx-menu" role="listbox">${ctxOpts.map((o) => `<button type="button" class="vm-cselect-opt${o.val === activeCtxOpt.val ? " active" : ""}" data-vm-ctx="${escHtml(o.val)}">${o.lblHtml}</button>`).join("")}</div>
                </div>
                <button type="button" class="vm-btn" id="agy-vm-close">×</button>
            </div>
        </div>
        <div class="vm-tabs">${tabsHtml}</div>
        ${toolbarHtml}
        <div class="vm-body">${bodyHtml}</div>
        ${ideVaultState.statusMsg ? `<div class="vm-muted" style="color:${ideVaultState.statusErr ? "var(--agy-danger-fg,#f87171)" : "var(--agy-ok-fg,#34d399)"};font-weight:600;">${(ideVaultState.statusMsgHtmlFor === ideVaultState.statusMsg && ideVaultState.statusMsgHtml) ? ideVaultState.statusMsgHtml : escHtml(ideVaultState.statusMsg)}</div>` : ""}
    </div>`);

    const setVmMenuState = (m, willOpen, cs, triggerBtn) => {
        if (!m) return;
        clearCtxMotionTimerFor(m);
        if (willOpen) {
            m.classList.remove("closing");
            m.classList.add("open");
            cs?.classList?.add("open");
            triggerBtn?.setAttribute("aria-expanded", "true");
            return;
        }
        const wasOpen = m.classList.contains("open");
        m.classList.remove("open");
        cs?.classList?.remove("open");
        triggerBtn?.setAttribute("aria-expanded", "false");
        if (wasOpen && !isCtxReducedMotion() && typeof setTimeout === "function") {
            m.classList.add("closing");
            scheduleCtxMotionTimer(m, 125, () => {
                if (!m.classList.contains("open")) m.classList.remove("closing", "flip-up");
            });
        } else {
            m.classList.remove("closing", "flip-up");
        }
    };
    const closeVmMenus = (exceptId = "") => {
        modal.querySelectorAll(".vm-cselect-menu.open").forEach((m) => {
            if (exceptId && m.id === exceptId) return;
            const cs = m.closest(".vm-cselect");
            setVmMenuState(m, false, cs, cs?.querySelector(".vm-cselect-btn"));
        });
    };

    document.getElementById("agy-vm-close")?.addEventListener("click", closeIdeVaultModal);
    modal.querySelector(".vm-card")?.addEventListener("click", (e) => {
        if (!e.target?.closest?.(".vm-cselect")) closeVmMenus();
    });
    document.getElementById("agy-vm-ctx-btn")?.addEventListener("click", (e) => {
        e.stopPropagation();
        const cs = document.getElementById("agy-vm-ctx-cselect");
        const menu = document.getElementById("agy-vm-ctx-menu");
        if (!menu) return;
        const willOpen = !menu.classList.contains("open");
        closeVmMenus(willOpen ? menu.id : "");
        setVmMenuState(menu, willOpen, cs, e.currentTarget);
    });
    modal.querySelectorAll("[data-vm-ctx]").forEach((optBtn) => {
        optBtn.addEventListener("click", () => {
            const raw = String(optBtn.getAttribute("data-vm-ctx") || "shared:");
            closeVmMenus();
            if (raw.startsWith("profile:")) {
                ideVaultState.ctxMode = "profile";
                ideVaultState.ctxProfileId = raw.slice("profile:".length) || PROFILE;
            } else {
                ideVaultState.ctxMode = "shared";
            }
            ideVaultState.copyBoxOpen = false;
            ideVaultState.statusMsg = "";
            if (ideVaultState.tab === "rules") {
                if (ideVaultState.ctxMode === "shared") {
                    ideVaultState.ruleScope = "shared";
                    ideVaultState.ruleProfileId = "default";
                    ideVaultState.ruleProjectRoot = "";
                    ideVaultState.rulePath = "rules/GEMINI.md";
                } else {
                    ideVaultState.ruleScope = "profile";
                    ideVaultState.ruleProfileId = ideVaultState.ctxProfileId;
                    ideVaultState.ruleProjectRoot = "";
                    ideVaultState.rulePath = "GEMINI.md";
                }
                renderIdeVaultModal();
                void loadIdeVaultFile(ideVaultState.rulePath, ideVaultState.ruleScope, ideVaultState.ruleProfileId, "");
            } else {
                renderIdeVaultModal();
            }
        });
    });

    modal.querySelectorAll("[data-vm-tab]").forEach((btn) => {
        btn.addEventListener("click", () => {
            ideVaultState.tab = btn.getAttribute("data-vm-tab") || "skills";
            ideVaultState.statusMsg = "";
            ideVaultState.copyBoxOpen = false;
            if (ideVaultState.tab === "rules") {
                const targetScope = ideVaultState.ctxMode === "shared" ? "shared" : "profile";
                const targetPid = targetScope === "shared" ? "default" : (ideVaultState.ctxProfileId || PROFILE);
                const sameContext = (ideVaultState.ruleScope === "project")
                    || (ideVaultState.ruleScope === targetScope && (targetScope === "shared" || ideVaultState.ruleProfileId === targetPid));
                if (!sameContext) {
                    ideVaultState.ruleScope = targetScope;
                    ideVaultState.ruleProfileId = targetPid;
                    ideVaultState.ruleProjectRoot = "";
                    ideVaultState.rulePath = targetScope === "shared" ? "rules/GEMINI.md" : "GEMINI.md";
                }
                renderIdeVaultModal();
                void loadIdeVaultFile(ideVaultState.rulePath || "GEMINI.md", ideVaultState.ruleScope || "profile", ideVaultState.ruleProfileId || PROFILE, ideVaultState.ruleProjectRoot || "");
            } else {
                renderIdeVaultModal();
            }
        });
    });

    const openDirFn = () => apiFetch("/vault/open-folder", { method: "POST" }).catch(() => {});
    document.getElementById("agy-vm-open-dir")?.addEventListener("click", openDirFn);
    document.getElementById("agy-vm-rename-toggle")?.addEventListener("click", () => {
        const accObj = accounts.find((a) => a && a.id === ideVaultState.ctxProfileId);
        ideVaultState.renameOpen = !ideVaultState.renameOpen;
        ideVaultState.renameVal = accObj?.customLabel || accObj?.displayName || "";
        renderIdeVaultModal();
    });
    document.getElementById("agy-vm-rename-inp")?.addEventListener("input", (e) => {
        ideVaultState.renameVal = String(e.target?.value || "");
    });
    document.getElementById("agy-vm-rename-win")?.addEventListener("change", (e) => {
        ideVaultState.renameWinChk = Boolean(e.target?.checked);
    });
    document.getElementById("agy-vm-rename-save")?.addEventListener("click", () => {
        const label = String(document.getElementById("agy-vm-rename-inp")?.value ?? ideVaultState.renameVal ?? "").trim();
        const renameWinUser = Boolean(document.getElementById("agy-vm-rename-win")?.checked);
        apiFetch("/vault/profile-rename", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id: ideVaultState.ctxProfileId, label, renameWinUser }),
        })
            .then((r) => r.json())
            .then((res) => {
                if (res && Array.isArray(res.list)) accountsList = res.list;
                ideVaultState.renameOpen = false;
                ideVaultState.statusErr = !(res && res.ok);
                if (res && res.ok) {
                    const wu = String(res.winUser || "");
                    const privStyleNow = (typeof document !== "undefined" && document.documentElement?.dataset?.agyPrivacyStyle) || "blur";
                    const dispWu = isPriv ? maskIdeWinUser(wu) : wu;
                    const wuHtml = isPriv
                        ? (privStyleNow === "mask" ? escHtml(dispWu) : `<span class="vm-priv">${escHtml(wu)}</span>`)
                        : escHtml(wu);
                    if (res.winUserRenamed) {
                        ideVaultState.statusMsg = ru ? `Профиль и пользователь Windows переименованы (${dispWu}).` : `Profile & Windows user renamed (${dispWu}).`;
                        ideVaultState.statusMsgHtml = ru ? `Профиль и пользователь Windows переименованы (${wuHtml}).` : `Profile & Windows user renamed (${wuHtml}).`;
                    } else if (res.winUserError) {
                        ideVaultState.statusMsg = ru ? `Название сохранено (Windows-пользователь оставлен: ${dispWu}).` : `Label saved (Windows user kept: ${dispWu}).`;
                        ideVaultState.statusMsgHtml = ru ? `Название сохранено (Windows-пользователь оставлен: ${wuHtml}).` : `Label saved (Windows user kept: ${wuHtml}).`;
                    } else {
                        ideVaultState.statusMsg = ru ? "Название профиля сохранено." : "Profile name saved.";
                        ideVaultState.statusMsgHtml = "";
                    }
                    ideVaultState.statusMsgHtmlFor = ideVaultState.statusMsgHtml ? ideVaultState.statusMsg : "";
                } else {
                    ideVaultState.statusMsg = formatIdeVaultError(res?.error || "Rename failed", ru);
                    ideVaultState.statusMsgHtml = "";
                    ideVaultState.statusMsgHtmlFor = "";
                }
                return loadIdeVaultData();
            })
            .catch((err) => { ideVaultState.statusErr = true; ideVaultState.statusMsg = String(err); renderIdeVaultModal(); });
    });
    document.getElementById("agy-vm-auto-apply")?.addEventListener("change", (e) => {
        apiFetch("/vault/auto-apply", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ enabled: Boolean(e.target?.checked) }),
        }).then(() => loadIdeVaultData()).catch(() => {});
    });
    modal.querySelectorAll(".agy-vm-mode-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
            const accId = btn.getAttribute("data-acc-id");
            const ov = btn.getAttribute("data-ov") === "1";
            apiFetch("/vault/override", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ profileId: accId, override: ov }),
            })
                .then((r) => r.json())
                .then((res) => {
                    if (res && !res.ok) {
                        ideVaultState.statusErr = true;
                        ideVaultState.statusMsg = formatIdeVaultError(res.error || "Error", ru);
                    }
                    return loadIdeVaultData();
                })
                .catch((err) => { ideVaultState.statusErr = true; ideVaultState.statusMsg = String(err); renderIdeVaultModal(); });
        });
    });
    document.getElementById("agy-vm-sync-now")?.addEventListener("click", () => {
        apiFetch("/vault/sync", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) })
            .then((r) => r.json())
            .then((res) => {
                ideVaultState.statusErr = !(res && res.ok);
                const cnt = res?.syncedProfiles?.length || 0;
                ideVaultState.statusMsg = res && res.ok
                    ? (ru ? `Настройки обновлены в аккаунтах: ${cnt}.` : `Updated ${cnt} account(s).`)
                    : formatIdeVaultError(res?.error || "Sync failed", ru);
                return loadIdeVaultData();
            })
            .catch((err) => { ideVaultState.statusErr = true; ideVaultState.statusMsg = String(err); renderIdeVaultModal(); });
    });
    document.getElementById("agy-vm-pull-shared")?.addEventListener("click", () => {
        apiFetch("/vault/sync", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ targetProfileIds: [ideVaultState.ctxProfileId], force: true }),
        })
            .then((r) => r.json())
            .then((res) => {
                ideVaultState.statusErr = !(res && res.ok);
                ideVaultState.statusMsg = res && res.ok ? (ru ? "Общие навыки и правила применены." : "Shared skills & rules applied.") : formatIdeVaultError(res?.error || "Sync failed", ru);
                return loadIdeVaultData();
            })
            .catch((err) => { ideVaultState.statusErr = true; ideVaultState.statusMsg = String(err); renderIdeVaultModal(); });
    });
    modal.querySelectorAll(".agy-vm-promote-item").forEach((btn) => {
        btn.addEventListener("click", () => {
            apiFetch("/vault/promote", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    profileId: btn.getAttribute("data-pid"),
                    category: btn.getAttribute("data-cat"),
                    relPath: btn.getAttribute("data-rel"),
                }),
            })
                .then((r) => r.json())
                .then((res) => {
                    ideVaultState.statusErr = !(res && res.ok);
                    ideVaultState.statusMsg = res && res.ok ? (ru ? "Скопировано в общую папку." : "Copied to Shared Folder.") : formatIdeVaultError(res?.error || "Error", ru);
                    return loadIdeVaultData();
                })
                .catch((err) => { ideVaultState.statusErr = true; ideVaultState.statusMsg = String(err); renderIdeVaultModal(); });
        });
    });
    modal.querySelectorAll(".agy-vm-open-cfg").forEach((btn) => {
        btn.addEventListener("click", () => {
            ideVaultState.tab = "rules";
            const rel = btn.getAttribute("data-rel") || "config/mcp_config.json";
            const pid = btn.getAttribute("data-pid") || PROFILE;
            ideVaultState.ruleScope = "profile";
            ideVaultState.ruleProfileId = pid;
            ideVaultState.ruleProjectRoot = "";
            ideVaultState.rulePath = rel;
            renderIdeVaultModal();
            void loadIdeVaultFile(rel, "profile", pid, "");
        });
    });
    modal.querySelectorAll(".agy-vm-copy-item").forEach((btn) => {
        btn.addEventListener("click", () => {
            ideVaultState.copyBoxOpen = true;
            ideVaultState.copySource = {
                sourceScope: btn.getAttribute("data-scope") || "shared",
                sourceProfileId: btn.getAttribute("data-pid") || "default",
                sourceProjectRoot: "",
                category: btn.getAttribute("data-cat") || "skills",
                relPath: btn.getAttribute("data-rel") || "",
                title: btn.getAttribute("data-title") || "",
            };
            ideVaultState.copyTargets = {};
            renderIdeVaultModal();
        });
    });

    document.getElementById("agy-vm-rule-btn")?.addEventListener("click", (e) => {
        e.stopPropagation();
        const cs = document.getElementById("agy-vm-rule-cselect");
        const menu = document.getElementById("agy-vm-rule-menu");
        if (!menu) return;
        const willOpen = !menu.classList.contains("open");
        closeVmMenus(willOpen ? menu.id : "");
        setVmMenuState(menu, willOpen, cs, e.currentTarget);
    });
    modal.querySelectorAll("[data-vm-file-idx]").forEach((optBtn) => {
        optBtn.addEventListener("click", () => {
            const idx = Number(optBtn.getAttribute("data-vm-file-idx"));
            const opt = ruleFileOpts[idx];
            closeVmMenus();
            if (opt) {
                ideVaultState.copyBoxOpen = false;
                void loadIdeVaultFile(opt.relPath, opt.scope, opt.profileId, opt.projectRoot);
            }
        });
    });
    const updateMeter = () => {
        const m = computeIdeRuleMetrics(ideVaultState.ruleContent);
        const meter = document.getElementById("agy-vm-rule-meter");
        if (meter) meter.textContent = `${m.byteLength} / 24000 ${ru ? "байт" : "B"}`;
        const fill = document.getElementById("agy-vm-meter-fill");
        if (fill) {
            const pct = Math.min(100, Math.round((m.byteLength / 24000) * 100));
            if (fill.style) fill.style.transform = "scaleX(" + (pct / 100).toFixed(4) + ")";
            fill.className = "vm-meter-fill" + ((m.overByteLimit || m.overTokenBudget) ? " over" : (pct > 80 ? " warn" : ""));
        }
    };
    document.getElementById("agy-vm-rule-text")?.addEventListener("input", (e) => {
        ideVaultState.ruleContent = String(e.target?.value || "");
        updateMeter();
    });
    document.getElementById("agy-vm-rule-text")?.addEventListener("keydown", (e) => {
        if (!e || e.key === "Escape") return;
        if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === "s") {
            e.preventDefault();
            e.stopPropagation();
            document.getElementById("agy-vm-save-rule")?.click?.();
            return;
        }
        if (e.key === "Tab") {
            e.preventDefault();
            e.stopPropagation();
            const ed = e.target;
            const start = ed.selectionStart ?? 0;
            const end = ed.selectionEnd ?? start;
            const prevTop = ed.scrollTop || 0;
            const val = String(ed.value || "");
            ed.value = val.slice(0, start) + "  " + val.slice(end);
            ideVaultState.ruleContent = ed.value;
            ed.selectionStart = ed.selectionEnd = start + 2;
            ed.scrollTop = prevTop;
            updateMeter();
            return;
        }
        e.stopPropagation();
    });
    document.getElementById("agy-vm-save-rule")?.addEventListener("click", () => {
        const edBefore = document.getElementById("agy-vm-rule-text");
        const prevTop = edBefore ? edBefore.scrollTop : 0;
        const prevStart = edBefore && typeof edBefore.selectionStart === "number" ? edBefore.selectionStart : null;
        const prevEnd = edBefore && typeof edBefore.selectionEnd === "number" ? edBefore.selectionEnd : prevStart;
        apiFetch("/vault/save", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                scope: ideVaultState.ruleScope || "profile",
                profileId: ideVaultState.ruleProfileId || PROFILE,
                projectRoot: ideVaultState.ruleProjectRoot || "",
                relPath: ideVaultState.rulePath || "GEMINI.md",
                content: ideVaultState.ruleContent,
            }),
        })
            .then((r) => r.json())
            .then((res) => {
                ideVaultState.statusErr = !(res && res.ok);
                const syncedCnt = Array.isArray(res?.syncedProfiles) ? res.syncedProfiles.length : 0;
                ideVaultState.statusMsg = res && res.ok
                    ? (syncedCnt > 0
                        ? (ru ? `Сохранено в историю и применено в общих аккаунтах: ${syncedCnt}.` : `Saved to history & synced to ${syncedCnt} shared account(s).`)
                        : (ru ? "Файл и версия сохранены." : "File & version saved."))
                    : (res?.error || "Error");
                if (res && Array.isArray(res.versions)) ideVaultState.historyVersions = res.versions;
                renderIdeVaultModal();
                const edAfter = document.getElementById("agy-vm-rule-text");
                if (edAfter) {
                    if (prevStart !== null) { try { edAfter.focus(); edAfter.setSelectionRange(prevStart, prevEnd); } catch {} }
                    edAfter.scrollTop = prevTop;
                }
            })
            .catch((err) => { ideVaultState.statusErr = true; ideVaultState.statusMsg = String(err); renderIdeVaultModal(); });
    });
    document.getElementById("agy-vm-hist-toggle")?.addEventListener("click", () => {
        ideVaultState.historyOpen = !ideVaultState.historyOpen;
        renderIdeVaultModal();
        if (ideVaultState.historyOpen) {
            void loadIdeVaultHistory(ideVaultState.ruleScope, ideVaultState.ruleProfileId, ideVaultState.ruleProjectRoot, ideVaultState.rulePath);
        }
    });
    document.getElementById("agy-vm-rule-promote")?.addEventListener("click", () => {
        apiFetch("/vault/copy", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                sourceScope: ideVaultState.ruleScope,
                sourceProfileId: ideVaultState.ruleProfileId,
                sourceProjectRoot: ideVaultState.ruleProjectRoot,
                category: "rules",
                relPath: ideVaultState.rulePath,
                targetProfileIds: ["shared"],
            }),
        })
            .then((r) => r.json())
            .then((res) => {
                ideVaultState.statusErr = !(res && res.ok);
                ideVaultState.statusMsg = res && res.ok ? (ru ? "Правила скопированы в общие." : "Rules copied to Shared.") : (res?.error || "Error");
                renderIdeVaultModal();
            })
            .catch((err) => { ideVaultState.statusErr = true; ideVaultState.statusMsg = String(err); renderIdeVaultModal(); });
    });
    document.getElementById("agy-vm-rule-copy")?.addEventListener("click", () => {
        ideVaultState.copyBoxOpen = !ideVaultState.copyBoxOpen;
        ideVaultState.copySource = {
            sourceScope: ideVaultState.ruleScope,
            sourceProfileId: ideVaultState.ruleProfileId,
            sourceProjectRoot: ideVaultState.ruleProjectRoot,
            category: "rules",
            relPath: ideVaultState.rulePath,
            title: activeRuleOpt ? activeRuleOpt.lbl : ideVaultState.rulePath,
            titleHtml: activeRuleOpt ? (activeRuleOpt.lblHtml || escHtml(activeRuleOpt.lbl)) : escHtml(ideVaultState.rulePath),
        };
        ideVaultState.copyTargets = {};
        renderIdeVaultModal();
    });
    document.getElementById("agy-vm-copy-cancel")?.addEventListener("click", () => {
        ideVaultState.copyBoxOpen = false;
        renderIdeVaultModal();
    });
    modal.querySelectorAll(".agy-vm-copy-chk").forEach((chk) => {
        chk.addEventListener("change", () => {
            ideVaultState.copyTargets[chk.getAttribute("data-target-id")] = Boolean(chk.checked);
        });
    });
    document.getElementById("agy-vm-copy-all")?.addEventListener("click", () => {
        for (const acc of accounts) ideVaultState.copyTargets[acc.id] = true;
        renderIdeVaultModal();
    });
    document.getElementById("agy-vm-copy-apply")?.addEventListener("click", () => {
        const targetProfileIds = Object.entries(ideVaultState.copyTargets).filter(([, v]) => v).map(([k]) => k);
        if (!targetProfileIds.length || !ideVaultState.copySource) return;
        apiFetch("/vault/copy", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ...ideVaultState.copySource, targetProfileIds }),
        })
            .then((r) => r.json())
            .then((res) => {
                ideVaultState.statusErr = !(res && res.ok);
                ideVaultState.statusMsg = res && res.ok
                    ? (ru ? `Скопировано (${(res.copiedTo || []).length}). Перед заменой сделаны снимки в истории.` : `Copied to ${(res.copiedTo || []).length} target(s).`)
                    : (res?.error || "Copy failed");
                ideVaultState.copyBoxOpen = false;
                return loadIdeVaultData();
            })
            .catch((err) => { ideVaultState.statusErr = true; ideVaultState.statusMsg = String(err); renderIdeVaultModal(); });
    });
    modal.querySelectorAll(".agy-vm-hist-prev").forEach((btn) => {
        btn.addEventListener("click", () => {
            const vid = btn.getAttribute("data-vid") || "";
            ideVaultState.historyPreviewId = ideVaultState.historyPreviewId === vid ? "" : vid;
            renderIdeVaultModal();
        });
    });
    modal.querySelectorAll(".agy-vm-hist-roll").forEach((btn) => {
        btn.addEventListener("click", () => {
            const vid = btn.getAttribute("data-vid") || "";
            apiFetch("/vault/rollback", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    scope: ideVaultState.ruleScope,
                    profileId: ideVaultState.ruleProfileId,
                    projectRoot: ideVaultState.ruleProjectRoot,
                    relPath: ideVaultState.rulePath,
                    versionId: vid,
                }),
            })
                .then((r) => r.json())
                .then((res) => {
                    if (res && res.ok) {
                        ideVaultState.ruleContent = String(res.content || "");
                        if (Array.isArray(res.versions)) ideVaultState.historyVersions = res.versions;
                        ideVaultState.statusErr = false;
                        ideVaultState.statusMsg = ru ? "Версия восстановлена (предыдущее состояние сохранено в истории)." : "Version restored.";
                    } else {
                        ideVaultState.statusErr = true;
                        ideVaultState.statusMsg = res?.error || "Rollback failed";
                    }
                    renderIdeVaultModal();
                })
                .catch((err) => { ideVaultState.statusErr = true; ideVaultState.statusMsg = String(err); renderIdeVaultModal(); });
        });
    });
    modal.querySelectorAll(".agy-vm-proj-chk").forEach((chk) => {
        chk.addEventListener("change", () => {
            const uri = chk.getAttribute("data-uri") || "";
            const aid = chk.getAttribute("data-acc-id") || "";
            if (!ideVaultState.projTargets[uri]) ideVaultState.projTargets[uri] = {};
            ideVaultState.projTargets[uri][aid] = Boolean(chk.checked);
        });
    });
    modal.querySelectorAll(".agy-vm-sync-proj").forEach((btn) => {
        btn.addEventListener("click", () => {
            const uri = btn.getAttribute("data-uri") || "";
            const selMap = ideVaultState.projTargets[uri] || {};
            let targetIds = Object.entries(selMap).filter(([, v]) => v).map(([k]) => k);
            if (!targetIds.length) targetIds = accounts.map((a) => a.id);
            apiFetch("/vault/projects/sync", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ folderUris: [uri], targetProfileIds: targetIds, fixAcl: true }),
            })
                .then((r) => r.json())
                .then((res) => {
                    ideVaultState.statusErr = !(res && res.ok);
                    ideVaultState.statusMsg = res && res.ok ? (ru ? "Проекты и доступ к папкам обновлены." : "Projects & folder access updated.") : (res?.error || "Sync failed");
                    return loadIdeVaultData();
                })
                .catch((err) => { ideVaultState.statusErr = true; ideVaultState.statusMsg = String(err); renderIdeVaultModal(); });
        });
    });
}

let ctxPinned = false;
let ctxHoverTimer = null;

const ctxPopCtrl = createPopoverTriggerController({
    getTrigger: () => document.getElementById("agy-ctx-ring"),
    getPopover: () => document.getElementById("agy-ctx-pop"),
    isOpen: () => {
        const pop = document.getElementById("agy-ctx-pop");
        return Boolean(pop && pop.style.display === "block");
    },
    onOpen: () => {
        const ring = document.getElementById("agy-ctx-ring");
        const pop = ensureContextPopover(ring);
        if (pop) {
            clearCtxMotionTimerFor(pop);
            pop.removeAttribute?.("data-agy-closing");
            pop.classList?.remove?.("closing");
            pop.setAttribute?.("data-agy-open", "1");
            pop.style.display = "block";
        }
        updateContextRingUi();
    },
    onClose: () => {
        const pop = document.getElementById("agy-ctx-pop");
        if (!pop) return;
        const wasOpen = pop.style.display === "block";
        clearCtxMotionTimerFor(pop);
        pop.removeAttribute?.("data-agy-open");
        pop.style.display = "none";
        if (wasOpen && !isCtxReducedMotion() && typeof setTimeout === "function") {
            pop.setAttribute?.("data-agy-closing", "1");
            pop.classList?.add?.("closing");
            scheduleCtxMotionTimer(pop, 140, () => {
                if (pop.style.display !== "block") {
                    pop.removeAttribute?.("data-agy-closing");
                    pop.classList?.remove?.("closing");
                }
            });
        } else {
            pop.removeAttribute?.("data-agy-closing");
            pop.classList?.remove?.("closing");
        }
    },
    onStateChange: ({ pinned, open }) => {
        ctxPinned = Boolean(pinned);
        const ring = document.getElementById("agy-ctx-ring");
        if (ring) ring.setAttribute("aria-expanded", open ? "true" : "false");
    },
    openDelayMs: 40,
    closeDelayMs: 185,
});

const accSidePopCtrl = createPopoverTriggerController({
    getTrigger: () => document.getElementById("agy-accounts-side-btn"),
    getPopover: () => document.getElementById("agy-acc-side-popover"),
    isOpen: () => Boolean(document.getElementById("agy-acc-side-popover")),
    onOpen: () => {
        const btn = document.getElementById("agy-accounts-side-btn");
        if (btn && !document.getElementById("agy-acc-side-popover")) {
            openSidebarAccountsPopover(btn);
        }
    },
    onClose: () => {
        const existing = document.getElementById("agy-acc-side-popover");
        if (existing) {
            if (typeof existing.__agyClose === "function") existing.__agyClose();
            else existing.remove();
        }
    },
    onStateChange: ({ open }) => {
        const btn = document.getElementById("agy-accounts-side-btn");
        if (btn) btn.setAttribute("aria-expanded", open ? "true" : "false");
    },
    openDelayMs: 55,
    closeDelayMs: 210,
});

function isElementLayoutVisible(el) {
    if (!el || el.nodeType !== 1) return false;
    let cur = el;
    let depth = 0;
    while (cur && cur.nodeType === 1 && depth < 64) {
        depth++;
        if (typeof cur.hasAttribute === "function" && (cur.hasAttribute("hidden") || cur.hasAttribute("inert"))) return false;
        const ah = typeof cur.getAttribute === "function" ? cur.getAttribute("aria-hidden") : null;
        if (ah === "true") return false;
        if (typeof getComputedStyle === "function") {
            try {
                const cs = getComputedStyle(cur);
                if (cs) {
                    if (cs.display === "none" || cs.visibility === "hidden" || cs.visibility === "collapse" || cs.contentVisibility === "hidden") {
                        return false;
                    }
                    if (cs.opacity !== undefined && cs.opacity !== "") {
                        const op = parseFloat(cs.opacity);
                        if (Number.isFinite(op) && op <= 0.01) return false;
                    }
                    const clipped = cs.overflow === "hidden" || cs.overflow === "clip" || cs.overflowX === "hidden" || cs.overflowY === "hidden";
                    if (clipped && typeof cur.getBoundingClientRect === "function") {
                        const cr = cur.getBoundingClientRect();
                        if (cr && (Number(cr.width) <= 0 || Number(cr.height) <= 0)) return false;
                    }
                }
            } catch {}
        }
        cur = cur.parentElement;
    }
    return true;
}

function hasPositiveElementRect(el) {
    if (!el || typeof el.getBoundingClientRect !== "function") return false;
    try {
        const r = el.getBoundingClientRect();
        return Boolean(r && Number(r.width) > 0 && Number(r.height) > 0);
    } catch {
        return false;
    }
}

function findVisibleComposerContainers() {
    const all = Array.from(document.querySelectorAll(".surface-composer"));
    if (!all.length) return [];
    const primary = all.filter((el) => {
        if (!isElementLayoutVisible(el)) return false;
        const cls = String(el.className || "");
        if (cls.includes("agy-floating-composer-pill")) return false;
        if (typeof el.querySelector === "function" && el.querySelector('[data-testid="aux-pane-floating-composer-trigger"]') && !el.querySelector(".agy-composer-footer")) {
            return false;
        }
        return true;
    });
    const candidates = primary.length ? primary : all.filter(isElementLayoutVisible);
    const activeSet = candidates.length ? candidates : all;
    const withBox = activeSet.filter(hasPositiveElementRect);
    return withBox.length ? withBox : activeSet;
}

function unwrapContextRingAnchor(el) {
    if (!el || !el.parentElement) return el;
    let anchor = el;
    for (let hop = 0; hop < 2; hop++) {
        const p = anchor.parentElement;
        if (!p || !p.parentElement) break;
        const pParent = p.parentElement;
        const pCls = String(p.className || "");
        const pParentCls = String(pParent.className || "");
        const pTestId = typeof p.getAttribute === "function" ? (p.getAttribute("data-testid") || "") : "";
        const inFooter = typeof p.closest === "function" && Boolean(p.closest(".agy-composer-footer"));
        // Keep ChatComposer send-wrapper as the direct flex container so ring stays right-aligned instead of splitting justify-between.
        if (pTestId === "chat-composer-send-wrapper" || pParentCls.includes("agy-composer-footer") || pParentCls.includes("justify-between")) {
            break;
        }
        if (pCls.includes("agy-composer-footer") || pCls.includes("gap-1.5")) {
            break;
        }
        const pKids = p.children ? p.children.length : 0;
        const isTransientSpanWrapper = p.tagName === "SPAN" && pKids <= 2 && !p.dataset?.agyComposerActions;
        const isSingleFlexWrapper = inFooter && pKids === 1 && !p.dataset?.agyComposerActions;
        if (isTransientSpanWrapper || isSingleFlexWrapper) {
            anchor = p;
        } else {
            break;
        }
    }
    return anchor;
}

function findContextRingAnchor() {
    const roots = findVisibleComposerContainers();
    const selectors = [
        '[data-testid="voice-live-pill"]',
        '[data-testid="voice-end-button"]',
        'button[data-testid="send-button"]',
        'button[data-testid="send-button-loading"]',
        '[data-testid="send-button-pending"]',
        'button[data-testid="input-cancel-button"]',
        '[data-testid="chat-composer-send-wrapper"]',
        'button[type="submit"]',
    ];
    let fallbackMatch = null;
    for (const root of roots) {
        const footer = typeof root.querySelector === "function" ? root.querySelector(".agy-composer-footer") : null;
        const scopes = footer ? [footer, root] : [root];
        for (const scope of scopes) {
            for (const sel of selectors) {
                const matches = typeof scope.querySelectorAll === "function" ? Array.from(scope.querySelectorAll(sel)) : [];
                const list = matches.length ? matches : [typeof scope.querySelector === "function" ? scope.querySelector(sel) : null].filter(Boolean);
                for (const match of list) {
                    if (match && match.parentElement && isElementLayoutVisible(match)) {
                        if (hasPositiveElementRect(match)) return unwrapContextRingAnchor(match);
                        if (!fallbackMatch) fallbackMatch = match;
                    }
                }
            }
        }
    }
    if (fallbackMatch) return unwrapContextRingAnchor(fallbackMatch);
    for (const sel of selectors.slice(0, -1)) {
        const matches = typeof document.querySelectorAll === "function" ? Array.from(document.querySelectorAll(sel)) : [];
        const list = matches.length ? matches : [document.querySelector(sel)].filter(Boolean);
        for (const match of list) {
            if (match && match.parentElement && isElementLayoutVisible(match)) {
                if (hasPositiveElementRect(match)) return unwrapContextRingAnchor(match);
                if (!fallbackMatch) fallbackMatch = match;
            }
        }
        if (fallbackMatch) return unwrapContextRingAnchor(fallbackMatch);
    }
    const composerSend = document.querySelector('.surface-composer button[type="submit"]');
    if (composerSend && composerSend.parentElement && isElementLayoutVisible(composerSend)) return unwrapContextRingAnchor(composerSend);
    return null;
}

function ensureContextPopover(ring) {
    ensureCtxPopoverLightStyles();
    let pop = document.getElementById("agy-ctx-pop");
    if (!pop) {
        pop = document.createElement("div");
        pop.id = "agy-ctx-pop";
        pop.setAttribute("data-agy-no-i18n", "1");
        const noBlur = document.documentElement?.getAttribute("data-agy-no-blur") === "1" || document.documentElement?.getAttribute("data-agy-blur-skip") === "1";
        const hc = document.documentElement?.getAttribute("data-agy-contrast") === "high";
        const popBg = "var(--agy-extras-surface-popover, rgba(var(--agy-tint-rgb,14,17,24),0.96))";
        const popBlur = noBlur ? "none" : "blur(var(--agy-extras-panel-blur, 20px))";
        const popBorder = hc ? "var(--agy-extras-border-strong,rgba(255,255,255,0.28))" : "var(--agy-extras-border,rgba(255,255,255,0.14))";
        pop.style.cssText = "display:none;position:fixed;width:min(410px, 24.5em);padding:13px 15px;border-radius:var(--agy-radius, 10px);background:transparent;border:none;box-shadow:none;backdrop-filter:none;-webkit-backdrop-filter:none;color:var(--agy-extras-text-primary,#f1f5f9);font-family:var(--agy-ui-font, 'Segoe UI Variable', system-ui, sans-serif);font-size:var(--agy-base-font-size, 14px);line-height:1.45;z-index:2147483646;pointer-events:auto;";
        if (typeof pop.style.setProperty === "function") {
            pop.style.setProperty("--agy-pop-bg", popBg);
            pop.style.setProperty("--agy-pop-blur", popBlur);
            pop.style.setProperty("--agy-pop-border", popBorder);
        }
        document.body.appendChild(pop);
        pop.addEventListener("mouseenter", () => { ctxPopCtrl.handlePopoverEnter(); });
        pop.addEventListener("mouseleave", () => { ctxPopCtrl.handlePopoverLeave(); });
    }
    if (ring && ring.isConnected) {
        const rect = ring.getBoundingClientRect();
        const bottomPx = Math.max(12, window.innerHeight - rect.top + 10);
        const rightPx = Math.max(12, window.innerWidth - rect.right - 8);
        pop.style.bottom = bottomPx + "px";
        pop.style.right = rightPx + "px";
    }
    return pop;
}

function createContextRingElement() {
    const ring = document.createElement("div");
    ring.id = "agy-ctx-ring";
    ring.setAttribute("data-agy-no-i18n", "1");
    ring.style.cssText = "display:" + (exState.showContextRing ? "inline-flex" : "none") + ";align-items:center;justify-content:center;align-self:center;flex-shrink:0;width:30px;height:30px;min-width:28px;min-height:28px;margin:0;opacity:1;visibility:visible;pointer-events:auto;color:var(--agy-fg, var(--agy-extras-text-primary, #f1f5f9));border-radius:var(--agy-radius-sm, 7px);cursor:pointer;position:relative;vertical-align:middle;transition:background 0.18s cubic-bezier(0.16, 1, 0.3, 1), transform 0.14s cubic-bezier(0.16, 1, 0.3, 1);";
    ring.setAttribute("role", "button");
    ring.setAttribute("tabindex", "0");
    ring.setAttribute("aria-label", isRu() ? "Окно контекста" : "Context window");
    _ctxSafeHtml(ring, `
        <svg width="22" height="22" viewBox="0 0 24 24" style="transform:rotate(-90deg);overflow:visible;display:block;flex-shrink:0;">
            <circle cx="12" cy="12" r="9.7" fill="none" stroke="var(--agy-extras-ring-track, rgba(148,163,184,0.34))" stroke-width="2.3"/>
            <circle id="agy-ctx-arc" cx="12" cy="12" r="9.7" fill="none" stroke="rgb(var(--agy-accent-rgb, 96, 165, 250))" stroke-width="2.3" stroke-dasharray="60.95" stroke-dashoffset="60.95" stroke-linecap="round" style="transition:stroke-dashoffset 0.4s cubic-bezier(0.16, 1, 0.3, 1), stroke 0.25s ease;"/>
        </svg>
        <span id="agy-ctx-mini" style="display:none;position:absolute;font-size:8.5px;font-weight:700;line-height:1;color:var(--agy-extras-text-primary,#f1f5f9);font-variant-numeric:tabular-nums;pointer-events:none;"></span>
    `);
    ensureContextPopover(ring);
    ring.addEventListener("mouseenter", () => {
        ring.style.background = "var(--agy-hover-bg, rgba(255,255,255,0.09))";
        ring.style.transform = "scale(1.06)";
        ctxPopCtrl.handleTriggerEnter();
    });
    ring.addEventListener("mouseleave", () => {
        ring.style.background = "transparent";
        ring.style.transform = "scale(1)";
        ctxPopCtrl.handleTriggerLeave();
    });
    ring.addEventListener("click", (e) => {
        ctxPopCtrl.handleTriggerClick(e);
    });
    ring.addEventListener("keydown", (e) => {
        ctxPopCtrl.handleTriggerKeydown(e);
    });
    return ring;
}

document.addEventListener("mousedown", (e) => {
    ctxPopCtrl.handleOutsideMousedown(e.target);
    accSidePopCtrl.handleOutsideMousedown(e.target);
});

function openSidebarAccountsPopover(anchorBtn) {
    ensureCtxPopoverLightStyles();
    const existing = document.getElementById("agy-acc-side-popover");
    if (existing) return;
    const ru = isRu();
    const rect = anchorBtn.getBoundingClientRect();
    const pop = document.createElement("div");
    pop.id = "agy-acc-side-popover";
    pop.className = "agy-acc-side-popover";
    pop.setAttribute("data-agy-no-i18n", "1");
    const noBlur = document.documentElement?.getAttribute("data-agy-no-blur") === "1" || document.documentElement?.getAttribute("data-agy-blur-skip") === "1";
    const accBg = "var(--agy-extras-surface-popover, rgba(var(--agy-tint-rgb, 14, 17, 24), 0.96))";
    const accBlur = noBlur ? "none" : "blur(var(--agy-extras-panel-blur, 20px))";
    const accBorder = "var(--agy-extras-border-strong, rgba(255,255,255,0.14))";
    pop.style.cssText =
        "position:fixed;z-index:2147483645;min-width:250px;max-width:300px;padding:8px;display:flex;flex-direction:column;gap:4px;" +
        "border-radius:var(--agy-radius, 10px);background:transparent;border:none;box-shadow:none;backdrop-filter:none;-webkit-backdrop-filter:none;" +
        "color:var(--agy-extras-text-primary, #f1f5f9);font-family:var(--agy-ui-font,system-ui,sans-serif);font-size:var(--agy-base-font-size,14px);-webkit-app-region:no-drag;";
    if (typeof pop.style.setProperty === "function") {
        pop.style.setProperty("--agy-pop-bg", accBg);
        pop.style.setProperty("--agy-pop-blur", accBlur);
        pop.style.setProperty("--agy-pop-border", accBorder);
    }
    pop.style.left = Math.max(8, Math.round(rect.left)) + "px";
    pop.style.bottom = Math.max(12, Math.round(window.innerHeight - rect.top + 8)) + "px";
    _ctxSafeHtml(pop, '<div style="padding:4px 8px;font-size:0.8em;color:var(--agy-extras-text-muted, #94a3b8);font-weight:600;">' + (ru ? "Аккаунты" : "Accounts") + "</div>");
    const listWrap = document.createElement("div");
    listWrap.style.cssText = "display:flex;flex-direction:column;gap:2px;max-height:240px;overflow-y:auto;";
    _ctxSafeHtml(listWrap, '<div style="padding:8px;font-size:0.85em;color:var(--agy-extras-text-muted, #94a3b8);">' + (ru ? "Загрузка..." : "Loading...") + "</div>");
    const sep = document.createElement("div");
    sep.style.cssText = "height:1px;background:var(--agy-extras-divider, rgba(255,255,255,0.10));margin:4px 0;";
    const footer = document.createElement("div");
    footer.style.cssText = "display:flex;gap:4px;";
    const closePopover = () => {
        const btn = document.getElementById("agy-accounts-side-btn");
        if (btn) btn.setAttribute("aria-expanded", "false");
        if (pop.id) {
            pop.id = "";
            if (typeof pop.removeAttribute === "function") pop.removeAttribute("id");
        }
        if (!isCtxReducedMotion() && typeof setTimeout === "function") {
            pop.classList?.add("closing");
            scheduleCtxMotionTimer(pop, 145, () => { try { pop.remove(); } catch {} });
        } else {
            pop.remove();
        }
    };
    pop.__agyClose = closePopover;
    pop.addEventListener("mouseenter", () => { accSidePopCtrl.handlePopoverEnter(); });
    pop.addEventListener("mouseleave", () => { accSidePopCtrl.handlePopoverLeave(); });
    const mkAction = (label, onClick) => {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = label;
        b.style.cssText =
            "flex:1;padding:6px 8px;border-radius:var(--agy-radius-sm,7px);border:1px solid var(--agy-extras-border, rgba(255,255,255,0.10));" +
            "background:var(--agy-extras-subtle, rgba(255,255,255,0.05));color:var(--agy-extras-text-primary, #f1f5f9);font-size:0.82em;font-weight:500;cursor:pointer;white-space:nowrap;";
        b.onmouseenter = () => { b.style.background = "rgba(var(--agy-accent-rgb,96,165,250),0.22)"; b.style.color = "var(--agy-extras-on-tinted-accent, #ffffff)"; };
        b.onmouseleave = () => { b.style.background = "var(--agy-extras-subtle, rgba(255,255,255,0.05))"; b.style.color = "var(--agy-extras-text-primary, #f1f5f9)"; };
        b.onclick = (e) => { e.stopPropagation(); accSidePopCtrl.close(true); onClick(); };
        return b;
    };
    footer.append(
        mkAction(ru ? "+ Добавить" : "+ Add", () => apiFetch("/accounts/open-picker", { method: "POST" }).catch(() => {})),
        mkAction(ru ? "Все аккаунты" : "All accounts", () => apiFetch("/accounts/open-picker", { method: "POST" }).catch(() => {}))
    );
    pop.append(listWrap, sep, footer);
    document.body.appendChild(pop);

    const popSeq = (toggleSidebarAccountsPopover._seq = (toggleSidebarAccountsPopover._seq || 0) + 1);
    const renderAccountsPopoverList = (snap) => {
        const accounts = Array.isArray(snap?.accounts) ? snap.accounts : [];
        const activeId = snap?.activeId || "";
        _ctxSafeHtml(listWrap, "");
        if (accounts.length === 0) {
            _ctxSafeHtml(listWrap, '<div style="padding:8px;font-size:0.85em;color:var(--agy-extras-text-muted, #94a3b8);">' + (ru ? "Нет аккаунтов" : "No accounts") + "</div>");
            return;
        }
        for (const acc of accounts) {
            const isAct = acc.id === activeId;
            const row = document.createElement("button");
            row.type = "button";
            row.style.cssText =
                "display:flex;align-items:center;gap:8px;width:100%;padding:6px 8px;border-radius:var(--agy-radius-sm,7px);" +
                "border:1px solid " + (isAct ? "rgba(var(--agy-accent-rgb,96,165,250),0.5)" : "transparent") + ";" +
                "background:" + (isAct ? "rgba(var(--agy-accent-rgb,96,165,250),0.20)" : "transparent") + ";" +
                "color:" + (isAct ? "var(--agy-extras-on-tinted-accent, #f1f5f9)" : "var(--agy-extras-text-primary, #f1f5f9)") + ";text-align:left;cursor:pointer;";
            row.onmouseenter = () => { if (!isAct) row.style.background = "var(--agy-extras-hover, rgba(255,255,255,0.08))"; };
            row.onmouseleave = () => { if (!isAct) row.style.background = "transparent"; };
            const priv = getPrivacyPrefs();
            const hasIdent = Boolean(acc.customLabel || acc.displayName || acc.label || acc.name || acc.email);
            const title = acc.displayName || acc.label || acc.name || acc.email || acc.id;
            const sub = acc.email && acc.email !== title ? acc.email : "";
            const avChar = (priv.enabled && priv.hideStyle === "mask" && hasIdent) ? "•" : String(title).slice(0, 1).toUpperCase();
            const blurInit = Boolean(priv.enabled && priv.hideStyle !== "mask" && hasIdent);
            const avBox = document.createElement("span");
            avBox.style.cssText = "width:24px;height:24px;border-radius:5px;background:rgba(var(--agy-accent-rgb,96,165,250),0.25);display:inline-flex;align-items:center;justify-content:center;font-size:0.78em;font-weight:700;flex-shrink:0;overflow:hidden;";
            const avSrc = buildLocalAvatarSrc(acc);
            if (avSrc) mountAvatarImgWithFallback(avBox, avSrc, avChar, "width:24px;height:24px;border-radius:5px;object-fit:cover;display:block;", blurInit);
            else if (blurInit) {
                const avSp = document.createElement("span");
                avSp.setAttribute("data-agy-spoiler", "1");
                avSp.textContent = avChar;
                avBox.appendChild(avSp);
            } else avBox.textContent = avChar;
            row.appendChild(avBox);
            const textWrap = document.createElement("span");
            textWrap.style.cssText = "min-width:0;flex:1;display:flex;flex-direction:column;";
            const titleSpan = document.createElement("span");
            titleSpan.style.cssText = "font-size:0.86em;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;";
            applyElementPrivacyText(titleSpan, title, priv);
            if (priv.enabled && hasIdent && !titleSpan.hasAttribute("data-agy-spoiler") && !titleSpan.hasAttribute("data-agy-privacy-masked")) {
                applyElementPrivacyText(titleSpan, title, priv, true);
            }
            textWrap.appendChild(titleSpan);
            if (sub) {
                const subSpan = document.createElement("span");
                subSpan.style.cssText = "font-size:0.74em;color:var(--agy-extras-text-muted, #94a3b8);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;";
                applyElementPrivacyText(subSpan, sub, priv);
                textWrap.appendChild(subSpan);
            }
            row.appendChild(textWrap);
            row.onclick = (e) => {
                e.stopPropagation();
                accSidePopCtrl.close(true);
                apiFetch("/tabs/open", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ id: acc.id }),
                }).catch(() => {});
            };
            listWrap.appendChild(row);
        }
    };
    let renderedSig = "";
    if (Array.isArray(accountsList) && accountsList.length > 0) {
        const cachedSnap = { accounts: accountsList, activeId: PROFILE };
        try { renderedSig = JSON.stringify(cachedSnap.accounts.map((a) => [a.id, a.displayName, a.customLabel, a.email, a.status, a.avatarKey])) + "|" + cachedSnap.activeId; } catch {}
        renderAccountsPopoverList(cachedSnap);
    }
    apiFetch("/accounts/list")
        .then((r) => r.json())
        .then((snap) => {
            if (popSeq !== toggleSidebarAccountsPopover._seq || !pop.isConnected) return;
            const nextList = Array.isArray(snap?.accounts) ? snap.accounts : [];
            let nextSig = "";
            try { nextSig = JSON.stringify(nextList.map((a) => [a.id, a.displayName, a.customLabel, a.email, a.status, a.avatarKey])) + "|" + (snap?.activeId || ""); } catch {}
            if (renderedSig && nextSig === renderedSig) return;
            renderAccountsPopoverList(snap);
        })
        .catch(() => {});
}

function toggleSidebarAccountsPopover(anchorBtn) {
    if (isHoverOpenMode()) return;
    if (document.getElementById("agy-acc-side-popover")) accSidePopCtrl.close(true);
    else openSidebarAccountsPopover(anchorBtn);
}

let lastSidebarMetricsSig = "";
let sidebarResizeObserver = null;
let observedSettingsBtn = null;
let sidebarSyncRaf = 0;

function findSidebarSettingsButton() {
    const isSettingsCandidate = (el) => {
        if (!el || (el.id && el.id.startsWith("agy-"))) return false;
        const txt = String(el.textContent || "").trim();
        const attrTxt = [
            el.getAttribute?.("aria-label"),
            el.getAttribute?.("data-tooltip"),
            el.getAttribute?.("data-testid"),
            el.getAttribute?.("data-agy-tip"),
            el.getAttribute?.("title"),
        ].filter(Boolean).join(" ");
        const combined = (txt + " " + attrTxt).trim();
        if (!combined) return false;
        return /\bsettings\b|настройк|preferences|\bsettings-button\b/i.test(combined);
    };
    const scopedSelectors = [
        '[aria-label="Sidebar"] button, [aria-label="Sidebar"] a, [aria-label="Sidebar"] [role="button"]',
        '[aria-label*="sidebar" i] button, [aria-label*="sidebar" i] a, [aria-label*="sidebar" i] [role="button"]',
        'aside button, aside a, aside [role="button"]',
        'nav button, nav a, nav [role="button"]',
        '[role="navigation"] button, [role="navigation"] a, [role="navigation"] [role="button"]',
        '[data-testid*="sidebar" i] button, [data-testid*="sidebar" i] [role="button"]',
        '[class*="sidebar" i] button, [class*="sidebar" i] [role="button"]',
    ];
    for (const sel of scopedSelectors) {
        let nodes = [];
        try { nodes = Array.from(document.querySelectorAll(sel)); } catch { nodes = []; }
        const matches = nodes.filter(isSettingsCandidate);
        if (matches.length) return matches[matches.length - 1];
    }
    try {
        const fallback = Array.from(document.querySelectorAll('button[aria-label], a[aria-label], [role="button"][aria-label], [data-testid*="settings" i]'))
            .filter((el) => isSettingsCandidate(el) && !el.closest?.('#agy-wp-shadow-host, #agy-extras-shadow-host, #agy-vault-modal'));
        return fallback.length ? fallback[fallback.length - 1] : null;
    } catch {
        return null;
    }
}

function readButtonMetrics(settingsBtn) {
    const cs = typeof getComputedStyle === "function" ? getComputedStyle(settingsBtn) : null;
    const rectH = typeof settingsBtn.getBoundingClientRect === "function"
        ? Math.round(settingsBtn.getBoundingClientRect().height || 0)
        : 0;
    const parsedCsH = cs && cs.height && cs.height !== "auto" ? parseFloat(cs.height) : 0;
    const parsedMinH = cs && cs.minHeight && cs.minHeight !== "0px" && cs.minHeight !== "auto" ? parseFloat(cs.minHeight) : 0;
    const resolvedH = (Number.isFinite(rectH) && rectH >= 20)
        ? (rectH + "px")
        : ((Number.isFinite(parsedCsH) && parsedCsH >= 20)
            ? (Math.round(parsedCsH) + "px")
            : (Number.isFinite(parsedMinH) && parsedMinH >= 20 ? (Math.round(parsedMinH) + "px") : "32px"));
    const svgEl = settingsBtn.querySelector ? settingsBtn.querySelector("svg") : null;
    const svgRect = svgEl && typeof svgEl.getBoundingClientRect === "function" ? svgEl.getBoundingClientRect() : null;
    const iconSize = svgRect && svgRect.width >= 12 && svgRect.width <= 24 ? Math.round(svgRect.width) : 16;
    return {
        gap: (cs && cs.gap && cs.gap !== "normal") ? cs.gap : "8px",
        minHeight: (cs && cs.minHeight && cs.minHeight !== "0px" && cs.minHeight !== "auto") ? cs.minHeight : resolvedH,
        height: resolvedH,
        padding: (cs && cs.padding && cs.padding !== "0px") ? cs.padding : "6px 10px",
        borderRadius: (cs && cs.borderRadius && cs.borderRadius !== "0px") ? cs.borderRadius : "var(--agy-radius-sm, 7px)",
        fontSize: (cs && cs.fontSize && cs.fontSize !== "0px") ? cs.fontSize : "var(--agy-base-font-size, 14px)",
        lineHeight: (cs && cs.lineHeight && cs.lineHeight !== "normal") ? cs.lineHeight : "1.4",
        fontWeight: (cs && cs.fontWeight) ? cs.fontWeight : "500",
        fontFamily: (cs && cs.fontFamily) ? cs.fontFamily : "inherit",
        letterSpacing: (cs && cs.letterSpacing) ? cs.letterSpacing : "normal",
        iconSize,
    };
}

function syncSidebarButtonsMetrics(settingsBtn, force = false) {
    const refBtn = settingsBtn || findSidebarSettingsButton();
    if (!refBtn || !refBtn.isConnected) return;
    const accBtn = document.getElementById("agy-accounts-side-btn");
    const skillsBtn = document.getElementById("agy-skills-side-btn");
    const styleBtn = document.getElementById("agy-style-side-btn");
    const targets = [accBtn, skillsBtn, styleBtn].filter((b) => b && b.isConnected);
    if (!targets.length) return;

    const m = readButtonMetrics(refBtn);
    const sig = [
        m.gap, m.minHeight, m.height, m.padding, m.borderRadius,
        m.fontSize, m.lineHeight, m.fontWeight, m.fontFamily, m.letterSpacing, m.iconSize,
    ].join("|");
    if (!force && sig === lastSidebarMetricsSig) return;
    lastSidebarMetricsSig = sig;

    for (const btn of targets) {
        btn.style.boxSizing = "border-box";
        btn.style.width = "100%";
        btn.style.alignItems = "center";
        btn.style.gap = m.gap;
        btn.style.minHeight = m.minHeight;
        btn.style.height = m.height;
        btn.style.padding = m.padding;
        btn.style.borderRadius = m.borderRadius;
        btn.style.fontSize = m.fontSize;
        btn.style.lineHeight = m.lineHeight;
        btn.style.fontWeight = m.fontWeight;
        btn.style.fontFamily = m.fontFamily;
        btn.style.letterSpacing = m.letterSpacing;
        const svg = btn.querySelector ? btn.querySelector("svg") : null;
        if (svg) {
            svg.setAttribute("width", String(m.iconSize));
            svg.setAttribute("height", String(m.iconSize));
        }
    }

    if (typeof ResizeObserver === "function" && observedSettingsBtn !== refBtn) {
        try { sidebarResizeObserver?.disconnect?.(); } catch {}
        observedSettingsBtn = refBtn;
        sidebarResizeObserver = new ResizeObserver(() => {
            scheduleSidebarAndComposerSync(false);
        });
        try { sidebarResizeObserver.observe(refBtn); } catch {}
    }
}

function syncComposerActionSpacing(ring, anchor) {
    if (!ring || !ring.isConnected) return;
    const parent = ring.parentElement || (anchor && anchor.parentElement);
    if (!parent) return;

    // Phase 1: Batch ALL style reads (parent + children) BEFORE any style writes to prevent forced reflow
    const hasGetCs = typeof getComputedStyle === "function";
    const cs = hasGetCs ? getComputedStyle(parent) : null;
    const rawGap = (cs && (cs.columnGap || cs.gap)) || "";
    const parsedGap = parseFloat(rawGap);
    const unifiedGapPx = Number.isFinite(parsedGap) && parsedGap >= 4 && parsedGap <= 10
        ? Math.round(parsedGap)
        : 6;
    const gapStr = unifiedGapPx + "px";

    const children = Array.from(parent.children || []);
    const marginClearTargets = [];
    for (const child of children) {
        if (!child || child.nodeType !== 1) continue;
        if (child.style && (child.style.marginLeft === "auto" || child.style.marginRight === "auto")) continue;
        const cStyle = hasGetCs ? getComputedStyle(child) : null;
        if (cStyle && (cStyle.marginLeft === "auto" || cStyle.marginRight === "auto")) continue;
        const ml = cStyle ? parseFloat(cStyle.marginLeft) : 0;
        const mr = cStyle ? parseFloat(cStyle.marginRight) : 0;
        const clearLeft = Number.isFinite(ml) && ml !== 0;
        const clearRight = Number.isFinite(mr) && mr !== 0;
        if (clearLeft || clearRight) marginClearTargets.push({ child, clearLeft, clearRight });
    }

    // Phase 2: Batch ALL style writes
    if (parent.dataset?.agyComposerGap !== gapStr) {
        if (parent.dataset) {
            parent.dataset.agyComposerActions = "1";
            parent.dataset.agyComposerGap = gapStr;
        }
        parent.style.setProperty("display", "flex", "important");
        parent.style.setProperty("align-items", "center", "important");
        parent.style.setProperty("gap", gapStr, "important");
        parent.style.setProperty("column-gap", gapStr, "important");
    }
    if (ring.style && ring.style.margin !== "0px" && ring.style.margin !== "0") {
        ring.style.margin = "0";
    }
    for (let i = 0; i < marginClearTargets.length; i++) {
        const item = marginClearTargets[i];
        if (item.clearLeft) item.child.style.setProperty("margin-left", "0px", "important");
        if (item.clearRight) item.child.style.setProperty("margin-right", "0px", "important");
    }
}

function scheduleSidebarAndComposerSync(force = false) {
    if (force) lastSidebarMetricsSig = "";
    const run = () => {
        sidebarSyncRaf = 0;
        syncSidebarButtonsMetrics(null, force);
        const ring = document.getElementById("agy-ctx-ring");
        if (ring && ring.isConnected) {
            syncComposerActionSpacing(ring, findContextRingAnchor());
        }
    };
    if (typeof requestAnimationFrame === "function") {
        if (sidebarSyncRaf) cancelAnimationFrame(sidebarSyncRaf);
        sidebarSyncRaf = requestAnimationFrame(run);
    } else {
        run();
    }
}

let cachedSidebarSettingsBtn = null;
function injectSidebarAndContextWidgets() {
    if (EXT_ACCOUNTS_ENABLED) {
        try { syncRealUserToServer(); } catch {}
    }

    // 1. Accounts (when top tab bar is hidden & accounts enabled) & Personalization (when wallpaper enabled) stacked cleanly above Settings
    try {
        const existingSideBtn = document.getElementById("agy-style-side-btn");
        const existingAccBtn = document.getElementById("agy-accounts-side-btn");
        const existingSkillsBtn = document.getElementById("agy-skills-side-btn");
        if (!EXT_WP_ENABLED && existingSideBtn) {
            try { existingSideBtn.remove(); } catch {}
        }
        if (!EXT_ACCOUNTS_ENABLED && existingAccBtn) {
            try { existingAccBtn.remove(); } catch {}
        }
        if (!EXT_ACCOUNTS_ENABLED && existingSkillsBtn) {
            try { existingSkillsBtn.remove(); } catch {}
        }

        const needStyleMount = EXT_WP_ENABLED && (!existingSideBtn || !existingSideBtn.isConnected);
        const needAccMount = EXT_ACCOUNTS_ENABLED && (!existingAccBtn || !existingAccBtn.isConnected);
        const needSkillsMount = EXT_ACCOUNTS_ENABLED && (!existingSkillsBtn || !existingSkillsBtn.isConnected);
        if (cachedSidebarSettingsBtn && !cachedSidebarSettingsBtn.isConnected) {
            cachedSidebarSettingsBtn = null;
        }
        const settingsBtn = (needStyleMount || needAccMount || needSkillsMount)
            ? (cachedSidebarSettingsBtn || (cachedSidebarSettingsBtn = findSidebarSettingsButton()))
            : cachedSidebarSettingsBtn;
        if (needStyleMount || needAccMount || needSkillsMount) {
            if (settingsBtn && settingsBtn.parentElement) {
                const parent = settingsBtn.parentElement;
                parent.style.setProperty("display", "flex", "important");
                parent.style.setProperty("flex-direction", "column", "important");
                parent.style.setProperty("align-items", "stretch", "important");
                parent.style.setProperty("gap", "2px", "important");
                settingsBtn.style.setProperty("width", "100%", "important");

                const baseBtnCss =
                    "align-items:center;box-sizing:border-box;width:100%;background:transparent;border:none;color:var(--agy-extras-text-primary,#f1f5f9);cursor:pointer;text-align:left;opacity:0.86;transition:background 0.14s ease, opacity 0.14s ease;";

                if (needAccMount) {
                    const accBtn = document.createElement("button");
                    accBtn.type = "button";
                    accBtn.id = "agy-accounts-side-btn";
                    accBtn.setAttribute("data-agy-no-i18n", "1");
                    accBtn.setAttribute("data-agy-tip", isRu() ? "Аккаунты и лимиты" : "Accounts & Quotas");
                    _ctxSafeHtml(accBtn,
                        '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>' +
                        '<span id="agy-accounts-side-btn-lbl" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + (isRu() ? "Аккаунты" : "Accounts") + "</span>"
                    );
                    accBtn.style.cssText = "display:none;" + baseBtnCss;
                    accBtn.setAttribute("aria-expanded", "false");
                    accBtn.onmouseenter = () => {
                        accBtn.style.background = "var(--agy-hover-bg, rgba(255,255,255,0.08))";
                        accBtn.style.opacity = "1";
                        accSidePopCtrl.handleTriggerEnter();
                    };
                    accBtn.onmouseleave = () => {
                        accBtn.style.background = "transparent";
                        accBtn.style.opacity = "0.86";
                        accSidePopCtrl.handleTriggerLeave();
                    };
                    accBtn.onclick = (e) => {
                        accSidePopCtrl.handleTriggerClick(e);
                    };
                    accBtn.onkeydown = (e) => {
                        accSidePopCtrl.handleTriggerKeydown(e);
                    };
                    if (window.__agyShowTopTabBar === false) accBtn.style.display = "flex";
                    parent.insertBefore(accBtn, settingsBtn);
                }

                if (needSkillsMount) {
                    const skBtn = document.createElement("button");
                    skBtn.type = "button";
                    skBtn.id = "agy-skills-side-btn";
                    skBtn.setAttribute("data-agy-no-i18n", "1");
                    skBtn.setAttribute("data-agy-tip", isRu() ? "Общие навыки, правила для ИИ, проекты и наборы" : "Shared skills, AI rules, projects & kits");
                    _ctxSafeHtml(skBtn,
                        '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg>' +
                        '<span id="agy-skills-side-btn-lbl" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + (isRu() ? "Навыки и проекты" : "Skills & Projects") + "</span>"
                    );
                    skBtn.style.cssText = "display:flex;" + baseBtnCss;
                    skBtn.onmouseenter = () => { skBtn.style.background = "var(--agy-hover-bg, rgba(255,255,255,0.08))"; skBtn.style.opacity = "1"; };
                    skBtn.onmouseleave = () => { skBtn.style.background = "transparent"; skBtn.style.opacity = "0.86"; };
                    skBtn.onclick = (e) => {
                        e.stopPropagation();
                        openIdeVaultModal("skills");
                    };
                    parent.insertBefore(skBtn, settingsBtn);
                }

                if (needStyleMount) {
                    const styleBtn = document.createElement("button");
                    styleBtn.type = "button";
                    styleBtn.id = "agy-style-side-btn";
                    styleBtn.setAttribute("data-agy-no-i18n", "1");
                    styleBtn.setAttribute("data-agy-tip", isRu() ? "Персонализация, обои и оптимизация" : "Personalization, wallpapers & performance");
                    _ctxSafeHtml(styleBtn,
                        '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;"><line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/></svg>' +
                        '<span id="agy-style-side-btn-lbl" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + (isRu() ? "Персонализация" : "Personalization") + "</span>"
                    );
                    styleBtn.style.cssText = "display:flex;" + baseBtnCss;
                    styleBtn.onmouseenter = () => { styleBtn.style.background = "var(--agy-hover-bg, rgba(255,255,255,0.08))"; styleBtn.style.opacity = "1"; };
                    styleBtn.onmouseleave = () => { styleBtn.style.background = "transparent"; styleBtn.style.opacity = "0.86"; };
                    styleBtn.onclick = (e) => {
                        e.stopPropagation();
                        const bdBefore = document.getElementById("agy-wp-shadow-host")?.shadowRoot?.getElementById("backdrop");
                        const wasOpen = Boolean(bdBefore && bdBefore.classList && bdBefore.classList.contains("open"));
                        window.dispatchEvent(new CustomEvent("agy-toggle-style-panel"));
                        if (!wasOpen) {
                            try {
                                const bdAfter = document.getElementById("agy-wp-shadow-host")?.shadowRoot?.getElementById("backdrop");
                                if ((!bdAfter || !bdAfter.classList?.contains("open")) && typeof window.__agyWallpaperOpenModal === "function") {
                                    window.__agyWallpaperOpenModal();
                                }
                            } catch {}
                        }
                    };
                    parent.insertBefore(styleBtn, settingsBtn);
                }

                lastSidebarMetricsSig = "";
                syncSidebarButtonsMetrics(settingsBtn, true);
                scheduleSidebarAndComposerSync(false);
            }
        } else if (settingsBtn) {
            syncSidebarButtonsMetrics(settingsBtn, false);
        }
    } catch {}

    // 2. Remove any legacy duplicate sidebar account switcher (accounts live cleanly in the top Tab Bar)
    const legacySideAcc = document.getElementById("agy-sidebar-extras");
    if (legacySideAcc) legacySideAcc.remove();

    // 3. Context Window Ring next to Composer action buttons (only when context module enabled)
    try {
        let ring = document.getElementById("agy-ctx-ring");
        if (!EXT_CONTEXT_ENABLED) {
            if (ring) {
                try { ring.remove(); } catch {}
            }
            const stalePop = document.getElementById("agy-ctx-pop");
            if (stalePop) {
                try { stalePop.remove(); } catch {}
            }
        } else {
            const anchor = findContextRingAnchor();
            if (!ring || !ring.isConnected) {
                if (anchor && anchor.parentElement) {
                    // Read anchor geometry BEFORE inserting ring to prevent forced synchronous reflow
                    const ah = Math.round((anchor.getBoundingClientRect && anchor.getBoundingClientRect().height) || 30);
                    const targetSize = Math.max(28, Math.min(34, ah));
                    if (!ring) ring = createContextRingElement();
                    ring.style.width = targetSize + "px";
                    ring.style.height = targetSize + "px";
                    ring.style.setProperty("min-width", targetSize + "px", "important");
                    ring.style.setProperty("min-height", targetSize + "px", "important");
                    ring.style.setProperty("display", exState.showContextRing ? "inline-flex" : "none", "important");
                    ring.style.setProperty("opacity", "1", "important");
                    ring.style.setProperty("visibility", "visible", "important");
                    if (ring.dataset) ring.dataset.agyRingSize = String(targetSize);
                    anchor.parentElement.insertBefore(ring, anchor);
                    syncComposerActionSpacing(ring, anchor);
                }
            } else {
                const needMove = Boolean(anchor && anchor.parentElement && (ring.parentElement !== anchor.parentElement || ring.nextElementSibling !== anchor));
                const ah = anchor ? Math.round((anchor.getBoundingClientRect && anchor.getBoundingClientRect().height) || 30) : 0;
                if (needMove) {
                    anchor.parentElement.insertBefore(ring, anchor);
                }
                if (anchor) {
                    const targetSize = Math.max(28, Math.min(34, ah));
                    const sizeStr = String(targetSize);
                    if (!ring.dataset || ring.dataset.agyRingSize !== sizeStr) {
                        if (ring.dataset) ring.dataset.agyRingSize = sizeStr;
                        ring.style.width = targetSize + "px";
                        ring.style.height = targetSize + "px";
                        ring.style.setProperty("min-width", targetSize + "px", "important");
                        ring.style.setProperty("min-height", targetSize + "px", "important");
                    }
                }
                const wantDisp = exState.showContextRing ? "inline-flex" : "none";
                if (ring.style.display !== wantDisp) ring.style.setProperty("display", wantDisp, "important");
                ring.style.setProperty("opacity", "1", "important");
                ring.style.setProperty("visibility", "visible", "important");
                syncComposerActionSpacing(ring, anchor);
            }
        }
    } catch {}

    try { mountAndSyncComposerEq(); } catch {}
    if (EXT_MEDIA_ENABLED && typeof syncPlayerPlacement === "function") {
        try { syncPlayerPlacement(); } catch {}
    }
    if (EXT_MEDIA_ENABLED && typeof mountAndSyncComposerLyrics === "function") {
        try { mountAndSyncComposerLyrics(); } catch {}
    }
    if (EXT_CONTEXT_ENABLED) {
        try { updateContextRingUi(); } catch {}
    }
}

const TOKEN_GROUP_RU = {
    "system prompt": "Системный промпт",
    "system": "Система",
    "subagents": "Субагенты",
    "skills": "Навыки",
    "plugins": "Плагины",
    "tools": "Инструменты",
    "mcp": "MCP-инструменты",
    "mcp tools": "MCP-инструменты",
    "mcp servers": "MCP-серверы",
    "conversation": "История чата",
    "history": "История чата",
    "messages": "Сообщения",
    "files": "Файлы",
    "knowledge": "Знания",
    "rules": "Правила",
    "memory": "Память",
    "context": "Контекст",
    "attachments": "Вложения",
    "workspace": "Рабочая область",
    "user": "Пользователь",
    "assistant": "Ассистент",
    "other": "Прочее",
    "group": "Группа",
};

function translateTokenGroupLabel(raw) {
    const s = String(raw || "Group").trim();
    if (!isRu()) return s;
    if (s.toLowerCase() === "chat messages") return "Сообщения чата";
    return TOKEN_GROUP_RU[s.toLowerCase()] || s;
}

let lastCtxRingRenderSig = "";
let lastCtxRatioEmitted = -1;
function updateContextRingUi() {
    if (!EXT_CONTEXT_ENABLED || !exState.showContextRing) return;
    const arc = document.getElementById("agy-ctx-arc");
    const mini = document.getElementById("agy-ctx-mini");
    const popEl = document.getElementById("agy-ctx-pop");
    if (!arc) return;

    const info = getLiveContextInfo();
    const ru = isRu();
    const locale = ru ? "ru-RU" : "en-US";
    const circ = 60.95;
    const visPct = info.usedTokens > 0 ? Math.max(2, info.pct) : 0;
    const dashOffset = (circ * (1 - visPct / 100)).toFixed(1);

    let strokeCol = "rgb(var(--agy-accent-rgb, 96, 165, 250))";
    if (info.pct >= 82) strokeCol = "var(--agy-extras-danger-fg, #ef4444)";
    else if (info.pct >= 60) strokeCol = "var(--agy-extras-warn-fg, #f59e0b)";
    const pctRoundStr = String(Math.round(info.pct));
    const showMiniDisp = exState.showContextPercent ? "block" : "none";
    const nextRingSig = dashOffset + "|" + strokeCol + "|" + pctRoundStr + "|" + showMiniDisp + "|" + (ctxPinned ? "1" : "0") + "|" + (ru ? "ru" : "en");
    if (nextRingSig !== lastCtxRingRenderSig) {
        lastCtxRingRenderSig = nextRingSig;
        arc.setAttribute("stroke-dashoffset", dashOffset);
        arc.setAttribute("stroke", strokeCol);
        if (mini) {
            mini.textContent = pctRoundStr;
            mini.style.display = showMiniDisp;
        }
        const ring = document.getElementById("agy-ctx-ring");
        if (ring) {
            ring.setAttribute("aria-label", (ru ? "Заполнено " : "Used ") + pctRoundStr + "%");
            ring.setAttribute("aria-expanded", ctxPinned ? "true" : "false");
        }
    }

    if (popEl && popEl.style.display === "block") {
        const pctStr = info.pct < 10 ? info.pct.toFixed(1) + "%" : Math.round(info.pct) + "%";
        const pref = info.isExact ? "" : "~";
        const srcTag = info.isExact ? (ru ? "точные данные" : "live IDE data") : (ru ? "оценка чата" : "chat estimate");

        let groupsHtml = "";
        if (info.tokenGroups.length) {
            const rows = info.tokenGroups.slice(0, 4).map((g) =>
                '<div style="display:flex;justify-content:space-between;gap:10px;font-size:0.82em;color:var(--agy-extras-text-muted,#cbd5e1);"><span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + esc(translateTokenGroupLabel(g.label || g.name || "Group")) + '</span><span style="white-space:nowrap;font-variant-numeric:tabular-nums;">' + Number(g.numTokens).toLocaleString(locale) + "</span></div>"
            ).join("");
            groupsHtml = '<div style="margin-top:8px;padding-top:7px;border-top:1px solid var(--agy-extras-divider, rgba(255,255,255,0.08));display:flex;flex-direction:column;gap:3px;">' + rows + "</div>";
        }

        _ctxSafeHtml(popEl,
            '<div style="display:flex;flex-direction:column;gap:2px;margin-bottom:9px;">' +
                '<span style="font-weight:600;color:var(--agy-extras-text-primary,#fff);font-size:0.95em;line-height:1.25;">' + (ru ? "Контекстное окно" : "Context Window") + '</span>' +
                '<span style="font-size:0.82em;color:var(--agy-extras-text-muted,#94a3b8);line-height:1.3;word-break:break-word;">' + esc(ru ? String(info.modelLabel || "").replace("(Extra High)", "(Максимальный)").replace("(Low)", "(Низкий)").replace("(Medium)", "(Средний)").replace("(High)", "(Высокий)").replace("(Minimal)", "(Минимальный)") : info.modelLabel) + '</span>' +
            '</div>' +
            '<div style="width:100%;height:4px;border-radius:2px;background:var(--agy-extras-ring-track, rgba(255,255,255,0.12));overflow:hidden;margin-bottom:9px;">' +
                '<div style="height:100%;width:100%;transform-origin:left center;transform:scaleX(' + (Math.min(100, Math.max(info.usedTokens > 0 ? 1.5 : 0, info.pct)) / 100).toFixed(4) + ');transition:transform 0.24s cubic-bezier(0.16, 1, 0.3, 1);background:' + strokeCol + ';border-radius:2px;"></div>' +
            '</div>' +
            '<div style="display:grid;grid-template-columns:1fr auto;gap:4px 12px;font-size:0.88em;">' +
                '<span style="color:var(--agy-extras-text-muted,#94a3b8);">' + (ru ? "Заполнено" : "Used") + '</span><b style="color:var(--agy-extras-text-primary,#fff);text-align:right;white-space:nowrap;">' + pctStr + '</b>' +
                '<span style="color:var(--agy-extras-text-muted,#94a3b8);">' + (ru ? "Использовано" : "Tokens used") + '</span><b style="color:var(--agy-extras-text-primary,#fff);text-align:right;white-space:nowrap;">' + pref + info.usedTokens.toLocaleString(locale) + '</b>' +
                '<span style="color:var(--agy-extras-text-muted,#94a3b8);">' + (ru ? "Осталось" : "Remaining") + '</span><b style="color:var(--agy-extras-text-primary,#fff);text-align:right;white-space:nowrap;">' + pref + info.leftTokens.toLocaleString(locale) + '</b>' +
                '<span style="color:var(--agy-extras-text-muted,#94a3b8);">' + (ru ? "Лимит модели" : "Model limit") + '</span><b style="color:var(--agy-extras-text-primary,#fff);text-align:right;white-space:nowrap;">' + info.maxTokens.toLocaleString(locale) + '</b>' +
            '</div>' +
            groupsHtml +
            '<div style="margin-top:8px;padding-top:7px;border-top:1px solid var(--agy-extras-divider, rgba(255,255,255,0.12));display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:0.76em;color:var(--agy-extras-text-muted,#94a3b8);white-space:nowrap;">' +
                '<span style="white-space:nowrap;">' + info.chars.toLocaleString(locale) + (ru ? " симв. / " : " chars / ") + info.words.toLocaleString(locale) + (ru ? " сл." : " words") + '</span>' +
                '<span style="color:var(--agy-extras-text-subtle,#64748b);white-space:nowrap;">' + srcTag + '</span>' +
            '</div>'
        );
    }
    try {
        const ratio = Math.max(0, Math.min(1, Number(info.pct || 0) / 100));
        window.__agyContextRatio = ratio;
        if (Math.abs(ratio - lastCtxRatioEmitted) >= 0.0005) {
            lastCtxRatioEmitted = ratio;
            window.dispatchEvent(new CustomEvent("agy-context-ratio", { detail: { ratio } }));
        }
    } catch {}
}

function findOnboardingDialogs() {
    const found = new Set();
    const termsBodies = document.querySelectorAll('[data-testid="post-onboarding-terms-body"]');
    for (const bodyEl of termsBodies) {
        const dlg = bodyEl.closest('[role="dialog"], [aria-modal="true"], .fixed') || bodyEl.parentElement?.parentElement;
        if (dlg) found.add(dlg);
    }
    const candidates = document.querySelectorAll('[role="dialog"], [aria-modal="true"], .fixed');
    for (const dlg of candidates) {
        if (found.has(dlg)) continue;
        const txt = dlg.textContent || "";
        if (
            txt.includes("One last thing before getting started") ||
            txt.includes("Terms of Service & Data Use") ||
            txt.includes("Последний шаг перед началом") ||
            txt.includes("Последний штрих перед началом") ||
            txt.includes("Условия и использование данных")
        ) {
            found.add(dlg);
        }
    }
    return Array.from(found);
}

function handleRepeatedOnboardingModal() {
    try {
        const dialogs = findOnboardingDialogs();
        if (!dialogs.length) return;
        const accepted = isOnboardingAccepted();
        for (const dlg of dialogs) {
            const btn = Array.from(dlg.querySelectorAll("button")).find((b) => {
                const t = (b.textContent || "").trim();
                return t === "Continue" || t === "Продолжить" || t === "Get started" || t === "Начать";
            });
            if (!btn) continue;
            if (accepted) {
                if (!btn.disabled) {
                    const lastTry = Number(btn.dataset.agyAutoClickTs || 0);
                    const now = Date.now();
                    if (now - lastTry > 800) {
                        btn.dataset.agyAutoClickTs = String(now);
                        // Suppress visual flash while React unmounts the modal
                        dlg.style.opacity = "0";
                        dlg.style.visibility = "hidden";
                        dlg.style.pointerEvents = "none";
                        btn.click();
                    }
                }
                return;
            }
            if (!btn.dataset.agyOnboardingHooked) {
                btn.dataset.agyOnboardingHooked = "1";
                btn.addEventListener("click", () => {
                    markOnboardingAccepted();
                }, { capture: true, once: true });
            }
        }
    } catch {}
}


// ===== Agent Pulse (Composer Aura) & Tactile Web Audio SFX =====
let agentPulseState = "idle";
let agentCompleteTimer = null;
let agentErrorTimer = null;
let agentPulseStyleInjected = false;
let lastAgentConvId = "";
let lastActiveComposerRef = null;

let sfxAudioCtx = null;
const sfxAudioBuffers = new Map();
const sfxPendingLoads = new Map();
const sfxPreloadedProfiles = new Set();
let sfxSeqIdx = 0;
let lastTypeSfxTs = 0;
let lastUiSfxTs = 0;
const sfxStats = { total: 0, byKind: { type: 0, ui: 0, send: 0, agentWait: 0, agentDone: 0 }, lastKind: "", lastProfile: "" };

function ensureAgentPulseFallbackStyles() {
    if (agentPulseStyleInjected) return;
    if (typeof document === "undefined" || !document.createElement) return;
    if (document.getElementById && document.getElementById("agy-agent-pulse-fallback-css")) {
        agentPulseStyleInjected = true;
        return;
    }
    const styleEl = document.createElement("style");
    styleEl.id = "agy-agent-pulse-fallback-css";
    styleEl.textContent = [
        "@keyframes agyAgentAuraWork{0%,100%{opacity:1;}50%{opacity:0.86;}}",
        "@keyframes agyAgentAuraWait{0%,100%{opacity:1;}50%{opacity:0.86;}}",
        "@keyframes agyAgentAuraDone{0%{opacity:0.92;}100%{opacity:1;}}",
        "@keyframes agyAgentAuraErr{0%{opacity:0.92;}100%{opacity:1;}}",
        "@keyframes agyAgentPulseWork{0%,100%{opacity:.48;}50%{opacity:.96;}}",
        "@keyframes agyAgentPulseWait{0%,100%{opacity:.52;}50%{opacity:1;}}",
        "@keyframes agyAgentRimFlow{0%,100%{opacity:.58;}50%{opacity:.98;}}",
        "@keyframes agyAgentPulseDone{0%{opacity:0;transform:scale(0.985);}20%{opacity:.92;transform:scale(1);}100%{opacity:0;transform:scale(1);}}",
        "@keyframes agyAgentPulseErr{0%{opacity:.92;}100%{opacity:0;}}",
        '.surface-composer[data-agy-agent-pulse="1"][data-agy-agent-state]:not([data-agy-agent-state="idle"]){position:relative;}',
        '.surface-composer[data-agy-agent-pulse="1"][data-agy-agent-state]:not([data-agy-agent-state="idle"])::before{content:"";position:absolute;inset:0;border-radius:inherit;pointer-events:none;z-index:4;}',
        '.surface-composer[data-agy-agent-pulse="1"][data-agy-agent-state]:not([data-agy-agent-state="idle"])::after{content:"";position:absolute;inset:-1px;border-radius:inherit;padding:2px;pointer-events:none;z-index:5;-webkit-mask:linear-gradient(#fff 0 0) content-box,linear-gradient(#fff 0 0);-webkit-mask-composite:xor;mask:linear-gradient(#fff 0 0) content-box,linear-gradient(#fff 0 0);mask-composite:exclude;}',
        '.surface-composer[data-agy-agent-pulse="1"][data-agy-agent-state="working"]{border-color:rgba(var(--agy-accent-rgb,96,165,250),.44);box-shadow:0 0 18px -2px rgba(var(--agy-accent-rgb,96,165,250),.32),0 8px 34px -4px rgba(var(--agy-accent-rgb,96,165,250),.34),inset 0 0 26px -10px rgba(var(--agy-accent-rgb,96,165,250),.28);}',
        '.surface-composer[data-agy-agent-pulse="1"][data-agy-agent-state="working"]::before{background:radial-gradient(105% 75% at 50% 112%,rgba(var(--agy-accent-rgb,96,165,250),.22) 0%,transparent 78%);animation:agyAgentPulseWork 3s ease-in-out infinite;will-change:opacity;}',
        '.surface-composer[data-agy-agent-pulse="1"][data-agy-agent-state="working"]::after{background:linear-gradient(90deg,rgba(var(--agy-accent-rgb,96,165,250),.22) 0%,rgba(var(--agy-accent-rgb,96,165,250),.78) 50%,rgba(var(--agy-accent-rgb,96,165,250),.22) 100%);animation:agyAgentRimFlow 2.9s ease-in-out infinite;will-change:opacity;}',
        '.surface-composer[data-agy-agent-pulse="1"][data-agy-agent-state="waiting"]{border-color:rgba(245,158,11,.48);box-shadow:0 0 20px -2px rgba(245,158,11,.36),0 8px 36px -4px rgba(245,158,11,.38),inset 0 0 28px -10px rgba(251,191,36,.30);}',
        '.surface-composer[data-agy-agent-pulse="1"][data-agy-agent-state="waiting"]::before{background:radial-gradient(105% 78% at 50% 112%,rgba(245,158,11,.24) 0%,transparent 78%);animation:agyAgentPulseWait 2s ease-in-out infinite;will-change:opacity;}',
        '.surface-composer[data-agy-agent-pulse="1"][data-agy-agent-state="waiting"]::after{background:linear-gradient(90deg,rgba(245,158,11,.24) 0%,rgba(251,191,36,.82) 50%,rgba(245,158,11,.24) 100%);animation:agyAgentRimFlow 2.1s ease-in-out infinite;will-change:opacity;}',
        '.surface-composer[data-agy-agent-pulse="1"][data-agy-agent-state="complete"]{border-color:rgba(16,185,129,.42);}',
        '.surface-composer[data-agy-agent-pulse="1"][data-agy-agent-state="complete"]::before{background:radial-gradient(110% 80% at 50% 108%,rgba(16,185,129,.22) 0%,rgba(var(--agy-accent-rgb,96,165,250),.12) 48%,transparent 78%);animation:agyAgentPulseDone 1.2s cubic-bezier(.22,1,.36,1) forwards;will-change:opacity,transform;}',
        '.surface-composer[data-agy-agent-pulse="1"][data-agy-agent-state="error"]{border-color:rgba(239,68,68,.44);}',
        '.surface-composer[data-agy-agent-pulse="1"][data-agy-agent-state="error"]::before{background:radial-gradient(105% 78% at 50% 112%,rgba(239,68,68,.24) 0%,transparent 74%);animation:agyAgentPulseErr 1.2s ease-out forwards;will-change:opacity;}',
        'html[data-agy-reduce-motion="1"] .surface-composer[data-agy-agent-pulse="1"],html[data-agy-reduce-motion="1"] .surface-composer[data-agy-agent-pulse="1"]::before,html[data-agy-reduce-motion="1"] .surface-composer[data-agy-agent-pulse="1"]::after{animation:none !important;}',
        'html[data-agy-tab-hidden="1"] .surface-composer[data-agy-agent-pulse="1"],html[data-agy-tab-hidden="1"] .surface-composer[data-agy-agent-pulse="1"]::before,html[data-agy-tab-hidden="1"] .surface-composer[data-agy-agent-pulse="1"]::after,html[data-agy-window-blurred="1"] .surface-composer[data-agy-agent-pulse="1"],html[data-agy-window-blurred="1"] .surface-composer[data-agy-agent-pulse="1"]::before,html[data-agy-window-blurred="1"] .surface-composer[data-agy-agent-pulse="1"]::after{animation-play-state:paused !important;}',
    ].join("");
    const parent = document.head || document.documentElement;
    if (parent && typeof parent.appendChild === "function") {
        parent.appendChild(styleEl);
        agentPulseStyleInjected = true;
    }
}

function getSfxAudioCtor() {
    if (typeof window !== "undefined") {
        if (typeof window.AudioContext === "function") return window.AudioContext;
        if (typeof window.webkitAudioContext === "function") return window.webkitAudioContext;
    }
    if (typeof AudioContext === "function") return AudioContext;
    if (typeof webkitAudioContext === "function") return webkitAudioContext;
    return null;
}

function ensureSfxAudioContext() {
    if (sfxAudioCtx && sfxAudioCtx.state === "closed") {
        sfxAudioCtx = null;
    }
    if (!sfxAudioCtx) {
        const Ctor = getSfxAudioCtor();
        if (!Ctor) return null;
        try {
            sfxAudioCtx = new Ctor();
        } catch {
            sfxAudioCtx = null;
            return null;
        }
    }
    if (sfxAudioCtx && sfxAudioCtx.state === "suspended" && typeof sfxAudioCtx.resume === "function") {
        try { sfxAudioCtx.resume().catch(() => {}); } catch {}
    }
    return sfxAudioCtx;
}

function closeSfxAudio() {
    sfxPendingLoads.clear();
    sfxAudioBuffers.clear();
    sfxPreloadedProfiles.clear();
    if (!sfxAudioCtx) return;
    try { sfxAudioCtx.close?.(); } catch {}
    sfxAudioCtx = null;
}

function getSfxFetchKeysForProfile(_prof) {
    return ["type", "type2", "type3", "space", "enter", "ui", "send", "agentWait", "agentDone"];
}

function resolveSfxSampleKey(_prof, kind, extra = null) {
    if (kind === "type") {
        const rawKey = extra && typeof extra.key === "string" ? extra.key : "";
        if (rawKey === " ") return "space";
        if (rawKey === "Enter") return "enter";
        if (rawKey === "Backspace" || rawKey === "Delete") return "type2";
        const pool = ["type", "type2", "type3"];
        sfxSeqIdx = (sfxSeqIdx + 1) % pool.length;
        return pool[sfxSeqIdx];
    }
    if (kind === "ui") return "ui";
    if (kind === "send") return "send";
    if (kind === "agentWait") return "agentWait";
    if (kind === "agentDone") return "agentDone";
    return "ui";
}

function loadSfxSample(ctx, prof, sampleKey) {
    if (!ctx || typeof ctx.decodeAudioData !== "function" || typeof fetch !== "function") {
        return Promise.resolve(null);
    }
    const cacheKey = prof + ":" + sampleKey;
    if (sfxAudioBuffers.has(cacheKey)) {
        return Promise.resolve(sfxAudioBuffers.get(cacheKey));
    }
    if (sfxPendingLoads.has(cacheKey)) {
        return sfxPendingLoads.get(cacheKey);
    }
    const p = apiFetch("/extras/sfx/" + encodeURIComponent(prof) + "/" + encodeURIComponent(sampleKey))
        .then((res) => (res && res.ok && typeof res.arrayBuffer === "function" ? res.arrayBuffer() : null))
        .then((arr) => {
            if (!arr || !arr.byteLength || !sfxAudioCtx) return null;
            return new Promise((resolve) => {
                try {
                    const maybeP = ctx.decodeAudioData(arr, (buf) => resolve(buf || null), () => resolve(null));
                    if (maybeP && typeof maybeP.then === "function") {
                        maybeP.then((buf) => resolve(buf || null)).catch(() => resolve(null));
                    }
                } catch {
                    resolve(null);
                }
            });
        })
        .then((decoded) => {
            if (decoded) sfxAudioBuffers.set(cacheKey, decoded);
            return decoded || null;
        })
        .catch(() => null)
        .finally(() => {
            sfxPendingLoads.delete(cacheKey);
        });
    sfxPendingLoads.set(cacheKey, p);
    return p;
}

function preloadSfxProfile(prof) {
    const cleanProf = (prof === "glass" || prof === "minimal") ? prof : "soft";
    if (sfxPreloadedProfiles.has(cleanProf)) return Promise.resolve();
    const ctx = ensureSfxAudioContext();
    if (!ctx || typeof ctx.decodeAudioData !== "function") return Promise.resolve();
    sfxPreloadedProfiles.add(cleanProf);
    const keys = getSfxFetchKeysForProfile(cleanProf);
    return Promise.all(keys.map((k) => loadSfxSample(ctx, cleanProf, k))).then(() => {});
}

function playDecodedSfxSample(ctx, buf, effVol, prof, kind) {
    if (!ctx || !buf) return;
    try {
        const now = ctx.currentTime || 0;
        const src = ctx.createBufferSource();
        src.buffer = buf;
        if (kind === "type" && src.playbackRate) {
            src.playbackRate.value = 0.97 + Math.random() * 0.06;
        }
        const shapedVol = Math.pow(Math.max(0, Math.min(1, effVol)), 1.85);
        const typeScale = prof === "minimal" ? 0.44 : 0.62;
        const cueScale = kind === "ui" ? 0.34 : 0.42;
        const gainVal = Math.max(0.001, Math.min(0.65, shapedVol * (kind === "type" ? typeScale : cueScale)));
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(gainVal, now);

        src.connect(gain);
        gain.connect(ctx.destination);
        src.start(now);
        src.onended = () => {
            try { src.disconnect(); gain.disconnect(); } catch {}
        };
    } catch {}
}

function playSfx(kind, overrideProfile = null, bypassEnabled = false, extra = null) {
    if (!bypassEnabled && !exState.sfxEnabled) return false;
    if (!isTabVisible) return false;
    if (typeof document !== "undefined" && document.hidden) return false;
    if (!bypassEnabled) {
        if (kind === "type" && exState.sfxTyping === false) return false;
        if (kind === "ui" && exState.sfxUiClicks === false) return false;
        if ((kind === "send" || kind === "agentWait" || kind === "agentDone") && exState.sfxAgentEvents === false) return false;
    }
    const vol = Math.max(0, Math.min(1, Number(exState.sfxVolume ?? 0.5)));
    if (vol <= 0.001 && !bypassEnabled) return false;
    const effVol = Math.max(bypassEnabled ? 0.40 : 0, vol);
    const prof = (overrideProfile === "glass" || overrideProfile === "minimal" || overrideProfile === "soft")
        ? overrideProfile
        : (exState.sfxProfile === "glass" || exState.sfxProfile === "minimal" ? exState.sfxProfile : "soft");

    const nowMs = Date.now();
    if (kind === "type" && !bypassEnabled) {
        if (nowMs - lastTypeSfxTs < 24) return false;
        lastTypeSfxTs = nowMs;
    }
    if (kind === "ui" && !bypassEnabled) {
        if (nowMs - lastUiSfxTs < 36) return false;
        lastUiSfxTs = nowMs;
    }

    sfxStats.total += 1;
    sfxStats.byKind[kind] = (sfxStats.byKind[kind] || 0) + 1;
    sfxStats.lastKind = kind;
    sfxStats.lastProfile = prof;

    const ctx = ensureSfxAudioContext();
    if (!ctx) return true;
    const sampleKey = resolveSfxSampleKey(prof, kind, extra);
    const cachedBuf = sfxAudioBuffers.get(prof + ":" + sampleKey);
    if (cachedBuf) {
        playDecodedSfxSample(ctx, cachedBuf, effVol, prof, kind);
        return true;
    }
    // Decode and play strictly the real sample once — never layer a synthetic fallback noise tap on top
    preloadSfxProfile(prof);
    loadSfxSample(ctx, prof, sampleKey).then((decoded) => {
        if (decoded && sfxAudioCtx === ctx && isTabVisible && !(typeof document !== "undefined" && document.hidden)) {
            playDecodedSfxSample(ctx, decoded, effVol, prof, kind);
        }
    });
    return true;
}

function isProtectedAgyUiNode(el) {
    if (!el || typeof el.closest !== "function") return false;
    if (el.closest(
        "#agy-wp-shadow-host, #agy-extras-shadow-host, #agy-vault-modal, #agy-sidebar-player, #agy-composer-lyrics, #agy-composer-eq, aside, [data-testid='agent-sidebar'], [data-testid='settings-sidebar'], .settings-modal-container, [data-testid='settings-modal'], [aria-label='Sidebar'], [data-testid='title-menu-bar'], [data-testid='declared-permissions-modal'], [data-testid='sidecar-action-manage-permissions'], [data-testid='permission-details-toggle']"
    )) {
        return true;
    }
    const dlg = el.closest('[role="dialog"], [aria-modal="true"]');
    if (dlg) {
        const dtid = String(dlg.getAttribute?.("data-testid") || "").toLowerCase();
        if (!dtid.includes("approval") && !dtid.includes("confirm-command")) return true;
    }
    return false;
}

function isNodeVisibleQuick(el) {
    if (!el || el.isConnected === false) return false;
    // Fast attribute & inline-style rejection BEFORE forcing layout via getBoundingClientRect()
    let cur = el;
    let depth = 0;
    const docEl = typeof document !== "undefined" ? document.documentElement : null;
    while (cur && cur.nodeType === 1 && cur !== docEl && depth < 40) {
        depth++;
        if (cur.hidden === true) return false;
        if (typeof cur.hasAttribute === "function" && (cur.hasAttribute("hidden") || cur.hasAttribute("inert"))) return false;
        if (typeof cur.getAttribute === "function") {
            if (cur.getAttribute("aria-hidden") === "true") return false;
            if (cur.getAttribute("data-state") === "inactive" || cur.getAttribute("data-state") === "closed") return false;
        }
        if (cur.style) {
            const d = cur.style.display;
            const v = cur.style.visibility;
            const op = cur.style.opacity;
            if (d === "none" || v === "hidden" || v === "collapse" || op === "0") return false;
        }
        cur = cur.parentElement;
    }
    if (typeof el.getBoundingClientRect === "function") {
        try {
            const r = el.getBoundingClientRect();
            if (!r) return false;
            if ((Number.isFinite(r.width) && r.width <= 0) || (Number.isFinite(r.height) && r.height <= 0)) return false;
        } catch {}
    }
    if (typeof getComputedStyle === "function") {
        cur = el;
        depth = 0;
        while (cur && cur.nodeType === 1 && cur !== docEl && depth < 8) {
            depth++;
            try {
                const cs = getComputedStyle(cur);
                if (cs) {
                    if (cs.display === "none" || cs.visibility === "hidden" || cs.visibility === "collapse") return false;
                    if (cs.opacity === "0" || (typeof cs.opacity === "string" && cs.opacity !== "" && Number(cs.opacity) === 0)) return false;
                }
            } catch {}
            cur = cur.parentElement;
        }
    }
    return true;
}

function getActiveComposerAndPane() {
    if (typeof document === "undefined" || typeof document.querySelectorAll !== "function") {
        return { composers: [], primaryComposer: null, activePane: null };
    }
    const raw = document.querySelectorAll('.surface-composer, [data-testid*="composer"]');
    const composers = [];
    for (let i = 0; i < raw.length; i++) {
        const el = raw[i];
        if (!el || isProtectedAgyUiNode(el) || !isNodeVisibleQuick(el)) continue;
        composers.push(el);
    }
    let primaryComposer = null;
    for (let i = 0; i < composers.length; i++) {
        if (composers[i].classList?.contains?.("surface-composer")) {
            primaryComposer = composers[i];
            break;
        }
    }
    if (!primaryComposer && composers.length > 0) primaryComposer = composers[0];

    let activePane = null;
    if (primaryComposer && typeof primaryComposer.closest === "function") {
        activePane = primaryComposer.closest('[data-main-content-body]') ||
            primaryComposer.closest('[data-tiling-pane]') ||
            primaryComposer.closest('[data-pane-id]') ||
            primaryComposer.closest('.agy-inset-shell') ||
            null;
    }
    return { composers, primaryComposer, activePane };
}

function getActiveConversationIdentity(preferredAnchor = null) {
    try {
        const ctx = findCascadeContextFromDom(preferredAnchor);
        const aState = ctx?.cascadeContext?.state?.agentStateProvider?.getState?.();
        if (aState && typeof aState.conversationId === "string" && aState.conversationId) {
            return aState.conversationId;
        }
    } catch {}
    try {
        if (typeof document !== "undefined" && typeof document.querySelector === "function") {
            const selRow = document.querySelector('[data-selected="true"][data-conversation-id]');
            const cid = selRow?.getAttribute?.("data-conversation-id");
            if (cid) return String(cid);
        }
    } catch {}
    return "";
}

function detectLiveAgentStateFromStore(fallbackConvId = "", preferredAnchor = null) {
    let convId = fallbackConvId || "";
    let aState = null;
    let summary = null;
    try {
        const ctx = findCascadeContextFromDom(preferredAnchor);
        const asp = ctx?.cascadeContext?.state?.agentStateProvider;
        if (asp && typeof asp.getState === "function") {
            aState = asp.getState();
            if (aState && typeof aState.conversationId === "string" && aState.conversationId) {
                convId = aState.conversationId;
            }
        }
    } catch {}
    try {
        const store = findReduxStore();
        const st = store?.getState?.();
        if (st && convId) {
            summary = st.trajectorySummaries?.summaries?.[convId] ||
                st.trajectorySummaries?.externalSummaries?.[convId] ||
                st.cascade?.summaries?.[convId] ||
                null;
        }
    } catch {}

    const hasError = Boolean(aState?.trajectorySlice?.lastStepError || summary?.lastStepError);
    if (!aState && !summary) {
        return { state: null, hasError: false, convId, authoritative: false };
    }

    if (
        (Array.isArray(aState?.waitingSteps) && aState.waitingSteps.length > 0) ||
        (Array.isArray(summary?.waitingSteps) && summary.waitingSteps.length > 0) ||
        summary?.waitingForUser === true ||
        summary?.needsUserAttention === true
    ) {
        return { state: "waiting", hasError, convId, authoritative: true };
    }

    const statusVals = [aState?.status, summary?.status, summary?.runStatus];
    for (let i = 0; i < statusVals.length; i++) {
        const sv = statusVals[i];
        if (sv === undefined || sv === null) continue;
        if (typeof sv === "number") {
            // Antigravity Xa enum: 1=IDLE, 2=RUNNING, 3=CANCELING, 4=BUSY
            if (sv === 2 || sv === 3 || sv === 4) {
                return { state: "working", hasError, convId, authoritative: true };
            }
        } else {
            const up = String(sv).toUpperCase();
            if (up.includes("WAITING") || up.includes("PENDING_USER") || up.includes("NEEDS_INPUT")) {
                return { state: "waiting", hasError, convId, authoritative: true };
            }
            if (up.includes("RUNNING") || up.includes("BUSY") || up.includes("CANCELING") || up.includes("IN_PROGRESS") || up.includes("GENERATING")) {
                return { state: "working", hasError, convId, authoritative: true };
            }
        }
    }
    return { state: "idle", hasError, convId, authoritative: true };
}

function isNodeInActiveChatScope(el, activePane) {
    if (!el || el.disabled || isProtectedAgyUiNode(el) || !isNodeVisibleQuick(el)) return false;
    if (activePane) {
        if (typeof activePane.contains === "function" && !activePane.contains(el)) return false;
        return true;
    }
    // If no active pane wrapper was found (e.g. minimal DOM), still reject elements belonging to another hidden/background pane
    if (typeof el.closest === "function") {
        const otherPane = el.closest('[data-main-content-body], [data-tiling-pane], [data-pane-id]');
        if (otherPane && !isNodeVisibleQuick(otherPane)) return false;
    }
    return true;
}

function detectLiveAgentStateSnapshot() {
    if (typeof document === "undefined" || typeof document.querySelectorAll !== "function") {
        return { state: "idle", hasError: false, convId: "", primaryComposer: null };
    }
    const { composers, primaryComposer, activePane } = getActiveComposerAndPane();
    const convId = getActiveConversationIdentity(primaryComposer || activePane);
    const storeRes = detectLiveAgentStateFromStore(convId, primaryComposer || activePane);
    const resolvedConvId = storeRes.convId || convId;
    const scopeRoot = activePane || document;

    // 1. Authoritative store WAITING state for the CURRENT active conversation
    if (storeRes.state === "waiting") {
        return { state: "waiting", hasError: storeRes.hasError, convId: resolvedConvId, primaryComposer };
    }

    // 2. Active-pane visible approval / command confirmation controls (never Settings / Sidebar / hidden tabs)
    const waitSelectors = [
        'button[data-agy-agent-wait="1"]',
        'button[data-action="approve"]',
        'button[data-testid^="approve-"]',
        'button[data-testid="approve-command"]',
        'button[data-testid="approve-button"]',
        '[data-testid*="approval"] button',
        '[data-testid*="confirm-command"] button',
        '[data-testid="permission-prompt"] button',
        '[data-command-plugin-state] button[type="submit"]',
        '[data-command-plugin-state] button[data-action="allow"]',
        'textarea[data-testid="permission-target-editor"]',
    ].join(", ");
    const waitNodes = typeof scopeRoot.querySelectorAll === "function" ? scopeRoot.querySelectorAll(waitSelectors) : [];
    for (let i = 0; i < waitNodes.length; i++) {
        const w = waitNodes[i];
        if (!isNodeInActiveChatScope(w, activePane)) continue;
        const tid = String(w.getAttribute?.("data-testid") || "").toLowerCase();
        if (tid.includes("cancel") || tid.includes("dismiss") || tid.includes("close") || tid.includes("details")) continue;
        return { state: "waiting", hasError: storeRes.hasError, convId: resolvedConvId, primaryComposer };
    }
    if (activePane && typeof activePane.querySelectorAll === "function") {
        const subApprove = activePane.querySelectorAll('button[data-testid="subagent-approve"]');
        for (let i = 0; i < subApprove.length; i++) {
            if (isNodeInActiveChatScope(subApprove[i], activePane)) {
                return { state: "waiting", hasError: storeRes.hasError, convId: resolvedConvId, primaryComposer };
            }
        }
    }

    // 3. Authoritative store WORKING state for the CURRENT active conversation
    if (storeRes.state === "working") {
        return { state: "working", hasError: storeRes.hasError, convId: resolvedConvId, primaryComposer };
    }

    // 4. Active composer working / cancel / pending controls
    const composerWorkSel = [
        'button[data-testid="input-cancel-button"]',
        'button[data-tooltip-id="input-send-button-cancel-tooltip"]',
        'button[data-testid="cancel-button"]',
        'button[data-testid*="stop-generating"]',
        '[data-testid*="cancel"]',
        '[data-testid*="stop"]',
        'button[aria-label*="Stop" i]',
        'button[aria-label*="Cancel" i]',
        'button[aria-label*="Остановить" i]',
        'button[aria-label*="Отмен" i]',
        '[data-testid="send-button-loading"]',
        '[data-testid="send-button-pending"]',
    ].join(", ");
    for (let cIdx = 0; cIdx < composers.length; cIdx++) {
        const comp = composers[cIdx];
        if (comp.getAttribute?.("data-agent-busy") === "true" || comp.getAttribute?.("aria-busy") === "true") {
            return { state: "working", hasError: storeRes.hasError, convId: resolvedConvId, primaryComposer };
        }
        if (typeof comp.querySelectorAll === "function") {
            const cNodes = comp.querySelectorAll(composerWorkSel);
            for (let i = 0; i < cNodes.length; i++) {
                const wk = cNodes[i];
                if (!wk || wk.disabled || isProtectedAgyUiNode(wk) || !isNodeVisibleQuick(wk)) continue;
                return { state: "working", hasError: storeRes.hasError, convId: resolvedConvId, primaryComposer };
            }
        }
    }

    // 5. Active chat pane streaming / loading indicators
    const paneWorkSel = '[data-testid="agent-loading"], [data-testid*="streaming-indicator"], [data-agy-agent-busy="1"]';
    const paneWorkNodes = typeof scopeRoot.querySelectorAll === "function" ? scopeRoot.querySelectorAll(paneWorkSel) : [];
    for (let i = 0; i < paneWorkNodes.length; i++) {
        if (isNodeInActiveChatScope(paneWorkNodes[i], activePane)) {
            return { state: "working", hasError: storeRes.hasError, convId: resolvedConvId, primaryComposer };
        }
    }

    // Check visible error indicator inside active scope
    let hasDomErr = false;
    const errNodes = typeof scopeRoot.querySelectorAll === "function" ? scopeRoot.querySelectorAll('[data-agy-agent-error="1"], [data-testid="planner-response-debug-error"]') : [];
    for (let i = 0; i < errNodes.length; i++) {
        if (isNodeInActiveChatScope(errNodes[i], activePane)) {
            hasDomErr = true;
            break;
        }
    }
    return { state: "idle", hasError: storeRes.hasError || hasDomErr, convId: resolvedConvId, primaryComposer };
}

function detectLiveAgentState() {
    return detectLiveAgentStateSnapshot().state;
}

function applyAgentPulseAttributes(nextState) {
    if (typeof document === "undefined" || typeof document.querySelectorAll !== "function") return;
    const enabled = exState.agentPulse !== false;
    if (enabled) ensureAgentPulseFallbackStyles();
    const composers = document.querySelectorAll('.surface-composer, [data-testid*="composer"]');
    for (let i = 0; i < composers.length; i++) {
        const comp = composers[i];
        if (!comp) continue;
        if (!enabled || isProtectedAgyUiNode(comp)) {
            if (comp.getAttribute?.("data-agy-agent-pulse") !== null) comp.removeAttribute("data-agy-agent-pulse");
            if (comp.getAttribute?.("data-agy-agent-state") !== null) comp.removeAttribute("data-agy-agent-state");
            continue;
        }
        const compState = isNodeVisibleQuick(comp) ? nextState : "idle";
        if (comp.getAttribute?.("data-agy-agent-pulse") !== "1") comp.setAttribute("data-agy-agent-pulse", "1");
        if (comp.getAttribute?.("data-agy-agent-state") !== compState) comp.setAttribute("data-agy-agent-state", compState);
    }
    const eqEl = document.getElementById("agy-composer-eq");
    if (eqEl && eqEl.classList) {
        const eqBusy = enabled && (nextState === "working" || nextState === "waiting" || nextState === "error");
        eqEl.classList.toggle("agent-busy", eqBusy);
    }
    try {
        window.dispatchEvent(new CustomEvent("agy-agent-pulse", { detail: { state: enabled ? nextState : "idle" } }));
    } catch {}
}

function clearAgentPulseTimers() {
    if (agentCompleteTimer) { clearTimeout(agentCompleteTimer); agentCompleteTimer = null; }
    if (agentErrorTimer) { clearTimeout(agentErrorTimer); agentErrorTimer = null; }
}

function syncAgentPulseState(forceAttrs = false, opts = null) {
    if (exState.agentPulse === false) {
        clearAgentPulseTimers();
        agentPulseState = "idle";
        applyAgentPulseAttributes("idle");
        return agentPulseState;
    }

    const snap = detectLiveAgentStateSnapshot();
    const detected = snap.state;
    const prev = agentPulseState;
    const convSwitched = Boolean(
        (snap.convId && lastAgentConvId && snap.convId !== lastAgentConvId) ||
        (snap.primaryComposer && lastActiveComposerRef && snap.primaryComposer !== lastActiveComposerRef)
    );
    if (snap.convId) lastAgentConvId = snap.convId;
    if (snap.primaryComposer) lastActiveComposerRef = snap.primaryComposer;

    if (convSwitched || (opts && opts.resetTransient)) {
        clearAgentPulseTimers();
        agentPulseState = detected;
        applyAgentPulseAttributes(agentPulseState);
        return agentPulseState;
    }

    let target = detected;
    if (detected === "working" || detected === "waiting") {
        clearAgentPulseTimers();
        if (detected === "waiting" && prev !== "waiting") {
            playSfx("agentWait");
        }
    } else if (detected === "idle") {
        if (prev === "working" || prev === "waiting") {
            if (snap.hasError) {
                target = "error";
                agentErrorTimer = setTimeout(() => {
                    agentErrorTimer = null;
                    if (agentPulseState === "error") {
                        agentPulseState = "idle";
                        applyAgentPulseAttributes("idle");
                    }
                }, 1200);
            } else {
                target = "complete";
                playSfx("agentDone");
                agentCompleteTimer = setTimeout(() => {
                    agentCompleteTimer = null;
                    if (agentPulseState === "complete") {
                        agentPulseState = "idle";
                        applyAgentPulseAttributes("idle");
                    }
                }, 1200);
            }
        } else if (prev === "complete" || prev === "error") {
            target = prev;
        }
    }

    if (target !== prev || forceAttrs) {
        agentPulseState = target;
        applyAgentPulseAttributes(agentPulseState);
    }
    return agentPulseState;
}

const SFX_IGNORED_KEYS = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock", "Escape", "Tab", "NumLock", "ScrollLock"]);
function getEventPath(e) {
    if (!e) return [];
    if (typeof e.composedPath === "function") {
        try { return e.composedPath() || []; } catch {}
    }
    return e.target ? [e.target] : [];
}

function isComposerTypingPath(path) {
    for (let i = 0; i < path.length; i++) {
        const n = path[i];
        if (!n || n.nodeType !== 1) continue;
        if (n.id === "agy-wp-shadow-host" || n.id === "agy-extras-shadow-host") return false;
        if (typeof n.matches === "function" && n.matches('.surface-composer, [data-testid*="composer"], [role="textbox"][contenteditable="true"], .surface-composer textarea, .surface-composer input[type="text"]')) {
            return true;
        }
        if (typeof n.closest === "function" && n.closest('.surface-composer, [data-testid*="composer"]')) {
            return true;
        }
    }
    return false;
}

function classifyPointerSfxTarget(path) {
    let inComposer = false;
    let isSendBtn = false;
    let isUiInteractive = false;
    for (let i = 0; i < path.length; i++) {
        const n = path[i];
        if (!n || n.nodeType !== 1) continue;
        // Skip SFX profile selector buttons (they play a single direct sample preview on click) & SFX master toggle
        if (n.id === "seg-w-sfx-profile" || n.id === "sw-w-sfx" || (n.dataset && n.dataset.sfxprofile)) {
            return "";
        }
        const cls = n.classList;
        if (cls && (cls.contains("surface-composer") || (n.getAttribute && String(n.getAttribute("data-testid") || "").includes("composer")))) {
            inComposer = true;
        }
        if (n.disabled || (cls && (cls.contains("backdrop") || cls.contains("panel")))) continue;
        const tag = String(n.tagName || "").toUpperCase();
        const role = n.getAttribute ? String(n.getAttribute("role") || "") : "";
        const tid = n.getAttribute ? String(n.getAttribute("data-testid") || "").toLowerCase() : "";
        if (tag === "BUTTON" && ((n.getAttribute && n.getAttribute("type") === "submit") || tid.includes("send"))) {
            isSendBtn = true;
        }
        if (
            tag === "BUTTON" ||
            role === "button" ||
            role === "switch" ||
            role === "tab" ||
            (cls && (cls.contains("switch") || cls.contains("seg-btn") || cls.contains("tab-btn") || cls.contains("cselect-btn") || cls.contains("cselect-opt") || cls.contains("cbtn") || cls.contains("drawer-btn")))
        ) {
            isUiInteractive = true;
        }
    }
    if (inComposer && isSendBtn) return "send";
    if (isUiInteractive) return "ui";
    return "";
}

let agentPulsePollTimer = null;

function attachSfxAndPulseListeners() {
    if (typeof window === "undefined" || typeof window.addEventListener !== "function") return;
    if (window.__agySfxListenersAttached) return;
    window.__agySfxListenersAttached = true;

    let lastPromptReportTs = 0;
    const reportPromptSubmitted = () => {
        if (!EXT_ACCOUNTS_ENABLED || !isTabVisible) return;
        const now = Date.now();
        if (now - lastPromptReportTs < 600) return;
        lastPromptReportTs = now;
        let model = "";
        try {
            const info = typeof getLiveContextInfo === "function" ? getLiveContextInfo() : null;
            model = String(info?.modelLabel || "").trim().slice(0, 80);
        } catch {}
        try {
            apiFetch("/stats/report", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    accountId: PROFILE,
                    prompts: 1,
                    activeMs: 10000,
                    model,
                }),
            }).catch(() => {});
        } catch {}
    };

    window.addEventListener("keydown", (e) => {
        if (!e || !isTabVisible) return;
        const path = getEventPath(e);
        if (!isComposerTypingPath(path)) return;
        const k = String(e.key || "");
        if (!k || SFX_IGNORED_KEYS.has(k) || k.startsWith("Arrow") || /^F\d{1,2}$/.test(k)) return;
        if (k === "Enter" && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
            reportPromptSubmitted();
            if (exState.sfxEnabled) playSfx("send");
            if (typeof setTimeout === "function") setTimeout(() => syncAgentPulseState(), 80);
            return;
        }
        if (!exState.sfxEnabled) return;
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        if (e.repeat && k !== "Backspace" && k !== "Delete") return;
        playSfx("type", null, false, { key: k });
    }, { capture: true, passive: true });

    window.addEventListener("pointerdown", (e) => {
        if (!e || e.button === 2) return;
        const path = getEventPath(e);
        const kind = classifyPointerSfxTarget(path);
        if (kind === "send") {
            reportPromptSubmitted();
            playSfx("send");
            if (typeof setTimeout === "function") setTimeout(() => syncAgentPulseState(), 80);
        } else if (kind === "ui") {
            playSfx("ui");
        }
    }, { capture: true, passive: true });

    window.addEventListener("agy-sfx-preload", () => {
        preloadSfxProfile("soft");
        preloadSfxProfile("glass");
        preloadSfxProfile("minimal");
    });

    window.addEventListener("agy-sfx-test", (e) => {
        const det = (e && e.detail) || {};
        const prof = (det.profile === "glass" || det.profile === "minimal" || det.profile === "soft")
            ? det.profile
            : exState.sfxProfile;
        preloadSfxProfile(prof);
        // Play exactly ONE clean representative keystroke sample for the selected profile
        playSfx("type", prof, true, { key: "a" });
    });

    window.addEventListener("pagehide", () => {
        clearAgentPulseTimers();
        if (agentPulsePollTimer) { clearInterval(agentPulsePollTimer); agentPulsePollTimer = null; }
        if (typeof stopAudioCaptureNow === "function") stopAudioCaptureNow("idle");
        closeSfxAudio();
    });
}

// ===== Audio-Reactive Glass: Real FFT Capture, Smoothing, Border Pulse & Silence Auto-Pause =====
const AUDIO_SILENCE_PAUSE_MS = 2000;
const AUDIO_BAND_COUNT = 24;
const audioReactive = {
    captureOwnerAllowed: true,
    status: "idle", // "disabled" | "idle" | "paused_hidden" | "loopback_active" | "linux_monitor_active" | "fallback_css"
    stream: null,
    ctx: null,
    source: null,
    analyser: null,
    freqBuf: null,
    rafId: 0,
    silenceRetryTimer: null,
    connecting: false,
    retryAfterTs: 0,
    lastFrameTs: 0,
    lastSoundTs: 0,
    lastError: "",
    rollingPeak: 0.25,
    bands: new Array(AUDIO_BAND_COUNT).fill(0),
    bass: 0,
    energy: 0,
};

function computeClampedAudioBorderAlpha(bass, energy) {
    const raw = 0.08 + Math.max(Number(bass) || 0, (Number(energy) || 0) * 0.7) * 0.32;
    return Math.min(0.45, Math.max(0.0, raw));
}

function computeNormalizedAudioBands(byteArr, sensitivity = 1.0) {
    const count = AUDIO_BAND_COUNT;
    const out = new Array(count).fill(0);
    if (!byteArr || !byteArr.length) {
        return { bands: out, bass: 0, energy: 0, peak: 0, isSilent: true };
    }
    const len = byteArr.length;
    const sens = Math.max(0.2, Math.min(2.5, Number(sensitivity) || 1.0));
    const maxBin = Math.max(count, Math.floor(len * 0.56));
    let rawMax = 0;
    const rawVals = new Array(count).fill(0);
    for (let b = 0; b < count; b++) {
        const f0 = b / count;
        const f1 = (b + 1) / count;
        const i0 = Math.min(len - 1, Math.floor(Math.pow(f0, 1.75) * maxBin));
        const i1 = Math.max(i0 + 1, Math.min(len, Math.ceil(Math.pow(f1, 1.75) * maxBin)));
        let sum = 0;
        let peak = 0;
        let cnt = 0;
        for (let k = i0; k < i1; k++) {
            const v = (Number(byteArr[k]) || 0) / 255;
            sum += v;
            if (v > peak) peak = v;
            cnt++;
        }
        const avg = cnt > 0 ? sum / cnt : 0;
        const level = avg * 0.55 + peak * 0.45;
        const tilt = 0.85 + 0.75 * (count > 1 ? b / (count - 1) : 0);
        const weighted = level * tilt;
        if (weighted > rawMax) rawMax = weighted;
        rawVals[b] = weighted;
    }
    if (rawMax < 0.008) {
        for (let b = 0; b < count; b++) {
            audioReactive.bands[b] = Math.max(0, audioReactive.bands[b] * 0.74);
        }
        audioReactive.bass = Math.max(0, audioReactive.bass * 0.74);
        audioReactive.energy = Math.max(0, audioReactive.energy * 0.74);
        return { bands: audioReactive.bands.slice(), bass: audioReactive.bass, energy: audioReactive.energy, peak: rawMax, isSilent: true };
    }
    audioReactive.rollingPeak = Math.max(0.18, audioReactive.rollingPeak * 0.988, rawMax);
    let bandSum = 0;
    for (let b = 0; b < count; b++) {
        const target = Math.max(0, Math.min(1, (rawVals[b] / audioReactive.rollingPeak) * sens));
        const prev = audioReactive.bands[b] || 0;
        const coeff = target >= prev ? 0.62 : 0.24;
        const nextVal = prev + (target - prev) * coeff;
        audioReactive.bands[b] = nextVal;
        bandSum += nextVal;
    }
    const targetBass = (audioReactive.bands[0] + audioReactive.bands[1] + audioReactive.bands[2]) / 3;
    const targetEnergy = bandSum / count;
    audioReactive.bass = audioReactive.bass + (targetBass - audioReactive.bass) * 0.45;
    audioReactive.energy = audioReactive.energy + (targetEnergy - audioReactive.energy) * 0.4;
    return {
        bands: audioReactive.bands.slice(),
        bass: Math.max(0, Math.min(1, audioReactive.bass)),
        energy: Math.max(0, Math.min(1, audioReactive.energy)),
        peak: rawMax,
        isSilent: false,
    };
}

const lastEqScaleByBar = new WeakMap();
const lastAudioPulseStyleByEl = new WeakMap();
let lastAudioEnergyActiveDispatched = false;

function applyAudioReactiveDomOutputs(frame, isLive) {
    const reduceMotion = document.documentElement?.getAttribute("data-agy-reduce-motion") === "1";
    const bands = frame && Array.isArray(frame.bands) ? frame.bands : audioReactive.bands;
    const bass = Math.max(0, Math.min(1, Number(frame?.bass) || 0));
    const energy = Math.max(0, Math.min(1, Number(frame?.energy) || 0));
    const specLive = Boolean(isLive && !reduceMotion && exState.showPlayer && exState.audioSpectrumEnabled !== false && lastMediaPlaying);
    const cssFallbackOn = Boolean(!specLive && !reduceMotion && exState.showPlayer && exState.audioSpectrumEnabled !== false && lastMediaPlaying && audioReactive.status === "fallback_css");

    const eqEl = document.getElementById("agy-composer-eq");
    if (eqEl && eqEl.classList) {
        if (eqEl.classList.contains("fft-live") !== specLive) eqEl.classList.toggle("fft-live", specLive);
        if (eqEl.classList.contains("css-fallback") !== cssFallbackOn) eqEl.classList.toggle("css-fallback", cssFallbackOn);
        const bars = eqEl.children || [];
        const bLen = bands.length;
        for (let i = 0; i < bars.length; i++) {
            const bar = bars[i];
            if (!bar || !bar.style) continue;
            if (specLive && bLen > 0) {
                const pos = bars.length > 1 ? (i / (bars.length - 1)) * (bLen - 1) : 0;
                const idx0 = Math.floor(pos);
                const idx1 = Math.min(bLen - 1, idx0 + 1);
                const frac = pos - idx0;
                const val = (Number(bands[idx0]) || 0) * (1 - frac) + (Number(bands[idx1]) || 0) * frac;
                const scale = 0.14 + Math.max(0, Math.min(1, val)) * 0.86;
                const nextT = "scaleY(" + scale.toFixed(2) + ")";
                if (lastEqScaleByBar.get(bar) !== nextT) {
                    lastEqScaleByBar.set(bar, nextT);
                    bar.style.transform = nextT;
                }
            } else if (bar.style.transform) {
                lastEqScaleByBar.delete(bar);
                bar.style.transform = "";
            }
        }
    }

    const sideEq = document.getElementById("agy-side-pl-eq");
    if (sideEq && sideEq.classList) {
        if (sideEq.classList.contains("fft-live") !== specLive) sideEq.classList.toggle("fft-live", specLive);
        const sBars = sideEq.children || [];
        for (let i = 0; i < sBars.length; i++) {
            const sb = sBars[i];
            if (!sb || !sb.style) continue;
            if (specLive) {
                const idx = Math.min(bands.length - 1, i * 3 + 1);
                const scale = 0.20 + Math.max(0, Math.min(1, Number(bands[idx]) || 0)) * 0.80;
                const nextT = "scaleY(" + scale.toFixed(2) + ")";
                if (lastEqScaleByBar.get(sb) !== nextT) {
                    lastEqScaleByBar.set(sb, nextT);
                    sb.style.transform = nextT;
                }
            } else if (sb.style.transform) {
                lastEqScaleByBar.delete(sb);
                sb.style.transform = "";
            }
        }
    }

    const pulseOn = Boolean(isLive && !reduceMotion && exState.showPlayer && exState.audioBorderPulseEnabled !== false && lastMediaPlaying && (bass > 0.01 || energy > 0.01));
    const borderAlpha = pulseOn ? computeClampedAudioBorderAlpha(bass, energy).toFixed(2) : "";
    const bassStr = bass.toFixed(2);
    const sidePlayer = document.getElementById("agy-sidebar-player");
    const composers = typeof document.querySelectorAll === "function" ? document.querySelectorAll('.surface-composer') : [];
    const targets = [];
    if (sidePlayer) targets.push(sidePlayer);
    for (let i = 0; i < composers.length; i++) targets.push(composers[i]);
    for (const el of targets) {
        if (!el || (el !== sidePlayer && isProtectedAgyUiNode(el))) continue;
        if (pulseOn) {
            if (el.getAttribute?.("data-agy-audio-pulse") !== "1") el.setAttribute?.("data-agy-audio-pulse", "1");
            const prev = lastAudioPulseStyleByEl.get(el);
            if (!prev || prev.a !== borderAlpha || prev.b !== bassStr) {
                lastAudioPulseStyleByEl.set(el, { a: borderAlpha, b: bassStr });
                el.style?.setProperty?.("--agy-audio-border-alpha", borderAlpha);
                el.style?.setProperty?.("--agy-audio-bass", bassStr);
            }
        } else {
            lastAudioPulseStyleByEl.delete(el);
            if (el.getAttribute?.("data-agy-audio-pulse") !== null) el.removeAttribute?.("data-agy-audio-pulse");
        }
    }

    const activeFlag = Boolean(isLive);
    if (activeFlag || lastAudioEnergyActiveDispatched) {
        lastAudioEnergyActiveDispatched = activeFlag;
        try {
            window.dispatchEvent(new CustomEvent("agy-audio-energy", {
                detail: { active: activeFlag, bass, energy, bands: bands.slice(), status: audioReactive.status },
            }));
        } catch {}
    }
}

function setAudioStatus(nextStatus) {
    if (audioReactive.status === nextStatus) return;
    audioReactive.status = nextStatus;
    try {
        window.dispatchEvent(new CustomEvent("agy-audio-status", { detail: { status: nextStatus } }));
    } catch {}
}

function stopAudioCaptureNow(nextStatus = "idle") {
    if (audioReactive.silenceRetryTimer) {
        clearTimeout(audioReactive.silenceRetryTimer);
        audioReactive.silenceRetryTimer = null;
    }
    if (audioReactive.rafId && typeof cancelAnimationFrame === "function") {
        try { cancelAnimationFrame(audioReactive.rafId); } catch {}
    }
    audioReactive.rafId = 0;
    if (audioReactive.stream) {
        try {
            const tracks = typeof audioReactive.stream.getTracks === "function" ? audioReactive.stream.getTracks() : [];
            for (const tr of tracks) {
                try { tr.stop(); } catch {}
            }
        } catch {}
        audioReactive.stream = null;
    }
    if (audioReactive.source) {
        try { audioReactive.source.disconnect(); } catch {}
        audioReactive.source = null;
    }
    audioReactive.analyser = null;
    audioReactive.freqBuf = null;
    if (audioReactive.ctx) {
        try { audioReactive.ctx.close?.(); } catch {}
        audioReactive.ctx = null;
    }
    audioReactive.bands.fill(0);
    audioReactive.bass = 0;
    audioReactive.energy = 0;
    setAudioStatus(nextStatus);
    applyAudioReactiveDomOutputs({ bands: audioReactive.bands, bass: 0, energy: 0 }, false);
}

function getPerfNow() {
    return (typeof performance !== "undefined" && typeof performance.now === "function")
        ? performance.now()
        : Date.now();
}

function runAudioAnalysisTick(nowMs) {
    audioReactive.rafId = 0;
    if (!audioReactive.analyser || !audioReactive.freqBuf || !canRunLiveAudioCapture()) {
        stopAudioCaptureNow(canRunAudioWanted() ? "paused_hidden" : "idle");
        return;
    }
    const ts = Number.isFinite(nowMs) ? nowMs : getPerfNow();
    if (audioReactive.lastFrameTs && (ts - audioReactive.lastFrameTs) < 28) {
        audioReactive.rafId = requestAnimationFrame(runAudioAnalysisTick);
        return;
    }
    audioReactive.lastFrameTs = ts;
    audioReactive.analyser.getByteFrequencyData(audioReactive.freqBuf);
    const frame = computeNormalizedAudioBands(audioReactive.freqBuf, exState.audioSensitivity);
    if (!frame.isSilent) {
        audioReactive.lastSoundTs = ts;
    } else if (audioReactive.lastSoundTs > 0 && (ts - audioReactive.lastSoundTs) > AUDIO_SILENCE_PAUSE_MS) {
        stopAudioCaptureNow("idle");
        if (canRunLiveAudioCapture()) {
            audioReactive.silenceRetryTimer = setTimeout(() => {
                audioReactive.silenceRetryTimer = null;
                if (canRunLiveAudioCapture() && audioReactive.status === "idle") {
                    syncAudioReactiveState();
                }
            }, 2500);
        }
        return;
    }
    applyAudioReactiveDomOutputs(frame, true);
    if (typeof requestAnimationFrame === "function") {
        audioReactive.rafId = requestAnimationFrame(runAudioAnalysisTick);
    }
}

function canRunAudioWanted() {
    if (!EXT_MEDIA_ENABLED || !exState.showPlayer) return false;
    if (exState.audioSpectrumEnabled === false && exState.audioBorderPulseEnabled === false) return false;
    if (document.documentElement?.getAttribute("data-agy-reduce-motion") === "1") return false;
    return true;
}

function canRunLiveAudioCapture() {
    if (!canRunAudioWanted() || !lastMediaPlaying) return false;
    if (!isTabVisible || !audioReactive.captureOwnerAllowed) return false;
    if (typeof document !== "undefined" && (document.hidden || document.visibilityState === "hidden")) return false;
    return true;
}

async function startWindowsLoopbackCapture() {
    if (audioReactive.connecting || audioReactive.stream) return;
    const hasDisplayMedia = typeof navigator !== "undefined" && navigator && navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === "function";
    if (!hasDisplayMedia) {
        setAudioStatus("fallback_css");
        return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (typeof AudioCtx !== "function") {
        setAudioStatus("fallback_css");
        return;
    }
    if (Date.now() < audioReactive.retryAfterTs) return;
    audioReactive.connecting = true;
    try {
        const stream = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: true });
        if (!stream) {
            setAudioStatus("fallback_css");
            return;
        }
        const vidTracks = typeof stream.getVideoTracks === "function" ? stream.getVideoTracks() : [];
        for (const vt of vidTracks) {
            try { vt.stop(); } catch {}
        }
        const audTracks = typeof stream.getAudioTracks === "function" ? stream.getAudioTracks() : [];
        if (!audTracks.length || !canRunLiveAudioCapture() || extrasBootDisposed) {
            const allTr = typeof stream.getTracks === "function" ? stream.getTracks() : [];
            for (const tr of allTr) { try { tr.stop(); } catch {} }
            setAudioStatus(canRunLiveAudioCapture() && !extrasBootDisposed ? "fallback_css" : "paused_hidden");
            return;
        }
        const ctx = new AudioCtx();
        if (ctx.state === "suspended" && typeof ctx.resume === "function") {
            try { await ctx.resume(); } catch {}
        }
        if (!canRunLiveAudioCapture() || extrasBootDisposed) {
            try { ctx.close?.(); } catch {}
            const allTr = typeof stream.getTracks === "function" ? stream.getTracks() : [];
            for (const tr of allTr) { try { tr.stop(); } catch {} }
            setAudioStatus("paused_hidden");
            return;
        }
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        analyser.smoothingTimeConstant = 0.62;
        src.connect(analyser);
        audioReactive.stream = stream;
        audioReactive.ctx = ctx;
        audioReactive.source = src;
        audioReactive.analyser = analyser;
        audioReactive.freqBuf = new Uint8Array(analyser.frequencyBinCount);
        audioReactive.lastFrameTs = 0;
        audioReactive.lastSoundTs = getPerfNow();
        audioReactive.lastError = "";
        setAudioStatus("loopback_active");
        if (typeof requestAnimationFrame === "function" && !audioReactive.rafId) {
            audioReactive.rafId = requestAnimationFrame(runAudioAnalysisTick);
        }
    } catch (err) {
        audioReactive.lastError = String((err && err.name ? err.name + ": " : "") + (err && err.message ? err.message : err || "capture_error"));
        audioReactive.retryAfterTs = Date.now() + 5000;
        setAudioStatus("fallback_css");
        applyAudioReactiveDomOutputs({ bands: audioReactive.bands, bass: 0, energy: 0 }, false);
    } finally {
        audioReactive.connecting = false;
    }
}

function isHostWindowFocused() {
    if (typeof window !== "undefined" && window.__agyHostFocusSync) {
        return window.__agyHostWindowFocused !== false;
    }
    return typeof document === "undefined" || document.documentElement?.dataset?.agyWindowBlurred !== "1";
}

function syncAudioReactiveState() {
    if (!canRunAudioWanted()) {
        stopAudioCaptureNow("disabled");
        return;
    }
    if (!lastMediaPlaying) {
        stopAudioCaptureNow("idle");
        return;
    }
    if (!isTabVisible || !audioReactive.captureOwnerAllowed || !isHostWindowFocused() || (typeof document !== "undefined" && (document.hidden || document.visibilityState === "hidden"))) {
        stopAudioCaptureNow("paused_hidden");
        return;
    }
    const hasDisplayMedia = typeof navigator !== "undefined" && navigator && navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === "function";
    if (hasDisplayMedia && (typeof window.AudioContext === "function" || typeof window.webkitAudioContext === "function")) {
        if (!audioReactive.stream && !audioReactive.connecting) {
            void startWindowsLoopbackCapture();
        }
    } else if (audioReactive.status !== "linux_monitor_active") {
        setAudioStatus("fallback_css");
    }
}

window.addEventListener("agy-audio-capture-owner", (e) => {
    audioReactive.captureOwnerAllowed = Boolean(e?.detail?.allowed);
    syncAudioReactiveState();
});
const onAudioVisibilityChange = () => syncAudioReactiveState();
if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
    document.addEventListener("visibilitychange", onAudioVisibilityChange);
}
window.addEventListener("agy-tab-visibility", () => syncAudioReactiveState());
window.addEventListener("agy-host-focus", (e) => {
    const focused = Boolean(e && e.detail && e.detail.focused);
    if (e && e.detail && e.detail.source === "host") {
        window.__agyHostFocusSync = true;
        window.__agyHostWindowFocused = focused;
    }
    syncAudioReactiveState();
    if (focused && isTabVisible && !(typeof document !== "undefined" && document.hidden) && typeof syncAgentPulseState === "function") {
        syncAgentPulseState();
    }
});
window.addEventListener("agy-visual-vars-applied", () => syncAudioReactiveState());

window.__agyExtrasApi = {
    getState: () => Object.assign({}, exState),
    getAgentPulseState: () => agentPulseState,
    detectLiveAgentState,
    isNodeVisibleQuick,
    syncAgentPulseState,
    syncComposerActionSpacing,
    getAudioStatus: () => ({
        status: audioReactive.status,
        bass: audioReactive.bass,
        energy: audioReactive.energy,
        captureOwnerAllowed: audioReactive.captureOwnerAllowed,
        hasStream: Boolean(audioReactive.stream),
        lastError: audioReactive.lastError,
        bands: audioReactive.bands.slice(),
    }),
    syncAudioReactiveState,
    runAudioAnalysisTick,
    stopAudioCaptureNow,
    processAudioFrameForTest: (bytes, opts = {}) => {
        const frame = computeNormalizedAudioBands(bytes, opts.sensitivity ?? exState.audioSensitivity);
        if (typeof opts.fakeElapsedSilenceMs === "number" && opts.fakeElapsedSilenceMs > AUDIO_SILENCE_PAUSE_MS && frame.isSilent) {
            stopAudioCaptureNow("idle");
            return { ...frame, autoPaused: true, borderAlpha: 0 };
        }
        if (opts.applyDom !== false) applyAudioReactiveDomOutputs(frame, !frame.isSilent);
        return {
            ...frame,
            autoPaused: false,
            borderAlpha: computeClampedAudioBorderAlpha(frame.bass, frame.energy),
        };
    },
    onLinuxSpectrumFrame: (snap) => {
        if (!snap || !canRunLiveAudioCapture() || !isHostWindowFocused() || audioReactive.stream) return;
        if (!snap.active) {
            stopAudioCaptureNow("idle");
            return;
        }
        setAudioStatus("linux_monitor_active");
        const bands = Array.isArray(snap.bands) ? snap.bands.slice(0, AUDIO_BAND_COUNT) : audioReactive.bands;
        while (bands.length < AUDIO_BAND_COUNT) bands.push(0);
        const sens = Math.max(0.2, Math.min(2.5, Number(exState.audioSensitivity) || 1.0));
        audioReactive.bands = bands.map((v) => Math.max(0, Math.min(1, Number(v) * sens)));
        audioReactive.bass = Math.max(0, Math.min(1, Number(snap.bass || 0) * sens));
        audioReactive.energy = Math.max(0, Math.min(1, Number(snap.energy || 0) * sens));
        applyAudioReactiveDomOutputs({ bands: audioReactive.bands, bass: audioReactive.bass, energy: audioReactive.energy }, true);
    },
    playSfx,
    getSfxStats: () => ({
        total: sfxStats.total,
        byKind: Object.assign({}, sfxStats.byKind),
        lastKind: sfxStats.lastKind,
        lastProfile: sfxStats.lastProfile,
    }),
    resetSfxStats: () => {
        sfxStats.total = 0;
        sfxStats.lastKind = "";
        sfxStats.lastProfile = "";
        for (const k of Object.keys(sfxStats.byKind)) sfxStats.byKind[k] = 0;
    },
};

let extrasBootDisposed = false;
let sidebarSyncIntervalTimer = null;

function bootExtrasRuntime() {
    if (_extrasRuntimeBooted) return;
    _extrasRuntimeBooted = true;
    extrasBootDisposed = false;
    attachSfxAndPulseListeners();
    if (HAS_INITIAL_ACCOUNTS && typeof refreshPrivacyForKnownNames === "function") {
        try { refreshPrivacyForKnownNames(); } catch {}
    }
    let deferredBootExtrasTimer = null;
    const hydrateExtrasFromServer = () => {
        if (extrasBootDisposed) return;
        fetchAccountsList();
        apiFetch("/extras/config")
            .then((r) => r.json())
            .then((disk) => {
                if (extrasBootDisposed || !disk || typeof disk !== "object") return;
                if (typeof disk.showContextPercent === "boolean") exState.showContextPercent = disk.showContextPercent;
                applySavedObject(disk);
                if (window.__agyI18n) window.__agyI18n.setLang(exState.lang);
                syncAllPopoverOpenModes();
                if (typeof applyLyricsPrefs === "function") applyLyricsPrefs();
                applyExtrasVisibility();
                if (EXT_CONTEXT_ENABLED) updateContextRingUi();
                if (typeof updateProgressUi === "function") updateProgressUi(true);
                refreshAllCustomLabels();
                syncOnboardingAcceptedFlag();
                handleRepeatedOnboardingModal();
                syncAgentPulseState(true);
                if (exState.sfxEnabled) preloadSfxProfile(exState.sfxProfile);
                notifyExtrasSynced();
            })
            .catch(() => {});
    };
    if (HAS_INITIAL_DISK_CONFIG && (HAS_INITIAL_ACCOUNTS || !EXT_ACCOUNTS_ENABLED) && typeof setTimeout === "function") {
        // Already hydrated synchronously from __AGY_EXTRAS_BOOT__ — defer redundant verification fetches past cold-start reveal!
        deferredBootExtrasTimer = setTimeout(() => {
            deferredBootExtrasTimer = null;
            hydrateExtrasFromServer();
        }, 1200);
    } else {
        hydrateExtrasFromServer();
    }

    // Live cross-tab sync for extras settings & accounts via shared SSE
    try {
        const exEs = window.__agySharedEventSource || (window.__agySharedEventSource = new EventSource(withToken(BASE_URL + "/events")));
        exEs.addEventListener("extras", (ev) => {
            try {
                if (Date.now() - (window.__agyLastExtrasSaveTs || 0) < 450) return;
                const disk = JSON.parse(ev.data);
                if (!disk || typeof disk !== "object") return;
                if (typeof disk.showContextPercent === "boolean") exState.showContextPercent = disk.showContextPercent;
                applySavedObject(disk);
                const nextSig = computeExtrasSig(exState);
                if (nextSig === lastAppliedExtrasSig) return;
                lastAppliedExtrasSig = nextSig;
                try { localStorage.setItem(EX_KEY, JSON.stringify(exState)); } catch {}
                if (window.__agyI18n) window.__agyI18n.setLang(exState.lang);
                syncAllPopoverOpenModes();
                if (typeof applyLyricsPrefs === "function") applyLyricsPrefs();
                applyExtrasVisibility();
                if (EXT_CONTEXT_ENABLED) updateContextRingUi();
                if (typeof updateProgressUi === "function") updateProgressUi(true);
                refreshAllCustomLabels();
                syncOnboardingAcceptedFlag();
                handleRepeatedOnboardingModal();
                syncAgentPulseState(true);
                notifyExtrasSynced();
            } catch {}
        });
        if (EXT_ACCOUNTS_ENABLED) {
            exEs.addEventListener("accounts", (ev) => {
                try {
                    const snap = JSON.parse(ev.data);
                    if (snap && Array.isArray(snap.accounts)) {
                        accountsList = snap.accounts;
                        if (!isTabVisible || (typeof document !== "undefined" && document.hidden)) {
                            deferredAccountsUiSync = true;
                            return;
                        }
                        deferredAccountsUiSync = false;
                        if (typeof refreshPrivacyForKnownNames === "function") refreshPrivacyForKnownNames();
                        updateAccountButtonUi();
                        renderAccountsMenu();
                        if (ideVaultState.open && ideVaultState.tab !== "rules") {
                            void loadIdeVaultData({ background: true });
                        }
                    }
                } catch {}
            });
        }
        if (EXT_MEDIA_ENABLED) {
            exEs.addEventListener("media", (ev) => {
                try {
                    const data = JSON.parse(ev.data);
                    if (data && typeof data === "object" && typeof onMediaSseEvent === "function") {
                        onMediaSseEvent(data);
                    }
                } catch {}
            });
            exEs.addEventListener("media-ui", (ev) => {
                try {
                    const msg = JSON.parse(ev.data);
                    if (msg && typeof msg === "object" && typeof onMediaUiSseEvent === "function") {
                        onMediaUiSseEvent(msg);
                    }
                } catch {}
            });
            exEs.addEventListener("media-spectrum", (ev) => {
                if (!isTabVisible || (typeof document !== "undefined" && document.hidden)) return;
                try {
                    const snap = JSON.parse(ev.data);
                    window.__agyExtrasApi?.onLinuxSpectrumFrame?.(snap);
                } catch {}
            });
        }
        let fallbackTipEl = null;
        let fallbackTipTimer = null;
        let fallbackTipActiveEl = null;
        const hideFallbackTip = () => {
            clearTimeout(fallbackTipTimer);
            fallbackTipTimer = null;
            fallbackTipActiveEl = null;
            if (fallbackTipEl) {
                fallbackTipEl.style.opacity = "0";
                fallbackTipEl.style.visibility = "hidden";
            }
        };
        const ensureFallbackTipEl = () => {
            if (fallbackTipEl && fallbackTipEl.isConnected) return fallbackTipEl;
            const el = document.createElement("div");
            el.id = "agy-fallback-tooltip";
            el.setAttribute("role", "tooltip");
            el.style.cssText = [
                "position:fixed", "z-index:2147483647", "pointer-events:none",
                "opacity:0", "transition:opacity 0.12s ease", "visibility:hidden",
                "padding:5px 9px", "max-width:min(320px,85vw)", "line-height:1.35",
                "border-radius:var(--agy-radius-sm,7px)",
                "background:var(--agy-extras-surface-popover,rgba(var(--agy-tint-rgb,14,17,24),var(--agy-surface-modal-alpha,0.92)))",
                "border:1px solid var(--agy-extras-border-strong,rgba(255,255,255,0.20))",
                "box-shadow:var(--agy-extras-shadow-panel,0 10px 28px rgba(0,0,0,0.52))",
                "color:var(--agy-extras-text-primary,#f1f5f9)",
                "font-family:var(--agy-ui-font,'Segoe UI Variable','Segoe UI',system-ui,sans-serif)",
                "font-size:calc(var(--agy-base-font-size,14px) * 0.84)",
                "font-weight:500", "white-space:normal", "word-break:break-word",
            ].join(";");
            (document.body || document.documentElement)?.appendChild(el);
            fallbackTipEl = el;
            return el;
        };
        const showFallbackTabTooltip = (msg) => {
            if (!isTabVisible || document.hidden || !msg || !msg.show || !msg.text) {
                hideFallbackTip();
                return;
            }
            const el = ensureFallbackTipEl();
            const txt = String(msg.text).trim();
            if (el.textContent !== txt) el.textContent = txt;
            const tr = el.getBoundingClientRect ? el.getBoundingClientRect() : { width: 120, height: 24 };
            const anchorX = Number(msg.anchorCenterX) || 0;
            const vw = Number(window.innerWidth) || 1280;
            const left = Math.max(8, Math.min(vw - (tr.width || 120) - 8, anchorX - (tr.width || 120) / 2));
            el.style.left = Math.round(left) + "px";
            el.style.top = "6px";
            el.style.visibility = "visible";
            el.style.opacity = "1";
        };
        if (!EXT_MEDIA_ENABLED) {
            const OWN_FALLBACK_ROOTS = new Set([
                "agy-accounts-side-btn",
                "agy-skills-side-btn",
                "agy-style-side-btn",
                "agy-acc-menu",
                "agy-vault-modal",
                "agy-ctx-ring",
                "agy-ctx-pop",
            ]);
            const findOwnTipEl = (start) => {
                let n = start;
                let inside = false;
                let p = start;
                while (p && p.nodeType === 1) {
                    if (p.id && OWN_FALLBACK_ROOTS.has(p.id)) { inside = true; break; }
                    p = p.parentElement;
                }
                if (!inside) return null;
                while (n && n.nodeType === 1) {
                    const nt = n.getAttribute("title");
                    if (nt) { n.setAttribute("data-agy-tip", nt); n.removeAttribute("title"); return n; }
                    if (n.getAttribute("data-agy-tip")) return n;
                    n = n.parentElement;
                }
                return null;
            };
            document.addEventListener("pointerover", (e) => {
                if (typeof window.__agyHandleTabTooltip === "function") return;
                const target = findOwnTipEl(e.target);
                if (!target) { if (fallbackTipActiveEl) hideFallbackTip(); return; }
                if (target === fallbackTipActiveEl) return;
                hideFallbackTip();
                fallbackTipActiveEl = target;
                fallbackTipTimer = setTimeout(() => {
                    if (!target || !target.isConnected) { hideFallbackTip(); return; }
                    const txt = (target.getAttribute("data-agy-tip") || "").trim();
                    if (!txt) { hideFallbackTip(); return; }
                    const el = ensureFallbackTipEl();
                    const r = target.getBoundingClientRect();
                    if (el.textContent !== txt) el.textContent = txt;
                    const tr = el.getBoundingClientRect();
                    const left = Math.max(8, Math.min((Number(window.innerWidth) || 1280) - tr.width - 8, r.left + (r.width - tr.width) / 2));
                    let top = r.bottom + 7;
                    if (top + tr.height > (Number(window.innerHeight) || 800) - 8) top = Math.max(8, r.top - tr.height - 7);
                    el.style.left = Math.round(left) + "px";
                    el.style.top = Math.round(top) + "px";
                    el.style.visibility = "visible";
                    el.style.opacity = "1";
                }, 240);
            }, true);
            document.addEventListener("pointerout", (e) => {
                if (!fallbackTipActiveEl) return;
                if (e.relatedTarget && fallbackTipActiveEl.contains && fallbackTipActiveEl.contains(e.relatedTarget)) return;
                hideFallbackTip();
            }, true);
            document.addEventListener("pointerdown", hideFallbackTip, true);
            window.addEventListener("blur", hideFallbackTip);
            window.addEventListener("keydown", hideFallbackTip, true);
        }
        exEs.addEventListener("tab-tooltip", (ev) => {
            try {
                const msg = JSON.parse(ev.data);
                if (typeof window.__agyHandleTabTooltip === "function") {
                    window.__agyHandleTabTooltip(msg);
                } else {
                    showFallbackTabTooltip(msg);
                }
            } catch {}
        });
        if (!window.__agySsePagehideHooked) {
            window.__agySsePagehideHooked = true;
            window.addEventListener("pagehide", () => {
                try { window.__agySharedEventSource?.close?.(); } catch {}
                window.__agySharedEventSource = null;
            });
        }
    } catch {}

    window.addEventListener("agy-tab-visibility", (e) => {
        isTabVisible = Boolean(e.detail?.visible);
        if (typeof syncMediaTimers === "function") syncMediaTimers();
        if (isTabVisible) {
            if (deferredAccountsUiSync) {
                deferredAccountsUiSync = false;
                if (typeof refreshPrivacyForKnownNames === "function") refreshPrivacyForKnownNames();
                updateAccountButtonUi();
                renderAccountsMenu();
                if (ideVaultState.open && ideVaultState.tab !== "rules") {
                    void loadIdeVaultData({ background: true });
                }
            }
            injectSidebarAndContextWidgets();
            handleRepeatedOnboardingModal();
            syncAgentPulseState(true);
            if (EXT_MEDIA_ENABLED && typeof refreshMedia === "function") refreshMedia(false);
        }
    });

    // Instant reactive DOM mount for sidebar + context ring + onboarding dismissal (zero lag)
    let mountRaf = 0;
    let isSyncingMount = false;
    let domMountObserver = null;
    let pendingOnboardingCheck = false;
    const isOwnExtrasNode = (n) => {
        if (!n || n.nodeType !== 1) return false;
        const id = n.id || "";
        if (id.startsWith("agy-")) return true;
        if (n.closest && n.closest("#agy-extras-shadow-host, #agy-wp-shadow-host, #agy-ctx-pop, #agy-acc-side-popover, #agy-composer-media-stage, #agy-composer-eq, #agy-composer-lyrics, #agy-sidebar-player, #agy-ctx-ring")) return true;
        return false;
    };
    const DIFF_VIEWER_ROOT_SEL = '.file-viewer-root, .diff-view-mode-detail, .monaco-diff-editor, .monaco-editor, [data-file-uri]';
    const isDialogCandidateNode = (n) => {
        if (!n || n.nodeType !== 1) return false;
        if (n.matches && n.matches('[role="dialog"], [aria-modal="true"], .fixed, [data-testid="post-onboarding-terms-body"]')) return true;
        if (n.matches && n.matches(DIFF_VIEWER_ROOT_SEL)) return false;
        if (!n.children || n.children.length === 0) return false;
        if (n.querySelector && n.querySelector('[role="dialog"], [aria-modal="true"], .fixed, [data-testid="post-onboarding-terms-body"]')) return true;
        return false;
    };
    let lastAgentMountSyncTs = 0;
    let pendingAgentSyncFromMount = false;
    const isAgentControlNode = (n) => {
        if (!n || n.nodeType !== 1) return false;
        if (typeof n.matches === "function" && n.matches('.surface-composer, button, [data-testid*="cancel"], [data-testid*="approve"], [data-testid*="stop"]')) return true;
        if (typeof n.matches === "function" && n.matches(DIFF_VIEWER_ROOT_SEL)) return false;
        if (!n.children || n.children.length === 0) return false;
        if (typeof n.querySelector === "function" && n.querySelector('button[data-testid="input-cancel-button"], button[data-testid^="approve-"], .surface-composer')) return true;
        return false;
    };
    const HIGH_CHURN_AND_OWN_CLOSEST_SEL = '#agy-extras-shadow-host, #agy-wp-shadow-host, #agy-ctx-pop, #agy-acc-side-popover, #agy-composer-media-stage, #agy-composer-eq, #agy-composer-lyrics, #agy-sidebar-player, #agy-ctx-ring, #agy-wallpaper-layer, [data-testid="conversation-list-sidebar"], .monaco-editor, .monaco-diff-editor, .cm-editor, .xterm, .view-lines, .view-line, .line-content, .code-line, [data-diff-type], [data-testid="diff-gutter-strip"], [data-testid="code-gutter-diff"]';
    const isHighChurnExternalIgnore = (n) => {
        if (!n || n.nodeType !== 1) return false;
        const id = n.id || "";
        if (id.startsWith("agy-")) return true;
        if (typeof n.closest === "function" && n.closest(HIGH_CHURN_AND_OWN_CLOSEST_SEL)) return true;
        return false;
    };
    const scheduleMountCheck = (mutations) => {
        if (isSyncingMount) return;
        const tabHiddenNow = !isTabVisible || (typeof document !== "undefined" && document.hidden);
        if (tabHiddenNow) {
            // Even on background-restored hidden tabs, auto-dismiss the repeated telemetry/onboarding modal
            // immediately before the tab is ever shown (eliminates 1-3 frame onboarding modal flash on first switch!)
            if (isOnboardingAccepted() && Array.isArray(mutations) && mutations.length > 0) {
                for (let mIdx = 0; mIdx < mutations.length; mIdx++) {
                    const added = mutations[mIdx]?.addedNodes;
                    if (!added || !added.length) continue;
                    for (let i = 0; i < added.length; i++) {
                        if (isDialogCandidateNode(added[i])) {
                            handleRepeatedOnboardingModal();
                            return;
                        }
                    }
                }
            }
            return;
        }
        if (Array.isArray(mutations) && mutations.length > 0) {
            let hasExternal = false;
            for (let mIdx = 0; mIdx < mutations.length; mIdx++) {
                const m = mutations[mIdx];
                if (isHighChurnExternalIgnore(m.target)) continue;
                const scopeClosest = (m.target && m.target.nodeType === 1 && typeof m.target.closest === "function")
                    ? m.target.closest(".surface-composer, [data-main-content-body]")
                    : null;
                const inComposer = Boolean(scopeClosest && typeof scopeClosest.matches === "function" && scopeClosest.matches(".surface-composer"));
                const inChatStream = Boolean(scopeClosest && !inComposer);
                if (inChatStream) contextDomTextDirty = true;
                let hasRelevantInChat = !inChatStream;
                const added = m.addedNodes;
                if (added && added.length) {
                    for (let i = 0; i < added.length; i++) {
                        const n = added[i];
                        if (!n || n.nodeType !== 1) continue;
                        if (isHighChurnExternalIgnore(n)) continue;
                        if (!inChatStream && !pendingOnboardingCheck && isDialogCandidateNode(n)) {
                            pendingOnboardingCheck = true;
                            hasRelevantInChat = true;
                        }
                        if (!pendingAgentSyncFromMount && isAgentControlNode(n)) {
                            pendingAgentSyncFromMount = true;
                            agentPulseDomDirty = true;
                            hasRelevantInChat = true;
                        }
                    }
                }
                const removed = m.removedNodes;
                if (!pendingAgentSyncFromMount && removed && removed.length) {
                    for (let i = 0; i < removed.length; i++) {
                        if (removed[i] && removed[i].nodeType === 1 && isAgentControlNode(removed[i])) {
                            pendingAgentSyncFromMount = true;
                            agentPulseDomDirty = true;
                            hasRelevantInChat = true;
                            break;
                        }
                    }
                }
                if (hasRelevantInChat) {
                    hasExternal = true;
                    agentPulseDomDirty = true;
                }
            }
            if (!hasExternal) return;
        } else {
            pendingAgentSyncFromMount = true;
        }
        if (mountRaf) return;
        const runMount = () => {
            mountRaf = 0;
            const checkOnboarding = pendingOnboardingCheck;
            const urgentAgentSync = pendingAgentSyncFromMount;
            pendingOnboardingCheck = false;
            pendingAgentSyncFromMount = false;
            const styleEl = document.getElementById("agy-style-side-btn");
            const accEl = document.getElementById("agy-accounts-side-btn");
            const skillsEl = document.getElementById("agy-skills-side-btn");
            const ringEl = document.getElementById("agy-ctx-ring");
            const needSide = (EXT_WP_ENABLED && (!styleEl || !styleEl.isConnected)) || (EXT_ACCOUNTS_ENABLED && (!accEl || !accEl.isConnected || !skillsEl || !skillsEl.isConnected));
            const needRing = EXT_CONTEXT_ENABLED && (
                !ringEl ||
                !ringEl.isConnected ||
                (exState.showContextRing && !ringEl.nextElementSibling)
            );
            const wantEq = EXT_MEDIA_ENABLED && exState.showPlayer && (exState.eqPosition || "composer") === "composer";
            const eqEl = document.getElementById("agy-composer-eq");
            const needEq = wantEq && !eqEl;
            const staleEq = !wantEq && Boolean(eqEl);
            const wantSidePlayer = EXT_MEDIA_ENABLED && typeof resolveEffectivePlayerPlacement === "function" && resolveEffectivePlayerPlacement() === "sidebar";
            const sidePlayerEl = document.getElementById("agy-sidebar-player");
            const needSidePlayer = wantSidePlayer && (!sidePlayerEl || !sidePlayerEl.isConnected);
            const wantCompLy = EXT_MEDIA_ENABLED && exState.showPlayer && exState.lyricsBarMode === "composer";
            const compLyEl = document.getElementById("agy-composer-lyrics");
            const needCompLy = wantCompLy && (!compLyEl || !compLyEl.isConnected);
            isSyncingMount = true;
            try {
                if (needSide || needRing || needEq || needSidePlayer || needCompLy) injectSidebarAndContextWidgets();
                else if (wantEq || staleEq) mountAndSyncComposerEq();
                if (checkOnboarding) handleRepeatedOnboardingModal();
                const nowTs = Date.now();
                if (urgentAgentSync || (nowTs - lastAgentMountSyncTs >= 300)) {
                    lastAgentMountSyncTs = nowTs;
                    syncAgentPulseState();
                }
            } finally {
                if (domMountObserver) {
                    try { domMountObserver.takeRecords(); } catch {}
                }
                isSyncingMount = false;
            }
        };
        if (typeof requestAnimationFrame === "function") mountRaf = requestAnimationFrame(runMount);
        else runMount();
    };
    const obsRoot = document.body || document.getElementById("root");
    if (obsRoot) {
        domMountObserver = new MutationObserver(scheduleMountCheck);
        domMountObserver.observe(obsRoot, { childList: true, subtree: true });
    }
    applyExtrasVisibility();
    injectSidebarAndContextWidgets();
    syncOnboardingAcceptedFlag();
    handleRepeatedOnboardingModal();
    if (typeof window !== "undefined") {
        window.__agyDismissOnboardingIfNeeded = handleRepeatedOnboardingModal;
    }
    syncAgentPulseState(true);
    const syncWidgetsNow = () => {
        if (extrasBootDisposed) return;
        try { applyExtrasVisibility(); } catch {}
        try { injectSidebarAndContextWidgets(); } catch {}
        try { if (EXT_ACCOUNTS_ENABLED) updateAccountButtonUi(); } catch {}
        try { if (EXT_CONTEXT_ENABLED) updateContextRingUi(); } catch {}
        try { if (typeof syncPlayerPlacement === "function") syncPlayerPlacement(); } catch {}
        try { syncAgentPulseState(true); } catch {}
    };
    window.__agySyncWidgetsNow = syncWidgetsNow;
    // Fast post-boot convergence for Context Ring so it catches Redux/Fiber token hydration within ~150-450ms instead of waiting 2.5s at 0%
    const ctxConvergeTimers = [];
    if (EXT_CONTEXT_ENABLED && typeof setTimeout === "function") {
        for (const delayMs of [150, 450, 1000]) {
            const tId = setTimeout(() => {
                if (extrasBootDisposed || !isTabVisible || document.hidden) return;
                try {
                    const ringEl = document.getElementById("agy-ctx-ring");
                    if (ringEl && ringEl.isConnected) updateContextRingUi();
                } catch {}
            }, delayMs);
            ctxConvergeTimers.push(tId);
        }
    }
    let lastPeriodicUserSyncTs = 0;
    if (EXT_ACCOUNTS_ENABLED && typeof setTimeout === "function") {
        for (const delayMs of [250, 900]) {
            const uId = setTimeout(() => {
                if (extrasBootDisposed || !isTabVisible || document.hidden || lastSyncedUserKey) return;
                syncRealUserToServer();
            }, delayMs);
            ctxConvergeTimers.push(uId);
        }
    }
    agentPulsePollTimer = setInterval(() => {
        if (exState.agentPulse === false || !isTabVisible || !isHostWindowFocused() || document.hidden || document.visibilityState === "hidden") return;
        const nowTs = Date.now();
        if (agentPulseState === "idle" && !agentPulseDomDirty) {
            const quickStore = detectLiveAgentStateFromStore("", cachedCascadeAnchorEl);
            if (!quickStore.state || quickStore.state === "idle") return;
        }
        agentPulseDomDirty = false;
        lastFullAgentPollTs = nowTs;
        lastAgentMountSyncTs = nowTs;
        syncAgentPulseState();
    }, 800);
    if (sidebarSyncIntervalTimer) {
        try { clearInterval(sidebarSyncIntervalTimer); } catch {}
    }
    sidebarSyncIntervalTimer = setInterval(() => {
        if (!isTabVisible || !isHostWindowFocused() || document.hidden || document.visibilityState === "hidden") return;
        const nowTs = Date.now();
        if (EXT_ACCOUNTS_ENABLED && (!lastSyncedUserKey || (nowTs - lastPeriodicUserSyncTs) >= 15000)) {
            lastPeriodicUserSyncTs = nowTs;
            syncRealUserToServer();
        }
        const styleEl = document.getElementById("agy-style-side-btn");
        const accEl = document.getElementById("agy-accounts-side-btn");
        const skillsEl = document.getElementById("agy-skills-side-btn");
        const ringEl = document.getElementById("agy-ctx-ring");
        const needAny =
            (EXT_WP_ENABLED && (!styleEl || !styleEl.isConnected)) ||
            (EXT_ACCOUNTS_ENABLED && (!accEl || !accEl.isConnected || !skillsEl || !skillsEl.isConnected)) ||
            (EXT_CONTEXT_ENABLED && (!ringEl || !ringEl.isConnected));
        if (needAny) injectSidebarAndContextWidgets();
        else if (EXT_CONTEXT_ENABLED && exState.showContextRing && ringEl && ringEl.isConnected) updateContextRingUi();
    }, 2500);
    window.addEventListener("pagehide", () => {
        extrasBootDisposed = true;
        if (deferredBootExtrasTimer) {
            try { clearTimeout(deferredBootExtrasTimer); } catch {}
            deferredBootExtrasTimer = null;
        }
        for (const tId of ctxConvergeTimers) {
            try { clearTimeout(tId); } catch {}
        }
        ctxConvergeTimers.length = 0;
        if (window.__agySyncWidgetsNow === syncWidgetsNow) {
            try { delete window.__agySyncWidgetsNow; } catch { window.__agySyncWidgetsNow = null; }
        }
        if (typeof document !== "undefined" && typeof document.removeEventListener === "function") {
            try { document.removeEventListener("visibilitychange", onAudioVisibilityChange); } catch {}
        }
        if (mountRaf && typeof cancelAnimationFrame === "function") {
            try { cancelAnimationFrame(mountRaf); } catch {}
            mountRaf = 0;
        }
        if (domMountObserver) {
            try { domMountObserver.disconnect(); } catch {}
            domMountObserver = null;
        }
        if (sidebarResizeObserver) {
            try { sidebarResizeObserver.disconnect(); } catch {}
            sidebarResizeObserver = null;
        }
        if (composerStageRo) {
            try { composerStageRo.disconnect(); } catch {}
            composerStageRo = null;
        }
        if (agentPulsePollTimer) {
            try { clearInterval(agentPulsePollTimer); } catch {}
            agentPulsePollTimer = null;
        }
        if (sidebarSyncIntervalTimer) {
            try { clearInterval(sidebarSyncIntervalTimer); } catch {}
            sidebarSyncIntervalTimer = null;
        }
        clearTimeout(switchOverlayTimer);
        clearAllCtxMotionTimers();
    });
}
