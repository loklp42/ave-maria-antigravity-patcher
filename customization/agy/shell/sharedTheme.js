// Shared shell theme, privacy, avatar and SVG helpers (browser runtime)
const __boot = (typeof window !== "undefined" && window.__AGY_SHELL_BOOT__) || globalThis.__AGY_SHELL_BOOT__ || {};
const BASE_URL = __boot.baseUrl || "";
const API_TOKEN = String(__boot.apiToken || "");
const {
    parseRgb,
    relativeLuminance,
    contrastRatio,
    blendRgbOver,
    rgbToHex,
    getAccessibleTextPalette,
    ensureReadableAccentOnSurface,
    normalizeAdaptiveAccent,
    getAdaptiveThemeTokens,
    getContrastBoost,
    computeSurfaceLayers,
    computeEffectiveScrimOpacity,
    ensureReadableSyntaxColor,
    buildUiDesignTokens,
    getShaderPresetById,
    createWebglShaderEngine,
} = (typeof window !== "undefined" && window.__AgyContrast) || globalThis.__AgyContrast || {};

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

const FONT_MAP = {
    system: "'Segoe UI Variable', 'Segoe UI', system-ui, sans-serif",
    inter: "'Inter', 'Segoe UI Variable', system-ui, sans-serif",
    jetbrains: "'JetBrains Mono', 'Cascadia Code', Consolas, monospace",
    cascadia: "'Cascadia Code', Consolas, monospace",
    georgia: "Georgia, 'Times New Roman', serif",
    segoe: "'Segoe UI', Tahoma, sans-serif",
};

const themeState = {
    lang: "ru",
    themeMode: "dark",
    uiContrast: "default",
    useCustomBg: false,
    customBgHex: "#0c0e14",
    useCustomText: false,
    customTextHex: "#f8fafc",
    darkUseCustomBg: false,
    darkCustomBgHex: "#0c0e14",
    darkUseCustomText: false,
    darkCustomTextHex: "#f8fafc",
    darkCustomAccentHex: "#60a5fa",
    lightUseCustomBg: false,
    lightCustomBgHex: "#fafbfe",
    lightUseCustomText: false,
    lightCustomTextHex: "#111827",
    lightCustomAccentHex: "#2563eb",
    accentRgb: "96, 165, 250",
    tintRgb: "12, 14, 20",
    customAccentHex: "#60a5fa",
    adaptiveAccent: true,
    autoContrast: true,
    lumaBoost: 0,
    wallpaperBrightLuma: null,
    wallpaperDarkLuma: null,
    panelAlpha: 0.68,
    panelBlurPx: 20,
    dim: 0.36,
    videoBlur: 0,
    videoSat: 1.0,
    videoContrast: 1.0,
    videoFit: "cover",
    playbackRate: 1.0,
    fontSizePx: 14,
    radiusPx: 10,
    uiFontChoice: "system",
    reduceBackdropBlur: false,
    reduceMotion: false,
    pauseVideoOnBlur: true,
    privacyMode: false,
    privacyRevealMode: "modifier",
    privacyHideStyle: "blur",
    privacyHidePaths: true,
    currentId: "",
    currentIndex: 0,
    mediaFilter: "all",
    hideMature: false,
    hideLowRes: false,
    staticWallpaperMode: false,
    bgMode: "wallpaper",
    wallpaperEnabled: true,
    shaderPresetId: "liquid-chrome",
    shaderCustomCode: "",
    shaderSpeed: 1.0,
    shaderScale: 1.0,
    shaderReactivity: 0.75,
    parallaxEnabled: false,
    parallaxStrength: 1.0,
    weatherMode: "off",
    weatherIntensity: 0.7,
    hiddenIds: [],
};

