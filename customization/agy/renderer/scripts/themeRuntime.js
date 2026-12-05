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
    if (!INITIAL_TAB_VISIBLE) document.documentElement.dataset.agyTabHidden = "1";
}

const BASE_THEME = __wpBoot.baseTheme || {};
const INITIAL_MEDIA = __wpBoot.initialMedia || null;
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
    reduceBackdropBlur: true,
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
    for (const el of [shadowHost, extrasHost]) {
        if (!el) continue;
        setHostVar(el, "--agy-accent-rgb", rgb);
        setHostVar(el, "--agy-on-solid-accent", tokens.onSolidAccent);
        setHostVar(el, "--agy-on-tinted-accent", tokens.onTintedAccent);
        setHostVar(el, "--agy-accent-text", tokens.accentText);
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
    bgVideo.addEventListener("loadeddata", () => { if (typeof analyzeCurrentWallpaperOnce === "function") setTimeout(() => analyzeCurrentWallpaperOnce({ retryOnBlack: true, saveIfChanged: true }), 100); });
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
}
if (typeof sceneImg.addEventListener === "function") {
    sceneImg.addEventListener("load", () => { if (typeof analyzeCurrentWallpaperOnce === "function") setTimeout(() => analyzeCurrentWallpaperOnce({ retryOnBlack: false, saveIfChanged: true }), 60); });
}

let activeMediaEl = bgVideo;
let currentStreamUrl = "";
let deferredBgVideoSrc = "";

const scrim = document.createElement("div");
scrim.id = "agy-wallpaper-scrim";
layer.appendChild(scrim);

