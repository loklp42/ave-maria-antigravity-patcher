"use strict";

const fs = require("fs");
const path = require("path");

const SHELL_DIR = __dirname;
const COLOR_CONTRAST_PATH = path.join(__dirname, "../core/colorContrast.js");
const colorContrast = require("../core/colorContrast");

const _assetCache = new Map();

function readStaticAsset(filePath) {
    if (_assetCache.has(filePath)) return _assetCache.get(filePath);
    const content = fs.readFileSync(filePath, "utf8").replace(/\r\n/g, "\n");
    _assetCache.set(filePath, content);
    return content;
}

/**
 * Serialize JSON safely for embedding inside an inline `<script>` tag.
 */
function safeInlineJson(val) {
    try {
        return JSON.stringify(val ?? null)
            .replace(/</g, "\\u003c")
            .replace(/>/g, "\\u003e")
            .replace(/\u2028/g, "\\u2028")
            .replace(/\u2029/g, "\\u2029");
    } catch {
        return "null";
    }
}

function selectActiveWallpaperFallback(items, cfg = {}) {
    if (!Array.isArray(items) || items.length === 0) return null;
    const c = cfg && typeof cfg === "object" ? cfg : {};
    const hiddenSet = new Set(Array.isArray(c.hiddenIds) ? c.hiddenIds : []);
    const hideMature = Boolean(c.hideMature);
    const hideLowRes = Boolean(c.hideLowRes);
    const mediaFilter = c.mediaFilter === "video" || c.mediaFilter === "image" ? c.mediaFilter : "all";
    const filtered = items.filter((v) => {
        if (!v) return false;
        if (hiddenSet.has(v.id)) return false;
        if (hideMature && v.isMature) return false;
        if (hideLowRes && v.isLowRes) return false;
        if (mediaFilter === "video" && v.kind !== "video") return false;
        if (mediaFilter === "image" && v.kind === "video") return false;
        return true;
    });
    if (filtered.length === 0) return null;
    let pick = c.currentId ? filtered.find((v) => v.id === c.currentId) : null;
    if (!pick && Number.isInteger(c.currentIndex) && filtered[c.currentIndex]) pick = filtered[c.currentIndex];
    return pick || filtered[0] || null;
}

/**
 * Gather initial config, extras, and accounts snapshot synchronously to prevent first-paint FOUC.
 */
