"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { spawn } = require("child_process");
const bootstrap = require("../core/bootstrap");
const pluginHost = require("../core/pluginHost");
const { atomicWriteFileSync } = require("../core/storage");
const { readLimitedJsonBody, parseByteRangeHeader, sendJson } = require("../core/netSecurity");
const mediaScanner = require("../services/mediaScanner");
const extrasPlugin = require("./extrasPlugin");
const { registerSharedExtrasSurface } = extrasPlugin;

let electronApp = null;
let electronDialog = null;
let electronShell = null;
let electronScreen = null;
try {
    const el = require("electron");
    electronApp = el.app || null;
    electronDialog = el.dialog || null;
    electronShell = el.shell || null;
    electronScreen = el.screen || null;
} catch {}

const RENDERER_DIR = path.join(__dirname, "../renderer");
const WP_CONTRAST_UMD_PATH = path.join(__dirname, "../core/colorContrast.js");
const _wpAssetCache = new Map();
const _assembledCssCache = new Map();
let _assembledJsTailCache = "";

function resolveDevRendererDir() {
    try {
        const rootDir = mediaScanner.getPatcherRootDir();
        if (!rootDir) return "";
        for (const cand of [
            path.join(rootDir, "customization", "agy", "renderer"),
            path.join(rootDir, "agy", "renderer"),
        ]) {
            if (fs.existsSync(path.join(cand, "styles", "tokens.css"))) {
                return cand;
            }
        }
    } catch {}
    return "";
}

function readWpAsset(relPath, opts = {}) {
    const cleanRel = String(relPath || "").replace(/\\/g, "/").replace(/^\/+/, "");
    if (!cleanRel || cleanRel.includes("..")) return "";
    const devOverride = opts.forceDisk === true || Boolean(mediaScanner.readAppearanceConfig()?.devModeEnabled);
    if (devOverride) {
        const devDir = resolveDevRendererDir();
        if (devDir) {
            const devFull = path.resolve(devDir, cleanRel);
            const relCheck = path.relative(path.resolve(devDir), devFull);
            if (relCheck && !relCheck.startsWith("..") && !path.isAbsolute(relCheck) && fs.existsSync(devFull)) {
                return fs.readFileSync(devFull, "utf8").replace(/\r\n/g, "\n");
            }
        }
    }
    const full = path.join(RENDERER_DIR, cleanRel);
    if (_wpAssetCache.has(full)) return _wpAssetCache.get(full);
    const txt = fs.readFileSync(full, "utf8").replace(/\r\n/g, "\n");
    _wpAssetCache.set(full, txt);
    return txt;
}

function buildMarkdownOverrideCss() {
    const ideCss = readWpAsset("styles/ideSurfaces.css");
    const m = /\/\* === AGY_MARKDOWN_OVERRIDE_START === \*\/([\s\S]*?)\/\* === AGY_MARKDOWN_OVERRIDE_END === \*\//.exec(ideCss);
    return m ? m[1].trim() : "";
}

function hexToTripletBoot(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || "").trim());
    if (!m) return "";
    const n = parseInt(m[1], 16);
    return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
}

function resolveBootThemeFromConfig() {
    const base = { ...mediaScanner.BASE_THEME };
    try {
        const cfg = mediaScanner.sanitizeAppearanceConfig(mediaScanner.readAppearanceConfig());
        const bgMode = mediaScanner.resolveBgModeFromConfig(cfg);
        const isLight = cfg.themeMode === "light";
        const useWallpaperAccent = bgMode === "wallpaper" && cfg.adaptiveAccent !== false;
        if (!useWallpaperAccent) {
            const hex = isLight
                ? (cfg.lightCustomAccentHex || cfg.customAccentHex || mediaScanner.LIGHT_DEFAULT_ACCENT_HEX)
                : (cfg.darkCustomAccentHex || cfg.customAccentHex || mediaScanner.DARK_DEFAULT_ACCENT_HEX);
            const acc = hexToTripletBoot(hex);
            if (acc) base.accentRgb = acc;
        } else if (cfg.accentRgb) {
            base.accentRgb = cfg.accentRgb;
        }
        if (bgMode !== "wallpaper") {
            const bgHex = isLight
                ? (cfg.lightCustomBgHex || cfg.customBgHex || mediaScanner.LIGHT_DEFAULT_BG_HEX)
                : (cfg.darkCustomBgHex || cfg.customBgHex || mediaScanner.DARK_DEFAULT_BG_HEX);
            const tint = hexToTripletBoot(bgHex);
            if (tint) base.tintRgb = tint;
        } else if (cfg.tintRgb) {
            base.tintRgb = cfg.tintRgb;
        } else if (isLight && mediaScanner.LIGHT_DEFAULT_TINT_RGB) {
            base.tintRgb = mediaScanner.LIGHT_DEFAULT_TINT_RGB;
        }
    } catch {}
    return base;
}

function buildPreBootAttrsJs() {
    let cfg = {};
    let bgMode = "wallpaper";
    let onboardingAccepted = false;
    try {
        cfg = mediaScanner.sanitizeAppearanceConfig(mediaScanner.readAppearanceConfig());
        bgMode = mediaScanner.resolveBgModeFromConfig(cfg);
    } catch {}
    try {
        const exSvc = bootstrap.getService("extrasPlugin");
        const exCfg = typeof exSvc?.readExtrasConfigSync === "function" ? exSvc.readExtrasConfigSync() : null;
        if (exCfg && typeof exCfg === "object") {
            onboardingAccepted = Boolean(
                exCfg.onboardingDismissed === true ||
                exCfg.onboardingAcceptedV2 === true ||
                (exCfg.onboardingDismissedProfiles && typeof exCfg.onboardingDismissedProfiles === "object" && Object.values(exCfg.onboardingDismissedProfiles).some(Boolean))
            );
        }
    } catch {}
    const themeMode = cfg.themeMode === "light" || cfg.themeMode === "auto" ? cfg.themeMode : "dark";
    const contrast = cfg.uiContrast === "high" ? "high" : "default";
    const noBlur = typeof cfg.reduceBackdropBlur === "boolean" ? cfg.reduceBackdropBlur : false;
    const reduceMotion = Boolean(cfg.reduceMotion);
    const noTopbar = cfg.showTopTabBar === false;
    const privacy = Boolean(cfg.privacyMode);
    const privacyReveal = String(cfg.privacyRevealMode || "modifier");
    const privacyStyle = String(cfg.privacyHideStyle || "blur");
    const privacyPaths = cfg.privacyHidePaths !== false;
    const payload = JSON.stringify({
        themeMode,
        contrast,
        bgMode,
        plainBg: bgMode === "solid",
        noBlur,
        reduceMotion,
        noTopbar,
        privacy,
        privacyReveal,
        privacyStyle,
        privacyPaths,
        onboardingAccepted,
    });
    return `(() => {
    try {
        const p = ${payload};
        const h = document.documentElement;
        if (!h) return;
        if (!h.getAttribute("data-agy-boot")) h.setAttribute("data-agy-boot", "pending");
        const isAutoLight = p.themeMode === "auto"
            && typeof window.matchMedia === "function"
            && window.matchMedia("(prefers-color-scheme: light)").matches;
        const surface = p.themeMode === "light" || isAutoLight ? "light" : "dark";
        h.setAttribute("data-agy-theme-mode", p.themeMode);
        h.setAttribute("data-agy-surface", surface);
        h.setAttribute("data-agy-contrast", p.contrast);
        h.setAttribute("data-agy-bg-mode", p.bgMode);
        if (p.plainBg) h.setAttribute("data-agy-plain-bg", "1"); else h.removeAttribute("data-agy-plain-bg");
        if (p.noBlur) h.setAttribute("data-agy-no-blur", "1"); else h.removeAttribute("data-agy-no-blur");
        if (p.reduceMotion) h.setAttribute("data-agy-reduce-motion", "1"); else h.removeAttribute("data-agy-reduce-motion");
        if (p.noTopbar) h.setAttribute("data-agy-no-topbar", "1"); else h.removeAttribute("data-agy-no-topbar");
        if (p.onboardingAccepted) h.setAttribute("data-agy-onboarding-accepted", "1");
        if (p.privacy) {
            h.setAttribute("data-agy-privacy", "1");
            h.setAttribute("data-agy-privacy-reveal", p.privacyReveal);
            h.setAttribute("data-agy-privacy-style", p.privacyStyle);
            if (p.privacyPaths) h.setAttribute("data-agy-privacy-paths", "1");
            else h.removeAttribute("data-agy-privacy-paths");
        }
        if (document.body && !document.body.getAttribute("data-agy-theme")) {
            document.body.setAttribute("data-agy-theme", "custom");
        }
    } catch {}
})();`;
}

function buildInjectedCss(theme) {
    const t = theme && typeof theme === "object" ? theme : mediaScanner.BASE_THEME;
    const accent = String(t.accentRgb || mediaScanner.BASE_THEME.accentRgb);
    const tint = String(t.tintRgb || mediaScanner.BASE_THEME.tintRgb);
    const uiFont = String(t.uiFont || mediaScanner.BASE_THEME.uiFont);
    const monoFont = String(t.monoFont || mediaScanner.BASE_THEME.monoFont);
    const fontSize = String(t.fontSize || mediaScanner.BASE_THEME.fontSize);
    const devMode = Boolean(mediaScanner.readAppearanceConfig()?.devModeEnabled);
    const cacheKey = `${accent}|${tint}|${uiFont}|${monoFont}|${fontSize}`;
    if (!devMode && _assembledCssCache.has(cacheKey)) {
        return _assembledCssCache.get(cacheKey);
    }
    const tokensCss = readWpAsset("styles/tokens.css")
        .replace(/\{\{ACCENT_RGB\}\}/g, accent)
        .replace(/\{\{TINT_RGB\}\}/g, tint)
        .replace(/\{\{UI_FONT\}\}/g, uiFont)
        .replace(/\{\{MONO_FONT\}\}/g, monoFont)
        .replace(/\{\{FONT_SIZE\}\}/g, fontSize);
    const assembled = [
        tokensCss,
        readWpAsset("styles/wallpaperLayer.css"),
        readWpAsset("styles/ideSurfaces.css"),
        readWpAsset("styles/modalsAndPopovers.css"),
        readWpAsset("styles/browserChrome.css"),
    ].join("\n\n");
    if (!devMode) {
        if (_assembledCssCache.size >= 8) _assembledCssCache.clear();
        _assembledCssCache.set(cacheKey, assembled);
    }
    return assembled;
}

function selectActiveWallpaperItem(items, cfg = {}) {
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
    if (!pick) pick = filtered[0];
    return pick || null;
}

const _fxEpochs = {
    videoEpochMs: Date.now(),
    weatherEpochMs: Date.now(),
};
function getFxEpochs() {
    return { videoEpochMs: _fxEpochs.videoEpochMs, weatherEpochMs: _fxEpochs.weatherEpochMs };
}

