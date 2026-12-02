"use strict";

const fs = require("fs");
const path = require("path");
const pluginHost = require("../core/pluginHost");
const bootstrap = require("../core/bootstrap");

const SCRIPTS_DIR = path.join(__dirname, "../renderer/scripts");
let _cachedClientJs = null;

function resolveInitialI18nLangHint() {
    try {
        const readEx = bootstrap.getService("readExtrasConfigSync");
        const exLang = typeof readEx === "function" ? readEx()?.lang : "";
        if (exLang === "en" || exLang === "ru") return exLang;
    } catch {}
    try {
        const readApp = bootstrap.getService("readAppearanceConfig");
        const appLang = typeof readApp === "function" ? readApp()?.lang : "";
        if (appLang === "en" || appLang === "ru") return appLang;
    } catch {}
    return "";
}

function buildI18nClientJs(forceCheckPlugin = true) {
    if (forceCheckPlugin && !pluginHost.isPluginEnabled("i18n")) {
        return "";
    }
    if (_cachedClientJs !== null) return _cachedClientJs;
    const dictJs = fs.readFileSync(path.join(SCRIPTS_DIR, "i18nDict.js"), "utf8").replace(/\r\n/g, "\n");
    const engineJs = fs.readFileSync(path.join(SCRIPTS_DIR, "i18nEngine.js"), "utf8").replace(/\r\n/g, "\n");
    _cachedClientJs = [
        "(() => {",
        "    if (window.__agyI18n) return;",
        dictJs,
        engineJs,
        "})();",
    ].join("\n");
    return _cachedClientJs;
}

const i18nPlugin = {
    name: "i18n",
    init(ctx) {
        ctx.registerService("i18nPlugin", { buildI18nClientJs });
        ctx.registerInjector({
            priority: 15,
            async inject({ hubContents }) {
                if (!hubContents || hubContents.isDestroyed?.()) return;
                const coreJs = buildI18nClientJs(true);
                if (!coreJs) return;
                const initLang = resolveInitialI18nLangHint();
                const prefix = initLang
                    ? `try{window.__AGY_I18N_INIT_LANG__=${JSON.stringify(initLang)};globalThis.__AGY_I18N_INIT_LANG__=${JSON.stringify(initLang)};}catch{}\n`
                    : "";
                await Promise.resolve(hubContents.executeJavaScript(prefix + coreJs, true));
            },
        });
    },
    dispose() {
        _cachedClientJs = null;
    },
};

module.exports = {
    ...i18nPlugin,
    buildI18nClientJs,
};
