// Theme visual runtime, custom font loader, WCAG code syntax adapter & __agyThemeApi
const __wpBoot = (typeof window !== "undefined" && window.__AGY_WP_BOOT__) || globalThis.__AGY_WP_BOOT__ || {};
    const INITIAL_PRIVACY = Boolean(__wpBoot.initialPrivacy);
const INITIAL_PRIVACY_REVEAL = __wpBoot.initialPrivacyReveal || "modifier";
const INITIAL_PRIVACY_STYLE = __wpBoot.initialPrivacyStyle || "blur";
const INITIAL_PRIVACY_PATHS = __wpBoot.initialPrivacyPaths !== false;
const INITIAL_THEME_MODE = __wpBoot.initialThemeMode || "dark";
const INITIAL_UI_CONTRAST = __wpBoot.initialUiContrast || "default";
const INITIAL_NO_BLUR = Boolean(__wpBoot.initialNoBlur);
const INITIAL_BG_MODE = (__wpBoot.initialBgMode === "shader" || __wpBoot.initialBgMode === "solid" || __wpBoot.initialBgMode === "wallpaper")
    ? __wpBoot.initialBgMode
    : (__wpBoot.initialWallpaperEnabled === false ? "solid" : "wallpaper");
const INITIAL_WALLPAPER_ENABLED = INITIAL_BG_MODE !== "solid";
const INITIAL_TAB_VISIBLE = __wpBoot.initialTabVisible !== false;
const INITIAL_CUSTOM_FONTS = Array.isArray(__wpBoot.initialCustomFonts) ? __wpBoot.initialCustomFonts : [];
const INITIAL_CONFIG = __wpBoot.initialConfig || {};
if (window.__agyWallpaperInitialized) return;
window.__agyWallpaperInitialized = true;
if (document.documentElement) {
    const initMode = INITIAL_THEME_MODE === "light" ? "light" : "dark";
    if (!document.documentElement.dataset.agyBoot) document.documentElement.dataset.agyBoot = "pending";
    document.documentElement.dataset.agyPrivacy = INITIAL_PRIVACY ? "1" : "0";
    document.documentElement.dataset.agyPrivacyReveal = INITIAL_PRIVACY_REVEAL;
    document.documentElement.dataset.agyPrivacyStyle = INITIAL_PRIVACY_STYLE;
    document.documentElement.dataset.agyPrivacyPaths = INITIAL_PRIVACY_PATHS ? "1" : "0";
    document.documentElement.dataset.agyThemeMode = initMode;
    document.documentElement.dataset.agySurface = initMode;
    document.documentElement.dataset.agyContrast = INITIAL_UI_CONTRAST === "high" ? "high" : "default";
    document.documentElement.dataset.agyBgMode = INITIAL_BG_MODE;
    if (INITIAL_NO_BLUR) document.documentElement.dataset.agyNoBlur = "1";
    if (INITIAL_BG_MODE === "solid") document.documentElement.dataset.agyPlainBg = "1";
    if (INITIAL_CONFIG.reduceMotion) document.documentElement.dataset.agyReduceMotion = "1";
    if (INITIAL_CONFIG.showTopTabBar === false) document.documentElement.dataset.agyNoTopbar = "1";
    if (!INITIAL_TAB_VISIBLE) document.documentElement.dataset.agyTabHidden = "1";
}

const BASE_THEME = __wpBoot.baseTheme || {};
const INITIAL_MEDIA = __wpBoot.initialMedia || null;
const INITIAL_WALLPAPER_METRICS = __wpBoot.initialWallpaperMetrics && typeof __wpBoot.initialWallpaperMetrics === "object"
    ? __wpBoot.initialWallpaperMetrics
    : null;
let sharedVideoEpochMs = Number.isFinite(Number(__wpBoot.videoEpochMs)) ? Number(__wpBoot.videoEpochMs) : Date.now();
let sharedWeatherEpochMs = Number.isFinite(Number(__wpBoot.weatherEpochMs)) ? Number(__wpBoot.weatherEpochMs) : Date.now();
let lastSampledWallpaperId = "";
const LIGHT_DEFAULT_TINT_RGB = __wpBoot.lightDefaultTintRgb || "250, 251, 254";
const LIGHT_DEFAULT_BG_HEX = __wpBoot.lightDefaultBgHex || "#fafbfe";
const DARK_DEFAULT_BG_HEX = __wpBoot.darkDefaultBgHex || "#0c0e14";
const LIGHT_DEFAULT_TEXT_HEX = __wpBoot.lightDefaultTextHex || "#111827";
const DARK_DEFAULT_TEXT_HEX = __wpBoot.darkDefaultTextHex || "#f8fafc";
const LIGHT_DEFAULT_ACCENT_HEX = __wpBoot.lightDefaultAccentHex || "#2563eb";
const DARK_DEFAULT_ACCENT_HEX = __wpBoot.darkDefaultAccentHex || "#60a5fa";
const BUILTIN_FONTS = [
    { label: "Segoe UI Variable", cssValue: "'Segoe UI Variable', 'Segoe UI', system-ui, sans-serif", preview: "'Segoe UI Variable','Segoe UI',sans-serif" },
    { label: "Inter", cssValue: "'Inter', 'Segoe UI', system-ui, sans-serif", preview: "'Inter','Segoe UI',sans-serif" },
    { label: "JetBrains Mono", cssValue: "'JetBrains Mono', 'Cascadia Code', Consolas, monospace", preview: "'JetBrains Mono',Consolas,monospace" },
    { label: "Cascadia Code", cssValue: "'Cascadia Code', Consolas, monospace", preview: "'Cascadia Code',Consolas,monospace" },
    { label: "Georgia", cssValue: "Georgia, 'Times New Roman', serif", preview: "Georgia,serif" },
];
const {
        parseRgb, relativeLuminance, contrastRatio, blendRgbOver, rgbToHex,
        getAccessibleTextPalette, ensureReadableAccentOnSurface, normalizeAdaptiveAccent,
        getAdaptiveThemeTokens, getContrastBoost, computeSurfaceLayers,
        computeEffectiveScrimOpacity, ensureReadableSyntaxColor, buildUiDesignTokens,
        MAX_SHADER_CODE_BYTES, SHADER_PRESETS, SHADER_PRESET_IDS, getShaderPresetById,
        wrapShadertoyFragment, createWebglShaderEngine,
    } = (typeof window !== "undefined" && window.__AgyContrast) || globalThis.__AgyContrast || {};
const BASE_URL = "http://127.0.0.1:" + Number(__wpBoot.port || 0);
const API_TOKEN = String(__wpBoot.apiToken || "");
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
const STORAGE_KEY = "agy_wp_v11";

// Sensible, lag-free defaults: pinned wallpaper, no timer, muted until adjusted, neutral filters
const FACTORY_DEFAULTS = {
    timerMinutes: 15,
    playMode: "lock", // "lock" | "seq" | "random"
    paused: false,
    muted: true,
    wallpaperVolume: 0.35,
    dim: 0.36,
    videoBlur: 0,
    panelAlpha: 0.68,
    panelBlurPx: 20,
    playbackRate: 1.0,
    videoSat: 1.00,
    videoContrast: 1.00,
    videoFit: "cover",
    themeMode: "dark", // "dark" | "light" | "system"
    uiContrast: "default", // "default" | "high"
    useCustomBg: false,
    customBgHex: DARK_DEFAULT_BG_HEX,
    useCustomText: false,
    customTextHex: DARK_DEFAULT_TEXT_HEX,
    darkUseCustomBg: false,
    darkCustomBgHex: DARK_DEFAULT_BG_HEX,
    darkUseCustomText: false,
    darkCustomTextHex: DARK_DEFAULT_TEXT_HEX,
    darkCustomAccentHex: DARK_DEFAULT_ACCENT_HEX,
    lightUseCustomBg: false,
    lightCustomBgHex: LIGHT_DEFAULT_BG_HEX,
    lightUseCustomText: false,
    lightCustomTextHex: LIGHT_DEFAULT_TEXT_HEX,
    lightCustomAccentHex: LIGHT_DEFAULT_ACCENT_HEX,
    autoContrast: true,
    adaptiveAccent: true,
    privacyMode: false,
    privacyRevealMode: "modifier", // "never" | "modifier" | "hover"
    privacyHideStyle: "blur", // "blur" | "mask"
    privacyHidePaths: true,
    customAccentHex: DARK_DEFAULT_ACCENT_HEX,
    uiFontChoice: "'Segoe UI Variable', 'Segoe UI', system-ui, sans-serif",
    fontSizePx: 14,
    radiusPx: 10,
    mediaFilter: "all",
    hideMature: true,
    hideLowRes: true,
    reduceBackdropBlur: false,
    pauseVideoInModal: false,
    pauseVideoOnBlur: true,
    reduceMotion: false,
    staticWallpaperMode: false,
    devModeEnabled: false,
    bgMode: "wallpaper", // "wallpaper" | "shader" | "solid"
    wallpaperEnabled: true,
    shaderPresetId: "liquid-chrome",
    shaderCustomCode: "",
    shaderSpeed: 1.0,
    shaderScale: 1.0,
    shaderReactivity: 0.75,
    parallaxEnabled: false,
    parallaxStrength: 1.0,
    weatherMode: "off",
    weatherCity: "",
    weatherIntensity: 0.7,
    weatherSoundEnabled: false,
    weatherVolume: 0.45,
    globalShortcutsEnabled: false,
    globalShortcutTabs: true,
    globalShortcutPrivacy: true,
    globalShortcutSummon: true,
    accountStartupMode: "picker", // "picker" | "primary" | "last" | "all_open"
    primaryAccountId: "default",
    stopServerOnTabClose: true,
    showTopTabBar: true,
    lang: "ru",
    hiddenIds: [],
    currentId: "",
    currentIndex: -1,
};

const DEFAULTS = {
    ...FACTORY_DEFAULTS,
    themeMode: INITIAL_THEME_MODE,
    uiContrast: INITIAL_UI_CONTRAST,
    privacyMode: INITIAL_PRIVACY,
    privacyRevealMode: INITIAL_PRIVACY_REVEAL,
    privacyHideStyle: INITIAL_PRIVACY_STYLE,
    privacyHidePaths: INITIAL_PRIVACY_PATHS,
    wallpaperEnabled: INITIAL_WALLPAPER_ENABLED,
};

const ACCENT_SWATCHES = ["#60a5fa", "#38bdf8", "#a855f7", "#10b981", "#f59e0b", "#f43f5e", "#cbd5e1", "#818cf8"];

const SVG = {
    shuffle: '<svg viewBox="0 0 24 24"><path d="M16 3h5v5"/><path d="M4 20L21 3"/><path d="M21 16v5h-5"/><path d="M15 15l6 6"/><path d="M4 4l5 5"/></svg>',
    prev: '<svg viewBox="0 0 24 24"><polyline points="15 18 9 12 15 6"/></svg>',
    next: '<svg viewBox="0 0 24 24"><polyline points="9 18 15 12 9 6"/></svg>',
    pause: '<svg viewBox="0 0 24 24"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>',
    play: '<svg viewBox="0 0 24 24"><polygon points="6 4 20 12 6 20 6 4"/></svg>',
    volOff: '<svg viewBox="0 0 24 24"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>',
    volOn: '<svg viewBox="0 0 24 24"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>',
    eyeOff: '<svg viewBox="0 0 24 24"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><path d="M14.12 14.12a3 3 0 0 1-4.24-4.24"/><line x1="2" y1="2" x2="22" y2="22"/></svg>',
    list: '<svg viewBox="0 0 24 24"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>',
    chevronDown: '<svg viewBox="0 0 24 24"><polyline points="6 9 12 15 18 9"/></svg>',
    reset: '<svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>',
    close: '<svg viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
    refresh: '<svg viewBox="0 0 24 24"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>',
    wallpaper: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="14" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>',
    sparkles: '<svg viewBox="0 0 24 24"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/><path d="M5 19l.9 2.1L8 22l-2.1.9L5 25l-.9-2.1L2 22l2.1-.9L5 19z" transform="translate(0 -3) scale(.85)"/></svg>',
    palette: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><circle cx="9" cy="10" r="1"/><circle cx="15" cy="10" r="1"/><circle cx="12" cy="15" r="1"/></svg>',
    widgets: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="8" height="8" rx="1.5"/><rect x="13" y="3" width="8" height="8" rx="1.5"/><rect x="3" y="13" width="8" height="8" rx="1.5"/><rect x="13" y="13" width="8" height="8" rx="1.5"/></svg>',
    perf: '<svg viewBox="0 0 24 24"><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/></svg>',
    accounts: '<svg viewBox="0 0 24 24"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
};

const state = {
    allVideos: [],
    videos: [],
    customFonts: Array.isArray(INITIAL_CUSTOM_FONTS) ? INITIAL_CUSTOM_FONTS.slice() : [],
    shuffleBag: [],
    ...DEFAULTS,
    timerHandle: null,
    lumaBoost: 0,
    wallpaperBrightLuma: 0,
    wallpaperDarkLuma: 255,
    wallpaperSampled: false,
    activeTab: "wallpapers",
    colorEditMode: INITIAL_THEME_MODE === "light" ? "light" : "dark",
    activePickerTarget: "accent", // "bg" | "text" | "accent"
    playerVolume: 100,
    playerMuted: false,
};

function isHex6(v) {
    return typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v.trim());
}

function hexToRgbTriplet(hex, fallback) {
    if (!isHex6(hex)) return fallback;
    const h = hex.trim().slice(1);
    return parseInt(h.slice(0, 2), 16) + ", " + parseInt(h.slice(2, 4), 16) + ", " + parseInt(h.slice(4, 6), 16);
}

const sysDarkMq = typeof window.matchMedia === "function" ? window.matchMedia("(prefers-color-scheme: dark)") : null;
function resolveEffectiveThemeMode() {
    if (state.themeMode === "light") return "light";
    if (state.themeMode === "dark") return "dark";
    if (sysDarkMq && typeof sysDarkMq.matches === "boolean") {
        return sysDarkMq.matches ? "dark" : "light";
    }
    return "dark";
}

function getThemeColorProfile(mode) {
    const isLight = mode === "light";
    return {
        useBg: isLight ? !!state.lightUseCustomBg : !!state.darkUseCustomBg,
        bgHex: isLight ? (state.lightCustomBgHex || LIGHT_DEFAULT_BG_HEX) : (state.darkCustomBgHex || DARK_DEFAULT_BG_HEX),
        useText: isLight ? !!state.lightUseCustomText : !!state.darkUseCustomText,
        textHex: isLight ? (state.lightCustomTextHex || LIGHT_DEFAULT_TEXT_HEX) : (state.darkCustomTextHex || DARK_DEFAULT_TEXT_HEX),
        accentHex: isLight ? (state.lightCustomAccentHex || LIGHT_DEFAULT_ACCENT_HEX) : (state.darkCustomAccentHex || DARK_DEFAULT_ACCENT_HEX),
    };
}

function resolveEffectiveTintRgb() {
    const mode = resolveEffectiveThemeMode();
    const prof = getThemeColorProfile(mode);
    if (prof.useBg && isHex6(prof.bgHex)) {
        return hexToRgbTriplet(prof.bgHex, mode === "light" ? LIGHT_DEFAULT_TINT_RGB : (BASE_THEME.tintRgb || "12, 14, 20"));
    }
    return mode === "light"
        ? LIGHT_DEFAULT_TINT_RGB
        : (BASE_THEME.tintRgb || "12, 14, 20");
}

function resolveEffectiveAccentHex() {
    const mode = resolveEffectiveThemeMode();
    const prof = getThemeColorProfile(mode);
    return isHex6(prof.accentHex) ? prof.accentHex : (mode === "light" ? LIGHT_DEFAULT_ACCENT_HEX : DARK_DEFAULT_ACCENT_HEX);
}

let lastAccentRgb = BASE_THEME.accentRgb;
let lastSampledStreamKey = "";

function applyExternalWallpaperMetrics(metrics, opts = {}) {
    if (!metrics || typeof metrics !== "object") return false;
    const targetId = String(metrics.id || "").trim();
    const curId = String(state.currentId || INITIAL_MEDIA?.id || "").trim();
    if (targetId && curId && targetId !== curId) return false;
    let changed = false;
    if (typeof metrics.adaptiveRgb === "string" && metrics.adaptiveRgb.trim() && state.adaptiveRgb !== metrics.adaptiveRgb.trim()) {
        state.adaptiveRgb = metrics.adaptiveRgb.trim();
        changed = true;
    }
    if (Number.isFinite(Number(metrics.brightLuma))) {
        const bl = Math.max(0, Math.min(255, Math.round(Number(metrics.brightLuma))));
        if (state.wallpaperBrightLuma !== bl) {
            state.wallpaperBrightLuma = bl;
            changed = true;
        }
    }
    if (Number.isFinite(Number(metrics.darkLuma))) {
        const dl = Math.max(0, Math.min(255, Math.round(Number(metrics.darkLuma))));
        if (state.wallpaperDarkLuma !== dl) {
            state.wallpaperDarkLuma = dl;
            changed = true;
        }
    }
    if (targetId) lastSampledWallpaperId = targetId;
    state.wallpaperSampled = true;
    if (changed && !opts.skipVisualSync && typeof applyVisualVars === "function") {
        applyVisualVars({ deferDomSync: !fxTabVisible, forceDomSync: fxTabVisible });
    }
    return changed;
}

if (INITIAL_WALLPAPER_METRICS) {
    applyExternalWallpaperMetrics(INITIAL_WALLPAPER_METRICS, { skipVisualSync: true });
}

function hydrateFromObject(src, opts = {}) {
    if (!src || typeof src !== "object") return;
    const isBootSync = Boolean(opts && opts.isBootSync);
    const prevThemeMode = state.themeMode;
    for (const k of ["timerMinutes", "dim", "videoBlur", "panelAlpha", "panelBlurPx", "playbackRate", "videoSat", "videoContrast", "currentIndex", "fontSizePx", "radiusPx", "wallpaperVolume", "parallaxStrength", "weatherIntensity", "weatherVolume", "shaderSpeed", "shaderScale", "shaderReactivity"]) {
        if (typeof src[k] === "number" && !Number.isNaN(src[k])) state[k] = src[k];
    }
    state.shaderSpeed = Math.max(0.1, Math.min(3.0, Number(state.shaderSpeed ?? 1.0) || 1.0));
    state.shaderScale = Math.max(0.3, Math.min(3.0, Number(state.shaderScale ?? 1.0) || 1.0));
    state.shaderReactivity = Math.max(0, Math.min(1, Number.isFinite(Number(state.shaderReactivity)) ? Number(state.shaderReactivity) : 0.75));
    state.fontSizePx = Math.max(12, Math.min(18, Number(state.fontSizePx ?? DEFAULTS.fontSizePx) || DEFAULTS.fontSizePx));
    state.panelBlurPx = Math.max(0, Math.min(32, Math.round(Number(state.panelBlurPx ?? 20))));
    state.parallaxStrength = Math.max(0.2, Math.min(2.0, Number(state.parallaxStrength ?? 1.0) || 1.0));
    state.weatherIntensity = Math.max(0.2, Math.min(1.0, Number(state.weatherIntensity ?? 0.7) || 0.7));
    const parsedWeatherVol = Number(state.weatherVolume);
    state.weatherVolume = Number.isFinite(parsedWeatherVol) ? Math.max(0, Math.min(1, parsedWeatherVol)) : 0.45;
    for (const k of [
        "paused", "muted", "autoContrast", "adaptiveAccent", "hideMature", "hideLowRes",
        "reduceBackdropBlur", "pauseVideoInModal", "pauseVideoOnBlur", "reduceMotion",
        "staticWallpaperMode", "wallpaperEnabled", "parallaxEnabled", "weatherSoundEnabled",
        "globalShortcutsEnabled", "globalShortcutTabs", "globalShortcutPrivacy", "globalShortcutSummon",
        "stopServerOnTabClose", "showTopTabBar", "privacyMode", "privacyHidePaths",
        "darkUseCustomBg", "darkUseCustomText", "lightUseCustomBg", "lightUseCustomText",
        "devModeEnabled",
    ]) {
        if (typeof src[k] === "boolean") state[k] = src[k];
    }
    if (typeof src.panelBlurPx === "number" && Number.isFinite(src.panelBlurPx) && Math.round(src.panelBlurPx) <= 0 && typeof src.reduceBackdropBlur !== "boolean") {
        state.reduceBackdropBlur = true;
    }
    if (src.themeMode === "dark" || src.themeMode === "light" || src.themeMode === "system") state.themeMode = src.themeMode;
    if (src.uiContrast === "default" || src.uiContrast === "high") state.uiContrast = src.uiContrast;
    if (src.privacyRevealMode === "never" || src.privacyRevealMode === "modifier" || src.privacyRevealMode === "hover") {
        state.privacyRevealMode = src.privacyRevealMode;
    }
    if (src.privacyHideStyle === "blur" || src.privacyHideStyle === "mask") {
        state.privacyHideStyle = src.privacyHideStyle;
    }
    for (const hexKey of [
        "darkCustomBgHex", "darkCustomTextHex", "darkCustomAccentHex",
        "lightCustomBgHex", "lightCustomTextHex", "lightCustomAccentHex",
    ]) {
        if (isHex6(src[hexKey])) state[hexKey] = src[hexKey].trim().toLowerCase();
    }
    // Backwards compatibility with legacy flat color keys (mapped to active mode if per-mode keys not explicitly supplied)
    const targetMode = resolveEffectiveThemeMode();
    if (typeof src.useCustomBg === "boolean" && typeof src.darkUseCustomBg !== "boolean" && typeof src.lightUseCustomBg !== "boolean") {
        if (targetMode === "light") state.lightUseCustomBg = src.useCustomBg;
        else state.darkUseCustomBg = src.useCustomBg;
    }
    if (isHex6(src.customBgHex) && !src.darkCustomBgHex && !src.lightCustomBgHex) {
        if (targetMode === "light") state.lightCustomBgHex = src.customBgHex.trim().toLowerCase();
        else state.darkCustomBgHex = src.customBgHex.trim().toLowerCase();
    }
    if (typeof src.useCustomText === "boolean" && typeof src.darkUseCustomText !== "boolean" && typeof src.lightUseCustomText !== "boolean") {
        if (targetMode === "light") state.lightUseCustomText = src.useCustomText;
        else state.darkUseCustomText = src.useCustomText;
    }
    if (isHex6(src.customTextHex) && !src.darkCustomTextHex && !src.lightCustomTextHex) {
        if (targetMode === "light") state.lightCustomTextHex = src.customTextHex.trim().toLowerCase();
        else state.darkCustomTextHex = src.customTextHex.trim().toLowerCase();
    }
    if (isHex6(src.customAccentHex) && !src.darkCustomAccentHex && !src.lightCustomAccentHex) {
        const cleanAcc = src.customAccentHex.trim().toLowerCase();
        state.customAccentHex = cleanAcc;
        if (targetMode === "light") state.lightCustomAccentHex = cleanAcc;
        else state.darkCustomAccentHex = cleanAcc;
    }
    if (typeof src.accentRgb === "string" && /^\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}$/.test(src.accentRgb.trim()) && state.adaptiveAccent) {
        if (!(isBootSync && state.wallpaperSampled)) {
            const parsedAcc = typeof parseRgb === "function" ? parseRgb(src.accentRgb, null) : null;
            if (parsedAcc && Math.max(parsedAcc[0], parsedAcc[1], parsedAcc[2]) >= 16) {
                const safeAcc = typeof normalizeAdaptiveAccent === "function" ? normalizeAdaptiveAccent(parsedAcc) : parsedAcc;
                state.adaptiveRgb = safeAcc.join(", ");
                if (typeof lastAccentRgb !== "undefined") lastAccentRgb = state.adaptiveRgb;
            }
        }
    }
    if (!state._hydratedOnce || (src.themeMode && src.themeMode !== prevThemeMode)) {
        state.colorEditMode = resolveEffectiveThemeMode();
    }
    state._hydratedOnce = true;
    if (src.accountStartupMode === "picker" || src.accountStartupMode === "primary" || src.accountStartupMode === "last" || src.accountStartupMode === "all_open") {
        state.accountStartupMode = src.accountStartupMode;
    }
    if (typeof src.primaryAccountId === "string" && src.primaryAccountId.trim()) {
        state.primaryAccountId = src.primaryAccountId.trim();
    }
    if (src.playMode === "random" || src.playMode === "seq" || src.playMode === "lock") state.playMode = src.playMode;
    if (state.playMode !== "lock" && (!state.timerMinutes || state.timerMinutes <= 0)) state.timerMinutes = 15;
    state.wallpaperVolume = Math.max(0, Math.min(1, Number(state.wallpaperVolume) || 0));
    if (src.videoFit === "cover" || src.videoFit === "contain") state.videoFit = src.videoFit;
    if (typeof src.uiFontChoice === "string" && src.uiFontChoice.trim()) state.uiFontChoice = src.uiFontChoice;
    if (src.mediaFilter === "video" || src.mediaFilter === "image" || src.mediaFilter === "all") state.mediaFilter = src.mediaFilter;
    if (src.weatherMode === "off" || src.weatherMode === "rain" || src.weatherMode === "storm" || src.weatherMode === "snow" || src.weatherMode === "wind" || src.weatherMode === "fog" || src.weatherMode === "auto") {
        state.weatherMode = src.weatherMode;
    }
    if (typeof src.weatherCity === "string") {
        state.weatherCity = src.weatherCity.trim().slice(0, 80);
    }
    if (src.lang === "ru" || src.lang === "en") state.lang = src.lang;
    if (typeof src.currentId === "string") state.currentId = src.currentId;
    if (Array.isArray(src.hiddenIds)) state.hiddenIds = src.hiddenIds;
    if (src.bgMode === "wallpaper" || src.bgMode === "shader" || src.bgMode === "solid") {
        state.bgMode = src.bgMode;
        state.wallpaperEnabled = src.bgMode !== "solid";
    } else if (typeof src.wallpaperEnabled === "boolean") {
        state.wallpaperEnabled = src.wallpaperEnabled;
        state.bgMode = src.wallpaperEnabled ? "wallpaper" : "solid";
    }
    if (typeof src.shaderPresetId === "string" && src.shaderPresetId.trim()) {
        const pid = src.shaderPresetId.trim();
        if (pid === "custom" || (Array.isArray(SHADER_PRESET_IDS) && SHADER_PRESET_IDS.includes(pid))) {
            state.shaderPresetId = pid;
        }
    }
    if (typeof src.shaderCustomCode === "string" && !src.shaderCustomCode.includes("\0")) {
        const maxBytes = Number(MAX_SHADER_CODE_BYTES) || 32768;
        if (src.shaderCustomCode.length <= maxBytes) {
            state.shaderCustomCode = src.shaderCustomCode;
        }
    }
}

// Prefer shared disk config injected at startup to eliminate per-partition localStorage stale races
if (INITIAL_CONFIG && typeof INITIAL_CONFIG === "object" && Object.keys(INITIAL_CONFIG).length > 0) {
    hydrateFromObject(INITIAL_CONFIG);
} else {
    try { hydrateFromObject(JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}")); } catch {}
}

let saveDebounce = null;
let dragSaveTimer = null;
let hasPendingDragSave = false;
let lastSavedPayloadStr = "";
function buildSavePayload(extraFlags = null) {
    const effMode = resolveEffectiveThemeMode();
    const effProf = getThemeColorProfile(effMode);
    const effTintRgb = resolveEffectiveTintRgb();
    const effAccHex = resolveEffectiveAccentHex();
    const payload = {
        timerMinutes: state.timerMinutes,
        playMode: state.playMode,
        paused: state.paused,
        muted: state.muted,
        wallpaperVolume: state.wallpaperVolume,
        dim: state.dim,
        videoBlur: state.videoBlur,
        panelAlpha: state.panelAlpha,
        panelBlurPx: state.panelBlurPx,
        lumaBoost: state.lumaBoost,
        playbackRate: state.playbackRate,
        videoSat: state.videoSat,
        videoContrast: state.videoContrast,
        videoFit: state.videoFit,
        themeMode: state.themeMode,
        uiContrast: state.uiContrast,
        useCustomBg: effProf.useBg,
        customBgHex: effProf.bgHex,
        useCustomText: effProf.useText,
        customTextHex: effProf.textHex,
        darkUseCustomBg: !!state.darkUseCustomBg,
        darkCustomBgHex: state.darkCustomBgHex,
        darkUseCustomText: !!state.darkUseCustomText,
        darkCustomTextHex: state.darkCustomTextHex,
        darkCustomAccentHex: state.darkCustomAccentHex,
        lightUseCustomBg: !!state.lightUseCustomBg,
        lightCustomBgHex: state.lightCustomBgHex,
        lightUseCustomText: !!state.lightUseCustomText,
        lightCustomTextHex: state.lightCustomTextHex,
        lightCustomAccentHex: state.lightCustomAccentHex,
        autoContrast: state.autoContrast,
        adaptiveAccent: state.adaptiveAccent,
        privacyMode: !!state.privacyMode,
        privacyRevealMode: state.privacyRevealMode,
        privacyHideStyle: state.privacyHideStyle,
        privacyHidePaths: state.privacyHidePaths !== false,
        customAccentHex: effAccHex,
        uiFontChoice: state.uiFontChoice,
        fontSizePx: state.fontSizePx,
        radiusPx: state.radiusPx,
        mediaFilter: state.mediaFilter,
        hideMature: state.hideMature,
        hideLowRes: state.hideLowRes,
        reduceBackdropBlur: state.reduceBackdropBlur,
        pauseVideoInModal: state.pauseVideoInModal,
        pauseVideoOnBlur: state.pauseVideoOnBlur,
        reduceMotion: state.reduceMotion,
        staticWallpaperMode: state.staticWallpaperMode,
        devModeEnabled: !!state.devModeEnabled,
        bgMode: resolveBgModeLocal(),
        wallpaperEnabled: resolveBgModeLocal() !== "solid",
        shaderPresetId: state.shaderPresetId || "liquid-chrome",
        shaderCustomCode: typeof state.shaderCustomCode === "string" ? state.shaderCustomCode : "",
        shaderSpeed: Math.max(0.1, Math.min(3.0, Number(state.shaderSpeed ?? 1.0) || 1.0)),
        shaderScale: Math.max(0.3, Math.min(3.0, Number(state.shaderScale ?? 1.0) || 1.0)),
        shaderReactivity: Math.max(0, Math.min(1, Number.isFinite(Number(state.shaderReactivity)) ? Number(state.shaderReactivity) : 0.75)),
        parallaxEnabled: !!state.parallaxEnabled,
        parallaxStrength: Math.max(0.2, Math.min(2.0, Number(state.parallaxStrength ?? 1.0) || 1.0)),
        weatherMode: state.weatherMode || "off",
        weatherCity: typeof state.weatherCity === "string" ? state.weatherCity.trim().slice(0, 80) : "",
        weatherIntensity: Math.max(0.2, Math.min(1.0, Number(state.weatherIntensity ?? 0.7) || 0.7)),
        weatherSoundEnabled: !!state.weatherSoundEnabled,
        weatherVolume: Math.max(0, Math.min(1, Number(state.weatherVolume ?? 0.45))),
        globalShortcutsEnabled: !!state.globalShortcutsEnabled,
        globalShortcutTabs: state.globalShortcutTabs !== false,
        globalShortcutPrivacy: state.globalShortcutPrivacy !== false,
        globalShortcutSummon: state.globalShortcutSummon !== false,
        accountStartupMode: state.accountStartupMode,
        primaryAccountId: state.primaryAccountId,
        stopServerOnTabClose: state.stopServerOnTabClose,
        showTopTabBar: state.showTopTabBar,
        lang: state.lang,
        hiddenIds: state.hiddenIds,
        currentId: state.currentId,
        currentIndex: state.currentIndex,
        accentRgb: state.adaptiveAccent ? (state.adaptiveRgb || lastAccentRgb || BASE_THEME.accentRgb) : hexToRgbTriplet(effAccHex, BASE_THEME.accentRgb),
        tintRgb: effTintRgb,
    };
    if (extraFlags && extraFlags._reset === true) {
        payload._reset = true;
    }
    return payload;
}

function saveState(immediate = false, extraFlags = null) {
    const isDrag = immediate === "drag" || Boolean(extraFlags && extraFlags.drag === true);
    if (isDrag) {
        hasPendingDragSave = true;
        clearTimeout(saveDebounce);
        clearTimeout(dragSaveTimer);
        dragSaveTimer = setTimeout(() => {
            dragSaveTimer = null;
            if (hasPendingDragSave) {
                hasPendingDragSave = false;
                saveState(true);
            }
        }, 650);
        return;
    }
    clearTimeout(dragSaveTimer);
    dragSaveTimer = null;
    hasPendingDragSave = false;

    const payload = buildSavePayload(extraFlags);
    const payloadStr = JSON.stringify(payload);
    const isReset = Boolean(extraFlags && extraFlags._reset === true);
    if (!isReset && payloadStr === lastSavedPayloadStr) {
        return;
    }
    lastSavedPayloadStr = payloadStr;
    if (typeof computeConfigVisualSig === "function") {
        lastAppliedConfigSig = computeConfigVisualSig(payload);
    }
    try { localStorage.setItem(STORAGE_KEY, payloadStr); } catch {}
    const flush = () => {
        window.__agyLastWpSaveTs = Date.now();
        try {
            apiFetch("/config", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: payloadStr,
            }).catch(() => {});
        } catch {}
    };
    if (immediate) { clearTimeout(saveDebounce); flush(); }
    else { clearTimeout(saveDebounce); saveDebounce = setTimeout(flush, 260); }
}

const isRu = () => state.lang !== "en";

function resetShuffleBag() {
    state.shuffleBag = [];
}

function refillShuffleBag(excludeIdx) {
    const len = state.videos.length;
    const bag = [];
    for (let i = 0; i < len; i++) bag.push(i);
    // Fisher-Yates unbiased shuffle
    for (let i = bag.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = bag[i];
        bag[i] = bag[j];
        bag[j] = tmp;
    }
    // Avoid repeating the current wallpaper immediately on bag refill
    if (len > 1 && bag[bag.length - 1] === excludeIdx) {
        const swapIdx = Math.floor(Math.random() * (len - 1));
        const tmp = bag[bag.length - 1];
        bag[bag.length - 1] = bag[swapIdx];
        bag[swapIdx] = tmp;
    }
    state.shuffleBag = bag;
}

function rebuildFilteredList() {
    const hiddenSet = new Set(state.hiddenIds || []);
    state.videos = state.allVideos.filter((v) => {
        if (hiddenSet.has(v.id)) return false;
        if (state.hideMature && v.isMature) return false;
        if (state.hideLowRes && v.isLowRes) return false;
        if (state.mediaFilter === "video" && v.kind !== "video") return false;
        if (state.mediaFilter === "image" && v.kind !== "image" && v.kind !== "scene") return false;
        return true;
    });
    resetShuffleBag();
}

let shadowHost = null;
let lumaBadge = null;
lastAccentRgb = (typeof state.adaptiveRgb === "string" && state.adaptiveRgb)
    ? state.adaptiveRgb
    : ((resolveBgModeLocal() !== "wallpaper" || !state.adaptiveAccent)
        ? hexToRgbTriplet(resolveEffectiveAccentHex(), BASE_THEME.accentRgb)
        : BASE_THEME.accentRgb);

const rootVarCache = new Map();
const CRITICAL_ROOT_RESTORE_KEYS = [
    "--agy-accent-rgb",
    "--primary",
    "--color-primary",
    "--primary-foreground",
    "--color-primary-foreground",
    "--agy-tint-rgb",
    "--agy-panel-alpha",
    "--agy-panel-blur",
    "--agy-surface-base",
    "--agy-surface-sidebar",
    "--agy-surface-titlebar",
    "--agy-surface-composer",
    "--agy-surface-editor",
    "--agy-surface-modal",
    "--agy-fg",
    "--foreground",
];
let rootRestorePassCount = 0;
let rootRestorePassResetScheduled = false;

function restoreTamperedRootVarsIfNeeded() {
    const rootStyle = document.documentElement && document.documentElement.style;
    if (!rootStyle || typeof rootStyle.setProperty !== "function" || typeof rootStyle.getPropertyValue !== "function") return;
    if (rootVarCache.size === 0) return;
    let drifted = false;
    for (let i = 0; i < CRITICAL_ROOT_RESTORE_KEYS.length; i++) {
        const key = CRITICAL_ROOT_RESTORE_KEYS[i];
        const cached = rootVarCache.get(key);
        if (!cached) continue;
        const expected = cached.endsWith("!important") ? cached.slice(0, -10) : cached;
        const actual = String(rootStyle.getPropertyValue(key) || "").trim();
        if (actual !== expected.trim()) {
            drifted = true;
            break;
        }
    }
    if (!drifted) return;
    if (rootRestorePassCount >= 4) return;
    rootRestorePassCount++;
    if (!rootRestorePassResetScheduled) {
        rootRestorePassResetScheduled = true;
        const resetPass = () => {
            rootRestorePassCount = 0;
            rootRestorePassResetScheduled = false;
        };
        if (typeof queueMicrotask === "function") queueMicrotask(() => setTimeout(resetPass, 0));
        else setTimeout(resetPass, 0);
    }
    rootVarCache.forEach((cachedVal, key) => {
        const imp = cachedVal.endsWith("!important");
        const val = imp ? cachedVal.slice(0, -10) : cachedVal;
        const actual = String(rootStyle.getPropertyValue(key) || "").trim();
        if (actual !== val.trim()) {
            if (imp) rootStyle.setProperty(key, val, "important");
            else rootStyle.setProperty(key, val);
        }
    });
}
const hostVarCaches = new WeakMap();
const hostDataCaches = new WeakMap();
const rootDataCache = new Map();
let lastColorScheme = "";
let lastVisualSyncSig = "";

let bodyThemeObserverRef = null;
let isHandlingBodyThemeMutation = false;
function setRootVar(rootStyle, name, value, important = false) {
    const valStr = String(value);
    const cacheVal = important ? (valStr + "!important") : valStr;
    if (rootVarCache.get(name) === cacheVal) return false;
    rootVarCache.set(name, cacheVal);
    if (important) rootStyle.setProperty(name, valStr, "important");
    else rootStyle.setProperty(name, valStr);
    if (!isHandlingBodyThemeMutation && bodyThemeObserverRef && typeof document !== "undefined" && document.documentElement && rootStyle === document.documentElement.style) {
        try { bodyThemeObserverRef.takeRecords(); } catch {}
    }
    return true;
}

function setHostVar(el, name, value) {
    if (!el || !el.style) return false;
    let cache = hostVarCaches.get(el);
    if (!cache) {
        cache = new Map();
        hostVarCaches.set(el, cache);
    }
    const valStr = String(value);
    if (cache.get(name) === valStr) return false;
    cache.set(name, valStr);
    el.style.setProperty(name, valStr);
    return true;
}

function setRootFlag(docEl, prop, value) {
    if (!docEl || !docEl.dataset) return false;
    if (value === undefined || value === null) {
        if (rootDataCache.get(prop) === undefined && docEl.dataset[prop] === undefined) return false;
        rootDataCache.delete(prop);
        delete docEl.dataset[prop];
        return true;
    }
    const valStr = String(value);
    if (rootDataCache.get(prop) === valStr && docEl.dataset[prop] === valStr) return false;
    rootDataCache.set(prop, valStr);
    docEl.dataset[prop] = valStr;
    return true;
}

function setHostFlag(el, prop, value) {
    if (!el || !el.dataset) return false;
    let cache = hostDataCaches.get(el);
    if (!cache) {
        cache = new Map();
        hostDataCaches.set(el, cache);
    }
    const valStr = String(value);
    if (cache.get(prop) === valStr && el.dataset[prop] === valStr) return false;
    cache.set(prop, valStr);
    el.dataset[prop] = valStr;
    return true;
}