const _wallpaperMetricsCache = new Map();
const MAX_WALLPAPER_METRICS_CACHE = 64;
let _wallpaperMetricsDiskLoaded = false;
function getWallpaperMetricsCacheFilePath() {
    try {
        const dir = getVideoProxyCacheDir();
        return dir ? path.join(dir, "wallpaper_metrics_cache.json") : "";
    } catch {
        return "";
    }
}
function loadWallpaperMetricsCacheFromDiskOnce() {
    if (_wallpaperMetricsDiskLoaded) return;
    _wallpaperMetricsDiskLoaded = true;
    try {
        const fp = getWallpaperMetricsCacheFilePath();
        if (!fp || !fs.existsSync(fp)) return;
        const raw = fs.readFileSync(fp, "utf8");
        if (!raw || raw.length > 256 * 1024) return;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== "object") return;
        for (const [k, v] of Object.entries(parsed)) {
            if (_wallpaperMetricsCache.size >= MAX_WALLPAPER_METRICS_CACHE) break;
            const clean = sanitizeWallpaperMetricsEntry({ ...(v && typeof v === "object" ? v : {}), id: k });
            if (clean) _wallpaperMetricsCache.set(clean.id, clean);
        }
    } catch {}
}
function persistWallpaperMetricsCacheToDisk() {
    try {
        const fp = getWallpaperMetricsCacheFilePath();
        if (!fp) return;
        const dir = path.dirname(fp);
        fs.mkdirSync(dir, { recursive: true });
        const obj = {};
        for (const [k, v] of _wallpaperMetricsCache.entries()) {
            obj[k] = {
                adaptiveRgb: v.adaptiveRgb || "",
                brightLuma: v.brightLuma,
                darkLuma: v.darkLuma,
                lumaBoost: v.lumaBoost,
            };
        }
        atomicWriteFileSync(fp, JSON.stringify(obj));
    } catch {}
}
function sanitizeWallpaperMetricsEntry(raw) {
    if (!raw || typeof raw !== "object") return null;
    const id = typeof raw.id === "string" ? raw.id.trim().slice(0, 260) : "";
    if (!id) return null;
    const adaptiveRgb = typeof raw.adaptiveRgb === "string" && /^\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*$/.test(raw.adaptiveRgb)
        ? raw.adaptiveRgb.trim()
        : "";
    const brightLuma = Number.isFinite(Number(raw.brightLuma)) ? Math.max(0, Math.min(255, Math.round(Number(raw.brightLuma)))) : null;
    const darkLuma = Number.isFinite(Number(raw.darkLuma)) ? Math.max(0, Math.min(255, Math.round(Number(raw.darkLuma)))) : null;
    const lumaBoost = Number.isFinite(Number(raw.lumaBoost)) ? Math.max(0, Math.min(0.92, Math.round(Number(raw.lumaBoost) * 1000) / 1000)) : null;
    if (!adaptiveRgb && brightLuma === null && darkLuma === null && lumaBoost === null) return null;
    return { id, adaptiveRgb, brightLuma, darkLuma, lumaBoost, ts: Date.now() };
}
function getCachedWallpaperMetrics(id) {
    loadWallpaperMetricsCacheFromDiskOnce();
    const key = typeof id === "string" ? id.trim() : "";
    if (!key) return null;
    return _wallpaperMetricsCache.get(key) || null;
}
function setCachedWallpaperMetrics(raw, broadcastSseEvent = null) {
    loadWallpaperMetricsCacheFromDiskOnce();
    const entry = sanitizeWallpaperMetricsEntry(raw);
    if (!entry) return null;
    const prev = _wallpaperMetricsCache.get(entry.id);
    const merged = {
        id: entry.id,
        adaptiveRgb: entry.adaptiveRgb || prev?.adaptiveRgb || "",
        brightLuma: entry.brightLuma !== null ? entry.brightLuma : (prev?.brightLuma ?? null),
        darkLuma: entry.darkLuma !== null ? entry.darkLuma : (prev?.darkLuma ?? null),
        lumaBoost: entry.lumaBoost !== null ? entry.lumaBoost : (prev?.lumaBoost ?? null),
        ts: entry.ts,
    };
    const changed = !prev ||
        prev.adaptiveRgb !== merged.adaptiveRgb ||
        prev.brightLuma !== merged.brightLuma ||
        prev.darkLuma !== merged.darkLuma ||
        prev.lumaBoost !== merged.lumaBoost;
    _wallpaperMetricsCache.set(entry.id, merged);
    if (_wallpaperMetricsCache.size > MAX_WALLPAPER_METRICS_CACHE) {
        const oldestKey = _wallpaperMetricsCache.keys().next().value;
        if (oldestKey) _wallpaperMetricsCache.delete(oldestKey);
    }
    if (changed) {
        persistWallpaperMetricsCacheToDisk();
        if (typeof broadcastSseEvent === "function") {
            try { broadcastSseEvent("wallpaper-metrics", merged); } catch {}
        }
    }
    return merged;
}

function handleWallpaperMetricsRoute({ reqUrl, req, res, broadcastSseEvent }) {
    if (req.method === "GET") {
        const id = reqUrl?.searchParams?.get("id") || "";
        const metrics = id ? getCachedWallpaperMetrics(id) : null;
        sendJson(res, 200, { ok: true, metrics });
        return true;
    }
    if (req.method === "POST") {
        readLimitedJsonBody(req, res, 16 * 1024, (body) => {
            const saved = setCachedWallpaperMetrics(body, broadcastSseEvent);
            if (!res.headersSent) {
                sendJson(res, saved ? 200 : 400, saved ? { ok: true, metrics: saved } : { ok: false, error: "invalid_metrics" });
            }
        });
        return true;
    }
    sendJson(res, 405, { ok: false, error: "method_not_allowed" });
    return true;
}

function buildInjectedJs(profile, theme, port, token = "", opts = {}) {
    const tokenQs = token ? `?t=${encodeURIComponent(token)}` : "";
    let initialMedia = null;
    let initialWallpaperMetrics = null;
    let initialPrivacy = false;
    let initialPrivacyReveal = "modifier";
    let initialPrivacyStyle = "blur";
    let initialPrivacyPaths = true;
    let initialThemeMode = "dark";
    let initialUiContrast = "default";
    let initialNoBlur = false;
    let initialBgMode = "wallpaper";
    let initialWallpaperEnabled = true;
    let initialCustomFonts = [];
    let initialConfig = {};
    try {
        const cfg = mediaScanner.readAppearanceConfig();
        initialConfig = mediaScanner.sanitizeAppearanceConfig(cfg);
        initialPrivacy = Boolean(initialConfig.privacyMode);
        if (initialConfig.privacyRevealMode) initialPrivacyReveal = initialConfig.privacyRevealMode;
        if (initialConfig.privacyHideStyle) initialPrivacyStyle = initialConfig.privacyHideStyle;
        if (typeof initialConfig.privacyHidePaths === "boolean") initialPrivacyPaths = initialConfig.privacyHidePaths;
        if (initialConfig.themeMode) initialThemeMode = initialConfig.themeMode;
        if (initialConfig.uiContrast) initialUiContrast = initialConfig.uiContrast;
        if (typeof initialConfig.reduceBackdropBlur === "boolean") initialNoBlur = initialConfig.reduceBackdropBlur;
        initialBgMode = mediaScanner.resolveBgModeFromConfig(initialConfig);
        initialWallpaperEnabled = initialBgMode !== "solid";
        initialCustomFonts = mediaScanner.scanCustomFonts();
        const items = initialBgMode === "wallpaper" ? mediaScanner.scanWallpapers(false) : [];
        const pick = selectActiveWallpaperItem(items, initialConfig);
        if (pick) {
            const pickSrc = (pick.kind || "video") === "video"
                ? resolveStreamMediaSource(pick, { triggerBuild: false })
                : null;
            const posterCached = (pick.kind || "video") === "video" ? Boolean(getExistingVideoPosterPath(pick)) : false;
            initialMedia = {
                id: pick.id,
                index: pick.index,
                kind: pick.kind || "video",
                src: `http://127.0.0.1:${Number(port)}/stream/${pick.index}${tokenQs}`,
                posterUrl: posterCached ? `http://127.0.0.1:${Number(port)}/poster/${pick.index}${tokenQs}` : "",
                proxyBakedFilter: pickSrc && pickSrc.isProxy ? (pickSrc.bakedFilter || null) : null,
            };
            initialWallpaperMetrics = getCachedWallpaperMetrics(pick.id);
        }
    } catch {}

    const bootJson = JSON.stringify({
        profile,
        port: Number(port),
        apiToken: String(token || ""),
        initialTabVisible: opts?.initialTabVisible !== false,
        baseTheme: theme || mediaScanner.BASE_THEME,
        initialMedia,
        initialWallpaperMetrics,
        initialParallax: bootstrap.getService("tabManager")?.getLastParallaxNorm?.() || null,
        videoEpochMs: _fxEpochs.videoEpochMs,
        weatherEpochMs: _fxEpochs.weatherEpochMs,
        initialPrivacy,
        initialPrivacyReveal,
        initialPrivacyStyle,
        initialPrivacyPaths,
        initialThemeMode,
        initialUiContrast,
        initialNoBlur,
        initialBgMode,
        initialWallpaperEnabled,
        initialCustomFonts,
        initialConfig,
        lightDefaultTintRgb: mediaScanner.LIGHT_DEFAULT_TINT_RGB,
        lightDefaultBgHex: mediaScanner.LIGHT_DEFAULT_BG_HEX,
        darkDefaultBgHex: mediaScanner.DARK_DEFAULT_BG_HEX,
        lightDefaultTextHex: mediaScanner.LIGHT_DEFAULT_TEXT_HEX,
        darkDefaultTextHex: mediaScanner.DARK_DEFAULT_TEXT_HEX,
        lightDefaultAccentHex: mediaScanner.LIGHT_DEFAULT_ACCENT_HEX,
        darkDefaultAccentHex: mediaScanner.DARK_DEFAULT_ACCENT_HEX,
        markdownOverrideCss: buildMarkdownOverrideCss(),
        settingsCss: readWpAsset("styles/settingsModal.css"),
        settingsHtml: readWpAsset("views/settingsModal.html"),
    });

    if (!_wpAssetCache.has(WP_CONTRAST_UMD_PATH)) {
        _wpAssetCache.set(WP_CONTRAST_UMD_PATH, fs.readFileSync(WP_CONTRAST_UMD_PATH, "utf8").replace(/\r\n/g, "\n"));
    }
    const devMode = Boolean(initialConfig.devModeEnabled);
    let tailJs = !devMode ? _assembledJsTailCache : "";
    if (!tailJs) {
        tailJs = [
            _wpAssetCache.get(WP_CONTRAST_UMD_PATH),
            readWpAsset("scripts/browserHoleChrome.js"),
            readWpAsset("scripts/surfaceTagger.js"),
            readWpAsset("scripts/themeRuntime.js"),
            readWpAsset("scripts/settingsModal.js"),
            "})();",
        ].join("\n");
        if (!devMode) _assembledJsTailCache = tailJs;
    }

    return [
        "(() => {",
        `    const __bootPayload = ${bootJson};`,
        '    if (typeof window !== "undefined") window.__AGY_WP_BOOT__ = __bootPayload;',
        "    globalThis.__AGY_WP_BOOT__ = __bootPayload;",
        tailJs,
    ].join("\n");
}