const parallaxCanvas = document.createElement("canvas");
parallaxCanvas.id = "agy-parallax-particles";
parallaxCanvas.style.display = "none";
layer.appendChild(parallaxCanvas);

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
const mountLayer = () => {
    if (document.body) {
        ensureBodyThemeAttribute();
        if (!bodyThemeObserverAttached && typeof MutationObserver === "function") {
            bodyThemeObserverAttached = true;
            try {
                const bodyThemeObserver = new MutationObserver(() => {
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
            if (fxTabVisible && !(typeof document !== "undefined" && document.hidden) && state.wallpaperEnabled !== false && bgVideo.src && bgVideo.paused && !state.paused && !state.staticWallpaperMode) {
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
        sceneImg.src = INITIAL_MEDIA.src;
        sceneImg.style.opacity = "1";
        bgVideo.style.opacity = "0";
        activeMediaEl = sceneImg;
    } else {
        activeMediaEl = bgVideo;
        bgVideo.style.opacity = "1";
        sceneImg.style.opacity = "0";
        if (INITIAL_TAB_VISIBLE && !(typeof document !== "undefined" && document.hidden)) {
            bgVideo.src = INITIAL_MEDIA.src;
            bgVideo.play().catch(() => {});
        } else {
            deferredBgVideoSrc = INITIAL_MEDIA.src;
        }
    }
}

// 3D Cursor Parallax, Weather Overlay & Sound state (declared before initial applyVisualVars call)
let fxWindowFocused = (typeof window !== "undefined" && typeof window.__agyHostWindowFocused === "boolean") ? window.__agyHostWindowFocused : true;
let liveWeatherEffect = "";
let liveWeatherMeta = null;
let weatherFetchInFlight = null;
let lastWeatherFetchCity = "";
let lastWeatherFetchTs = 0;
let weatherAutoSyncTimer = null;

let targetNormX = 0;
let targetNormY = 0;
let curPxX = 0;
let curPxY = 0;
let parallaxSettled = true;
let depthParticles = [];
let depthParticlesViewportKey = "";
let weatherParticles = [];
let weatherSplashes = [];
let weatherActiveModeKey = "";
let weatherLightningAlpha = 0;
let weatherNextLightningTs = 0;
let fxLastFrameTs = 0;
let fxRafId = null;
let fxRafIsTimer = false;
let fxRafDepth = 0;
let fxSyncRafDetected = false;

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

let lastVideoFilterStr = "";
let lastMediaScaleStr = "";
let lastParallaxXStr = "";
let lastParallaxYStr = "";
let lastParallaxRxStr = "";
let lastParallaxRyStr = "";
function applyParallaxLayerVars(pxX = 0, pxY = 0, parallaxScale = 1, rotX = 0, rotY = 0) {
    const blurScale = state.videoBlur > 0 ? (1 + state.videoBlur * 0.003) : 1;
    const effScale = Math.max(blurScale, Number(parallaxScale) || 1).toFixed(4);
    const xStr = Number(pxX || 0).toFixed(2) + "px";
    const yStr = Number(pxY || 0).toFixed(2) + "px";
    const rxStr = Number(rotX || 0).toFixed(2) + "deg";
    const ryStr = Number(rotY || 0).toFixed(2) + "deg";
    if (layer && layer.style && typeof layer.style.setProperty === "function") {
        if (lastParallaxXStr !== xStr) {
            lastParallaxXStr = xStr;
            layer.style.setProperty("--agy-parallax-x", xStr);
        }
        if (lastParallaxYStr !== yStr) {
            lastParallaxYStr = yStr;
            layer.style.setProperty("--agy-parallax-y", yStr);
        }
        if (lastParallaxRxStr !== rxStr) {
            lastParallaxRxStr = rxStr;
            layer.style.setProperty("--agy-parallax-rx", rxStr);
        }
        if (lastParallaxRyStr !== ryStr) {
            lastParallaxRyStr = ryStr;
            layer.style.setProperty("--agy-parallax-ry", ryStr);
        }
        if (lastMediaScaleStr !== effScale) {
            lastMediaScaleStr = effScale;
            layer.style.setProperty("--agy-media-scale", effScale);
        }
    }
}
function applyVideoFilterFast() {
    const needsFilter = state.videoBlur > 0 || Math.abs(state.videoSat - 1) > 0.01 || Math.abs(state.videoContrast - 1) > 0.01;
    const filterStr = needsFilter
        ? ("blur(" + state.videoBlur + "px) saturate(" + state.videoSat + ") contrast(" + state.videoContrast + ")")
        : "none";
    if (lastVideoFilterStr !== filterStr) {
        lastVideoFilterStr = filterStr;
        bgVideo.style.filter = filterStr;
        sceneImg.style.filter = filterStr;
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
    for (const el of [shadowHost, extrasHost]) {
        if (!el) continue;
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
    const SETTINGS_TRIGGER_SEL = '[data-testid="settings-sidebar"], [data-testid="settings-modal"], .settings-modal-container, [role="dialog"]';
    let cachedSettingsSidebarEl = null;
    let nativeScanScheduled = false;
    const scheduleNativeScanOnce = () => {
        if (nativeScanScheduled) return;
        nativeScanScheduled = true;
        const run = () => {
            nativeScanScheduled = false;
            try { scanNativeAppearanceBlocks(document); } catch {}
            scheduleNativeAppearanceScan();
        };
        if (typeof requestAnimationFrame === "function") requestAnimationFrame(run);
        else setTimeout(run, 16);
    };
    const nativeAppearanceObserver = new MutationObserver((mutations) => {
        if (cachedSettingsSidebarEl && !cachedSettingsSidebarEl.isConnected) {
            cachedSettingsSidebarEl = null;
        }
        let sawCandidate = false;
        for (let mIdx = 0; mIdx < mutations.length; mIdx++) {
            const m = mutations[mIdx];
            const t = m.target;
            if (!t || t.id === "agy-wp-shadow-host" || t.id === "agy-extras-shadow-host" || t.id === "agy-wallpaper-layer") continue;
            if (typeof t.closest === "function") {
                if (cachedSettingsSidebarEl && t.nodeType === 1 && t.closest('[data-testid="settings-modal"], .settings-modal-container, [data-split-root="true"], [role="dialog"]')) {
                    scheduleNativeScanOnce();
                    return;
                }
                if (t.closest("[data-main-content-body], .monaco-editor, .monaco-diff-editor, .cm-editor, .xterm")) continue;
            }
            const added = m.addedNodes;
            if (added && added.length) {
                for (let i = 0; i < added.length; i++) {
                    const n = added[i];
                    if (!n || n.nodeType !== 1) continue;
                    if (n.id === "agy-wp-shadow-host" || n.id === "agy-extras-shadow-host" || n.id === "agy-wallpaper-layer") continue;
                    if ((n.matches && n.matches(SETTINGS_TRIGGER_SEL)) || (n.querySelector && n.querySelector(SETTINGS_TRIGGER_SEL))) {
                        sawCandidate = true;
                        break;
                    }
                }
            }
            if (sawCandidate) break;
        }
        if (sawCandidate) {
            cachedSettingsSidebarEl = document.querySelector('[data-testid="settings-sidebar"]') || cachedSettingsSidebarEl;
            scheduleNativeScanOnce();
        }
    });
    if (document.body) {
        nativeAppearanceObserver.observe(document.body, { childList: true, subtree: true });
    }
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
    setTimeout(() => schedulePillSync({ full: true }), 350);
    setTimeout(() => schedulePillSync({ full: true }), 1400);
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
    const HIGH_CHURN_IGNORE_SEL = "#agy-wp-shadow-host, #agy-extras-shadow-host, #agy-wallpaper-layer, #agy-composer-eq, #agy-composer-media-stage, .monaco-editor, .monaco-diff-editor, .cm-editor, .xterm";
    const codeSyntaxObserver = new MutationObserver((mutations) => {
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
function getViewportSizePx() {
    const vw = Math.max(320, Number(window.innerWidth) || 1280);
    const vh = Math.max(240, Number(window.innerHeight) || 800);
    return { vw, vh };
}

function isFxViewportActive() {
    if (!fxTabVisible) return false;
    if (typeof document !== "undefined" && document.hidden) return false;
    if (state.pauseVideoOnBlur && !fxWindowFocused) return false;
    return true;
}

function isParallaxActive() {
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
        !(typeof document !== "undefined" && document.hidden)
    );
}

function getParallaxMaxShiftPx() {
    const str = Math.max(0.2, Math.min(2.0, Number(state.parallaxStrength ?? 1.0) || 1.0));
    const { vw } = getViewportSizePx();
    const vpFactor = Math.max(1.0, Math.min(1.45, vw / 1440));
    return 28 * str * vpFactor;
}

function getParallaxTiltDeg(pxX, pxY) {
    const maxPx = Math.max(1, getParallaxMaxShiftPx());
    const str = Math.max(0.2, Math.min(2.0, Number(state.parallaxStrength ?? 1.0) || 1.0));
    const maxDeg = Math.min(3.6, 1.8 * str);
    const normX = Math.max(-1, Math.min(1, -pxX / maxPx));
    const normY = Math.max(-1, Math.min(1, -pxY / (maxPx * 0.78)));
    return {
        rotX: -normY * maxDeg * 0.85,
        rotY: normX * maxDeg,
    };
}

function computeParallaxOverscanScale() {
    if (!isParallaxActive()) return 1;
    const { vw, vh } = getViewportSizePx();
    const maxPx = getParallaxMaxShiftPx();
    const str = Math.max(0.2, Math.min(2.0, Number(state.parallaxStrength ?? 1.0) || 1.0));
    const tiltMargin = 0.018 * str;
    return 1 + Math.max(0.05, (maxPx * 2.75) / Math.min(vw, vh) + tiltMargin);
}

function syncParallaxTransformOnly() {
    const active = isParallaxActive();
    setRootFlag(document.documentElement, "agyParallax", active ? "1" : null);
    if (!active) {
        curPxX = 0;
        curPxY = 0;
        parallaxSettled = true;
        applyParallaxLayerVars(0, 0, 1, 0, 0);
        return;
    }
    const { rotX, rotY } = getParallaxTiltDeg(curPxX, curPxY);
    applyParallaxLayerVars(curPxX, curPxY, computeParallaxOverscanScale(), rotX, rotY);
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

function clearFxCanvas(canvas) {
    if (!canvas) return;
    const ctx = typeof canvas.getContext === "function" ? canvas.getContext("2d") : null;
    if (!ctx) return;
    if (typeof ctx.setTransform === "function") ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (typeof ctx.clearRect === "function") ctx.clearRect(0, 0, canvas.width || 0, canvas.height || 0);
}

function ensureDepthParticles(vw, vh) {
    const key = vw + "x" + vh;
    if (depthParticles.length > 0 && depthParticlesViewportKey === key) return;
    depthParticlesViewportKey = key;
    depthParticles = [];
    for (let i = 0; i < 42; i++) {
        // Deterministic multi-plane distribution (far, mid, near bokeh) so particles never jump across resize
        const s1 = Math.sin((i + 1) * 12.9898) * 43758.5453;
        const s2 = Math.sin((i + 1) * 78.233) * 43758.5453;
        const s3 = Math.sin((i + 1) * 45.164) * 43758.5453;
        const r1 = s1 - Math.floor(s1);
        const r2 = s2 - Math.floor(s2);
        const r3 = s3 - Math.floor(s3);
        const z = i < 14 ? (0.18 + r3 * 0.28) : (i < 30 ? (0.48 + r3 * 0.34) : (0.86 + r3 * 0.50));
        depthParticles.push({
            bx: r1 * vw,
            by: r2 * vh,
            z,
            radius: 0.9 + z * 2.1,
            alpha: 0.11 + Math.min(0.32, z * 0.22),
        });
    }
}

function drawDepthParticlesFrame() {
    if (!isParallaxActive()) {
        if (parallaxCanvas) parallaxCanvas.style.display = "none";
        clearFxCanvas(parallaxCanvas);
        return;
    }
    if (parallaxCanvas && parallaxCanvas.style.display === "none") parallaxCanvas.style.display = "";
    const info = ensureFxCanvasSize(parallaxCanvas);
    if (!info) return;
    const { ctx, vw, vh } = info;
    ensureDepthParticles(vw, vh);
    ctx.clearRect(0, 0, vw, vh);
    const isLightSurface = document.documentElement?.dataset?.agySurface === "light";
    const accTriplet = String(document.documentElement?.style?.getPropertyValue("--agy-accent-rgb") || BASE_THEME?.accentRgb || "99, 102, 241").trim() || "99, 102, 241";
    for (let i = 0; i < depthParticles.length; i++) {
        const p = depthParticles[i];
        // Far plane follows background gently; near foreground plane glides in counter-phase for strong 3D depth
        const depthFactor = (0.42 - p.z) * 2.15;
        const dx = curPxX * depthFactor;
        const dy = curPxY * depthFactor;
        const px = ((p.bx + dx) % vw + vw) % vw;
        const py = ((p.by + dy) % vh + vh) % vh;
        ctx.beginPath();
        ctx.arc(px, py, p.radius, 0, Math.PI * 2);
        ctx.fillStyle = isLightSurface
            ? ("rgba(" + accTriplet + "," + (p.alpha * 0.88).toFixed(3) + ")")
            : ("rgba(255,255,255," + p.alpha.toFixed(3) + ")");
        ctx.fill();
    }
}

let fogNoiseTileCanvas = null;
let fogNoiseTileTheme = "";
function ensureFogNoiseTile(isLightSurface) {
    const themeKey = isLightSurface ? "light" : "dark";
    if (fogNoiseTileCanvas && fogNoiseTileTheme === themeKey) return fogNoiseTileCanvas;
    if (typeof document === "undefined" || typeof document.createElement !== "function") return null;
    try {
        const c = document.createElement("canvas");
        const tw = 256, th = 128;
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

function seedWeatherParticles(mode, intensity, vw, vh) {
    const { k, norm, curve } = getWeatherIntensityCurve(intensity);
    const bucketKey = mode + "|" + k.toFixed(2) + "|" + Math.round(vw / 80) + "x" + Math.round(vh / 80);
    if (weatherActiveModeKey === bucketKey && weatherParticles.length > 0) return;
    weatherActiveModeKey = bucketKey;
    weatherParticles = [];
    weatherSplashes = [];
    weatherLightningAlpha = 0;
    weatherNextLightningTs = Date.now() + (3800 - curve * 1600) + Math.random() * (5600 - curve * 2200);

    if (mode === "rain" || mode === "storm") {
        const isStorm = mode === "storm";
        // Honest 20% -> 100% progression: sparse thin drizzle at 20%, rich multi-plane downpour at 100%
        const minCount = isStorm ? 36 : 22;
        const maxCount = isStorm ? 360 : 270;
        const count = Math.round(minCount + curve * (maxCount - minCount));
        const speedMul = 0.70 + curve * 0.52;
        const alphaMul = 0.56 + curve * 0.86;
        const lenMul = 0.70 + curve * 0.65;
        const lwMul = 0.72 + curve * 0.62;
        for (let i = 0; i < count; i++) {
            const z = 0.28 + Math.random() * 0.88;
            weatherParticles.push({
                x: Math.random() * (vw + 240) - 120,
                y: Math.random() * vh,
                z,
                vx: (isStorm ? (-135 - curve * 155) : (-45 - curve * 65)) * z,
                vy: (isStorm ? 780 : 580) * z * speedMul,
                len: ((isStorm ? 15 : 11) + z * (isStorm ? 18 : 14)) * lenMul,
                lw: (0.55 + z * 0.72) * lwMul,
                alpha: Math.min(0.76, ((isStorm ? 0.19 : 0.14) + z * 0.26) * alphaMul),
            });
        }
    } else if (mode === "snow") {
        // 20%: ~18 delicate small flakes; 100%: ~235 multi-plane snowflakes including large foreground flakes
        const count = Math.round(18 + curve * 217);
        const sizeMul = 0.72 + curve * 0.66;
        const alphaMul = 0.58 + curve * 0.68;
        const speedMul = 0.68 + curve * 0.62;
        for (let i = 0; i < count; i++) {
            const z = 0.25 + Math.random() * 0.95;
            weatherParticles.push({
                x: Math.random() * vw,
                y: Math.random() * vh,
                z,
                r: (0.85 + z * 2.55) * sizeMul,
                vy: (18 + z * 42) * speedMul,
                driftX: (4 + curve * 26) * (0.4 + z * 0.6),
                phase: Math.random() * Math.PI * 2,
                freq: 0.7 + Math.random() * 1.2,
                amp: (10 + z * 22) * (0.65 + curve * 0.65),
                alpha: Math.min(0.88, (0.24 + z * 0.44) * alphaMul),
            });
        }
    } else if (mode === "wind") {
        // 20%: ~12 gentle slow wisps; 100%: ~140 brisk sweeping wind streams + dust motes
        const count = Math.round(12 + curve * 128);
        const speedMul = 0.58 + curve * 0.92;
        const alphaMul = 0.52 + curve * 0.92;
        const lenMul = 0.65 + curve * 0.85;
        for (let i = 0; i < count; i++) {
            const z = 0.30 + Math.random() * 0.85;
            weatherParticles.push({
                x: Math.random() * vw,
                y: Math.random() * vh,
                z,
                vx: (190 + z * 320) * speedMul,
                vy: (-12 + Math.random() * 30) * (0.6 + curve * 0.6),
                len: (34 + z * 76) * lenMul,
                lw: (0.75 + z * 0.85) * (0.75 + curve * 0.55),
                phase: Math.random() * Math.PI * 2,
                isMote: i % 4 === 0,
                alpha: Math.min(0.56, (0.10 + z * 0.22) * alphaMul),
            });
        }
    } else if (mode === "fog") {
        // Atmospheric full-width rolling mist strata (ZERO crawling ovals!)
        const bandCount = Math.round(3 + norm * 3); // 3 layers at 20% -> 6 dense overlapping strata at 100%
        for (let i = 0; i < bandCount; i++) {
            const frac = bandCount > 1 ? i / (bandCount - 1) : 0.5;
            const z = 0.28 + frac * 0.72;
            const dir = i % 2 === 0 ? 1 : -1;
            weatherParticles.push({
                z,
                yCenterFrac: 0.24 + frac * 0.68,
                thicknessFrac: 0.30 + (1 - frac * 0.35) * 0.26,
                phase: i * 1.47 + Math.random() * 1.5,
                phase2: i * 2.31 + Math.random() * 1.5,
                speed: dir * (0.09 + z * 0.16) * (0.55 + curve * 0.85),
                driftPx: Math.random() * 256,
                driftSpeed: dir * (9 + z * 18) * (0.5 + curve * 0.85),
                waveAmp: (18 + z * 34) * (0.55 + curve * 0.75),
                freq1: 1.0 + (i % 3) * 0.45,
                freq2: 2.1 + (i % 2) * 0.75,
                alphaBase: (0.032 + curve * 0.145) * (0.72 + frac * 0.42),
            });
        }
    }
}

function drawWeatherFrame(dtSec) {
    const mode = getEffectiveWeatherMode();
    if (!isWeatherActive()) {
        if (weatherCanvas) weatherCanvas.style.display = "none";
        clearFxCanvas(weatherCanvas);
        return;
    }
    if (weatherCanvas && weatherCanvas.style.display === "none") weatherCanvas.style.display = "";
    const info = ensureFxCanvasSize(weatherCanvas);
    if (!info) return;
    const { ctx, vw, vh } = info;
    const intensity = Math.max(0.2, Math.min(1.0, Number(state.weatherIntensity ?? 0.7) || 0.7));
    const { curve } = getWeatherIntensityCurve(intensity);
    seedWeatherParticles(mode, intensity, vw, vh);
    ctx.clearRect(0, 0, vw, vh);

    const isLightSurface = document.documentElement?.dataset?.agySurface === "light";
    const parallaxOn = isParallaxActive();
    const now = Date.now();

    if (mode === "rain" || mode === "storm") {
        const strokeRgb = isLightSurface ? "70, 108, 160" : "204, 228, 255";
        const maxSplashes = Math.round(6 + curve * (mode === "storm" ? 48 : 34));
        const splashChance = 0.08 + curve * 0.28;
        ctx.lineCap = "round";
        for (let i = 0; i < weatherParticles.length; i++) {
            const p = weatherParticles[i];
            p.x += p.vx * dtSec;
            p.y += p.vy * dtSec;
            if (p.y > vh + 28 || p.x < -160) {
                if (p.y > vh - 6 && weatherSplashes.length < maxSplashes && Math.random() < splashChance) {
                    weatherSplashes.push({
                        x: Math.max(0, Math.min(vw, p.x)),
                        y: vh - 4 - Math.random() * 14,
                        r: 1,
                        maxR: (4.5 + curve * 5.5) + Math.random() * 5,
                        alpha: p.alpha * 0.85,
                    });
                }
                p.x = Math.random() * (vw + 240) - 40;
                p.y = -24 - Math.random() * 50;
            }
            const pxOff = parallaxOn ? (0.45 - p.z) * curPxX * 1.1 : 0;
            const pyOff = parallaxOn ? (0.45 - p.z) * curPxY * 0.7 : 0;
            const rx = p.x + pxOff;
            const ry = p.y + pyOff;
            const norm = Math.hypot(p.vx, p.vy) || 1;
            const dx = (p.vx / norm) * p.len;
            const dy = (p.vy / norm) * p.len;
            ctx.beginPath();
            ctx.lineWidth = p.lw;
            ctx.strokeStyle = "rgba(" + strokeRgb + "," + p.alpha.toFixed(3) + ")";
            ctx.moveTo(rx, ry);
            ctx.lineTo(rx + dx, ry + dy);
            ctx.stroke();
        }
        for (let s = weatherSplashes.length - 1; s >= 0; s--) {
            const sp = weatherSplashes[s];
            sp.r += (20 + curve * 14) * dtSec;
            sp.alpha -= 1.75 * dtSec;
            if (sp.alpha <= 0.01 || sp.r >= sp.maxR) {
                weatherSplashes.splice(s, 1);
                continue;
            }
            ctx.beginPath();
            ctx.ellipse(sp.x, sp.y, sp.r, sp.r * 0.34, 0, 0, Math.PI * 2);
            ctx.lineWidth = 0.85;
            ctx.strokeStyle = "rgba(" + strokeRgb + "," + sp.alpha.toFixed(3) + ")";
            ctx.stroke();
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
        for (let i = 0; i < weatherParticles.length; i++) {
            const p = weatherParticles[i];
            p.phase += p.freq * dtSec;
            p.y += p.vy * dtSec;
            p.x += (Math.sin(p.phase) * p.amp + p.driftX) * dtSec;
            if (p.y > vh + 14) {
                p.y = -14;
                p.x = Math.random() * vw;
            }
            if (p.x < -16) p.x += vw + 32;
            if (p.x > vw + 16) p.x -= vw + 32;
            const pxOff = parallaxOn ? (0.45 - p.z) * curPxX * 1.35 : 0;
            const pyOff = parallaxOn ? (0.45 - p.z) * curPxY * 1.15 : 0;
            const sx = ((p.x + pxOff) % (vw + 32) + (vw + 32)) % (vw + 32) - 16;
            const sy = p.y + pyOff;
            ctx.beginPath();
            ctx.arc(sx, sy, p.r, 0, Math.PI * 2);
            ctx.fillStyle = "rgba(" + fillRgb + "," + p.alpha.toFixed(3) + ")";
            ctx.fill();
        }
    } else if (mode === "wind") {
        const strokeRgb = isLightSurface ? "88, 114, 146" : "224, 236, 250";
        ctx.lineCap = "round";
        for (let i = 0; i < weatherParticles.length; i++) {
            const p = weatherParticles[i];
            p.phase += dtSec * (2.0 + curve * 1.6);
            p.x += p.vx * dtSec;
            p.y += (p.vy + Math.sin(p.phase) * (14 + curve * 16)) * dtSec;
            if (p.x > vw + p.len + 24) {
                p.x = -p.len - Math.random() * 60;
                p.y = Math.random() * vh;
            }
            if (p.y < -24) p.y += vh + 48;
            if (p.y > vh + 24) p.y -= vh + 48;
            const pxOff = parallaxOn ? (0.45 - p.z) * curPxX * 1.25 : 0;
            const pyOff = parallaxOn ? (0.45 - p.z) * curPxY * 0.95 : 0;
            const wx = p.x + pxOff;
            const wy = p.y + pyOff;
            if (p.isMote) {
                ctx.beginPath();
                ctx.arc(wx, wy, 1.4 + curve * 1.4, 0, Math.PI * 2);
                ctx.fillStyle = "rgba(" + strokeRgb + "," + Math.min(0.75, p.alpha * 1.45).toFixed(3) + ")";
                ctx.fill();
            } else {
                ctx.beginPath();
                ctx.lineWidth = p.lw;
                ctx.strokeStyle = "rgba(" + strokeRgb + "," + p.alpha.toFixed(3) + ")";
                ctx.moveTo(wx, wy);
                ctx.quadraticCurveTo(wx + p.len * 0.5, wy + Math.sin(p.phase) * (6 + curve * 8), wx + p.len, wy + 3);
                ctx.stroke();
            }
        }
    } else if (mode === "fog") {
        // Multi-layer full-viewport atmospheric mist strata + vertical veil + seamless noise sheet (zero ovals!)
        const fogRgb = isLightSurface ? "204, 216, 232" : "186, 206, 228";
        const baseVeilAlpha = 0.032 + curve * 0.245;

        // 1. Atmospheric full-screen vertical horizon mist veil
        if (typeof ctx.createLinearGradient === "function") {
            const veilGrad = ctx.createLinearGradient(0, vh, 0, 0);
            veilGrad.addColorStop(0, "rgba(" + fogRgb + "," + (baseVeilAlpha * 1.15).toFixed(3) + ")");
            veilGrad.addColorStop(0.42, "rgba(" + fogRgb + "," + (baseVeilAlpha * 0.68).toFixed(3) + ")");
            veilGrad.addColorStop(0.78, "rgba(" + fogRgb + "," + (baseVeilAlpha * 0.24).toFixed(3) + ")");
            veilGrad.addColorStop(1, "rgba(" + fogRgb + ",0)");
            ctx.fillStyle = veilGrad;
            ctx.fillRect(0, 0, vw, vh);
        } else {
            ctx.fillStyle = "rgba(" + fogRgb + "," + (baseVeilAlpha * 0.65).toFixed(3) + ")";
            ctx.fillRect(0, 0, vw, vh);
        }

        // 2. Full-width multi-harmonic billowing mist ribbons drifting across distinct depth planes
        const steps = 16;
        const stepX = (vw + 160) / steps;
        for (let i = 0; i < weatherParticles.length; i++) {
            const b = weatherParticles[i];
            b.phase += b.speed * dtSec;
            b.phase2 -= b.speed * 0.62 * dtSec;
            b.driftPx += b.driftSpeed * dtSec;

            const pyOff = parallaxOn ? (0.45 - b.z) * curPxY * 1.05 : 0;
            const pxShift = parallaxOn ? (0.45 - b.z) * curPxX * 0.008 : 0;
            const bandH = vh * b.thicknessFrac;
            const centerY = vh * b.yCenterFrac + pyOff;
            const topY = centerY - bandH * 0.55;
            const botY = Math.min(vh + 40, centerY + bandH * 0.72);

            if (typeof ctx.createLinearGradient === "function" && typeof ctx.lineTo === "function") {
                const bandGrad = ctx.createLinearGradient(0, topY - b.waveAmp, 0, botY);
                bandGrad.addColorStop(0, "rgba(" + fogRgb + ",0)");
                bandGrad.addColorStop(0.36, "rgba(" + fogRgb + "," + b.alphaBase.toFixed(3) + ")");
                bandGrad.addColorStop(0.72, "rgba(" + fogRgb + "," + (b.alphaBase * 0.75).toFixed(3) + ")");
                bandGrad.addColorStop(1, "rgba(" + fogRgb + ",0)");

                ctx.beginPath();
                for (let s = 0; s <= steps; s++) {
                    const sx = -80 + s * stepX;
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
                ctx.fillStyle = bandGrad;
                ctx.fill();
            } else {
                ctx.fillStyle = "rgba(" + fogRgb + "," + b.alphaBase.toFixed(3) + ")";
                ctx.fillRect(0, Math.max(0, topY), vw, Math.max(24, botY - topY));
            }
        }

        // 3. Soft seamlessly-tiled organic mist sheet overlay (when offscreen canvas is supported)
        const fogTile = ensureFogNoiseTile(isLightSurface);
        if (fogTile && typeof ctx.drawImage === "function" && weatherParticles.length > 0) {
            const tileW = Math.max(420, Math.round(vw * 0.68));
            const tileH = Math.round(vh * 0.85);
            const prevAlpha = ctx.globalAlpha;
            for (let t = 0; t < Math.min(2, weatherParticles.length); t++) {
                const b = weatherParticles[t];
                const ox = parallaxOn ? (0.45 - b.z) * curPxX * 1.15 : 0;
                const oy = parallaxOn ? (0.45 - b.z) * curPxY * 0.65 : 0;
                const scrollX = (((b.driftPx * 1.8 + ox) % tileW) + tileW) % tileW;
                ctx.globalAlpha = Math.min(0.45, 0.06 + curve * 0.26);
                const drawY = Math.round(vh * (0.16 + t * 0.14) + oy);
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
    if (fxRafId === null) return;
    if (fxRafIsTimer) {
        try { clearTimeout(fxRafId); } catch {}
    } else if (typeof cancelAnimationFrame === "function") {
        try { cancelAnimationFrame(fxRafId); } catch {}
    }
    fxRafId = null;
    fxRafIsTimer = false;
}

function scheduleFxFrame() {
    if (fxRafId !== null || !shouldContinueFxLoop()) return;
    if (typeof requestAnimationFrame === "function" && !fxSyncRafDetected) {
        if (fxRafDepth > 0) {
            fxSyncRafDetected = true;
            return;
        }
        let ranSync = false;
        const prevDepth = fxRafDepth;
        fxRafDepth++;
        const handle = requestAnimationFrame(() => {
            ranSync = true;
            fxRafId = null;
            fxRafIsTimer = false;
            runFxTick();
        });
        fxRafDepth = prevDepth;
        if (!ranSync) {
            fxRafId = handle;
            fxRafIsTimer = false;
        }
    } else if (typeof setTimeout === "function") {
        fxRafIsTimer = true;
        fxRafId = setTimeout(() => {
            fxRafId = null;
            fxRafIsTimer = false;
            runFxTick();
        }, 16);
    }
}

function runFxTick() {
    const now = Date.now();
    const dtSec = fxLastFrameTs > 0 ? Math.min(0.05, Math.max(0.004, (now - fxLastFrameTs) / 1000)) : 0.016;
    fxLastFrameTs = now;

    if (isParallaxActive()) {
        const maxPx = getParallaxMaxShiftPx();
        const targetPxX = -targetNormX * maxPx;
        const targetPxY = -targetNormY * maxPx * 0.78;
        if (Math.abs(targetPxX - curPxX) < 0.08 && Math.abs(targetPxY - curPxY) < 0.08) {
            curPxX = targetPxX;
            curPxY = targetPxY;
            parallaxSettled = true;
        } else {
            curPxX += (targetPxX - curPxX) * 0.16;
            curPxY += (targetPxY - curPxY) * 0.16;
            parallaxSettled = false;
        }
        const { rotX, rotY } = getParallaxTiltDeg(curPxX, curPxY);
        applyParallaxLayerVars(curPxX, curPxY, computeParallaxOverscanScale(), rotX, rotY);
        drawDepthParticlesFrame();
    } else {
        syncParallaxTransformOnly();
        drawDepthParticlesFrame();
    }

    drawWeatherFrame(dtSec);

    if (!fxSyncRafDetected && shouldContinueFxLoop()) {
        scheduleFxFrame();
    }
}

function syncParallaxAndWeatherRuntime(redrawStatic = false) {
    if (!fxRuntimeInitialized) return;
    if (typeof syncShaderRuntime === "function") syncShaderRuntime();
    const parallaxActive = isParallaxActive();
    const weatherActive = isWeatherActive();
    setRootFlag(document.documentElement, "agyParallax", parallaxActive ? "1" : null);
    syncParallaxTransformOnly();
    if (!parallaxActive) {
        if (parallaxCanvas) parallaxCanvas.style.display = "none";
        clearFxCanvas(parallaxCanvas);
    } else if (redrawStatic || parallaxSettled) {
        drawDepthParticlesFrame();
    }
    if (!weatherActive) {
        if (weatherCanvas) weatherCanvas.style.display = "none";
        clearFxCanvas(weatherCanvas);
        weatherActiveModeKey = "";
    } else if (redrawStatic) {
        drawWeatherFrame(0.016);
    }
    updateWeatherAudioState();
    if (!shouldContinueFxLoop()) {
        cancelFxFrame();
        fxLastFrameTs = 0;
    } else {
        if (weatherActive) fxSyncRafDetected = false;
        scheduleFxFrame();
    }
}

function setFxViewportState(opts = {}) {
    const nextTabVisible = typeof opts.tabVisible === "boolean" ? opts.tabVisible : fxTabVisible;
    const nextWinFocused = typeof opts.windowFocused === "boolean" ? opts.windowFocused : fxWindowFocused;
    const stateChanged = nextTabVisible !== fxTabVisible || nextWinFocused !== fxWindowFocused;
    const canFlushHidden = pendingHiddenDomSync && nextTabVisible && !(typeof document !== "undefined" && document.hidden);
    if (!stateChanged && !canFlushHidden) return;
    fxTabVisible = nextTabVisible;
    fxWindowFocused = nextWinFocused;
    setRootFlag(document.documentElement, "agyTabHidden", nextTabVisible ? null : "1");
    if (!fxWindowFocused || !fxTabVisible) {
        targetNormX = 0;
        targetNormY = 0;
    } else if (canFlushHidden) {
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
    syncParallaxAndWeatherRuntime(true);
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("agy-host-focus", (e) => {
        setFxViewportState({ windowFocused: Boolean(e && e.detail && e.detail.focused) });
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
    window.addEventListener("pointermove", (e) => {
        if (e && resolveBgModeLocal() === "shader") {
            const { vw, vh } = getViewportSizePx();
            shaderMouseX = Math.max(0, Math.min(1, (Number(e.clientX) || 0) / vw));
            shaderMouseY = Math.max(0, Math.min(1, 1 - (Number(e.clientY) || 0) / vh));
            if (ideShaderEngine) ideShaderEngine.setUniformState({ mouseX: shaderMouseX, mouseY: shaderMouseY });
        }
        if (!isParallaxActive() || !e) return;
        const { vw, vh } = getViewportSizePx();
        const nx = Math.max(-1, Math.min(1, ((Number(e.clientX) || 0) / vw - 0.5) * 2));
        const ny = Math.max(-1, Math.min(1, ((Number(e.clientY) || 0) / vh - 0.5) * 2));
        if (Math.abs(nx - targetNormX) > 0.008 || Math.abs(ny - targetNormY) > 0.008) {
            targetNormX = nx;
            targetNormY = ny;
            parallaxSettled = false;
            fxSyncRafDetected = false;
            scheduleFxFrame();
        }
    }, { passive: true });
    window.addEventListener("mouseleave", () => {
        if (!isParallaxActive()) return;
        targetNormX = 0;
        targetNormY = 0;
        parallaxSettled = false;
        scheduleFxFrame();
    }, { passive: true });
    window.addEventListener("pointerdown", () => {
        if (shouldPlayWeatherAudio() && weatherAudioState.ctx && weatherAudioState.ctx.state === "suspended") {
            weatherAudioState.ctx.resume().catch(() => {});
        }
    }, { passive: true });
    window.addEventListener("resize", () => {
        const now = Date.now();
        if (now - lastResizeTs < 80) return;
        lastResizeTs = now;
        if (isParallaxActive() || isWeatherActive()) {
            syncParallaxAndWeatherRuntime(true);
        }
    }, { passive: true });
    window.addEventListener("pagehide", () => {
        cancelFxFrame();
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
        document.addEventListener("visibilitychange", () => syncShaderRuntime());
    }
}

if (typeof setInterval === "function") {
    weatherAutoSyncTimer = setInterval(() => {
        if (state.weatherMode !== "auto") return;
        const city = typeof state.weatherCity === "string" ? state.weatherCity.trim() : "";
        if (!city) return;
        if (Date.now() - lastWeatherFetchTs >= WEATHER_AUTO_REFRESH_MS || lastWeatherFetchCity !== city) {
            refreshLiveWeather(false);
        }
    }, 60 * 1000);
}

fxRuntimeInitialized = true;
syncParallaxAndWeatherRuntime(true);
syncShaderRuntime();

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
            const maxPx = getParallaxMaxShiftPx();
            curPxX = -targetNormX * maxPx;
            curPxY = -targetNormY * maxPx * 0.78;
            const { rotX, rotY } = getParallaxTiltDeg(curPxX, curPxY);
            applyParallaxLayerVars(curPxX, curPxY, computeParallaxOverscanScale(), rotX, rotY);
            drawDepthParticlesFrame();
            parallaxSettled = true;
        } else {
            syncParallaxTransformOnly();
        }
    },
    getFxRuntimeSnapshot: () => ({
        parallaxActive: isParallaxActive(),
        parallaxX: Number(curPxX.toFixed(2)),
        parallaxY: Number(curPxY.toFixed(2)),
        parallaxMaxShiftPx: Number(getParallaxMaxShiftPx().toFixed(2)),
        mediaScale: Number(lastMediaScaleStr || 1),
        weatherActive: isWeatherActive(),
        weatherMode: state.weatherMode,
        effectiveWeatherMode: getEffectiveWeatherMode(),
        weatherParticleCount: weatherParticles.length,
        liveWeatherEffect,
        liveWeatherMeta,
        weatherSoundPlaying: shouldPlayWeatherAudio(),
        rafScheduled: fxRafId !== null,
        parallaxCanvasVisible: parallaxCanvas ? parallaxCanvas.style.display !== "none" : false,
        weatherCanvasVisible: weatherCanvas ? weatherCanvas.style.display !== "none" : false,
    }),
    getState: () => ({ ...state }),
    setState: (patch) => {
        hydrateFromObject(patch);
        const pal = applyVisualVars();
        if (typeof syncControlsFromState === "function") syncControlsFromState({ force: true });
        return pal;
    },
};