function setAccentRgbEverywhere(rgb, precomputedPal = null, precomputedOpts = null) {
    lastAccentRgb = rgb;
    let effMode;
    let resolvedTint;
    let tokens;
    if (precomputedPal) {
        effMode = precomputedPal.effectiveMode;
        resolvedTint = precomputedPal.tintRgb;
        tokens = precomputedPal;
    } else {
        effMode = resolveEffectiveThemeMode();
        const prof = getThemeColorProfile(effMode);
        const activeTint = resolveEffectiveTintRgb();
        resolvedTint = activeTint;
        tokens = buildUiDesignTokens({
            effectiveMode: effMode,
            tintRgb: activeTint,
            accentRgb: rgb,
            uiContrast: state.uiContrast,
            panelAlpha: state.panelAlpha,
            reduceBackdropBlur: Boolean(state.reduceBackdropBlur || Number(state.panelBlurPx) <= 0),
            panelBlurPx: state.panelBlurPx,
            useCustomText: prof.useText,
            customTextHex: prof.textHex,
        });
    }
    const root = document.documentElement.style;
    setRootVar(root, "--agy-accent-rgb", rgb, true);
    setRootVar(root, "--primary", "rgb(" + rgb + ")", true);
    setRootVar(root, "--color-primary", "rgb(" + rgb + ")", true);
    setRootVar(root, "--primary-foreground", tokens.onSolidAccent);
    setRootVar(root, "--color-primary-foreground", tokens.onSolidAccent);
    setRootVar(root, "--accent-foreground", tokens.onTintedAccent);
    setRootVar(root, "--color-accent-foreground", tokens.onTintedAccent);
    setRootVar(root, "--cta-foreground", tokens.onSolidAccent);
    setRootVar(root, "--agy-on-solid-accent", tokens.onSolidAccent);
    setRootVar(root, "--agy-on-tinted-accent", tokens.onTintedAccent);
    setRootVar(root, "--agy-accent-text", tokens.accentText);
    setRootVar(root, "--link", tokens.accentText);
    setRootVar(root, "--color-link", tokens.accentText);

    const extrasHost = document.getElementById("agy-extras-shadow-host");
    const motionZeroNow = Boolean(state.reduceMotion || (typeof isBootReducedMotion === "function" && isBootReducedMotion()));
    const durFastVal = motionZeroNow ? "0ms" : "130ms";
    const durUiVal = motionZeroNow ? "0ms" : "170ms";
    const durModalVal = motionZeroNow ? "0ms" : "220ms";
    const durEnterVal = motionZeroNow ? "0ms" : "260ms";
    setRootVar(root, "--agy-ease-out", "cubic-bezier(0.16, 1, 0.3, 1)");
    setRootVar(root, "--agy-ease-in", "cubic-bezier(0.4, 0, 1, 1)");
    setRootVar(root, "--agy-ease-swap", "cubic-bezier(0.22, 1, 0.36, 1)");
    setRootVar(root, "--agy-dur-fast", durFastVal);
    setRootVar(root, "--agy-dur-ui", durUiVal);
    setRootVar(root, "--agy-dur-modal", durModalVal);
    setRootVar(root, "--agy-dur-enter", durEnterVal);
    for (const el of [shadowHost, extrasHost]) {
        if (!el) continue;
        setHostVar(el, "--agy-ease-out", "cubic-bezier(0.16, 1, 0.3, 1)");
        setHostVar(el, "--agy-ease-in", "cubic-bezier(0.4, 0, 1, 1)");
        setHostVar(el, "--agy-ease-swap", "cubic-bezier(0.22, 1, 0.36, 1)");
        setHostVar(el, "--agy-dur-fast", durFastVal);
        setHostVar(el, "--agy-dur-ui", durUiVal);
        setHostVar(el, "--agy-dur-modal", durModalVal);
        setHostVar(el, "--agy-dur-enter", durEnterVal);
        setHostVar(el, "--agy-accent-rgb", rgb);
        setHostVar(el, "--agy-on-solid-accent", tokens.onSolidAccent);
        setHostVar(el, "--agy-on-tinted-accent", tokens.onTintedAccent);
        setHostVar(el, "--agy-accent-text", tokens.accentText);
    }
    if (fxRuntimeInitialized && typeof drawDepthParticlesFrame === "function" && isParallaxActive() && document.documentElement?.dataset?.agySurface === "light") {
        drawDepthParticlesFrame(false);
    }
    const blurSkip = precomputedOpts && typeof precomputedOpts.blurSkip === "boolean"
        ? precomputedOpts.blurSkip
        : (!state.reduceBackdropBlur && (tokens.panelBlurPx <= 0 || Number(state.panelAlpha ?? 0.68) >= 0.96));
    const effectiveBlurPx = (state.reduceBackdropBlur || blurSkip) ? 0 : tokens.panelBlurPx;
    const modHeld = Boolean(state.privacyMode && state.privacyRevealMode === "modifier" && document.documentElement?.dataset?.agyModHeld === "1");
    const syncSig = [
        rgb,
        resolvedTint,
        effMode,
        tokens.isLightSurface ? "light" : "dark",
        state.uiContrast,
        state.panelAlpha,
        tokens.panelBlurPx,
        effectiveBlurPx,
        state.reduceBackdropBlur ? "1" : "0",
        blurSkip ? "1" : "0",
        tokens.fg,
        state.privacyMode ? "1" : "0",
        state.privacyRevealMode,
        state.privacyHideStyle,
        state.privacyHidePaths !== false ? "1" : "0",
        modHeld ? "1" : "0",
    ].join("|");
    if (syncSig === lastVisualSyncSig) return;
    lastVisualSyncSig = syncSig;
    window.dispatchEvent(new CustomEvent("agy-visual-sync", {
        detail: {
            accentRgb: rgb,
            tintRgb: resolvedTint,
            themeMode: effMode,
            surfaceMode: tokens.isLightSurface ? "light" : "dark",
            uiContrast: state.uiContrast,
            panelAlpha: state.panelAlpha,
            panelBlurPx: tokens.panelBlurPx,
            effectivePanelBlurPx: effectiveBlurPx,
            reduceBackdropBlur: !!state.reduceBackdropBlur,
            blurSkip,
            radiusPx: state.radiusPx,
            privacyMode: !!state.privacyMode,
            privacyRevealMode: state.privacyRevealMode,
            privacyHideStyle: state.privacyHideStyle,
            privacyHidePaths: state.privacyHidePaths !== false,
            modHeld,
            tokens,
        },
    }));
}

// ===== Hardware-Accelerated Zero-Lag Wallpaper Layer =====
const layer = document.createElement("div");
layer.id = "agy-wallpaper-layer";

function resolveBgModeLocal() {
    if (state.bgMode === "wallpaper" || state.bgMode === "shader" || state.bgMode === "solid") {
        return state.bgMode;
    }
    return state.wallpaperEnabled === false ? "solid" : "wallpaper";
}

const shaderCanvas = document.createElement("canvas");
shaderCanvas.id = "agy-shader-canvas";
shaderCanvas.style.display = "none";
layer.appendChild(shaderCanvas);

let ideShaderEngine = null;
let lastCompiledShaderKey = "";
let lastShaderStatus = { ok: true, error: "", line: 0, presetId: "liquid-chrome", contextLost: false };
let shaderMouseX = 0.5;
let shaderMouseY = 0.5;
let shaderTypingPulse = 0;
let shaderCtxRatio = 0;
let shaderAgentBusy = 0;
let shaderAudioBass = 0;
let shaderAudioEnergy = 0;
let shaderPulseDecayTimer = null;

const bgVideo = document.createElement("video");
bgVideo.crossOrigin = "anonymous";
bgVideo.preload = "auto";
bgVideo.autoplay = true;
bgVideo.loop = true;
bgVideo.muted = state.muted;
bgVideo.volume = state.wallpaperVolume;
bgVideo.playsInline = true;
bgVideo.playbackRate = state.playbackRate;
bgVideo.style.opacity = "1";
layer.appendChild(bgVideo);

const sceneImg = document.createElement("img");
sceneImg.className = "agy-scene-bg";
sceneImg.crossOrigin = "anonymous";
sceneImg.style.opacity = "0";
layer.appendChild(sceneImg);
if (typeof bgVideo.addEventListener === "function") {
    bgVideo.addEventListener("loadeddata", () => {
        bgVideoFirstFrameReady = true;
        if (typeof syncParallaxAndWeatherRuntime === "function") syncParallaxAndWeatherRuntime(true);
        if (typeof analyzeCurrentWallpaperOnce === "function") setTimeout(() => analyzeCurrentWallpaperOnce({ retryOnBlack: true, saveIfChanged: true }), 100);
    });
    bgVideo.addEventListener("playing", () => {
        bgVideoFirstFrameReady = true;
        scheduleClearVideoPosterBackdrop();
        scheduleVideoPosterUpload(bgVideo);
        if (typeof syncParallaxAndWeatherRuntime === "function") syncParallaxAndWeatherRuntime(true);
    });
    bgVideo.addEventListener("canplay", () => {
        if (typeof analyzeCurrentWallpaperOnce === "function" && (!lastSampledStreamKey || !lastSampledStreamKey.startsWith("vid:" + (currentStreamUrl || "") + ":"))) {
            analyzeCurrentWallpaperOnce({ retryOnBlack: true, saveIfChanged: true });
        }
    });
    bgVideo.addEventListener("seeked", () => {
        // Skip <video loop> wrap-around seeked events once this stream was already sampled
        if (typeof analyzeCurrentWallpaperOnce === "function" && (!lastSampledStreamKey || !lastSampledStreamKey.startsWith("vid:" + (currentStreamUrl || "") + ":"))) {
            analyzeCurrentWallpaperOnce({ retryOnBlack: false, saveIfChanged: true });
        }
    });
    bgVideo.addEventListener("play", () => {
        clearLiveVideoBootIntent();
        if (typeof syncLiveFxBudgetAndBlurFlags === "function") syncLiveFxBudgetAndBlurFlags();
    });
    bgVideo.addEventListener("pause", () => {
        clearLiveVideoBootIntent();
        if (typeof syncLiveFxBudgetAndBlurFlags === "function") syncLiveFxBudgetAndBlurFlags();
        if (fxVideoCbId !== null) {
            cancelFxFrame();
            if (shouldContinueFxLoop()) scheduleFxFrame();
        }
    });
    bgVideo.addEventListener("error", () => {
        clearLiveVideoBootIntent();
        if (typeof syncLiveFxBudgetAndBlurFlags === "function") syncLiveFxBudgetAndBlurFlags();
    });
    bgVideo.addEventListener("ended", () => {
        if (fxVideoCbId !== null) {
            cancelFxFrame();
            if (shouldContinueFxLoop()) scheduleFxFrame();
        }
    });
}
if (typeof sceneImg.addEventListener === "function") {
    sceneImg.addEventListener("load", () => { if (typeof analyzeCurrentWallpaperOnce === "function") setTimeout(() => analyzeCurrentWallpaperOnce({ retryOnBlack: false, saveIfChanged: true }), 60); });
}

let activeMediaEl = (INITIAL_MEDIA && (INITIAL_MEDIA.kind === "scene" || INITIAL_MEDIA.kind === "image")) ? sceneImg : bgVideo;
let currentStreamUrl = "";
let sceneImgDecodedSrc = "";
let bgVideoFirstFrameReady = false;
function armSceneImgDecodeWatch(imgEl, expectedSrc) {
    if (!imgEl || !expectedSrc) return;
    if (String(expectedSrc).startsWith("blob:")) {
        sceneImgDecodedSrc = expectedSrc;
        return;
    }
    if (sceneImgDecodedSrc === expectedSrc && imgEl.complete && Number(imgEl.naturalWidth || 0) > 0) return;
    const markDecoded = () => {
        if (imgEl.src === expectedSrc && imgEl.complete && Number(imgEl.naturalWidth || 0) > 0) {
            sceneImgDecodedSrc = expectedSrc;
            if (typeof syncParallaxAndWeatherRuntime === "function" && fxRuntimeInitialized) {
                syncParallaxAndWeatherRuntime(true);
            }
        }
    };
    const runDecode = () => {
        if (imgEl.src !== expectedSrc) return;
        if (typeof imgEl.decode === "function") {
            try {
                Promise.resolve(imgEl.decode()).then(markDecoded, markDecoded);
                return;
            } catch {}
        }
        markDecoded();
    };
    if (imgEl.complete && Number(imgEl.naturalWidth || 0) > 0) {
        runDecode();
    } else if (typeof imgEl.addEventListener === "function") {
        imgEl.addEventListener("load", runDecode, { once: true });
    }
}
const _uploadedVideoPosterIds = new Set();
let _posterClearRaf = 0;
let _posterUploadTimer = null;
let lastVideoFilterStr = "";
function computeCurrentVideoFilterCss() {
    const filterParts = [];
    if (state.videoBlur > 0) filterParts.push("blur(" + state.videoBlur + "px)");
    if (Math.abs(state.videoSat - 1) > 0.01) filterParts.push("saturate(" + state.videoSat + ")");
    if (Math.abs(state.videoContrast - 1) > 0.01) filterParts.push("contrast(" + state.videoContrast + ")");
    return filterParts.length > 0 ? filterParts.join(" ") : "none";
}
function captureVideoPosterDataUrl(videoEl, maxW = 960, quality = 0.82) {
    if (!videoEl || typeof document === "undefined" || typeof document.createElement !== "function") return "";
    const vw = Number(videoEl.videoWidth) || 0;
    const vh = Number(videoEl.videoHeight) || 0;
    if (vw <= 0 || vh <= 0 || Number(videoEl.readyState || 0) < 2) return "";
    try {
        const scale = Math.min(1, Math.max(120, Number(maxW) || 960) / vw);
        const cw = Math.max(64, Math.round(vw * scale));
        const ch = Math.max(36, Math.round(vh * scale));
        const c = document.createElement("canvas");
        c.width = cw;
        c.height = ch;
        const cctx = typeof c.getContext === "function" ? c.getContext("2d") : null;
        if (!cctx || typeof cctx.drawImage !== "function" || typeof c.toDataURL !== "function") return "";
        cctx.drawImage(videoEl, 0, 0, cw, ch);
        const url = c.toDataURL("image/jpeg", quality);
        return typeof url === "string" && url.startsWith("data:image/") ? url : "";
    } catch {
        return "";
    }
}
function showVideoPosterBackdrop(posterSrc) {
    if (!posterSrc || !sceneImg || activeMediaEl !== bgVideo) return false;
    try {
        sceneImg.setAttribute?.("data-agy-video-poster", "1");
        if (sceneImg.style) {
            sceneImg.style.display = "";
            sceneImg.style.opacity = "1";
            const nextFilter = lastVideoFilterStr || computeCurrentVideoFilterCss();
            if (sceneImg.style.filter !== nextFilter) {
                sceneImg.style.filter = nextFilter;
            }
            const preSyncTf = (bgVideo && bgVideo.style && bgVideo.style.transform) || "";
            if (preSyncTf && sceneImg.style.transform !== preSyncTf) {
                sceneImg.style.transform = preSyncTf;
            }
        }
        if (sceneImg.src !== posterSrc) {
            sceneImgDecodedSrc = "";
            sceneImg.src = posterSrc;
        }
        armSceneImgDecodeWatch(sceneImg, posterSrc);
        if (fxRuntimeInitialized && typeof syncParallaxTransformOnly === "function") syncParallaxTransformOnly();
        return true;
    } catch {
        return false;
    }
}
function clearVideoPosterBackdrop() {
    if (!sceneImg || activeMediaEl !== bgVideo) return;
    if (sceneImg.getAttribute?.("data-agy-video-poster") !== "1") return;
    try {
        sceneImg.removeAttribute?.("data-agy-video-poster");
        if (sceneImg.style) {
            sceneImg.style.opacity = "0";
            sceneImg.style.display = "none";
        }
    } catch {}
}
function scheduleClearVideoPosterBackdrop() {
    if (!sceneImg || activeMediaEl !== bgVideo) return;
    if (sceneImg.getAttribute?.("data-agy-video-poster") !== "1") return;
    if (typeof requestAnimationFrame !== "function") {
        clearVideoPosterBackdrop();
        return;
    }
    if (_posterClearRaf) return;
    _posterClearRaf = requestAnimationFrame(() => {
        _posterClearRaf = 0;
        clearVideoPosterBackdrop();
    });
}
function scheduleVideoPosterUpload(videoEl) {
    if (_posterUploadTimer || typeof setTimeout !== "function" || typeof fetch !== "function" || Number(__wpBoot.port || 0) <= 0) return;
    if (!fxTabVisible || activeMediaEl !== bgVideo || !videoEl) return;
    const vidId = String(state.currentId || (INITIAL_MEDIA && INITIAL_MEDIA.id) || "").trim();
    if (!vidId || _uploadedVideoPosterIds.has(vidId)) return;
    if (INITIAL_MEDIA && INITIAL_MEDIA.id === vidId && INITIAL_MEDIA.posterUrl) {
        _uploadedVideoPosterIds.add(vidId);
        return;
    }
    _posterUploadTimer = setTimeout(() => {
        _posterUploadTimer = null;
        if (!fxTabVisible || activeMediaEl !== bgVideo || !videoEl || videoEl.paused || Number(videoEl.readyState || 0) < 2) return;
        const curId = String(state.currentId || (INITIAL_MEDIA && INITIAL_MEDIA.id) || "").trim();
        if (!curId || curId !== vidId || _uploadedVideoPosterIds.has(curId)) return;
        const dataUrl = captureVideoPosterDataUrl(videoEl, 960, 0.82);
        if (!dataUrl || !dataUrl.startsWith("data:image/jpeg")) return;
        _uploadedVideoPosterIds.add(curId);
        try {
            apiFetch("/poster/cache", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ id: curId, dataUrl }),
            }).catch(() => {});
        } catch {}
    }, 450);
}
let activeVideoBakedFilter = (INITIAL_MEDIA && INITIAL_MEDIA.proxyBakedFilter) || null;
let liveVideoBootIntent = false;
let liveVideoBootIntentTimer = null;
function clearLiveVideoBootIntent() {
    liveVideoBootIntent = false;
    if (liveVideoBootIntentTimer) {
        clearTimeout(liveVideoBootIntentTimer);
        liveVideoBootIntentTimer = null;
    }
}
function markLiveVideoBootIntent() {
    clearLiveVideoBootIntent();
    liveVideoBootIntent = true;
    if (typeof setTimeout === "function") {
        liveVideoBootIntentTimer = setTimeout(() => {
            liveVideoBootIntentTimer = null;
            if (!liveVideoBootIntent) return;
            liveVideoBootIntent = false;
            if (typeof syncLiveFxBudgetAndBlurFlags === "function") syncLiveFxBudgetAndBlurFlags();
        }, 800);
    }
}
let deferredBgVideoSrc = "";
let detachedBgVideoSrc = "";
let detachedBgVideoTime = 0;
let deferredSceneImgSrc = "";
let detachedSceneImgSrc = "";
let sceneImgRawSrc = "";
let bakedSceneImgBlobUrl = "";
let bakedSceneImgKey = "";
let bakeSceneImgTimer = null;
let hiddenDetachTimer = null;
function clearHiddenVideoDetachTimer() {
    if (hiddenDetachTimer) {
        clearTimeout(hiddenDetachTimer);
        hiddenDetachTimer = null;
    }
}
function clearBakeSceneImgTimer() {
    if (bakeSceneImgTimer) {
        clearTimeout(bakeSceneImgTimer);
        bakeSceneImgTimer = null;
    }
}
function revokeBakedSceneImgBlob() {
    clearBakeSceneImgTimer();
    if (bakedSceneImgBlobUrl) {
        try {
            if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
                URL.revokeObjectURL(bakedSceneImgBlobUrl);
            }
        } catch {}
        bakedSceneImgBlobUrl = "";
    }
    bakedSceneImgKey = "";
}
function computeSceneImgBakeParams() {
    const rawUrl = sceneImgRawSrc || (sceneImg.src && !String(sceneImg.src).startsWith("blob:") ? sceneImg.src : "") || currentStreamUrl || "";
    const filterStr = lastVideoFilterStr || "none";
    const fit = state.videoFit === "contain" || state.videoFit === "fill" ? state.videoFit : "cover";
    const { vw, vh } = typeof getViewportSizePx === "function" ? getViewportSizePx() : { vw: 1920, vh: 1080 };
    const dpr = typeof window !== "undefined" && Number.isFinite(Number(window.devicePixelRatio))
        ? Math.max(1, Math.min(3, Number(window.devicePixelRatio)))
        : 1;
    const overscan = state.parallaxEnabled && !state.reduceMotion ? 1.16 : 1.02;
    const maxW = Math.min(3840, Math.max(640, Math.round(vw * dpr * overscan)));
    const maxH = Math.min(2160, Math.max(360, Math.round(vh * dpr * overscan)));
    const bakeKey = rawUrl + "|" + filterStr + "|" + fit + "|" + maxW + "x" + maxH;
    return { rawUrl, filterStr, fit, maxW, maxH, bakeKey };
}
function invalidateStaleBakedSceneImgIfNeeded(rescheduleDelayMs = 120) {
    if (!bakedSceneImgBlobUrl) {
        if (
            rescheduleDelayMs !== null &&
            activeMediaEl === sceneImg &&
            fxTabVisible &&
            !(typeof isDocumentHidden === "function" && isDocumentHidden()) &&
            sceneImg &&
            sceneImg.src &&
            !String(sceneImg.src).startsWith("blob:") &&
            sceneImg.complete &&
            Number(sceneImg.naturalWidth || 0) > 0
        ) {
            scheduleBakeStaticSceneImg(rescheduleDelayMs);
        }
        return false;
    }
    if (!sceneImgRawSrc || String(sceneImgRawSrc).startsWith("blob:")) return false;
    const params = computeSceneImgBakeParams();
    if (bakedSceneImgKey && bakedSceneImgKey === params.bakeKey) return false;
    revokeBakedSceneImgBlob();
    if (sceneImg) {
        sceneImgDecodedSrc = "";
        if (sceneImg.src !== sceneImgRawSrc) sceneImg.src = sceneImgRawSrc;
        const filterStr = params.filterStr || "none";
        if (sceneImg.style.filter !== filterStr) sceneImg.style.filter = filterStr;
        if (typeof armSceneImgDecodeWatch === "function") armSceneImgDecodeWatch(sceneImg, sceneImgRawSrc);
    }
    if (
        rescheduleDelayMs !== null &&
        activeMediaEl === sceneImg &&
        fxTabVisible &&
        !(typeof isDocumentHidden === "function" && isDocumentHidden())
    ) {
        scheduleBakeStaticSceneImg(rescheduleDelayMs);
    }
    return true;
}
function scheduleBakeStaticSceneImg(delayMs = 240) {
    clearBakeSceneImgTimer();
    if (typeof setTimeout !== "function" || typeof document === "undefined" || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return;
    if (resolveBgModeLocal() !== "wallpaper" || state.wallpaperEnabled === false || activeMediaEl !== sceneImg) return;
    if (!fxTabVisible || (typeof isDocumentHidden === "function" && isDocumentHidden())) return;
    const initParams = computeSceneImgBakeParams();
    if (!initParams.rawUrl || String(initParams.rawUrl).startsWith("blob:")) return;
    if (bakedSceneImgBlobUrl && bakedSceneImgKey === initParams.bakeKey && sceneImg.src === bakedSceneImgBlobUrl) {
        if (sceneImg.style.filter !== "none") sceneImg.style.filter = "none";
        return;
    }
    const runBake = () => {
        bakeSceneImgTimer = null;
        if (resolveBgModeLocal() !== "wallpaper" || state.wallpaperEnabled === false || activeMediaEl !== sceneImg) return;
        if (!fxTabVisible || (typeof isDocumentHidden === "function" && isDocumentHidden())) return;
        if (typeof document !== "undefined" && document.documentElement?.dataset?.agyBoot === "revealing") {
            bakeSceneImgTimer = setTimeout(runBake, 550);
            return;
        }
        const { rawUrl, filterStr, fit, maxW, maxH, bakeKey } = computeSceneImgBakeParams();
        if (!rawUrl || String(rawUrl).startsWith("blob:")) return;
        if (bakedSceneImgBlobUrl && bakedSceneImgKey === bakeKey && sceneImg.src === bakedSceneImgBlobUrl) {
            if (sceneImg.style.filter !== "none") sceneImg.style.filter = "none";
            return;
        }
        const nw = Number(sceneImg.naturalWidth) || 0;
        const nh = Number(sceneImg.naturalHeight) || 0;
        if (nw <= 0 || nh <= 0 || String(sceneImg.src || "").startsWith("blob:")) return;
        const needFilter = filterStr !== "none";
        let needScale = false;
        let tw = nw;
        let th = nh;
        if (fit === "fill") {
            const sw = nw > maxW * 1.12 ? maxW / nw : 1;
            const sh = nh > maxH * 1.12 ? maxH / nh : 1;
            needScale = sw < 1 || sh < 1;
            tw = Math.max(64, Math.round(nw * sw));
            th = Math.max(64, Math.round(nh * sh));
        } else {
            const fitScale = fit === "contain"
                ? Math.min(maxW / nw, maxH / nh)
                : Math.max(maxW / nw, maxH / nh);
            needScale = fitScale < (1 / 1.12);
            const ratio = needScale ? Math.min(1, fitScale) : 1;
            tw = Math.max(64, Math.round(nw * ratio));
            th = Math.max(64, Math.round(nh * ratio));
        }
        if (!needScale && !needFilter) return;
        const rescheduleIfPendingStale = () => {
            if (
                !bakeSceneImgTimer &&
                activeMediaEl === sceneImg &&
                fxTabVisible &&
                !(typeof isDocumentHidden === "function" && isDocumentHidden()) &&
                !String(sceneImg.src || "").startsWith("blob:")
            ) {
                scheduleBakeStaticSceneImg(120);
            }
        };
        try {
            const c = document.createElement("canvas");
            c.width = tw;
            c.height = th;
            const cctx = typeof c.getContext === "function" ? c.getContext("2d", { alpha: false }) : null;
            if (!cctx || typeof cctx.drawImage !== "function" || typeof c.toBlob !== "function") return;
            cctx.imageSmoothingEnabled = true;
            try { cctx.imageSmoothingQuality = "high"; } catch {}
            if (needFilter) cctx.filter = filterStr;
            cctx.drawImage(sceneImg, 0, 0, tw, th);
            c.toBlob((blob) => {
                if (!blob) return;
                if (resolveBgModeLocal() !== "wallpaper" || activeMediaEl !== sceneImg || !fxTabVisible) return;
                const curKey = computeSceneImgBakeParams().bakeKey;
                if (curKey !== bakeKey) {
                    rescheduleIfPendingStale();
                    return;
                }
                const nextUrl = URL.createObjectURL(blob);
                const commitBaked = () => {
                    if (resolveBgModeLocal() !== "wallpaper" || activeMediaEl !== sceneImg || !fxTabVisible) {
                        try { URL.revokeObjectURL(nextUrl); } catch {}
                        return;
                    }
                    const latestKey = computeSceneImgBakeParams().bakeKey;
                    if (latestKey !== bakeKey) {
                        try { URL.revokeObjectURL(nextUrl); } catch {}
                        rescheduleIfPendingStale();
                        return;
                    }
                    const prevUrl = bakedSceneImgBlobUrl;
                    bakedSceneImgBlobUrl = nextUrl;
                    bakedSceneImgKey = bakeKey;
                    // Atomic swap AFTER pre-decode so Chromium never renders 1 unfiltered frame (f=463/857/1513 flash fix)
                    sceneImgDecodedSrc = nextUrl;
                    sceneImg.src = nextUrl;
                    sceneImg.style.filter = "none";
                    if (prevUrl && prevUrl !== nextUrl) {
                        try { URL.revokeObjectURL(prevUrl); } catch {}
                    }
                };
                if (typeof Image === "function") {
                    try {
                        const pre = new Image();
                        pre.decoding = "async";
                        pre.src = nextUrl;
                        if (typeof pre.decode === "function") {
                            pre.decode().then(commitBaked, commitBaked);
                            return;
                        }
                        pre.onload = commitBaked;
                        pre.onerror = () => { try { URL.revokeObjectURL(nextUrl); } catch {} };
                        return;
                    } catch {}
                }
                commitBaked();
            }, "image/jpeg", 0.97);
        } catch {}
    };
        const triggerBake = () => {
            if (typeof requestIdleCallback === "function" && Number(delayMs) >= 100) {
                requestIdleCallback(() => runBake(), { timeout: 900 });
            } else {
                runBake();
            }
        };
    bakeSceneImgTimer = setTimeout(triggerBake, Math.max(0, Number(delayMs) || 0));
}

const scrim = document.createElement("div");
scrim.id = "agy-wallpaper-scrim";
layer.appendChild(scrim);

const parallaxCanvas = document.createElement("canvas");
parallaxCanvas.id = "agy-parallax-particles";
parallaxCanvas.style.display = "none";
layer.appendChild(parallaxCanvas);

const parallaxFgCanvas = document.createElement("canvas");
parallaxFgCanvas.id = "agy-parallax-particles-fg";
parallaxFgCanvas.style.display = "none";
layer.appendChild(parallaxFgCanvas);

const weatherCanvas = document.createElement("canvas");
weatherCanvas.id = "agy-weather-canvas";
weatherCanvas.style.display = "none";
layer.appendChild(weatherCanvas);

let lastPlainBgMediaState = null;
function applyWallpaperMediaState() {
    const mode = resolveBgModeLocal();
    if (lastPlainBgMediaState === mode) return;
    lastPlainBgMediaState = mode;
    if (mode !== "wallpaper") {
        clearHiddenVideoDetachTimer();
        revokeBakedSceneImgBlob();
        detachedBgVideoSrc = "";
        detachedBgVideoTime = 0;
        deferredSceneImgSrc = "";
        detachedSceneImgSrc = "";
        sceneImgRawSrc = "";
        sceneImgDecodedSrc = "";
        bgVideoFirstFrameReady = false;
        scrim.style.display = mode === "solid" ? "none" : "";
        bgVideo.style.display = "none";
        sceneImg.style.display = "none";
        bgVideo.style.opacity = "0";
        sceneImg.style.opacity = "0";
        try { bgVideo.pause(); bgVideo.removeAttribute("src"); bgVideo.load(); } catch {}
        try { bgVideo.removeAttribute?.("poster"); } catch {}
        try { sceneImg.removeAttribute("src"); } catch {}
        currentStreamUrl = "";
        deferredBgVideoSrc = "";
        lastSampledStreamKey = "";
        state.wallpaperSampled = false;
        if (typeof clearAccentRetryTimers === "function") clearAccentRetryTimers();
        const pv = shadowHost?.shadowRoot?.getElementById?.("preview-video");
        if (pv) {
            try { pv.pause(); pv.removeAttribute("src"); pv.load(); } catch {}
        }
        const pi = shadowHost?.shadowRoot?.getElementById?.("preview-img");
        if (pi) {
            try { pi.removeAttribute("src"); pi.style.display = "none"; } catch {}
        }
    } else {
        scrim.style.display = "";
        bgVideo.style.display = "";
        sceneImg.style.display = "";
    }
    if (typeof syncShaderRuntime === "function") syncShaderRuntime();
}

let bodyThemeObserverAttached = false;
function ensureBodyThemeAttribute(expectedFontScale = null, expectedFontSizePx = null, expectedUiScale = null) {
    if (document.body && !document.body.hasAttribute("data-agy-theme")) {
        document.body.setAttribute("data-agy-theme", "");
    }
    const rootStyle = document.documentElement && document.documentElement.style;
    if (rootStyle && typeof rootStyle.setProperty === "function") {
        if (expectedFontScale) {
            const curScale = typeof rootStyle.getPropertyValue === "function" ? rootStyle.getPropertyValue("--app-font-scale").trim() : "";
            if (curScale !== expectedFontScale) {
                rootStyle.setProperty("--app-font-scale", expectedFontScale, "important");
            }
        }
        if (expectedFontSizePx) {
            const curPx = typeof rootStyle.getPropertyValue === "function" ? rootStyle.getPropertyValue("--font-size").trim() : "";
            if (curPx !== expectedFontSizePx) {
                rootStyle.setProperty("--font-size", expectedFontSizePx, "important");
            }
        }
        if (expectedUiScale) {
            const curUiScale = typeof rootStyle.getPropertyValue === "function" ? rootStyle.getPropertyValue("--agy-ui-scale").trim() : "";
            if (curUiScale !== expectedUiScale) {
                rootStyle.setProperty("--agy-ui-scale", expectedUiScale);
            }
        }
    }
}

let fxTabVisible = INITIAL_TAB_VISIBLE;
let fxWindowFocused = (typeof window !== "undefined" && typeof window.__agyHostWindowFocused === "boolean") ? window.__agyHostWindowFocused : true;
if (typeof document !== "undefined" && document.documentElement) {
    setRootFlag(document.documentElement, "agyWindowBlurred", fxWindowFocused ? null : "1");
}
const mountLayer = () => {
    if (document.body) {
        ensureBodyThemeAttribute();
        if (!bodyThemeObserverAttached && typeof MutationObserver === "function") {
            bodyThemeObserverAttached = true;
            try {
                const bodyThemeObserver = new MutationObserver(() => {
                    if (isHandlingBodyThemeMutation) return;
                    isHandlingBodyThemeMutation = true;
                    try {
                        const liveScale = (Math.max(12, Math.min(18, Math.round(Number(state.fontSizePx) || 14))) / 14).toFixed(4);
                        ensureBodyThemeAttribute("1", "14px", liveScale);
                        restoreTamperedRootVarsIfNeeded();
                    } finally {
                        try { bodyThemeObserver.takeRecords(); } catch {}
                        isHandlingBodyThemeMutation = false;
                    }
                });
                bodyThemeObserverRef = bodyThemeObserver;
                bodyThemeObserver.observe(document.body, { attributes: true, attributeFilter: ["data-agy-theme"] });
                if (document.documentElement) {
                    bodyThemeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });
                }
            } catch {}
        }
        if (!document.getElementById("agy-wallpaper-layer") && document.body && typeof document.body.prepend === "function") {
            document.body.prepend(layer);
            if (fxTabVisible && !(typeof document !== "undefined" && document.hidden) && !(state.pauseVideoOnBlur && !fxWindowFocused) && state.wallpaperEnabled !== false && bgVideo.src && bgVideo.paused && !state.paused && !state.staticWallpaperMode) {
                bgVideo.play().catch(() => {});
            }
        }
    }
};
mountLayer();

// Start playing the active wallpaper immediately on dom-ready only when this tab is visible (defer background decoders)
if (resolveBgModeLocal() === "wallpaper" && INITIAL_MEDIA && INITIAL_MEDIA.src) {
    currentStreamUrl = INITIAL_MEDIA.src;
    if (INITIAL_MEDIA.kind === "scene" || INITIAL_MEDIA.kind === "image") {
        sceneImgRawSrc = INITIAL_MEDIA.src;
        sceneImg.style.opacity = "1";
        bgVideo.style.opacity = "0";
        activeMediaEl = sceneImg;
        // Apply initial CSS filter BEFORE assigning src so frame 0 is never rendered unfiltered (fixes f=244->245 flash)
        const initFilters = [];
        if (state.videoBlur > 0) initFilters.push("blur(" + state.videoBlur + "px)");
        if (Math.abs(state.videoSat - 1) > 0.01) initFilters.push("saturate(" + state.videoSat + ")");
        if (Math.abs(state.videoContrast - 1) > 0.01) initFilters.push("contrast(" + state.videoContrast + ")");
        const initFilterStr = initFilters.join(" ") || "none";
        sceneImg.style.filter = initFilterStr;
        // Always pre-load static scene/image wallpapers (even on background tabs: 0% GPU when hidden, zero black screen on first switch)
        sceneImgDecodedSrc = "";
        sceneImg.src = INITIAL_MEDIA.src;
        armSceneImgDecodeWatch(sceneImg, INITIAL_MEDIA.src);
        if (typeof sceneImg.addEventListener === "function") {
            sceneImg.addEventListener("load", () => {
                if (fxTabVisible && !String(sceneImg.src || "").startsWith("blob:")) scheduleBakeStaticSceneImg(120);
            }, { once: true });
        }
    } else {
        activeMediaEl = bgVideo;
        bgVideoFirstFrameReady = false;
        bgVideo.style.opacity = "1";
        sceneImg.style.opacity = "0";
        if (INITIAL_MEDIA.posterUrl) {
            showVideoPosterBackdrop(INITIAL_MEDIA.posterUrl);
        }
        if (INITIAL_TAB_VISIBLE && !(typeof document !== "undefined" && document.hidden) && !(state.pauseVideoOnBlur && !fxWindowFocused) && !state.paused && !state.staticWallpaperMode) {
            bgVideo.src = INITIAL_MEDIA.src;
            if (INITIAL_MEDIA.posterUrl) {
                try { bgVideo.setAttribute?.("poster", INITIAL_MEDIA.posterUrl); } catch {}
            }
            if (typeof bgVideo.addEventListener === "function") {
                bgVideo.addEventListener("loadedmetadata", () => {
                    try {
                        const dur = Number(bgVideo.duration);
                        if (Number.isFinite(dur) && dur > 0.5) {
                            const rate = Math.max(0.25, Math.min(2, Number(state.playbackRate) || 1));
                            const synced = (Math.max(0, (Date.now() - sharedVideoEpochMs) / 1000) * rate) % dur;
                            if (Math.abs((Number(bgVideo.currentTime) || 0) - synced) > 0.35) {
                                bgVideo.currentTime = synced;
                            }
                        }
                    } catch {}
                }, { once: true });
                const clearInitPoster = () => {
                    try { bgVideo.removeAttribute?.("poster"); } catch {}
                };
                bgVideo.addEventListener("playing", clearInitPoster, { once: true });
                bgVideo.addEventListener("loadeddata", clearInitPoster, { once: true });
            }
            markLiveVideoBootIntent();
            bgVideo.play().catch(() => {
                clearLiveVideoBootIntent();
                if (typeof syncLiveFxBudgetAndBlurFlags === "function") syncLiveFxBudgetAndBlurFlags();
            });
        } else {
            deferredBgVideoSrc = INITIAL_MEDIA.src;
        }
    }
}