function handleFontsRequest(reqUrl, req, res, opts = {}) {
    const pathname = String(reqUrl?.pathname || "");
    if (!pathname.startsWith("/fonts/")) return false;

    const fontsDir = typeof opts.getFontsDir === "function" ? opts.getFontsDir() : mediaScanner.getCustomFontsDir();
    const broadcast = typeof opts.broadcast === "function" ? opts.broadcast : bootstrap.broadcastSseEvent;

    if (pathname === "/fonts/list" && req.method === "GET") {
        const fonts = mediaScanner.scanCustomFonts(fontsDir);
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        res.end(JSON.stringify({ ok: true, dir: fontsDir, fonts }));
        return true;
    }

    if (pathname === "/fonts/open" && req.method === "POST") {
        const safeDir = mediaScanner.isSafeOpenDirectory(fontsDir);
        if (safeDir) {
            try { electronShell?.openPath?.(fontsDir); } catch {}
        }
        res.writeHead(safeDir ? 200 : 400, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: safeDir, dir: safeDir ? fontsDir : "" }));
        return true;
    }

    if (pathname === "/fonts/add" && req.method === "POST") {
        if (!electronDialog || typeof electronDialog.showOpenDialog !== "function") {
            res.writeHead(501, { "Content-Type": "application/json" });
            res.end('{"ok":false}');
            return true;
        }
        electronDialog.showOpenDialog({
            title: "Выберите файлы шрифтов (.ttf, .otf, .woff, .woff2)",
            properties: ["openFile", "multiSelections"],
            filters: [
                { name: "Шрифты (TTF, OTF, WOFF, WOFF2)", extensions: ["ttf", "otf", "woff", "woff2"] },
            ],
        }).then(async (pick) => {
            let added = 0;
            const addedNames = [];
            if (pick && !pick.canceled && Array.isArray(pick.filePaths) && fontsDir) {
                try { await fs.promises.mkdir(fontsDir, { recursive: true }); } catch {}
                for (const src of pick.filePaths) {
                    try {
                        const cleanName = mediaScanner.sanitizeFontFileName(path.basename(src));
                        if (!cleanName) continue;
                        const st = await fs.promises.lstat(src);
                        if (!st.isFile() || st.size <= 0 || st.size > mediaScanner.MAX_FONT_SIZE_BYTES) continue;
                        const dst = path.join(fontsDir, cleanName);
                        await fs.promises.copyFile(src, dst);
                        added++;
                        addedNames.push(cleanName);
                    } catch {}
                }
            }
            const fonts = mediaScanner.scanCustomFonts(fontsDir);
            const addedFonts = fonts.filter((f) => addedNames.includes(f.fileName));
            if (added > 0) broadcast("fonts", { fonts });
            if (!res.headersSent) {
                res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
                res.end(JSON.stringify({ ok: true, added, addedFonts, dir: fontsDir, fonts }));
            }
        }).catch(() => {
            if (!res.headersSent) {
                res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
                res.end('{"ok":false}');
            }
        });
        return true;
    }

    if (pathname === "/fonts/upload" && req.method === "POST") {
        readLimitedJsonBody(req, res, 36 * 1024 * 1024, (parsed) => {
            const fileName = typeof parsed.fileName === "string" ? parsed.fileName : "";
            const dataBase64 = typeof parsed.dataBase64 === "string" ? parsed.dataBase64 : "";
            const cleanB64 = dataBase64.replace(/^data:[^;]+;base64,/i, "").trim();
            if (!fileName || !cleanB64) {
                res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
                res.end('{"ok":false,"error":"invalid_payload"}');
                return;
            }
            const buf = Buffer.from(cleanB64, "base64");
            let saved = null;
            try {
                saved = mediaScanner.saveCustomFontBuffer(fileName, buf, fontsDir);
            } catch (err) {
                const status = (err && (err.code === "EACCES" || err.code === "EPERM")) ? 403 : 500;
                res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
                res.end(JSON.stringify({ ok: false, error: err?.code || "io_error", message: String(err?.message || err) }));
                return;
            }
            if (!saved) {
                res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
                res.end('{"ok":false,"error":"invalid_font"}');
                return;
            }
            const fonts = mediaScanner.scanCustomFonts(fontsDir);
            broadcast("fonts", { fonts });
            res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ ok: true, font: saved, fonts }));
        });
        return true;
    }

    if (pathname === "/fonts/delete" && req.method === "POST") {
        readLimitedJsonBody(req, res, 64 * 1024, (parsed) => {
            const resolved = mediaScanner.resolveCustomFontFile(String(parsed.fileName || ""), fontsDir);
            if (!resolved) {
                res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
                res.end('{"ok":false,"error":"not_found"}');
                return;
            }
            try {
                fs.unlinkSync(resolved.filePath);
            } catch (err) {
                const status = (err && (err.code === "EACCES" || err.code === "EPERM")) ? 403 : 500;
                res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
                res.end(JSON.stringify({ ok: false, error: err?.code || "io_error", message: String(err?.message || err) }));
                return;
            }
            const fonts = mediaScanner.scanCustomFonts(fontsDir);
            broadcast("fonts", { fonts });
            res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ ok: true, fonts }));
        });
        return true;
    }

    if (req.method === "GET" || req.method === "HEAD") {
        const rawFile = pathname.slice("/fonts/".length);
        const resolved = mediaScanner.resolveCustomFontFile(rawFile, fontsDir);
        if (!resolved) {
            res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
            res.end("Font not found");
            return true;
        }
        res.writeHead(200, {
            "Content-Type": resolved.mime,
            "Content-Length": String(resolved.size),
            "Cache-Control": "public, max-age=31536000, immutable",
        });
        if (req.method === "HEAD") {
            res.end();
            return true;
        }
        const rs = fs.createReadStream(resolved.filePath);
        res.on("close", () => { try { rs.destroy(); } catch {} });
        rs.on("error", () => { try { res.end(); } catch {} });
        rs.pipe(res);
        return true;
    }

    res.writeHead(405, { "Content-Type": "application/json; charset=utf-8" });
    res.end('{"ok":false,"error":"method_not_allowed"}');
    return true;
}

function applyAppearanceConfigObject(rawCfg, { isReset = false, themeOnly = false, broadcastSseEvent } = {}) {
    const cfgPath = mediaScanner.getAppearanceConfigPath();
    const existingRaw = mediaScanner.readAppearanceConfig();
    const existing = (isReset && !themeOnly) ? {} : mediaScanner.sanitizeAppearanceConfig(existingRaw);
    const parsed = themeOnly
        ? mediaScanner.sanitizeThemeAppearanceConfig(rawCfg)
        : mediaScanner.sanitizeAppearanceConfig(rawCfg);
    const nextCfg = Object.assign({}, existing, parsed);
    if (isReset && !themeOnly && parsed.devModeEnabled === undefined && typeof existingRaw.devModeEnabled === "boolean") {
        nextCfg.devModeEnabled = existingRaw.devModeEnabled;
    }

    let unchanged = !isReset;
    if (unchanged) {
        const exKeys = Object.keys(existing);
        const nxKeys = Object.keys(nextCfg);
        if (exKeys.length !== nxKeys.length) {
            unchanged = false;
        } else {
            for (let i = 0; i < nxKeys.length; i++) {
                const k = nxKeys[i];
                const a = existing[k];
                const b = nextCfg[k];
                if (a !== b) {
                    if (Array.isArray(a) && Array.isArray(b)) {
                        if (a.length !== b.length || a.some((v, idx) => v !== b[idx])) { unchanged = false; break; }
                    } else {
                        unchanged = false; break;
                    }
                }
            }
        }
    }
    if (!unchanged) {
        atomicWriteFileSync(cfgPath, JSON.stringify(nextCfg, null, 2), { encoding: "utf8", mode: 0o600 });
        try { mediaScanner.invalidateAppearanceConfigCache?.(); } catch {}
        const tm = bootstrap.getService("tabManager");
        if (tm) {
            if (typeof parsed.showTopTabBar === "boolean") {
                try { tm.setTabBarVisible?.(parsed.showTopTabBar); } catch {}
            }
            if (parsed.accountStartupMode === "all_open") {
                try { tm.persistTabSessionSnapshot?.(true); } catch {}
            }
            if (
                typeof parsed.privacyMode === "boolean" ||
                typeof parsed.privacyRevealMode === "string" ||
                typeof parsed.privacyHidePaths === "boolean" ||
                typeof parsed.privacyHideStyle === "string" ||
                typeof parsed.primaryAccountId === "string" ||
                isReset
            ) {
                try { tm.updateWindowTitle?.(); tm.syncPrivacyInputState?.(); } catch {}
            }
            if (
                typeof parsed.themeMode === "string" ||
                typeof parsed.bgMode === "string" ||
                typeof parsed.useCustomBg === "boolean" ||
                typeof parsed.darkUseCustomBg === "boolean" ||
                typeof parsed.lightUseCustomBg === "boolean" ||
                typeof parsed.darkCustomBgHex === "string" ||
                typeof parsed.lightCustomBgHex === "string" ||
                isReset ||
                themeOnly
            ) {
                try {
                    if (typeof tm.updateThemeChrome === "function") tm.updateThemeChrome();
                    else tm.updateTitleBarOverlay?.();
                } catch {}
            }
            if (
                typeof parsed.globalShortcutsEnabled === "boolean" ||
                typeof parsed.globalShortcutTabs === "boolean" ||
                typeof parsed.globalShortcutPrivacy === "boolean" ||
                typeof parsed.globalShortcutSummon === "boolean" ||
                isReset
            ) {
                try {
                    const st = tm.syncGlobalShortcuts?.(nextCfg);
                    if (st && typeof broadcastSseEvent === "function") broadcastSseEvent("shortcuts", st);
                } catch {}
            }
        }
        if (typeof broadcastSseEvent === "function") broadcastSseEvent("config", nextCfg);
    }
    if (typeof parsed.fontSizePx === "number" || isReset) {
        applyLiveUiScale(nextCfg);
    }
    return { nextCfg, unchanged };
}

function applyLiveUiScale(raw) {
    const rawVal = raw && typeof raw === "object" ? raw.fontSizePx : raw;
    const n = Number(rawVal);
    const fSize = Number.isFinite(n) ? Math.max(12, Math.min(18, Math.round(n))) : 14;
    const scaleCfg = { fontSizePx: fSize };
    let uiScale = Math.round((fSize / 14) * 10000) / 10000;
    try {
        const tm = bootstrap.getService("tabManager");
        const s = tm?.applyUiScaleFromConfig?.(scaleCfg);
        if (Number.isFinite(s) && s > 0) uiScale = s;
    } catch {}
    try {
        const s2 = bootstrap.getService("windowRegistry")?.applyUiScaleToSingleWindows?.(scaleCfg);
        if (Number.isFinite(s2) && s2 > 0) uiScale = s2;
    } catch {}
    return { fontSizePx: fSize, uiScale };
}

function handleUiScaleRoute({ req, res }) {
    if (req.method !== "POST") return false;
    readLimitedJsonBody(req, res, 16 * 1024, (raw) => {
        const applied = applyLiveUiScale(raw);
        if (!res.headersSent) {
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: true, fontSizePx: applied.fontSizePx, uiScale: applied.uiScale }));
        }
    });
    return true;
}

function handleConfigRoute({ req, res, broadcastSseEvent }) {
    const cfgPath = mediaScanner.getAppearanceConfigPath();
    if (req.method === "POST") {
        readLimitedJsonBody(req, res, 1024 * 1024, (rawCfg) => {
            const isReset = Boolean(rawCfg && rawCfg._reset === true);
            const { unchanged } = applyAppearanceConfigObject(rawCfg, { isReset, broadcastSseEvent });
            if (!res.headersSent) {
                res.writeHead(200, { "Content-Type": "application/json" });
                res.end(unchanged ? '{"ok":true,"unchanged":true}' : '{"ok":true}');
            }
        });
        return true;
    }
    const data = mediaScanner.readAppearanceConfig();
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify(data));
    return true;
}

function getExtrasPluginApi() {
    return bootstrap.getService("extrasPlugin") || extrasPlugin;
}

function buildThemeBundle(name = "") {
    const appearanceRaw = mediaScanner.readAppearanceConfig();
    const appearance = mediaScanner.sanitizeThemeAppearanceConfig(appearanceRaw);
    const out = {
        schema: mediaScanner.THEME_BUNDLE_SCHEMA,
        exportedAt: new Date().toISOString(),
        appearance,
    };
    if (typeof name === "string" && name.trim()) {
        out.name = name.trim().slice(0, 80);
    }
    return out;
}

function buildSettingsBundle() {
    const exApi = getExtrasPluginApi();
    const appearanceRaw = mediaScanner.readAppearanceConfig();
    const appearance = mediaScanner.sanitizeAppearanceConfig(appearanceRaw);
    const extrasRaw = typeof exApi.readExtrasConfigSync === "function" ? exApi.readExtrasConfigSync() : {};
    const sanitizedExtras = typeof exApi.sanitizeExtrasConfig === "function" ? exApi.sanitizeExtrasConfig(extrasRaw) : {};
    const extras = typeof exApi.stripExtrasSessionFlags === "function"
        ? exApi.stripExtrasSessionFlags(sanitizedExtras)
        : sanitizedExtras;
    const modules = pluginHost.loadModuleState({ sharedDir: mediaScanner.getUserConfigDir() });
    return {
        schema: mediaScanner.SETTINGS_BUNDLE_SCHEMA,
        exportedAt: new Date().toISOString(),
        appearance,
        extras,
        modules,
    };
}

