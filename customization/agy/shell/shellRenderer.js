"use strict";

const fs = require("fs");
const path = require("path");

const SHELL_DIR = __dirname;
const COLOR_CONTRAST_PATH = path.join(__dirname, "../core/colorContrast.js");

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

/**
 * Gather initial config, extras, and accounts snapshot synchronously to prevent first-paint FOUC.
 */
function getInitialShellBootstrap(deps = {}) {
    let cfg = {};
    let extras = {};
    let accountsSnap = { activeId: "", viewMode: "picker", openTabOrder: [], accounts: [], platform: process.platform };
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
    return { cfg, extras, accountsSnap };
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
                attrs += ` data-agy-theme-mode="${effMode}" data-agy-surface="${isLightSurface ? "light" : "dark"}" data-agy-contrast="${contrast}" data-agy-no-blur="${noBlur}" data-agy-bg-mode="${bgMode}" data-agy-plain-bg="${plainBg}"`;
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

module.exports = {
    safeInlineJson,
    getInitialShellBootstrap,
    getInitialThemeAttr,
    getInitialPrivacyAttr,
    renderTabBarHtml,
    renderPickerHtml,
};