window.__agyWaitFirstMediaFrame = function waitFirstMediaFrame(maxWaitMs = 300, opts = null) {
    const waitTwoPaintFrames = (remainMs) => {
        if (typeof requestAnimationFrame !== "function") return Promise.resolve(true);
        return new Promise((resolve) => {
            let done = false;
            const finish = () => { if (!done) { done = true; clearTimeout(tid); resolve(true); } };
            const tid = setTimeout(finish, Math.max(48, Math.min(120, remainMs || 64)));
            requestAnimationFrame(() => {
                if (done) return;
                requestAnimationFrame(finish);
            });
        });
    };
    const waitDomIfRequested = (remainMs) => {
        const isDomReadyNow = () => (typeof hasInteractiveAuthOrIdeDom === "function"
            ? hasInteractiveAuthOrIdeDom()
            : (typeof isPrimaryIdeDomReady === "function" ? isPrimaryIdeDomReady() : true));
        if (!opts || !opts.waitDom || remainMs <= 40 || isDomReadyNow()) {
            return Promise.resolve(true);
        }
        return new Promise((resolve) => {
            let done = false;
            let mo = null;
            let poll = null;
            const finish = () => {
                if (done) return;
                done = true;
                clearTimeout(tid);
                if (poll) clearInterval(poll);
                if (mo) { try { mo.disconnect(); } catch {} }
                resolve(true);
            };
            const tid = setTimeout(finish, Math.max(40, remainMs));
            const check = () => { if (!done && isDomReadyNow()) finish(); };
            if (typeof MutationObserver === "function" && document?.body) {
                try {
                    mo = new MutationObserver(check);
                    mo.observe(document.body, { childList: true, subtree: true });
                } catch {}
            }
            if (typeof setInterval === "function") poll = setInterval(check, 60);
        });
    };
    const t0 = Date.now();
    const limitMs = Math.max(30, Number(maxWaitMs) || 300);
    const finalizeReady = () => {
        const rem = Math.max(0, limitMs - (Date.now() - t0));
        return waitDomIfRequested(rem).then(() => {
            try { window.__agyI18n?.refresh?.(); } catch {}
            try { window.__agyPrivacy?.refresh?.(); } catch {}
            try { window.__agySyncWidgetsNow?.(); } catch {}
            try { if (typeof syncEditorPaneTags === "function") syncEditorPaneTags(document); } catch {}
            try { if (typeof syncPanelSurfaces === "function") syncPanelSurfaces(document); } catch {}
            try { if (typeof syncBrowserChrome === "function") syncBrowserChrome(); } catch {}
            bootGate.lastPreSyncTs = Date.now();
            return waitTwoPaintFrames(Math.max(0, limitMs - (Date.now() - t0)));
        });
    };
    try {
        const pInit = opts && opts.parallax;
        if (pInit && Number.isFinite(Number(pInit.nx)) && Number.isFinite(Number(pInit.ny)) && state.parallaxEnabled && !state.reduceMotion && resolveBgModeLocal() !== "solid") {
            refreshFxMetricsCache();
            targetNormX = Math.max(-1, Math.min(1, Number(pInit.nx)));
            targetNormY = Math.max(-1, Math.min(1, Number(pInit.ny)));
            curPxX = -targetNormX * fxMetricsCache.maxPx;
            curPxY = -targetNormY * fxMetricsCache.maxPx * 0.78;
            parallaxSettled = true;
            applyParallaxLayerVars(curPxX, curPxY, fxMetricsCache.overscanScale);
        }
        if (opts && Number.isFinite(Number(opts.videoEpochMs)) && Number(opts.videoEpochMs) > 0) {
            sharedVideoEpochMs = Number(opts.videoEpochMs);
        }
        if (opts && Number.isFinite(Number(opts.weatherEpochMs)) && Number(opts.weatherEpochMs) > 0) {
            sharedWeatherEpochMs = Number(opts.weatherEpochMs);
        }
        if (resolveBgModeLocal() !== "wallpaper" || state.wallpaperEnabled === false) return finalizeReady();
        if (activeMediaEl === sceneImg) {
            if (!sceneImg?.src && deferredSceneImgSrc) {
                const nextImgSrc = deferredSceneImgSrc;
                deferredSceneImgSrc = "";
                sceneImgRawSrc = nextImgSrc;
                sceneImgDecodedSrc = "";
                sceneImg.src = nextImgSrc;
                armSceneImgDecodeWatch(sceneImg, nextImgSrc);
                if (typeof sceneImg.addEventListener === "function") {
                    sceneImg.addEventListener("load", () => {
                        if (fxTabVisible && !String(sceneImg.src || "").startsWith("blob:")) scheduleBakeStaticSceneImg(120);
                    }, { once: true });
                }
            }
            const finishDecoded = () => {
                const markAndFinish = () => {
                    if (sceneImg && sceneImg.src && sceneImg.complete && Number(sceneImg.naturalWidth || 0) > 0) {
                        sceneImgDecodedSrc = sceneImg.src;
                        if (typeof syncParallaxAndWeatherRuntime === "function" && fxRuntimeInitialized) {
                            syncParallaxAndWeatherRuntime(true);
                        }
                    }
                    return finalizeReady();
                };
                const left = Math.max(0, limitMs - (Date.now() - t0));
                if (sceneImg && typeof sceneImg.decode === "function" && left > 24) {
                    return Promise.race([
                        sceneImg.decode().catch(() => {}),
                        new Promise((r) => setTimeout(r, Math.min(260, left))),
                    ]).then(markAndFinish);
                }
                return markAndFinish();
            };
            if (!sceneImg?.src || (sceneImg.complete && Number(sceneImg.naturalWidth || 0) > 0)) return finishDecoded();
            return new Promise((resolve) => {
                let done = false;
                const finish = () => {
                    if (!done) {
                        done = true;
                        clearTimeout(tid);
                        finishDecoded().then(resolve);
                    }
                };
                const tid = setTimeout(() => { if (!done) { done = true; resolve(true); } }, limitMs);
                sceneImg.addEventListener?.("load", finish, { once: true });
                sceneImg.addEventListener?.("error", finish, { once: true });
            });
        }
        if (activeMediaEl === bgVideo) {
            if (
                !bgVideo?.src &&
                deferredBgVideoSrc &&
                !(state.pauseVideoOnBlur && !fxWindowFocused) &&
                !state.paused &&
                !state.staticWallpaperMode
            ) {
                const nextVidSrc = deferredBgVideoSrc;
                deferredBgVideoSrc = "";
                bgVideo.src = nextVidSrc;
                if (INITIAL_MEDIA && INITIAL_MEDIA.posterUrl) {
                    try { bgVideo.setAttribute?.("poster", INITIAL_MEDIA.posterUrl); } catch {}
                }
                if (typeof bgVideo.addEventListener === "function") {
                    bgVideo.addEventListener("loadedmetadata", () => {
                        try {
                            const dur = Number(bgVideo.duration);
                            if (Number.isFinite(dur) && dur > 0.5) {
                                const rate = Math.max(0.25, Math.min(2, Number(state.playbackRate) || 1));
                                const synced = (Math.max(0, (Date.now() - sharedVideoEpochMs) / 1000) * rate) % dur;
                                if (Math.abs((Number(bgVideo.currentTime) || 0) - synced) > 0.35) {
                                    bgVideo.currentTime = synced;
                                }
                            }
                        } catch {}
                    }, { once: true });
                    const clearBootPoster = () => {
                        try { bgVideo.removeAttribute?.("poster"); } catch {}
                    };
                    bgVideo.addEventListener("playing", clearBootPoster, { once: true });
                    bgVideo.addEventListener("loadeddata", clearBootPoster, { once: true });
                }
                markLiveVideoBootIntent();
                bgVideo.play().catch(() => {
                    clearLiveVideoBootIntent();
                    if (typeof syncLiveFxBudgetAndBlurFlags === "function") syncLiveFxBudgetAndBlurFlags();
                });
            }
            if (!bgVideo?.src || Number(bgVideo.readyState || 0) >= 2) {
                return finalizeReady();
            }
            return new Promise((resolve) => {
                let done = false;
                const finish = () => {
                    if (!done) {
                        done = true;
                        clearTimeout(tid);
                        finalizeReady().then(resolve);
                    }
                };
                const tid = setTimeout(() => { if (!done) { done = true; resolve(true); } }, limitMs);
                bgVideo.addEventListener?.("loadeddata", finish, { once: true });
                bgVideo.addEventListener?.("canplay", finish, { once: true });
                bgVideo.addEventListener?.("error", finish, { once: true });
            });
        }
    } catch {}
    return Promise.resolve(true);
};

// 3D Cursor Parallax, Weather Overlay & Sound state (declared before initial applyVisualVars call)
let liveWeatherEffect = "";
let liveWeatherMeta = null;
let weatherFetchInFlight = null;
let lastWeatherFetchCity = "";
let lastWeatherFetchTs = 0;
let weatherAutoSyncTimer = null;

let targetNormX = (__wpBoot.initialParallax && Number.isFinite(Number(__wpBoot.initialParallax.nx)))
    ? Math.max(-1, Math.min(1, Number(__wpBoot.initialParallax.nx)))
    : 0;
let targetNormY = (__wpBoot.initialParallax && Number.isFinite(Number(__wpBoot.initialParallax.ny)))
    ? Math.max(-1, Math.min(1, Number(__wpBoot.initialParallax.ny)))
    : 0;
let curPxX = 0;
let curPxY = 0;
let initialParallaxSynced = false;
let parallaxSettled = true;
let depthParticles = [];
let depthParticlesViewportKey = "";
let depthParticlesPaintedKey = "";
let weatherParticles = [];
let weatherSplashes = [];
let weatherActiveModeKey = "";
let weatherLightningAlpha = 0;
let weatherNextLightningTs = 0;
let weatherLastDrawTs = 0;
let weatherHiddenSinceTs = 0;
let weatherInsetDirty = true;
let lastWeatherInsetSig = "";
const weatherInsetCache = {
    left: 0,
    top: 0,
    vw: 0,
    vh: 0,
    ts: 0,
};
let fxLastFrameTs = 0;
let fxLastRenderTs = 0;
let fxLastDocHidden = typeof document !== "undefined" && Boolean(document.hidden || document.visibilityState === "hidden");
let fxRafId = null;
let fxRafIsTimer = false;
let fxVideoCbId = null;
let fxRafDepth = 0;
let fxSyncRafDetected = false;

const PARALLAX_CANVAS_PAD_PX = 96;
const FX_MIN_FRAME_MS = 15.0; // ~48-60fps cap across 60/120/144/165/240Hz displays without 60Hz judder
const PARALLAX_SETTLE_EPS_PX = 0.35;
const fxMetricsCache = {
    vw: 1280,
    vh: 800,
    strength: 1.0,
    maxPx: 28,
    overscanScale: 1,
    blurScale: 1,
    effScaleStr: "1.0000",
    valid: false,
};

const WEATHER_AUTO_REFRESH_MS = 30 * 60 * 1000;
const WEATHER_VALID_EFFECTS = new Set(["rain", "storm", "snow", "wind", "fog"]);
const weatherAudioState = {
    ctx: null,
    modeBuffers: new Map(),
    modeLoads: new Map(),
    activeSource: null,
    activeMode: "",
    hpFilter: null,
    lpFilter: null,
    masterGain: null,
    mode: "",
};

let lastMediaScaleStr = "1.0000";
let lastActiveParallaxTarget = null;
let lastMediaTransformStr = "";
let lastFarTransformStr = "";
let lastNearTransformStr = "";
let lastWeatherTransformStr = "";

function getActiveParallaxMediaTarget() {
    const bgMode = resolveBgModeLocal();
    if (bgMode === "shader") return shaderCanvas;
    if (bgMode === "wallpaper") return activeMediaEl === sceneImg ? sceneImg : bgVideo;
    return null;
}

function resetInactiveParallaxTargets(activeTarget, clearAll = false) {
    for (const el of [bgVideo, sceneImg, shaderCanvas]) {
        if (!el || !el.style) continue;
        if (!clearAll && el === activeTarget) continue;
        if (!clearAll && activeTarget === bgVideo && el === sceneImg && el.getAttribute?.("data-agy-video-poster") === "1") {
            continue;
        }
        if (el.style.transform) el.style.transform = "";
        if (el.style.willChange) el.style.willChange = "";
    }
}

function applyParallaxLayerVars(pxX = 0, pxY = 0, parallaxScale = 1) {
    const blurScale = state.videoBlur > 0 ? (1 + state.videoBlur * 0.003) : 1;
    const parallaxConfigured = Boolean(state.parallaxEnabled && !state.reduceMotion && resolveBgModeLocal() !== "solid");
    const active = isParallaxActive();
    const keepFrozenPose = !active && parallaxConfigured;
    const effScale = Math.max(blurScale, (active || keepFrozenPose) ? (Number(parallaxScale) || 1) : 1);
    const effScaleStr = effScale.toFixed(4);
    lastMediaScaleStr = effScaleStr;
    const activeTarget = getActiveParallaxMediaTarget();

    if (!active && !keepFrozenPose) {
        resetInactiveParallaxTargets(activeTarget, true);
        if (activeTarget && activeTarget.style && blurScale > 1 && resolveBgModeLocal() === "wallpaper") {
            const blurTf = "translate3d(0px, 0px, 0) scale(" + effScaleStr + ")";
            if (activeTarget.style.transform !== blurTf) activeTarget.style.transform = blurTf;
            if (activeTarget === bgVideo && sceneImg && sceneImg.style && sceneImg.getAttribute?.("data-agy-video-poster") === "1" && sceneImg.style.transform !== blurTf) {
                sceneImg.style.transform = blurTf;
            }
            lastMediaTransformStr = blurTf;
            lastActiveParallaxTarget = activeTarget;
        } else {
            lastMediaTransformStr = "";
            lastActiveParallaxTarget = null;
        }
        if (parallaxCanvas && parallaxCanvas.style) {
            if (lastFarTransformStr) {
                parallaxCanvas.style.transform = "";
                lastFarTransformStr = "";
            }
            if (parallaxCanvas.style.willChange) parallaxCanvas.style.willChange = "";
        }
        if (parallaxFgCanvas && parallaxFgCanvas.style) {
            if (lastNearTransformStr) {
                parallaxFgCanvas.style.transform = "";
                lastNearTransformStr = "";
            }
            if (parallaxFgCanvas.style.willChange) parallaxFgCanvas.style.willChange = "";
        }
        if (weatherCanvas && weatherCanvas.style && lastWeatherTransformStr) {
            weatherCanvas.style.transform = "";
            lastWeatherTransformStr = "";
        }
        return;
    }

        if (lastActiveParallaxTarget !== activeTarget) {
            resetInactiveParallaxTargets(activeTarget, false);
            lastActiveParallaxTarget = activeTarget;
            lastMediaTransformStr = "";
        }
        if ((active || keepFrozenPose) && !initialParallaxSynced) {
            initialParallaxSynced = true;
            if ((targetNormX !== 0 || targetNormY !== 0) && curPxX === 0 && curPxY === 0) {
                if (!fxMetricsCache.valid) refreshFxMetricsCache();
                curPxX = -targetNormX * fxMetricsCache.maxPx;
                curPxY = -targetNormY * fxMetricsCache.maxPx * 0.78;
                pxX = curPxX;
                pxY = curPxY;
            }
        }

    const xNum = Number(pxX) || 0;
    const yNum = Number(pxY) || 0;
    if (!active) parallaxSettled = true;
    const wantWillChange = parallaxSettled ? "" : "transform";
    if (activeTarget && activeTarget.style) {
        const mediaTf = "translate3d(" + xNum.toFixed(1) + "px, " + yNum.toFixed(1) + "px, 0) scale(" + effScaleStr + ")";
        if (activeTarget.style.willChange !== wantWillChange) activeTarget.style.willChange = wantWillChange;
        if (lastMediaTransformStr !== mediaTf || activeTarget.style.transform !== mediaTf) {
            lastMediaTransformStr = mediaTf;
            activeTarget.style.transform = mediaTf;
        }
        if (activeTarget === bgVideo && sceneImg && sceneImg.style && (sceneImg.getAttribute?.("data-agy-video-poster") === "1" || sceneImg.style.opacity === "1")) {
            if (sceneImg.style.willChange !== wantWillChange) sceneImg.style.willChange = wantWillChange;
            if (sceneImg.style.transform !== mediaTf) sceneImg.style.transform = mediaTf;
        }
    }

    if (parallaxCanvas && parallaxCanvas.style) {
        const farTf = "translate3d(" + (-xNum * 0.38).toFixed(1) + "px, " + (-yNum * 0.38).toFixed(1) + "px, 0)";
        if (parallaxCanvas.style.willChange !== wantWillChange) parallaxCanvas.style.willChange = wantWillChange;
        if (lastFarTransformStr !== farTf) {
            lastFarTransformStr = farTf;
            parallaxCanvas.style.transform = farTf;
        }
    }
    if (parallaxFgCanvas && parallaxFgCanvas.style) {
        const nearTf = "translate3d(" + (-xNum * 0.95).toFixed(1) + "px, " + (-yNum * 0.95).toFixed(1) + "px, 0)";
        if (parallaxFgCanvas.style.willChange !== wantWillChange) parallaxFgCanvas.style.willChange = wantWillChange;
        if (lastNearTransformStr !== nearTf) {
            lastNearTransformStr = nearTf;
            parallaxFgCanvas.style.transform = nearTf;
        }
    }
    if (isWeatherActive() && weatherInsetCache.ts <= 0) {
        try { refreshWeatherCanvasInset(false); } catch {}
    }
    if (weatherCanvas && weatherCanvas.style && lastWeatherTransformStr) {
        weatherCanvas.style.transform = "";
        lastWeatherTransformStr = "";
    }
}
function applyVideoFilterFast() {
    const filterParts = [];
    if (state.videoBlur > 0) filterParts.push("blur(" + state.videoBlur + "px)");
    if (Math.abs(state.videoSat - 1) > 0.01) filterParts.push("saturate(" + state.videoSat + ")");
    if (Math.abs(state.videoContrast - 1) > 0.01) filterParts.push("contrast(" + state.videoContrast + ")");
    const filterStr = filterParts.length > 0 ? filterParts.join(" ") : "none";
    const videoMatchesBake = Boolean(
        activeVideoBakedFilter &&
        state.videoBlur <= 0 &&
        Math.abs(state.videoSat - Number(activeVideoBakedFilter.sat ?? 1)) < 0.02 &&
        Math.abs(state.videoContrast - Number(activeVideoBakedFilter.con ?? 1)) < 0.02
    );
    // If user moved saturation/contrast sliders away from baked proxy values, swap cleanly to raw stream to avoid double-filtering
    if (activeVideoBakedFilter && !videoMatchesBake && activeMediaEl === bgVideo && bgVideo.src && !String(bgVideo.src).includes("raw=1")) {
        activeVideoBakedFilter = null;
        const baseSrc = String(currentStreamUrl || bgVideo.src).replace(/([?&])(vp|raw)=[^&]*/g, "").replace(/[?&]$/, "");
        const rawUrl = baseSrc + (baseSrc.includes("?") ? "&raw=1" : "?raw=1");
        const resumeAt = Number.isFinite(bgVideo.currentTime) ? bgVideo.currentTime : 0;
        const wasPlaying = !bgVideo.paused && !state.paused && !state.staticWallpaperMode;
        currentStreamUrl = rawUrl;
        bgVideo.src = rawUrl;
        if (resumeAt > 0.25 && typeof bgVideo.addEventListener === "function") {
            bgVideo.addEventListener("loadedmetadata", () => {
                try {
                    if (Number.isFinite(bgVideo.duration) && resumeAt < bgVideo.duration - 0.5) bgVideo.currentTime = resumeAt;
                } catch {}
            }, { once: true });
        }
        if (wasPlaying) bgVideo.play().catch(() => {});
    }
    const nextBgVideoFilter = videoMatchesBake ? "none" : filterStr;
    if (bgVideo.style.filter !== nextBgVideoFilter) {
        bgVideo.style.filter = nextBgVideoFilter;
    }
    if (lastVideoFilterStr !== filterStr) {
        lastVideoFilterStr = filterStr;
        if (bakedSceneImgBlobUrl && sceneImg.src === bakedSceneImgBlobUrl && sceneImgRawSrc) {
            revokeBakedSceneImgBlob();
            sceneImg.src = sceneImgRawSrc;
        }
        sceneImg.style.filter = filterStr;
        if (activeMediaEl === sceneImg && sceneImg.src && !String(sceneImg.src).startsWith("blob:")) {
            scheduleBakeStaticSceneImg(260);
        }
    }
    if (typeof syncParallaxTransformOnly === "function") {
        syncParallaxTransformOnly();
    } else {
        applyParallaxLayerVars(0, 0, 1);
    }
}

let lastAudioKey = "";
function applyVideoAudio() {
    const vol = Math.max(0, Math.min(1, Number(state.wallpaperVolume) || 0));
    const muted = state.muted || vol <= 0.001;
    const key = vol.toFixed(3) + "|" + (muted ? "1" : "0");
    if (key === lastAudioKey) return;
    lastAudioKey = key;
    bgVideo.volume = vol;
    bgVideo.muted = muted;
}