function applySettingsBundle(rawBundle, { broadcastSseEvent, applyModules = false } = {}) {
    if (!rawBundle || typeof rawBundle !== "object" || Array.isArray(rawBundle)) {
        return { ok: false, error: "invalid_bundle" };
    }
    const isThemeBundle = rawBundle.schema === mediaScanner.THEME_BUNDLE_SCHEMA;
    if (isThemeBundle) {
        const themeSrc = rawBundle.appearance && typeof rawBundle.appearance === "object" && !Array.isArray(rawBundle.appearance)
            ? rawBundle.appearance
            : rawBundle;
        applyAppearanceConfigObject(themeSrc, { isReset: false, themeOnly: true, broadcastSseEvent });
        return {
            ok: true,
            kind: "theme",
            schema: mediaScanner.THEME_BUNDLE_SCHEMA,
            bundle: buildSettingsBundle(),
            themeBundle: buildThemeBundle(rawBundle.name || ""),
        };
    }

    const hasEnvelope = rawBundle.schema === mediaScanner.SETTINGS_BUNDLE_SCHEMA ||
        (rawBundle.appearance && typeof rawBundle.appearance === "object") ||
        (rawBundle.extras && typeof rawBundle.extras === "object");

    const appearanceSrc = rawBundle.appearance && typeof rawBundle.appearance === "object"
        ? rawBundle.appearance
        : (!hasEnvelope ? rawBundle : null);

    if (appearanceSrc && typeof appearanceSrc === "object" && !Array.isArray(appearanceSrc)) {
        applyAppearanceConfigObject(appearanceSrc, { isReset: true, broadcastSseEvent });
    }

    if (rawBundle.extras && typeof rawBundle.extras === "object" && !Array.isArray(rawBundle.extras)) {
        const exApi = getExtrasPluginApi();
        const existingExtras = typeof exApi.readExtrasConfigSync === "function" ? exApi.readExtrasConfigSync() : {};
        const merged = typeof exApi.mergeExtrasConfig === "function"
            ? exApi.mergeExtrasConfig(existingExtras, { ...rawBundle.extras, _reset: true })
            : rawBundle.extras;
        if (typeof exApi.writeExtrasConfigSync === "function") {
            exApi.writeExtrasConfigSync(merged);
        }
        if (typeof broadcastSseEvent === "function") {
            broadcastSseEvent("extras", merged);
        }
    }

    if (applyModules && rawBundle.modules && typeof rawBundle.modules === "object" && !Array.isArray(rawBundle.modules)) {
        try {
            pluginHost.saveModuleState(rawBundle.modules, { sharedDir: mediaScanner.getUserConfigDir() });
        } catch {}
    }

    return { ok: true, kind: "settings", schema: mediaScanner.SETTINGS_BUNDLE_SCHEMA, bundle: buildSettingsBundle() };
}

function handleSettingsExportRoute({ reqUrl, req, res }) {
    if (req.method !== "GET") {
        sendJson(res, 405, { ok: false, error: "method_not_allowed" });
        return true;
    }
    const kind = reqUrl?.searchParams?.get("kind") === "theme" ? "theme" : "settings";
    const name = reqUrl?.searchParams?.get("name") || "";
    const bundle = kind === "theme" ? buildThemeBundle(name) : buildSettingsBundle();
    sendJson(res, 200, {
        ok: true,
        kind,
        bundle,
        userConfigDir: mediaScanner.getUserConfigDir(),
        presetsDir: mediaScanner.getPresetsDir(),
    });
    return true;
}

function handleSettingsExportSaveRoute({ req, res }) {
    if (req.method !== "POST") {
        sendJson(res, 405, { ok: false, error: "method_not_allowed" });
        return true;
    }
    readLimitedJsonBody(req, res, 256 * 1024, (body) => {
        const kind = body && body.kind === "theme" ? "theme" : "settings";
        const bundle = kind === "theme" ? buildThemeBundle(body?.name || "") : buildSettingsBundle();
        const presetsDir = mediaScanner.getPresetsDir();
        const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
        const defaultName = kind === "theme"
            ? `ave-maria-theme-${stamp}.agy-theme.json`
            : `ave-maria-settings-${stamp}.agy-settings.json`;

        if (body && body.saveInPresets === true) {
            const rawName = String(body.fileName || defaultName).trim();
            const base = path.basename(rawName).replace(/[^a-zA-Z0-9._-]/g, "_");
            const safeName = base.toLowerCase().endsWith(".json") ? base : `${base || defaultName}.json`;
            const dst = path.resolve(presetsDir, safeName);
            const rel = path.relative(path.resolve(presetsDir), dst);
            if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
                sendJson(res, 400, { ok: false, error: "invalid_path" });
                return;
            }
            atomicWriteFileSync(dst, JSON.stringify(bundle, null, 2), { encoding: "utf8", mode: 0o600, ensureDir: false });
            sendJson(res, 200, { ok: true, kind, path: dst, fileName: safeName });
            return;
        }

        if (!electronDialog || typeof electronDialog.showSaveDialog !== "function") {
            const dst = path.resolve(presetsDir, defaultName);
            atomicWriteFileSync(dst, JSON.stringify(bundle, null, 2), { encoding: "utf8", mode: 0o600, ensureDir: false });
            sendJson(res, 200, { ok: true, kind, path: dst, fileName: defaultName, fallback: true });
            return;
        }

        electronDialog.showSaveDialog({
            title: kind === "theme" ? "Экспорт темы Ave Maria" : "Экспорт настроек Ave Maria",
            defaultPath: path.join(presetsDir, defaultName),
            filters: [{ name: kind === "theme" ? "Ave Maria Theme JSON" : "Ave Maria Settings JSON", extensions: ["json"] }],
        }).then((pick) => {
            if (!pick || pick.canceled || !pick.filePath) {
                sendJson(res, 200, { ok: false, canceled: true });
                return;
            }
            const dst = path.resolve(pick.filePath);
            atomicWriteFileSync(dst, JSON.stringify(bundle, null, 2), { encoding: "utf8", mode: 0o600, ensureDir: false });
            sendJson(res, 200, { ok: true, kind, path: dst, fileName: path.basename(dst) });
        }).catch(() => {
            if (!res.headersSent) sendJson(res, 500, { ok: false, error: "save_failed" });
        });
    });
    return true;
}

function handleSettingsImportRoute({ req, res, broadcastSseEvent, authRole }) {
    if (req.method !== "POST") {
        sendJson(res, 405, { ok: false, error: "method_not_allowed" });
        return true;
    }
    const canApplyModules = authRole === "shell";
    readLimitedJsonBody(req, res, 2 * 1024 * 1024, (body) => {
        if (body && body.pickFile === true) {
            if (!electronDialog || typeof electronDialog.showOpenDialog !== "function") {
                sendJson(res, 501, { ok: false, error: "dialog_unavailable" });
                return;
            }
            electronDialog.showOpenDialog({
                title: "Импорт темы или настроек Ave Maria",
                defaultPath: mediaScanner.getPresetsDir(),
                properties: ["openFile"],
                filters: [{ name: "Ave Maria Theme / Settings JSON", extensions: ["json"] }],
            }).then((pick) => {
                if (!pick || pick.canceled || !Array.isArray(pick.filePaths) || !pick.filePaths[0]) {
                    sendJson(res, 200, { ok: false, canceled: true });
                    return;
                }
                const fp = path.resolve(pick.filePaths[0]);
                const st = fs.lstatSync(fp);
                if (!st.isFile() || st.isSymbolicLink() || st.size > 2 * 1024 * 1024) {
                    sendJson(res, 400, { ok: false, error: "file_too_large" });
                    return;
                }
                const parsed = JSON.parse(fs.readFileSync(fp, "utf8"));
                const applied = applySettingsBundle(parsed, {
                    broadcastSseEvent,
                    applyModules: canApplyModules && Boolean(body.applyModules),
                });
                sendJson(res, applied.ok ? 200 : 400, { ...applied, path: fp });
            }).catch(() => {
                if (!res.headersSent) sendJson(res, 400, { ok: false, error: "import_failed" });
            });
            return;
        }

        const payload = body && body.bundle && typeof body.bundle === "object" ? body.bundle : body;
        if (body?.applyModules && !canApplyModules) {
            sendJson(res, 403, { ok: false, error: "shell_token_required" });
            return;
        }
        const applied = applySettingsBundle(payload, {
            broadcastSseEvent,
            applyModules: canApplyModules && Boolean(body?.applyModules),
        });
        sendJson(res, applied.ok ? 200 : 400, applied);
    });
    return true;
}

function handleSettingsPresetsListRoute({ req, res }) {
    if (req.method !== "GET") {
        sendJson(res, 405, { ok: false, error: "method_not_allowed" });
        return true;
    }
    sendJson(res, 200, {
        ok: true,
        dir: mediaScanner.getPresetsDir(),
        presets: mediaScanner.listAppearancePresets(),
    });
    return true;
}

function handleSettingsPresetsSaveRoute({ req, res }) {
    if (req.method !== "POST") {
        sendJson(res, 405, { ok: false, error: "method_not_allowed" });
        return true;
    }
    readLimitedJsonBody(req, res, 256 * 1024, (body) => {
        const cleanName = typeof body?.name === "string" ? body.name.trim().slice(0, 80) : "";
        if (!cleanName && !body?.id) {
            sendJson(res, 400, { ok: false, error: "missing_name" });
            return;
        }
        const kind = body?.kind === "settings" ? "settings" : "theme";
        const bundle = kind === "settings" ? buildSettingsBundle() : buildThemeBundle(cleanName);
        const resSave = mediaScanner.saveAppearancePreset({ id: body?.id || "", name: cleanName, bundle });
        if (!resSave.ok) {
            sendJson(res, 400, resSave);
            return;
        }
        sendJson(res, 200, {
            ...resSave,
            presets: mediaScanner.listAppearancePresets(),
        });
    });
    return true;
}

function handleSettingsPresetsApplyRoute({ req, res, broadcastSseEvent, authRole }) {
    if (req.method !== "POST") {
        sendJson(res, 405, { ok: false, error: "method_not_allowed" });
        return true;
    }
    const canApplyModules = authRole === "shell";
    readLimitedJsonBody(req, res, 16 * 1024, (body) => {
        if (body?.applyModules && !canApplyModules) {
            sendJson(res, 403, { ok: false, error: "shell_token_required" });
            return;
        }
        const id = typeof body?.id === "string" ? body.id.trim() : "";
        const rec = mediaScanner.readAppearancePreset(id);
        if (!rec) {
            sendJson(res, 404, { ok: false, error: "preset_not_found" });
            return;
        }
        const applied = applySettingsBundle(rec.bundle, {
            broadcastSseEvent,
            applyModules: canApplyModules && Boolean(body?.applyModules),
        });
        sendJson(res, applied.ok ? 200 : 400, { ...applied, presetId: rec.id, presetName: rec.name });
    });
    return true;
}

function handleSettingsPresetsDeleteRoute({ req, res }) {
    if (req.method !== "POST") {
        sendJson(res, 405, { ok: false, error: "method_not_allowed" });
        return true;
    }
    readLimitedJsonBody(req, res, 16 * 1024, (body) => {
        const id = typeof body?.id === "string" ? body.id.trim() : "";
        const resDel = mediaScanner.deleteAppearancePreset(id);
        sendJson(res, resDel.ok ? 200 : 404, {
            ...resDel,
            presets: mediaScanner.listAppearancePresets(),
        });
    });
    return true;
}

function handleDevInfoRoute({ req, res }) {
    if (req.method !== "GET") {
        sendJson(res, 405, { ok: false, error: "method_not_allowed" });
        return true;
    }
    const cfg = mediaScanner.readAppearanceConfig();
    sendJson(res, 200, {
        ok: true,
        devModeEnabled: Boolean(cfg.devModeEnabled),
        userConfigDir: mediaScanner.getUserConfigDir(),
        pointerConfigDir: mediaScanner.getPointerConfigDir(),
        patcherRootDir: mediaScanner.getPatcherRootDir(),
        devDumpsDir: mediaScanner.getDevDumpsDir(),
        presetsDir: mediaScanner.getPresetsDir(),
        hasDevDiskAssets: Boolean(resolveDevRendererDir()),
    });
    return true;
}