const EMAIL_MASK_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+(?:\.[A-Za-z]{2,}|(?:\.[A-Za-z]?)?(?:\.\.\.|…))/g;
const WIN_PATH_MASK_RE = /[A-Za-z]:[/\\]+Users[/\\]+[^\\/\s,;:"'<>|]+(?: [^\s\\/"'<>|:*?]+){0,2}(?=[/\\])|[A-Za-z]:[/\\]+Users[/\\]+[^\\/\s,;:"'<>|]+/gi;
const UNIX_PATH_MASK_RE = /\/(?:home|Users)\/[^/\s,;:"'<>|]+/g;
const WIN_PATH_TEST_RE = /[A-Za-z]:[/\\]+Users[/\\]+[^\\/\s,;:"'<>|]+/i;
const UNIX_PATH_TEST_RE = /\/(?:home|Users)\/[^/\s,;:"'<>|]+/;
let shellKnownDisplayNames = [];

function setShellKnownDisplayNames(accounts) {
    const out = [];
    const seen = new Set();
    if (Array.isArray(accounts)) {
        for (const a of accounts) {
            for (const raw of [a?.displayName, a?.customLabel]) {
                const nm = String(raw || "").trim();
                if (nm.length < 3 || nm.length > 80) continue;
                const low = nm.toLowerCase();
                if (low === "основной аккаунт" || low === "primary account" || low === "новый аккаунт" || low === "new account" || low === "новый профиль" || low === "new profile") continue;
                if (!seen.has(low)) {
                    seen.add(low);
                    out.push(nm);
                }
            }
        }
    }
    out.sort((a, b) => b.length - a.length);
    shellKnownDisplayNames = out;
}

function maskEmailString(email) {
    const s = String(email || "");
    const at = s.indexOf("@");
    if (at === -1) return "••••";
    const local = s.slice(0, at);
    const domain = s.slice(at + 1);
    const dot = domain.lastIndexOf(".");
    const tld = dot > 0 && !domain.endsWith("...") && !domain.endsWith("…") ? domain.slice(dot) : "";
    const prefix = local.length > 1 ? local[0] : "•";
    return prefix + "••••@••••" + tld;
}

function maskDisplayNameString(name) {
    const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return "••••";
    return parts.map((w) => (w.length > 0 ? w[0] + "••••" : "••••")).join(" ");
}

function maskSensitiveString(str, maskPaths = themeState.privacyHidePaths, extraNames = shellKnownDisplayNames) {
    let out = String(str || "");
    if (out.indexOf("@") !== -1) {
        out = out.replace(EMAIL_MASK_RE, (m) => maskEmailString(m));
    }
    if (maskPaths) {
        out = out
            .replace(WIN_PATH_MASK_RE, "~")
            .replace(UNIX_PATH_MASK_RE, "~");
    }
    if (Array.isArray(extraNames) && extraNames.length > 0) {
        for (let i = 0; i < extraNames.length; i++) {
            const nm = extraNames[i];
            const escRe = nm.replace(/[.*+?^$()|[\]\\]/g, "\\$&");
            const maskedNm = maskDisplayNameString(nm);
            try {
                out = out.replace(new RegExp("(?<![\\p{L}\\p{N}_])" + escRe + "(?![\\p{L}\\p{N}_])", "giu"), maskedNm);
            } catch {
                out = out.replace(new RegExp(escRe, "gi"), maskedNm);
            }
        }
    }
    return out;
}

function isAccountTitlePrivate(acc, title) {
    const t = String(title || "").trim();
    if (!t) return false;
    if (t.includes("@")) return true;
    const disp = String(acc?.displayName || "").trim();
    const cust = String(acc?.customLabel || "").trim();
    if (cust && t.toLowerCase().includes(cust.toLowerCase())) return true;
    if (disp && !cust) return true;
    if (disp && t.toLowerCase().includes(disp.toLowerCase())) return true;
    if (themeState.privacyHidePaths && (WIN_PATH_TEST_RE.test(t) || UNIX_PATH_TEST_RE.test(t))) return true;
    return false;
}

function formatPrivacyValue(raw, isEmailField = false, isPrivateNameField = false) {
    const str = String(raw || "");
    if (!themeState.privacyMode) return str;
    if (themeState.privacyHideStyle !== "mask") return str;
    let out = maskSensitiveString(str, themeState.privacyHidePaths);
    if (isEmailField && out === str && str.includes("@")) {
        out = maskEmailString(str);
    } else if (isPrivateNameField && out === str && str.trim()) {
        out = maskDisplayNameString(str);
    }
    return out;
}

function getSafePrivacyTip(raw) {
    const str = String(raw || "");
    if (!themeState.privacyMode) return str;
    return maskSensitiveString(str, themeState.privacyHidePaths);
}

function syncModHeld(held) {
    const root = document.documentElement;
    if (!root || !root.dataset) return;
    const active = Boolean(held && themeState.privacyMode && themeState.privacyRevealMode === "modifier");
    root.dataset.agyModHeld = active ? "1" : "0";
}
if (typeof window.addEventListener === "function") {
    const onKeyMod = (e) => syncModHeld(Boolean(e && (e.altKey || e.ctrlKey || e.key === "Alt" || e.key === "Control")));
    const onKeyUpMod = (e) => syncModHeld(Boolean(e && (e.altKey || e.ctrlKey)));
    const onPtrMod = (e) => {
        if (!themeState.privacyMode || themeState.privacyRevealMode !== "modifier") return;
        syncModHeld(Boolean(e && (e.altKey || e.ctrlKey)));
    };
    window.addEventListener("keydown", onKeyMod, true);
    window.addEventListener("keyup", onKeyUpMod, true);
    window.addEventListener("pointermove", onPtrMod, { capture: true, passive: true });
    window.addEventListener("mousemove", onPtrMod, { capture: true, passive: true });
    window.addEventListener("agy-mod-held", (e) => {
        if (e && e.detail && e.detail.source === "host") {
            window.__agyHostModSync = true;
        }
        syncModHeld(Boolean(e && e.detail && e.detail.held));
    });
    let shellHostFocused = typeof window !== "undefined" && window.__agyHostFocusSync ? (window.__agyHostWindowFocused !== false) : true;
    const syncShellBlurAttr = (focused) => {
        shellHostFocused = Boolean(focused);
        if (typeof document !== "undefined" && document.documentElement && document.documentElement.dataset) {
            const val = shellHostFocused ? "0" : "1";
            if (typeof shellDataCache !== "undefined") setShellData(document.documentElement.dataset, "agyWindowBlurred", val);
            else document.documentElement.dataset.agyWindowBlurred = val;
        }
    };
    window.__agySyncShellBlurAttr = syncShellBlurAttr;
    if (typeof document !== "undefined" && document.documentElement && document.documentElement.dataset) {
        document.documentElement.dataset.agyWindowBlurred = shellHostFocused ? "0" : "1";
    }
    window.addEventListener("agy-host-focus", (e) => {
        const focused = Boolean(e && e.detail && e.detail.focused);
        if (e && e.detail && e.detail.source === "host") {
            window.__agyHostFocusSync = true;
            window.__agyHostWindowFocused = focused;
        }
        syncShellBlurAttr(focused);
        if (!focused) syncModHeld(false);
    });
    window.addEventListener("blur", () => {
        if (!window.__agyHostModSync || window.__agyHostWindowFocused !== true) syncModHeld(false);
        if (!window.__agyHostFocusSync) syncShellBlurAttr(false);
    });
    window.addEventListener("focus", () => {
        if (!window.__agyHostFocusSync) syncShellBlurAttr(true);
    });
    if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
        document.addEventListener("visibilitychange", () => {
            if (document.hidden) syncModHeld(false);
        });
    }
}

const sysDarkMq = typeof window.matchMedia === "function" ? window.matchMedia("(prefers-color-scheme: dark)") : null;
function resolveShellThemeMode() {
    if (themeState.themeMode === "light") return "light";
    if (themeState.themeMode === "dark") return "dark";
    return (sysDarkMq && typeof sysDarkMq.matches === "boolean") ? (sysDarkMq.matches ? "dark" : "light") : "dark";
}

function hexToRgbStr(hex, fallback = "96, 165, 250") {
    const clean = String(hex || "").replace("#", "").trim();
    if (!/^[0-9a-fA-F]{6}$/.test(clean)) return fallback;
    return parseInt(clean.slice(0, 2), 16) + ", " + parseInt(clean.slice(2, 4), 16) + ", " + parseInt(clean.slice(4, 6), 16);
}

function registerShellCustomFonts(fonts) {
    if (!Array.isArray(fonts)) return;
    const css = fonts.map((f) => {
        if (!f || !f.family || !f.urlPath) return "";
        const url = withToken(BASE_URL + f.urlPath);
        const safeFam = String(f.family).replace(/["\\]/g, "");
        const fmt = String(f.format || "truetype").replace(/[^a-z0-9-]/gi, "");
        return '@font-face{font-family:"' + safeFam + '";src:url("' + url + '") format("' + fmt + '");font-weight:100 900;font-style:normal;font-display:swap;}';
    }).filter(Boolean).join("\n");
    let el = document.getElementById("agy-shell-custom-fonts");
    if (!el) {
        el = document.createElement("style");
        el.id = "agy-shell-custom-fonts";
        (document.head || document.documentElement).appendChild(el);
    }
    el.textContent = css;
}

function hydrateTheme(cfg, extras) {
    if (cfg && typeof cfg === "object") {
        if (cfg.lang === "en" || cfg.lang === "ru") themeState.lang = cfg.lang;
        if (cfg.themeMode === "dark" || cfg.themeMode === "light" || cfg.themeMode === "system") themeState.themeMode = cfg.themeMode;
        if (cfg.uiContrast === "default" || cfg.uiContrast === "high") themeState.uiContrast = cfg.uiContrast;
        for (const bk of ["darkUseCustomBg", "darkUseCustomText", "lightUseCustomBg", "lightUseCustomText", "reduceBackdropBlur", "reduceMotion", "pauseVideoOnBlur", "adaptiveAccent", "autoContrast", "privacyMode", "privacyHidePaths"]) {
            if (typeof cfg[bk] === "boolean") themeState[bk] = cfg[bk];
        }
        if (cfg.privacyRevealMode === "never" || cfg.privacyRevealMode === "modifier" || cfg.privacyRevealMode === "hover") {
            themeState.privacyRevealMode = cfg.privacyRevealMode;
        }
        if (cfg.privacyHideStyle === "blur" || cfg.privacyHideStyle === "mask") {
            themeState.privacyHideStyle = cfg.privacyHideStyle;
        }
        for (const hk of ["darkCustomBgHex", "darkCustomTextHex", "darkCustomAccentHex", "lightCustomBgHex", "lightCustomTextHex", "lightCustomAccentHex"]) {
            if (typeof cfg[hk] === "string" && /^#[0-9a-fA-F]{6}$/.test(cfg[hk])) themeState[hk] = cfg[hk].toLowerCase();
        }
        const effModeForLegacy = resolveShellThemeMode();
        if (typeof cfg.useCustomBg === "boolean") {
            themeState.useCustomBg = cfg.useCustomBg;
            if (typeof cfg.darkUseCustomBg !== "boolean" && typeof cfg.lightUseCustomBg !== "boolean") {
                if (effModeForLegacy === "light") themeState.lightUseCustomBg = cfg.useCustomBg;
                else themeState.darkUseCustomBg = cfg.useCustomBg;
            }
        }
        if (typeof cfg.customBgHex === "string" && /^#[0-9a-fA-F]{6}$/.test(cfg.customBgHex)) {
            themeState.customBgHex = cfg.customBgHex.toLowerCase();
            if (!cfg.darkCustomBgHex && !cfg.lightCustomBgHex) {
                if (effModeForLegacy === "light") themeState.lightCustomBgHex = themeState.customBgHex;
                else themeState.darkCustomBgHex = themeState.customBgHex;
            }
        }
        if (typeof cfg.useCustomText === "boolean") {
            themeState.useCustomText = cfg.useCustomText;
            if (typeof cfg.darkUseCustomText !== "boolean" && typeof cfg.lightUseCustomText !== "boolean") {
                if (effModeForLegacy === "light") themeState.lightUseCustomText = cfg.useCustomText;
                else themeState.darkUseCustomText = cfg.useCustomText;
            }
        }
        if (typeof cfg.customTextHex === "string" && /^#[0-9a-fA-F]{6}$/.test(cfg.customTextHex)) {
            themeState.customTextHex = cfg.customTextHex.toLowerCase();
            if (!cfg.darkCustomTextHex && !cfg.lightCustomTextHex) {
                if (effModeForLegacy === "light") themeState.lightCustomTextHex = themeState.customTextHex;
                else themeState.darkCustomTextHex = themeState.customTextHex;
            }
        }
        if (typeof cfg.customAccentHex === "string" && /^#[0-9a-fA-F]{6}$/.test(cfg.customAccentHex)) {
            themeState.customAccentHex = cfg.customAccentHex.toLowerCase();
            if (!cfg.darkCustomAccentHex && !cfg.lightCustomAccentHex) {
                if (effModeForLegacy === "light") themeState.lightCustomAccentHex = themeState.customAccentHex;
                else themeState.darkCustomAccentHex = themeState.customAccentHex;
            }
        }
        if (typeof cfg.accentRgb === "string" && cfg.accentRgb) themeState.accentRgb = cfg.accentRgb;
        if (typeof cfg.tintRgb === "string" && cfg.tintRgb) themeState.tintRgb = cfg.tintRgb;
        if (Number.isFinite(Number(cfg.panelAlpha))) themeState.panelAlpha = Math.max(0, Math.min(1, Number(cfg.panelAlpha)));
        if (Number.isFinite(Number(cfg.panelBlurPx))) themeState.panelBlurPx = Math.max(0, Math.min(32, Math.round(Number(cfg.panelBlurPx))));
        if (Number.isFinite(Number(cfg.lumaBoost))) themeState.lumaBoost = Math.max(0, Math.min(0.92, Number(cfg.lumaBoost)));
        if (Number.isFinite(Number(cfg.dim))) themeState.dim = Math.max(0, Math.min(0.92, Number(cfg.dim)));
        if (Number.isFinite(Number(cfg.videoBlur))) themeState.videoBlur = Math.max(0, Math.min(28, Number(cfg.videoBlur)));
        if (Number.isFinite(Number(cfg.videoSat))) themeState.videoSat = Math.max(0.2, Math.min(2.2, Number(cfg.videoSat)));
        if (Number.isFinite(Number(cfg.videoContrast))) themeState.videoContrast = Math.max(0.5, Math.min(1.8, Number(cfg.videoContrast)));
        if (cfg.videoFit === "contain" || cfg.videoFit === "cover") themeState.videoFit = cfg.videoFit;
        if (Number.isFinite(Number(cfg.playbackRate))) themeState.playbackRate = Math.max(0.25, Math.min(2, Number(cfg.playbackRate)));
        if (Number.isFinite(Number(cfg.fontSizePx))) themeState.fontSizePx = Math.max(11, Math.min(18, Number(cfg.fontSizePx)));
        if (Number.isFinite(Number(cfg.radiusPx))) themeState.radiusPx = Math.max(0, Math.min(20, Number(cfg.radiusPx)));
        if (typeof cfg.uiFontChoice === "string" && cfg.uiFontChoice.trim()) themeState.uiFontChoice = cfg.uiFontChoice.trim();
        if (typeof cfg.currentId === "string") themeState.currentId = cfg.currentId;
        if (Number.isFinite(Number(cfg.currentIndex))) themeState.currentIndex = Number(cfg.currentIndex);
        if (cfg.mediaFilter === "all" || cfg.mediaFilter === "video" || cfg.mediaFilter === "image") themeState.mediaFilter = cfg.mediaFilter;
        if (typeof cfg.hideMature === "boolean") themeState.hideMature = cfg.hideMature;
        if (typeof cfg.hideLowRes === "boolean") themeState.hideLowRes = cfg.hideLowRes;
        if (typeof cfg.staticWallpaperMode === "boolean") themeState.staticWallpaperMode = cfg.staticWallpaperMode;
        if (cfg.bgMode === "wallpaper" || cfg.bgMode === "shader" || cfg.bgMode === "solid") {
            themeState.bgMode = cfg.bgMode;
            themeState.wallpaperEnabled = cfg.bgMode !== "solid";
        } else if (typeof cfg.wallpaperEnabled === "boolean") {
            themeState.wallpaperEnabled = cfg.wallpaperEnabled;
            themeState.bgMode = cfg.wallpaperEnabled ? "wallpaper" : "solid";
        }
        if (typeof cfg.shaderPresetId === "string" && cfg.shaderPresetId.trim()) themeState.shaderPresetId = cfg.shaderPresetId.trim();
        if (typeof cfg.shaderCustomCode === "string") themeState.shaderCustomCode = cfg.shaderCustomCode;
        if (Number.isFinite(Number(cfg.shaderSpeed))) themeState.shaderSpeed = Math.max(0.1, Math.min(3.0, Number(cfg.shaderSpeed)));
        if (Number.isFinite(Number(cfg.shaderScale))) themeState.shaderScale = Math.max(0.3, Math.min(3.0, Number(cfg.shaderScale)));
        if (Number.isFinite(Number(cfg.shaderReactivity))) themeState.shaderReactivity = Math.max(0, Math.min(1, Number(cfg.shaderReactivity)));
        if (typeof cfg.parallaxEnabled === "boolean") themeState.parallaxEnabled = cfg.parallaxEnabled;
        if (Number.isFinite(Number(cfg.parallaxStrength))) themeState.parallaxStrength = Math.max(0.2, Math.min(2.0, Number(cfg.parallaxStrength)));
        if (typeof cfg.weatherMode === "string") themeState.weatherMode = cfg.weatherMode;
        if (Number.isFinite(Number(cfg.weatherIntensity))) themeState.weatherIntensity = Math.max(0.2, Math.min(1.0, Number(cfg.weatherIntensity)));
        if (Array.isArray(cfg.hiddenIds)) themeState.hiddenIds = cfg.hiddenIds.filter((x) => typeof x === "string");
    }
    if (extras && typeof extras === "object") {
        if (extras.lang === "en" || extras.lang === "ru") themeState.lang = extras.lang;
    }
}

const shellVarCache = new Map();
const shellDataCache = new Map();
let lastShellColorScheme = "";
function setShellVar(rootStyle, name, value) {
    const v = String(value);
    if (shellVarCache.get(name) === v) return;
    shellVarCache.set(name, v);
    rootStyle.setProperty(name, v);
}
function setShellData(dataset, key, value) {
    const v = String(value);
    if (shellDataCache.get(key) === v && dataset[key] === v) return;
    shellDataCache.set(key, v);
    dataset[key] = v;
}

function applySharedThemeVars() {
    const root = document.documentElement;
    const effMode = resolveShellThemeMode();
    const highContrast = themeState.uiContrast === "high";
    const useBg = effMode === "light" ? !!themeState.lightUseCustomBg : !!themeState.darkUseCustomBg;
    const bgHex = effMode === "light" ? (themeState.lightCustomBgHex || "#fafbfe") : (themeState.darkCustomBgHex || "#0c0e14");
    const useText = effMode === "light" ? !!themeState.lightUseCustomText : !!themeState.darkUseCustomText;
    const textHex = effMode === "light" ? (themeState.lightCustomTextHex || "#111827") : (themeState.darkCustomTextHex || "#f8fafc");
    const customAccHex = effMode === "light" ? (themeState.lightCustomAccentHex || "#2563eb") : (themeState.darkCustomAccentHex || "#60a5fa");

    const resolvedBgMode = (themeState.bgMode === "shader" || themeState.bgMode === "solid" || themeState.bgMode === "wallpaper")
        ? themeState.bgMode
        : (themeState.wallpaperEnabled === false ? "solid" : "wallpaper");
    const plainBg = resolvedBgMode === "solid";
    let effectiveLumaBoost = 0;
    if (resolvedBgMode === "wallpaper" && themeState.autoContrast !== false) {
        const hasDark = themeState.wallpaperDarkLuma !== null && Number.isFinite(Number(themeState.wallpaperDarkLuma));
        const hasBright = themeState.wallpaperBrightLuma !== null && Number.isFinite(Number(themeState.wallpaperBrightLuma));
        if (effMode === "light" && hasDark && typeof getContrastBoost === "function") {
            effectiveLumaBoost = getContrastBoost(255 - Number(themeState.wallpaperDarkLuma), themeState.dim);
        } else if (effMode !== "light" && hasBright && typeof getContrastBoost === "function") {
            effectiveLumaBoost = getContrastBoost(Number(themeState.wallpaperBrightLuma), themeState.dim);
        } else if (Number.isFinite(Number(themeState.lumaBoost))) {
            effectiveLumaBoost = Math.max(0, Math.min(0.92, Number(themeState.lumaBoost)));
        }
    }
    const useWallpaperAccent = resolvedBgMode === "wallpaper" && themeState.adaptiveAccent && themeState.accentRgb;
    const accentRgb = useWallpaperAccent
        ? themeState.accentRgb
        : hexToRgbStr(customAccHex || themeState.customAccentHex, effMode === "light" ? "37, 99, 235" : "96, 165, 250");
    const tintRgb = useBg
        ? hexToRgbStr(bgHex, effMode === "light" ? "250, 251, 254" : "12, 14, 20")
        : (effMode === "light" ? "250, 251, 254" : "12, 14, 20");

    const rawBlur = Number(themeState.panelBlurPx);
    const safeBlur = Number.isFinite(rawBlur) ? Math.max(0, Math.min(32, Math.round(rawBlur))) : 20;
    const tok = buildUiDesignTokens({
        themeMode: themeState.themeMode,
        effectiveMode: effMode,
        tintRgb,
        accentRgb,
        uiContrast: themeState.uiContrast,
        panelAlpha: themeState.panelAlpha,
        reduceBackdropBlur: themeState.reduceBackdropBlur,
        panelBlurPx: safeBlur,
        useCustomText: useText,
        customTextHex: textHex,
        useCustomBg: useBg,
        dim: plainBg ? 0 : themeState.dim,
        lumaBoost: effectiveLumaBoost,
    });
    const layers = tok.layers;
    const r = Math.round(themeState.radiusPx);
    const rSm = Math.max(0, Math.round(r * 0.7));
    const font = FONT_MAP[themeState.uiFontChoice] || themeState.uiFontChoice || FONT_MAP.system;
    const panelBlur = tok.panelBlurPx;
    const blurSkip = !themeState.reduceBackdropBlur && (panelBlur <= 0 || layers.panelAlpha >= 0.96);

    setShellData(root.dataset, "agyThemeMode", tok.effectiveMode);
    setShellData(root.dataset, "agySurface", tok.isLightSurface ? "light" : "dark");
    setShellData(root.dataset, "agyContrast", highContrast ? "high" : "default");
    setShellData(root.dataset, "agyNoBlur", (themeState.reduceBackdropBlur || blurSkip) ? "1" : "0");
    setShellData(root.dataset, "agyReduceMotion", themeState.reduceMotion ? "1" : "0");
    setShellData(root.dataset, "agyBgMode", resolvedBgMode);
    const plainBgVal = plainBg ? "1" : "0";
    if (root.dataset.agyPlainBg !== plainBgVal) root.dataset.agyPlainBg = plainBgVal;
    setShellData(root.dataset, "agyPrivacy", themeState.privacyMode ? "1" : "0");
    setShellData(root.dataset, "agyPrivacyReveal", themeState.privacyRevealMode || "modifier");
    setShellData(root.dataset, "agyPrivacyStyle", themeState.privacyHideStyle || "blur");
    setShellData(root.dataset, "agyPrivacyPaths", themeState.privacyHidePaths !== false ? "1" : "0");
    if (!themeState.privacyMode || themeState.privacyRevealMode !== "modifier") {
        setShellData(root.dataset, "agyModHeld", "0");
    }
    const nextScheme = tok.isLightSurface ? "light" : "dark";
    if (lastShellColorScheme !== nextScheme) {
        lastShellColorScheme = nextScheme;
        root.style.colorScheme = nextScheme;
    }

    const rs = root.style;
    setShellVar(rs, "--agy-accent-rgb", tok.accentRgb);
    setShellVar(rs, "--agy-tint-rgb", tok.tintRgb);
    setShellVar(rs, "--agy-ui-font", font);
    setShellVar(rs, "--agy-base-font-size", "14px");
    setShellVar(rs, "--agy-radius", r + "px");
    setShellVar(rs, "--agy-radius-sm", rSm + "px");
    const sysReduced = typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)")?.matches;
    const motionZero = Boolean(themeState.reduceMotion || sysReduced);
    setShellVar(rs, "--agy-ease-out", "cubic-bezier(0.16, 1, 0.3, 1)");
    setShellVar(rs, "--agy-ease-in", "cubic-bezier(0.4, 0, 1, 1)");
    setShellVar(rs, "--agy-ease-swap", "cubic-bezier(0.22, 1, 0.36, 1)");
    setShellVar(rs, "--agy-dur-fast", motionZero ? "0ms" : "130ms");
    setShellVar(rs, "--agy-dur-ui", motionZero ? "0ms" : "170ms");
    setShellVar(rs, "--agy-dur-modal", motionZero ? "0ms" : "220ms");
    setShellVar(rs, "--agy-dur-enter", motionZero ? "0ms" : "260ms");
    setShellVar(rs, "--agy-panel-alpha", String(layers.panelAlpha));
    setShellVar(rs, "--agy-panel-blur", (blurSkip ? 0 : panelBlur) + "px");
    setShellVar(rs, "--agy-surface-base-alpha", layers.baseAlpha.toFixed(3));
    setShellVar(rs, "--agy-surface-sidebar-alpha", layers.sidebarAlpha.toFixed(3));
    setShellVar(rs, "--agy-surface-card-alpha", layers.cardAlpha.toFixed(3));
    setShellVar(rs, "--agy-surface-composer-alpha", layers.composerAlpha.toFixed(3));
    setShellVar(rs, "--agy-surface-modal-alpha", layers.modalAlpha.toFixed(3));
    setShellVar(rs, "--agy-surface-base", tok.surfaceBase);
    setShellVar(rs, "--agy-surface-sidebar", tok.surfaceSidebar);
    setShellVar(rs, "--agy-surface-card", tok.surfaceCard);
    setShellVar(rs, "--agy-surface-composer", tok.surfaceComposer);
    setShellVar(rs, "--agy-surface-modal", tok.surfaceDialog || tok.surfaceModal);
    setShellVar(rs, "--agy-surface-dialog", tok.surfaceDialog || tok.surfaceModal);
    setShellVar(rs, "--agy-surface-popover", tok.surfacePopover);
    setShellVar(rs, "--agy-surface-sticky", tok.surfaceSticky || tok.surfacePopover);
    const ddAlpha = themeState.uiContrast === "high" ? 0.99 : 0.99;
    const ddTint = String(tok.surfacePopover || "").replace(/^rgba\(\s*([^,]+,\s*[^,]+,\s*[^,]+),\s*[^)]+\)$/, "rgba($1, " + ddAlpha.toFixed(2) + ")");
    const surfaceDropdown = ddTint.startsWith("rgba(")
        ? ddTint
        : (tok.isLightSurface ? `rgba(252, 253, 255, ${ddAlpha.toFixed(2)})` : `rgba(15, 18, 28, ${ddAlpha.toFixed(2)})`);
    setShellVar(rs, "--agy-surface-dropdown", surfaceDropdown);
    setShellVar(rs, "--agy-backdrop-bg", tok.backdropBg);
    setShellVar(rs, "--agy-nav-bg", tok.navBg);
    setShellVar(rs, "--agy-card-bg", tok.cardBg);
    setShellVar(rs, "--agy-hc-scrim-lift", String(layers.hcScrimLift));
    setShellVar(rs, "--agy-wp-dim", String(themeState.dim));
    setShellVar(rs, "--agy-scrim-opacity", String(tok.scrimOpacity));

    setShellVar(rs, "--agy-fg", tok.fg);
    setShellVar(rs, "--agy-fg-secondary", tok.fgSecondary);
    setShellVar(rs, "--agy-fg-muted", tok.fgMuted);
    setShellVar(rs, "--agy-fg-subtle", tok.fgSubtle);
    setShellVar(rs, "--agy-text-primary", tok.fg);
    setShellVar(rs, "--agy-text-muted", tok.fgMuted);
    setShellVar(rs, "--agy-text-subtle", tok.fgSubtle);
    setShellVar(rs, "--agy-border", tok.border);
    setShellVar(rs, "--agy-border-strong", tok.borderStrong);
    setShellVar(rs, "--agy-divider", tok.divider);
    setShellVar(rs, "--agy-hover-bg", tok.hoverBg);
    setShellVar(rs, "--agy-subtle-bg", tok.subtleBg);
    setShellVar(rs, "--agy-subtle-bg-strong", tok.subtleBgStrong);
    setShellVar(rs, "--agy-shadow-card", tok.shadowCard);
    setShellVar(rs, "--agy-shadow-panel", tok.shadowPanel);
    setShellVar(rs, "--agy-danger-fg", tok.dangerFg);
    setShellVar(rs, "--agy-warn-fg", tok.warnFg);
    setShellVar(rs, "--agy-ok-fg", tok.okFg);
    setShellVar(rs, "--agy-on-solid-accent", tok.onSolidAccent);
    setShellVar(rs, "--agy-on-tinted-accent", tok.onTintedAccent);
    setShellVar(rs, "--agy-accent-text", tok.accentText);
    setShellVar(rs, "--agy-scrollbar-thumb", tok.scrollbarThumb);
    setShellVar(rs, "--agy-scrollbar-thumb-hover", tok.scrollbarThumbHover);
    return tok;
}

function buildShellAvatarSrc(acc) {
    if (!acc || !acc.id || !acc.avatar) return "";
    const ver = acc.avatarKey || String(acc.avatar).length;
    return withToken(BASE_URL + "/accounts/avatar/" + encodeURIComponent(acc.id) + "?v=" + encodeURIComponent(ver));
}

function mountShellAvatar(container, acc) {
    const avSrc = buildShellAvatarSrc(acc);
    container.innerHTML = "";
    if (!avSrc) {
        container.textContent = getInitials(acc);
        return;
    }
    const img = document.createElement("img");
    img.src = avSrc;
    img.alt = "";
    img.addEventListener("error", () => {
        if (img.parentNode === container) {
            container.textContent = getInitials(acc);
        }
    }, { once: true });
    container.appendChild(img);
}

function computeShellConfigSig() {
    return [
        themeState.lang, themeState.themeMode, themeState.uiContrast,
        themeState.wallpaperEnabled ? 1 : 0, themeState.staticWallpaperMode ? 1 : 0,
        themeState.bgMode, themeState.shaderPresetId, themeState.shaderCustomCode,
        themeState.shaderSpeed, themeState.shaderScale, themeState.shaderReactivity,
        themeState.parallaxEnabled ? 1 : 0, themeState.parallaxStrength, themeState.weatherMode, themeState.weatherIntensity,
        themeState.darkUseCustomBg ? 1 : 0, themeState.darkCustomBgHex,
        themeState.darkUseCustomText ? 1 : 0, themeState.darkCustomTextHex, themeState.darkCustomAccentHex,
        themeState.lightUseCustomBg ? 1 : 0, themeState.lightCustomBgHex,
        themeState.lightUseCustomText ? 1 : 0, themeState.lightCustomTextHex, themeState.lightCustomAccentHex,
        themeState.accentRgb, themeState.tintRgb, themeState.adaptiveAccent ? 1 : 0, themeState.autoContrast ? 1 : 0,
        themeState.lumaBoost, themeState.wallpaperBrightLuma ?? "", themeState.wallpaperDarkLuma ?? "",
        themeState.panelAlpha, themeState.panelBlurPx, themeState.dim,
        themeState.videoBlur, themeState.videoSat, themeState.videoContrast, themeState.videoFit,
        themeState.fontSizePx, themeState.radiusPx, themeState.uiFontChoice,
        themeState.reduceBackdropBlur ? 1 : 0, themeState.reduceMotion ? 1 : 0,
        themeState.privacyMode ? 1 : 0, themeState.privacyRevealMode, themeState.privacyHideStyle, themeState.privacyHidePaths ? 1 : 0,
        themeState.currentId, themeState.currentIndex, themeState.mediaFilter,
        themeState.hideMature ? 1 : 0, themeState.hideLowRes ? 1 : 0,
        (themeState.hiddenIds || []).join(","),
    ].join("|");
}

function computeAccountsSnapSig(snap) {
    try { return JSON.stringify(snap || {}); } catch { return ""; }
}

if (sysDarkMq) {
    const onSys = () => { if (themeState.themeMode === "system") applySharedThemeVars(); };
    if (typeof sysDarkMq.addEventListener === "function") sysDarkMq.addEventListener("change", onSys);
    else if (typeof sysDarkMq.addListener === "function") sysDarkMq.addListener(onSys);
}

function esc(s) {
    return String(s || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function getAccountTitle(acc, ru) {
    if (!acc) return ru ? "Аккаунт" : "Account";
    if (acc.customLabel) return acc.customLabel;
    if (acc.displayName) return acc.displayName;
    if (acc.email) return acc.email;
    return acc.id === "default" ? (ru ? "Основной аккаунт" : "Primary account") : (ru ? "Новый аккаунт" : "New account");
}

function getInitials(acc) {
    if (themeState.privacyMode && themeState.privacyHideStyle === "mask" && !acc?.customLabel && (acc?.displayName || acc?.email)) {
        return "••";
    }
    const s = (acc?.displayName || acc?.customLabel || acc?.email || "A").trim();
    const parts = s.split(/\s+/);
    return parts.length >= 2 ? (parts[0][0] + parts[1][0]).toUpperCase() : s.slice(0, 2).toUpperCase();
}

function getStatusMeta(acc, ru) {
    const st = acc?.status || "stopped";
    if (st === "starting") return { key: "starting", label: ru ? "Запуск..." : "Starting...", color: "rgb(var(--agy-accent-rgb))" };
    if (st === "waiting") return { key: "waiting", label: ru ? "Ждёт ответа" : "Waiting", color: "var(--agy-warn-fg, #f59e0b)" };
    if (st === "working") {
        const n = Number(acc?.activeAgentCount || 0);
        return {
            key: "working",
            label: n > 1 ? (ru ? ("Работает (" + n + ")") : ("Working (" + n + ")")) : (ru ? "Работает" : "Working"),
            color: "rgb(var(--agy-accent-rgb))",
        };
    }
    if (st === "error") return { key: "error", label: ru ? "Ошибка" : "Error", color: "var(--agy-danger-fg, #ef4444)" };
    if (st === "ready" || acc?.tabOpen || acc?.lsRunning) return { key: "ready", label: ru ? "Готов" : "Ready", color: "var(--agy-ok-fg, #22c55e)" };
    return { key: "stopped", label: ru ? "Не запущен" : "Stopped", color: "var(--agy-text-subtle)" };
}