const loadedFontUrls = new Set();
function buildFontFacesCss(fonts) {
    if (!Array.isArray(fonts) || !fonts.length) return "";
    return fonts.map((f) => {
        if (!f || !f.family || !f.urlPath) return "";
        const url = withToken(BASE_URL + f.urlPath);
        const safeFam = String(f.family).replace(/["\\]/g, "");
        const fmt = String(f.format || "truetype").replace(/[^a-z0-9-]/gi, "");
        return '@font-face{font-family:"' + safeFam + '";src:url("' + url + '") format("' + fmt + '");font-weight:100 900;font-style:normal;font-display:swap;}';
    }).filter(Boolean).join("\n");
}

function registerCustomFonts(fonts) {
    const list = Array.isArray(fonts) ? fonts : [];
    state.customFonts = list;
    const cssText = buildFontFacesCss(list);
    let docStyle = document.getElementById("agy-custom-fonts-css");
    if (!docStyle) {
        docStyle = document.createElement("style");
        docStyle.id = "agy-custom-fonts-css";
        (document.head || document.documentElement).appendChild(docStyle);
    }
    docStyle.textContent = cssText;

    if (shadowHost && shadowHost.shadowRoot) {
        let shStyle = shadowHost.shadowRoot.getElementById("agy-shadow-custom-fonts-css");
        if (!shStyle) {
            shStyle = document.createElement("style");
            shStyle.id = "agy-shadow-custom-fonts-css";
            shadowHost.shadowRoot.prepend(shStyle);
        }
        shStyle.textContent = cssText;
    }

    if (typeof FontFace === "function" && document.fonts && typeof document.fonts.add === "function") {
        for (const f of list) {
            if (!f || !f.family || !f.urlPath) continue;
            const url = withToken(BASE_URL + f.urlPath);
            if (loadedFontUrls.has(url)) continue;
            loadedFontUrls.add(url);
            try {
                const ff = new FontFace(f.family, 'url("' + url + '")', { display: "swap" });
                document.fonts.add(ff);
                if (typeof ff.load === "function") ff.load().catch(() => {});
            } catch {}
        }
    }
    try {
        window.dispatchEvent(new CustomEvent("agy-fonts-sync", { detail: { cssText, fonts: list } }));
    } catch {}
}
registerCustomFonts(state.customFonts);

// Mirror markdown @layer base list overrides into a document <style> element so Blink's DOM Author CascadeLayerMap
// unconditionally shares compiled_tailwind.css's layer ordering across every Electron webview build.
(function ensureMarkdownOverrideStyle() {
    try {
        const mdCss = String(__wpBoot.markdownOverrideCss || "");
        let mdStyle = document.getElementById("agy-md-override-css");
        if (!mdStyle) {
            mdStyle = document.createElement("style");
            mdStyle.id = "agy-md-override-css";
            (document.head || document.documentElement).appendChild(mdStyle);
        }
        if (mdStyle.textContent !== mdCss) mdStyle.textContent = mdCss;
    } catch {}
})();

function computeResolvedPalette() {
    const effectiveMode = resolveEffectiveThemeMode();
    const prof = getThemeColorProfile(effectiveMode);
    const tintRgb = resolveEffectiveTintRgb();
    const activeAccRgb = !state.adaptiveAccent
        ? hexToRgbTriplet(resolveEffectiveAccentHex(), BASE_THEME.accentRgb)
        : (state.adaptiveRgb || lastAccentRgb || BASE_THEME.accentRgb);
    return buildUiDesignTokens({
        effectiveMode,
        tintRgb,
        accentRgb: activeAccRgb,
        uiContrast: state.uiContrast,
        panelAlpha: state.panelAlpha,
        reduceBackdropBlur: Boolean(state.reduceBackdropBlur || Number(state.panelBlurPx) <= 0),
        panelBlurPx: state.panelBlurPx,
        useCustomText: prof.useText,
        customTextHex: prof.textHex,
    });
}

// ===== WCAG Syntax Highlighting Adapter for Code Blocks, File Viewer & Diff Viewer =====
const CODE_SYNTAX_CONTAINER_SEL = '.code-line, .code-block, .prose pre, .file-viewer-root, [data-testid="file-viewer"], .diff-view-mode-detail, [data-file-uri]';
let codeAdaptScheduled = false;
function resolveCodeBoxSurfaceRgb(box, pal) {
    if (!box) return pal.tintRgb;
    try {
        if (box.closest && box.closest(".vs-dark, .hc-black, .monaco-editor.vs-dark, .monaco-editor.hc-black")) {
            return "18, 20, 26";
        }
        if (pal.isLightSurface && typeof getComputedStyle === "function") {
            const bgNodes = [box, box.closest ? box.closest(".monaco-editor, .cm-editor, .code-block, .file-viewer-root, pre > .rounded-xl") : null].filter(Boolean);
            for (const node of bgNodes) {
                const cs = getComputedStyle(node);
                const bgStr = cs && (cs.backgroundColor || cs.background);
                if (!bgStr || bgStr === "transparent" || bgStr === "rgba(0, 0, 0, 0)") continue;
                const parsed = parseCssColorWithAlpha(bgStr, box.ownerDocument || document);
                if (!parsed || !Number.isFinite(parsed.a) || parsed.a < 0.45) continue;
                if (relativeLuminance(parsed.rgb) < 0.42) {
                    return blendRgbOver(parsed.rgb, parsed.a, parseRgb(pal.tintRgb, [250, 251, 254])).join(", ");
                }
            }
        }
    } catch {}
    return pal.tintRgb;
}

const LARGE_CODE_CONTAINER_SEL = '.file-viewer-root, [data-testid="file-viewer"], .diff-view-mode-detail, [data-file-uri]';
function collectSyntaxContainers(docRef, roots, surfaceAncOut = null) {
    if (!roots || roots.length === 0) {
        return docRef.querySelectorAll ? Array.from(docRef.querySelectorAll(CODE_SYNTAX_CONTAINER_SEL)) : [];
    }
    const out = [];
    const seenBoxes = new Set();
    for (const root of roots) {
        if (!root || root.nodeType !== 1) continue;
        if (root.isConnected === false) continue;
        if (typeof root.closest === "function" && root.closest(".monaco-editor, .monaco-diff-editor")) continue;
        const isRootBox = typeof root.matches === "function" && root.matches(CODE_SYNTAX_CONTAINER_SEL);
        if (isRootBox) {
            if (!seenBoxes.has(root)) { seenBoxes.add(root); out.push(root); }
        }
        if (typeof root.closest === "function") {
            const ancBox = root.closest(CODE_SYNTAX_CONTAINER_SEL);
            if (ancBox) {
                const isLargeAnc = typeof ancBox.matches === "function" && ancBox.matches(LARGE_CODE_CONTAINER_SEL);
                if (isLargeAnc && !isRootBox) {
                    // Never escalate a single scrolled row/mutation inside a large diff/file viewer into scanning the whole file!
                    if (!seenBoxes.has(root)) {
                        seenBoxes.add(root);
                        out.push(root);
                        if (surfaceAncOut) surfaceAncOut.set(root, ancBox);
                    }
                } else if (!seenBoxes.has(ancBox)) {
                    seenBoxes.add(ancBox);
                    out.push(ancBox);
                }
            }
        }
        if (typeof root.querySelectorAll === "function") {
            const nested = root.querySelectorAll(CODE_SYNTAX_CONTAINER_SEL);
            for (let i = 0; i < nested.length; i++) {
                if (!seenBoxes.has(nested[i])) { seenBoxes.add(nested[i]); out.push(nested[i]); }
            }
        }
    }
    return out;
}

function collectNonMonacoColorSpans(box) {
    if (!box) return [];
    const hasMonaco = typeof box.querySelector === "function" && Boolean(box.querySelector(".monaco-editor, .monaco-diff-editor"));
    if (!hasMonaco && typeof box.querySelectorAll === "function") {
        return box.querySelectorAll("span, [style*='color']");
    }
    const out = [];
    const walk = (node) => {
        if (!node || node.nodeType !== 1) return;
        if (typeof node.matches === "function" && node.matches(".monaco-editor, .monaco-diff-editor")) return;
        if (node !== box && (node.tagName === "SPAN" || (node.style && (node.style.color || (typeof node.style.getPropertyValue === "function" && node.style.getPropertyValue("color")))))) {
            out.push(node);
        }
        const ch = node.children;
        if (ch && ch.length) {
            for (let i = 0; i < ch.length; i++) walk(ch[i]);
        }
    };
    walk(box);
    return out;
}

function adaptCodeSyntaxColors(docRef = document, roots = null, precomputedPal = null) {
    if (!docRef || !docRef.querySelectorAll) return 0;
    const surfaceAncMap = new WeakMap();
    const containers = collectSyntaxContainers(docRef, roots, surfaceAncMap);
    if (!containers || !containers.length) return 0;
    const pal = precomputedPal || computeResolvedPalette();
    const minRatio = pal.highContrast ? 5.5 : 4.8;
    let adaptedCount = 0;
    const seen = new Set();
    const writes = [];
    const boxSurfaceCache = new Map();
    for (let bIdx = 0; bIdx < containers.length; bIdx++) {
        const box = containers[bIdx];
        if (!box || !box.querySelectorAll) continue;
        if (box.id === "agy-wp-shadow-host" || box.id === "agy-extras-shadow-host") continue;
        if (typeof box.matches === "function" && box.matches(".monaco-editor, .monaco-diff-editor")) continue;
        const surfLookupBox = surfaceAncMap.get(box) || box;
        let boxSurfaceRgb = boxSurfaceCache.get(surfLookupBox);
        if (boxSurfaceRgb === undefined) {
            boxSurfaceRgb = resolveCodeBoxSurfaceRgb(surfLookupBox, pal);
            boxSurfaceCache.set(surfLookupBox, boxSurfaceRgb);
        }
        const spans = collectNonMonacoColorSpans(box);
        for (let sIdx = 0; sIdx < spans.length; sIdx++) {
            const el = spans[sIdx];
            if (!el || seen.has(el)) continue;
            seen.add(el);
            if (!el.style || typeof el.style.getPropertyValue !== "function") continue;
            if (el.closest && el.closest(".monaco-editor, .monaco-diff-editor")) {
                if (el.getAttribute("data-agy-code-adapted") === "1") {
                    writes.push({ el, action: "revert", origCol: el.getAttribute("data-agy-orig-color") || "" });
                }
                continue;
            }
            if (el.closest && el.closest("button, [role='button'], [role='menuitem'], [role='tab'], [role='toolbar']") && !el.closest(".code-line, .code-block, .prose pre")) {
                continue;
            }
            const isAdapted = el.getAttribute("data-agy-code-adapted") === "1";
            const inlineCol = (el.style.getPropertyValue("color") || el.style.color || "").trim();
            const origAttr = el.getAttribute("data-agy-orig-color");
            const prevAdaptedCol = (el.getAttribute("data-agy-adapted-color") || "").trim();
            let origCol = origAttr ? origAttr.trim() : "";
            let saveOrig = false;
            if (!isAdapted) {
                if (!inlineCol) continue;
                origCol = inlineCol;
                saveOrig = true;
            } else if (inlineCol && prevAdaptedCol && inlineCol !== prevAdaptedCol) {
                origCol = inlineCol;
                saveOrig = true;
            } else if (!origCol) {
                continue;
            }
            const fixed = ensureReadableSyntaxColor(origCol, boxSurfaceRgb, minRatio);
            if (fixed) {
                adaptedCount++;
                if (!isAdapted || prevAdaptedCol !== fixed || inlineCol !== fixed || saveOrig) {
                    writes.push({ el, action: "adapt", origCol, fixed, saveOrig });
                }
            } else if (isAdapted) {
                writes.push({ el, action: "revert", origCol });
            }
        }
    }
    for (let i = 0; i < writes.length; i++) {
        const w = writes[i];
        if (w.action === "adapt") {
            if (w.saveOrig) w.el.setAttribute("data-agy-orig-color", w.origCol);
            w.el.setAttribute("data-agy-adapted-color", w.fixed);
            w.el.style.setProperty("color", w.fixed, "important");
            w.el.setAttribute("data-agy-code-adapted", "1");
        } else {
            if (w.origCol) w.el.style.setProperty("color", w.origCol);
            w.el.removeAttribute("data-agy-code-adapted");
            w.el.removeAttribute("data-agy-adapted-color");
        }
    }
    return adaptedCount;
}

const BROWSER_NAV_BTN_RE = /\b(?:back|forward|reload|refresh|go back|go forward|stop loading|назад|впер[её]д|обновить|остановить)\b/i;
const BROWSER_AUX_BTN_RE = /\b(?:new tab|add tab|close|fullscreen|maximize|minimize|dock|panel|sidebar|split|закрыть|новая вкладка|развернуть|панель)\b/i;
const BROWSER_URL_TEXT_RE = /^(?:https?:\/\/|about:|chrome:|data:|file:|localhost(?::\d+)?\b|[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/|$))/i;
const BROWSER_PILL_CLS_RE = /\b(?:rounded|border)\b/i;

function isBrowserElementVisible(el, docRef = document) {
    if (!el || el.nodeType !== 1) return null;
    if (typeof el.hasAttribute === "function" && el.hasAttribute("hidden")) return null;
    const winRef = docRef.defaultView || (typeof window !== "undefined" ? window : null);
    let cur = el;
    while (cur && cur.nodeType === 1 && cur !== docRef.documentElement) {
        if (typeof cur.hasAttribute === "function" && cur.hasAttribute("hidden")) return null;
        if (cur.style && cur.style.display === "none") return null;
        if (winRef && typeof winRef.getComputedStyle === "function") {
            try {
                const cs = winRef.getComputedStyle(cur);
                if (cs && (cs.display === "none" || cs.visibility === "hidden")) return null;
            } catch {}
        }
        cur = cur.parentElement;
    }
    if (typeof el.getBoundingClientRect !== "function") return null;
    const r = el.getBoundingClientRect();
    if (!r || !Number.isFinite(r.left) || !Number.isFinite(r.top)) return null;
    const rawW = Number.isFinite(r.width) ? r.width : (Number.isFinite(r.right) ? (r.right - r.left) : 0);
    const rawH = Number.isFinite(r.height) ? r.height : (Number.isFinite(r.bottom) ? (r.bottom - r.top) : 0);
    if (rawW < 4 || rawH < 4) return null;
    const vw = Math.max(0, Number(winRef && winRef.innerWidth) || Number(docRef.documentElement && docRef.documentElement.clientWidth) || 0);
    const vh = Math.max(0, Number(winRef && winRef.innerHeight) || Number(docRef.documentElement && docRef.documentElement.clientHeight) || 0);
    if (vw <= 0 || vh <= 0) return null;
    const rawRight = Number.isFinite(r.right) ? r.right : (r.left + rawW);
    const rawBottom = Number.isFinite(r.bottom) ? r.bottom : (r.top + rawH);
    const left = Math.max(0, Math.min(vw, Math.round(r.left)));
    const top = Math.max(0, Math.min(vh, Math.round(r.top)));
    const right = Math.max(left, Math.min(vw, Math.round(rawRight)));
    const bottom = Math.max(top, Math.min(vh, Math.round(rawBottom)));
    if (right - left < 4 || bottom - top < 4) return null;
    return { el, r: { left: r.left, top: r.top, right: rawRight, bottom: rawBottom, width: rawW, height: rawH }, left, top, right, bottom, vw, vh };
}

function buildWallpaperClipPath(holes) {
    if (!holes || holes.length === 0) return "none";
    const pts = ["0% 0%", "100% 0%", "100% 100%", "0% 100%", "0% 0%"];
    for (let i = 0; i < holes.length; i++) {
        const h = holes[i];
        if (!h) continue;
        if (h.left <= 0 && h.top <= 0 && h.right >= h.vw && h.bottom >= h.vh) {
            return "inset(100%)";
        }
        const l = h.left + "px";
        const t = h.top + "px";
        const r = h.right + "px";
        const b = h.bottom + "px";
        pts.push("0% " + t, l + " " + t, l + " " + b, r + " " + b, r + " " + t, l + " " + t, "0% " + t, "0% 0%");
    }
    return "polygon(evenodd, " + pts.join(", ") + ")";
}


var pendingHiddenDomSync = false;
var scheduleCodeSyntaxAdaptFn = null;
const MAX_PENDING_HIDDEN_ROOTS = 24;
const pendingHiddenDirty = {
    full: false,
    browser: false,
    editor: false,
    surfaces: false,
    fullSyntax: false,
    fullPills: false,
    fullSurfaces: false,
    fullEditor: false,
    syntaxRoots: new Set(),
    pillRoots: new Set(),
    surfaceRoots: new Set(),
    editorRoots: new Set(),
};
function resetPendingHiddenDirty() {
    pendingHiddenDomSync = false;
    pendingHiddenDirty.full = false;
    pendingHiddenDirty.browser = false;
    pendingHiddenDirty.editor = false;
    pendingHiddenDirty.surfaces = false;
    pendingHiddenDirty.fullSyntax = false;
    pendingHiddenDirty.fullPills = false;
    pendingHiddenDirty.fullSurfaces = false;
    pendingHiddenDirty.fullEditor = false;
    pendingHiddenDirty.syntaxRoots.clear();
    pendingHiddenDirty.pillRoots.clear();
    pendingHiddenDirty.surfaceRoots.clear();
    pendingHiddenDirty.editorRoots.clear();
}
function addBoundedHiddenRoot(setRef, node, overflowFlag) {
    if (!node || pendingHiddenDirty[overflowFlag]) return;
    setRef.add(node);
    if (setRef.size > MAX_PENDING_HIDDEN_ROOTS) {
        setRef.clear();
        pendingHiddenDirty[overflowFlag] = true;
    }
}
function queueHiddenDirty(opts = null) {
    pendingHiddenDomSync = true;
    if (!opts || opts.full === true) {
        pendingHiddenDirty.full = true;
        return;
    }
    if (opts.browser) pendingHiddenDirty.browser = true;
    if (opts.editor) {
        pendingHiddenDirty.editor = true;
        if (opts.editorRoot) addBoundedHiddenRoot(pendingHiddenDirty.editorRoots, opts.editorRoot, "fullEditor");
        else pendingHiddenDirty.fullEditor = true;
    }
    if (opts.surfaces) {
        pendingHiddenDirty.surfaces = true;
        const sRoot = opts.surfaceRoot || opts.root;
        if (sRoot) addBoundedHiddenRoot(pendingHiddenDirty.surfaceRoots, sRoot, "fullSurfaces");
        else pendingHiddenDirty.fullSurfaces = true;
    }
    if (opts.syntaxRoot) addBoundedHiddenRoot(pendingHiddenDirty.syntaxRoots, opts.syntaxRoot, "fullSyntax");
    const pRoot = opts.pillRoot || opts.root;
    if (pRoot) addBoundedHiddenRoot(pendingHiddenDirty.pillRoots, pRoot, "fullPills");
    if (opts.fullSyntax) pendingHiddenDirty.fullSyntax = true;
    if (opts.fullPills) pendingHiddenDirty.fullPills = true;
}
let dirtySyntaxRoots = new Set();
let dirtyPillRoots = new Set();
let dirtySurfaceRoots = new Set();
let dirtyEditorRoots = new Set();
let dirtyFullSyntax = false;
let dirtyFullPills = false;
let dirtyFullSurfaces = false;
let dirtyFullEditor = false;
let dirtyEditorScan = false;
let dirtySurfaceScan = false;
let dirtyBrowserScan = false;

function scheduleCodeSyntaxAdapt(opts = null) {
    const full = !opts || opts.full === true;
    if (full) {
        dirtyFullSyntax = true;
        dirtyFullPills = true;
        dirtyFullSurfaces = true;
        dirtyFullEditor = true;
        dirtyEditorScan = true;
        dirtySurfaceScan = true;
        dirtyBrowserScan = true;
        dirtySyntaxRoots.clear();
        dirtyPillRoots.clear();
        dirtySurfaceRoots.clear();
        dirtyEditorRoots.clear();
    } else {
        if (opts.editor) {
            dirtyEditorScan = true;
            if (opts.editorRoot) dirtyEditorRoots.add(opts.editorRoot);
            else dirtyFullEditor = true;
        }
        if (opts.surfaces) {
            dirtySurfaceScan = true;
            if (opts.surfaceRoot) dirtySurfaceRoots.add(opts.surfaceRoot);
            else dirtyFullSurfaces = true;
        }
        if (opts.browser) dirtyBrowserScan = true;
        if (opts.syntaxRoot) dirtySyntaxRoots.add(opts.syntaxRoot);
        if (opts.pillRoot) dirtyPillRoots.add(opts.pillRoot);
        if (opts.fullSyntax) dirtyFullSyntax = true;
        if (opts.fullPills) dirtyFullPills = true;
    }
    if (codeAdaptScheduled) return;
    codeAdaptScheduled = true;
    const run = () => {
        codeAdaptScheduled = false;
        const doEditor = dirtyEditorScan;
        const doSurface = dirtySurfaceScan;
        const doBrowser = dirtyBrowserScan;
        const doFullSyntax = dirtyFullSyntax;
        const doFullPills = dirtyFullPills;
        const doFullSurfaces = dirtyFullSurfaces;
        const doFullEditor = dirtyFullEditor;
        const syntaxRoots = doFullSyntax ? null : (dirtySyntaxRoots.size > 0 ? Array.from(dirtySyntaxRoots) : null);
        const pillRoots = doFullPills ? null : (dirtyPillRoots.size > 0 ? Array.from(dirtyPillRoots) : null);
        const surfaceRoots = doFullSurfaces ? null : (dirtySurfaceRoots.size > 0 ? Array.from(dirtySurfaceRoots) : null);
        const editorRoots = doFullEditor ? null : (dirtyEditorRoots.size > 0 ? Array.from(dirtyEditorRoots) : null);
        dirtyEditorScan = false;
        dirtySurfaceScan = false;
        dirtyBrowserScan = false;
        dirtyFullSyntax = false;
        dirtyFullPills = false;
        dirtyFullSurfaces = false;
        dirtyFullEditor = false;
        dirtySyntaxRoots.clear();
        dirtyPillRoots.clear();
        dirtySurfaceRoots.clear();
        dirtyEditorRoots.clear();
        try {
            if (doBrowser) syncBrowserUi(document);
            if (doEditor) syncEditorPaneTags(document, editorRoots);
            if (doSurface) syncPanelSurfaces(document, surfaceRoots);
            if (doFullSyntax || syntaxRoots || doFullPills || pillRoots) {
                const pal = computeResolvedPalette();
                if (doFullSyntax || syntaxRoots) adaptCodeSyntaxColors(document, doFullSyntax ? null : syntaxRoots, pal);
                if (doFullPills || pillRoots) syncLightDarkPills(document, pal, doFullPills ? null : pillRoots);
            }
        } catch {}
    };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(run);
    else setTimeout(run, 16);
}
scheduleCodeSyntaxAdaptFn = scheduleCodeSyntaxAdapt;

let lastPrivacySyncSig = "";
let lastSurfaceSyntaxSig = "";
let lastTypographySyncSig = "";
let lastAppliedConfigSig = "";
let pendingDeferredDomSync = false;

function computeConfigVisualSig(obj) {
    if (!obj || typeof obj !== "object") return "";
    const keys = [
        "themeMode", "uiContrast", "bgMode", "wallpaperEnabled", "staticWallpaperMode",
        "shaderPresetId", "shaderCustomCode", "shaderSpeed", "shaderScale", "shaderReactivity",
        "useCustomBg", "customBgHex", "useCustomText", "customTextHex",
        "darkUseCustomBg", "darkCustomBgHex", "darkUseCustomText", "darkCustomTextHex", "darkCustomAccentHex",
        "lightUseCustomBg", "lightCustomBgHex", "lightUseCustomText", "lightCustomTextHex", "lightCustomAccentHex",
        "customAccentHex", "autoContrast", "adaptiveAccent", "adaptiveRgb", "accentRgb", "tintRgb",
        "dim", "videoBlur", "panelAlpha", "panelBlurPx", "playbackRate", "videoSat", "videoContrast", "videoFit",
        "uiFontChoice", "fontSizePx", "radiusPx", "reduceBackdropBlur", "reduceMotion",
        "parallaxEnabled", "parallaxStrength",
        "weatherMode", "weatherCity", "weatherIntensity", "weatherSoundEnabled", "weatherVolume",
        "globalShortcutsEnabled", "globalShortcutTabs", "globalShortcutPrivacy", "globalShortcutSummon",
        "privacyMode", "privacyRevealMode", "privacyHideStyle", "privacyHidePaths",
        "showTopTabBar", "stopServerOnTabClose", "accountStartupMode", "primaryAccountId",
        "lang", "currentId", "currentIndex", "paused", "muted", "wallpaperVolume",
        "mediaFilter", "hideMature", "hideLowRes", "playMode", "timerMinutes",
    ];
    return keys.map((k) => {
        const v = obj[k];
        return v === undefined ? "" : String(v);
    }).join("|") + "|h:" + (Array.isArray(obj.hiddenIds) ? obj.hiddenIds.join(",") : "");
}

function computeWallpaperBoostAndScrim(isLightSurface, highContrast) {
    const plainBg = resolveBgModeLocal() === "solid";
    const safeDarkLuma = Number.isFinite(Number(state.wallpaperDarkLuma)) ? Number(state.wallpaperDarkLuma) : 255;
    const safeBrightLuma = Number.isFinite(Number(state.wallpaperBrightLuma)) ? Number(state.wallpaperBrightLuma) : 0;
    const rawBoost = (!plainBg && state.autoContrast)
        ? (isLightSurface
            ? getContrastBoost(255 - safeDarkLuma, state.dim)
            : getContrastBoost(safeBrightLuma, state.dim))
        : 0;
    const boost = (!plainBg && state.autoContrast && isLightSurface && !state.wallpaperSampled)
        ? Math.max(rawBoost, Math.max(0, 0.42 - state.dim))
        : rawBoost;
    state.lumaBoost = boost;
    const effScrimOpacity = plainBg ? 0 : computeEffectiveScrimOpacity(state.dim, boost, highContrast);
    return { plainBg, boost, effScrimOpacity };
}

function applyWallpaperLayerVarsFast(skipRootVars = false) {
    const docEl = document.documentElement;
    const root = docEl.style;
    const isLightSurface = docEl.dataset?.agySurface === "light";
    const highContrast = state.uiContrast === "high";
    const { boost, effScrimOpacity } = computeWallpaperBoostAndScrim(isLightSurface, highContrast);
    const scrimOpStr = effScrimOpacity.toFixed(3);
    // Apply directly to isolated #agy-wallpaper-layer (contain: strict) so slider drags incur ZERO full-document Style Recalc!
    if (scrim && scrim.style && scrim.style.opacity !== scrimOpStr) {
        scrim.style.setProperty("opacity", scrimOpStr, "important");
    }
    if (!skipRootVars) {
        setRootVar(root, "--agy-wp-dim", String(state.dim));
        setRootVar(root, "--agy-video-blur", state.videoBlur + "px");
        setRootVar(root, "--agy-video-blur-num", String(state.videoBlur));
        setRootVar(root, "--agy-scrim-opacity", scrimOpStr);
        setRootVar(root, "--agy-luma-boost", boost.toFixed(3));
        setRootVar(root, "--agy-video-sat", String(state.videoSat));
        setRootVar(root, "--agy-video-contrast", String(state.videoContrast));
        setRootVar(root, "--agy-video-fit", state.videoFit);
    }
    applyVideoFilterFast();
    applyVideoAudio();
    if (typeof updateLumaBadge === "function") updateLumaBadge(isLightSurface);
}

let visualUpdateRaf = 0;
const visualDirty = {
    wallpaperOnly: false,
    wallpaperDrag: false,
    tokens: false,
    deferDomSync: false,
    forceDomSync: false,
    forcePrivacy: false,
};

function flushScheduledVisualUpdate() {
    visualUpdateRaf = 0;
    const doTokens = visualDirty.tokens || visualDirty.forceDomSync || visualDirty.forcePrivacy;
    const doWp = visualDirty.wallpaperOnly;
    const wpDrag = visualDirty.wallpaperDrag;
    const deferDomSync = visualDirty.deferDomSync && !visualDirty.forceDomSync;
    const forceDomSync = visualDirty.forceDomSync;
    const forcePrivacy = visualDirty.forcePrivacy;
    visualDirty.wallpaperOnly = false;
    visualDirty.wallpaperDrag = false;
    visualDirty.tokens = false;
    visualDirty.deferDomSync = false;
    visualDirty.forceDomSync = false;
    visualDirty.forcePrivacy = false;

    if (doTokens) {
        applyVisualVars({ deferDomSync, forceDomSync, forcePrivacy });
    } else if (doWp) {
        applyWallpaperLayerVarsFast(wpDrag);
    }
}

function scheduleVisualUpdate(flags = {}) {
    if (flags.wallpaperOnly) visualDirty.wallpaperOnly = true;
    if (flags.wallpaperDrag) visualDirty.wallpaperDrag = true;
    if (flags.tokens) visualDirty.tokens = true;
    if (flags.deferDomSync) visualDirty.deferDomSync = true;
    if (flags.forceDomSync) {
        visualDirty.forceDomSync = true;
        visualDirty.deferDomSync = false;
    }
    if (flags.forcePrivacy) visualDirty.forcePrivacy = true;
    if (visualUpdateRaf) return;
    if (typeof requestAnimationFrame === "function") {
        visualUpdateRaf = requestAnimationFrame(flushScheduledVisualUpdate);
    } else {
        flushScheduledVisualUpdate();
    }
}

function applyVisualVars(opts = null) {
    const docEl = document.documentElement;
    const root = docEl.style;
    const pal = computeResolvedPalette();
    const surfaceName = pal.isLightSurface ? "light" : "dark";
    const contrastName = pal.highContrast ? "high" : "default";

    setRootFlag(docEl, "agyThemeMode", pal.effectiveMode);
    setRootFlag(docEl, "agySurface", surfaceName);
    setRootFlag(docEl, "agyContrast", contrastName);
    if (lastColorScheme !== surfaceName) {
        lastColorScheme = surfaceName;
        root.colorScheme = surfaceName;
    }

    setRootVar(root, "--agy-tint-rgb", pal.tintRgb, true);
    setRootVar(root, "--agy-fg", pal.fg);
    setRootVar(root, "--agy-fg-secondary", pal.fgSecondary);
    setRootVar(root, "--agy-fg-muted", pal.fgMuted);
    setRootVar(root, "--agy-fg-subtle", pal.fgSubtle);
    setRootVar(root, "--agy-border", pal.border);
    setRootVar(root, "--agy-border-strong", pal.borderStrong);
    setRootVar(root, "--agy-divider", pal.divider);
    setRootVar(root, "--agy-hover-bg", pal.hoverBg);
    setRootVar(root, "--agy-subtle-bg", pal.subtleBg);
    setRootVar(root, "--agy-subtle-bg-strong", pal.subtleBgStrong);
    setRootVar(root, "--agy-backdrop-bg", pal.backdropBg);
    setRootVar(root, "--agy-nav-bg", pal.navBg);
    setRootVar(root, "--agy-card-bg", pal.cardBg);
    setRootVar(root, "--agy-scrim-color", pal.scrimColor);
    setRootVar(root, "--agy-scrollbar-thumb", pal.scrollbarThumb);
    setRootVar(root, "--agy-scrollbar-thumb-hover", pal.scrollbarThumbHover);
    setRootVar(root, "--agy-shadow-panel", pal.shadowPanel);
    setRootVar(root, "--agy-shadow-card", pal.shadowCard);
    setRootVar(root, "--agy-shadow-card-focus", pal.shadowCardFocus);
    setRootVar(root, "--agy-danger-fg", pal.dangerFg);
    setRootVar(root, "--agy-warn-fg", pal.warnFg);
    setRootVar(root, "--agy-ok-fg", pal.okFg);
    setRootVar(root, "--agy-code-fg", pal.codeFg);
    setRootVar(root, "--agy-diff-add-bg", pal.diffAddBg);
    setRootVar(root, "--agy-diff-add-word-bg", pal.diffAddWordBg);
    setRootVar(root, "--agy-diff-add-border", pal.diffAddBorder);
    setRootVar(root, "--agy-diff-add-fg", pal.diffAddFg);
    setRootVar(root, "--agy-diff-del-bg", pal.diffDelBg);
    setRootVar(root, "--agy-diff-del-word-bg", pal.diffDelWordBg);
    setRootVar(root, "--agy-diff-del-border", pal.diffDelBorder);
    setRootVar(root, "--agy-diff-del-fg", pal.diffDelFg);

    setRootVar(root, "--foreground", pal.fg, true);
    setRootVar(root, "--color-foreground", pal.fg, true);
    setRootVar(root, "--card-foreground", pal.fg, true);
    setRootVar(root, "--color-card-foreground", pal.fg, true);
    setRootVar(root, "--popover-foreground", pal.fg, true);
    setRootVar(root, "--color-popover-foreground", pal.fg, true);
    setRootVar(root, "--sidebar-foreground", pal.fg, true);
    setRootVar(root, "--color-sidebar-foreground", pal.fg, true);
    setRootVar(root, "--secondary-foreground", pal.fgSecondary, true);
    setRootVar(root, "--color-secondary-foreground", pal.fgSecondary, true);
    setRootVar(root, "--muted-foreground", pal.fgMuted, true);
    setRootVar(root, "--color-muted-foreground", pal.fgMuted, true);
    setRootVar(root, "--border", pal.border, true);
    setRootVar(root, "--color-border", pal.border, true);
    setRootVar(root, "--input", pal.border, true);
    setRootVar(root, "--color-input", pal.border, true);
    setRootVar(root, "--card-border", pal.border, true);
    setRootVar(root, "--color-card-border", pal.border, true);
    setRootVar(root, "--card-edge", pal.divider, true);
    setRootVar(root, "--sidebar-border", pal.divider, true);
    setRootVar(root, "--color-sidebar-border", pal.divider, true);
    setRootVar(root, "--secondary", pal.subtleBg, true);
    setRootVar(root, "--color-secondary", pal.subtleBg, true);
    setRootVar(root, "--sidebar-muted", pal.subtleBg, true);
    setRootVar(root, "--color-sidebar-muted", pal.subtleBg, true);
    setRootVar(root, "--glass-border", pal.border, true);
    setRootVar(root, "--glass-highlight", pal.hoverBg, true);

    const { plainBg, boost, effScrimOpacity } = computeWallpaperBoostAndScrim(pal.isLightSurface, pal.highContrast);

    // Keep Panel Opacity directly responsive to the user's slider across ALL surface layers (never clamped by autoContrast or reduceBackdropBlur)
    const layers = pal.layers || computeSurfaceLayers(state.panelAlpha, pal.highContrast);
    const effAlpha = Math.min(1, layers.panelAlpha + (pal.highContrast ? 0.04 * (1 - layers.panelAlpha) : 0));
    const effectiveNoBlur = Boolean(state.reduceBackdropBlur || Number(pal.panelBlurPx ?? state.panelBlurPx) <= 0);
    const blurSkip = !effectiveNoBlur && layers.panelAlpha >= 0.96;
    const effectiveBlurPx = (effectiveNoBlur || blurSkip) ? 0 : pal.panelBlurPx;
    const baseAlphaStr = layers.baseAlpha.toFixed(3);
    const sidebarAlphaStr = layers.sidebarAlpha.toFixed(3);
    const cardAlphaStr = layers.cardAlpha.toFixed(3);
    const composerAlphaStr = layers.composerAlpha.toFixed(3);
    const editorAlphaStr = layers.editorAlpha.toFixed(3);
    const modalAlphaStr = layers.modalAlpha.toFixed(3);
    const surfBase = "rgba(" + pal.tintRgb + ", " + baseAlphaStr + ")";
    const surfSidebar = "rgba(" + pal.tintRgb + ", " + sidebarAlphaStr + ")";
    const surfCard = "rgba(" + pal.tintRgb + ", " + cardAlphaStr + ")";
    const surfComposer = "rgba(" + pal.tintRgb + ", " + composerAlphaStr + ")";
    const surfEditor = "rgba(" + pal.tintRgb + ", " + editorAlphaStr + ")";
    const surfModal = "rgba(" + pal.tintRgb + ", " + modalAlphaStr + ")";
    const surfTitlebar = pal.surfaceTitlebar || surfEditor;

    setRootVar(root, "--background", "transparent", true);
    setRootVar(root, "--color-background", "transparent", true);
    setRootVar(root, "--shell", "transparent", true);
    setRootVar(root, "--shell-canvas", "transparent", true);
    setRootVar(root, "--body-background", "transparent", true);
    setRootVar(root, "--agy-wp-dim", String(state.dim));
    setRootVar(root, "--agy-video-blur", state.videoBlur + "px");
    setRootVar(root, "--agy-video-blur-num", String(state.videoBlur));
    setRootVar(root, "--agy-panel-alpha", String(layers.panelAlpha));
    setRootVar(root, "--agy-panel-blur", effectiveBlurPx + "px");
    setRootVar(root, "--agy-effective-alpha", effAlpha.toFixed(3));
    setRootVar(root, "--agy-surface-base-alpha", baseAlphaStr);
    setRootVar(root, "--agy-surface-sidebar-alpha", sidebarAlphaStr);
    setRootVar(root, "--agy-surface-card-alpha", cardAlphaStr);
    setRootVar(root, "--agy-surface-composer-alpha", composerAlphaStr);
    setRootVar(root, "--agy-surface-editor-alpha", editorAlphaStr);
    setRootVar(root, "--agy-surface-modal-alpha", modalAlphaStr);
    setRootVar(root, "--agy-surface-base", surfBase);
    setRootVar(root, "--agy-surface-sidebar", surfSidebar);
    setRootVar(root, "--agy-surface-card", surfCard);
    setRootVar(root, "--agy-surface-composer", surfComposer);
    setRootVar(root, "--agy-surface-editor", surfEditor);
    setRootVar(root, "--agy-surface-modal", pal.surfaceDialog || surfModal);
    setRootVar(root, "--agy-surface-dialog", pal.surfaceDialog || surfModal);
    setRootVar(root, "--agy-surface-titlebar", surfTitlebar);
    setRootVar(root, "--agy-surface-popover", pal.surfacePopover);
    const dropdownAlpha = (effectiveNoBlur || blurSkip)
        ? Math.max(layers.modalAlpha, 0.99)
        : Math.max(layers.modalAlpha, pal.highContrast ? 0.99 : 0.985);
    const surfDropdown = "rgba(" + pal.tintRgb + ", " + Math.min(1, dropdownAlpha).toFixed(3) + ")";
    setRootVar(root, "--agy-surface-dropdown", surfDropdown);
    setRootVar(root, "--agy-surface-sticky", pal.surfaceSticky || pal.surfacePopover);
    setRootVar(root, "--agy-hc-scrim-lift", String(layers.hcScrimLift));
    const scrimOpStr = effScrimOpacity.toFixed(3);
    setRootVar(root, "--agy-scrim-opacity", scrimOpStr);
    if (scrim && scrim.style && scrim.style.opacity !== scrimOpStr) {
        scrim.style.setProperty("opacity", scrimOpStr, "important");
    }
    setRootVar(root, "--agy-luma-boost", boost.toFixed(3));
    setRootVar(root, "--agy-video-sat", String(state.videoSat));
    setRootVar(root, "--agy-video-contrast", String(state.videoContrast));
    setRootVar(root, "--agy-video-fit", state.videoFit);

    if (state.uiFontChoice) {
        setRootVar(root, "--agy-ui-font", state.uiFontChoice);
        setRootVar(root, "--font-sans", state.uiFontChoice, true);
        setRootVar(root, "--font-ui", state.uiFontChoice, true);
    }
    const fSize = Math.max(12, Math.min(18, Math.round(Number(state.fontSizePx) || 14)));
    const uiScale = (fSize / 14).toFixed(4);
    const fontScale = "1";
    setRootVar(root, "--agy-ui-scale", uiScale);
    setRootVar(root, "--agy-base-font-size", "14px");
    setRootVar(root, "--agy-font-scale", fontScale);
    setRootVar(root, "--app-font-scale", fontScale, true);
    setRootVar(root, "--font-size", "14px", true);
    ensureBodyThemeAttribute(fontScale, "14px", uiScale);

    const parsedRad = Number(state.radiusPx);
    const r = Number.isFinite(parsedRad) ? Math.max(0, Math.min(18, Math.round(parsedRad))) : DEFAULTS.radiusPx;
    const rSm = Math.max(0, Math.round(r * 0.72));
    setRootVar(root, "--agy-radius", r + "px");
    setRootVar(root, "--agy-radius-sm", rSm + "px");
    setRootVar(root, "--agy-radius-lg", r + "px");
    setRootVar(root, "--radius", r + "px", true);
    setRootVar(root, "--radius-sm", rSm + "px", true);
    setRootVar(root, "--radius-md", rSm + "px", true);
    setRootVar(root, "--radius-lg", r + "px", true);
    setRootVar(root, "--radius-xl", r + "px", true);
    setRootVar(root, "--radius-2xl", r + "px", true);
    setRootVar(root, "--radius-3xl", r + "px", true);
    setRootVar(root, "--nux-radius-sm", rSm + "px", true);
    setRootVar(root, "--nux-radius-md", r + "px", true);
    setRootVar(root, "--nux-radius-lg", r + "px", true);
    setRootVar(root, "--nux-radius-xl", r + "px", true);

    const privFlag = state.privacyMode ? "1" : "0";
    const privReveal = state.privacyRevealMode || "modifier";
    const privStyle = state.privacyHideStyle || "blur";
    const privPaths = state.privacyHidePaths !== false ? "1" : "0";
    const modHeldFlag = (state.privacyMode && privReveal === "modifier" && docEl?.dataset?.agyModHeld === "1") ? "1" : "0";

    const extrasHost = document.getElementById("agy-extras-shadow-host");
    const motionZeroNow = Boolean(state.reduceMotion || (typeof isBootReducedMotion === "function" && isBootReducedMotion()));
    const durFastVal = motionZeroNow ? "0ms" : "130ms";
    const durUiVal = motionZeroNow ? "0ms" : "170ms";
    const durModalVal = motionZeroNow ? "0ms" : "220ms";
    const durEnterVal = motionZeroNow ? "0ms" : "260ms";
    setRootVar(root, "--agy-ease-out", "cubic-bezier(0.16, 1, 0.3, 1)");
    setRootVar(root, "--agy-ease-in", "cubic-bezier(0.4, 0, 1, 1)");
    setRootVar(root, "--agy-ease-swap", "cubic-bezier(0.22, 1, 0.36, 1)");
    setRootVar(root, "--agy-dur-fast", durFastVal);
    setRootVar(root, "--agy-dur-ui", durUiVal);
    setRootVar(root, "--agy-dur-modal", durModalVal);
    setRootVar(root, "--agy-dur-enter", durEnterVal);
    for (const el of [shadowHost, extrasHost]) {
        if (!el) continue;
        setHostVar(el, "--agy-ease-out", "cubic-bezier(0.16, 1, 0.3, 1)");
        setHostVar(el, "--agy-ease-in", "cubic-bezier(0.4, 0, 1, 1)");
        setHostVar(el, "--agy-ease-swap", "cubic-bezier(0.22, 1, 0.36, 1)");
        setHostVar(el, "--agy-dur-fast", durFastVal);
        setHostVar(el, "--agy-dur-ui", durUiVal);
        setHostVar(el, "--agy-dur-modal", durModalVal);
        setHostVar(el, "--agy-dur-enter", durEnterVal);
        setHostVar(el, "--agy-tint-rgb", pal.tintRgb);
        setHostVar(el, "--agy-ui-font", state.uiFontChoice || BASE_THEME.uiFont);
        setHostVar(el, "--agy-radius", r + "px");
        setHostVar(el, "--agy-radius-sm", rSm + "px");
        setHostVar(el, "--agy-ui-scale", uiScale);
        setHostVar(el, "--agy-base-font-size", "14px");
        setHostVar(el, "--agy-font-scale", fontScale);
        setHostVar(el, "--agy-surface-base-alpha", baseAlphaStr);
        setHostVar(el, "--agy-surface-sidebar-alpha", sidebarAlphaStr);
        setHostVar(el, "--agy-surface-card-alpha", cardAlphaStr);
        setHostVar(el, "--agy-surface-composer-alpha", composerAlphaStr);
        setHostVar(el, "--agy-surface-editor-alpha", editorAlphaStr);
        setHostVar(el, "--agy-surface-modal-alpha", modalAlphaStr);
        setHostVar(el, "--agy-surface-base", surfBase);
        setHostVar(el, "--agy-surface-sidebar", surfSidebar);
        setHostVar(el, "--agy-surface-card", surfCard);
        setHostVar(el, "--agy-surface-composer", surfComposer);
        setHostVar(el, "--agy-surface-editor", surfEditor);
        setHostVar(el, "--agy-surface-modal", surfModal);
        setHostVar(el, "--agy-surface-titlebar", surfTitlebar);
        setHostVar(el, "--agy-effective-alpha", effAlpha.toFixed(3));
        setHostVar(el, "--m-fg", pal.fg);
        setHostVar(el, "--m-fg-sec", pal.fgSecondary);
        setHostVar(el, "--m-fg-muted", pal.fgMuted);
        setHostVar(el, "--m-fg-subtle", pal.fgSubtle);
        setHostVar(el, "--m-border", pal.border);
        setHostVar(el, "--m-border-strong", pal.borderStrong);
        setHostVar(el, "--m-divider", pal.divider);
        setHostVar(el, "--m-hover", pal.hoverBg);
        setHostVar(el, "--m-subtle", pal.subtleBg);
        setHostVar(el, "--m-subtle-strong", pal.subtleBgStrong);
        setHostVar(el, "--m-card-bg", pal.cardBg);
        setHostVar(el, "--m-nav-bg", pal.navBg);
        setHostVar(el, "--m-listbox-bg", pal.listBoxBg);
        setHostVar(el, "--m-shadow", pal.shadowPanel);
        setHostVar(el, "--m-backdrop", pal.backdropBg);
        setHostVar(el, "--m-backdrop-noblur", pal.backdropNoBlurBg);
        setHostVar(el, "--m-scroll-thumb", pal.scrollbarThumb);
        setHostVar(el, "--m-popover-bg", pal.surfacePopover);
        setHostVar(el, "--m-menu-bg", surfDropdown);
        setHostVar(el, "--m-panel-bg", pal.surfaceDialog || pal.surfaceModal);
        setHostVar(el, "--m-panel-blur", effectiveBlurPx + "px");
        setHostVar(el, "--agy-panel-blur", effectiveBlurPx + "px");
        setHostVar(el, "--m-danger-fg", pal.dangerFg);
        setHostVar(el, "--m-warn-fg", pal.warnFg);
        setHostVar(el, "--m-ok-fg", pal.okFg);
        setHostVar(el, "--m-slider-thumb-bg", pal.sliderThumbBg);
        setHostVar(el, "--m-slider-thumb-shadow", pal.sliderThumbShadow);
        setHostFlag(el, "agyContrast", contrastName);
        setHostFlag(el, "agySurface", surfaceName);
        setHostFlag(el, "agyNoBlur", effectiveNoBlur ? "1" : "0");
        setHostFlag(el, "agyBlurSkip", blurSkip ? "1" : "0");
        setHostFlag(el, "agyPrivacy", privFlag);
        setHostFlag(el, "agyPrivacyReveal", privReveal);
        setHostFlag(el, "agyPrivacyStyle", privStyle);
        setHostFlag(el, "agyPrivacyPaths", privPaths);
        setHostFlag(el, "agyModHeld", modHeldFlag);
    }

    applyVideoFilterFast();
    applyVideoAudio();

    setRootFlag(docEl, "agyNoBlur", effectiveNoBlur ? "1" : null);
    setRootFlag(docEl, "agyBlurSkip", blurSkip ? "1" : null);
    const curBgMode = resolveBgModeLocal();
    setRootFlag(docEl, "agyBgMode", curBgMode);
    setRootFlag(docEl, "agyPlainBg", plainBg ? "1" : null);
    if (shadowHost) {
        setHostFlag(shadowHost, "agyBgMode", curBgMode);
        setHostFlag(shadowHost, "agyPlainBg", plainBg ? "1" : "0");
    }
    setRootFlag(docEl, "agyReduceMotion", state.reduceMotion ? "1" : null);
    if (shadowHost) setHostFlag(shadowHost, "agyReduceMotion", state.reduceMotion ? "1" : "0");
    window.__agyShowTopTabBar = state.showTopTabBar !== false;
    setRootFlag(docEl, "agyNoTopbar", !window.__agyShowTopTabBar ? "1" : null);
    setRootFlag(docEl, "agyPrivacy", privFlag);
    setRootFlag(docEl, "agyPrivacyReveal", privReveal);
    setRootFlag(docEl, "agyPrivacyStyle", privStyle);
    setRootFlag(docEl, "agyPrivacyPaths", privPaths);
    if (!state.privacyMode || state.privacyRevealMode !== "modifier") {
        setRootFlag(docEl, "agyModHeld", null);
    }
    const sideAccBtn = document.getElementById("agy-accounts-side-btn");
    if (sideAccBtn) {
        const nextDisp = window.__agyShowTopTabBar ? "none" : "flex";
        if (sideAccBtn.style.display !== nextDisp) sideAccBtn.style.display = nextDisp;
    }

    const nextPrivacySig = privFlag + "|" + privReveal + "|" + privStyle + "|" + privPaths;
    if (nextPrivacySig !== lastPrivacySyncSig || (opts && opts.forcePrivacy)) {
        lastPrivacySyncSig = nextPrivacySig;
        window.dispatchEvent(new CustomEvent("agy-privacy-sync", {
            detail: {
                privacyMode: !!state.privacyMode,
                privacyRevealMode: privReveal,
                privacyHideStyle: privStyle,
                privacyHidePaths: state.privacyHidePaths !== false,
            },
        }));
    }

    const modalBackdropEl = shadowHost?.shadowRoot?.getElementById("backdrop");
    if (modalBackdropEl) {
        modalBackdropEl.classList.toggle("no-blur", effectiveNoBlur);
    }
    applyWallpaperMediaState();
    syncLiveFxBudgetAndBlurFlags();
    if (typeof syncParallaxAndWeatherRuntime === "function") syncParallaxAndWeatherRuntime();
    if (typeof updateLumaBadge === "function") updateLumaBadge(pal.isLightSurface);
    if (typeof updatePanelBlurHint === "function") updatePanelBlurHint();

    const targetAccRgb = (resolveBgModeLocal() !== "wallpaper" || !state.adaptiveAccent)
        ? hexToRgbTriplet(resolveEffectiveAccentHex(), BASE_THEME.accentRgb)
        : (state.adaptiveRgb || lastAccentRgb || BASE_THEME.accentRgb);
    setAccentRgbEverywhere(targetAccRgb, pal, { blurSkip });

    const nextSurfaceSyntaxSig = pal.effectiveMode + "|" + surfaceName + "|" + contrastName + "|" + pal.tintRgb + "|" + pal.fg;
    const surfaceSyntaxChanged = nextSurfaceSyntaxSig !== lastSurfaceSyntaxSig;
    if (surfaceSyntaxChanged || (opts && opts.forceDomSync)) {
        lastSurfaceSyntaxSig = nextSurfaceSyntaxSig;
        if (opts && opts.deferDomSync) {
            pendingDeferredDomSync = true;
        } else {
            pendingDeferredDomSync = false;
            if (typeof scheduleCodeSyntaxAdapt === "function") scheduleCodeSyntaxAdapt({ full: true });
        }
    }
    const nextTypoSig = fSize + "|" + (state.uiFontChoice || "") + "|" + r + "|" + pal.effectiveMode + "|" + surfaceName;
    if (nextTypoSig !== lastTypographySyncSig) {
        lastTypographySyncSig = nextTypoSig;
        try {
            window.dispatchEvent(new CustomEvent("agy-visual-vars-applied", { detail: { fontSizePx: fSize, uiScale: Number(uiScale), radiusPx: r, mode: pal.effectiveMode } }));
        } catch {}
    }
    return { ...pal, layers };
}
var fxRuntimeInitialized = false;
applyVisualVars();
lastAppliedConfigSig = computeConfigVisualSig(state);

const syncPrivacyModifierHeld = (held) => {
    const allow = Boolean(held) && Boolean(state.privacyMode) && state.privacyRevealMode === "modifier";
    const cur = document.documentElement?.dataset?.agyModHeld === "1";
    if (allow !== cur && document.documentElement) {
        if (allow) document.documentElement.dataset.agyModHeld = "1";
        else delete document.documentElement.dataset.agyModHeld;
    }
    const nextStr = allow ? "1" : "0";
    for (const hostNode of [shadowHost, document.getElementById("agy-extras-shadow-host")]) {
        if (hostNode && hostNode.dataset) {
            setHostFlag(hostNode, "agyModHeld", nextStr);
        }
    }
};
window.addEventListener("keydown", (e) => {
    if (e.altKey || e.ctrlKey || e.key === "Alt" || e.key === "Control") syncPrivacyModifierHeld(true);
}, true);
window.addEventListener("keyup", (e) => {
    if (!e.altKey && !e.ctrlKey) syncPrivacyModifierHeld(false);
}, true);
const onPointerModCheck = (e) => {
    if (!state.privacyMode || state.privacyRevealMode !== "modifier") return;
    syncPrivacyModifierHeld(Boolean(e && (e.altKey || e.ctrlKey)));
};
window.addEventListener("pointermove", onPointerModCheck, { capture: true, passive: true });
window.addEventListener("agy-mod-held", (e) => {
    if (e && e.detail && e.detail.source === "host") {
        window.__agyHostModSync = true;
    }
    syncPrivacyModifierHeld(Boolean(e && e.detail && e.detail.held));
});
window.addEventListener("agy-host-focus", (e) => {
    if (e && e.detail && e.detail.focused === false) syncPrivacyModifierHeld(false);
});
window.addEventListener("blur", () => {
    if (!window.__agyHostModSync || window.__agyHostWindowFocused !== true) syncPrivacyModifierHeld(false);
});
document.addEventListener("visibilitychange", () => { if (document.hidden) syncPrivacyModifierHeld(false); });

// Live OS prefers-color-scheme listener for System theme mode (completely decoupled from native Antigravity classes)
if (sysDarkMq) {
    const onSystemThemeChange = () => {
        if (state.themeMode === "system") {
            applyVisualVars();
            if (typeof syncControlsFromState === "function") syncControlsFromState();
        }
    };
    if (typeof sysDarkMq.addEventListener === "function") sysDarkMq.addEventListener("change", onSystemThemeChange);
    else if (typeof sysDarkMq.addListener === "function") sysDarkMq.addListener(onSystemThemeChange);
}

// ===== Hide Moved Visual Blocks in Native Antigravity "Appearance" Settings Tab =====
const NATIVE_HIDDEN_TITLES = new Set([
    "appearance", "внешний вид",
    "light theme", "светлая тема",
    "dark theme", "тёмная тема", "темная тема",
]);
const NATIVE_PRESERVED_TITLES = new Set([
    "chat", "чат",
    "chat layout", "макет чата",
    "accessibility", "спецвозможности",
]);
const NATIVE_PRESERVED_RE = /\b(conversation steps|conversation width|screen reader mode|screen reader|chat layout|accessibility)\b|шаги диалога|ширина диалога|режим экранного диктора|экранного диктора|экранный диктор|макет чата|спецвозможности/i;
const NATIVE_VISUAL_RE = /\b(light theme|dark theme|code preview|reset to preset|font size|font family|color theme|default dark|default light)\b|светлая тема|тёмная тема|темная тема|предпросмотр кода|сбросить пресет|размер шрифта|цветовая тема|тёмная по умолчанию|светлая по умолчанию|настройка темы и параметров отображения|configure the agent'?s visual theme/i;
const NATIVE_VISUAL_CONTROL_RE = /\b(theme|contrast|preset|background|foreground|accent|font|code preview)\b|(?:^|[^a-zA-Zа-яА-ЯёЁ0-9_])(тема|темы|контрастность|пресет|фон|текст|акцент|шрифт|предпросмотр кода)(?=$|[^a-zA-Zа-яА-ЯёЁ0-9_])/i;

function normalizeHeadingText(s) {
    return String(s || "").trim().replace(/\s+/g, " ").toLowerCase();
}

function isProtectedUiNode(el) {
    if (!el) return false;
    if (el.matches && el.matches('.surface-composer, [data-testid="send-button"], [data-testid="input-cancel-button"], [data-testid="conversation-list-sidebar"], [data-testid="settings-sidebar"], textarea, [contenteditable="true"]')) {
        return true;
    }
    if (typeof el.querySelector === "function") {
        if (el.querySelector('.surface-composer, [data-testid="send-button"], [data-testid="input-cancel-button"], [data-testid="conversation-list-sidebar"], [data-testid="settings-sidebar"], textarea, [contenteditable="true"]')) {
            return true;
        }
    }
    return false;
}

function containsPreservedSettings(el) {
    if (!el) return false;
    if (isProtectedUiNode(el)) return true;
    const txt = String(el.textContent || "");
    if (NATIVE_PRESERVED_RE.test(txt)) return true;
    if (typeof el.querySelectorAll === "function") {
        const heads = el.querySelectorAll("h1, h2, h3, h4, h5, legend, [role='heading']");
        for (const h of heads) {
            if (NATIVE_PRESERVED_TITLES.has(normalizeHeadingText(h.textContent))) return true;
        }
    }
    return false;
}

function findSettingsContentPanes(docRef, sidebar) {
    const panes = [];
    if (!sidebar) return panes;
    const addPane = (el) => {
        if (!el || el.nodeType !== 1) return;
        if (el.id === "agy-wp-shadow-host" || el.id === "agy-extras-shadow-host") return;
        if (el === sidebar || (el.contains && el.contains(sidebar))) return;
        if (el.querySelector && el.querySelector('.surface-composer, [data-testid="conversation-list-sidebar"]')) return;
        if (!panes.includes(el)) panes.push(el);
    };
    const splitRoot = sidebar.closest ? sidebar.closest('[data-split-root="true"]') : null;
    if (splitRoot && splitRoot.children) {
        for (const child of Array.from(splitRoot.children)) {
            addPane(child);
        }
    }
    if (!panes.length) {
        const modal = sidebar.closest ? sidebar.closest('.settings-modal-container, [role="dialog"]') : null;
        if (modal && modal.children) {
            for (const child of Array.from(modal.children)) {
                addPane(child);
            }
        }
    }
    return panes;
}

function scanNativeAppearanceBlocks(docRef = document) {
    const toHide = new Set();
    if (!docRef || !docRef.querySelectorAll) return 0;

    // STRICT GUARD: ONLY act when Antigravity's Settings view ([data-testid="settings-sidebar"]) is actually mounted!
    // Never touch regular chat viewports or prompt composers.
    const sidebar = docRef.querySelector ? docRef.querySelector('[data-testid="settings-sidebar"]') : null;
    const appNav = docRef.querySelector ? docRef.querySelector('[data-testid="settings-nav-item-appearance"]') : null;
    const appNavActive = Boolean(
        appNav && (
            appNav.classList?.contains("bg-sidebar-secondary") ||
            appNav.getAttribute?.("aria-current") === "page" ||
            appNav.getAttribute?.("aria-selected") === "true" ||
            appNav.getAttribute?.("data-active") === "true" ||
            appNav.getAttribute?.("data-selected") === "true"
        )
    );

    const panes = sidebar ? findSettingsContentPanes(docRef, sidebar) : [];
    for (const pane of panes) {
        if (appNav && !appNavActive) continue;
        const paneText = String(pane.textContent || "");
        const isAppearancePane = appNavActive || (
            NATIVE_VISUAL_RE.test(paneText) &&
            (NATIVE_PRESERVED_RE.test(paneText) || /light theme|dark theme|светлая тема|тёмная тема|темная тема/i.test(paneText))
        );
        if (!isAppearancePane) continue;

        const nodes = pane.querySelectorAll("h1, h2, h3, h4, h5, legend, [role='heading'], div, p, span, section");
        for (const el of Array.from(nodes)) {
            if (sidebar && sidebar.contains && sidebar.contains(el)) continue;
            if (isProtectedUiNode(el)) continue;
            const tag = String(el.tagName || "").toUpperCase();
            const isHeadingTag = /^H[1-5]$/.test(tag) || tag === "LEGEND" || el.getAttribute?.("role") === "heading";
            const childCount = el.children ? el.children.length : 0;
            if (!isHeadingTag && childCount > 1) continue;
            const norm = normalizeHeadingText(el.textContent);
            if (!NATIVE_HIDDEN_TITLES.has(norm)) continue;

            // Walk up to the highest wrapper inside pane that does NOT contain any preserved setting (Chat / Chat Layout / Accessibility)
            let best = el;
            let cur = el.parentElement;
            while (cur && cur !== pane && cur !== docRef.body && cur !== docRef.documentElement) {
                if (sidebar && (cur === sidebar || (cur.contains && cur.contains(sidebar)))) break;
                if (containsPreservedSettings(cur)) break;
                best = cur;
                cur = cur.parentElement;
            }
            if (!containsPreservedSettings(best)) {
                toHide.add(best);
                // Handle flat sibling layout: <h2>Light Theme</h2> followed by <div class="card">...</div>
                let sib = best.nextElementSibling;
                while (sib) {
                    if (containsPreservedSettings(sib)) break;
                    const sibNorm = normalizeHeadingText(sib.textContent);
                    if (NATIVE_PRESERVED_TITLES.has(sibNorm)) break;
                    const sibTag = String(sib.tagName || "").toUpperCase();
                    const isSep = sibTag === "HR" || sib.getAttribute?.("role") === "separator";
                    const sibText = String(sib.textContent || "");
                    if (isSep || NATIVE_VISUAL_RE.test(sibText) || NATIVE_VISUAL_CONTROL_RE.test(sibText)) {
                        toHide.add(sib);
                        sib = sib.nextElementSibling;
                    } else {
                        break;
                    }
                }
            }
        }

        // Fallback: hide any direct child section/card inside pane containing only moved visual theme controls
        if (pane.children) {
            for (const child of Array.from(pane.children)) {
                if (sidebar && (child === sidebar || (child.contains && child.contains(sidebar)))) continue;
                if (containsPreservedSettings(child)) continue;
                const txt = String(child.textContent || "");
                if (NATIVE_VISUAL_RE.test(txt)) {
                    toHide.add(child);
                }
            }
        }
    }

    // Remove stale attributes if React reused DOM nodes on another tab
    for (const prev of Array.from(docRef.querySelectorAll('[data-agy-hidden-native-appearance="1"]'))) {
        if (!toHide.has(prev)) {
            prev.removeAttribute("data-agy-hidden-native-appearance");
            if (prev.getAttribute("data-agy-prev-aria-hidden") === null) {
                prev.removeAttribute("aria-hidden");
            }
        }
    }
    for (const el of toHide) {
        if (el.getAttribute("data-agy-hidden-native-appearance") !== "1") {
            el.setAttribute("data-agy-hidden-native-appearance", "1");
            el.setAttribute("aria-hidden", "true");
        }
    }
    return toHide.size;
}

let appearanceScanScheduled = false;
function scheduleNativeAppearanceScan() {
    if (appearanceScanScheduled) return;
    appearanceScanScheduled = true;
    const run = () => {
        appearanceScanScheduled = false;
        try { scanNativeAppearanceBlocks(document); } catch {}
    };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(run);
    else setTimeout(run, 16);
}

try {
    scanNativeAppearanceBlocks(document);
    window.addEventListener("agy-set-lang", scheduleNativeAppearanceScan);
} catch {}

try {
    let browserSyncScheduled = false;
    const observedBrowserResizeEls = new WeakSet();
    let browserResizeObserver = null;
    const attachBrowserResizeObservers = () => {
        if (!browserResizeObserver || typeof document.querySelectorAll !== "function") return;
        const targets = document.querySelectorAll('[data-browser-hole], [data-split-panes], [data-split-root="true"]');
        for (let i = 0; i < targets.length; i++) {
            const el = targets[i];
            if (el && !observedBrowserResizeEls.has(el)) {
                observedBrowserResizeEls.add(el);
                try { browserResizeObserver.observe(el); } catch {}
            }
        }
    };
    const scheduleBrowserSync = () => {
        if (browserSyncScheduled) return;
        browserSyncScheduled = true;
        const run = () => {
            browserSyncScheduled = false;
            try {
                syncBrowserUi(document);
                attachBrowserResizeObservers();
            } catch {}
        };
        if (typeof requestAnimationFrame === "function") requestAnimationFrame(run);
        else setTimeout(run, 16);
    };
    let browserBodyResizeTimer = null;
    if (typeof ResizeObserver === "function") {
        browserResizeObserver = new ResizeObserver((entries) => {
            let hasRealHoleTarget = false;
            if (entries && entries.length) {
                for (let i = 0; i < entries.length; i++) {
                    const tgt = entries[i] && entries[i].target;
                    if (tgt && tgt !== document.body && tgt !== document.documentElement) {
                        hasRealHoleTarget = true;
                        break;
                    }
                }
            }
            if (hasRealHoleTarget || (typeof document.querySelector === "function" && document.querySelector("[data-browser-hole]"))) {
                scheduleBrowserSync();
            } else if (!browserBodyResizeTimer) {
                browserBodyResizeTimer = setTimeout(() => {
                    browserBodyResizeTimer = null;
                    scheduleBrowserSync();
                }, 180);
            }
        });
        if (document.body) {
            try { browserResizeObserver.observe(document.body); } catch {}
        }
        attachBrowserResizeObservers();
    }
    window.addEventListener("resize", scheduleBrowserSync);
    window.addEventListener("transitionend", (e) => {
        const t = e && e.target;
        if (t && t.nodeType === 1 && ((t.matches && t.matches('[data-browser-hole], [data-split-panes], [data-tiling-pane], [data-pane-id], .agy-inset-shell')) || (t.querySelector && t.querySelector('[data-browser-hole]')))) {
            scheduleBrowserSync();
        }
    });
    document.addEventListener("click", (e) => {
        const t = e && e.target;
        if (t && typeof t.closest === "function" && t.closest('[data-agy-browser-bar], [data-agy-browser-chrome="1"]')) {
            scheduleBrowserSync();
        }
    }, true);
    scheduleBrowserSync();
    scheduleCodeSyntaxAdapt({ full: true });
    let pillSyncTimer = null;
    const pendingPillRoots = new Set();
    const pendingSurfaceRoots = new Set();
    let pendingFullPillSync = false;
    let pendingFullSurfaceSync = false;
    let pendingSurfaceOnTimer = false;
    let pendingEditorOnTimer = false;
    let pendingBrowserOnTimer = false;
    const schedulePillSync = (opts = null) => {
        if (!opts || opts.full) {
            pendingFullPillSync = true;
            pendingFullSurfaceSync = true;
            pendingSurfaceOnTimer = true;
            pendingEditorOnTimer = true;
            pendingBrowserOnTimer = true;
            pendingPillRoots.clear();
            pendingSurfaceRoots.clear();
        } else {
            if (opts.root) pendingPillRoots.add(opts.root);
            if (opts.surfaces) {
                pendingSurfaceOnTimer = true;
                const sRoot = opts.surfaceRoot || opts.root;
                if (sRoot) pendingSurfaceRoots.add(sRoot);
                else pendingFullSurfaceSync = true;
            }
            if (opts.editor) {
                pendingEditorOnTimer = true;
                pendingBrowserOnTimer = true;
            }
            if (opts.browser) pendingBrowserOnTimer = true;
        }
        if (pillSyncTimer) return;
        let syncStarted = false;
        const runSync = () => {
            syncStarted = true;
            pillSyncTimer = null;
            const doFull = pendingFullPillSync;
            const doSurf = pendingSurfaceOnTimer;
            const doEdit = pendingEditorOnTimer;
            const doBrows = pendingBrowserOnTimer;
            const doFullSurf = pendingFullSurfaceSync;
            const rootsArr = doFull ? null : (pendingPillRoots.size > 0 ? Array.from(pendingPillRoots) : null);
            const surfRootsArr = (doFull || doFullSurf) ? null : (pendingSurfaceRoots.size > 0 ? Array.from(pendingSurfaceRoots) : null);
            pendingFullPillSync = false;
            pendingFullSurfaceSync = false;
            pendingSurfaceOnTimer = false;
            pendingEditorOnTimer = false;
            pendingBrowserOnTimer = false;
            pendingPillRoots.clear();
            pendingSurfaceRoots.clear();
            try {
                if (doBrows || doFull) {
                    syncBrowserUi(document);
                    attachBrowserResizeObservers();
                }
                if (doEdit) syncEditorPaneTags(document);
                if (doSurf) syncPanelSurfaces(document, surfRootsArr);
                if (doFull || (rootsArr && rootsArr.length > 0)) {
                    syncLightDarkPills(document, computeResolvedPalette(), rootsArr);
                }
            } catch {}
        };
        if ((opts && (opts.surfaces || opts.editor)) && typeof requestAnimationFrame === "function") {
            const id = requestAnimationFrame(runSync);
            if (!syncStarted) pillSyncTimer = id;
        } else {
            const id = setTimeout(runSync, 64);
            if (!syncStarted) pillSyncTimer = id;
        }
    };
    const SETTINGS_TRIGGER_SEL = '[data-testid="settings-sidebar"], [data-testid="settings-modal"], .settings-modal-container, [role="dialog"]';
    let cachedSettingsSidebarEl = null;
    const PANE_OBSERVER_SEL = '.file-viewer-root, [data-testid="file-viewer"], .diff-view-mode-detail, [data-file-uri], .monaco-editor, .monaco-diff-editor, .cm-editor, [data-diff-type], [data-testid="code-gutter-diff"], [data-testid="diff-gutter-strip"], [data-tiling-pane], [data-pane-id], [data-split-panes], [data-split-root="true"], .agy-inset-shell, [role="tabpanel"], [data-agy-editor-pane="1"], [data-browser-hole], [data-agy-browser-chrome="1"], [data-agy-browser-bar]';
    const INNER_DIFF_ROW_SEL = '[data-diff-type], [data-testid="code-gutter-diff"], [data-testid="diff-gutter-strip"], .code-line, .view-line, .line-content';
    const POPUP_OBSERVER_SEL = '[role="dialog"], [role="alertdialog"], [aria-modal="true"], [role="menu"], [role="listbox"], [role="tooltip"], [data-radix-popper-content-wrapper], [data-radix-menu-content], [data-radix-portal], [data-base-ui-portal], [data-base-ui-focusable], [data-floating-ui-portal], [data-headlessui-portal], [data-nested], [data-slot*="content"], [data-slot="dialog-overlay"], .settings-modal-container, [data-testid="settings-modal"], .bg-popover, .surface-glass, .surface-opaque, .agy-overlay, [data-browser-occluder="true"]';
    const BG_CLASS_HINT_RE = /\b(?:bg-|dark:bg-|light:bg-|surface-|backdrop-blur)/;
    const isPlainChatStreamingNode = (node, targetInChatHint = null) => {
        if (!node || node.nodeType !== 1) return false;
        const chatEl = targetInChatHint === false ? null : (targetInChatHint || (node.closest ? node.closest("[data-main-content-body]") : null));
        if (!chatEl) return false;
        if (node.closest && node.closest(PILL_REVIEW_OVERRIDE_SEL)) return false;
        if (node.matches && (node.matches(CODE_SYNTAX_CONTAINER_SEL) || node.matches(POPUP_OBSERVER_SEL) || node.matches(PANE_OBSERVER_SEL))) return false;
        if (!node.children || node.children.length === 0) return true;
        if (node.querySelector && (node.querySelector(CODE_SYNTAX_CONTAINER_SEL) || node.querySelector(POPUP_OBSERVER_SEL) || node.querySelector(PILL_REVIEW_OVERRIDE_SEL))) return false;
        return true;
    };
    const HIGH_CHURN_IGNORE_SEL = '#agy-wp-shadow-host, #agy-extras-shadow-host, #agy-wallpaper-layer, #agy-composer-eq, #agy-composer-media-stage, [data-testid="conversation-list-sidebar"], .monaco-editor, .monaco-diff-editor, .cm-editor, .xterm';
    const codeSyntaxObserver = new MutationObserver((mutations) => {
        if (cachedSettingsSidebarEl && !cachedSettingsSidebarEl.isConnected) {
            cachedSettingsSidebarEl = null;
        }
        const isTabHidden = !fxTabVisible || (typeof document !== "undefined" && document.hidden);
        const emitBrowserSync = () => {
            if (isTabHidden) queueHiddenDirty({ full: false, browser: true });
            else scheduleBrowserSync();
        };
        const emitPillSync = (opts) => {
            if (isTabHidden) queueHiddenDirty(opts);
            else schedulePillSync(opts);
        };
        const emitCodeAdapt = (opts) => {
            if (isTabHidden) queueHiddenDirty(opts);
            else scheduleCodeSyntaxAdapt(opts);
        };
        for (let mIdx = 0; mIdx < mutations.length; mIdx++) {
            const m = mutations[mIdx];
            const t = m.target;
            if (!t || t.id === "agy-wp-shadow-host" || t.id === "agy-extras-shadow-host" || t.id === "agy-wallpaper-layer" || t.id === "agy-composer-eq" || t.id === "agy-composer-media-stage") continue;
            if (typeof t.closest === "function" && t.closest(HIGH_CHURN_IGNORE_SEL)) {
                // Only inspect editor containers when whole editor mount/diff structure changes, never inner cursor/line/eq mutations
                if (!(m.type === "childList" && m.target && m.target.matches && m.target.matches(".monaco-editor, .monaco-diff-editor, .cm-editor"))) {
                    continue;
                }
            }
            const targetChatEl = (t.nodeType === 1 && typeof t.closest === "function") ? t.closest("[data-main-content-body]") : false;
            const targetInTaggedEditor = (t.nodeType === 1 && typeof t.closest === "function") ? t.closest('[data-agy-editor-pane="1"], .diff-view-mode-detail, .file-viewer-root') : null;
            if (m.type === "attributes" && t.nodeType === 1) {
                if (m.attributeName === "aria-selected" || m.attributeName === "data-active" || m.attributeName === "data-selected") {
                    if (t.closest && t.closest('[data-agy-browser-bar], [data-agy-browser-chrome="1"], [data-browser-hole]')) {
                        emitBrowserSync();
                    }
                    continue;
                }
                if (m.attributeName === "class") {
                    const cls = typeof t.className === "string" ? t.className : "";
                    if (!BG_CLASS_HINT_RE.test(cls) && !/\b(?:text-|token|vs-dark|vs|hc-black|hc-light)\b/.test(cls)) continue;
                }
                if (m.attributeName === "style") {
                    if (t.hasAttribute && t.hasAttribute("data-agy-audio-pulse")) continue;
                    const adaptedCol = (t.getAttribute("data-agy-adapted-color") || "").trim();
                    const curCol = (t.style?.getPropertyValue("color") || t.style?.color || "").trim();
                    if (adaptedCol && curCol === adaptedCol) continue;
                    if (t.closest && t.closest(CODE_SYNTAX_CONTAINER_SEL)) {
                        // Virtualized diff scroll mutates top/transform/height on rows; only re-adapt if inline color changed
                        if (curCol) emitCodeAdapt({ full: false, syntaxRoot: t });
                        continue;
                    }
                    if (!curCol && targetChatEl && isPlainChatStreamingNode(t, targetChatEl)) continue;
                }
                if (t.matches && (t.matches('[data-browser-hole], [data-agy-browser-hole-anc="1"], [data-tiling-pane], [data-split-panes]') || (t.querySelector && t.querySelector('[data-browser-hole]')))) {
                    emitBrowserSync();
                }
                if (t.closest && t.closest(CODE_SYNTAX_CONTAINER_SEL)) {
                    if (m.attributeName === "class") {
                        const cls = typeof t.className === "string" ? t.className : "";
                        if (!BG_CLASS_HINT_RE.test(cls) && !/\b(?:text-|token|vs-dark|vs|hc-black|hc-light)\b/.test(cls)) continue;
                    }
                    emitCodeAdapt({ full: false, syntaxRoot: t });
                    continue;
                }
                if (t.closest && t.closest(POPUP_OBSERVER_SEL)) {
                    // Do NOT re-scan panel surfaces on row hover class/style changes inside open menus/listboxes (prevents backdrop-filter flicker)
                    const isRowHover = typeof t.matches === "function" && (
                        t.matches('[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="option"], [cmdk-item]') ||
                        (t.closest('[role="menu"], [role="listbox"], [cmdk-list]') && !t.matches(POPUP_OBSERVER_SEL))
                    );
                    const isStateToggle = m.attributeName === "data-open" || m.attributeName === "data-state" || m.attributeName === "hidden";
                    if (!isRowHover && (isStateToggle || !t.matches || t.matches(POPUP_OBSERVER_SEL))) {
                        emitPillSync({ full: false, surfaces: true, root: t });
                    }
                    continue;
                }
                if (m.attributeName === "class") {
                    const cls = typeof t.className === "string" ? t.className : "";
                    if (!BG_CLASS_HINT_RE.test(cls)) continue;
                }
                if (isPlainChatStreamingNode(t, targetChatEl)) continue;
                emitPillSync({ full: false, root: t });
                continue;
            }
            if (m.type === "childList" && m.removedNodes && m.removedNodes.length > 0) {
                if (t && t.closest && t.closest(POPUP_OBSERVER_SEL)) {
                    emitCodeAdapt({ full: false, surfaces: true, surfaceRoot: t });
                }
                if (!targetInTaggedEditor) {
                    for (let ri = 0; ri < m.removedNodes.length; ri++) {
                        const rn = m.removedNodes[ri];
                        if (!rn || rn.nodeType !== 1) continue;
                        if ((rn.matches && rn.matches('[data-browser-hole], [data-agy-browser-chrome="1"], [data-agy-browser-bar]')) || (rn.querySelector && rn.querySelector('[data-browser-hole], [data-agy-browser-chrome="1"]'))) {
                            emitBrowserSync();
                            break;
                        }
                    }
                }
            }
            if (m.type === "childList" && m.addedNodes && m.addedNodes.length > 0) {
                if (cachedSettingsSidebarEl && t.nodeType === 1 && typeof t.closest === "function" && t.closest('[data-testid="settings-modal"], .settings-modal-container, [data-split-root="true"], [role="dialog"]')) {
                    scheduleNativeAppearanceScan();
                }
                const insideOpenPopup = Boolean(t && t.closest && t.closest(POPUP_OBSERVER_SEL));
                const insideReviewInChat = Boolean(targetChatEl && t.closest && t.closest(PILL_REVIEW_OVERRIDE_SEL));
                const alreadyInsideTaggedPane = Boolean(targetInTaggedEditor && typeof targetInTaggedEditor.getAttribute === "function" && targetInTaggedEditor.getAttribute("data-agy-editor-pane") === "1");
                for (let i = 0; i < m.addedNodes.length; i++) {
                    const n = m.addedNodes[i];
                    if (!n || n.nodeType !== 1) continue;
                    if (n.id === "agy-wp-shadow-host" || n.id === "agy-extras-shadow-host" || n.id === "agy-wallpaper-layer" || n.id === "agy-composer-eq" || n.id === "agy-composer-media-stage") continue;
                    if (n.closest && n.closest(HIGH_CHURN_IGNORE_SEL)) {
                        if (!(n.matches && n.matches(".monaco-editor, .monaco-diff-editor, .cm-editor"))) continue;
                    }
                    if (isPlainChatStreamingNode(n, targetChatEl)) continue;
                    const isPopup = Boolean(insideOpenPopup || (n.matches && n.matches(POPUP_OBSERVER_SEL)) || (n.querySelector && n.querySelector(POPUP_OBSERVER_SEL)));
                    if (isPopup && ((n.matches && n.matches(SETTINGS_TRIGGER_SEL)) || (n.children && n.children.length > 0 && n.querySelector && n.querySelector(SETTINGS_TRIGGER_SEL)))) {
                        cachedSettingsSidebarEl = document.querySelector('[data-testid="settings-sidebar"]') || cachedSettingsSidebarEl;
                        scheduleNativeAppearanceScan();
                    }
                    // Scrolled rows inside an already-tagged diff/editor pane only need scoped syntax adaptation (never re-scanning panes, browser chrome, or panels per line)
                    if (!isPopup && alreadyInsideTaggedPane && ((n.matches && n.matches(INNER_DIFF_ROW_SEL)) || (targetInTaggedEditor !== t && n.children && n.children.length <= 6 && !(n.querySelector && n.querySelector('.file-viewer-root, .diff-view-mode-detail, .monaco-diff-editor, .monaco-editor, [data-browser-hole]'))))) {
                        emitCodeAdapt({ full: false, syntaxRoot: n });
                        continue;
                    }
                    const isSyntax = Boolean((n.matches && n.matches(CODE_SYNTAX_CONTAINER_SEL)) || (n.closest && n.closest(CODE_SYNTAX_CONTAINER_SEL)) || (n.querySelector && n.querySelector(CODE_SYNTAX_CONTAINER_SEL)));
                    const isPane = Boolean((n.matches && n.matches(PANE_OBSERVER_SEL)) || (n.querySelector && n.querySelector(PANE_OBSERVER_SEL)));
                    if (isPopup || isSyntax || isPane) {
                        emitCodeAdapt({
                            full: false,
                            editor: isPane && !alreadyInsideTaggedPane,
                            editorRoot: (isPane && !alreadyInsideTaggedPane) ? n : null,
                            browser: isPane && !alreadyInsideTaggedPane,
                            surfaces: isPopup || (isPane && !alreadyInsideTaggedPane),
                            surfaceRoot: (isPopup || (isPane && !alreadyInsideTaggedPane)) ? n : null,
                            syntaxRoot: isSyntax ? n : null,
                            pillRoot: isPopup ? n : null,
                        });
                    } else if (!targetChatEl || insideReviewInChat) {
                        emitPillSync({ full: false, root: n });
                    }
                }
            }
        }
    });
    if (document.body) {
        codeSyntaxObserver.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["style", "class", "data-open", "data-state", "hidden", "aria-selected", "data-active", "data-selected"] });
    }
} catch {}