function handleDevHotAssetsRoute({ req, res }) {
    if (req.method !== "GET") {
        sendJson(res, 405, { ok: false, error: "method_not_allowed" });
        return true;
    }
    const cfg = mediaScanner.readAppearanceConfig();
    if (!cfg.devModeEnabled) {
        sendJson(res, 403, { ok: false, error: "dev_mode_disabled" });
        return true;
    }
    const devDir = resolveDevRendererDir();
    if (!devDir) {
        sendJson(res, 404, { ok: false, error: "patcher_assets_not_found" });
        return true;
    }
    _wpAssetCache.clear();
    const assets = {
        tokensCss: readWpAsset("styles/tokens.css", { forceDisk: true }),
        wallpaperLayerCss: readWpAsset("styles/wallpaperLayer.css", { forceDisk: true }),
        ideSurfacesCss: readWpAsset("styles/ideSurfaces.css", { forceDisk: true }),
        modalsAndPopoversCss: readWpAsset("styles/modalsAndPopovers.css", { forceDisk: true }),
        browserChromeCss: readWpAsset("styles/browserChrome.css", { forceDisk: true }),
        settingsCss: readWpAsset("styles/settingsModal.css", { forceDisk: true }),
        settingsHtml: readWpAsset("views/settingsModal.html", { forceDisk: true }),
        markdownOverrideCss: buildMarkdownOverrideCss(),
    };
    sendJson(res, 200, { ok: true, dir: devDir, assets });
    return true;
}

function handleDevDumpRoute({ req, res }) {
    if (req.method !== "POST") {
        sendJson(res, 405, { ok: false, error: "method_not_allowed" });
        return true;
    }
    const cfg = mediaScanner.readAppearanceConfig();
    if (!cfg.devModeEnabled) {
        sendJson(res, 403, { ok: false, error: "dev_mode_disabled" });
        return true;
    }
    readLimitedJsonBody(req, res, 16 * 1024 * 1024, (body) => {
        const rawContent = typeof body?.content === "string" ? body.content : "";
        if (!rawContent) {
            sendJson(res, 400, { ok: false, error: "empty_dump" });
            return;
        }
        const dumpsDir = mediaScanner.getDevDumpsDir();
        try { fs.mkdirSync(dumpsDir, { recursive: true }); } catch {}
        const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
        const rawName = String(body?.fileName || `dom_dump_${stamp}.txt`).trim();
        const base = path.basename(rawName).replace(/[^a-zA-Z0-9._-]/g, "_");
        const safeName = /\.(txt|json|md|html)$/i.test(base) ? base : `${base || `dom_dump_${stamp}`}.txt`;
        const dst = path.resolve(dumpsDir, safeName);
        const rel = path.relative(path.resolve(dumpsDir), dst);
        if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
            sendJson(res, 400, { ok: false, error: "invalid_path" });
            return;
        }
        const exApi = getExtrasPluginApi();
        const cfgSnapshot = {
            userConfigDir: mediaScanner.getUserConfigDir(),
            pointerConfigDir: mediaScanner.getPointerConfigDir(),
            patcherRootDir: mediaScanner.getPatcherRootDir(),
            appearance: mediaScanner.readAppearanceConfig(),
            extras: typeof exApi.readExtrasConfigSync === "function" ? exApi.readExtrasConfigSync() : {},
            modules: pluginHost.loadModuleState({ sharedDir: mediaScanner.getUserConfigDir() }),
        };
        const header = [
            "================================================================",
            "AVE MARIA ANTIGRAVITY PATCHER — RUNTIME & DOM SNAPSHOT",
            `Timestamp: ${new Date().toISOString()}`,
            `UserConfigDir: ${cfgSnapshot.userConfigDir}`,
            `PatcherRootDir: ${cfgSnapshot.patcherRootDir || "none"}`,
            "================================================================",
            "",
            "[LIVE CONFIGS SNAPSHOT]",
            JSON.stringify(cfgSnapshot, null, 2),
            "",
        ].join("\n");
        const fullText = header + rawContent + "\n";
        atomicWriteFileSync(dst, fullText, { encoding: "utf8", mode: 0o600, ensureDir: false });
        const lineCount = fullText.split("\n").length;
        sendJson(res, 200, {
            ok: true,
            path: dst,
            fileName: safeName,
            bytes: Buffer.byteLength(fullText, "utf8"),
            lines: lineCount,
        });
    });
    return true;
}

let _listRouteCache = { rawItems: null, profile: "", customDir: "", json: "" };

function handleListRoute({ reqUrl, res }) {
    const force = reqUrl.searchParams.get("refresh") === "1";
    const rawItems = mediaScanner.scanWallpapers(force);
    const profile = mediaScanner.getActiveProfile();
    const customDir = mediaScanner.getCustomWallpaperDir();
    if (
        !force &&
        _listRouteCache &&
        _listRouteCache.rawItems === rawItems &&
        _listRouteCache.profile === profile &&
        _listRouteCache.customDir === customDir &&
        _listRouteCache.json
    ) {
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        res.end(_listRouteCache.json);
        return true;
    }
    const capForList = resolveDisplayVideoCap();
    const fpForList = resolveProxyFilterParams();
    const videos = rawItems.map((v) => {
        let proxyBakedFilter = null;
        if (v.kind === "video" && shouldProxyVideoItem(v, capForList)) {
            const ms = resolveStreamMediaSource(v, { cap: capForList, filterParams: fpForList, triggerBuild: false });
            if (ms && ms.isProxy) proxyBakedFilter = ms.bakedFilter || fpForList;
        }
        return {
            index: v.index,
            id: v.id,
            name: v.name,
            folder: v.folder,
            source: v.source || "workshop",
            kind: v.kind,
            duration: v.duration,
            width: v.width,
            height: v.height,
            resLabel: v.resLabel,
            isLowRes: v.isLowRes,
            isMature: v.isMature,
            posterCached: v.kind === "video" ? Boolean(getExistingVideoPosterPath(v)) : true,
            proxyBakedFilter,
        };
    });
    const payloadJson = JSON.stringify({
        profile,
        theme: mediaScanner.BASE_THEME,
        videos,
        customDir,
    });
    _listRouteCache = { rawItems, profile, customDir, json: payloadJson };
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(payloadJson);
    scheduleIdleVideoProxyPrewarm({ delayMs: 12000, broadcastSseEvent: bootstrap.broadcastSseEvent });
    return true;
}

const VIDEO_PROXY_MIN_SOURCE_BYTES = 256 * 1024;
const VIDEO_PROXY_MIN_VALID_BYTES = 32 * 1024;
const VIDEO_PROXY_MAX_CACHE_FILES = 64;
const VIDEO_PROXY_TARGET_FPS = 60;

function resolveVideoProxyProfile(capW, capH) {
    const px = (Number(capW) || 1920) * (Number(capH) || 1080);
    if (px <= 1920 * 1080) return { level: "4.2", maxrate: "12000k", bufsize: "24000k", highBitrateBps: 16 * 1000 * 1000 };
    if (px <= 2560 * 1440) return { level: "5.1", maxrate: "18000k", bufsize: "36000k", highBitrateBps: 24 * 1000 * 1000 };
    return { level: "5.2", maxrate: "26000k", bufsize: "52000k", highBitrateBps: 36 * 1000 * 1000 };
}
const _videoProxyInFlight = new Map();
let _videoPrewarmTimer = null;
let _videoPrewarmGen = 0;
let _ffmpegUnavailable = false;

function resolveDisplayVideoCap(screenOverride = null) {
    const scr = screenOverride || electronScreen;
    try {
        const disp = scr && typeof scr.getPrimaryDisplay === "function" ? scr.getPrimaryDisplay() : null;
        const size = disp && disp.size ? disp.size : (disp && disp.workAreaSize ? disp.workAreaSize : null);
        const sf = Number(disp?.scaleFactor);
        const scale = Number.isFinite(sf) && sf >= 1 && sf <= 4 ? sf : 1;
        const rawW = Number(size?.width) * scale;
        const rawH = Number(size?.height) * scale;
        if (Number.isFinite(rawW) && rawW >= 640 && Number.isFinite(rawH) && rawH >= 360) {
            return {
                width: Math.max(1280, Math.min(3840, Math.round(rawW))),
                height: Math.max(720, Math.min(2160, Math.round(rawH))),
            };
        }
    } catch {}
    return { width: 1920, height: 1080 };
}

function getVideoProxyCacheDir() {
    try {
        const baseDir = mediaScanner.getUserConfigDir();
        return baseDir ? path.join(baseDir, "video_cache") : "";
    } catch {
        return "";
    }
}

function shouldProxyVideoItem(item, cap = resolveDisplayVideoCap()) {
    if (process.env.AGY_DISABLE_VIDEO_PROXY === "1") return false;
    if (!item || item.kind !== "video" || !item.filePath) return false;
    if (Number(item.offset) > 0) return false;
    if (!Number.isFinite(item.size) || item.size < VIDEO_PROXY_MIN_SOURCE_BYTES) return false;
    const w = Number(item.width) || 0;
    const h = Number(item.height) || 0;
    if (w <= 0 || h <= 0) return false;
    const maxW = Number(cap?.width) || 1920;
    const maxH = Number(cap?.height) || 1080;
    if (w > maxW + 16 || h > maxH + 16) return true;
    const dur = Number(item.duration) || 0;
    const prof = resolveVideoProxyProfile(maxW, maxH);
    if (dur >= 3 && Number.isFinite(item.size) && (item.size * 8) / dur > prof.highBitrateBps) {
        return true;
    }
    return false;
}

function resolveProxyFilterParams(cfgOverride = null) {
    let cfg = cfgOverride;
    if (!cfg) {
        try { cfg = mediaScanner.readAppearanceConfig(); } catch { cfg = {}; }
    }
    const rawSat = Number(cfg?.videoSat);
    const rawCon = Number(cfg?.videoContrast);
    const sat = Number.isFinite(rawSat) ? Math.max(0.2, Math.min(2.5, Math.round(rawSat * 100) / 100)) : 1;
    const con = Number.isFinite(rawCon) ? Math.max(0.2, Math.min(2.5, Math.round(rawCon * 100) / 100)) : 1;
    return { sat, con };
}

function computeVideoProxyCachePath(item, cap, mtimeMs = 0, filterParams = null) {
    const dir = getVideoProxyCacheDir();
    if (!dir || !item?.filePath) return "";
    const fp = filterParams || resolveProxyFilterParams();
    const resolved = path.resolve(item.filePath);
    const normPath = process.platform === "win32" ? resolved.toLowerCase() : resolved;
    const mtimeSec = Math.floor((Number(mtimeMs) || 0) / 1000);
    const sig = [
        normPath,
        String(item.size || 0),
        String(mtimeSec),
        `${Number(cap?.width) || 1920}x${Number(cap?.height) || 1080}`,
        `fps${VIDEO_PROXY_TARGET_FPS}`,
        `sat${fp.sat.toFixed(2)}`,
        `con${fp.con.toFixed(2)}`,
        "v3",
    ].join("|");
    const hash = crypto.createHash("sha256").update(sig).digest("hex").slice(0, 20);
    return path.join(dir, `v3_${hash}.mp4`);
}

function pruneVideoProxyCache(dir) {
    if (!dir) return;
    try {
        const names = fs.readdirSync(dir).filter((name) => name.endsWith(".mp4") && !name.includes(".tmp."));
        const entries = [];
        for (const name of names) {
            const full = path.join(dir, name);
            if (!name.startsWith("v3_")) {
                try { fs.unlinkSync(full); } catch {}
                continue;
            }
            try {
                const st = fs.statSync(full);
                entries.push({ full, mtimeMs: st.mtimeMs || 0 });
            } catch {}
        }
        entries.sort((a, b) => b.mtimeMs - a.mtimeMs);
        for (let i = VIDEO_PROXY_MAX_CACHE_FILES; i < entries.length; i++) {
            try { fs.unlinkSync(entries[i].full); } catch {}
        }
    } catch {}
}