function getInitialShellBootstrap(deps = {}) {
    let cfg = {};
    let extras = {};
    let accountsSnap = { activeId: "", viewMode: "picker", openTabOrder: [], accounts: [], platform: process.platform };
    let initialVideos = [];
    let initialFonts = [];
    let initialMedia = null;
    let initialWallpaperMetrics = null;
    let fxEpochs = { videoEpochMs: Date.now(), weatherEpochMs: Date.now() };
    try {
        if (typeof deps.readAppearanceConfig === "function") {
            const raw = deps.readAppearanceConfig();
            if (raw && typeof raw === "object") cfg = raw;
        }
    } catch {}
    try {
        if (typeof deps.readExtrasConfigSync === "function") {
            const raw = deps.readExtrasConfigSync();
            if (raw && typeof raw === "object") extras = raw;
        }
    } catch {}
    try {
        if (typeof deps.getAccountsSnapshot === "function") {
            const raw = deps.getAccountsSnapshot();
            if (raw && Array.isArray(raw.accounts)) accountsSnap = raw;
        }
    } catch {}
    try {
        if (typeof deps.scanWallpapers === "function") {
            const rawList = deps.scanWallpapers();
            if (Array.isArray(rawList) && rawList.length > 0) {
                const resolveSrc = typeof deps.resolveStreamMediaSource === "function" ? deps.resolveStreamMediaSource : null;
                const getPoster = typeof deps.getExistingVideoPosterPath === "function" ? deps.getExistingVideoPosterPath : null;
                initialVideos = rawList.map((v) => {
                    let proxyBakedFilter = null;
                    let hasPoster = false;
                    if ((v.kind || "video") === "video") {
                        try {
                            const ms = resolveSrc ? resolveSrc(v, { triggerBuild: false }) : null;
                            if (ms && ms.isProxy) proxyBakedFilter = ms.bakedFilter || null;
                        } catch {}
                        try {
                            hasPoster = Boolean(getPoster && getPoster(v));
                        } catch {}
                    }
                    return {
                        id: v.id,
                        index: v.index,
                        kind: v.kind || "video",
                        isMature: Boolean(v.isMature),
                        isLowRes: Boolean(v.isLowRes),
                        proxyBakedFilter,
                        hasPoster,
                    };
                });
                const pickFn = typeof deps.selectActiveWallpaperItem === "function"
                    ? deps.selectActiveWallpaperItem
                    : selectActiveWallpaperFallback;
                const activePick = pickFn(rawList, cfg);
                if (activePick && typeof deps.getCachedWallpaperMetrics === "function") {
                    initialWallpaperMetrics = deps.getCachedWallpaperMetrics(activePick.id) || null;
                }
            }
        }
    } catch {}
    try {
        if (typeof deps.getFxEpochs === "function") {
            const ep = deps.getFxEpochs();
            if (ep && Number.isFinite(ep.videoEpochMs) && Number.isFinite(ep.weatherEpochMs)) {
                fxEpochs = ep;
            }
        }
    } catch {}
    try {
        if (typeof deps.scanCustomFonts === "function") {
            const rawFonts = deps.scanCustomFonts();
            if (Array.isArray(rawFonts)) initialFonts = rawFonts;
        }
    } catch {}
    try {
        if (typeof deps.getMediaStatus === "function") {
            const rawMedia = deps.getMediaStatus();
            if (rawMedia && typeof rawMedia === "object") initialMedia = rawMedia;
        }
    } catch {}
    return { cfg, extras, accountsSnap, initialVideos, initialFonts, initialMedia, initialWallpaperMetrics, fxEpochs };
}

/**
 * Compute initial `<html data-agy-*>` attributes synchronously for Zero-FOUC first frame.
 */
function getInitialThemeAttr(deps = {}) {
    let attrs = "";
    try {
        if (typeof deps.readAppearanceConfig === "function") {
            const cfg = deps.readAppearanceConfig();
            if (cfg && typeof cfg === "object") {
                const rawMode = String(cfg.themeMode || "dark").toLowerCase();
                let effMode = rawMode === "light" || rawMode === "dark" ? rawMode : "dark";
                if (rawMode === "system") {
                    try {
                        const { nativeTheme } = deps.nativeTheme ? { nativeTheme: deps.nativeTheme } : require("electron");
                        if (nativeTheme && typeof nativeTheme.shouldUseDarkColors === "boolean") {
                            effMode = nativeTheme.shouldUseDarkColors ? "dark" : "light";
                        }
                    } catch {}
                }
                const isLightSurface = effMode === "light";
                const noBlur = cfg.reduceBackdropBlur ? "1" : "0";
                const contrast = cfg.uiContrast === "high" ? "high" : "default";
                const bgMode = (cfg.bgMode === "shader" || cfg.bgMode === "solid" || cfg.bgMode === "wallpaper")
                    ? cfg.bgMode
                    : (cfg.wallpaperEnabled === false ? "solid" : "wallpaper");
                const plainBg = bgMode === "solid" ? "1" : "0";
                const reduceMotion = cfg.reduceMotion ? "1" : "0";
                attrs += ` data-agy-theme-mode="${effMode}" data-agy-surface="${isLightSurface ? "light" : "dark"}" data-agy-contrast="${contrast}" data-agy-no-blur="${noBlur}" data-agy-reduce-motion="${reduceMotion}" data-agy-bg-mode="${bgMode}" data-agy-plain-bg="${plainBg}" data-agy-boot="pending"`;
                const rev = cfg.privacyRevealMode === "never" || cfg.privacyRevealMode === "hover" ? cfg.privacyRevealMode : "modifier";
                const sty = cfg.privacyHideStyle === "mask" ? "mask" : "blur";
                const paths = cfg.privacyHidePaths === false ? "0" : "1";
                const priv = cfg.privacyMode ? "1" : "0";
                attrs += ` data-agy-privacy="${priv}" data-agy-privacy-reveal="${rev}" data-agy-privacy-style="${sty}" data-agy-privacy-paths="${paths}"`;
            }
        }
    } catch {}
    return attrs;
}