// ===== 3D Cursor Parallax, Weather Overlay & Procedural Weather Sound =====
function isDocumentHidden() {
    return typeof document !== "undefined" && Boolean(document.hidden || document.visibilityState === "hidden");
}

function refreshFxMetricsCache() {
    const vw = Math.max(320, Number(window.innerWidth) || 1280);
    const vh = Math.max(240, Number(window.innerHeight) || 800);
    const str = Math.max(0.2, Math.min(2.0, Number(state.parallaxStrength ?? 1.0) || 1.0));
    const vpFactor = Math.max(1.0, Math.min(1.45, vw / 1440));
    const maxPx = 28 * str * vpFactor;
    const blurScale = state.videoBlur > 0 ? (1 + state.videoBlur * 0.003) : 1;
    const parallaxConfigured = Boolean(state.parallaxEnabled && !state.reduceMotion && resolveBgModeLocal() !== "solid");
    const overscanScale = parallaxConfigured
        ? (1 + Math.max(0.05, (maxPx * 2.45) / Math.min(vw, vh)))
        : 1;
    const effScale = Math.max(blurScale, overscanScale);
    fxMetricsCache.vw = vw;
    fxMetricsCache.vh = vh;
    fxMetricsCache.strength = str;
    fxMetricsCache.maxPx = maxPx;
    fxMetricsCache.overscanScale = overscanScale;
    fxMetricsCache.blurScale = blurScale;
    fxMetricsCache.effScaleStr = effScale.toFixed(4);
    fxMetricsCache.valid = true;
    lastMediaScaleStr = fxMetricsCache.effScaleStr;
    return fxMetricsCache;
}

function getViewportSizePx() {
    if (!fxMetricsCache.valid) refreshFxMetricsCache();
    return { vw: fxMetricsCache.vw, vh: fxMetricsCache.vh };
}

function isFxViewportActive() {
    if (!fxTabVisible) return false;
    if (isDocumentHidden()) return false;
    if (state.pauseVideoOnBlur && !fxWindowFocused) return false;
    return true;
}

function isParallaxActive() {
    if (!fxWindowFocused) return false;
    return Boolean(state.parallaxEnabled && !state.reduceMotion && isFxViewportActive());
}

function getEffectiveWeatherMode() {
    const mode = state.weatherMode || "off";
    if (mode === "off") return "off";
    if (mode === "auto") {
        return WEATHER_VALID_EFFECTS.has(liveWeatherEffect) ? liveWeatherEffect : "off";
    }
    return WEATHER_VALID_EFFECTS.has(mode) ? mode : "off";
}

function isLiveFxBudgetActive() {
    if (state.wallpaperEnabled === false) return false;
    const bgMode = resolveBgModeLocal();
    if (bgMode === "solid") return false;
    const reduce = Boolean(state.reduceMotion);
    const weatherOn = !reduce && getEffectiveWeatherMode() !== "off";
    const parallaxOn = !reduce && Boolean(state.parallaxEnabled);
    const shaderOn = bgMode === "shader" && !reduce;
    const liveVideoOn = bgMode === "wallpaper" && !state.staticWallpaperMode && activeMediaEl === bgVideo;
    return Boolean(parallaxOn || weatherOn || shaderOn || liveVideoOn);
}

function isLiveVideoOrShaderActive() {
    if (state.wallpaperEnabled === false) return false;
    const bgMode = resolveBgModeLocal();
    if (bgMode === "shader") return !state.reduceMotion && isFxViewportActive();
    if (bgMode !== "wallpaper") return false;
    if (state.staticWallpaperMode || state.paused) return false;
    if (activeMediaEl !== bgVideo || !bgVideo || !bgVideo.src) return false;
    if (bgVideo.paused && !liveVideoBootIntent) return false;
    return isFxViewportActive();
}

function syncLiveFxBudgetAndBlurFlags() {
    if (typeof document === "undefined" || !document.documentElement) return;
    setRootFlag(document.documentElement, "agyFxBudget", isLiveFxBudgetActive() ? "1" : null);
    setRootFlag(document.documentElement, "agyLiveVideo", isLiveVideoOrShaderActive() ? "1" : null);
    setRootFlag(document.documentElement, "agyWindowBlurred", fxWindowFocused ? null : "1");
}

function isWeatherActive() {
    return Boolean(getEffectiveWeatherMode() !== "off" && !state.reduceMotion && isFxViewportActive());
}

function shouldPlayWeatherAudio() {
    const vol = Number(state.weatherVolume);
    return Boolean(
        isWeatherActive() &&
        state.weatherSoundEnabled &&
        Number.isFinite(vol) && vol > 0.001 &&
        fxTabVisible &&
        !isDocumentHidden()
    );
}

function getParallaxMaxShiftPx() {
    if (!fxMetricsCache.valid) refreshFxMetricsCache();
    return fxMetricsCache.maxPx;
}

function computeParallaxOverscanScale() {
    if (!isParallaxActive()) return 1;
    if (!fxMetricsCache.valid) refreshFxMetricsCache();
    return fxMetricsCache.overscanScale;
}

function syncParallaxTransformOnly() {
    refreshFxMetricsCache();
    const parallaxConfigured = Boolean(state.parallaxEnabled && !state.reduceMotion && resolveBgModeLocal() !== "solid");
    const active = isParallaxActive();
    setRootFlag(document.documentElement, "agyParallax", active ? "1" : null);
    if (!parallaxConfigured) {
        curPxX = 0;
        curPxY = 0;
        targetNormX = 0;
        targetNormY = 0;
        parallaxSettled = true;
        applyParallaxLayerVars(0, 0, 1);
        return;
    }
    if (!active) {
        // Preserve current parallax offset & overscan while hidden/blurred — zero snap-to-center jump on tab switch!
        parallaxSettled = true;
        applyParallaxLayerVars(curPxX, curPxY, fxMetricsCache.overscanScale);
        return;
    }
    applyParallaxLayerVars(curPxX, curPxY, fxMetricsCache.overscanScale);
}

function computeWeatherCanvasRenderScale(vw, vh, mode) {
    const maxDim = Math.max(vw || 1, vh || 1);
    if (mode === "fog") {
        const targetMax = 720;
        return maxDim > targetMax ? Math.max(0.38, targetMax / maxDim) : 0.55;
    }
    const targetMax = 1280;
    const capScale = maxDim > targetMax ? (targetMax / maxDim) : 0.75;
    return Math.max(0.5, Math.min(0.75, capScale));
}

function refreshWeatherCanvasInset(force = false) {
    attachWeatherSidebarResizeObserver();
    const { vw, vh } = getViewportSizePx();
    // Event-driven inset refresh (ResizeObserver + resize + visibility) — ZERO 2.5s getBoundingClientRect() polling in drawWeatherFrame!
    if (!force && !weatherInsetDirty && weatherInsetCache.ts > 0 && weatherInsetCache.vw === vw && weatherInsetCache.vh === vh) {
        return weatherInsetCache;
    }
    const now = Date.now();
    weatherInsetDirty = false;
    let insetLeft = 0;
    let insetTop = 0;
    if (typeof document !== "undefined" && typeof document.querySelector === "function") {
        try {
            const sb = document.querySelector('[aria-label="Sidebar"], [data-testid="sidebar"]');
            if (sb && typeof sb.getBoundingClientRect === "function") {
                const r = sb.getBoundingClientRect();
                if (r && r.width >= 140 && r.width <= vw * 0.48 && r.height >= vh * 0.5 && r.left <= 8 && r.right > 0) {
                    insetLeft = Math.max(0, Math.min(Math.round(vw * 0.48), Math.round(r.right)));
                }
            }
        } catch {}
        try {
            const tb = document.querySelector('[data-testid="title-menu-bar"], .agy-titlebar, [data-testid="titlebar"]');
            if (tb && typeof tb.getBoundingClientRect === "function") {
                const r = tb.getBoundingClientRect();
                const rowEl = (typeof tb.getAttribute === "function" && tb.getAttribute("data-testid") === "title-menu-bar" && tb.parentElement && tb.parentElement.parentElement)
                    ? tb.parentElement.parentElement
                    : tb;
                const rr = (rowEl && rowEl !== tb && typeof rowEl.getBoundingClientRect === "function")
                    ? rowEl.getBoundingClientRect()
                    : r;
                const rect = (rr && rr.height >= 20 && rr.height <= 64 && rr.top <= 10 && rr.width >= vw * 0.5) ? rr : r;
                if (rect && rect.height >= 20 && rect.height <= 64 && rect.width >= 120 && rect.top <= 10 && rect.bottom > 0) {
                    insetTop = Math.max(0, Math.min(64, Math.round(rect.bottom)));
                }
            }
        } catch {}
    }
    weatherInsetCache.left = insetLeft;
    weatherInsetCache.top = insetTop;
    weatherInsetCache.vw = vw;
    weatherInsetCache.vh = vh;
    weatherInsetCache.ts = now;
    const sig = insetLeft + "|" + insetTop + "|" + vw + "x" + vh;
    if (sig !== lastWeatherInsetSig && weatherCanvas && weatherCanvas.style && typeof weatherCanvas.style.setProperty === "function") {
        lastWeatherInsetSig = sig;
        weatherCanvas.style.setProperty("--agy-weather-left", insetLeft > 0 ? (insetLeft + "px") : "0px");
        weatherCanvas.style.setProperty("--agy-weather-top", insetTop > 0 ? (insetTop + "px") : "0px");
        weatherCanvas.style.setProperty("--agy-weather-w", insetLeft > 0 ? (Math.max(160, vw - insetLeft) + "px") : "100%");
        weatherCanvas.style.setProperty("--agy-weather-h", insetTop > 0 ? (Math.max(90, vh - insetTop) + "px") : "100%");
        if ((insetLeft > 0 || insetTop > 0) && lastWeatherTransformStr) {
            weatherCanvas.style.transform = "";
            lastWeatherTransformStr = "";
        }
    }
    return weatherInsetCache;
}

let cachedWeatherCanvasInfo = { canvas: null, mode: "", fullVw: 0, fullVh: 0, insetLeft: -1, insetTop: -1, ctx: null, vw: 0, vh: 0, renderScale: 0, tw: 0, th: 0 };
let weatherSidebarResizeObs = null;
let weatherObservedSidebarEl = null;
let weatherObservedTitlebarEl = null;
function attachWeatherSidebarResizeObserver() {
    if (typeof ResizeObserver !== "function" || typeof document === "undefined" || typeof document.querySelector !== "function") return;
    const sb = document.querySelector('[aria-label="Sidebar"], [data-testid="sidebar"]');
    const tb = document.querySelector('[data-testid="title-menu-bar"], .agy-titlebar, [data-testid="titlebar"]');
    if (sb === weatherObservedSidebarEl && tb === weatherObservedTitlebarEl) return;
    if (weatherSidebarResizeObs) {
        try { weatherSidebarResizeObs.disconnect(); } catch {}
    } else {
        weatherSidebarResizeObs = new ResizeObserver(() => {
            weatherInsetDirty = true;
            weatherInsetCache.ts = 0;
            cachedWeatherCanvasInfo.insetLeft = -1;
            if (isWeatherActive()) refreshWeatherCanvasInset(true);
        });
    }
    weatherObservedSidebarEl = sb || null;
    weatherObservedTitlebarEl = tb || null;
    if (sb) { try { weatherSidebarResizeObs.observe(sb); } catch {} }
    if (tb) { try { weatherSidebarResizeObs.observe(tb); } catch {} }
}

function ensureWeatherCanvasSize(canvas, mode) {
    if (!canvas) return null;
    const { vw: fullVw, vh: fullVh } = getViewportSizePx();
    const inset = refreshWeatherCanvasInset(false);
    const insetLeft = inset.left || 0;
    const insetTop = inset.top || 0;
    if (
        cachedWeatherCanvasInfo.canvas === canvas &&
        cachedWeatherCanvasInfo.mode === mode &&
        cachedWeatherCanvasInfo.fullVw === fullVw &&
        cachedWeatherCanvasInfo.fullVh === fullVh &&
        cachedWeatherCanvasInfo.insetLeft === insetLeft &&
        cachedWeatherCanvasInfo.insetTop === insetTop &&
        cachedWeatherCanvasInfo.ctx &&
        canvas.width === cachedWeatherCanvasInfo.tw &&
        canvas.height === cachedWeatherCanvasInfo.th
    ) {
        return cachedWeatherCanvasInfo;
    }
    const ctx = (cachedWeatherCanvasInfo.canvas === canvas && cachedWeatherCanvasInfo.ctx)
        ? cachedWeatherCanvasInfo.ctx
        : (typeof canvas.getContext === "function" ? canvas.getContext("2d") : null);
    if (!ctx) return null;
    const vw = Math.max(160, fullVw - insetLeft);
    const vh = Math.max(90, fullVh - insetTop);
    const renderScale = computeWeatherCanvasRenderScale(vw, vh, mode);
    const tw = Math.max(160, Math.round(vw * renderScale));
    const th = Math.max(90, Math.round(vh * renderScale));
    if (canvas.width !== tw) canvas.width = tw;
    if (canvas.height !== th) canvas.height = th;
    if (typeof ctx.setTransform === "function") {
        ctx.setTransform(tw / vw, 0, 0, th / vh, 0, 0);
    }
    cachedWeatherCanvasInfo = { canvas, mode, fullVw, fullVh, insetLeft, insetTop, ctx, vw, vh, renderScale, tw, th };
    return cachedWeatherCanvasInfo;
}

function ensureFxCanvasSize(canvas) {
    if (!canvas) return null;
    const ctx = typeof canvas.getContext === "function" ? canvas.getContext("2d") : null;
    if (!ctx) return null;
    const { vw, vh } = getViewportSizePx();
    const dpr = Math.min(1.5, Math.max(1, Number(window.devicePixelRatio) || 1));
    const tw = Math.round(vw * dpr);
    const th = Math.round(vh * dpr);
    if (canvas.width !== tw) canvas.width = tw;
    if (canvas.height !== th) canvas.height = th;
    if (typeof ctx.setTransform === "function") ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, vw, vh };
}

function ensureStaticParticleCanvasSize(canvas, vw, vh) {
    if (!canvas) return null;
    const ctx = typeof canvas.getContext === "function" ? canvas.getContext("2d") : null;
    if (!ctx) return null;
    const tw = Math.round(vw + PARALLAX_CANVAS_PAD_PX * 2);
    const th = Math.round(vh + PARALLAX_CANVAS_PAD_PX * 2);
    if (canvas.width !== tw) canvas.width = tw;
    if (canvas.height !== th) canvas.height = th;
    if (typeof ctx.setTransform === "function") ctx.setTransform(1, 0, 0, 1, 0, 0);
    return { ctx, tw, th };
}

function clearFxCanvas(canvas) {
    if (!canvas) return;
    if (!canvas.width && !canvas.height) return;
    const ctx = typeof canvas.getContext === "function" ? canvas.getContext("2d") : null;
    if (ctx) {
        if (typeof ctx.setTransform === "function") ctx.setTransform(1, 0, 0, 1, 0, 0);
        if (typeof ctx.clearRect === "function") ctx.clearRect(0, 0, canvas.width || 0, canvas.height || 0);
    }
    canvas.width = 0;
    canvas.height = 0;
}

function ensureDepthParticles(vw, vh) {
    const pad = PARALLAX_CANVAS_PAD_PX;
    const key = vw + "x" + vh + "+" + pad;
    if (depthParticles.length > 0 && depthParticlesViewportKey === key) return;
    depthParticlesViewportKey = key;
    depthParticles = [];
    const spanW = vw + pad * 2;
    const spanH = vh + pad * 2;
    for (let i = 0; i < 42; i++) {
        // Deterministic multi-plane distribution (far/mid plane 0, near foreground bokeh plane 1)
        const s1 = Math.sin((i + 1) * 12.9898) * 43758.5453;
        const s2 = Math.sin((i + 1) * 78.233) * 43758.5453;
        const s3 = Math.sin((i + 1) * 45.164) * 43758.5453;
        const r1 = s1 - Math.floor(s1);
        const r2 = s2 - Math.floor(s2);
        const r3 = s3 - Math.floor(s3);
        const plane = i < 22 ? 0 : 1;
        const z = plane === 0 ? (0.18 + r3 * 0.48) : (0.76 + r3 * 0.56);
        depthParticles.push({
            bx: r1 * spanW,
            by: r2 * spanH,
            plane,
            z,
            radius: 0.9 + z * 2.1,
            alpha: 0.11 + Math.min(0.32, z * 0.22),
        });
    }
}