function scheduleVideoProxyBuild(item, cap, proxyPath, spawnImpl = spawn, onReady = null, buildOpts = {}) {
    if (_ffmpegUnavailable || !item?.filePath || !proxyPath) return false;
    if (_videoProxyInFlight.has(proxyPath) || _videoProxyInFlight.size >= 1) return false;
    const dir = path.dirname(proxyPath);
    try { fs.mkdirSync(dir, { recursive: true }); } catch { return false; }
    const tmpPath = `${proxyPath}.${process.pid}.tmp.mp4`;
    const maxW = Math.max(1280, Math.min(3840, Number(cap?.width) || 1920));
    const maxH = Math.max(720, Math.min(2160, Number(cap?.height) || 1080));
    const prof = resolveVideoProxyProfile(maxW, maxH);
    const threads = Math.max(1, Math.min(4, Number(buildOpts?.threads) || 2));
    const fp = buildOpts?.filterParams || resolveProxyFilterParams();
    const scaleFilter = `scale='min(${maxW},iw)':'min(${maxH},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos`;
    const hasEq = Math.abs(fp.sat - 1) > 0.01 || Math.abs(fp.con - 1) > 0.01;
    const vfChain = hasEq
        ? `${scaleFilter},eq=contrast=${fp.con.toFixed(2)}:saturation=${fp.sat.toFixed(2)}`
        : scaleFilter;
    const args = [
        "-nostdin",
        "-y",
        "-loglevel", "error",
        "-i", item.filePath,
        "-an",
        "-sn",
        "-dn",
        "-vf", vfChain,
        "-r", String(VIDEO_PROXY_TARGET_FPS),
        "-c:v", "libx264",
        "-profile:v", "high",
        "-level", prof.level,
        "-refs", "2",
        "-preset", "veryfast",
        "-crf", "18",
        "-maxrate", prof.maxrate,
        "-bufsize", prof.bufsize,
        "-pix_fmt", "yuv420p",
        "-threads", String(threads),
        "-movflags", "+faststart",
        tmpPath,
    ];
    try {
        const child = spawnImpl("ffmpeg", args, {
            stdio: "ignore",
            windowsHide: true,
        });
        if (!child) return false;
        // Lower OS scheduler priority so background transcoding never competes with games or UI
        if (child.pid && typeof os.setPriority === "function") {
            try {
                const lowPrio = os.constants?.priority?.PRIORITY_LOW ?? 19;
                os.setPriority(child.pid, lowPrio);
            } catch {}
        }
        _videoProxyInFlight.set(proxyPath, child);
        const cleanupTmp = () => {
            try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
        };
        const finishHooks = (ok) => {
            if (typeof buildOpts?.onSettled === "function") {
                try { buildOpts.onSettled(ok); } catch {}
            }
        };
        child.once?.("error", (err) => {
            _videoProxyInFlight.delete(proxyPath);
            cleanupTmp();
            if (err && (err.code === "ENOENT" || err.code === "EACCES")) {
                _ffmpegUnavailable = true;
            }
            finishHooks(false);
        });
        child.once?.("close", (code) => {
            _videoProxyInFlight.delete(proxyPath);
            if (code === 0) {
                try {
                    const st = fs.statSync(tmpPath);
                    if (st && st.isFile() && st.size >= VIDEO_PROXY_MIN_VALID_BYTES) {
                        fs.renameSync(tmpPath, proxyPath);
                        pruneVideoProxyCache(dir);
                        _listRouteCache = { rawItems: null, profile: "", customDir: "", json: "" };
                        ensureVideoPosterBuild(item, { spawnImpl });
                        if (typeof onReady === "function") {
                            try { onReady({ id: item.id, index: item.index, proxyPath, bakedFilter: fp, ts: Date.now() }); } catch {}
                        }
                        finishHooks(true);
                        return;
                    }
                } catch {}
            }
            cleanupTmp();
            finishHooks(false);
        });
        child.unref?.();
        return true;
    } catch {
        return false;
    }
}

function getPendingVideoProxyItems(items, cap = resolveDisplayVideoCap(), filterParams = null) {
    if (!Array.isArray(items) || items.length === 0) return [];
    const fp = filterParams || resolveProxyFilterParams();
    const pending = [];
    for (const item of items) {
        if (!shouldProxyVideoItem(item, cap)) continue;
        let mtimeMs = 0;
        try {
            const st = fs.statSync(item.filePath);
            if (!st || !st.isFile()) continue;
            mtimeMs = st.mtimeMs || 0;
        } catch {
            continue;
        }
        const proxyPath = computeVideoProxyCachePath(item, cap, mtimeMs, fp);
        if (!proxyPath || _videoProxyInFlight.has(proxyPath)) continue;
        try {
            const pst = fs.statSync(proxyPath);
            if (pst && pst.isFile() && pst.size >= VIDEO_PROXY_MIN_VALID_BYTES) continue;
        } catch {}
        pending.push({ item, proxyPath, filterParams: fp, sortWeight: (Number(item.duration) > 0 ? Number(item.duration) : (Number(item.size) || 0) / (1024 * 1024)) });
    }
    pending.sort((a, b) => a.sortWeight - b.sortWeight);
    return pending;
}

function clearIdleVideoProxyPrewarmTimer() {
    if (_videoPrewarmTimer) {
        try { clearTimeout(_videoPrewarmTimer); } catch {}
        _videoPrewarmTimer = null;
    }
}

function scheduleIdleVideoProxyPrewarm(opts = {}) {
    if (_ffmpegUnavailable) return false;
    if (process.env.AGY_DISABLE_VIDEO_PROXY === "1" || process.env.AGY_DISABLE_VIDEO_PREWARM === "1") return false;
    if (_videoPrewarmTimer || _videoProxyInFlight.size > 0) return false;
    const gen = _videoPrewarmGen;
    const delayMs = Math.max(0, Number(opts.delayMs ?? 12000));
    const runNext = () => {
        _videoPrewarmTimer = null;
        if (gen !== _videoPrewarmGen || _ffmpegUnavailable || _videoProxyInFlight.size > 0) return;
        const cap = opts.cap || resolveDisplayVideoCap(opts.screen);
        const fp = opts.filterParams || resolveProxyFilterParams();
        const items = Array.isArray(opts.items) ? opts.items : mediaScanner.scanWallpapers(false);
        const pending = getPendingVideoProxyItems(items, cap, fp);
        if (pending.length === 0) return;
        const next = pending[0];
        const broadcastFn = typeof opts.broadcastSseEvent === "function" ? opts.broadcastSseEvent : null;
        const started = scheduleVideoProxyBuild(
            next.item,
            cap,
            next.proxyPath,
            opts.spawnImpl || spawn,
            (info) => {
                if (typeof opts.onReady === "function") opts.onReady(info);
                if (broadcastFn) {
                    try { broadcastFn("video-proxy-ready", { id: info.id, index: info.index, bakedFilter: info.bakedFilter, ts: info.ts }); } catch {}
                }
            },
            {
                threads: 1,
                filterParams: fp,
                onSettled: () => {
                    if (gen === _videoPrewarmGen && !_ffmpegUnavailable && pending.length > 1) {
                        scheduleIdleVideoProxyPrewarm({ ...opts, delayMs: Math.max(50, Number(opts.cooldownMs ?? 3000)), immediate: false });
                    }
                },
            }
        );
        if (!started && pending.length > 1 && gen === _videoPrewarmGen) {
            scheduleIdleVideoProxyPrewarm({ ...opts, delayMs: Math.max(50, Number(opts.cooldownMs ?? 5000)), immediate: false });
        }
    };
    if (delayMs === 0 && opts.immediate === true) {
        runNext();
        return true;
    }
    _videoPrewarmTimer = setTimeout(runNext, delayMs);
    if (_videoPrewarmTimer && typeof _videoPrewarmTimer.unref === "function") _videoPrewarmTimer.unref();
    return true;
}

function resolveStreamMediaSource(item, opts = {}) {
    const base = {
        filePath: item.filePath,
        offset: item.offset || 0,
        size: item.size,
        mime: item.mime || "video/mp4",
        isProxy: false,
        bakedFilter: null,
    };
    if (opts.raw === true) return base;
    const cap = opts.cap || resolveDisplayVideoCap(opts.screen);
    if (!shouldProxyVideoItem(item, cap)) return base;
    let mtimeMs = 0;
    try {
        const st = fs.statSync(item.filePath);
        mtimeMs = st?.mtimeMs || 0;
    } catch {
        return base;
    }
    const fp = opts.filterParams || resolveProxyFilterParams();
    const proxyPath = computeVideoProxyCachePath(item, cap, mtimeMs, fp);
    if (!proxyPath) return base;
    try {
        const pst = fs.statSync(proxyPath);
        if (pst && pst.isFile() && pst.size >= VIDEO_PROXY_MIN_VALID_BYTES) {
            return {
                filePath: proxyPath,
                offset: 0,
                size: pst.size,
                mime: "video/mp4",
                isProxy: true,
                bakedFilter: fp,
            };
        }
    } catch {}
    if (opts.triggerBuild !== false) {
        scheduleVideoProxyBuild(item, cap, proxyPath, opts.spawnImpl || spawn, opts.onReady || null, { filterParams: fp });
    }
    return base;
}

const VIDEO_POSTER_MIN_VALID_BYTES = 1024;
const VIDEO_POSTER_MAX_CACHE_FILES = 64;
const _videoPosterInFlight = new Map();

function pruneVideoPosterCache(dir) {
    if (!dir) return;
    try {
        const names = fs.readdirSync(dir).filter((name) => name.startsWith("poster_") && name.endsWith(".jpg") && !name.includes(".tmp."));
        if (names.length <= VIDEO_POSTER_MAX_CACHE_FILES) return;
        const entries = [];
        for (const name of names) {
            const full = path.join(dir, name);
            try {
                const st = fs.statSync(full);
                entries.push({ full, mtimeMs: st.mtimeMs || 0 });
            } catch {}
        }
        entries.sort((a, b) => b.mtimeMs - a.mtimeMs);
        for (let i = VIDEO_POSTER_MAX_CACHE_FILES; i < entries.length; i++) {
            try { fs.unlinkSync(entries[i].full); } catch {}
        }
    } catch {}
}

function computeVideoPosterCachePath(item, mtimeMs = 0) {
    const dir = getVideoProxyCacheDir();
    if (!dir || !item?.filePath) return "";
    const resolved = path.resolve(item.filePath);
    const normPath = process.platform === "win32" ? resolved.toLowerCase() : resolved;
    const mtimeSec = Math.floor((Number(mtimeMs) || 0) / 1000);
    const sig = [normPath, String(item.size || 0), String(mtimeSec), "poster_v1"].join("|");
    const hash = crypto.createHash("sha256").update(sig).digest("hex").slice(0, 20);
    return path.join(dir, `poster_${hash}.jpg`);
}

function getExistingVideoPosterPath(item) {
    if (!item || item.kind !== "video" || !item.filePath || Number(item.offset) > 0) return "";
    let mtimeMs = 0;
    try {
        const st = fs.statSync(item.filePath);
        if (!st || !st.isFile()) return "";
        mtimeMs = st.mtimeMs || 0;
    } catch {
        return "";
    }
    const posterPath = computeVideoPosterCachePath(item, mtimeMs);
    if (!posterPath) return "";
    try {
        const pst = fs.statSync(posterPath);
        if (pst && pst.isFile() && pst.size >= VIDEO_POSTER_MIN_VALID_BYTES) return posterPath;
    } catch {}
    return "";
}