function getInitialPrivacyAttr(deps = {}) {
    return getInitialThemeAttr(deps);
}

function assembleShellHtml({ htmlFile, scriptFiles, port, token = "", deps = {} }) {
    const baseUrl = `http://127.0.0.1:${Number(port)}`;
    const privAttr = getInitialThemeAttr(deps);
    const boot = getInitialShellBootstrap(deps);
    const mediaEnabled = typeof deps.isMediaEnabled === "function"
        ? Boolean(deps.isMediaEnabled())
        : (typeof deps.mediaEnabled === "boolean" ? deps.mediaEnabled : true);
    const bootJson = safeInlineJson({
        baseUrl,
        apiToken: String(token || ""),
        mediaEnabled,
        initialVisible: htmlFile === "picker.html" ? (boot.accountsSnap?.viewMode !== "tab") : true,
        initialConfig: boot.cfg,
        initialExtras: boot.extras,
        initialAccounts: boot.accountsSnap,
        initialVideos: htmlFile === "picker.html" ? (boot.initialVideos || []) : [],
        initialFonts: boot.initialFonts || [],
        initialMedia: htmlFile === "tabbar.html" ? (boot.initialMedia || null) : null,
        initialWallpaperMetrics: htmlFile === "picker.html" ? (boot.initialWallpaperMetrics || null) : null,
        initialParallax: typeof deps.getLastParallaxNorm === "function" ? deps.getLastParallaxNorm() : null,
        videoEpochMs: boot.fxEpochs?.videoEpochMs || Date.now(),
        weatherEpochMs: boot.fxEpochs?.weatherEpochMs || Date.now(),
    });

    const css = readStaticAsset(path.join(SHELL_DIR, "shell.css"));
    const contrastJs = readStaticAsset(COLOR_CONTRAST_PATH);
    const sharedJs = readStaticAsset(path.join(SHELL_DIR, "sharedTheme.js"));
    const pageScripts = scriptFiles.map((f) => readStaticAsset(path.join(SHELL_DIR, f))).join("\n\n");

    const scriptTag = [
        "<script>",
        "(() => {",
        `    const __bootPayload = ${bootJson};`,
        "    if (typeof window !== \"undefined\") window.__AGY_SHELL_BOOT__ = __bootPayload;",
        "    globalThis.__AGY_SHELL_BOOT__ = __bootPayload;",
        contrastJs,
        sharedJs,
        pageScripts,
        "})();",
        "</script>",
    ].join("\n");

    const tpl = readStaticAsset(path.join(SHELL_DIR, htmlFile));
    return tpl
        .replace("{{PRIV_ATTR}}", privAttr)
        .replace("{{STYLE}}", `<style>\n${css}\n</style>`)
        .replace("{{SCRIPT}}", scriptTag);
}

function renderTabBarHtml(port, token = "", deps = {}) {
    return assembleShellHtml({
        htmlFile: "tabbar.html",
        scriptFiles: ["tabbar.js"],
        port,
        token,
        deps,
    });
}

function renderPickerHtml(port, token = "", deps = {}) {
    return assembleShellHtml({
        htmlFile: "picker.html",
        scriptFiles: ["picker.js"],
        port,
        token,
        deps,
    });
}

function hexToRgbTripletSplash(hex, fallback) {
    const clean = String(hex || "").replace("#", "").trim();
    if (!/^[0-9a-fA-F]{6}$/.test(clean)) return fallback;
    return `${parseInt(clean.slice(0, 2), 16)}, ${parseInt(clean.slice(2, 4), 16)}, ${parseInt(clean.slice(4, 6), 16)}`;
}