function isWallpaperMediaPaintedReady() {
    if (resolveBgModeLocal() !== "wallpaper" || state.wallpaperEnabled === false) return true;
    const expectsWallpaperMedia = Boolean(
        currentStreamUrl ||
        deferredSceneImgSrc ||
        deferredBgVideoSrc ||
        (INITIAL_MEDIA && INITIAL_MEDIA.src) ||
        state.currentId
    );
    if (!expectsWallpaperMedia) return true;
    if (activeMediaEl === sceneImg) {
        if (!sceneImg?.src || !sceneImg.complete || Number(sceneImg.naturalWidth || 0) <= 0) return false;
        if (typeof sceneImg.decode === "function" && sceneImgDecodedSrc !== sceneImg.src && !String(sceneImg.src).startsWith("blob:")) {
            armSceneImgDecodeWatch(sceneImg, sceneImg.src);
            return false;
        }
        return true;
    }
    if (activeMediaEl === bgVideo) {
        if (bgVideo?.src && (Number(bgVideo.readyState || 0) >= 2 || bgVideoFirstFrameReady)) return true;
        if (sceneImg && sceneImg.getAttribute?.("data-agy-video-poster") === "1" && sceneImg.src && sceneImg.complete && Number(sceneImg.naturalWidth || 0) > 0) {
            const pSrc = String(sceneImg.src);
            if (pSrc.startsWith("blob:") || pSrc.startsWith("data:") || typeof sceneImg.decode !== "function" || sceneImgDecodedSrc === pSrc) {
                return true;
            }
            armSceneImgDecodeWatch(sceneImg, pSrc);
        }
        return false;
    }
    return false;
}

function drawDepthParticlesFrame(forceRepaint = false) {
    if (!isParallaxActive() || !isWallpaperMediaPaintedReady()) {
        if (parallaxCanvas) parallaxCanvas.style.display = "none";
        if (parallaxFgCanvas) parallaxFgCanvas.style.display = "none";
        if (depthParticlesPaintedKey || (parallaxCanvas && parallaxCanvas.width > 0) || (parallaxFgCanvas && parallaxFgCanvas.width > 0)) {
            clearFxCanvas(parallaxCanvas);
            clearFxCanvas(parallaxFgCanvas);
        }
        depthParticlesPaintedKey = "";
        return;
    }
    if (parallaxCanvas && parallaxCanvas.style.display === "none") parallaxCanvas.style.display = "";
    if (parallaxFgCanvas && parallaxFgCanvas.style.display === "none") parallaxFgCanvas.style.display = "";
    if (!fxMetricsCache.valid) refreshFxMetricsCache();
    const vw = fxMetricsCache.vw;
    const vh = fxMetricsCache.vh;
    const isLightSurface = document.documentElement?.dataset?.agySurface === "light";
    const accTriplet = String(lastAccentRgb || BASE_THEME?.accentRgb || "99, 102, 241").trim() || "99, 102, 241";
    const paintKey = vw + "x" + vh + "|" + (isLightSurface ? ("L:" + accTriplet) : "D");
    if (!forceRepaint && depthParticlesPaintedKey === paintKey) return;

    const farInfo = ensureStaticParticleCanvasSize(parallaxCanvas, vw, vh);
    const nearInfo = ensureStaticParticleCanvasSize(parallaxFgCanvas, vw, vh);
    if (!farInfo && !nearInfo) return;

    depthParticlesPaintedKey = paintKey;
    ensureDepthParticles(vw, vh);
    if (farInfo) farInfo.ctx.clearRect(0, 0, farInfo.tw, farInfo.th);
    if (nearInfo) nearInfo.ctx.clearRect(0, 0, nearInfo.tw, nearInfo.th);

    for (let i = 0; i < depthParticles.length; i++) {
        const p = depthParticles[i];
        const targetInfo = (p.plane === 1 && nearInfo) ? nearInfo : farInfo;
        if (!targetInfo) continue;
        const ctx = targetInfo.ctx;
        ctx.beginPath();
        ctx.arc(p.bx, p.by, p.radius, 0, Math.PI * 2);
        ctx.fillStyle = isLightSurface
            ? ("rgba(" + accTriplet + "," + (p.alpha * 0.88).toFixed(3) + ")")
            : ("rgba(255,255,255," + p.alpha.toFixed(3) + ")");
        ctx.fill();
    }
}

let fogNoiseTileCanvas = null;
let fogNoiseTileTheme = "";
let cachedFogVeilGrad = null;
let cachedFogVeilKey = "";
function ensureFogNoiseTile(isLightSurface) {
    const themeKey = isLightSurface ? "light" : "dark";
    if (fogNoiseTileCanvas && fogNoiseTileTheme === themeKey) return fogNoiseTileCanvas;
    if (typeof document === "undefined" || typeof document.createElement !== "function") return null;
    try {
        const c = document.createElement("canvas");
        const tw = 128, th = 64;
        c.width = tw;
        c.height = th;
        const cctx = typeof c.getContext === "function" ? c.getContext("2d") : null;
        if (!cctx || typeof cctx.createImageData !== "function" || typeof cctx.putImageData !== "function") return null;
        const img = cctx.createImageData(tw, th);
        const d = img.data;
        const cr = isLightSurface ? 210 : 196;
        const cg = isLightSurface ? 222 : 214;
        const cb = isLightSurface ? 238 : 236;
        const twoPi = Math.PI * 2;
        for (let y = 0; y < th; y++) {
            const ny = y / th;
            // Smooth vertical envelope so top/bottom of tile fade organically
            const vEnv = Math.sin(ny * Math.PI);
            for (let x = 0; x < tw; x++) {
                const nx = x / tw;
                // Seamless periodic multi-octave harmonic mist field (zero tile seams!)
                const w1 = Math.sin(nx * twoPi + ny * twoPi * 0.5) * 0.42;
                const w2 = Math.cos(nx * twoPi * 2 - ny * twoPi * 1.0 + 1.1) * 0.28;
                const w3 = Math.sin(nx * twoPi * 3 + ny * twoPi * 2.0 + 2.4) * 0.18;
                const w4 = Math.cos(nx * twoPi * 5 - ny * twoPi * 3.0 + 0.7) * 0.12;
                const val = Math.max(0, Math.min(1, 0.5 + 0.5 * (w1 + w2 + w3 + w4)));
                const a = Math.round(Math.pow(val, 1.35) * vEnv * 150);
                const idx = (y * tw + x) * 4;
                d[idx] = cr;
                d[idx + 1] = cg;
                d[idx + 2] = cb;
                d[idx + 3] = a;
            }
        }
        cctx.putImageData(img, 0, 0);
        fogNoiseTileCanvas = c;
        fogNoiseTileTheme = themeKey;
        return c;
    } catch {
        return null;
    }
}

function getWeatherIntensityCurve(intensity) {
    const k = Math.max(0.2, Math.min(1.0, Number(intensity) || 0.7));
    const norm = Math.max(0, Math.min(1, (k - 0.2) / 0.8)); // 0.0 at 20% -> 1.0 at 100%
    return { k, norm, curve: Math.pow(norm, 1.15) };
}

function createWeatherPrng(seedStr) {
    let h = 2166136261 >>> 0;
    const s = String(seedStr || "");
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619) >>> 0;
    }
    let a = (h || 0x9e3779b9) >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function seedWeatherParticles(mode, intensity, vw, vh, fullVw = vw, fullVh = vh) {
    const { k, norm, curve } = getWeatherIntensityCurve(intensity);
    const seedVw = Math.max(160, Number(fullVw) || Number(vw) || 1280);
    const seedVh = Math.max(90, Number(fullVh) || Number(vh) || 800);
    const areaScale = Math.max(0.55, Math.min(1.35, (seedVw * seedVh) / (1280 * 800)));
    // Key particle seed by FULL viewport dimensions so Sidebar mount/collapse/resize NEVER wipes and respawns all particles
    const bucketKey = mode + "|" + k.toFixed(2) + "|" + Math.round(seedVw / 80) + "x" + Math.round(seedVh / 80);
    if (weatherActiveModeKey === bucketKey && weatherParticles.length > 0) return;
    weatherActiveModeKey = bucketKey;
    weatherParticles = [];
    weatherSplashes = [];
    weatherLightningAlpha = 0;
    const rand = createWeatherPrng(mode + "|" + k.toFixed(2) + "|" + String(sharedWeatherEpochMs));
    const epochSec = Math.max(0, (Date.now() - sharedWeatherEpochMs) / 1000);
    weatherNextLightningTs = Date.now() + (3800 - curve * 1600) + rand() * (5600 - curve * 2200);

    if (mode === "rain" || mode === "storm") {
        const isStorm = mode === "storm";
        // Honest 20% -> 100% progression normalized by viewport area for cross-account visual parity
        const minCount = isStorm ? 36 : 22;
        const maxCount = isStorm ? 360 : 270;
        const count = Math.max(12, Math.round((minCount + curve * (maxCount - minCount)) * areaScale));
        const speedMul = 0.70 + curve * 0.52;
        const alphaMul = 0.56 + curve * 0.86;
        const lenMul = 0.70 + curve * 0.65;
        const lwMul = 0.72 + curve * 0.62;
        const spanW = seedVw + 240;
        const spanH = seedVh + 80;
        for (let i = 0; i < count; i++) {
            const z = 0.28 + rand() * 0.88;
            const vx = (isStorm ? (-135 - curve * 155) : (-45 - curve * 65)) * z;
            const vy = (isStorm ? 780 : 580) * z * speedMul;
            const len = ((isStorm ? 15 : 11) + z * (isStorm ? 18 : 14)) * lenMul;
            const norm = Math.hypot(vx, vy) || 1;
            const x0 = rand() * spanW - 120;
            const y0 = rand() * seedVh;
            const xSynced = (((x0 + vx * epochSec + 120) % spanW) + spanW) % spanW - 120;
            const ySynced = (((y0 + vy * epochSec) % spanH) + spanH) % spanH - 24;
            weatherParticles.push({
                x: xSynced,
                y: ySynced,
                x0,
                y0,
                spanW,
                spanH,
                z,
                vx,
                vy,
                len,
                dx: (vx / norm) * len,
                dy: (vy / norm) * len,
                lw: (0.55 + z * 0.72) * lwMul,
                alpha: Math.min(0.76, ((isStorm ? 0.19 : 0.14) + z * 0.26) * alphaMul),
            });
        }
    } else if (mode === "snow") {
        // 20%: ~18 delicate small flakes; 100%: ~235 multi-plane snowflakes, area-normalized
        const count = Math.max(12, Math.round((18 + curve * 217) * areaScale));
        const sizeMul = 0.72 + curve * 0.66;
        const alphaMul = 0.58 + curve * 0.68;
        const speedMul = 0.68 + curve * 0.62;
        const spanW = seedVw + 32;
        const spanH = seedVh + 28;
        for (let i = 0; i < count; i++) {
            const z = 0.25 + rand() * 0.95;
            const vy = (18 + z * 42) * speedMul;
            const driftX = (4 + curve * 26) * (0.4 + z * 0.6);
            const freq = 0.7 + rand() * 1.2;
            const phase0 = rand() * Math.PI * 2;
            const x0 = rand() * seedVw;
            const y0 = rand() * seedVh;
            const xSynced = (((x0 + driftX * epochSec + 16) % spanW) + spanW) % spanW - 16;
            const ySynced = (((y0 + vy * epochSec + 14) % spanH) + spanH) % spanH - 14;
            weatherParticles.push({
                x: xSynced,
                y: ySynced,
                x0,
                y0,
                spanW,
                spanH,
                phase0,
                z,
                r: (0.85 + z * 2.55) * sizeMul,
                vy,
                driftX,
                phase: phase0 + freq * epochSec,
                freq,
                amp: (10 + z * 22) * (0.65 + curve * 0.65),
                alpha: Math.min(0.88, (0.24 + z * 0.44) * alphaMul),
            });
        }
    } else if (mode === "wind") {
        // 20%: ~12 gentle slow wisps; 100%: ~140 brisk sweeping wind streams + dust motes, area-normalized
        const count = Math.max(8, Math.round((12 + curve * 128) * areaScale));
        const speedMul = 0.58 + curve * 0.92;
        const alphaMul = 0.52 + curve * 0.92;
        const lenMul = 0.65 + curve * 0.85;
        const spanH = seedVh + 48;
        for (let i = 0; i < count; i++) {
            const z = 0.30 + rand() * 0.85;
            const vx = (190 + z * 320) * speedMul;
            const vy = (-12 + rand() * 30) * (0.6 + curve * 0.6);
            const len = (34 + z * 76) * lenMul;
            const spanW = seedVw + len + 84;
            const x0 = rand() * seedVw;
            const y0 = rand() * seedVh;
            const phase0 = rand() * Math.PI * 2;
            const phaseSpeed = 2.0 + curve * 1.6;
            const xSynced = (((x0 + vx * epochSec + len + 24) % spanW) + spanW) % spanW - len - 24;
            const ySynced = (((y0 + vy * epochSec + 24) % spanH) + spanH) % spanH - 24;
            weatherParticles.push({
                x: xSynced,
                y: ySynced,
                x0,
                y0,
                spanW,
                spanH,
                phase0,
                phaseSpeed,
                z,
                vx,
                vy,
                len,
                lw: (0.75 + z * 0.85) * (0.75 + curve * 0.55),
                phase: phase0 + epochSec * phaseSpeed,
                isMote: i % 4 === 0,
                alpha: Math.min(0.56, (0.10 + z * 0.22) * alphaMul),
            });
        }
    } else if (mode === "fog") {
        // Atmospheric full-width rolling mist strata synchronized by sharedWeatherEpochMs (ZERO crawling ovals!)
        const bandCount = Math.round(3 + norm * 3); // 3 layers at 20% -> 6 dense overlapping strata at 100%
        for (let i = 0; i < bandCount; i++) {
            const frac = bandCount > 1 ? i / (bandCount - 1) : 0.5;
            const z = 0.28 + frac * 0.72;
            const dir = i % 2 === 0 ? 1 : -1;
            const speed = dir * (0.09 + z * 0.16) * (0.55 + curve * 0.85);
            const driftSpeed = dir * (9 + z * 18) * (0.5 + curve * 0.85);
            const phase0 = i * 1.47 + rand() * 1.5;
            const phase20 = i * 2.31 + rand() * 1.5;
            const drift0 = rand() * 256;
            weatherParticles.push({
                z,
                yCenterFrac: 0.24 + frac * 0.68,
                thicknessFrac: 0.30 + (1 - frac * 0.35) * 0.26,
                phase0,
                phase20,
                drift0,
                phase: phase0 + speed * epochSec,
                phase2: phase20 - speed * 0.62 * epochSec,
                speed,
                driftPx: drift0 + driftSpeed * epochSec,
                driftSpeed,
                waveAmp: (18 + z * 34) * (0.55 + curve * 0.75),
                freq1: 1.0 + (i % 3) * 0.45,
                freq2: 2.1 + (i % 2) * 0.75,
                alphaBase: (0.032 + curve * 0.145) * (0.72 + frac * 0.42),
                _grad: null,
                _gradKey: "",
            });
        }
    }
}

function resyncWeatherParticlesToEpoch() {
    if (!weatherParticles.length) return;
    const mode = getEffectiveWeatherMode();
    const epochSec = Math.max(0, (Date.now() - sharedWeatherEpochMs) / 1000);
    if (mode === "rain" || mode === "storm") {
        for (let i = 0; i < weatherParticles.length; i++) {
            const p = weatherParticles[i];
            if (!Number.isFinite(p.x0) || !Number.isFinite(p.spanW) || !Number.isFinite(p.spanH)) continue;
            p.x = (((p.x0 + p.vx * epochSec + 120) % p.spanW) + p.spanW) % p.spanW - 120;
            p.y = (((p.y0 + p.vy * epochSec) % p.spanH) + p.spanH) % p.spanH - 24;
        }
        weatherSplashes = [];
    } else if (mode === "snow") {
        for (let i = 0; i < weatherParticles.length; i++) {
            const p = weatherParticles[i];
            if (!Number.isFinite(p.x0) || !Number.isFinite(p.spanW) || !Number.isFinite(p.spanH)) continue;
            p.x = (((p.x0 + p.driftX * epochSec + 16) % p.spanW) + p.spanW) % p.spanW - 16;
            p.y = (((p.y0 + p.vy * epochSec + 14) % p.spanH) + p.spanH) % p.spanH - 14;
            p.phase = p.phase0 + p.freq * epochSec;
        }
    } else if (mode === "wind") {
        for (let i = 0; i < weatherParticles.length; i++) {
            const p = weatherParticles[i];
            if (!Number.isFinite(p.x0) || !Number.isFinite(p.spanW) || !Number.isFinite(p.spanH)) continue;
            p.x = (((p.x0 + p.vx * epochSec + p.len + 24) % p.spanW) + p.spanW) % p.spanW - p.len - 24;
            p.y = (((p.y0 + p.vy * epochSec + 24) % p.spanH) + p.spanH) % p.spanH - 24;
            p.phase = p.phase0 + epochSec * (p.phaseSpeed || 2.5);
        }
    } else if (mode === "fog") {
        for (let i = 0; i < weatherParticles.length; i++) {
            const b = weatherParticles[i];
            if (!Number.isFinite(b.phase0)) continue;
            b.phase = b.phase0 + b.speed * epochSec;
            b.phase2 = b.phase20 - b.speed * 0.62 * epochSec;
            b.driftPx = b.drift0 + b.driftSpeed * epochSec;
        }
    }
}

let snowSpriteCanvasDark = null;
let snowSpriteCanvasLight = null;
function ensureSnowSpriteCanvas(isLightSurface) {
    const cached = isLightSurface ? snowSpriteCanvasLight : snowSpriteCanvasDark;
    if (cached) return cached;
    if (typeof document === "undefined" || typeof document.createElement !== "function") return null;
    try {
        const c = document.createElement("canvas");
        const sz = 32;
        c.width = sz;
        c.height = sz;
        const sctx = typeof c.getContext === "function" ? c.getContext("2d") : null;
        if (!sctx || typeof sctx.createRadialGradient !== "function") return null;
        const half = sz * 0.5;
        const g = sctx.createRadialGradient(half, half, 0.5, half, half, half - 1);
        if (isLightSurface) {
            g.addColorStop(0, "rgba(130, 162, 204, 1)");
            g.addColorStop(0.45, "rgba(130, 162, 204, 0.72)");
            g.addColorStop(1, "rgba(130, 162, 204, 0)");
        } else {
            g.addColorStop(0, "rgba(248, 251, 255, 1)");
            g.addColorStop(0.42, "rgba(235, 245, 255, 0.74)");
            g.addColorStop(1, "rgba(224, 240, 255, 0)");
        }
        sctx.fillStyle = g;
        if (typeof sctx.beginPath === "function" && typeof sctx.arc === "function" && typeof sctx.fill === "function") {
            sctx.beginPath();
            sctx.arc(half, half, half - 1, 0, Math.PI * 2);
            sctx.fill();
        } else if (typeof sctx.fillRect === "function") {
            sctx.fillRect(0, 0, sz, sz);
        }
        if (isLightSurface) snowSpriteCanvasLight = c;
        else snowSpriteCanvasDark = c;
        return c;
    } catch {
        return null;
    }
}

const WEATHER_ALPHA_BUCKETS = 4;
const fxBuckets = Array.from({ length: WEATHER_ALPHA_BUCKETS }, () => []);
function resetFxBuckets() {
    for (let b = 0; b < WEATHER_ALPHA_BUCKETS; b++) fxBuckets[b].length = 0;
}

function drawWeatherFrame(dtSec) {
    const mode = getEffectiveWeatherMode();
    if (!isWeatherActive()) {
        if (weatherCanvas) weatherCanvas.style.display = "none";
        clearFxCanvas(weatherCanvas);
        return;
    }
    // Never render snow/rain over an undecoded or unattached blank black backdrop while a configured static/video wallpaper is still loading
    if (!isWallpaperMediaPaintedReady()) {
        if (weatherCanvas) weatherCanvas.style.display = "none";
        clearFxCanvas(weatherCanvas);
        return;
    }
    if (weatherCanvas && weatherCanvas.style.display === "none") weatherCanvas.style.display = "";
    const info = ensureWeatherCanvasSize(weatherCanvas, mode);
    if (!info) return;
    const { ctx, vw, vh, fullVw, fullVh, insetLeft = 0, insetTop = 0 } = info;
    const worldW = Math.max(vw, Number(fullVw) || vw);
    const worldH = Math.max(vh, Number(fullVh) || vh);
    const intensity = Math.max(0.2, Math.min(1.0, Number(state.weatherIntensity ?? 0.7) || 0.7));
    const { curve } = getWeatherIntensityCurve(intensity);
    seedWeatherParticles(mode, intensity, vw, vh, worldW, worldH);
    ctx.clearRect(0, 0, vw, vh);

    const isLightSurface = document.documentElement?.dataset?.agySurface === "light";
    const parallaxOn = isParallaxActive();
    const now = Date.now();

    if (mode === "rain" || mode === "storm") {
        const strokeRgb = isLightSurface ? "70, 108, 160" : "204, 228, 255";
        const maxSplashes = Math.round(6 + curve * (mode === "storm" ? 48 : 34));
        const splashChance = 0.08 + curve * 0.28;
        ctx.lineCap = "round";
        resetFxBuckets();
        const alphaSum = [0, 0, 0, 0];
        const lwSum = [0, 0, 0, 0];
        const minAlpha = 0.08;
        const maxAlpha = 0.76;
        for (let i = 0; i < weatherParticles.length; i++) {
            const p = weatherParticles[i];
            p.x += p.vx * dtSec;
            p.y += p.vy * dtSec;
            if (p.y > worldH + 28 || p.x < -160) {
                if (p.y > worldH - 6 && weatherSplashes.length < maxSplashes && Math.random() < splashChance) {
                    weatherSplashes.push({
                        x: Math.max(0, Math.min(vw, p.x - insetLeft)),
                        y: vh - 4 - Math.random() * 14,
                        r: 1,
                        maxR: (4.5 + curve * 5.5) + Math.random() * 5,
                        alpha: p.alpha * 0.85,
                    });
                }
                p.x = Math.random() * (worldW + 240) - 40;
                p.y = -24 - Math.random() * 50;
            }
            const pxOff = parallaxOn ? (0.45 - p.z) * curPxX * 1.1 : 0;
            const pyOff = parallaxOn ? (0.45 - p.z) * curPxY * 0.7 : 0;
            const rx = p.x + pxOff - insetLeft;
            const ry = p.y + pyOff - insetTop;
            const b = Math.min(3, Math.max(0, Math.floor(((p.alpha - minAlpha) / (maxAlpha - minAlpha)) * WEATHER_ALPHA_BUCKETS)));
            fxBuckets[b].push(rx, ry, rx + p.dx, ry + p.dy);
            alphaSum[b] += p.alpha;
            lwSum[b] += p.lw;
        }
        for (let b = 0; b < WEATHER_ALPHA_BUCKETS; b++) {
            const pts = fxBuckets[b];
            const cnt = pts.length >> 2;
            if (!cnt) continue;
            ctx.beginPath();
            ctx.lineWidth = lwSum[b] / cnt;
            ctx.strokeStyle = "rgba(" + strokeRgb + "," + (alphaSum[b] / cnt).toFixed(3) + ")";
            for (let j = 0; j < pts.length; j += 4) {
                ctx.moveTo(pts[j], pts[j + 1]);
                ctx.lineTo(pts[j + 2], pts[j + 3]);
            }
            ctx.stroke();
        }
        if (weatherSplashes.length > 0) {
            let spAlphaSum = 0;
            let spActiveCount = 0;
            ctx.beginPath();
            for (let s = weatherSplashes.length - 1; s >= 0; s--) {
                const sp = weatherSplashes[s];
                sp.r += (20 + curve * 14) * dtSec;
                sp.alpha -= 1.75 * dtSec;
                if (sp.alpha <= 0.01 || sp.r >= sp.maxR) {
                    weatherSplashes.splice(s, 1);
                    continue;
                }
                ctx.moveTo(sp.x + sp.r, sp.y);
                if (typeof ctx.ellipse === "function") {
                    ctx.ellipse(sp.x, sp.y, sp.r, sp.r * 0.34, 0, 0, Math.PI * 2);
                } else if (typeof ctx.arc === "function") {
                    ctx.arc(sp.x, sp.y, sp.r, 0, Math.PI * 2);
                }
                spAlphaSum += sp.alpha;
                spActiveCount++;
            }
            if (spActiveCount > 0) {
                ctx.lineWidth = 0.85;
                ctx.strokeStyle = "rgba(" + strokeRgb + "," + (spAlphaSum / spActiveCount).toFixed(3) + ")";
                ctx.stroke();
            }
        }
        if (mode === "storm") {
            if (now >= weatherNextLightningTs) {
                weatherLightningAlpha = (0.12 + curve * 0.22) + Math.random() * 0.10;
                weatherNextLightningTs = now + (6800 - curve * 3000) + Math.random() * (7200 - curve * 2800);
                playThunderRumble();
            }
            if (weatherLightningAlpha > 0.005) {
                ctx.fillStyle = "rgba(220, 236, 255, " + weatherLightningAlpha.toFixed(3) + ")";
                ctx.fillRect(0, 0, vw, vh);
                weatherLightningAlpha = Math.max(0, weatherLightningAlpha - dtSec * 0.95);
            }
        }
    } else if (mode === "snow") {
        const fillRgb = isLightSurface ? "130, 162, 204" : "242, 248, 255";
        const snowSprite = ensureSnowSpriteCanvas(isLightSurface);
        const canDrawSprite = Boolean(snowSprite && typeof ctx.drawImage === "function");
        resetFxBuckets();
        const alphaSum = [0, 0, 0, 0];
        const minAlpha = 0.14;
        const maxAlpha = 0.88;
        for (let i = 0; i < weatherParticles.length; i++) {
            const p = weatherParticles[i];
            p.phase += p.freq * dtSec;
            p.y += p.vy * dtSec;
            p.x += (Math.sin(p.phase) * p.amp + p.driftX) * dtSec;
            if (p.y > worldH + 14) {
                p.y = -14;
                p.x = Math.random() * worldW;
            }
            if (p.x < -16) p.x += worldW + 32;
            if (p.x > worldW + 16) p.x -= worldW + 32;
            const pxOff = parallaxOn ? (0.45 - p.z) * curPxX * 1.35 : 0;
            const pyOff = parallaxOn ? (0.45 - p.z) * curPxY * 1.15 : 0;
            const snowWrapW = worldW + 32;
            const sxWorld = ((p.x + pxOff + 16) % snowWrapW + snowWrapW) % snowWrapW - 16;
            const sx = sxWorld - insetLeft;
            const sy = p.y + pyOff - insetTop;
            const b = Math.min(3, Math.max(0, Math.floor(((p.alpha - minAlpha) / (maxAlpha - minAlpha)) * WEATHER_ALPHA_BUCKETS)));
            fxBuckets[b].push(sx, sy, p.r);
            alphaSum[b] += p.alpha;
        }
        const prevAlpha = ctx.globalAlpha;
        for (let b = 0; b < WEATHER_ALPHA_BUCKETS; b++) {
            const pts = fxBuckets[b];
            const cnt = (pts.length / 3) | 0;
            if (!cnt) continue;
            const avgAlpha = alphaSum[b] / cnt;
            if (canDrawSprite) {
                ctx.globalAlpha = Math.max(0.08, Math.min(1, avgAlpha));
                for (let j = 0; j < pts.length; j += 3) {
                    const d = (pts[j + 2] * 2.75 + 0.5) | 0;
                    const halfD = d >> 1;
                    ctx.drawImage(snowSprite, (pts[j] - halfD) | 0, (pts[j + 1] - halfD) | 0, d, d);
                }
            } else {
                ctx.beginPath();
                ctx.fillStyle = "rgba(" + fillRgb + "," + avgAlpha.toFixed(3) + ")";
                for (let j = 0; j < pts.length; j += 3) {
                    ctx.moveTo(pts[j] + pts[j + 2], pts[j + 1]);
                    ctx.arc(pts[j], pts[j + 1], pts[j + 2], 0, Math.PI * 2);
                }
                ctx.fill();
            }
        }
        if (canDrawSprite) ctx.globalAlpha = prevAlpha === undefined ? 1 : prevAlpha;
    } else if (mode === "wind") {
        const strokeRgb = isLightSurface ? "88, 114, 146" : "224, 236, 250";
        ctx.lineCap = "round";
        resetFxBuckets();
        const alphaSum = [0, 0, 0, 0];
        const lwSum = [0, 0, 0, 0];
        const motePts = [];
        let moteAlphaSum = 0;
        const minAlpha = 0.05;
        const maxAlpha = 0.56;
        for (let i = 0; i < weatherParticles.length; i++) {
            const p = weatherParticles[i];
            p.phase += dtSec * (2.0 + curve * 1.6);
            p.x += p.vx * dtSec;
            p.y += (p.vy + Math.sin(p.phase) * (14 + curve * 16)) * dtSec;
            if (p.x > worldW + p.len + 24) {
                p.x = -p.len - Math.random() * 60;
                p.y = Math.random() * worldH;
            }
            if (p.y < -24) p.y += worldH + 48;
            if (p.y > worldH + 24) p.y -= worldH + 48;
            const pxOff = parallaxOn ? (0.45 - p.z) * curPxX * 1.25 : 0;
            const pyOff = parallaxOn ? (0.45 - p.z) * curPxY * 0.95 : 0;
            const wx = p.x + pxOff - insetLeft;
            const wy = p.y + pyOff - insetTop;
            if (p.isMote) {
                motePts.push(wx, wy);
                moteAlphaSum += Math.min(0.75, p.alpha * 1.45);
            } else {
                const b = Math.min(3, Math.max(0, Math.floor(((p.alpha - minAlpha) / (maxAlpha - minAlpha)) * WEATHER_ALPHA_BUCKETS)));
                fxBuckets[b].push(wx, wy, wx + p.len * 0.5, wy + Math.sin(p.phase) * (6 + curve * 8), wx + p.len, wy + 3);
                alphaSum[b] += p.alpha;
                lwSum[b] += p.lw;
            }
        }
        if (motePts.length > 0) {
            const moteR = 1.4 + curve * 1.4;
            const mCnt = motePts.length >> 1;
            ctx.beginPath();
            ctx.fillStyle = "rgba(" + strokeRgb + "," + (moteAlphaSum / mCnt).toFixed(3) + ")";
            for (let j = 0; j < motePts.length; j += 2) {
                ctx.moveTo(motePts[j] + moteR, motePts[j + 1]);
                ctx.arc(motePts[j], motePts[j + 1], moteR, 0, Math.PI * 2);
            }
            ctx.fill();
        }
        for (let b = 0; b < WEATHER_ALPHA_BUCKETS; b++) {
            const pts = fxBuckets[b];
            const cnt = (pts.length / 6) | 0;
            if (!cnt) continue;
            ctx.beginPath();
            ctx.lineWidth = lwSum[b] / cnt;
            ctx.strokeStyle = "rgba(" + strokeRgb + "," + (alphaSum[b] / cnt).toFixed(3) + ")";
            for (let j = 0; j < pts.length; j += 6) {
                ctx.moveTo(pts[j], pts[j + 1]);
                ctx.quadraticCurveTo(pts[j + 2], pts[j + 3], pts[j + 4], pts[j + 5]);
            }
            ctx.stroke();
        }
    } else if (mode === "fog") {
        // Multi-layer full-viewport atmospheric mist strata + vertical veil + seamless noise sheet (zero ovals!)
        const fogRgb = isLightSurface ? "204, 216, 232" : "186, 206, 228";
        const baseVeilAlpha = 0.032 + curve * 0.245;

        // 1. Atmospheric full-screen vertical horizon mist veil (cached gradient per viewport/theme/intensity)
        if (typeof ctx.createLinearGradient === "function") {
            const veilKey = (isLightSurface ? "L" : "D") + "|" + vh + "|" + baseVeilAlpha.toFixed(3);
            if (!cachedFogVeilGrad || cachedFogVeilKey !== veilKey) {
                const veilGrad = ctx.createLinearGradient(0, vh, 0, 0);
                veilGrad.addColorStop(0, "rgba(" + fogRgb + "," + (baseVeilAlpha * 1.15).toFixed(3) + ")");
                veilGrad.addColorStop(0.42, "rgba(" + fogRgb + "," + (baseVeilAlpha * 0.68).toFixed(3) + ")");
                veilGrad.addColorStop(0.78, "rgba(" + fogRgb + "," + (baseVeilAlpha * 0.24).toFixed(3) + ")");
                veilGrad.addColorStop(1, "rgba(" + fogRgb + ",0)");
                cachedFogVeilGrad = veilGrad;
                cachedFogVeilKey = veilKey;
            }
            ctx.fillStyle = cachedFogVeilGrad;
            ctx.fillRect(0, 0, vw, vh);
        } else {
            ctx.fillStyle = "rgba(" + fogRgb + "," + (baseVeilAlpha * 0.65).toFixed(3) + ")";
            ctx.fillRect(0, 0, vw, vh);
        }

        // 2. Full-width multi-harmonic billowing mist ribbons drifting across distinct depth planes
        const steps = 16;
        const stepX = (worldW + 160) / steps;
        for (let i = 0; i < weatherParticles.length; i++) {
            const b = weatherParticles[i];
            b.phase += b.speed * dtSec;
            b.phase2 -= b.speed * 0.62 * dtSec;
            b.driftPx += b.driftSpeed * dtSec;

            const pyOff = parallaxOn ? (0.45 - b.z) * curPxY * 1.05 : 0;
            const pxShift = parallaxOn ? (0.45 - b.z) * curPxX * 0.008 : 0;
            const bandH = worldH * b.thicknessFrac;
            const centerY = worldH * b.yCenterFrac + pyOff - insetTop;
            const topY = centerY - bandH * 0.55;
            const botY = Math.min(vh + 40, centerY + bandH * 0.72);

            if (typeof ctx.createLinearGradient === "function" && typeof ctx.lineTo === "function") {
                const gradTop = Math.round((topY - b.waveAmp) / 2) * 2;
                const gradBot = Math.round(botY / 2) * 2;
                const gradKey = (isLightSurface ? "L" : "D") + "|" + gradTop + "|" + gradBot + "|" + b.alphaBase.toFixed(3);
                if (!b._grad || b._gradKey !== gradKey) {
                    const nextGrad = ctx.createLinearGradient(0, gradTop, 0, gradBot);
                    nextGrad.addColorStop(0, "rgba(" + fogRgb + ",0)");
                    nextGrad.addColorStop(0.36, "rgba(" + fogRgb + "," + b.alphaBase.toFixed(3) + ")");
                    nextGrad.addColorStop(0.72, "rgba(" + fogRgb + "," + (b.alphaBase * 0.75).toFixed(3) + ")");
                    nextGrad.addColorStop(1, "rgba(" + fogRgb + ",0)");
                    b._grad = nextGrad;
                    b._gradKey = gradKey;
                }

                ctx.beginPath();
                for (let s = 0; s <= steps; s++) {
                    const sx = -80 - insetLeft + s * stepX;
                    const u = (s / steps) * Math.PI * 2;
                    const waveY = topY
                        + Math.sin(u * b.freq1 + b.phase + pxShift) * b.waveAmp
                        + Math.cos(u * b.freq2 + b.phase2 - pxShift * 0.6) * (b.waveAmp * 0.45);
                    if (s === 0) ctx.moveTo(sx, waveY);
                    else ctx.lineTo(sx, waveY);
                }
                ctx.lineTo(vw + 80, botY);
                ctx.lineTo(-80, botY);
                ctx.closePath?.();
                ctx.fillStyle = b._grad;
                ctx.fill();
            } else {
                ctx.fillStyle = "rgba(" + fogRgb + "," + b.alphaBase.toFixed(3) + ")";
                ctx.fillRect(0, Math.max(0, topY), vw, Math.max(24, botY - topY));
            }
        }

        // 3. Soft seamlessly-tiled organic mist sheet overlay (when offscreen canvas is supported)
        const fogTile = ensureFogNoiseTile(isLightSurface);
        if (fogTile && typeof ctx.drawImage === "function" && weatherParticles.length > 0) {
            const tileW = Math.max(420, Math.round(worldW * 0.68));
            const tileH = Math.round(worldH * 0.85);
            const prevAlpha = ctx.globalAlpha;
            for (let t = 0; t < Math.min(1, weatherParticles.length); t++) {
                const b = weatherParticles[t];
                const ox = parallaxOn ? (0.45 - b.z) * curPxX * 1.15 : 0;
                const oy = parallaxOn ? (0.45 - b.z) * curPxY * 0.65 : 0;
                const scrollX = (((b.driftPx * 1.8 + ox - insetLeft) % tileW) + tileW) % tileW;
                ctx.globalAlpha = Math.min(0.48, 0.08 + curve * 0.30);
                const drawY = Math.round(worldH * 0.20 + oy - insetTop);
                for (let x = -tileW + scrollX; x < vw + tileW; x += tileW) {
                    ctx.drawImage(fogTile, Math.round(x), drawY, tileW, tileH);
                }
            }
            ctx.globalAlpha = prevAlpha === undefined ? 1 : prevAlpha;
        }
    }
}

// ----- Real Per-Mode CC0/MIT Web Audio Weather Loop Engine -----
function getWebAudioCtor() {
    if (typeof window !== "undefined") {
        if (typeof window.AudioContext === "function") return window.AudioContext;
        if (typeof window.webkitAudioContext === "function") return window.webkitAudioContext;
    }
    if (typeof AudioContext === "function") return AudioContext;
    if (typeof webkitAudioContext === "function") return webkitAudioContext;
    return null;
}

const WEATHER_AUDIO_PROFILES = {
    rain:  { hp: 230, lp: 8400, gain: 0.42 },
    storm: { hp: 130, lp: 7800, gain: 0.48 },
    wind:  { hp: 155, lp: 3800, gain: 0.44 },
    snow:  { hp: 460, lp: 2600, gain: 0.30 },
    fog:   { hp: 140, lp: 1350, gain: 0.32 },
};

function stopActiveWeatherSource() {
    if (!weatherAudioState.activeSource) return;
    try { weatherAudioState.activeSource.stop?.(); } catch {}
    try { weatherAudioState.activeSource.disconnect?.(); } catch {}
    weatherAudioState.activeSource = null;
    weatherAudioState.activeMode = "";
}

function attachWeatherAudioSource(ctx, buf, modeKey) {
    if (!ctx || !buf || !weatherAudioState.hpFilter) return;
    if (weatherAudioState.activeMode === modeKey && weatherAudioState.activeSource) return;
    stopActiveWeatherSource();
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.connect(weatherAudioState.hpFilter);
    src.start(0);
    weatherAudioState.activeSource = src;
    weatherAudioState.activeMode = modeKey;
}

function loadWeatherAudioBuffer(ctx, modeKey) {
    if (!ctx || !modeKey) return Promise.resolve(null);
    if (weatherAudioState.modeBuffers.has(modeKey)) {
        return Promise.resolve(weatherAudioState.modeBuffers.get(modeKey));
    }
    if (weatherAudioState.modeLoads.has(modeKey)) {
        return weatherAudioState.modeLoads.get(modeKey);
    }
    if (typeof ctx.decodeAudioData !== "function" || typeof fetch !== "function") {
        return Promise.resolve(null);
    }
    const p = apiFetch("/weather/audio/" + encodeURIComponent(modeKey))
        .then((res) => (res && res.ok && typeof res.arrayBuffer === "function" ? res.arrayBuffer() : null))
        .then((arr) => {
            if (!arr || !arr.byteLength || weatherAudioState.ctx !== ctx) return null;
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
            if (decoded && weatherAudioState.ctx === ctx) {
                weatherAudioState.modeBuffers.set(modeKey, decoded);
                if (modeKey !== "thunder" && getEffectiveWeatherMode() === modeKey && shouldPlayWeatherAudio()) {
                    attachWeatherAudioSource(ctx, decoded, modeKey);
                }
            }
            return decoded || null;
        })
        .catch(() => null)
        .finally(() => {
            weatherAudioState.modeLoads.delete(modeKey);
        });
    weatherAudioState.modeLoads.set(modeKey, p);
    return p;
}