function ensureVideoPosterBuild(item, opts = {}) {
    if (_ffmpegUnavailable || process.env.AGY_DISABLE_VIDEO_PROXY === "1") return false;
    if (!item || item.kind !== "video" || !item.filePath || Number(item.offset) > 0) return false;
    let mtimeMs = 0;
    try {
        const st = fs.statSync(item.filePath);
        if (!st || !st.isFile()) return false;
        mtimeMs = st.mtimeMs || 0;
    } catch {
        return false;
    }
    const posterPath = computeVideoPosterCachePath(item, mtimeMs);
    if (!posterPath || _videoPosterInFlight.has(posterPath) || _videoPosterInFlight.size >= 1) return false;
    try {
        const pst = fs.statSync(posterPath);
        if (pst && pst.isFile() && pst.size >= VIDEO_POSTER_MIN_VALID_BYTES) return false;
    } catch {}
    const dir = path.dirname(posterPath);
    try { fs.mkdirSync(dir, { recursive: true }); } catch { return false; }
    const tmpPath = `${posterPath}.${process.pid}.tmp.jpg`;
    const spawnImpl = opts.spawnImpl || spawn;
    const seekSec = Number(item.duration) >= 1.5 ? "0.5" : "0";
    const args = [
        "-nostdin",
        "-y",
        "-loglevel", "error",
        "-ss", seekSec,
        "-i", item.filePath,
        "-frames:v", "1",
        "-vf", "scale='min(1920,iw)':'min(1080,ih)':force_original_aspect_ratio=decrease",
        "-q:v", "4",
        tmpPath,
    ];
    try {
        const child = spawnImpl("ffmpeg", args, { stdio: "ignore", windowsHide: true });
        if (!child) return false;
        if (child.pid && typeof os.setPriority === "function") {
            try { os.setPriority(child.pid, os.constants?.priority?.PRIORITY_LOW ?? 19); } catch {}
        }
        _videoPosterInFlight.set(posterPath, child);
        const cleanupTmp = () => {
            try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
        };
        child.once?.("error", (err) => {
            _videoPosterInFlight.delete(posterPath);
            cleanupTmp();
            if (err && (err.code === "ENOENT" || err.code === "EACCES")) _ffmpegUnavailable = true;
        });
        child.once?.("close", (code) => {
            _videoPosterInFlight.delete(posterPath);
            if (code === 0) {
                try {
                    const st = fs.statSync(tmpPath);
                    if (st && st.isFile() && st.size >= VIDEO_POSTER_MIN_VALID_BYTES) {
                        fs.renameSync(tmpPath, posterPath);
                        pruneVideoPosterCache(dir);
                        return;
                    }
                } catch {}
            }
            cleanupTmp();
        });
        child.unref?.();
        return true;
    } catch {
        return false;
    }
}

function saveClientVideoPosterCache(mediaId, dataUrl, broadcastSseEvent = null) {
    const id = String(mediaId || "").trim();
    if (!id) return { ok: false, error: "missing_id" };
    const m = /^data:image\/jpe?g;base64,([A-Za-z0-9+/=\r\n]+)$/i.exec(String(dataUrl || "").trim());
    if (!m) return { ok: false, error: "invalid_poster_data_url" };
    let buf;
    try {
        buf = Buffer.from(m[1], "base64");
    } catch {
        return { ok: false, error: "invalid_base64" };
    }
    if (!buf || buf.length < VIDEO_POSTER_MIN_VALID_BYTES || buf.length > 512 * 1024) {
        return { ok: false, error: "invalid_poster_size" };
    }
    if (buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) {
        return { ok: false, error: "invalid_jpeg_magic" };
    }
    const items = mediaScanner.scanWallpapers(false);
    const item = items.find((x) => x && x.id === id);
    if (!item || item.kind !== "video" || Number(item.offset) > 0 || !item.filePath) {
        return { ok: false, error: "video_not_found" };
    }
    let mtimeMs = 0;
    try {
        const st = fs.statSync(item.filePath);
        if (!st || !st.isFile()) return { ok: false, error: "file_missing" };
        mtimeMs = st.mtimeMs || 0;
    } catch {
        return { ok: false, error: "stat_failed" };
    }
    const posterPath = computeVideoPosterCachePath(item, mtimeMs);
    if (!posterPath) return { ok: false, error: "cache_path_unavailable" };
    try {
        const existing = fs.existsSync(posterPath) ? fs.statSync(posterPath) : null;
        if (existing && existing.isFile() && existing.size >= VIDEO_POSTER_MIN_VALID_BYTES) {
            return { ok: true, alreadyCached: true, index: item.index };
        }
        const dir = path.dirname(posterPath);
        fs.mkdirSync(dir, { recursive: true });
        atomicWriteFileSync(posterPath, buf);
        pruneVideoPosterCache(dir);
        _listRouteCache = { rawItems: null, profile: "", customDir: "", json: "" };
        if (typeof broadcastSseEvent === "function") {
            try { broadcastSseEvent("video-poster-ready", { id: item.id, index: item.index, ts: Date.now() }); } catch {}
        }
        return { ok: true, cached: true, index: item.index };
    } catch {
        return { ok: false, error: "write_failed" };
    }
}

function handlePosterCacheRoute({ req, res, broadcastSseEvent }) {
    if (req.method !== "POST") {
        sendJson(res, 405, { ok: false, error: "method_not_allowed" });
        return true;
    }
    readLimitedJsonBody(req, res, 768 * 1024, (body) => {
        const out = saveClientVideoPosterCache(body?.id, body?.dataUrl, broadcastSseEvent);
        if (!res.headersSent) {
            sendJson(res, out.ok ? 200 : 400, out);
        }
    });
    return true;
}

function handlePosterRoute({ reqUrl, req, res }) {
    if (req.method !== "GET" && req.method !== "HEAD") {
        res.writeHead(405);
        res.end();
        return true;
    }
    const idx = parseInt(reqUrl.pathname.slice("/poster/".length), 10);
    const items = mediaScanner.scanWallpapers(false);
    const item = Number.isInteger(idx) && items[idx] ? items[idx] : null;
    if (!item || !fs.existsSync(item.filePath)) {
        res.writeHead(404);
        res.end("Not found");
        return true;
    }
    if (item.kind !== "video") {
        if (item.texDecode) {
            const decoded = typeof mediaScanner.resolveWeTexImageSource === "function"
                ? mediaScanner.resolveWeTexImageSource(item)
                : null;
            if (!decoded) {
                res.writeHead(404);
                res.end("Not found");
                return true;
            }
            res.writeHead(200, {
                "Content-Type": decoded.mime || "image/png",
                "Content-Length": String(decoded.size),
                "Cache-Control": "private, max-age=3600",
            });
            if (req.method === "HEAD") { res.end(); return true; }
            if (decoded.buffer) { res.end(decoded.buffer); return true; }
            const rsTex = fs.createReadStream(decoded.filePath, { start: decoded.offset || 0, end: (decoded.offset || 0) + decoded.size - 1 });
            res.on("close", () => { try { rsTex.destroy(); } catch {} });
            rsTex.on("error", () => { try { res.end(); } catch {} });
            rsTex.pipe(res);
            return true;
        }
        res.writeHead(200, {
            "Content-Type": item.mime || "image/jpeg",
            "Content-Length": String(item.size),
            "Cache-Control": "private, max-age=3600",
        });
        if (req.method === "HEAD") { res.end(); return true; }
        const rsImg = fs.createReadStream(item.filePath, { start: item.offset || 0, end: (item.offset || 0) + item.size - 1 });
        res.on("close", () => { try { rsImg.destroy(); } catch {} });
        rsImg.on("error", () => { try { res.end(); } catch {} });
        rsImg.pipe(res);
        return true;
    }
    const posterPath = getExistingVideoPosterPath(item);
    if (!posterPath) {
        ensureVideoPosterBuild(item);
        res.writeHead(404);
        res.end("Poster pending");
        return true;
    }
    try {
        const pst = fs.statSync(posterPath);
        res.writeHead(200, {
            "Content-Type": "image/jpeg",
            "Content-Length": String(pst.size),
            "Cache-Control": "private, max-age=3600",
        });
        if (req.method === "HEAD") { res.end(); return true; }
        const rsPoster = fs.createReadStream(posterPath);
        res.on("close", () => { try { rsPoster.destroy(); } catch {} });
        rsPoster.on("error", () => { try { res.end(); } catch {} });
        rsPoster.pipe(res);
        return true;
    } catch {
        res.writeHead(404);
        res.end("Not found");
        return true;
    }
}

function handleStreamRoute({ reqUrl, req, res, broadcastSseEvent }) {
    const idx = parseInt(reqUrl.pathname.slice("/stream/".length), 10);
    const items = mediaScanner.scanWallpapers(false);
    const item = Number.isInteger(idx) && items[idx] ? items[idx] : null;
    if (!item || !Number.isFinite(item.size) || item.size <= 0 || !fs.existsSync(item.filePath)) {
        res.writeHead(404);
        res.end("Not found");
        return true;
    }

    const wantRaw = reqUrl?.searchParams?.get("raw") === "1";
    let mediaSrc;
    if (item.texDecode) {
        const decoded = typeof mediaScanner.resolveWeTexImageSource === "function"
            ? mediaScanner.resolveWeTexImageSource(item)
            : null;
        if (!decoded) {
            res.writeHead(404);
            res.end("Not found");
            return true;
        }
        mediaSrc = {
            filePath: decoded.filePath || "",
            buffer: decoded.buffer || null,
            offset: decoded.offset || 0,
            size: decoded.size,
            mime: decoded.mime || "image/png",
            isProxy: true,
        };
    } else {
        mediaSrc = resolveStreamMediaSource(item, {
            raw: wantRaw,
            onReady: typeof broadcastSseEvent === "function"
                ? (info) => broadcastSseEvent("video-proxy-ready", { id: info.id, index: info.index, bakedFilter: info.bakedFilter, ts: info.ts })
                : null,
        });
        if (item.kind === "video") {
            ensureVideoPosterBuild(item);
        }
    }
    const baseOffset = mediaSrc.offset || 0;
    const fileSize = mediaSrc.size;
    const mime = mediaSrc.mime || "video/mp4";
    const cacheHdr = mediaSrc.isProxy ? "private, max-age=3600" : "no-store";
    const range = req.headers.range;

    if (range) {
        const parsedRange = parseByteRangeHeader(range, fileSize);
        if (!parsedRange.ok) {
            res.writeHead(416, { "Content-Range": `bytes */${fileSize}` });
            res.end();
            return true;
        }
        const { start, end } = parsedRange;
        res.writeHead(206, {
            "Content-Range": `bytes ${start}-${end}/${fileSize}`,
            "Accept-Ranges": "bytes",
            "Content-Length": String(end - start + 1),
            "Content-Type": mime,
            "Cache-Control": cacheHdr,
        });
        if (req.method === "HEAD") { res.end(); return true; }
        if (mediaSrc.buffer) {
            res.end(mediaSrc.buffer.subarray(start, end + 1));
            return true;
        }
        const rs = fs.createReadStream(mediaSrc.filePath, { start: baseOffset + start, end: baseOffset + end });
        res.on("close", () => { try { rs.destroy(); } catch {} });
        rs.on("error", () => { try { res.end(); } catch {} });
        rs.pipe(res);
        return true;
    }

    res.writeHead(200, { "Accept-Ranges": "bytes", "Content-Length": String(fileSize), "Content-Type": mime, "Cache-Control": cacheHdr });
    if (req.method === "HEAD") { res.end(); return true; }
    if (mediaSrc.buffer) {
        res.end(mediaSrc.buffer);
        return true;
    }
    const rsFull = fs.createReadStream(mediaSrc.filePath, { start: baseOffset, end: baseOffset + fileSize - 1 });
    res.on("close", () => { try { rsFull.destroy(); } catch {} });
    rsFull.on("error", () => { try { res.end(); } catch {} });
    rsFull.pipe(res);
    return true;
}