/**
 * Pure-CSS Boot Splash (0 JS — runs inside _curtainView with javascript: false).
 * Displays the active wallpaper (static image or cached JPEG video poster, fallback theme gradient)
 * plus a compositor-only 60fps transform: rotate3d spinner that respects reduceMotion.
 */
function renderSplashHtml(port, token = "", deps = {}) {
    const baseUrl = `http://127.0.0.1:${Number(port)}`;
    const tokenQs = token ? `?t=${encodeURIComponent(String(token))}` : "";
    const themeAttr = getInitialThemeAttr(deps);
    let cfg = {};
    try {
        if (typeof deps.readAppearanceConfig === "function") {
            const raw = deps.readAppearanceConfig();
            if (raw && typeof raw === "object") cfg = raw;
        }
    } catch {}

    const rawMode = String(cfg.themeMode || "dark").toLowerCase();
    let effMode = rawMode === "light" || rawMode === "dark" ? rawMode : "dark";
    if (rawMode === "system") {
        try {
            const { nativeTheme } = deps.nativeTheme ? { nativeTheme: deps.nativeTheme } : require("electron");
            if (nativeTheme && typeof nativeTheme.shouldUseDarkColors === "boolean") {
                effMode = nativeTheme.shouldUseDarkColors ? "dark" : "light";
            }
        } catch {}
    }
    const isLight = effMode === "light";
    const bgMode = (cfg.bgMode === "shader" || cfg.bgMode === "solid" || cfg.bgMode === "wallpaper")
        ? cfg.bgMode
        : (cfg.wallpaperEnabled === false ? "solid" : "wallpaper");
    const useBg = isLight
        ? (typeof cfg.lightUseCustomBg === "boolean" ? cfg.lightUseCustomBg : Boolean(cfg.useCustomBg))
        : (typeof cfg.darkUseCustomBg === "boolean" ? cfg.darkUseCustomBg : Boolean(cfg.useCustomBg));
    const customBgHex = isLight ? (cfg.lightCustomBgHex || cfg.customBgHex || "") : (cfg.darkCustomBgHex || cfg.customBgHex || "");
    const tintRgb = useBg
        ? hexToRgbTripletSplash(customBgHex, isLight ? "250, 251, 254" : "12, 14, 20")
        : (isLight ? "250, 251, 254" : "12, 14, 20");
    const customAccHex = isLight ? (cfg.lightCustomAccentHex || cfg.customAccentHex || "#2563eb") : (cfg.darkCustomAccentHex || cfg.customAccentHex || "#60a5fa");
    const accentRgb = (bgMode === "wallpaper" && cfg.adaptiveAccent !== false && typeof cfg.accentRgb === "string" && /^\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*$/.test(cfg.accentRgb))
        ? cfg.accentRgb.trim()
        : hexToRgbTripletSplash(customAccHex, isLight ? "37, 99, 235" : "96, 165, 250");

    let splashBgUrl = "";
    let cachedMetrics = null;
    if (bgMode === "wallpaper" && Number(port) > 0) {
        try {
            const rawList = typeof deps.scanWallpapers === "function" ? deps.scanWallpapers() : [];
            const pickFn = typeof deps.selectActiveWallpaperItem === "function"
                ? deps.selectActiveWallpaperItem
                : selectActiveWallpaperFallback;
            const activeItem = pickFn(rawList, cfg);
            if (activeItem) {
                if (typeof deps.getCachedWallpaperMetrics === "function") {
                    cachedMetrics = deps.getCachedWallpaperMetrics(activeItem.id) || null;
                }
                if ((activeItem.kind || "video") !== "video") {
                    splashBgUrl = `${baseUrl}/poster/${activeItem.index}${tokenQs}`;
                } else {
                    const posterPath = typeof deps.getExistingVideoPosterPath === "function"
                        ? deps.getExistingVideoPosterPath(activeItem)
                        : "";
                    if (posterPath) {
                        splashBgUrl = `${baseUrl}/poster/${activeItem.index}${tokenQs}`;
                    } else if (typeof deps.ensureVideoPosterBuild === "function") {
                        try { deps.ensureVideoPosterBuild(activeItem); } catch {}
                    }
                }
            }
        } catch {}
    }

    const effAccent = (bgMode === "wallpaper" && cfg.adaptiveAccent !== false && cachedMetrics?.adaptiveRgb)
        ? cachedMetrics.adaptiveRgb
        : accentRgb;
    const rawDim = Number(cfg.dim);
    const dim = Number.isFinite(rawDim) ? Math.max(0, Math.min(0.92, rawDim)) : 0.36;
    let lumaBoost = 0;
    if (bgMode === "wallpaper" && cfg.autoContrast !== false && cachedMetrics) {
        const hasDark = cachedMetrics.darkLuma !== null && cachedMetrics.darkLuma !== undefined && Number.isFinite(Number(cachedMetrics.darkLuma));
        const hasBright = cachedMetrics.brightLuma !== null && cachedMetrics.brightLuma !== undefined && Number.isFinite(Number(cachedMetrics.brightLuma));
        if (isLight && hasDark && typeof colorContrast.getContrastBoost === "function") {
            lumaBoost = colorContrast.getContrastBoost(255 - Number(cachedMetrics.darkLuma), dim);
        } else if (!isLight && hasBright && typeof colorContrast.getContrastBoost === "function") {
            lumaBoost = colorContrast.getContrastBoost(Number(cachedMetrics.brightLuma), dim);
        } else if (cachedMetrics.lumaBoost !== null && cachedMetrics.lumaBoost !== undefined && Number.isFinite(Number(cachedMetrics.lumaBoost))) {
            lumaBoost = Math.max(0, Math.min(0.92, Number(cachedMetrics.lumaBoost)));
        }
    }
    const rawBlur = Number(cfg.panelBlurPx);
    const safeBlur = Number.isFinite(rawBlur) ? Math.max(0, Math.min(32, Math.round(rawBlur))) : 20;
    let baseAlpha = 0;
    try {
        if (bgMode !== "solid" && typeof colorContrast.buildUiDesignTokens === "function") {
            const splashTok = colorContrast.buildUiDesignTokens({
                themeMode: cfg.themeMode === "light" || cfg.themeMode === "auto" ? cfg.themeMode : "dark",
                effectiveMode: isLight ? "light" : "dark",
                tintRgb,
                accentRgb: effAccent,
                uiContrast: cfg.uiContrast === "high" ? "high" : "default",
                panelAlpha: Number.isFinite(Number(cfg.panelAlpha)) ? Number(cfg.panelAlpha) : 0.72,
                reduceBackdropBlur: Boolean(cfg.reduceBackdropBlur),
                panelBlurPx: safeBlur,
                dim,
                lumaBoost,
            });
            if (splashTok?.layers && Number.isFinite(Number(splashTok.layers.baseAlpha))) {
                baseAlpha = Math.max(0, Math.min(0.85, Number(splashTok.layers.baseAlpha)));
            }
        }
    } catch {}
    const rawScrim = bgMode === "solid" ? 0 : Math.min(0.92, Math.max(0, dim + lumaBoost));
    // Match combined scrim + surface-base opacity of IDE tabs so Splash -> Tab 1 has zero brightness jump
    const scrimOpacity = bgMode === "solid" ? 0 : Math.min(0.94, 1 - (1 - rawScrim) * (1 - baseAlpha));
    const vBlur = Number.isFinite(Number(cfg.videoBlur)) ? Math.max(0, Math.min(28, Number(cfg.videoBlur))) : 0;
    const vSat = Number.isFinite(Number(cfg.videoSat)) ? Math.max(0.2, Math.min(2.2, Number(cfg.videoSat))) : 1;
    const vCon = Number.isFinite(Number(cfg.videoContrast)) ? Math.max(0.5, Math.min(1.8, Number(cfg.videoContrast))) : 1;
    const vFit = cfg.videoFit === "contain" ? "contain" : "cover";
    const filters = [];
    if (vBlur > 0) filters.push(`blur(${vBlur}px)`);
    if (Math.abs(vSat - 1) > 0.01) filters.push(`saturate(${vSat})`);
    if (Math.abs(vCon - 1) > 0.01) filters.push(`contrast(${vCon})`);
    const filterCss = filters.length ? filters.join(" ") : "none";
    const blurScaleNum = vBlur > 0 ? (1 + vBlur * 0.003) : 1;
    // Match themeRuntime.js parallax overscanScale for exact viewport dimensions so Splash -> Tab 1 has zero scale jump
    const parallaxConfigured = bgMode !== "solid" && cfg.parallaxEnabled !== false && !cfg.reduceMotion;
    const pStr = Math.max(0.2, Math.min(2.0, Number(cfg.parallaxStrength ?? 1.0) || 1.0));
    const vw = Math.max(320, Number(deps.viewportW) || 1920);
    const vh = Math.max(240, Number(deps.viewportH) || 1040);
    const vpFactor = Math.max(1.0, Math.min(1.45, vw / 1440));
    const pMaxPx = 28 * pStr * vpFactor;
    const parallaxOverscan = parallaxConfigured ? (1 + Math.max(0.05, (pMaxPx * 2.45) / Math.min(vw, vh))) : 1;
    const blurScale = Math.max(blurScaleNum, parallaxOverscan).toFixed(4);
    const safeBgCss = splashBgUrl ? `background-image:url("${splashBgUrl.replace(/"/g, "%22")}");` : "";
    const ringTrack = isLight ? "rgba(15,23,42,0.14)" : "rgba(255,255,255,0.16)";

    return `<!doctype html>
<html lang="en"${themeAttr}>
<head>
<meta charset="utf-8">
<style>
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:100%;height:100%;overflow:hidden;background:rgb(${tintRgb})}
.splash-root{position:fixed;inset:0;overflow:hidden;display:flex;align-items:center;justify-content:center;background:radial-gradient(ellipse at 50% 42%,rgba(${effAccent},0.16) 0%,rgba(${tintRgb},0.94) 68%,rgb(${tintRgb}) 100%);contain:strict}
.splash-bg{position:absolute;inset:0;${safeBgCss}background-size:${vFit};background-position:center center;background-repeat:no-repeat;filter:${filterCss};transform:translate3d(0,0,0) scale(${blurScale});pointer-events:none}
.splash-scrim{position:absolute;inset:0;background:rgb(${tintRgb});opacity:${scrimOpacity.toFixed(3)};pointer-events:none}
.splash-center{position:relative;z-index:2;display:flex;align-items:center;justify-content:center;width:44px;height:44px;border-radius:50%;background:rgba(${tintRgb},0.52);border:1px solid rgba(${effAccent},0.22);box-shadow:0 8px 24px rgba(0,0,0,0.28)}
@keyframes agySplashSpin{from{transform:rotate3d(0,0,1,0deg)}to{transform:rotate3d(0,0,1,360deg)}}
.splash-spinner{width:24px;height:24px;border-radius:50%;border:2.5px solid ${ringTrack};border-top-color:rgb(${effAccent});will-change:transform;transform:translateZ(0);animation:agySplashSpin 0.8s linear infinite}
html[data-agy-reduce-motion="1"] .splash-spinner{animation:none;will-change:auto;border-color:rgba(${effAccent},0.72)}
@media (prefers-reduced-motion: reduce){.splash-spinner{animation:none;will-change:auto;border-color:rgba(${effAccent},0.72)}}
</style>
</head>
<body>
<div class="splash-root">
${splashBgUrl ? '<div class="splash-bg"></div>\n<div class="splash-scrim"></div>' : ""}
<div class="splash-center" role="progressbar" aria-label="Loading">
<div class="splash-spinner"></div>
</div>
</div>
</body>
</html>`;
}

module.exports = {
    safeInlineJson,
    getInitialShellBootstrap,
    getInitialThemeAttr,
    getInitialPrivacyAttr,
    renderTabBarHtml,
    renderPickerHtml,
    renderSplashHtml,
};