function ensureWeatherAudioGraph() {
    if (weatherAudioState.ctx && weatherAudioState.masterGain) return true;
    const AudioCtor = getWebAudioCtor();
    if (!AudioCtor) return false;
    try {
        const ctx = new AudioCtor();

        const hpFilter = ctx.createBiquadFilter();
        hpFilter.type = "highpass";
        hpFilter.frequency.value = 230;

        const lpFilter = ctx.createBiquadFilter();
        lpFilter.type = "lowpass";
        lpFilter.frequency.value = 8400;
        lpFilter.Q.value = 0.55;

        const masterGain = ctx.createGain();
        masterGain.gain.value = 0;

        hpFilter.connect(lpFilter);
        lpFilter.connect(masterGain);
        masterGain.connect(ctx.destination);

        weatherAudioState.ctx = ctx;
        weatherAudioState.hpFilter = hpFilter;
        weatherAudioState.lpFilter = lpFilter;
        weatherAudioState.masterGain = masterGain;
        return true;
    } catch {
        return false;
    }
}

function updateWeatherAudioState() {
    if (!fxRuntimeInitialized) return;
    const active = shouldPlayWeatherAudio();
    if (!active) {
        if (weatherAudioState.ctx && weatherAudioState.masterGain) {
            try {
                const now = weatherAudioState.ctx.currentTime || 0;
                weatherAudioState.masterGain.gain.setTargetAtTime(0, now, 0.08);
                if (weatherAudioState.ctx.state === "running" && typeof weatherAudioState.ctx.suspend === "function") {
                    weatherAudioState.ctx.suspend().catch(() => {});
                }
            } catch {}
        }
        return;
    }
    if (!ensureWeatherAudioGraph()) return;
    const ctx = weatherAudioState.ctx;
    const mode = getEffectiveWeatherMode();
    const vol = Math.max(0, Math.min(1, Number(state.weatherVolume ?? 0.45)));
    // Perceptual volume curve: gentle & quiet at 2..10%, full & balanced up to 100%
    const shapedVol = Math.pow(vol, 2.3);
    const intensity = Math.max(0.2, Math.min(1.0, Number(state.weatherIntensity ?? 0.7) || 0.7));
    const cfg = WEATHER_AUDIO_PROFILES[mode] || WEATHER_AUDIO_PROFILES.rain;
    try {
        if (ctx.state === "suspended" && typeof ctx.resume === "function") {
            ctx.resume().catch(() => {});
        }
        const cachedBuf = weatherAudioState.modeBuffers.get(mode);
        if (cachedBuf) {
            attachWeatherAudioSource(ctx, cachedBuf, mode);
        } else {
            if (weatherAudioState.activeMode && weatherAudioState.activeMode !== mode) {
                stopActiveWeatherSource();
            }
            loadWeatherAudioBuffer(ctx, mode);
        }
        if (mode === "storm" && !weatherAudioState.modeBuffers.has("thunder")) {
            loadWeatherAudioBuffer(ctx, "thunder");
        }
        const now = ctx.currentTime || 0;
        if (weatherAudioState.hpFilter) {
            weatherAudioState.hpFilter.frequency.setTargetAtTime(cfg.hp, now, 0.14);
        }
        if (weatherAudioState.lpFilter) {
            weatherAudioState.lpFilter.frequency.setTargetAtTime(cfg.lp, now, 0.14);
        }
        const intensityScale = 0.42 + intensity * 0.58;
        const targetGain = shapedVol * intensityScale * cfg.gain;
        weatherAudioState.masterGain.gain.setTargetAtTime(targetGain, now, 0.18);
        weatherAudioState.mode = mode;
    } catch {}
}

function playThunderRumble() {
    if (!shouldPlayWeatherAudio()) return;
    const ctx = weatherAudioState.ctx;
    if (!ctx || ctx.state !== "running") return;
    const thunderBuf = weatherAudioState.modeBuffers.get("thunder");
    if (!thunderBuf) {
        loadWeatherAudioBuffer(ctx, "thunder");
        return;
    }
    try {
        const now = ctx.currentTime || 0;
        const src = ctx.createBufferSource();
        src.buffer = thunderBuf;
        const hp = ctx.createBiquadFilter();
        hp.type = "highpass";
        hp.frequency.setValueAtTime(95, now);
        const env = ctx.createGain();
        const vol = Math.max(0, Math.min(1, Number(state.weatherVolume ?? 0.45)));
        const peak = Math.max(0.002, Math.min(0.42, Math.pow(vol, 2.1) * 0.42));
        env.gain.setValueAtTime(peak, now);
        src.connect(hp);
        hp.connect(env);
        env.connect(ctx.destination);
        src.start(now);
        src.onended = () => {
            try { src.disconnect(); hp.disconnect(); env.disconnect(); } catch {}
        };
    } catch {}
}

function closeWeatherAudio() {
    stopActiveWeatherSource();
    weatherAudioState.modeLoads.clear();
    weatherAudioState.modeBuffers.clear();
    if (!weatherAudioState.ctx) return;
    try { weatherAudioState.ctx.close?.(); } catch {}
    weatherAudioState.ctx = null;
    weatherAudioState.hpFilter = null;
    weatherAudioState.lpFilter = null;
    weatherAudioState.masterGain = null;
    weatherAudioState.mode = "";
}

function shouldContinueFxLoop() {
    if (isWeatherActive()) return true;
    if (isParallaxActive() && !parallaxSettled) return true;
    return false;
}

function cancelFxFrame() {
    if (fxVideoCbId !== null) {
        if (bgVideo && typeof bgVideo.cancelVideoFrameCallback === "function") {
            try { bgVideo.cancelVideoFrameCallback(fxVideoCbId); } catch {}
        }
        fxVideoCbId = null;
    }
    if (fxRafId === null) return;
    if (fxRafIsTimer) {
        try { clearTimeout(fxRafId); } catch {}
    } else if (typeof cancelAnimationFrame === "function") {
        try { cancelAnimationFrame(fxRafId); } catch {}
    }
    fxRafId = null;
    fxRafIsTimer = false;
}

function getWeatherCadenceMs() {
    const mode = getEffectiveWeatherMode();
    // Smooth 60fps across all weather modes (rain/storm/wind/snow/fog) with zero 30fps stutter
    if (mode === "fog" || mode === "snow" || mode === "rain" || mode === "storm" || mode === "wind") return 16.67;
    return FX_MIN_FRAME_MS;
}

function getFxTargetFrameMs(parallaxActive = isParallaxActive(), weatherActive = isWeatherActive()) {
    if (parallaxActive && !parallaxSettled) return FX_MIN_FRAME_MS;
    if (!weatherActive) return FX_MIN_FRAME_MS;
    return getWeatherCadenceMs();
}

function canSyncWeatherToVideoFrame() {
    if (!isWeatherActive()) return false;
    // Never throttle 60fps weather down to 30fps video frames via rVFC
    if (getWeatherCadenceMs() < 30) return false;
    if (isParallaxActive() && !parallaxSettled) return false;
    if (resolveBgModeLocal() !== "wallpaper" || state.staticWallpaperMode || state.paused) return false;
    if (activeMediaEl !== bgVideo || !bgVideo || !bgVideo.src || bgVideo.paused) return false;
    return typeof bgVideo.requestVideoFrameCallback === "function";
}

function scheduleFxFrame() {
    if (fxRafId !== null || fxVideoCbId !== null || !shouldContinueFxLoop()) return;
    if (canSyncWeatherToVideoFrame() && !fxSyncRafDetected) {
        let ranSync = false;
        const prevDepth = fxRafDepth;
        fxRafDepth++;
        const vHandle = bgVideo.requestVideoFrameCallback((nowMs) => {
            ranSync = true;
            fxVideoCbId = null;
            runFxTick(nowMs);
        });
        fxRafDepth = prevDepth;
        if (!ranSync) {
            fxVideoCbId = vHandle;
            return;
        }
        return;
    }
    if (typeof requestAnimationFrame === "function" && !fxSyncRafDetected) {
        if (fxRafDepth > 0) {
            return;
        }
        let ranSync = false;
        const prevDepth = fxRafDepth;
        fxRafDepth++;
        const handle = requestAnimationFrame((ts) => {
            ranSync = true;
            fxRafId = null;
            fxRafIsTimer = false;
            runFxTick(ts);
        });
        fxRafDepth = prevDepth;
        if (ranSync) {
            fxSyncRafDetected = true;
        } else {
            fxRafId = handle;
            fxRafIsTimer = false;
        }
    } else if (typeof setTimeout === "function") {
        fxRafIsTimer = true;
        const delay = Math.max(16, Math.round(getFxTargetFrameMs()));
        fxRafId = setTimeout(() => {
            fxRafId = null;
            fxRafIsTimer = false;
            runFxTick();
        }, delay);
    }
}

function runFxTick(rafTs) {
    const hasExplicitTs = Number.isFinite(rafTs);
    const now = hasExplicitTs
        ? rafTs
        : ((typeof performance !== "undefined" && typeof performance.now === "function") ? performance.now() : Date.now());
    const parallaxActive = isParallaxActive();
    const weatherActive = isWeatherActive();

    if (!parallaxActive && !weatherActive) {
        syncParallaxTransformOnly();
        drawDepthParticlesFrame();
        if (weatherCanvas && weatherCanvas.style.display !== "none") drawWeatherFrame(0.016);
        cancelFxFrame();
        fxLastFrameTs = 0;
        fxLastRenderTs = 0;
        weatherLastDrawTs = 0;
        return;
    }

    // Adaptive FPS cap: 60Hz divisors (16.67ms / 33.33ms) with 1.5ms vsync jitter tolerance
    const minFrameMs = getFxTargetFrameMs(parallaxActive, weatherActive);
    const frameGateMs = Math.max(12.0, minFrameMs - 1.5);
    if (hasExplicitTs && fxLastRenderTs > 0) {
        const sinceRender = now - fxLastRenderTs;
        if (sinceRender >= 0 && sinceRender < frameGateMs) {
            if (!fxSyncRafDetected && shouldContinueFxLoop()) {
                scheduleFxFrame();
            }
            return;
        }
    }

    const dtSec = fxLastRenderTs > 0
        ? Math.min(0.08, Math.max(0.008, (now - fxLastRenderTs) / 1000))
        : 0.016;
    fxLastFrameTs = now;
    fxLastRenderTs = now;

    if (parallaxActive) {
        if (!fxMetricsCache.valid) refreshFxMetricsCache();
        const maxPx = fxMetricsCache.maxPx;
        const targetPxX = -targetNormX * maxPx;
        const targetPxY = -targetNormY * maxPx * 0.78;
        if (Math.abs(targetPxX - curPxX) < PARALLAX_SETTLE_EPS_PX && Math.abs(targetPxY - curPxY) < PARALLAX_SETTLE_EPS_PX) {
            curPxX = targetPxX;
            curPxY = targetPxY;
            parallaxSettled = true;
        } else {
            const lerpFactor = 1 - Math.exp(-13 * dtSec);
            curPxX += (targetPxX - curPxX) * lerpFactor;
            curPxY += (targetPxY - curPxY) * lerpFactor;
            parallaxSettled = false;
        }
        applyParallaxLayerVars(curPxX, curPxY, fxMetricsCache.overscanScale);
        if (!depthParticlesPaintedKey) drawDepthParticlesFrame();
    } else {
        syncParallaxTransformOnly();
        if (depthParticlesPaintedKey || (parallaxCanvas && parallaxCanvas.style.display !== "none")) {
            drawDepthParticlesFrame();
        }
    }

    if (weatherActive || (weatherCanvas && weatherCanvas.style.display !== "none")) {
        const weatherMinMs = getWeatherCadenceMs();
        const weatherGateMs = Math.max(12.0, weatherMinMs - 1.5);
        const shouldDrawWeather = !weatherActive || !hasExplicitTs || weatherLastDrawTs <= 0 || (now - weatherLastDrawTs) >= weatherGateMs;
        if (shouldDrawWeather) {
            const weatherDtSec = (weatherLastDrawTs > 0 && now >= weatherLastDrawTs)
                ? Math.min(0.10, Math.max(0.008, (now - weatherLastDrawTs) / 1000))
                : dtSec;
            weatherLastDrawTs = now;
            drawWeatherFrame(weatherDtSec);
        }
    }

    if (!fxSyncRafDetected && shouldContinueFxLoop()) {
        scheduleFxFrame();
    } else {
        fxLastRenderTs = 0;
    }
}

function syncParallaxAndWeatherRuntime(redrawStatic = false) {
    if (!fxRuntimeInitialized) return;
    if (typeof syncShaderRuntime === "function") syncShaderRuntime();
    syncLiveFxBudgetAndBlurFlags();
    refreshFxMetricsCache();
    const parallaxActive = isParallaxActive();
    const weatherActive = isWeatherActive();
    setRootFlag(document.documentElement, "agyParallax", parallaxActive ? "1" : null);
    syncParallaxTransformOnly();
    if (!parallaxActive) {
        drawDepthParticlesFrame();
    } else if (redrawStatic || !depthParticlesPaintedKey) {
        drawDepthParticlesFrame(Boolean(redrawStatic));
    } else {
        drawDepthParticlesFrame(false);
    }
    if (!weatherActive) {
        const weatherDisabled = getEffectiveWeatherMode() === "off" || Boolean(state.reduceMotion);
        if (weatherCanvas) weatherCanvas.style.display = "none";
        clearFxCanvas(weatherCanvas);
        if (weatherDisabled) {
            weatherActiveModeKey = "";
            weatherParticles = [];
            weatherSplashes = [];
            weatherHiddenSinceTs = 0;
        } else if (!weatherHiddenSinceTs) {
            weatherHiddenSinceTs = Date.now();
        }
        weatherLastDrawTs = 0;
    } else if (redrawStatic) {
        if (weatherHiddenSinceTs > 0) {
            weatherHiddenSinceTs = 0;
            resyncWeatherParticlesToEpoch();
        }
        refreshWeatherCanvasInset(true);
        weatherLastDrawTs = 0;
        drawWeatherFrame(0.016);
    }
    updateWeatherAudioState();
    if (!shouldContinueFxLoop()) {
        cancelFxFrame();
        fxLastFrameTs = 0;
        fxLastRenderTs = 0;
        weatherLastDrawTs = 0;
    } else {
        fxLastRenderTs = 0;
        weatherLastDrawTs = 0;
        if (weatherActive) fxSyncRafDetected = false;
        scheduleFxFrame();
    }
}

let tabEnterAnimTimer = null;
function triggerTabEnterMicroAnim() {
    if (typeof document === "undefined" || !document.documentElement) return;
    if (state.reduceMotion || (typeof isBootReducedMotion === "function" && isBootReducedMotion())) return;
    if (typeof bootGate !== "undefined" && bootGate.phase !== "ready") return;
    if (tabEnterAnimTimer) {
        clearTimeout(tabEnterAnimTimer);
        tabEnterAnimTimer = null;
    }
    setRootFlag(document.documentElement, "agyTabEnter", null);
    // Double-rAF toggles the compositor-only micro-settle cleanly without forcing sync layout flush
    const arm = () => {
        if (!fxTabVisible || state.reduceMotion) return;
        setRootFlag(document.documentElement, "agyTabEnter", "1");
        tabEnterAnimTimer = setTimeout(() => {
            tabEnterAnimTimer = null;
            setRootFlag(document.documentElement, "agyTabEnter", null);
        }, 230);
    };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(arm);
    else arm();
}

function setFxViewportState(opts = {}) {
    const nextTabVisible = typeof opts.tabVisible === "boolean" ? opts.tabVisible : fxTabVisible;
    const nextWinFocused = typeof opts.windowFocused === "boolean" ? opts.windowFocused : fxWindowFocused;
    const docHidden = isDocumentHidden();
    const wasHiddenBefore = !fxTabVisible;
    if (Number.isFinite(Number(opts.videoEpochMs)) && Number(opts.videoEpochMs) > 0) {
        sharedVideoEpochMs = Number(opts.videoEpochMs);
    }
    if (Number.isFinite(Number(opts.weatherEpochMs)) && Number(opts.weatherEpochMs) > 0) {
        sharedWeatherEpochMs = Number(opts.weatherEpochMs);
    }
    const incomingParallax = opts.parallax && Number.isFinite(Number(opts.parallax.nx)) && Number.isFinite(Number(opts.parallax.ny))
        ? {
            nx: Math.max(-1, Math.min(1, Number(opts.parallax.nx))),
            ny: Math.max(-1, Math.min(1, Number(opts.parallax.ny))),
        }
        : null;
    const stateChanged = nextTabVisible !== fxTabVisible || nextWinFocused !== fxWindowFocused || docHidden !== fxLastDocHidden;
    const canFlushHidden = pendingHiddenDomSync && nextTabVisible && !docHidden;
    if (nextTabVisible && typeof document !== "undefined" && document.documentElement) {
        setRootFlag(document.documentElement, "agyPrepaintWait", null);
    }
    if (!stateChanged && !canFlushHidden && !incomingParallax) return;
    fxTabVisible = nextTabVisible;
    fxWindowFocused = nextWinFocused;
    fxLastDocHidden = docHidden;
    setRootFlag(document.documentElement, "agyTabHidden", nextTabVisible ? null : "1");
    setRootFlag(document.documentElement, "agyWindowBlurred", fxWindowFocused ? null : "1");
    if (!fxWindowFocused || !fxTabVisible || docHidden) {
        // Keep current parallax coordinates frozen (ZERO snap-to-center jump on tab switch or blur)
        parallaxSettled = true;
        if (tabEnterAnimTimer) {
            clearTimeout(tabEnterAnimTimer);
            tabEnterAnimTimer = null;
        }
        setRootFlag(document.documentElement, "agyTabEnter", null);
    } else {
        // Ensure consistent FX cadence, Sidebar inset, parallax pose & video filter parity across every account tab on activation
        fxSyncRafDetected = false;
        weatherInsetCache.ts = 0;
        weatherInsetDirty = true;
        cachedWeatherCanvasInfo.insetLeft = -1;
        attachWeatherSidebarResizeObserver();
        refreshFxMetricsCache();
        if (incomingParallax && state.parallaxEnabled && !state.reduceMotion && resolveBgModeLocal() !== "solid") {
            targetNormX = incomingParallax.nx;
            targetNormY = incomingParallax.ny;
            curPxX = -targetNormX * fxMetricsCache.maxPx;
            curPxY = -targetNormY * fxMetricsCache.maxPx * 0.78;
            parallaxSettled = true;
            applyParallaxLayerVars(curPxX, curPxY, fxMetricsCache.overscanScale);
        }
        if (wasHiddenBefore && opts.tabSwitch) {
            triggerTabEnterMicroAnim();
        }
        try { applyVideoFilterFast(); } catch {}
        if (!invalidateStaleBakedSceneImgIfNeeded(120) && activeMediaEl === sceneImg && sceneImg && sceneImg.src && !String(sceneImg.src).startsWith("blob:") && sceneImg.complete && Number(sceneImg.naturalWidth || 0) > 0) {
            scheduleBakeStaticSceneImg(120);
        }
        if (canFlushHidden) {
        const useFull = pendingHiddenDirty.full;
        const doBrowser = pendingHiddenDirty.browser;
        const doEditor = pendingHiddenDirty.editor;
        const doSurfaces = pendingHiddenDirty.surfaces;
        const fullSyntax = pendingHiddenDirty.fullSyntax;
        const fullPills = pendingHiddenDirty.fullPills;
        const fullSurfaces = pendingHiddenDirty.fullSurfaces;
        const fullEditor = pendingHiddenDirty.fullEditor;
        const syntaxRoots = Array.from(pendingHiddenDirty.syntaxRoots);
        const pillRoots = Array.from(pendingHiddenDirty.pillRoots);
        const surfaceRoots = Array.from(pendingHiddenDirty.surfaceRoots);
        const editorRoots = Array.from(pendingHiddenDirty.editorRoots);
        resetPendingHiddenDirty();
        if (typeof scheduleCodeSyntaxAdaptFn === "function") {
            if (useFull || (fullSyntax && fullPills && fullSurfaces && fullEditor)) {
                scheduleCodeSyntaxAdaptFn({ full: true });
            } else {
                const base = {
                    full: false,
                    browser: doBrowser,
                    editor: doEditor,
                    surfaces: doSurfaces,
                    fullSyntax,
                    fullPills,
                };
                if (doEditor && fullEditor) scheduleCodeSyntaxAdaptFn({ ...base, editorRoot: null });
                else if (doEditor) {
                    for (let i = 0; i < editorRoots.length; i++) {
                        if (editorRoots[i]?.isConnected !== false) scheduleCodeSyntaxAdaptFn({ full: false, editor: true, editorRoot: editorRoots[i] });
                    }
                }
                if (doSurfaces && fullSurfaces) scheduleCodeSyntaxAdaptFn({ ...base, surfaceRoot: null });
                else if (doSurfaces) {
                    for (let i = 0; i < surfaceRoots.length; i++) {
                        if (surfaceRoots[i]?.isConnected !== false) scheduleCodeSyntaxAdaptFn({ full: false, surfaces: true, surfaceRoot: surfaceRoots[i] });
                    }
                }
                if (fullSyntax || fullPills || doBrowser) {
                    scheduleCodeSyntaxAdaptFn({ full: false, browser: doBrowser, fullSyntax, fullPills });
                }
                if (!fullSyntax) {
                    for (let i = 0; i < syntaxRoots.length; i++) {
                        if (syntaxRoots[i]?.isConnected !== false) scheduleCodeSyntaxAdaptFn({ full: false, syntaxRoot: syntaxRoots[i] });
                    }
                }
                if (!fullPills) {
                    for (let i = 0; i < pillRoots.length; i++) {
                        if (pillRoots[i]?.isConnected !== false) scheduleCodeSyntaxAdaptFn({ full: false, pillRoot: pillRoots[i] });
                    }
                }
            }
        }
        }
    }
    syncParallaxAndWeatherRuntime(true);
}

window.__agyGetParallaxNorm = function getCurrentParallaxNorm() {
    try {
        if (!fxMetricsCache.valid) refreshFxMetricsCache();
        const maxPx = Number(fxMetricsCache.maxPx) || 28;
        const maxPy = maxPx * 0.78;
        const nx = Math.max(-1, Math.min(1, Math.round((-curPxX / maxPx) * 10000) / 10000));
        const ny = Math.max(-1, Math.min(1, Math.round((-curPxY / maxPy) * 10000) / 10000));
        return { nx, ny };
    } catch {
        return { nx: targetNormX || 0, ny: targetNormY || 0 };
    }
};

window.__agySetParallaxTarget = function setParallaxTargetFromBar(nx, ny) {
    if (!isParallaxActive()) return;
    const cNx = Math.max(-1, Math.min(1, Number(nx) || 0));
    const cNy = Math.max(-1, Math.min(1, Number(ny) || 0));
    if (Math.abs(cNx - targetNormX) > 0.002 || Math.abs(cNy - targetNormY) > 0.002) {
        targetNormX = cNx;
        targetNormY = cNy;
        parallaxSettled = false;
        fxSyncRafDetected = false;
        if (fxVideoCbId !== null) cancelFxFrame();
        scheduleFxFrame();
    }
};

window.__agySyncParallaxImmediate = function syncParallaxImmediateBeforeShow(p) {
    try {
        if (!p || !Number.isFinite(Number(p.nx)) || !Number.isFinite(Number(p.ny))) return false;
        if (!state.parallaxEnabled || state.reduceMotion || resolveBgModeLocal() === "solid") return false;
        refreshFxMetricsCache();
        targetNormX = Math.max(-1, Math.min(1, Number(p.nx)));
        targetNormY = Math.max(-1, Math.min(1, Number(p.ny)));
        curPxX = -targetNormX * fxMetricsCache.maxPx;
        curPxY = -targetNormY * fxMetricsCache.maxPx * 0.78;
        initialParallaxSynced = true;
        parallaxSettled = true;
        applyParallaxLayerVars(curPxX, curPxY, fxMetricsCache.overscanScale);
        return true;
    } catch {
        return false;
    }
};

window.__agyPreSyncFrame = function preSyncTabFrame(detail = {}) {
    const fastWarm = Boolean(detail && detail.fastWarm);
    const skipVideoWait = Boolean(detail && detail.skipVideoWait);
    try {
        if (typeof window.__agyDismissOnboardingIfNeeded === "function") {
            try { window.__agyDismissOnboardingIfNeeded(); } catch {}
        }
        try { window.__agyPrivacy?.refresh?.(); } catch {}
        try { window.__agySyncWidgetsNow?.(); } catch {}
        if (!fastWarm) {
            try { window.__agyI18n?.refresh?.(); } catch {}
            try { if (typeof syncEditorPaneTags === "function") syncEditorPaneTags(document); } catch {}
            try { if (typeof syncPanelSurfaces === "function") syncPanelSurfaces(document); } catch {}
        }
        try { if (typeof syncBrowserChrome === "function") syncBrowserChrome(); } catch {}
        if (detail && Number.isFinite(Number(detail.videoEpochMs)) && Number(detail.videoEpochMs) > 0) {
            sharedVideoEpochMs = Number(detail.videoEpochMs);
        }
        if (detail && Number.isFinite(Number(detail.weatherEpochMs)) && Number(detail.weatherEpochMs) > 0) {
            sharedWeatherEpochMs = Number(detail.weatherEpochMs);
        }
        const p = detail && detail.parallax;
        if (p && Number.isFinite(Number(p.nx)) && Number.isFinite(Number(p.ny)) && state.parallaxEnabled && !state.reduceMotion && resolveBgModeLocal() !== "solid") {
            refreshFxMetricsCache();
            targetNormX = Math.max(-1, Math.min(1, Number(p.nx)));
            targetNormY = Math.max(-1, Math.min(1, Number(p.ny)));
            curPxX = -targetNormX * fxMetricsCache.maxPx;
            curPxY = -targetNormY * fxMetricsCache.maxPx * 0.78;
            parallaxSettled = true;
            applyParallaxLayerVars(curPxX, curPxY, fxMetricsCache.overscanScale);
        }
        if (isWeatherActive()) {
            try {
                weatherLastDrawTs = 0;
                refreshWeatherCanvasInset(true);
                if (!weatherParticles.length || weatherHiddenSinceTs > 0) {
                    weatherHiddenSinceTs = 0;
                    resyncWeatherParticlesToEpoch();
                }
                drawWeatherFrame(0.016);
            } catch {}
        }
        if (detail && detail.fromTabSwitch && typeof bootGate !== "undefined" && bootGate.phase === "ready") {
            bootGate.everVisiblyRevealed = true;
            bootGate.pendingFirstReveal = false;
            bootGate.hostRevealReceived = true;
        }
        if (detail && detail.noWaitPaint) {
            return true;
        }
        const waitPaint = () => {
            const syncAfterFrame = () => {
                if (typeof document !== "undefined" && document.documentElement) {
                    setRootFlag(document.documentElement, "agyPrepaintWait", null);
                }
                if (detail && detail.fromTabSwitch) {
                    try { window.__agyI18n?.refresh?.(); } catch {}
                    try { window.__agyPrivacy?.refresh?.(); } catch {}
                }
            };
            if (typeof requestAnimationFrame !== "function") {
                syncAfterFrame();
                return Promise.resolve(true);
            }
            return new Promise((resolve) => {
                let done = false;
                const finish = () => {
                    if (!done) {
                        done = true;
                        clearTimeout(tid);
                        syncAfterFrame();
                        resolve(true);
                    }
                };
                const tid = setTimeout(finish, 140);
                requestAnimationFrame(() => {
                    if (done) return;
                    requestAnimationFrame(finish);
                });
            });
        };
        if (resolveBgModeLocal() === "wallpaper" && state.wallpaperEnabled !== false) {
            if (activeMediaEl === sceneImg && sceneImg) {
                if (!sceneImg.src && deferredSceneImgSrc) {
                    const nextImgSrc = deferredSceneImgSrc;
                    deferredSceneImgSrc = "";
                    sceneImgRawSrc = nextImgSrc;
                    sceneImgDecodedSrc = "";
                    sceneImg.src = nextImgSrc;
                    armSceneImgDecodeWatch(sceneImg, nextImgSrc);
                }
                if (sceneImg.src && typeof sceneImg.decode === "function" && (!sceneImg.complete || !sceneImg.naturalWidth)) {
                    return Promise.race([sceneImg.decode().catch(() => {}), new Promise((r) => setTimeout(r, 240))]).then(waitPaint);
                }
            } else if (activeMediaEl === bgVideo && bgVideo && !state.staticWallpaperMode && !state.paused) {
                const pendingVidSrc = deferredBgVideoSrc || detachedBgVideoSrc || "";
                if (!bgVideo.src && pendingVidSrc) {
                    const resumeT = (!deferredBgVideoSrc && detachedBgVideoSrc && Number.isFinite(detachedBgVideoTime) && detachedBgVideoTime > 0)
                        ? detachedBgVideoTime
                        : 0;
                    deferredBgVideoSrc = "";
                    detachedBgVideoSrc = "";
                    detachedBgVideoTime = 0;
                    bgVideo.src = pendingVidSrc;
                    if (INITIAL_MEDIA && INITIAL_MEDIA.posterUrl && (!state.currentId || state.currentId === INITIAL_MEDIA.id) && !bgVideo.getAttribute?.("poster")) {
                        try { bgVideo.setAttribute?.("poster", INITIAL_MEDIA.posterUrl); } catch {}
                    }
                    const curBgPoster = bgVideo.getAttribute?.("poster") || "";
                    if (curBgPoster && sceneImg?.getAttribute?.("data-agy-video-poster") !== "1") {
                        showVideoPosterBackdrop(curBgPoster);
                    }
                    if (typeof bgVideo.addEventListener === "function") {
                        const clearPreSyncPoster = () => {
                            try { bgVideo.removeAttribute?.("poster"); } catch {}
                        };
                        bgVideo.addEventListener("playing", clearPreSyncPoster, { once: true });
                        bgVideo.addEventListener("loadeddata", clearPreSyncPoster, { once: true });
                    }
                    if (resumeT > 0) {
                        const seekOnLoad = () => {
                            try {
                                const dur = Number(bgVideo.duration);
                                if (Number.isFinite(dur) && dur > 0.3 && resumeT < dur - 0.15) {
                                    bgVideo.currentTime = resumeT;
                                }
                            } catch {}
                        };
                        try { bgVideo.addEventListener("loadedmetadata", seekOnLoad, { once: true }); } catch {}
                    }
                    markLiveVideoBootIntent();
                    try { bgVideo.play().catch(() => {}); } catch {}
                }
                const hasDecodedPosterImg = Boolean(
                    sceneImg &&
                    sceneImg.getAttribute?.("data-agy-video-poster") === "1" &&
                    sceneImg.complete &&
                    Number(sceneImg.naturalWidth || 0) > 0
                );
                if (!hasDecodedPosterImg && bgVideo.src && Number(bgVideo.readyState || 0) < 2) {
                    const hasPreSyncPoster = Boolean(bgVideo.getAttribute?.("poster") || (sceneImg && sceneImg.getAttribute?.("data-agy-video-poster") === "1"));
                    const allowPrepaintWait = Boolean(detail && detail.fromTabSwitch && !detail.skipPrepaintWait);
                    if (allowPrepaintWait && typeof document !== "undefined" && document.documentElement) {
                        setRootFlag(document.documentElement, "agyPrepaintWait", "1");
                    }
                    const baseWaitMs = hasPreSyncPoster ? 55 : 210;
                    const maxCapMs = (detail && Number.isFinite(Number(detail.maxWaitMs)) && Number(detail.maxWaitMs) > 0)
                        ? Math.min(baseWaitMs, Math.max(45, Number(detail.maxWaitMs) - 60))
                        : baseWaitMs;
                    return new Promise((resolve) => {
                        let done = false;
                        const finish = () => {
                            if (!done) {
                                done = true;
                                clearTimeout(vtid);
                                if (typeof document !== "undefined" && document.documentElement) {
                                    setRootFlag(document.documentElement, "agyPrepaintWait", null);
                                }
                                waitPaint().then(resolve);
                            }
                        };
                        const vtid = setTimeout(finish, maxCapMs);
                        bgVideo.addEventListener?.("loadeddata", finish, { once: true });
                        bgVideo.addEventListener?.("playing", finish, { once: true });
                        bgVideo.addEventListener?.("canplay", finish, { once: true });
                        bgVideo.addEventListener?.("error", finish, { once: true });
                        if (sceneImg && sceneImg.getAttribute?.("data-agy-video-poster") === "1" && typeof sceneImg.addEventListener === "function") {
                            sceneImg.addEventListener("load", finish, { once: true });
                        }
                        if (typeof bgVideo.requestVideoFrameCallback === "function") {
                            try { bgVideo.requestVideoFrameCallback(finish); } catch {}
                        }
                    });
                }
            }
        }
        return waitPaint();
    } catch {}
    return Promise.resolve(true);
};

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("agy-host-focus", (e) => {
        setFxViewportState({ windowFocused: Boolean(e && e.detail && e.detail.focused) });
    });
    window.addEventListener("blur", () => {
        if (!window.__agyHostFocusSync) setFxViewportState({ windowFocused: false });
    });
    window.addEventListener("focus", () => {
        const hasDocFocus = typeof document !== "undefined" && typeof document.hasFocus === "function" && document.hasFocus();
        if (hasDocFocus) window.__agyHostWindowFocused = true;
        if (!window.__agyHostFocusSync || hasDocFocus) setFxViewportState({ windowFocused: true });
    });
}

function refreshLiveWeather(force = false) {
    const city = typeof state.weatherCity === "string" ? state.weatherCity.trim().slice(0, 80) : "";
    if (!city) {
        liveWeatherEffect = "";
        liveWeatherMeta = { ok: false, error: "no_city", effect: "off" };
        syncParallaxAndWeatherRuntime(true);
        try { window.dispatchEvent(new CustomEvent("agy-weather-updated", { detail: liveWeatherMeta })); } catch {}
        return Promise.resolve(liveWeatherMeta);
    }
    if (!force && weatherFetchInFlight && lastWeatherFetchCity === city) {
        return weatherFetchInFlight;
    }
    lastWeatherFetchCity = city;
    const qs = "/weather/live?city=" + encodeURIComponent(city) + (force ? "&force=1" : "");
    const p = apiFetch(qs)
        .then((r) => r.json())
        .then((data) => {
            lastWeatherFetchTs = Date.now();
            liveWeatherMeta = data && typeof data === "object" ? data : { ok: false, error: "invalid_response" };
            if (liveWeatherMeta.ok && WEATHER_VALID_EFFECTS.has(liveWeatherMeta.effect)) {
                liveWeatherEffect = liveWeatherMeta.effect;
            } else if (liveWeatherMeta.effect === "off") {
                liveWeatherEffect = "off";
            }
            syncParallaxAndWeatherRuntime(true);
            try { window.dispatchEvent(new CustomEvent("agy-weather-updated", { detail: liveWeatherMeta })); } catch {}
            return liveWeatherMeta;
        })
        .catch((err) => {
            liveWeatherMeta = { ok: false, error: String(err && err.message ? err.message : err), effect: liveWeatherEffect || "off" };
            try { window.dispatchEvent(new CustomEvent("agy-weather-updated", { detail: liveWeatherMeta })); } catch {}
            return liveWeatherMeta;
        })
        .finally(() => {
            if (weatherFetchInFlight === p) weatherFetchInFlight = null;
        });
    weatherFetchInFlight = p;
    return p;
}

if (typeof window.addEventListener === "function") {
    let lastResizeTs = 0;
    let resizeTrailingTimer = null;
    window.addEventListener("pointermove", (e) => {
        const shaderActive = Boolean(e && resolveBgModeLocal() === "shader");
        const parallaxActive = Boolean(e && isParallaxActive());
        if (!shaderActive && !parallaxActive) return;
        const { vw, vh } = getViewportSizePx();
        if (shaderActive) {
            shaderMouseX = Math.max(0, Math.min(1, (Number(e.clientX) || 0) / vw));
            shaderMouseY = Math.max(0, Math.min(1, 1 - (Number(e.clientY) || 0) / vh));
            if (ideShaderEngine) ideShaderEngine.setUniformState({ mouseX: shaderMouseX, mouseY: shaderMouseY });
        }
        if (!parallaxActive) return;
        const nx = Math.max(-1, Math.min(1, ((Number(e.clientX) || 0) / vw - 0.5) * 2));
        const ny = Math.max(-1, Math.min(1, ((Number(e.clientY) || 0) / vh - 0.5) * 2));
        if (Math.abs(nx - targetNormX) > 0.002 || Math.abs(ny - targetNormY) > 0.002) {
            targetNormX = nx;
            targetNormY = ny;
            parallaxSettled = false;
            fxSyncRafDetected = false;
            if (fxVideoCbId !== null) cancelFxFrame();
            scheduleFxFrame();
        }
    }, { passive: true });
    window.addEventListener("pointerdown", () => {
        if (shouldPlayWeatherAudio() && weatherAudioState.ctx && weatherAudioState.ctx.state === "suspended") {
            weatherAudioState.ctx.resume().catch(() => {});
        }
    }, { passive: true });
    const handleWindowResize = () => {
        weatherInsetDirty = true;
        refreshFxMetricsCache();
        invalidateStaleBakedSceneImgIfNeeded(120);
        if (isParallaxActive() || isWeatherActive()) {
            syncParallaxAndWeatherRuntime(true);
        }
    };
    window.addEventListener("resize", () => {
        const now = Date.now();
        const elapsed = now - lastResizeTs;
        if (elapsed >= 80) {
            lastResizeTs = now;
            if (resizeTrailingTimer) { clearTimeout(resizeTrailingTimer); resizeTrailingTimer = null; }
            handleWindowResize();
        } else if (!resizeTrailingTimer && typeof setTimeout === "function") {
            resizeTrailingTimer = setTimeout(() => {
                resizeTrailingTimer = null;
                lastResizeTs = Date.now();
                handleWindowResize();
            }, Math.max(16, 80 - elapsed));
        }
    }, { passive: true });
    window.addEventListener("pagehide", () => {
        if (resizeTrailingTimer) {
            clearTimeout(resizeTrailingTimer);
            resizeTrailingTimer = null;
        }
        if (weatherSidebarResizeObs) {
            try { weatherSidebarResizeObs.disconnect(); } catch {}
            weatherSidebarResizeObs = null;
            weatherObservedSidebarEl = null;
            weatherObservedTitlebarEl = null;
        }
        clearHiddenVideoDetachTimer();
        revokeBakedSceneImgBlob();
        cancelFxFrame();
        fxLastFrameTs = 0;
        fxLastRenderTs = 0;
        weatherLastDrawTs = 0;
        depthParticlesPaintedKey = "";
        clearFxCanvas(parallaxCanvas);
        clearFxCanvas(parallaxFgCanvas);
        clearFxCanvas(weatherCanvas);
        if (ideShaderEngine) {
            try { ideShaderEngine.dispose(); } catch {}
            ideShaderEngine = null;
        }
        if (shaderPulseDecayTimer) {
            try { clearInterval(shaderPulseDecayTimer); } catch {}
            shaderPulseDecayTimer = null;
        }
        if (weatherAutoSyncTimer) {
            try { clearInterval(weatherAutoSyncTimer); } catch {}
            weatherAutoSyncTimer = null;
        }
        fogNoiseTileCanvas = null;
        fogNoiseTileTheme = "";
        snowSpriteCanvasDark = null;
        snowSpriteCanvasLight = null;
        closeWeatherAudio();
    });
}

function resolveActiveShaderSource() {
    const pid = state.shaderPresetId || "liquid-chrome";
    if (pid === "custom" && typeof state.shaderCustomCode === "string" && state.shaderCustomCode.trim()) {
        return { presetId: "custom", code: state.shaderCustomCode };
    }
    if (typeof getShaderPresetById === "function") {
        const preset = getShaderPresetById(pid);
        if (preset && preset.code) return { presetId: preset.id, code: preset.code };
    }
    return { presetId: pid, code: "" };
}