function handleCustomWallpapersOpen({ req, res }) {
    if (req.method !== "POST") return false;
    const dir = mediaScanner.getCustomWallpaperDir();
    const safeDir = mediaScanner.isSafeOpenDirectory(dir);
    if (safeDir) {
        try { electronShell?.openPath?.(dir); } catch {}
    }
    res.writeHead(safeDir ? 200 : 400, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: safeDir, dir: safeDir ? dir : "" }));
    return true;
}

function handleCustomWallpapersAdd({ req, res }) {
    if (req.method !== "POST") return false;
    if (!electronDialog || typeof electronDialog.showOpenDialog !== "function") {
        res.writeHead(501, { "Content-Type": "application/json" });
        res.end('{"ok":false}');
        return true;
    }
    const dir = mediaScanner.getCustomWallpaperDir();
    electronDialog.showOpenDialog({
        title: "Выберите фото или видео для обоев",
        properties: ["openFile", "multiSelections"],
        filters: [
            { name: "Обои (Фото и Видео)", extensions: ["jpg", "jpeg", "png", "webp", "gif", "bmp", "mp4", "webm", "m4v", "mov"] },
        ],
    }).then(async (pick) => {
        let added = 0;
        if (pick && !pick.canceled && Array.isArray(pick.filePaths) && dir) {
            try { await fs.promises.mkdir(dir, { recursive: true }); } catch {}
            for (const src of pick.filePaths) {
                try {
                    const dst = path.join(dir, path.basename(src));
                    await fs.promises.copyFile(src, dst);
                    added++;
                } catch {}
            }
        }
        const videos = mediaScanner.scanWallpapers(true).map((v) => ({
            index: v.index, id: v.id, name: v.name, folder: v.folder,
            source: v.source || "workshop", kind: v.kind, duration: v.duration,
            width: v.width, height: v.height, resLabel: v.resLabel,
            isLowRes: v.isLowRes, isMature: v.isMature,
        }));
        if (!res.headersSent) {
            res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ ok: true, added, dir, videos }));
        }
        if (added > 0) {
            scheduleIdleVideoProxyPrewarm({ delayMs: 2500, broadcastSseEvent: bootstrap.broadcastSseEvent });
        }
    }).catch(() => {
        if (!res.headersSent) {
            res.writeHead(500, { "Content-Type": "application/json" });
            res.end('{"ok":false}');
        }
    });
    return true;
}

// Verified MIT/CC0 seamless per-mode weather ambient loops (remvze/moodist MIT + Muges/felix.blume CC0)
const WEATHER_AUDIO_ASSETS = {
    "rain": { mime: "audio/ogg", data: Buffer.from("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", "base64") },
    "storm": { mime: "audio/ogg", data: Buffer.from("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", "base64") },
    "wind": { mime: "audio/ogg", data: Buffer.from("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", "base64") },
    "snow": { mime: "audio/ogg", data: Buffer.from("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", "base64") },
    "fog": { mime: "audio/ogg", data: Buffer.from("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", "base64") },
    "thunder": { mime: "audio/ogg", data: Buffer.from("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", "base64") },
};

function handleWeatherAudioRoute({ reqUrl, req, res }) {
    if (req.method !== "GET") {
        sendJson(res, 405, { ok: false, error: "method_not_allowed" });
        return true;
    }
    const p = String(reqUrl?.pathname || "");
    const m = /^\/weather\/audio\/([a-z0-9_-]+)$/.exec(p);
    const asset = m ? WEATHER_AUDIO_ASSETS[m[1]] : null;
    if (!asset) {
        res.writeHead(404, { "Content-Type": "text/plain" });
        res.end("Not found");
        return true;
    }
    res.writeHead(200, {
        "Content-Type": asset.mime,
        "Content-Length": String(asset.data.length),
        "Cache-Control": "public, max-age=86400",
    });
    res.end(asset.data);
    return true;
}

function handleWeatherLiveRoute({ reqUrl, req, res }) {
    if (req.method !== "GET") {
        sendJson(res, 405, { ok: false, error: "method_not_allowed" });
        return true;
    }
    const rawCity = reqUrl?.searchParams?.get("city");
    const cfgCity = rawCity === null ? (mediaScanner.readAppearanceConfig()?.weatherCity || "") : rawCity;
    const force = reqUrl?.searchParams?.get("force") === "1";
    Promise.resolve(mediaScanner.fetchLiveWeatherForCity(cfgCity, { force }))
        .then((result) => sendJson(res, 200, result || { ok: false, error: "weather_unavailable", effect: "clear" }))
        .catch(() => sendJson(res, 200, { ok: false, error: "weather_unavailable", effect: "clear" }));
    return true;
}

function handleShortcutsStatusRoute({ req, res }) {
    if (req.method !== "GET") {
        sendJson(res, 405, { ok: false, error: "method_not_allowed" });
        return true;
    }
    const tm = bootstrap.getService("tabManager");
    const st = tm?.getGlobalShortcutsStatus?.() || { enabled: false, available: false, items: [], conflicts: [] };
    sendJson(res, 200, { ok: true, ...st });
    return true;
}

const wallpaperPlugin = {
    name: "wallpaper",
    init(ctx) {
        _videoPrewarmGen++;
        const api = {
            BASE_THEME: mediaScanner.BASE_THEME,
            readAppearanceConfig: mediaScanner.readAppearanceConfig,
            sanitizeAppearanceConfig: mediaScanner.sanitizeAppearanceConfig,
            buildSettingsBundle,
            applySettingsBundle,
            ensureLocalServer: bootstrap.ensureLocalServer,
            getLocalServerPort: bootstrap.getLocalServerPort,
            getLocalServerToken: bootstrap.getLocalServerToken,
            getShellServerToken: bootstrap.getShellServerToken,
            attachWallpaperCspToSession: bootstrap.attachWallpaperCspToSession,
            injectWallpaperUi: bootstrap.injectRendererIntoHub,
            buildMarkdownOverrideCss,
            buildInjectedCss,
            buildInjectedJs,
            handleFontsRequest,
            scanWallpapers: mediaScanner.scanWallpapers,
            scanCustomFonts: mediaScanner.scanCustomFonts,
            selectActiveWallpaperItem,
            resolveStreamMediaSource,
            getExistingVideoPosterPath,
            ensureVideoPosterBuild,
            getCachedWallpaperMetrics,
            setCachedWallpaperMetrics,
            getFxEpochs,
        };
        ctx.registerService("wallpaperPlugin", api);
        ctx.registerService("readAppearanceConfig", mediaScanner.readAppearanceConfig);
        ctx.registerExactRoute("/config", handleConfigRoute);
        ctx.registerExactRoute("/ui-scale", handleUiScaleRoute);
        ctx.registerExactRoute("/wallpaper/metrics", handleWallpaperMetricsRoute);
        ctx.registerExactRoute("/settings/export", handleSettingsExportRoute);
        ctx.registerExactRoute("/settings/export-save", handleSettingsExportSaveRoute);
        ctx.registerExactRoute("/settings/import", handleSettingsImportRoute);
        ctx.registerExactRoute("/settings/presets", handleSettingsPresetsListRoute);
        ctx.registerExactRoute("/settings/presets/save", handleSettingsPresetsSaveRoute);
        ctx.registerExactRoute("/settings/presets/apply", handleSettingsPresetsApplyRoute);
        ctx.registerExactRoute("/settings/presets/delete", handleSettingsPresetsDeleteRoute);
        ctx.registerExactRoute("/dev/info", handleDevInfoRoute);
        ctx.registerExactRoute("/dev/hot-assets", handleDevHotAssetsRoute);
        ctx.registerExactRoute("/dev/dump", handleDevDumpRoute);
        ctx.registerExactRoute("/list", handleListRoute);
        ctx.registerPrefixRoute("/stream/", handleStreamRoute);
        ctx.registerExactRoute("/poster/cache", handlePosterCacheRoute);
        ctx.registerPrefixRoute("/poster/", handlePosterRoute);
        ctx.registerExactRoute("/weather/live", handleWeatherLiveRoute);
        ctx.registerPrefixRoute("/weather/audio/", handleWeatherAudioRoute);
        ctx.registerExactRoute("/shortcuts/status", handleShortcutsStatusRoute);
        ctx.registerExactRoute("/custom-wallpapers/open", handleCustomWallpapersOpen);
        ctx.registerExactRoute("/custom-wallpapers/add", handleCustomWallpapersAdd);
        ctx.registerPrefixRoute("/fonts/", ({ reqUrl, req, res, broadcastSseEvent }) =>
            handleFontsRequest(reqUrl, req, res, { broadcast: broadcastSseEvent })
        );
        ctx.registerInjector({
            priority: 10,
            async inject({ hubContents, firstCssVisit }) {
                if (!hubContents || hubContents.isDestroyed?.() || !firstCssVisit) return;
                const css = buildInjectedCss(resolveBootThemeFromConfig());
                const jobs = [Promise.resolve(hubContents.insertCSS(css, { cssOrigin: "author" })).catch(() => {})];
                if (typeof hubContents.executeJavaScript === "function") {
                    jobs.unshift(Promise.resolve(hubContents.executeJavaScript(buildPreBootAttrsJs(), true)).catch(() => {}));
                }
                await Promise.all(jobs);
            },
        });
        registerSharedExtrasSurface(ctx, 22);
        ctx.registerInjector({
            priority: 30,
            async inject({ hubContents, profile, port, token, initialTabVisible }) {
                if (!hubContents || hubContents.isDestroyed?.()) return;
                const js = buildInjectedJs(profile, resolveBootThemeFromConfig(), port, token, { initialTabVisible });
                await Promise.resolve(hubContents.executeJavaScript(js, true));
            },
        });
    },
    dispose() {
        _videoPrewarmGen++;
        clearIdleVideoProxyPrewarmTimer();
        for (const child of _videoProxyInFlight.values()) {
            try { child.kill?.(); } catch {}
        }
        _videoProxyInFlight.clear();
        for (const child of _videoPosterInFlight.values()) {
            try { child.kill?.(); } catch {}
        }
        _videoPosterInFlight.clear();
        _wallpaperMetricsCache.clear();
        _listRouteCache = { rawItems: null, profile: "", customDir: "", json: "" };
        _wpAssetCache.clear();
        _assembledCssCache.clear();
        _assembledJsTailCache = "";
        mediaScanner.clearWallpaperCache();
        mediaScanner.clearWeatherCache();
    },
};

module.exports = {
    ...wallpaperPlugin,
    buildMarkdownOverrideCss,
    buildPreBootAttrsJs,
    buildInjectedCss,
    buildInjectedJs,
    buildThemeBundle,
    buildSettingsBundle,
    applySettingsBundle,
    handleFontsRequest,
    applyAppearanceConfigObject,
    applyLiveUiScale,
    handleConfigRoute,
    handleUiScaleRoute,
    handleSettingsExportRoute,
    handleSettingsExportSaveRoute,
    handleSettingsImportRoute,
    handleSettingsPresetsListRoute,
    handleSettingsPresetsSaveRoute,
    handleSettingsPresetsApplyRoute,
    handleSettingsPresetsDeleteRoute,
    handleDevInfoRoute,
    handleDevHotAssetsRoute,
    handleDevDumpRoute,
    handleListRoute,
    handleStreamRoute,
    handlePosterRoute,
    handleWallpaperMetricsRoute,
    selectActiveWallpaperItem,
    getFxEpochs,
    getCachedWallpaperMetrics,
    setCachedWallpaperMetrics,
    computeVideoPosterCachePath,
    getExistingVideoPosterPath,
    ensureVideoPosterBuild,
    saveClientVideoPosterCache,
    handlePosterCacheRoute,
    resolveDisplayVideoCap,
    resolveProxyFilterParams,
    shouldProxyVideoItem,
    computeVideoProxyCachePath,
    resolveStreamMediaSource,
    getPendingVideoProxyItems,
    scheduleIdleVideoProxyPrewarm,
    handleWeatherLiveRoute,
    handleWeatherAudioRoute,
    handleShortcutsStatusRoute,
};