function pushShaderUniformsFromState() {
    if (!ideShaderEngine) return;
    const effMode = resolveEffectiveThemeMode();
    const isLight = effMode === "light";
    const tintStr = resolveEffectiveTintRgb();
    const accStr = !state.adaptiveAccent
        ? hexToRgbTriplet(resolveEffectiveAccentHex(), BASE_THEME.accentRgb)
        : (state.adaptiveRgb || lastAccentRgb || BASE_THEME.accentRgb);
    const tintRgb = typeof parseRgb === "function" ? parseRgb(tintStr, [12, 14, 20]) : [12, 14, 20];
    const accentRgb = typeof parseRgb === "function" ? parseRgb(accStr, [96, 165, 250]) : [96, 165, 250];
    ideShaderEngine.setUniformState({
        speed: Math.max(0.1, Math.min(3.0, Number(state.shaderSpeed ?? 1.0) || 1.0)),
        scale: Math.max(0.3, Math.min(3.0, Number(state.shaderScale ?? 1.0) || 1.0)),
        reactivity: Math.max(0, Math.min(1, Number.isFinite(Number(state.shaderReactivity)) ? Number(state.shaderReactivity) : 0.75)),
        mouseX: shaderMouseX,
        mouseY: shaderMouseY,
        tintRgb,
        accentRgb,
        isLight,
        typingPulse: shaderTypingPulse,
        ctxRatio: shaderCtxRatio,
        agentBusy: shaderAgentBusy,
        audioBass: shaderAudioBass,
        audioEnergy: shaderAudioEnergy,
    });
}

function ensureShaderPulseDecayTimer() {
    if (shaderPulseDecayTimer || typeof setInterval !== "function") return;
    shaderPulseDecayTimer = setInterval(() => {
        shaderTypingPulse = Math.max(0, shaderTypingPulse - 0.14);
        if (ideShaderEngine) ideShaderEngine.setUniformState({ typingPulse: shaderTypingPulse });
        if (shaderTypingPulse <= 0.005) {
            shaderTypingPulse = 0;
            if (ideShaderEngine) ideShaderEngine.setUniformState({ typingPulse: 0 });
            clearInterval(shaderPulseDecayTimer);
            shaderPulseDecayTimer = null;
        }
    }, 45);
}

function computeShaderSourceKey(presetId, code) {
    const raw = String(code || "");
    let h = 2166136261;
    for (let i = 0; i < raw.length; i++) {
        h ^= raw.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return String(presetId || "") + "|" + raw.length + "|" + (h >>> 0);
}

function compileAndApplyCustomShader(code) {
    if (typeof createWebglShaderEngine !== "function") {
        return { ok: false, error: "WebGL2 engine unavailable", line: 1 };
    }
    const wrappedCheck = typeof wrapShadertoyFragment === "function" ? wrapShadertoyFragment(code) : { ok: true };
    if (!wrappedCheck.ok) {
        lastShaderStatus = { ...lastShaderStatus, ok: false, error: wrappedCheck.error || "Invalid code", line: wrappedCheck.line || 1 };
        return lastShaderStatus;
    }
    if (!ideShaderEngine) {
        ideShaderEngine = createWebglShaderEngine(shaderCanvas, {
            onContextLost: () => { lastShaderStatus = { ...lastShaderStatus, contextLost: true }; },
            onContextRestored: () => { lastShaderStatus = { ...lastShaderStatus, contextLost: false }; },
        });
    }
    const res = ideShaderEngine.compile(code);
    if (!res.ok) {
        lastShaderStatus = { ...lastShaderStatus, ok: false, error: res.error || "Compile failed", line: res.line || 1 };
        return lastShaderStatus;
    }
    state.shaderCustomCode = code;
    state.shaderPresetId = "custom";
    lastCompiledShaderKey = computeShaderSourceKey("custom", code);
    lastShaderStatus = { ok: true, error: "", line: 0, presetId: "custom", contextLost: false };
    if (resolveBgModeLocal() === "shader") {
        syncShaderRuntime();
    }
    return lastShaderStatus;
}

function syncShaderRuntime() {
    if (!fxRuntimeInitialized) return;
    const mode = resolveBgModeLocal();
    if (!shaderCanvas) return;
    if (mode !== "shader") {
        shaderCanvas.style.display = "none";
        if (ideShaderEngine) ideShaderEngine.setActive(false);
        return;
    }
    shaderCanvas.style.display = "block";
    if (typeof createWebglShaderEngine !== "function") return;
    if (!ideShaderEngine) {
        ideShaderEngine = createWebglShaderEngine(shaderCanvas, {
            onContextLost: () => { lastShaderStatus = { ...lastShaderStatus, contextLost: true }; },
            onContextRestored: () => { lastShaderStatus = { ...lastShaderStatus, contextLost: false }; },
        });
    }
    const src = resolveActiveShaderSource();
    const key = computeShaderSourceKey(src.presetId, src.code);
    if (src.code && (key !== lastCompiledShaderKey || !ideShaderEngine.hasProgram)) {
        const res = ideShaderEngine.compile(src.code);
        if (res && res.ok) {
            lastCompiledShaderKey = key;
            lastShaderStatus = { ok: true, error: "", line: 0, presetId: src.presetId, contextLost: false };
        } else if (res) {
            lastShaderStatus = { ok: false, error: res.error || "Compile error", line: res.line || 1, presetId: src.presetId, contextLost: false };
        }
    }
    pushShaderUniformsFromState();
    const visible = isFxViewportActive();
    const activeAnim = visible && !state.reduceMotion;
    ideShaderEngine.setActive(activeAnim);
    if (!activeAnim && visible && state.reduceMotion && ideShaderEngine.hasProgram) {
        ideShaderEngine.setActive(true);
        ideShaderEngine.renderFrame(0);
        ideShaderEngine.setActive(false);
    }
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("keydown", () => {
        if (resolveBgModeLocal() !== "shader" || state.reduceMotion) return;
        shaderTypingPulse = Math.min(1, shaderTypingPulse + 0.35);
        if (ideShaderEngine) ideShaderEngine.setUniformState({ typingPulse: shaderTypingPulse });
        ensureShaderPulseDecayTimer();
    }, { capture: true, passive: true });
    window.addEventListener("agy-audio-energy", (e) => {
        const det = e && e.detail ? e.detail : {};
        shaderAudioBass = Math.max(0, Math.min(1, Number(det.bass) || 0));
        shaderAudioEnergy = Math.max(0, Math.min(1, Number(det.energy) || 0));
        if (ideShaderEngine) ideShaderEngine.setUniformState({ audioBass: shaderAudioBass, audioEnergy: shaderAudioEnergy });
    });
    window.addEventListener("agy-context-ratio", (e) => {
        const ratio = Number(e?.detail?.ratio);
        if (Number.isFinite(ratio)) {
            shaderCtxRatio = Math.max(0, Math.min(1, ratio));
            if (ideShaderEngine) ideShaderEngine.setUniformState({ ctxRatio: shaderCtxRatio });
        }
    });
    window.addEventListener("agy-agent-pulse", (e) => {
        const st = String(e?.detail?.state || "");
        shaderAgentBusy = st === "working" ? 1 : (st === "waiting" ? 0.45 : 0);
        if (ideShaderEngine) ideShaderEngine.setUniformState({ agentBusy: shaderAgentBusy });
    });
    if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
        document.addEventListener("visibilitychange", () => {
            fxLastDocHidden = isDocumentHidden();
            if (fxLastDocHidden) {
                // Keep targetNormX/Y frozen (NEVER reset to 0,0 — prevents wallpaper twitch/drift on tab switch!)
                parallaxSettled = true;
            }
            syncShaderRuntime();
            syncParallaxAndWeatherRuntime(false);
        });
    }
}

if (typeof setInterval === "function") {
    weatherAutoSyncTimer = setInterval(() => {
        if (state.weatherMode !== "auto") return;
        if (!fxTabVisible || isDocumentHidden()) return;
        const city = typeof state.weatherCity === "string" ? state.weatherCity.trim() : "";
        if (!city) return;
        if (Date.now() - lastWeatherFetchTs >= WEATHER_AUTO_REFRESH_MS || lastWeatherFetchCity !== city) {
            refreshLiveWeather(false);
        }
    }, 60 * 1000);
}

fxRuntimeInitialized = true;
refreshFxMetricsCache();
if ((targetNormX !== 0 || targetNormY !== 0) && !initialParallaxSynced && state.parallaxEnabled && !state.reduceMotion && resolveBgModeLocal() !== "solid") {
    curPxX = -targetNormX * fxMetricsCache.maxPx;
    curPxY = -targetNormY * fxMetricsCache.maxPx * 0.78;
    initialParallaxSynced = true;
    parallaxSettled = true;
}
syncParallaxAndWeatherRuntime(true);
syncShaderRuntime();

// ===== First-Frame Paint Gate & Two-Phase Compositor-Only Cold-Start Reveal =====
// Phase 1 (READY): hold data-agy-boot="pending" until real IDE chrome + widgets + first media frame are ready, then POST /ui/ready.
// Phase 2 (REVEAL): wait for host agy-reveal (sent AFTER BaseWindow.show() / view.setVisible(true)) + VSync rAF, then animate opacity/transform.
const BOOT_GATE_TIMEOUT_MS = 1600;
const BOOT_MEDIA_TIMEOUT_MS = 120;
const BOOT_HOST_REVEAL_FALLBACK_MS = 550;
const BOOT_REVEAL_DURATION_MS = 620;
const BOOT_VEIL_MAX_HOLD_MS = 12000;
const bootGate = {
    phase: "pending",
    domReady: false,
    mediaReady: false,
    uiReadySent: false,
    uiReadyDomSent: false,
    hostRevealReceived: false,
    pendingFirstReveal: !INITIAL_TAB_VISIBLE,
    hasRevealedOnce: false,
    reason: "",
    partialDomSeenAt: 0,
    partialDomTimer: null,
    onboardingTimer: null,
    domObserver: null,
    veilObserver: null,
    veilTimer: null,
    veilMaxTimer: null,
    veilPartialStartAt: 0,
    veilPartialTimer: null,
    fallbackTimer: null,
    mediaTimer: null,
    hostRevealTimer: null,
    revealFrameTimer: null,
    revealTimer: null,
    firstVisMediaTimer: null,
    disposed: false,
};

function isBootReducedMotion() {
    if (state.reduceMotion) return true;
    if (typeof document !== "undefined" && document.documentElement?.dataset?.agyReduceMotion === "1") return true;
    try {
        if (typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
            return true;
        }
    } catch {}
    return false;
}

function isPrimaryIdeDomReady() {
    if (typeof document === "undefined") return true;
    try {
        const hasQ = typeof document.querySelector === "function";
        const rootEl = (typeof document.getElementById === "function" && (document.getElementById("root") || document.getElementById("app"))) || null;
        if (hasQ) {
            const hasSidebar = Boolean(document.querySelector('[aria-label="Sidebar"], [data-testid="sidebar"]'));
            const hasBodyChrome = Boolean(document.querySelector('.surface-composer, [data-main-content-body]'));
            const hasTitlebar = Boolean(document.querySelector('[data-testid="title-menu-bar"]'));
            if (hasSidebar && hasBodyChrome) return true;
            if (hasSidebar || hasBodyChrome || hasTitlebar) {
                if (!bootGate.partialDomSeenAt) bootGate.partialDomSeenAt = Date.now();
                return (Date.now() - bootGate.partialDomSeenAt) >= 130;
            }
        }
        // In real Antigravity, #root/#app starts with a loading wrapper BEFORE React mounts Sidebar/Titlebar/Composer:
        // NEVER release the paint gate just because #root has a loading child!
        if (rootEl) return false;
    } catch {}
    return true;
}

function isInitialMediaFrameReady() {
    const bgMode = resolveBgModeLocal();
    if (bgMode === "solid" || state.wallpaperEnabled === false) return true;
    if (!fxTabVisible || isDocumentHidden()) return true;
    if (bgMode === "shader") {
        return Boolean(!ideShaderEngine || !ideShaderEngine.supported || ideShaderEngine.hasProgram);
    }
    if (!INITIAL_MEDIA || !INITIAL_MEDIA.src) return true;
    if (activeMediaEl === sceneImg) {
        if (!sceneImg || !sceneImg.src) return true;
        return Boolean(sceneImg.complete && Number(sceneImg.naturalWidth || 0) > 0);
    }
    if (activeMediaEl === bgVideo) {
        if (!bgVideo || !bgVideo.src) return true;
        return Number(bgVideo.readyState || 0) >= 2;
    }
    return true;
}

function clearBootGateWaiters() {
    if (bootGate.domObserver) {
        try { bootGate.domObserver.disconnect(); } catch {}
        bootGate.domObserver = null;
    }
    for (const k of ["fallbackTimer", "mediaTimer", "partialDomTimer", "onboardingTimer", "firstVisMediaTimer"]) {
        if (bootGate[k]) {
            clearTimeout(bootGate[k]);
            bootGate[k] = null;
        }
    }
}

function syncPreRevealLayers() {
    try { if (typeof window.__agyDismissOnboardingIfNeeded === "function") window.__agyDismissOnboardingIfNeeded(); } catch {}
    try { if (typeof window.__agyI18n?.refresh === "function") window.__agyI18n.refresh(); } catch {}
    try { if (typeof window.__agyPrivacy?.refresh === "function") window.__agyPrivacy.refresh(); } catch {}
    try { if (typeof window.__agySyncWidgetsNow === "function") window.__agySyncWidgetsNow(); } catch {}
    try { if (typeof syncEditorPaneTags === "function") syncEditorPaneTags(document); } catch {}
    try { if (typeof syncPanelSurfaces === "function") syncPanelSurfaces(document); } catch {}
    try { if (typeof syncBrowserChrome === "function") syncBrowserChrome(); } catch {}
    try { refreshWeatherCanvasInset(true); } catch {}
    try { attachWeatherSidebarResizeObserver(); } catch {}
    try { syncParallaxAndWeatherRuntime(false); } catch {}
    try { syncLiveFxBudgetAndBlurFlags(); } catch {}
    try { applyVideoFilterFast(); } catch {}
    try {
        if (resolveBgModeLocal() === "shader" && (!ideShaderEngine || !ideShaderEngine.hasProgram)) {
            syncShaderRuntime();
        }
    } catch {}
}

function notifyMainUiReady(reason) {
    if (bootGate.uiReadySent || bootGate.disposed) return;
    bootGate.uiReadySent = true;
    const isDomReady = Boolean(bootGate.domReady);
    if (isDomReady) bootGate.uiReadyDomSent = true;
    const profileName = String(__wpBoot.profile || "default");
    try {
        window.dispatchEvent(new CustomEvent("agy-ui-ready", { detail: { view: "tab", profile: profileName, reason, domReady: isDomReady } }));
    } catch {}
    if (Number(__wpBoot.port || 0) > 0 && typeof fetch === "function") {
        try {
            apiFetch("/ui/ready", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ view: "tab", profile: profileName, reason, domReady: isDomReady }),
            }).catch(() => {});
        } catch {}
    }
}

function notifyVeilDomMountedIfNeeded() {
    if (bootGate.disposed || bootGate.uiReadyDomSent) return;
    bootGate.domReady = true;
    bootGate.uiReadyDomSent = true;
    const profileName = String(__wpBoot.profile || "default");
    try {
        window.dispatchEvent(new CustomEvent("agy-ui-ready", { detail: { view: "tab", profile: profileName, reason: "veil-dom-mounted", domReady: true } }));
    } catch {}
    if (Number(__wpBoot.port || 0) > 0 && typeof fetch === "function") {
        try {
            apiFetch("/ui/ready", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ view: "tab", profile: profileName, reason: "veil-dom-mounted", domReady: true }),
            }).catch(() => {});
        } catch {}
    }
}

function scheduleBootRevealFrame(fn) {
    if (bootGate.disposed) return;
    let ran = false;
    const run = () => {
        if (ran || bootGate.disposed) return;
        ran = true;
        if (bootGate.revealFrameTimer) {
            clearTimeout(bootGate.revealFrameTimer);
            bootGate.revealFrameTimer = null;
        }
        fn();
    };
    if (typeof requestAnimationFrame === "function") {
        requestAnimationFrame(() => {
            if (bootGate.disposed) return;
            requestAnimationFrame(run);
        });
        if (typeof setTimeout === "function") {
            bootGate.revealFrameTimer = setTimeout(run, 64);
        }
    } else {
        run();
    }
}

function hasInteractiveAuthOrIdeDom() {
    if (isPrimaryIdeDomReady()) return true;
    if (typeof document === "undefined" || typeof document.querySelector !== "function") return false;
    try {
        const hasSidebar = Boolean(document.querySelector('[aria-label="Sidebar"], [data-testid="sidebar"]'));
        if (hasSidebar) {
            if (!fxTabVisible) return true;
            if (!bootGate.veilPartialStartAt) bootGate.veilPartialStartAt = Date.now();
            if ((Date.now() - bootGate.veilPartialStartAt) >= 140) return true;
            if (!bootGate.veilPartialTimer && typeof setTimeout === "function") {
                bootGate.veilPartialTimer = setTimeout(() => {
                    bootGate.veilPartialTimer = null;
                    if (!bootGate.disposed && hasInteractiveAuthOrIdeDom()) releaseBootSpinnerVeil();
                }, 150);
            }
            return false;
        }
        return Boolean(document.querySelector('#root button, #root input, #app button, #app input'));
    } catch {
        return false;
    }
}

function clearBootVeilWatchers() {
    if (bootGate.veilObserver) {
        try { bootGate.veilObserver.disconnect(); } catch {}
        bootGate.veilObserver = null;
    }
    for (const k of ["veilTimer", "veilMaxTimer", "veilPartialTimer"]) {
        if (bootGate[k]) {
            clearTimeout(bootGate[k]);
            bootGate[k] = null;
        }
    }
}

function releaseBootSpinnerVeil() {
    if (bootGate.disposed || typeof document === "undefined" || !document.documentElement) return;
    clearBootVeilWatchers();
    const cur = document.documentElement.dataset?.agyBootVeil;
    if (!cur) return;
    if (hasInteractiveAuthOrIdeDom()) {
        syncPreRevealLayers();
        bootGate.lastPreSyncTs = Date.now();
        notifyVeilDomMountedIfNeeded();
    }
    if (!fxTabVisible || isBootReducedMotion() || typeof setTimeout !== "function") {
        setRootFlag(document.documentElement, "agyBootVeil", null);
        return;
    }
    setRootFlag(document.documentElement, "agyBootVeil", "fading");
    bootGate.veilTimer = setTimeout(() => {
        bootGate.veilTimer = null;
        if (!bootGate.disposed && document.documentElement) {
            setRootFlag(document.documentElement, "agyBootVeil", null);
        }
    }, 290);
}

function armBootSpinnerVeilIfNeeded() {
    if (bootGate.disposed || typeof document === "undefined" || !document.documentElement) return;
    if (hasInteractiveAuthOrIdeDom()) {
        if (document.documentElement.dataset?.agyBootVeil === "1") releaseBootSpinnerVeil();
        return;
    }
    setRootFlag(document.documentElement, "agyBootVeil", "1");
    if (!bootGate.veilObserver && typeof MutationObserver === "function") {
        const obsTarget = (typeof document.getElementById === "function" && (document.getElementById("root") || document.getElementById("app"))) || document.body || document.documentElement;
        if (obsTarget) {
            try {
                bootGate.veilObserver = new MutationObserver(() => {
                    if (hasInteractiveAuthOrIdeDom()) releaseBootSpinnerVeil();
                });
                bootGate.veilObserver.observe(obsTarget, { childList: true, subtree: true });
            } catch {}
        }
    }
    if (!bootGate.veilMaxTimer && typeof setTimeout === "function") {
        bootGate.veilMaxTimer = setTimeout(() => {
            bootGate.veilMaxTimer = null;
            releaseBootSpinnerVeil();
        }, BOOT_VEIL_MAX_HOLD_MS);
    }
}

function startBootRevealAnimation(reason = "ready", opts = {}) {
    if (bootGate.disposed) return;
    if (bootGate.hostRevealTimer) {
        clearTimeout(bootGate.hostRevealTimer);
        bootGate.hostRevealTimer = null;
    }
    if (bootGate.revealTimer) {
        clearTimeout(bootGate.revealTimer);
        bootGate.revealTimer = null;
    }
    bootGate.pendingFirstReveal = false;
    bootGate.hasRevealedOnce = true;
    bootGate.everVisiblyRevealed = Boolean(fxTabVisible && !(typeof document !== "undefined" && document.hidden));
    bootGate.reason = reason;
    if (!(opts && opts.preSynced)) syncPreRevealLayers();
    if (!hasInteractiveAuthOrIdeDom()) {
        armBootSpinnerVeilIfNeeded();
    } else {
        clearBootVeilWatchers();
        if (document.documentElement) setRootFlag(document.documentElement, "agyBootVeil", null);
    }
    if (isBootReducedMotion()) {
        bootGate.phase = "ready";
        if (document.documentElement) setRootFlag(document.documentElement, "agyBoot", "ready");
        return;
    }
    const enterRevealing = () => {
        if (bootGate.disposed) return;
        bootGate.everVisiblyRevealed = Boolean(fxTabVisible && !(typeof document !== "undefined" && document.hidden));
        bootGate.phase = "revealing";
        if (document.documentElement) {
            // Ensure focus/blur pause never freezes the active entrance animation on first paint
            if (fxWindowFocused) setRootFlag(document.documentElement, "agyWindowBlurred", null);
            setRootFlag(document.documentElement, "agyBoot", "revealing");
        }
        if (typeof setTimeout === "function") {
            bootGate.revealTimer = setTimeout(() => {
                bootGate.revealTimer = null;
                if (bootGate.disposed) return;
                bootGate.phase = "ready";
                if (document.documentElement) setRootFlag(document.documentElement, "agyBoot", "ready");
                // Re-measure Sidebar inset after translate3d reveal completes so weather aligns identically in all accounts
                try {
                    weatherInsetDirty = true;
                    weatherInsetCache.ts = 0;
                    cachedWeatherCanvasInfo.insetLeft = -1;
                    attachWeatherSidebarResizeObserver();
                    if (isWeatherActive()) refreshWeatherCanvasInset(true);
                } catch {}
            }, BOOT_REVEAL_DURATION_MS);
        } else {
            bootGate.phase = "ready";
            if (document.documentElement) setRootFlag(document.documentElement, "agyBoot", "ready");
        }
    };
    if (opts && opts.immediateFrame) enterRevealing();
    else scheduleBootRevealFrame(enterRevealing);
}

function triggerBootReveal(reason = "ready", opts = {}) {
    if (bootGate.disposed) return;
    clearBootGateWaiters();
    const recentlyPreSynced = !opts.forcePreSync && bootGate.lastPreSyncTs && (Date.now() - bootGate.lastPreSyncTs) < 28;
    if (!recentlyPreSynced) {
        syncPreRevealLayers();
        bootGate.lastPreSyncTs = Date.now();
    }
    notifyMainUiReady(reason);
    if (!fxTabVisible) {
        // Pre-warm hidden background tabs to data-agy-boot="ready" immediately so first click shows finished UI on frame 0 with ZERO black screen or flying panels
        bootGate.phase = "ready";
        bootGate.pendingFirstReveal = false;
        bootGate.hasRevealedOnce = true;
        bootGate.everVisiblyRevealed = false;
        bootGate.reason = reason;
        if (document.documentElement) setRootFlag(document.documentElement, "agyBoot", "ready");
        if (!hasInteractiveAuthOrIdeDom()) {
            armBootSpinnerVeilIfNeeded();
        } else {
            clearBootVeilWatchers();
            if (document.documentElement) setRootFlag(document.documentElement, "agyBootVeil", null);
        }
        return;
    }
    bootGate.reason = reason;
    if (isBootReducedMotion()) {
        startBootRevealAnimation(reason, { immediateFrame: true, preSynced: true });
        return;
    }
    if (opts.forceShow || bootGate.hostRevealReceived) {
        startBootRevealAnimation(reason, { immediateFrame: Boolean(opts.immediateFrame), preSynced: true });
        return;
    }
    // Hold at data-agy-boot="pending" until host dispatches agy-reveal AFTER showing BaseWindow / WebContentsView,
    // with a local safety fallback so standalone/dev loads never stay hidden.
    bootGate.phase = "pending";
    if (document.documentElement) setRootFlag(document.documentElement, "agyBoot", "pending");
    if (typeof setTimeout === "function") {
        if (bootGate.hostRevealTimer) clearTimeout(bootGate.hostRevealTimer);
        bootGate.hostRevealTimer = setTimeout(() => {
            bootGate.hostRevealTimer = null;
            if (!bootGate.hasRevealedOnce && fxTabVisible && !bootGate.disposed) {
                startBootRevealAnimation(reason + ":host-fallback", { immediateFrame: true, preSynced: true });
            }
        }, BOOT_HOST_REVEAL_FALLBACK_MS);
    } else {
        startBootRevealAnimation(reason, { immediateFrame: true, preSynced: true });
    }
}

function tryReleaseBootGate(reason = "synced") {
    if (bootGate.disposed || bootGate.hasRevealedOnce) return;
    if (bootGate.uiReadySent) return;
    if (bootGate.domReady && bootGate.mediaReady) {
        triggerBootReveal(reason);
    }
}

function handleColdTabFirstVisible(reason = "tab-activated") {
    if (bootGate.disposed || !fxTabVisible) return;
    if (bootGate.hasRevealedOnce && !bootGate.pendingFirstReveal) return;
    bootGate.hostRevealReceived = true;
    bootGate.domReady = bootGate.domReady || isPrimaryIdeDomReady();
    if (!bootGate.domReady) {
        // React is still finishing its workspace mount — stay cleanly pending until DOM observer or timeout fires,
        // and because hostRevealReceived=true it will animate the instant DOM+media land.
        return;
    }
    if (resolveBgModeLocal() === "wallpaper" && state.wallpaperEnabled !== false) {
        if (activeMediaEl === bgVideo && bgVideo && bgVideo.src && bgVideo.paused && !state.paused && !state.staticWallpaperMode) {
            markLiveVideoBootIntent();
        }
        const mediaAlreadyReady = (activeMediaEl === sceneImg)
            ? (!sceneImg?.src || Boolean(sceneImg.complete && Number(sceneImg.naturalWidth || 0) > 0))
            : (!bgVideo?.src || Number(bgVideo.readyState || 0) >= 2);
        if (!mediaAlreadyReady && typeof setTimeout === "function") {
            let done = false;
            const finish = (r) => {
                if (done || bootGate.disposed) return;
                done = true;
                if (bootGate.firstVisMediaTimer) {
                    clearTimeout(bootGate.firstVisMediaTimer);
                    bootGate.firstVisMediaTimer = null;
                }
                triggerBootReveal(r, { forceShow: true });
            };
            if (activeMediaEl === sceneImg && typeof sceneImg.addEventListener === "function") {
                sceneImg.addEventListener("load", () => finish(reason + ":img"), { once: true });
                sceneImg.addEventListener("error", () => finish(reason + ":img-err"), { once: true });
            } else if (activeMediaEl === bgVideo && typeof bgVideo.addEventListener === "function") {
                bgVideo.addEventListener("loadeddata", () => finish(reason + ":vid"), { once: true });
                bgVideo.addEventListener("canplay", () => finish(reason + ":vid"), { once: true });
                bgVideo.addEventListener("error", () => finish(reason + ":vid-err"), { once: true });
            }
            bootGate.firstVisMediaTimer = setTimeout(() => finish(reason + ":media-grace"), 220);
            return;
        }
    }
    triggerBootReveal(reason, { forceShow: true });
}

window.__agyHandleBootVisibilityReveal = handleColdTabFirstVisible;

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("agy-reveal", (e) => {
        const det = e && e.detail ? e.detail : {};
        bootGate.hostRevealReceived = true;
        if (bootGate.hostRevealTimer) {
            clearTimeout(bootGate.hostRevealTimer);
            bootGate.hostRevealTimer = null;
        }
        if (!fxTabVisible) return;
        if (bootGate.pendingFirstReveal) {
            handleColdTabFirstVisible(det.cold ? "host-cold-reveal" : "host-reveal");
            return;
        }
        const canReplayUnseen = INITIAL_TAB_VISIBLE && bootGate.hasRevealedOnce && !bootGate.everVisiblyRevealed && (det.cold || det.firstReveal || det.replayReveal);
        if ((bootGate.uiReadySent && !bootGate.hasRevealedOnce) || canReplayUnseen) {
            startBootRevealAnimation(det.reason || "host-reveal", { preSynced: canReplayUnseen });
        }
    });
    window.addEventListener("pagehide", () => {
        bootGate.disposed = true;
        clearBootGateWaiters();
        clearBootVeilWatchers();
        clearLiveVideoBootIntent();
        for (const k of ["hostRevealTimer", "revealFrameTimer", "revealTimer"]) {
            if (bootGate[k]) {
                clearTimeout(bootGate[k]);
                bootGate[k] = null;
            }
        }
    });
}

// Start First-Frame Paint Gate evaluation
bootGate.domReady = isPrimaryIdeDomReady();
bootGate.mediaReady = isInitialMediaFrameReady();
if (bootGate.domReady && bootGate.mediaReady) {
    triggerBootReveal("immediate");
} else {
    const checkDomProgress = () => {
        if (bootGate.domReady || bootGate.disposed) return;
        if (isPrimaryIdeDomReady()) {
            bootGate.domReady = true;
            if (bootGate.partialDomTimer) { clearTimeout(bootGate.partialDomTimer); bootGate.partialDomTimer = null; }
            if (bootGate.onboardingTimer) { clearTimeout(bootGate.onboardingTimer); bootGate.onboardingTimer = null; }
            if (bootGate.domObserver) {
                try { bootGate.domObserver.disconnect(); } catch {}
                bootGate.domObserver = null;
            }
            tryReleaseBootGate("dom-mounted");
            return;
        }
        // If one primary shell panel landed, give its sibling 140ms to commit together
        if (bootGate.partialDomSeenAt > 0 && !bootGate.partialDomTimer && typeof setTimeout === "function") {
            bootGate.partialDomTimer = setTimeout(() => {
                bootGate.partialDomTimer = null;
                if (!bootGate.domReady && !bootGate.disposed) {
                    bootGate.domReady = true;
                    if (bootGate.domObserver) {
                        try { bootGate.domObserver.disconnect(); } catch {}
                        bootGate.domObserver = null;
                    }
                    tryReleaseBootGate("dom-partial-settled");
                }
            }, 140);
        }
        // If an onboarding/login screen mounted interactive buttons inside #root without Sidebar, release cleanly after 90ms
        if (!bootGate.onboardingTimer && typeof setTimeout === "function" && typeof document.querySelector === "function") {
            const hasAuthControl = Boolean(document.querySelector('#root button, #root input, #app button, #app input'));
            if (hasAuthControl) {
                bootGate.onboardingTimer = setTimeout(() => {
                    bootGate.onboardingTimer = null;
                    if (!bootGate.domReady && !bootGate.disposed) {
                        bootGate.domReady = true;
                        if (bootGate.domObserver) {
                            try { bootGate.domObserver.disconnect(); } catch {}
                            bootGate.domObserver = null;
                        }
                        tryReleaseBootGate("dom-interactive-ready");
                    }
                }, 90);
            }
        }
    };
    if (!bootGate.domReady && typeof MutationObserver === "function" && typeof document !== "undefined") {
        const obsTarget = (typeof document.getElementById === "function" && (document.getElementById("root") || document.getElementById("app"))) || document.body || document.documentElement;
        if (obsTarget) {
            try {
                bootGate.domObserver = new MutationObserver(checkDomProgress);
                bootGate.domObserver.observe(obsTarget, { childList: true, subtree: true });
            } catch {
                bootGate.domReady = true;
            }
        } else {
            bootGate.domReady = true;
        }
    } else if (!bootGate.domReady) {
        bootGate.domReady = true;
    }
    if (!bootGate.mediaReady) {
        const markMediaReady = (r) => {
            if (bootGate.mediaReady || bootGate.disposed) return;
            bootGate.mediaReady = true;
            if (bootGate.mediaTimer) {
                clearTimeout(bootGate.mediaTimer);
                bootGate.mediaTimer = null;
            }
            tryReleaseBootGate(r);
        };
        if (activeMediaEl === sceneImg && sceneImg && typeof sceneImg.addEventListener === "function") {
            sceneImg.addEventListener("load", () => markMediaReady("img-load"), { once: true });
            sceneImg.addEventListener("error", () => markMediaReady("img-error"), { once: true });
        } else if (activeMediaEl === bgVideo && bgVideo && typeof bgVideo.addEventListener === "function") {
            bgVideo.addEventListener("loadeddata", () => markMediaReady("video-loadeddata"), { once: true });
            bgVideo.addEventListener("canplay", () => markMediaReady("video-canplay"), { once: true });
            bgVideo.addEventListener("error", () => markMediaReady("video-error"), { once: true });
        }
        if (typeof setTimeout === "function") {
            bootGate.mediaTimer = setTimeout(() => markMediaReady("media-timeout"), BOOT_MEDIA_TIMEOUT_MS);
        } else {
            bootGate.mediaReady = true;
        }
    }
    if (bootGate.domReady && bootGate.mediaReady) {
        tryReleaseBootGate("synced");
    } else if (typeof setTimeout === "function") {
        bootGate.fallbackTimer = setTimeout(() => {
            bootGate.fallbackTimer = null;
            if (!bootGate.uiReadySent && !bootGate.hasRevealedOnce) {
                triggerBootReveal("timeout-fallback", { forceShow: bootGate.hostRevealReceived });
            }
        }, BOOT_GATE_TIMEOUT_MS);
    }
}

window.__agyAppearanceSanitizer = { scan: scanNativeAppearanceBlocks };
window.__agyThemeApi = {
    resolveEffectiveThemeMode,
    resolveEffectiveTintRgb,
    computeResolvedPalette,
    applyVisualVars,
    adaptCodeSyntax: adaptCodeSyntaxColors,
    syncBrowserHole,
    syncBrowserChrome,
    syncBrowserUi,
    syncEditorPaneTags,
    syncPanelSurfaces,
    inspectBackdropChain,
    syncLightDarkPills,
    registerCustomFonts,
    buildFontFacesCss,
    refreshLiveWeather,
    setFxViewportState,
    syncParallaxAndWeather: () => syncParallaxAndWeatherRuntime(true),
    compileShaderCode: compileAndApplyCustomShader,
    getShaderStatus: () => ({
        ...lastShaderStatus,
        bgMode: resolveBgModeLocal(),
        hasProgram: Boolean(ideShaderEngine && ideShaderEngine.hasProgram),
        supported: Boolean(ideShaderEngine ? ideShaderEngine.supported : true),
        canvasVisible: Boolean(shaderCanvas && shaderCanvas.style.display !== "none"),
    }),
    setAudioMetrics: (det) => {
        const d = det && typeof det === "object" ? det : {};
        shaderAudioBass = Math.max(0, Math.min(1, Number(d.bass) || 0));
        shaderAudioEnergy = Math.max(0, Math.min(1, Number(d.energy) || 0));
        if (ideShaderEngine) ideShaderEngine.setUniformState({ audioBass: shaderAudioBass, audioEnergy: shaderAudioEnergy });
    },
    setShaderTelemetry: (det) => {
        const d = det && typeof det === "object" ? det : {};
        if (Number.isFinite(Number(d.typingPulse))) shaderTypingPulse = Math.max(0, Math.min(1, Number(d.typingPulse)));
        if (Number.isFinite(Number(d.ctxRatio))) shaderCtxRatio = Math.max(0, Math.min(1, Number(d.ctxRatio)));
        if (Number.isFinite(Number(d.agentBusy))) shaderAgentBusy = Math.max(0, Math.min(1, Number(d.agentBusy)));
        if (ideShaderEngine) ideShaderEngine.setUniformState({ typingPulse: shaderTypingPulse, ctxRatio: shaderCtxRatio, agentBusy: shaderAgentBusy });
    },
    simulateParallaxPointer: (nx, ny) => {
        targetNormX = Math.max(-1, Math.min(1, Number(nx) || 0));
        targetNormY = Math.max(-1, Math.min(1, Number(ny) || 0));
        parallaxSettled = false;
        if (isParallaxActive()) {
            if (!fxMetricsCache.valid) refreshFxMetricsCache();
            const maxPx = fxMetricsCache.maxPx;
            curPxX = -targetNormX * maxPx;
            curPxY = -targetNormY * maxPx * 0.78;
            applyParallaxLayerVars(curPxX, curPxY, fxMetricsCache.overscanScale);
            if (!depthParticlesPaintedKey) drawDepthParticlesFrame();
            parallaxSettled = true;
        } else {
            syncParallaxTransformOnly();
        }
    },
    getFxRuntimeSnapshot: () => ({
        parallaxActive: isParallaxActive(),
        parallaxSettled,
        parallaxX: Number(curPxX.toFixed(2)),
        parallaxY: Number(curPxY.toFixed(2)),
        parallaxMaxShiftPx: Number(getParallaxMaxShiftPx().toFixed(2)),
        mediaScale: Number(lastMediaScaleStr || 1),
        cachedViewportWidth: fxMetricsCache.vw,
        cachedViewportHeight: fxMetricsCache.vh,
        weatherActive: isWeatherActive(),
        weatherMode: state.weatherMode,
        effectiveWeatherMode: getEffectiveWeatherMode(),
        weatherParticleCount: weatherParticles.length,
        liveWeatherEffect,
        liveWeatherMeta,
        weatherSoundPlaying: shouldPlayWeatherAudio(),
        rafScheduled: fxRafId !== null || fxVideoCbId !== null,
        parallaxCanvasVisible: parallaxCanvas ? parallaxCanvas.style.display !== "none" : false,
        parallaxFgCanvasVisible: parallaxFgCanvas ? parallaxFgCanvas.style.display !== "none" : false,
        weatherCanvasVisible: weatherCanvas ? weatherCanvas.style.display !== "none" : false,
        fxBudgetActive: isLiveFxBudgetActive(),
        liveVideoActive: isLiveVideoOrShaderActive(),
        weatherSyncedToVideo: fxVideoCbId !== null,
        windowBlurred: !fxWindowFocused,
        fxTargetFrameMs: getFxTargetFrameMs(),
        weatherCanvasWidth: weatherCanvas ? weatherCanvas.width : 0,
        weatherCanvasHeight: weatherCanvas ? weatherCanvas.height : 0,
        weatherInsetLeft: weatherInsetCache.left,
        weatherInsetTop: weatherInsetCache.top,
        bakedSceneImgActive: Boolean(bakedSceneImgBlobUrl),
        videoFilterPrebaked: Boolean(activeVideoBakedFilter && bgVideo && bgVideo.style.filter === "none"),
    }),
    getBootState: () => ({
        phase: bootGate.phase,
        domReady: bootGate.domReady,
        mediaReady: bootGate.mediaReady,
        uiReadySent: bootGate.uiReadySent,
        pendingFirstReveal: bootGate.pendingFirstReveal,
        hasRevealedOnce: bootGate.hasRevealedOnce,
        reason: bootGate.reason,
        bootAttr: (typeof document !== "undefined" && document.documentElement?.dataset?.agyBoot) || "",
    }),
    forceBootRevealForTest: (reason = "test") => triggerBootReveal(reason),
    getState: () => ({ ...state }),
    setState: (patch) => {
        hydrateFromObject(patch);
        const pal = applyVisualVars();
        if (typeof syncControlsFromState === "function") syncControlsFromState({ force: true });
        return pal;
    },
};
