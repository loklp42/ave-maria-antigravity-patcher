"use strict";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");
const Module = require("module");
const { EventEmitter } = require("events");

const ROOT = path.resolve(__dirname, "../..");

async function run() {
    const origLoad = Module._load;
    const prevEnvDns = process.env.AGY_DISABLE_AUTO_DNS_WARM;
    const prevWin = global.window;
    const prevLs = global.localStorage;
    const prevDoc = global.document;
    const prevMo = global.MutationObserver;
    process.env.AGY_DISABLE_AUTO_DNS_WARM = "1";
    Module._load = function (request, parent, isMain) {
        if (request === "./paths") {
            return {
                getSharedConfigDir: () => os.tmpdir(),
                getActiveProfileName: () => "",
            };
        }
        if (request === "electron") {
            return {
                app: { getPath: () => os.tmpdir(), getVersion: () => "2.34.0", isPackaged: false },
                protocol: { registerSchemesAsPrivileged() {}, handle() {} },
                dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
                shell: { openPath() {} },
            };
        }
        return origLoad.apply(this, arguments);
    };
    try {
        console.log("=== Suite: Theme, Contrast & CSS Architecture ===");
        const pathsMock = {
            getSharedConfigDir: () => os.tmpdir(),
            getActiveProfileName: () => "",
        };
        const pluginHost = require(path.join(ROOT, "customization/agy/core/pluginHost.js"));
        const bootstrap = require(path.join(ROOT, "customization/agy/core/bootstrap.js"));
        const netSecurity = require(path.join(ROOT, "customization/agy/core/netSecurity.js"));
        const contrast = require(path.join(ROOT, "customization/agy/core/colorContrast.js"));
        const mediaScanner = require(path.join(ROOT, "customization/agy/services/mediaScanner.js"));
        const accountsStore = require(path.join(ROOT, "customization/agy/services/accountsStore.js"));
        const wallpaperPlugin = require(path.join(ROOT, "customization/agy/plugins/wallpaperPlugin.js"));
        const extrasPlugin = require(path.join(ROOT, "customization/agy/plugins/extrasPlugin.js"));
        const accountsPlugin = require(path.join(ROOT, "customization/agy/plugins/accountsPlugin.js"));
        const mediaPlugin = require(path.join(ROOT, "customization/agy/plugins/mediaPlugin.js"));
        const i18nPlugin = require(path.join(ROOT, "customization/agy/plugins/i18nPlugin.js"));
        const shellRenderer = require(path.join(ROOT, "customization/agy/shell/shellRenderer.js"));
        mediaScanner.setPathsProvider(pathsMock);
        extrasPlugin.setPathsProvider(pathsMock);
        bootstrap.registerService("paths", pathsMock);
        bootstrap.registerService("getActiveProfileName", pathsMock.getActiveProfileName);
        bootstrap.registerService("readAppearanceConfig", mediaScanner.readAppearanceConfig);
        bootstrap.registerService("readExtrasConfigSync", extrasPlugin.readExtrasConfigSync);
        bootstrap.registerService("accountsStore", accountsStore);
        for (const p of [i18nPlugin, mediaPlugin, extrasPlugin, wallpaperPlugin, accountsPlugin]) {
            pluginHost.registerPlugin(p);
        }
        pluginHost.initEnabledPlugins(bootstrap);
        const wp = {
            ...mediaScanner,
            ...netSecurity,
            ...bootstrap,
            ...wallpaperPlugin,
            injectWallpaperUi: bootstrap.injectRendererIntoHub,
        };
        const shellDeps = {
            readAppearanceConfig: mediaScanner.readAppearanceConfig,
            readExtrasConfigSync: extrasPlugin.readExtrasConfigSync,
            getAccountsSnapshot: accountsStore.getAccountsSnapshot,
        };
        const shell = {
            renderTabBarHtml: (port, tok, deps) => shellRenderer.renderTabBarHtml(port, tok, deps || shellDeps),
            renderPickerHtml: (port, tok, deps) => shellRenderer.renderPickerHtml(port, tok, deps || shellDeps),
        };
        const wpCode = [
            "customization/agy/core/bootstrap.js",
            "customization/agy/services/mediaScanner.js",
            "customization/agy/plugins/wallpaperPlugin.js",
        ].map((rel) => fs.readFileSync(path.join(ROOT, rel), "utf8")).join("\n");
        const readRendererCombined = () => {
            const base = path.join(ROOT, "customization/agy/renderer");
            const out = [];
            for (const sub of ["styles", "views", "scripts"]) {
                const dir = path.join(base, sub);
                for (const f of fs.readdirSync(dir).sort()) {
                    out.push(fs.readFileSync(path.join(dir, f), "utf8"));
                }
            }
            return out.join("\n");
        };
        const wpUiCode = readRendererCombined();
        function makeTreeEl(tagName = "div") {
                const classes = new Set();
                const attrs = new Map();
                const dataset = {};
                const listeners = new Map();
                const node = {
                    tagName: tagName.toUpperCase(),
                    nodeType: 1,
                    id: "",
                    hidden: false,
                    disabled: false,
                    value: "",
                    textContent: "",
                    children: [],
                    parentNode: null,
                    parentElement: null,
                    dataset,
                    style: {
                        props: {},
                        setProperty(k, v) { this[k] = String(v); this.props[k] = String(v); },
                        getPropertyValue(k) { return this.props[k] || ""; },
                        removeProperty(k) { delete this[k]; delete this.props[k]; },
                    },
                    classList: {
                        add(...c) { c.forEach((x) => x && classes.add(x)); },
                        remove(...c) { c.forEach((x) => classes.delete(x)); },
                        toggle(c, f) { const on = f === undefined ? !classes.has(c) : !!f; if (on) classes.add(c); else classes.delete(c); return on; },
                        contains(c) { return classes.has(c); },
                    },
                    setAttribute(k, v) {
                        const s = String(v);
                        attrs.set(k, s);
                        if (k === "id") node.id = s;
                        if (k === "class") s.split(/\s+/).filter(Boolean).forEach((x) => classes.add(x));
                        if (k === "hidden") node.hidden = true;
                        if (k.startsWith("data-")) {
                            const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
                            dataset[camel] = s;
                        }
                    },
                    getAttribute(k) {
                        if (k === "id") return node.id || null;
                        if (k === "class") return Array.from(classes).join(" ") || null;
                        if (k.startsWith("data-")) {
                            const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
                            if (camel in dataset) return String(dataset[camel]);
                        }
                        return attrs.has(k) ? attrs.get(k) : null;
                    },
                    removeAttribute(k) {
                        attrs.delete(k);
                        if (k === "hidden") node.hidden = false;
                        if (k.startsWith("data-")) {
                            const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
                            delete dataset[camel];
                        }
                    },
                    hasAttribute(k) { return node.getAttribute(k) !== null; },
                    addEventListener(t, fn) { if (!listeners.has(t)) listeners.set(t, []); listeners.get(t).push(fn); },
                    removeEventListener(t, fn) { if (listeners.has(t)) listeners.set(t, listeners.get(t).filter((f) => f !== fn)); },
                    dispatchEvent(ev) { for (const fn of [...(listeners.get(ev.type) || [])]) fn(ev); },
                    getBoundingClientRect: () => ({ left: 0, top: 0, width: 120, height: 32, bottom: 32 }),
                    contains(other) { let c = other; while (c) { if (c === node) return true; c = c.parentNode; } return false; },
                    append(...nodes) { for (const n of nodes) if (n && typeof n === "object") node.appendChild(n); },
                    prepend(...nodes) { for (const n of nodes.reverse()) if (n && typeof n === "object") { n.parentNode = node; n.parentElement = node; node.children.unshift(n); } },
                    get firstChild() { return node.children[0] || null; },
                    remove() { if (node.parentNode) { node.parentNode.children = node.parentNode.children.filter((x) => x !== node); node.parentNode = null; } },
                    removeChild(ch) { node.children = node.children.filter((x) => x !== ch); if (ch) ch.parentNode = null; },
                    appendChild(child) {
                        if (child && typeof child === "object") {
                            child.parentNode = node;
                            child.parentElement = node;
                            node.children.push(child);
                        }
                        return child;
                    },
                    matches(sel) {
                        return String(sel).split(",").some((part) => {
                            const s = part.trim();
                            if (!s) return false;
                            if (s.includes(" ")) {
                                const segs = s.split(/\s+/);
                                if (!node.matches(segs[segs.length - 1])) return false;
                                let p = node.parentNode;
                                for (let idx = segs.length - 2; idx >= 0; idx--) {
                                    while (p && !p.matches(segs[idx])) p = p.parentNode;
                                    if (!p) return false;
                                    p = p.parentNode;
                                }
                                return true;
                            }
                            let rest = s;
                            const attrRe = /\[([^\]]+)\]/g;
                            let m;
                            const attrChecks = [];
                            while ((m = attrRe.exec(rest)) !== null) attrChecks.push(m[1]);
                            rest = rest.replace(/\[[^\]]+\]/g, "");
                            for (const ac of attrChecks) {
                                const eq = ac.indexOf("=");
                                if (eq < 0) {
                                    if (node.getAttribute(ac) === null) return false;
                                } else {
                                    const ak = ac.slice(0, eq).trim();
                                    const av = ac.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
                                    if (node.getAttribute(ak) !== av) return false;
                                }
                            }
                            const parts = rest.match(/(?:#|\.|^[a-zA-Z0-9_-]+)[^#.]*/g) || [];
                            for (const tok of parts) {
                                if (tok.startsWith("#")) { if (node.id !== tok.slice(1)) return false; }
                                else if (tok.startsWith(".")) { if (!classes.has(tok.slice(1))) return false; }
                                else if (node.tagName !== tok.toUpperCase()) return false;
                            }
                            return parts.length > 0 || attrChecks.length > 0;
                        });
                    },
                    closest(sel) { let c = node; while (c) { if (c.matches && c.matches(sel)) return c; c = c.parentNode; } return null; },
                    querySelectorAll(sel) {
                        const out = [];
                        const walk = (rootNode) => {
                            for (const ch of rootNode.children || []) {
                                if (ch.matches && ch.matches(sel)) out.push(ch);
                                walk(ch);
                            }
                        };
                        walk(node);
                        return out;
                    },
                    querySelector(sel) { return node.querySelectorAll(sel)[0] || null; },
                };
                return node;
            }
        function hydrateDomFragment(rootNode, html) {
                const stack = [rootNode];
                const voidTags = new Set(["input", "img", "br", "hr"]);
                const tokenRe = /<(\/?)([a-zA-Z0-9-]+)([^>]*)>|([^<]+)/g;
                let m;
                while ((m = tokenRe.exec(html)) !== null) {
                    if (m[4]) {
                        const top = stack[stack.length - 1];
                        if (top && !top.textContent) top.textContent = m[4].trim();
                        continue;
                    }
                    const isClose = m[1] === "/";
                    const tag = m[2].toLowerCase();
                    const attrStr = m[3] || "";
                    if (isClose) {
                        for (let i = stack.length - 1; i >= 1; i--) {
                            if (stack[i].tagName.toLowerCase() === tag) { stack.length = i; break; }
                        }
                        continue;
                    }
                    const el = makeTreeEl(tag);
                    const aRe = /([a-zA-Z0-9:-]+)(?:="([^"]*)")?/g;
                    let am;
                    while ((am = aRe.exec(attrStr)) !== null) {
                        const ak = am[1];
                        const av = am[2] !== undefined ? am[2] : "";
                        if (ak === "hidden") el.hidden = true;
                        else if (ak === "value") el.value = av;
                        else el.setAttribute(ak, av);
                    }
                    stack[stack.length - 1].appendChild(el);
                    if (!voidTags.has(tag) && !attrStr.trim().endsWith("/")) stack.push(el);
                }
            }
        {
            console.log("[2/4] Testing custom image/video wallpaper scanner...");
            const tmpWpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy_custom_wp_"));
            try {
                fs.writeFileSync(path.join(tmpWpDir, "sunset.jpg"), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]));
                fs.writeFileSync(path.join(tmpWpDir, "anime.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
                fs.writeFileSync(path.join(tmpWpDir, "art.webp"), Buffer.from("RIFFxxxxWEBP"));
                fs.writeFileSync(path.join(tmpWpDir, "loop.gif"), Buffer.from("GIF89a"));
                fs.writeFileSync(path.join(tmpWpDir, "readme.txt"), "ignore me");

                const results = [];
                wp.scanCustomWallpapers(tmpWpDir, results);
                assert.strictEqual(results.length, 4, `Expected 4 custom images, got ${results.length}`);
                for (const item of results) {
                    assert.strictEqual(item.kind, "image");
                    assert.strictEqual(item.source, "custom");
                    assert.strictEqual(item.isLowRes, false);
                    assert.ok(item.mime.startsWith("image/"), `Invalid mime: ${item.mime}`);
                }
                const gifItem = results.find((r) => r.name === "loop");
                assert.strictEqual(gifItem.resLabel, "GIF");
            } finally {
                fs.rmSync(tmpWpDir, { recursive: true, force: true });
            }
        }

        console.log("[9/23] Testing real colorContrast WCAG adaptive tokens & wallpaperPlugin Light/Dark compatibility...");
        (() => {
            const lightTokens = contrast.getAdaptiveThemeTokens("248, 250, 252", "96, 165, 250", 0.24);
            const darkTokens = contrast.getAdaptiveThemeTokens("12, 14, 20", "96, 165, 250", 0.24);
            assert.strictEqual(lightTokens.surface.primary, "#000000", "Light surface must select dark primary ink");
            assert.strictEqual(darkTokens.surface.primary, "#ffffff", "Dark surface must select light primary ink");
            assert(
                contrast.contrastRatio(contrast.parseRgb(lightTokens.surface.primary), [248, 250, 252]) >= 4.5,
                "Light surface primary text must meet WCAG AA >= 4.5:1"
            );
            assert(
                contrast.contrastRatio(contrast.parseRgb(darkTokens.surface.primary), [12, 14, 20]) >= 4.5,
                "Dark surface primary text must meet WCAG AA >= 4.5:1"
            );
            assert(
                contrast.contrastRatio(contrast.parseRgb(lightTokens.accentText), [248, 250, 252]) >= 4.5,
                "Light surface accent text must meet WCAG AA >= 4.5:1"
            );
            assert(
                contrast.contrastRatio(contrast.parseRgb(darkTokens.accentText), [12, 14, 20]) >= 4.5,
                "Dark surface accent text must meet WCAG AA >= 4.5:1"
            );
        })();

        assert.strictEqual(Math.round(contrast.contrastRatio([0, 0, 0], [255, 255, 255])), 21);
        const tokens = contrast.getAdaptiveThemeTokens("248, 250, 252", "96, 165, 250", 0.24);
        assert(tokens.surface.primary, "Light surface tokens must resolve cleanly");

        console.log("[20/20] Testing P1-10 agyMediaDaemon & P1-11/P1-12 wallpaperEngine resilience...");
        assert(wpUiCode.includes('bgVideo.removeAttribute("src"); bgVideo.load()'), "wallpaperEngine must release 4K video decoder on static switch");
        assert(wpUiCode.includes("const activeTint = resolveEffectiveTintRgb();"), "setAccentRgbEverywhere must use Personalization resolved tint");
        assert(!wpUiCode.includes("function isHostLightMode("), "Native host .light/data-theme detection must be completely disabled");
        assert(wpUiCode.includes('window.matchMedia("(prefers-color-scheme: dark)")'), "System theme mode must listen to prefers-color-scheme media query");
        assert(wpCode.includes("e.isSymbolicLink"), "wallpaper scanner must skip symlinks to avoid cycles");
        assert(wpCode.includes("fs.promises.copyFile"), "custom wallpaper add must use async copyFile");
        assert(wpCode.includes('srv.on("error"'), "local HTTP server must handle error events");

        console.log("[26/26] Testing Personalization theme modes (Dark/Light/System), contrast, custom colors, custom fonts & native Appearance hider...");
        {
        const { EventEmitter } = require("events");

        // 1. Config sanitization for themeMode, uiContrast, customBgHex, customTextHex
        const validCfg = wp.sanitizeAppearanceConfig({
            themeMode: "light",
            uiContrast: "high",
            useCustomBg: true,
            customBgHex: "#FAF8F5",
            useCustomText: true,
            customTextHex: "#1E293B",
            customAccentHex: "#10B981",
            uiFontChoice: "'MyCustomFont', 'Segoe UI', system-ui, sans-serif",
        });
        assert.strictEqual(validCfg.themeMode, "light");
        assert.strictEqual(validCfg.uiContrast, "high");
        assert.strictEqual(validCfg.useCustomBg, true);
        assert.strictEqual(validCfg.customBgHex, "#faf8f5");
        assert.strictEqual(validCfg.useCustomText, true);
        assert.strictEqual(validCfg.customTextHex, "#1e293b");
        assert.strictEqual(validCfg.customAccentHex, "#10b981");
        assert.strictEqual(validCfg.uiFontChoice, "'MyCustomFont', 'Segoe UI', system-ui, sans-serif");

        const badCfg = wp.sanitizeAppearanceConfig({
            themeMode: "solarized",
            uiContrast: "ultra",
            customBgHex: "red; background: url(http://evil)",
            customTextHex: "#fff",
            uiFontChoice: "Bad; } body { color: red }",
        });
        assert.strictEqual(badCfg.themeMode, undefined, "Invalid themeMode must be stripped");
        assert.strictEqual(badCfg.uiContrast, undefined, "Invalid uiContrast must be stripped");
        assert.strictEqual(badCfg.customBgHex, undefined, "Invalid customBgHex must be stripped");
        assert.strictEqual(badCfg.customTextHex, undefined, "Non-6-hex customTextHex must be stripped");
        assert.strictEqual(badCfg.uiFontChoice, undefined, "CSS-injected uiFontChoice must be stripped");

        // 2. Custom fonts directory, upload, list, HTTP delivery (/fonts/...), path traversal & token rules
        const tmpFontsRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agy-fonts-test-"));
        const tmpFontsDir = path.join(tmpFontsRoot, "custom_fonts");
        fs.mkdirSync(tmpFontsDir, { recursive: true });
        try {
            const callFontsRoute = (method, urlPath, bodyObj = null) => new Promise((resolve) => {
                const req = new EventEmitter();
                req.method = method;
                req.headers = { host: "127.0.0.1:43210" };
                req.destroy = () => {};
                const chunks = [];
                const res = new EventEmitter();
                res.headersSent = false;
                res.statusCode = 200;
                res.headers = {};
                res.writeHead = (code, hdrs = {}) => {
                    res.statusCode = code;
                    res.headersSent = true;
                    Object.assign(res.headers, hdrs);
                };
                res.write = (c) => { chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(String(c))); return true; };
                res.end = (c) => {
                    if (c !== undefined) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(String(c)));
                    resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) });
                };
                const handled = wp.handleFontsRequest(
                    new URL("http://127.0.0.1:43210" + urlPath),
                    req,
                    res,
                    { getFontsDir: () => tmpFontsDir, broadcast: () => {} }
                );
                assert.strictEqual(handled, true, `Route ${urlPath} must be handled by handleFontsRequest`);
                if (bodyObj !== null) {
                    req.emit("data", Buffer.from(JSON.stringify(bodyObj)));
                    req.emit("end");
                }
            });

            // Upload all 4 supported font formats
            const fontSamples = [
                ["BrandSans.woff2", Buffer.from("wOF2test_woff2_payload"), "font/woff2", "woff2"],
                ["BrandMono.woff", Buffer.from("wOFFtest_woff_payload"), "font/woff", "woff"],
                ["ClassicUI.ttf", Buffer.from([0x00, 0x01, 0x00, 0x00, 0x54, 0x54, 0x46]), "font/ttf", "truetype"],
                ["DisplayPro.otf", Buffer.from("OTTOtest_otf_payload"), "font/otf", "opentype"],
            ];
            for (const [fname, payload, expectedMime, expectedFmt] of fontSamples) {
                const upRes = await callFontsRoute("POST", "/fonts/upload", {
                    fileName: fname,
                    dataBase64: payload.toString("base64"),
                });
                assert.strictEqual(upRes.status, 200, `Upload failed for ${fname}`);
                const parsed = JSON.parse(upRes.body.toString("utf8"));
                assert.strictEqual(parsed.ok, true);
                assert.strictEqual(parsed.font.fileName, fname);
                assert.strictEqual(parsed.font.mime, expectedMime);
                assert.strictEqual(parsed.font.format, expectedFmt);

                // Serve font file over HTTP /fonts/<fileName>
                const getRes = await callFontsRoute("GET", "/fonts/" + encodeURIComponent(fname));
                assert.strictEqual(getRes.status, 200, `GET /fonts/${fname} must return 200`);
                assert.strictEqual(getRes.headers["Content-Type"], expectedMime, `Wrong MIME for ${fname}`);
                assert.deepStrictEqual(getRes.body, payload, `Served bytes must match uploaded bytes for ${fname}`);
            }

            // List returns all 4 fonts
            const listRes = await callFontsRoute("GET", "/fonts/list");
            assert.strictEqual(listRes.status, 200);
            const listJson = JSON.parse(listRes.body.toString("utf8"));
            assert.strictEqual(listJson.fonts.length, 4, "All 4 uploaded fonts must be listed");

            // Reject invalid extension & path traversal
            const badExtRes = await callFontsRoute("POST", "/fonts/upload", {
                fileName: "malware.js",
                dataBase64: Buffer.from("alert(1)").toString("base64"),
            });
            assert.strictEqual(badExtRes.status, 400, "Non-font extension must be rejected");
            const travRes = await callFontsRoute("GET", "/fonts/..%2F..%2Fpackage.json");
            assert.strictEqual(travRes.status, 404, "Path traversal on /fonts/ must return 404");
            assert.strictEqual(wp.resolveCustomFontFile("../secret.ttf", tmpFontsDir), null);

            // Delete font
            const delRes = await callFontsRoute("POST", "/fonts/delete", { fileName: "DisplayPro.otf" });
            assert.strictEqual(delRes.status, 200);
            assert.strictEqual(JSON.parse(delRes.body.toString("utf8")).fonts.length, 3);

            // Token auth rules: ?t= allowed for /fonts/<file>, blocked for /fonts/upload and /fonts/list
            const tok = wp.getLocalServerToken();
            const fontFileQueryAuth = wp.validateLocalServerRequest(
                { method: "GET", headers: { host: "127.0.0.1:43210" } },
                new URL(`http://127.0.0.1:43210/fonts/BrandSans.woff2?t=${tok}`),
                { serverPort: 43210, token: tok, isAllowedOrigin: () => true }
            );
            assert.strictEqual(fontFileQueryAuth.ok, true, "@font-face URL with ?t= must be authorized");
            const fontUploadQueryAuth = wp.validateLocalServerRequest(
                { method: "POST", headers: { host: "127.0.0.1:43210" } },
                new URL(`http://127.0.0.1:43210/fonts/upload?t=${tok}`),
                { serverPort: 43210, token: tok, isAllowedOrigin: () => true }
            );
            assert.strictEqual(fontUploadQueryAuth.ok, false, "/fonts/upload must reject query token and require X-Agy-Token header");

            // CSP includes font-src for pinned serverPort + P1-10 full directive patching
            const shellCsp = wp.buildShellCspHeader(43210);
            assert(shellCsp.includes("font-src 'self' http://127.0.0.1:43210 data: blob:"), "Shell CSP must allow font-src from local server");
            const bsMod = require(path.join(ROOT, "customization/agy/core/bootstrap.js"));
            const cspRes = bsMod.rewriteCspHeaderForWallpaper(
                { "Content-Security-Policy": ["default-src 'self'; font-src 'none'; connect-src https://api.example.com"] },
                43210
            );
            const patchedCsp = cspRes["Content-Security-Policy"][0];
            assert(patchedCsp.includes("font-src http://127.0.0.1:43210 data: blob:"), "P1-10: Session CSP hook must replace 'none' and allow font-src from local server");
            assert(patchedCsp.includes("media-src 'self' http://127.0.0.1:43210 blob: data:"), "P1-10: Session CSP hook must add media-src when absent");
            assert(patchedCsp.includes("img-src 'self' http://127.0.0.1:43210 https: blob: data:"), "P1-10: Session CSP hook must add img-src when absent");
            assert(patchedCsp.includes("connect-src http://127.0.0.1:43210 https://api.example.com"), "P1-10: Session CSP hook must extend existing connect-src");
        } finally {
            fs.rmSync(tmpFontsRoot, { recursive: true, force: true });
        }

        // 3. Real client bundle VM test: Dark / Light / System live media query, Contrast, Custom Colors, FontFace registration, and Native Appearance tab hider
        const wpClientJs = wp.buildInjectedJs("default", wp.BASE_THEME, 43210, "tok_theme_test");
        new vm.Script(wpClientJs, { filename: "wallpaperEngine.client.js" });

        // Minimal realistic DOM tree for executing buildInjectedJs in Node VM
        const mkNode = (tag = "div", opts = {}) => {
            const attrs = new Map(Object.entries(opts.attrs || {}));
            const styleMap = new Map();
            const classSet = new Set(opts.classes || []);
            const children = [];
            const node = {
                tagName: tag.toUpperCase(),
                nodeType: 1,
                id: opts.id || "",
                _ownText: opts.text || "",
                innerHTML: "",
                value: "",
                parentElement: null,
                children,
                isConnected: true,
                dataset: {},
                classList: {
                    add: (...a) => a.forEach((x) => classSet.add(x)),
                    remove: (...a) => a.forEach((x) => classSet.delete(x)),
                    toggle: (x, f) => (f === undefined ? (classSet.has(x) ? (classSet.delete(x), false) : (classSet.add(x), true)) : (f ? (classSet.add(x), true) : (classSet.delete(x), false))),
                    contains: (x) => classSet.has(x),
                },
                style: {
                    colorScheme: "",
                    get color() { return styleMap.get("color") || ""; },
                    set color(v) { styleMap.set("color", String(v)); },
                    setProperty: (k, v) => styleMap.set(k, String(v)),
                    getPropertyValue: (k) => styleMap.get(k) || "",
                },
                get textContent() {
                    if (children.length === 0) return node._ownText;
                    return node._ownText + children.map((c) => c.textContent).join(" ");
                },
                set textContent(v) {
                    node._ownText = String(v ?? "");
                    children.length = 0;
                },
                get nextElementSibling() {
                    if (!node.parentElement) return null;
                    const idx = node.parentElement.children.indexOf(node);
                    return idx >= 0 && idx + 1 < node.parentElement.children.length ? node.parentElement.children[idx + 1] : null;
                },
                setAttribute: (k, v) => attrs.set(k, String(v)),
                getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
                removeAttribute: (k) => attrs.delete(k),
                hasAttribute: (k) => attrs.has(k),
                addEventListener() {},
                removeEventListener() {},
                appendChild(c) {
                    if (c && typeof c === "object") {
                        c.parentElement = node;
                        children.push(c);
                    }
                    return c;
                },
                prepend(c) {
                    if (c && typeof c === "object") {
                        c.parentElement = node;
                        children.unshift(c);
                    }
                },
                append(...items) {
                    for (const c of items) node.appendChild(c);
                },
                remove() {},
                play: () => Promise.resolve(),
                pause() {},
                load() {},
                getContext: () => null,
                getBoundingClientRect: () => ({ top: 0, bottom: 32, left: 0, right: 300, width: 300, height: 32 }),
                contains(target) {
                    let cur = target;
                    while (cur) {
                        if (cur === node) return true;
                        cur = cur.parentElement;
                    }
                    return false;
                },
                matches(sel) {
                    return sel.split(",").map((s) => s.trim()).some((part) => {
                        if (part.startsWith("#")) return node.id === part.slice(1);
                        if (part.startsWith(".")) return classSet.has(part.slice(1));
                        const attrSub = /^\[([a-z0-9-]+)\*=["']([^"']+)["']\]$/i.exec(part);
                        if (attrSub) {
                            if (attrSub[1] === "style") return Array.from(styleMap.entries()).some(([k, v]) => `${k}:${v}`.includes(attrSub[2]));
                            return String(node.getAttribute(attrSub[1]) || "").includes(attrSub[2]);
                        }
                        const attrEq = /^\[([a-z0-9-]+)=["']([^"']+)["']\]$/i.exec(part);
                        if (attrEq) return node.getAttribute(attrEq[1]) === attrEq[2];
                        const attrHas = /^\[([a-z0-9-]+)\]$/i.exec(part);
                        if (attrHas) return node.hasAttribute(attrHas[1]);
                        return node.tagName.toLowerCase() === part.toLowerCase();
                    });
                },
                closest(sel) {
                    let cur = node;
                    while (cur) {
                        if (cur.matches(sel)) return cur;
                        cur = cur.parentElement;
                    }
                    return null;
                },
                querySelectorAll(sel) {
                    const out = [];
                    const walk = (n) => {
                        for (const ch of n.children) {
                            if (ch.matches(sel)) out.push(ch);
                            walk(ch);
                        }
                    };
                    walk(node);
                    return out;
                },
                querySelector(sel) {
                    return node.querySelectorAll(sel)[0] || null;
                },
                attachShadow() {
                    const sr = mkNode("shadow-root");
                    const dummyCache = new Map();
                    const getDummy = (sel) => {
                        if (!dummyCache.has(sel)) {
                            const d = mkNode("div", { id: sel.replace(/^#/, "") });
                            d.querySelectorAll = () => [];
                            d.querySelector = (s) => getDummy(s);
                            dummyCache.set(sel, d);
                        }
                        return dummyCache.get(sel);
                    };
                    sr.getElementById = (id) => sr.querySelector("#" + id);
                    sr.querySelector = (sel) => {
                        const real = mkNode("div").querySelector.call(sr, sel);
                        return real || getDummy(sel);
                    };
                    sr.querySelectorAll = (sel) => {
                        const out = [];
                        const walk = (n) => {
                            for (const ch of n.children) {
                                if (ch.matches(sel)) out.push(ch);
                                walk(ch);
                            }
                        };
                        walk(sr);
                        return out;
                    };
                    node.shadowRoot = sr;
                    return sr;
                },
            };
            return node;
        };

        const docEl = mkNode("html");
        const headEl = mkNode("head");
        const bodyEl = mkNode("body");
        docEl.append(headEl, bodyEl);

        // Construct realistic Antigravity Settings -> Appearance DOM (RU)
        const splitRoot = mkNode("div", { attrs: { "data-split-root": "true" } });
        const sidebarWrap = mkNode("div");
        const settingsSidebar = mkNode("div", { attrs: { "data-testid": "settings-sidebar" } });
        const navAppearance = mkNode("button", {
            attrs: { "data-testid": "settings-nav-item-appearance" },
            classes: ["bg-sidebar-secondary"],
            text: "Внешний вид",
        });
        settingsSidebar.appendChild(navAppearance);
        sidebarWrap.appendChild(settingsSidebar);

        const settingsPane = mkNode("div", { attrs: { "data-main-content-body": "true" } });
        const secAppearance = mkNode("section", { id: "sec-appearance" });
        secAppearance.append(
            mkNode("h2", { text: "Внешний вид" }),
            mkNode("div", { text: "Тема Контрастность Шрифт Размер шрифта" })
        );
        const secLight = mkNode("section", { id: "sec-light" });
        secLight.append(
            mkNode("h2", { text: "Светлая тема" }),
            mkNode("div", { text: "Пресет Фон Текст Акцент Предпросмотр кода" })
        );
        const secDark = mkNode("section", { id: "sec-dark" });
        secDark.append(
            mkNode("h2", { text: "Тёмная тема" }),
            mkNode("div", { text: "Пресет Фон Текст Акцент Предпросмотр кода" })
        );
        const secChat = mkNode("section", { id: "sec-chat" });
        secChat.append(
            mkNode("h2", { text: "Чат" }),
            mkNode("div", { text: "Шаги диалога Подробно" })
        );
        const secChatLayout = mkNode("section", { id: "sec-chat-layout" });
        secChatLayout.append(
            mkNode("h2", { text: "Макет чата" }),
            mkNode("div", { text: "Ширина диалога Стандартный" })
        );
        const secA11y = mkNode("section", { id: "sec-a11y" });
        secA11y.append(
            mkNode("h2", { text: "Спецвозможности" }),
            mkNode("div", { text: "Режим экранного диктора" })
        );
        settingsPane.append(secAppearance, secLight, secDark, secChat, secChatLayout, secA11y);
        splitRoot.append(sidebarWrap, settingsPane);
        bodyEl.appendChild(splitRoot);

        // Controllable matchMedia mock for System theme live change testing
        const mqListeners = [];
        const mockMq = {
            matches: true,
            addEventListener: (ev, fn) => { if (ev === "change") mqListeners.push(fn); },
            removeEventListener() {},
        };
        const addedFontFaces = [];
        const docFonts = { add: (ff) => addedFontFaces.push(ff) };
        class MockFontFace {
            constructor(family, source, desc) {
                this.family = family;
                this.source = source;
                this.desc = desc;
            }
            load() { return Promise.resolve(this); }
        }

        const MockCustomEvent = class { constructor(t, o) { this.type = t; this.detail = o?.detail; } };
        const wpSandbox = {
            window: {
                innerWidth: 1280,
                innerHeight: 800,
                matchMedia: (q) => (q === "(prefers-color-scheme: dark)" ? mockMq : { matches: false, addEventListener() {} }),
                addEventListener() {},
                removeEventListener() {},
                dispatchEvent() {},
                CustomEvent: MockCustomEvent,
            },
            CustomEvent: MockCustomEvent,
            document: {
                documentElement: docEl,
                head: headEl,
                body: bodyEl,
                hidden: false,
                visibilityState: "visible",
                fonts: docFonts,
                createElement: (t) => mkNode(t),
                getElementById: (id) => docEl.querySelector("#" + id),
                querySelector: (sel) => docEl.querySelector(sel),
                querySelectorAll: (sel) => docEl.querySelectorAll(sel),
                addEventListener() {},
                removeEventListener() {},
            },
            FontFace: MockFontFace,
            localStorage: { getItem: () => null, setItem() {} },
            MutationObserver: class { observe() {} disconnect() {} },
            EventSource: class { addEventListener() {} close() {} },
            fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({ videos: [], fonts: [] }) }),
            requestAnimationFrame: (fn) => { fn(); return 1; },
            setTimeout: () => 1,
            clearTimeout() {},
            setInterval: () => 1,
            clearInterval() {},
            console,
            Math, Date, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, Promise, parseInt, parseFloat, isFinite, isNaN, encodeURIComponent,
        };
        wpSandbox.window.window = wpSandbox.window;
        wpSandbox.window.document = wpSandbox.document;
        wpSandbox.globalThis = wpSandbox;

        vm.runInNewContext(wpClientJs, wpSandbox, { filename: "wallpaperEngine.runtime.test.js" });

        const api = wpSandbox.window.__agyThemeApi;
        assert(api, "__agyThemeApi must be exposed on window");

        // 3a. Native Appearance blocks hidden, functional blocks & sidebar preserved
        assert.strictEqual(secAppearance.getAttribute("data-agy-hidden-native-appearance"), "1", "Native 'Внешний вид' block must be hidden");
        assert.strictEqual(secLight.getAttribute("data-agy-hidden-native-appearance"), "1", "Native 'Светлая тема' block must be hidden");
        assert.strictEqual(secDark.getAttribute("data-agy-hidden-native-appearance"), "1", "Native 'Тёмная тема' block must be hidden");
        assert.strictEqual(secChat.getAttribute("data-agy-hidden-native-appearance"), null, "'Чат' (Шаги диалога) MUST stay visible");
        assert.strictEqual(secChatLayout.getAttribute("data-agy-hidden-native-appearance"), null, "'Макет чата' (Ширина диалога) MUST stay visible");
        assert.strictEqual(secA11y.getAttribute("data-agy-hidden-native-appearance"), null, "'Спецвозможности' (Режим экранного диктора) MUST stay visible");
        assert.strictEqual(navAppearance.getAttribute("data-agy-hidden-native-appearance"), null, "Settings sidebar nav item MUST stay visible");

        // Also test English flat sibling layout (heading + card without <section> wrapper)
        settingsPane.children.length = 0;
        const enHApp = mkNode("h2", { text: "Appearance" });
        const enCardApp = mkNode("div", { text: "Theme Contrast Font Font Size" });
        const enHLight = mkNode("h2", { text: "Light Theme" });
        const enCardLight = mkNode("div", { text: "Preset Background Foreground Accent Code Preview" });
        const enHDark = mkNode("h2", { text: "Dark Theme" });
        const enCardDark = mkNode("div", { text: "Preset Background Foreground Accent Code Preview" });
        const enHChat = mkNode("h2", { text: "Chat" });
        const enCardChat = mkNode("div", { text: "Conversation Steps" });
        const enHLayout = mkNode("h2", { text: "Chat Layout" });
        const enCardLayout = mkNode("div", { text: "Conversation Width" });
        const enHA11y = mkNode("h2", { text: "Accessibility" });
        const enCardA11y = mkNode("div", { text: "Screen Reader Mode" });
        settingsPane.append(enHApp, enCardApp, enHLight, enCardLight, enHDark, enCardDark, enHChat, enCardChat, enHLayout, enCardLayout, enHA11y, enCardA11y);
        wpSandbox.window.__agyAppearanceSanitizer.scan(wpSandbox.document);
        for (const hiddenEl of [enHApp, enCardApp, enHLight, enCardLight, enHDark, enCardDark]) {
            assert.strictEqual(hiddenEl.getAttribute("data-agy-hidden-native-appearance"), "1", `EN visual block '${hiddenEl.textContent}' must be hidden`);
        }
        for (const keptEl of [enHChat, enCardChat, enHLayout, enCardLayout, enHA11y, enCardA11y]) {
            assert.strictEqual(keptEl.getAttribute("data-agy-hidden-native-appearance"), null, `EN functional block '${keptEl.textContent}' MUST remain visible`);
        }

        // 3b. Native host .light / data-theme / data-color-mode MUST NOT affect our dark theme!
        docEl.classList.add("light");
        docEl.setAttribute("data-theme", "light");
        docEl.setAttribute("data-color-mode", "light");
        const darkPal = api.setState({ themeMode: "dark", darkUseCustomBg: false, darkUseCustomText: false });
        assert.strictEqual(darkPal.effectiveMode, "dark");
        assert.strictEqual(darkPal.isLightSurface, false);
        assert.strictEqual(docEl.dataset.agyThemeMode, "dark");
        assert.strictEqual(docEl.style.getPropertyValue("--agy-tint-rgb"), "12, 14, 20");
        assert.strictEqual(docEl.style.getPropertyValue("--foreground"), "#f8fafc");

        // 3b-reg. Chat mentioning "Внешний вид"/"Светлая тема"/"Тёмная тема" + composer MUST NEVER be hidden when Settings is closed!
        bodyEl.children.length = 0;
        const chatBody = mkNode("div", { attrs: { "data-main-content-body": "true" } });
        const chatMsgH = mkNode("h2", { text: "Светлая тема" });
        const chatMsgP = mkNode("div", { text: "Внешний вид Светлая тема Тёмная тема Чат Макет чата Спецвозможности" });
        const chatComposer = mkNode("div", { classes: ["surface-composer"] });
        chatComposer.append(mkNode("div", { attrs: { contenteditable: "true" }, text: "Спросите что угодно" }));
        chatBody.append(chatMsgH, chatMsgP, chatComposer);
        bodyEl.appendChild(chatBody);
        const hiddenInChat = wpSandbox.window.__agyAppearanceSanitizer.scan(wpSandbox.document);
        assert.strictEqual(hiddenInChat, 0, "Regular chat viewport must NEVER hide any elements");
        assert.strictEqual(chatComposer.getAttribute("data-agy-hidden-native-appearance"), null, "Chat prompt composer must NEVER be hidden");
        assert.strictEqual(chatMsgH.getAttribute("data-agy-hidden-native-appearance"), null, "Chat messages mentioning themes must NEVER be hidden");

        // 3c. Real Light theme mode -> clean light translucent surface + dark readable text
        const lightPal = api.setState({ themeMode: "light", uiContrast: "default", lightUseCustomBg: false, lightUseCustomText: false });
        assert.strictEqual(lightPal.effectiveMode, "light");
        assert.strictEqual(lightPal.isLightSurface, true);
        assert.strictEqual(docEl.dataset.agyThemeMode, "light");
        assert.strictEqual(docEl.style.getPropertyValue("--agy-tint-rgb"), "250, 251, 254");
        assert.strictEqual(docEl.style.getPropertyValue("--foreground"), "#111827");
        assert(
            contrast.contrastRatio(contrast.parseRgb(lightPal.fg), contrast.parseRgb(lightPal.tintRgb)) >= 12,
            "Light mode text must have high WCAG contrast on light surface"
        );

        // 3c-reg. Panel opacity slider directly controls --agy-effective-alpha & --agy-surface-modal-alpha without being pinned at 0.95 by autoContrast
        api.setState({ themeMode: "light", uiContrast: "default", autoContrast: true, panelAlpha: 0.30, dim: 0.36 });
        assert.strictEqual(docEl.style.getPropertyValue("--agy-effective-alpha"), "0.300", "Panel opacity 30% must directly reflect in --agy-effective-alpha");
        api.setState({ panelAlpha: 0.85 });
        assert.strictEqual(docEl.style.getPropertyValue("--agy-effective-alpha"), "0.850", "Panel opacity 85% must directly reflect in --agy-effective-alpha");

        // 3c-reg2. Auto-contrast toggle OFF -> ON properly recomputes lumaBoost even when wallpaperDarkLuma === 0
        api.setState({ themeMode: "light", autoContrast: false, dim: 0.30 });
        assert.strictEqual(docEl.style.getPropertyValue("--agy-luma-boost"), "0.000", "Auto-contrast OFF must set luma-boost to 0");
        api.setState({ themeMode: "light", autoContrast: true, dim: 0.30 });
        assert(parseFloat(docEl.style.getPropertyValue("--agy-luma-boost")) > 0, "Auto-contrast re-enabled in light mode must restore non-zero luma-boost");

        // 3d. System theme mode live reaction to OS matchMedia change
        mockMq.matches = true;
        api.setState({ themeMode: "system" });
        assert.strictEqual(docEl.dataset.agyThemeMode, "dark", "System mode with dark OS must resolve to dark");
        mockMq.matches = false;
        assert(mqListeners.length >= 1, "System theme mode must register matchMedia change listener");
        mqListeners.forEach((fn) => fn({ matches: false }));
        assert.strictEqual(docEl.dataset.agyThemeMode, "light", "System mode must react live when OS switches to light");
        assert.strictEqual(docEl.style.getPropertyValue("--agy-tint-rgb"), "250, 251, 254");

        // 3e. High contrast mode strengthens borders & text contrast
        const defaultLightBorder = docEl.style.getPropertyValue("--agy-border");
        const hcLightPal = api.setState({ themeMode: "light", uiContrast: "high" });
        assert.strictEqual(docEl.dataset.agyContrast, "high");
        assert.strictEqual(hcLightPal.fg, "#000000", "High contrast light mode must use pure black primary text");
        assert.notStrictEqual(docEl.style.getPropertyValue("--agy-border"), defaultLightBorder, "High contrast must strengthen border color");

        // 3f. Separate custom colors for Dark and Light themes + no native OS color input
        assert(!wpUiCode.includes('type="color"'), "Must use custom HSL/HEX picker instead of native OS color input");
        api.setState({
            themeMode: "dark",
            uiContrast: "default",
            darkUseCustomBg: true,
            darkCustomBgHex: "#1e1b4b",
            darkUseCustomText: true,
            darkCustomTextHex: "#fef08a",
            darkCustomAccentHex: "#10b981",
            lightUseCustomBg: true,
            lightCustomBgHex: "#fffbeb",
            lightUseCustomText: true,
            lightCustomTextHex: "#1c1917",
            lightCustomAccentHex: "#d97706",
            adaptiveAccent: false,
        });
        assert.strictEqual(docEl.style.getPropertyValue("--agy-tint-rgb"), "30, 27, 75");
        assert.strictEqual(docEl.style.getPropertyValue("--foreground"), "#fef08a");
        assert.strictEqual(docEl.style.getPropertyValue("--agy-accent-rgb"), "16, 185, 129");
        api.setState({ themeMode: "light" });
        assert.strictEqual(docEl.style.getPropertyValue("--agy-tint-rgb"), "255, 251, 235", "Light theme must use its own separate custom background");
        assert.strictEqual(docEl.style.getPropertyValue("--foreground"), "#1c1917", "Light theme must use its own separate custom text color");
        assert.strictEqual(docEl.style.getPropertyValue("--agy-accent-rgb"), "217, 119, 6", "Light theme must use its own separate custom accent");

        // 3g. Custom font registration via @font-face & FontFace API + application
        api.registerCustomFonts([
            {
                id: "font_TestSans.woff2",
                fileName: "TestSans.woff2",
                name: "TestSans",
                family: "TestSans",
                cssValue: "'TestSans', 'Segoe UI', system-ui, sans-serif",
                format: "woff2",
                urlPath: "/fonts/TestSans.woff2",
            },
        ]);
        const fontStyleEl = docEl.querySelector("#agy-custom-fonts-css");
        assert(fontStyleEl && fontStyleEl.textContent.includes('@font-face{font-family:"TestSans"'), "@font-face must be injected into document");
        assert(fontStyleEl.textContent.includes("/fonts/TestSans.woff2?t=tok_theme_test"), "@font-face src must include auth token");
        assert(addedFontFaces.some((f) => f.family === "TestSans"), "FontFace API must register uploaded font in document.fonts");
        api.setState({ uiFontChoice: "'TestSans', 'Segoe UI', system-ui, sans-serif" });
        assert.strictEqual(docEl.style.getPropertyValue("--agy-ui-font"), "'TestSans', 'Segoe UI', system-ui, sans-serif");
        assert.strictEqual(docEl.style.getPropertyValue("--font-sans"), "'TestSans', 'Segoe UI', system-ui, sans-serif");

        // 4. Regression: Strict CSS isolation (never use :has(.code-line) or :has() on [data-tiling-pane] / [data-main-content-body])
        const injectedCss = wp.buildInjectedCss(wp.BASE_THEME);
        assert(!injectedCss.includes(":has(.code-line)"), "CSS must NEVER use fragile :has(.code-line) selector");
        assert(!/\[data-tiling-pane\][^\n{]*:has\(/i.test(injectedCss), "CSS must NEVER attach :has() to [data-tiling-pane]");
        assert(!/\[data-main-content-body\][^\n{]*:has\(/i.test(injectedCss), "CSS must NEVER attach :has() to [data-main-content-body]");
        assert(
            injectedCss.includes("[data-tiling-pane],\n[data-pane-id]") && injectedCss.includes("background-color: transparent !important;"),
            "Chat tiling panes must stay transparent so wallpaper remains visible"
        );
        assert(
            injectedCss.includes(":is(.file-viewer-root, [data-testid=\"file-viewer\"], .diff-view-mode-detail, .monaco-diff-editor, .monaco-editor, .cm-editor)"),
            "Editor/diff surface must target strictly editor/diff containers"
        );

        // 5. Regression: Unified Surface Layers scale linearly with panelAlpha across ALL layers regardless of reduceBackdropBlur, and data-agy-surface updates live
        const layerKeys = [
            "--agy-surface-base-alpha",
            "--agy-surface-sidebar-alpha",
            "--agy-surface-card-alpha",
            "--agy-surface-composer-alpha",
            "--agy-surface-editor-alpha",
            "--agy-surface-modal-alpha",
        ];
        api.setState({ themeMode: "light", uiContrast: "default", lightUseCustomBg: false, panelAlpha: 0.25, reduceBackdropBlur: true });
        assert.strictEqual(docEl.dataset.agySurface, "light", "data-agy-surface must update dynamically to light");
        const lowNoBlur = Object.fromEntries(layerKeys.map((k) => [k, parseFloat(docEl.style.getPropertyValue(k))]));
        api.setState({ reduceBackdropBlur: false });
        const lowWithBlur = Object.fromEntries(layerKeys.map((k) => [k, parseFloat(docEl.style.getPropertyValue(k))]));
        assert.deepStrictEqual(lowNoBlur, lowWithBlur, "Surface layer alphas must be identical with and without backdrop-blur");

        api.setState({ panelAlpha: 0.90, reduceBackdropBlur: true });
        const highNoBlur = Object.fromEntries(layerKeys.map((k) => [k, parseFloat(docEl.style.getPropertyValue(k))]));
        for (const k of layerKeys) {
            assert(highNoBlur[k] > lowNoBlur[k] + 0.30, `${k} must increase substantially with panelAlpha (${lowNoBlur[k]} -> ${highNoBlur[k]})`);
            const surfaceVar = k.replace(/-alpha$/, "");
            assert(docEl.style.getPropertyValue(surfaceVar).startsWith("rgba(250, 251, 254,"), `${surfaceVar} must resolve with light tint`);
        }

        // High contrast lifts scrim and surface alphas cleanly
        api.setState({ themeMode: "light", uiContrast: "high", panelAlpha: 0.50 });
        assert.strictEqual(docEl.style.getPropertyValue("--agy-hc-scrim-lift"), "0.12");
        const hcBaseAlpha = parseFloat(docEl.style.getPropertyValue("--agy-surface-base-alpha"));
        api.setState({ uiContrast: "default", panelAlpha: 0.50 });
        const defBaseAlpha = parseFloat(docEl.style.getPropertyValue("--agy-surface-base-alpha"));
        assert(hcBaseAlpha > defBaseAlpha, "High contrast must raise surface base alpha over default contrast");

        // Switching back to dark mode updates data-agy-surface to dark
        api.setState({ themeMode: "dark", darkUseCustomBg: false });
        assert.strictEqual(docEl.dataset.agySurface, "dark", "data-agy-surface must update dynamically back to dark");

        // Native Row 1 menu bar & titlebar surface tokens regression checks
        const titlebarLow = contrast.buildUiDesignTokens({ effectiveMode: "dark", tintRgb: "12, 14, 20", accentRgb: "96, 165, 250", panelAlpha: 0, reduceBackdropBlur: false, panelBlurPx: 20 });
        const titlebarMid = contrast.buildUiDesignTokens({ effectiveMode: "dark", tintRgb: "12, 14, 20", accentRgb: "96, 165, 250", panelAlpha: 0.68, reduceBackdropBlur: false, panelBlurPx: 20 });
        const titlebarFull = contrast.buildUiDesignTokens({ effectiveMode: "light", tintRgb: "250, 251, 254", accentRgb: "96, 165, 250", panelAlpha: 1, reduceBackdropBlur: false, panelBlurPx: 20 });
        const titlebarNoBlur = contrast.buildUiDesignTokens({ effectiveMode: "dark", tintRgb: "12, 14, 20", accentRgb: "96, 165, 250", panelAlpha: 0.1, reduceBackdropBlur: true, panelBlurPx: 20 });
        assert.strictEqual(titlebarLow.surfaceTitlebar, "rgba(12, 14, 20, 0.160)");
        assert.strictEqual(titlebarMid.surfaceTitlebar, "rgba(12, 14, 20, 0.724)");
        assert.strictEqual(titlebarFull.surfaceTitlebar, "rgba(250, 251, 254, 0.990)");
        assert(parseFloat(titlebarNoBlur.surfaceTitlebar.split(",")[3]) >= 0.92, "surfaceTitlebar must stay >= 0.92 opaque when reduceBackdropBlur is true");
        assert.strictEqual(Object.keys(titlebarMid.layers).length, 8, "computeSurfaceLayers must preserve exact 6 alphas + panelAlpha + hcScrimLift");
        api.setState({ themeMode: "dark", darkUseCustomBg: false, panelAlpha: 0.68, reduceBackdropBlur: false, panelBlurPx: 20 });
        assert.strictEqual(docEl.style.getPropertyValue("--agy-surface-titlebar"), "rgba(12, 14, 20, 0.724)", "Runtime must sync --agy-surface-titlebar");
        assert(wpUiCode.includes("--agy-surface-titlebar") && injectedCss.includes("--agy-surface-titlebar"), "tokens.css & runtime must define --agy-surface-titlebar");
        assert(injectedCss.includes('[data-testid="custom-window-controls"]') && injectedCss.includes('[data-window-controls]'), "Duplicate window controls must be hidden");
        assert(injectedCss.includes(':not([data-agy-no-topbar="1"]) [data-testid="legacy-window-controls-reserve"]'), "Topbar-visible mode must collapse 96px reserve cutout");
        assert(injectedCss.includes('html[data-agy-theme-mode][data-agy-no-topbar="1"] [data-testid="legacy-window-controls-reserve"]') && injectedCss.includes("width: 138px !important;") && injectedCss.includes("height: 32px !important;"), "no-topbar mode must reserve 138px x 32px for native titleBarOverlay");
        assert(injectedCss.includes('div:has(> div > [data-testid="title-menu-bar"])::before') && injectedCss.includes('button[data-testid="title-menu-bar-item"]:has(+ [data-browser-occluder="true"])') && injectedCss.includes('[data-testid="title-menu-bar-option"]:first-child[tabindex="-1"]'), "Row 1 must isolate glass onto ::before and polish open pill & version divider");
        assert(/html\[data-agy-theme-mode\]:is\(\[data-agy-no-blur="1"\], \[data-agy-blur-skip="1"\]\) div:has\(> div > \[data-testid="title-menu-bar"\]\)::before/.test(injectedCss), "no-blur & blur-skip must disable Row 1 ::before backdrop-filter");

        // 6. Regression: Chat containing .code-line stays isolated, while pale syntax tokens inside code/diff adapt cleanly in Light mode & restore in Dark mode
        bodyEl.children.length = 0;
        const chatPaneWithCode = mkNode("div", { attrs: { "data-tiling-pane": "true" } });
        const chatBodyWithCode = mkNode("div", { attrs: { "data-main-content-body": "true" } });
        const chatCodeBlock = mkNode("div", { classes: ["code-block"] });
        const chatCodeLine = mkNode("div", { classes: ["code-line"] });
        const pastelMintSpan = mkNode("span", { text: "const x = 1;" });
        pastelMintSpan.style.setProperty("color", "#a6e3a1");
        const pastelYellowSpan = mkNode("span", { text: "'hello'" });
        pastelYellowSpan.style.setProperty("color", "#f9e2af");
        chatCodeLine.append(pastelMintSpan, pastelYellowSpan);
        chatCodeBlock.appendChild(chatCodeLine);
        chatBodyWithCode.appendChild(chatCodeBlock);
        chatPaneWithCode.appendChild(chatBodyWithCode);
        bodyEl.appendChild(chatPaneWithCode);

        // Switch to Light mode -> pastel tokens must be adapted to WCAG >= 4.8:1
        api.setState({ themeMode: "light", uiContrast: "default", lightUseCustomBg: false });
        const adaptedCnt = api.adaptCodeSyntax(wpSandbox.document);
        assert.strictEqual(adaptedCnt, 2, "Both pastel tokens in .code-line must adapt in Light mode");
        assert.strictEqual(pastelMintSpan.getAttribute("data-agy-code-adapted"), "1");
        assert.strictEqual(pastelMintSpan.getAttribute("data-agy-orig-color"), "#a6e3a1");
        const adaptedMint = pastelMintSpan.style.getPropertyValue("color");
        const adaptedYellow = pastelYellowSpan.style.getPropertyValue("color");
        assert(
            contrast.contrastRatio(contrast.parseRgb(adaptedMint), [250, 251, 254]) >= 4.8,
            `Adapted green syntax color (${adaptedMint}) must have >= 4.8 contrast on light surface`
        );
        assert(
            contrast.contrastRatio(contrast.parseRgb(adaptedYellow), [250, 251, 254]) >= 4.8,
            `Adapted yellow syntax color (${adaptedYellow}) must have >= 4.8 contrast on light surface`
        );

        // Switch back to Dark mode -> original colors must be restored cleanly
        api.setState({ themeMode: "dark", darkUseCustomBg: false });
        api.adaptCodeSyntax(wpSandbox.document);
        assert.strictEqual(pastelMintSpan.getAttribute("data-agy-code-adapted"), null, "Dark mode must unmark adapted token when original is readable");
        assert.strictEqual(pastelMintSpan.style.getPropertyValue("color"), "#a6e3a1", "Dark mode must restore original syntax color");

        const exBundleForSync = extrasPlugin.buildExtrasClientJs("default", 43210, "tok_ex_sync");
        assert(exBundleForSync.includes("--agy-extras-hover"), "agyExtras must sync --agy-extras-hover for Light/Dark compatibility");
        assert(exBundleForSync.includes("--agy-extras-surface-modal"), "agyExtras must sync --agy-extras-surface-modal");
        assert(exBundleForSync.includes("agy-fonts-sync"), "agyExtras must sync custom @font-face into its Shadow DOM");
        }

        console.log("[27/27] Testing Phase 1-4 audit regressions (UI contrast alpha/4-8 hex, SSRF IPv6 hex, HTTP shell/profile token isolation, Range/font magic, i18n, Picker/Extras DOM)...");
        {
        // 1. agyUiContrast: #RGBA / #RRGGBBAA + alpha blending + 0.45 threshold parity
        const contrastMod = contrast;
        assert.deepStrictEqual(contrastMod.parseRgb("#38bdf880"), [56, 189, 248]);
        assert.deepStrictEqual(contrastMod.parseRgb("#f84c"), [255, 136, 68]);
        const medLightSurf = [184, 184, 184]; // L ~ 0.479 (in [0.45, 0.50))
        const fixedAcc = contrastMod.ensureReadableAccentOnSurface("#ffffff", medLightSurf, 4.5);
        assert(
            contrastMod.contrastRatio(contrastMod.parseRgb(fixedAcc), medLightSurf) >= 4.5,
            `ensureReadableAccentOnSurface on medium-light surface must reach >= 4.5 (got ${fixedAcc})`
        );
        const lowAlphaAdapted = contrastMod.ensureReadableSyntaxColor("rgba(100, 100, 100, 0.25)", "#fafafa", 4.8);
        assert(lowAlphaAdapted && lowAlphaAdapted.startsWith("rgba("), "Low-alpha text over light surface must be alpha-blended & adapted");
        const hex8Adapted = contrastMod.ensureReadableSyntaxColor("#a6e3a1cc", "#fafbfe", 4.8);
        assert(hex8Adapted && hex8Adapted.startsWith("rgba("), "8-digit hex syntax color must preserve alpha & adapt contrast");
        // 5. CSS & UI contracts: --accent-foreground, .filter-tabs 4 cols, Picker .st-sq & Escape guard
        const builtCss = wp.buildInjectedCss(wp.BASE_THEME);
        assert(builtCss.includes("--accent-foreground: var(--agy-on-solid-accent)"), "--accent-foreground must map to --agy-on-solid-accent");
        assert(!wpUiCode.includes("#cpicker-wrap") && !wpUiCode.includes("#s-primary-acc"), "Dead #cpicker-wrap and #s-primary-acc must be removed");
        assert(wpUiCode.includes("grid-template-columns: 1fr 1fr 1fr auto"), ".filter-tabs must fit all 4 buttons in one row");
        }

        console.log("[28/28] Testing unified contrast tokens, player open-mode state machine, recording-safe privacy, and full settings sync...");
        {
        const extrasMod = extrasPlugin;

        // 1. Unified buildUiDesignTokens & computeEffectiveScrimOpacity
        assert.strictEqual(
            contrast.computeEffectiveScrimOpacity(0.36, 0.10, false),
            0.46,
            "computeEffectiveScrimOpacity must combine dim + boost when highContrast=false"
        );
        assert.strictEqual(
            contrast.computeEffectiveScrimOpacity(0.36, 0.10, true),
            0.479,
            "computeEffectiveScrimOpacity must combine boost & scaled hcLift smoothly without over-darkening"
        );
        assert(
            contrast.computeEffectiveScrimOpacity(0.85, 0.25, true) <= 0.90,
            "computeEffectiveScrimOpacity must clamp safely at 0.90 in high contrast"
        );
        const hcDarkBadCustom = contrast.buildUiDesignTokens({
            effectiveMode: "dark",
            tintRgb: "12, 14, 20",
            accentRgb: "96, 165, 250",
            uiContrast: "high",
            panelAlpha: 0.68,
            reduceBackdropBlur: true,
            panelBlurPx: 20,
            useCustomText: true,
            customTextHex: "#475569", // unreadable low contrast on dark bg
        });
        assert(
            contrast.contrastRatio(contrast.parseRgb(hcDarkBadCustom.fg), [12, 14, 20]) >= 7.0,
            "High contrast must enforce >= 7.0:1 text contrast even with dim customTextHex"
        );
        assert.strictEqual(hcDarkBadCustom.panelBlurPx, 0, "reduceBackdropBlur must force panelBlurPx to 0");
        assert(hcDarkBadCustom.surfacePopover.includes("0.980") || hcDarkBadCustom.surfacePopover.includes("0.97"), "Popover surface must stay opaque enough without blur");

        const lightTok = contrast.buildUiDesignTokens({
            effectiveMode: "light",
            tintRgb: "250, 251, 254",
            accentRgb: "245, 158, 11",
            uiContrast: "default",
            panelAlpha: 0.65,
            reduceBackdropBlur: false,
            panelBlurPx: 16,
        });
        assert(lightTok.isLightSurface, "Light palette must detect light surface");
        assert.strictEqual(lightTok.panelBlurPx, 16, "panelBlurPx must apply when reduceBackdropBlur is false");
        assert.strictEqual(lightTok.sliderThumbBg, "#0f172a", "Light surface slider thumb must be dark for clear edge visibility");
        assert(
            contrast.contrastRatio(contrast.parseRgb(lightTok.accentText), [250, 251, 254]) >= 4.5,
            "Light accentText must satisfy WCAG 4.5:1"
        );

        // 2. Font sanitization preserves Unicode family names & sanitization parity
        assert.strictEqual(wp.sanitizeFontFileName("Шрифт Бета.woff2"), "Шрифт Бета.woff2");
        assert.strictEqual(wp.deriveFontFamilyName("Шрифт_Бета.woff2"), "Шрифт Бета");
        const parsedAppearance = wp.sanitizeAppearanceConfig({
            panelBlurPx: 50,
            privacyRevealMode: "never",
            privacyHideStyle: "mask",
            privacyHidePaths: false,
        });
        assert.strictEqual(parsedAppearance.panelBlurPx, 32, "panelBlurPx must clamp to max 32");
        assert.strictEqual(parsedAppearance.privacyRevealMode, "never");
        assert.strictEqual(parsedAppearance.privacyHideStyle, "mask");
        assert.strictEqual(parsedAppearance.privacyHidePaths, false);
        // 6. wallpaperEngine UI code invariants & UX fixes (panelAlpha 0..100, unlocked blur, light preview-card, adaptive scrim)
        assert(wpUiCode.includes('id="r-w-loffset" type="range" min="-5" max="5"'), "Karaoke offset slider must use [-5, 5] range");
        assert(wpUiCode.includes('id="r-alpha" type="range" min="0" max="100" step="1"'), "Panel density slider must expose intuitive 0..100% range");
        assert(wpUiCode.includes('panelAlphaToPct') && wpUiCode.includes('pctToPanelAlpha'), "wallpaperEngine must normalize panelAlpha between UI 0..100% and 0.00..1.00");
        assert(wpUiCode.includes('$("#r-panel-blur").disabled = false'), "Panel blur slider must remain interactive so users can adjust blur without hunting in Performance tab");
        assert(wpUiCode.includes(':host([data-agy-surface="light"])') && wpUiCode.includes('--m-preview-grad'), "Preview card in Wallpapers tab must adapt cleanly to Light theme");
        assert(wpUiCode.includes('--m-panel-bg'), "Modal settings dialog must maintain readable backing even at minimum panel density");
        const backdropBlockMatch = wpUiCode.match(/\.modal-backdrop\s*\{[\s\S]*?\}/);
        assert(backdropBlockMatch && !backdropBlockMatch[0].includes("blur("), ".modal-backdrop must NOT blur the full viewport behind Settings when panel blur changes");
        const noBlurBackdropMatch = wpUiCode.match(/\.modal-backdrop\.no-blur\s*\{[\s\S]*?\}/);
        assert(noBlurBackdropMatch && noBlurBackdropMatch[0].includes("var(--m-backdrop)") && !noBlurBackdropMatch[0].includes("--m-backdrop-noblur"), ".modal-backdrop.no-blur must NOT darken/lighten the screen when toggling blur 0 <-> 1+");
        assert(/\.modal-backdrop\s*\{\s*position:\s*fixed;/.test(wpUiCode), "Expected clean .modal-backdrop rule");
        assert(wpUiCode.includes("backdrop-filter: blur(var(--agy-panel-blur, 20px)) !important;"), "All panel rules should share unified --agy-panel-blur variable");
        assert(!wpUiCode.includes("var(--agy-panel-blur, 18px)") && !wpUiCode.includes("var(--agy-panel-blur, 22px)"), "Outdated inconsistent panel-blur fallbacks must not remain");
        assert(wpUiCode.includes('.monaco-editor-background, .margin, .minimap') && wpUiCode.includes('backdrop-filter: none !important;'), "Nested Monaco surfaces must not stack double backdrop-filter");
        const extrasSrcCheck = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/playerWidget.js"), "utf8");
        assert(extrasSrcCheck.includes("function syncAdaptiveTextColors(evt)") && extrasSrcCheck.includes("evt.detail.panelBlurPx"), "agyExtras must sync --agy-extras-panel-blur from agy-visual-sync event details as fallback");
        assert(
            contrast.getContrastBoost(140, 0.36) > 0,
            "Adaptive contrast boost must activate measurably on medium-bright/colorful wallpapers even with default dim=0.36"
        );
        assert(
            hcDarkBadCustom.surfaceDialog && parseFloat(hcDarkBadCustom.surfaceDialog.split(",")[3]) >= 0.90,
            "surfaceDialog must keep high legibility backing when reduceBackdropBlur is active"
        );
        const lowGlassTok = contrast.buildUiDesignTokens({
            effectiveMode: "light",
            tintRgb: "250, 251, 254",
            accentRgb: "96, 165, 250",
            uiContrast: "high",
            panelAlpha: 0.225,
            reduceBackdropBlur: false,
            panelBlurPx: 23,
        });
        assert(
            parseFloat(lowGlassTok.surfaceDialog.split(",")[3]) <= 0.60,
            "With frosted blur active at 9% density, surfaceDialog must allow genuine glass translucency"
        );
        assert(
            parseFloat(lowGlassTok.surfacePopover.split(",")[3]) <= 0.70,
            "With frosted blur active at 9% density, surfacePopover must allow genuine glass translucency"
        );
        assert(
            parseFloat(lowGlassTok.surfaceEditor.split(",")[3]) <= 0.50,
            "With frosted blur active at 9% density, surfaceEditor must align harmoniously with glass surfaces"
        );
        assert(
            wpUiCode.includes('[data-testid="title-menu-bar"]') && wpUiCode.includes('[data-agy-editor-pane="1"]'),
            "Top menu/tab bar and tagged editor/review panes must share cohesive frosted glass without leaking into chat panes"
        );
        assert(
            wpUiCode.includes('[data-testid="diff-gutter-strip"]') && wpUiCode.includes('syncEditorPaneTags'),
            "Review/Diff Changes view must also receive runtime frosted glass backing"
        );
        assert(
            wpUiCode.includes('html[data-agy-surface="light"] body[data-agy-theme]') && wpUiCode.includes('[class*="bg-foreground/"]'),
            "Light mode must neutralize dark charcoal pill/badge backgrounds"
        );
        assert(
            wpUiCode.includes('syncEditorPaneTags') && wpUiCode.includes('[data-agy-editor-pane="1"]') && wpUiCode.includes('syncLightDarkPills'),
            "wallpaperEngine must tag non-chat diff/editor panes and fix dark charcoal pills in Light mode"
        );
        assert(wpUiCode.includes('panel.addEventListener("pointerdown"'), "Shadow panel outside-dismiss must use pointerdown so dragging cpicker sliders doesn't dismiss it");
        assert(wpUiCode.includes('wpEs.addEventListener("extras"'), "wallpaperEngine SSE must listen for extras updates");
        assert(wpUiCode.includes('#r-w-lsize') && wpUiCode.includes('setR("#r-w-lsize"') && wpUiCode.includes('setR("#r-w-loffset"'), "syncControlsFromState must sync karaoke size & offset back from state");
        }

        {
        console.log("[29/29] Verifying Dark/Light inverted Turn pill detection & OKLab/color(srgb) runtime fix...");
        const wpMod29 = wp;
        const wpCss29 = wpMod29.buildInjectedCss(wpMod29.BASE_THEME);
        const wpJs29 = wpMod29.buildInjectedJs("default", wpMod29.BASE_THEME, 19000, "tok_29");

        assert(
            wpCss29.includes('html[data-agy-surface="dark"] body[data-agy-theme]')
            && wpCss29.includes('[class*="bg-white"]')
            && wpCss29.includes('html:is([data-agy-surface="light"], [data-agy-surface="dark"]) body[data-agy-theme] [data-agy-light-fix="1"]'),
            "CSS must neutralize inverted bright pills in Dark mode as well as dark pills in Light mode"
        );

        const toKebab = (s) => s.replace(/([A-Z])/g, "-$1").toLowerCase();
        const splitTop = (str, sep) => {
            const out = [];
            let cur = "", paren = 0, bracket = 0, quote = "";
            for (let i = 0; i < str.length; i++) {
                const c = str[i];
                if (quote) { cur += c; if (c === quote && str[i - 1] !== "\\") quote = ""; continue; }
                if (c === '"' || c === "'") { quote = c; cur += c; continue; }
                if (c === "(") paren++;
                else if (c === ")" && paren > 0) paren--;
                else if (c === "[") bracket++;
                else if (c === "]" && bracket > 0) bracket--;
                if (paren === 0 && bracket === 0 && ((sep === " " && /\s/.test(c)) || c === sep)) {
                    if (cur.trim()) out.push(cur.trim());
                    cur = "";
                } else {
                    cur += c;
                }
            }
            if (cur.trim()) out.push(cur.trim());
            return out;
        };
        const matchesCompound = (el, compound) => {
            if (!el || el.nodeType !== 1) return false;
            const s = compound.trim();
            if (!s) return false;
            let i = 0;
            while (i < s.length) {
                if (s[i] === "*") { i++; continue; }
                if (s[i] === "#") {
                    i++;
                    let id = "";
                    while (i < s.length && !".#[]:* ".includes(s[i])) id += s[i++];
                    if (el.id !== id) return false;
                } else if (s[i] === ".") {
                    i++;
                    let cls = "";
                    while (i < s.length && !".#[]:* ".includes(s[i])) cls += s[i++];
                    if (!el.classList.contains(cls)) return false;
                } else if (s[i] === "[") {
                    const end = s.indexOf("]", i);
                    if (end === -1) return false;
                    const body = s.slice(i + 1, end);
                    i = end + 1;
                    const eqStar = body.indexOf("*=");
                    const eq = body.indexOf("=");
                    if (eqStar !== -1) {
                        const k = body.slice(0, eqStar).trim();
                        const v = body.slice(eqStar + 2).trim().replace(/^['"]|['"]$/g, "");
                        if (!String(el.getAttribute(k) || "").includes(v)) return false;
                    } else if (eq !== -1) {
                        const k = body.slice(0, eq).trim();
                        const v = body.slice(eq + 1).trim().replace(/^['"]|['"]$/g, "");
                        if (el.getAttribute(k) !== v) return false;
                    } else if (!el.hasAttribute(body.trim())) {
                        return false;
                    }
                } else if (s.startsWith(":is(", i) || s.startsWith(":not(", i)) {
                    const isNot = s.startsWith(":not(", i);
                    const open = i + (isNot ? 5 : 4);
                    let depth = 1, j = open;
                    while (j < s.length && depth > 0) {
                        if (s[j] === "(") depth++;
                        else if (s[j] === ")") depth--;
                        j++;
                    }
                    const inner = s.slice(open, j - 1);
                    i = j;
                    const subOk = splitTop(inner, ",").some((sub) => matchesOne(el, sub));
                    if (isNot ? subOk : !subOk) return false;
                } else if (s[i] === ":") {
                    return false;
                } else {
                    let tag = "";
                    while (i < s.length && !".#[]:* ".includes(s[i])) tag += s[i++];
                    if (el.tagName.toLowerCase() !== tag.toLowerCase()) return false;
                }
            }
            return true;
        };
        const matchesOne = (el, sel) => {
            const parts = splitTop(sel.trim(), " ");
            if (!parts.length) return false;
            if (!matchesCompound(el, parts[parts.length - 1])) return false;
            let cur = el.parentElement;
            for (let pi = parts.length - 2; pi >= 0; pi--) {
                while (cur && !matchesCompound(cur, parts[pi])) cur = cur.parentElement;
                if (!cur) return false;
                cur = cur.parentElement;
            }
            return true;
        };
        const matchesSel = (el, selList) => splitTop(String(selList || ""), ",").some((s) => matchesOne(el, s));

        const mkDom29 = (tag, opts = {}) => {
            const attrs = Object.assign({}, opts.attrs || {});
            const classes = new Set(opts.classes || (opts.className ? String(opts.className).split(/\s+/).filter(Boolean) : []));
            if (opts.id) attrs.id = opts.id;
            const styleMap = new Map();
            const children = [];
            const el = {
                nodeType: 1,
                tagName: tag.toUpperCase(),
                children,
                parentElement: null,
                parentNode: null,
                _bg: opts.bg || "",
                _rect: opts.rect || { width: 120, height: 28 },
                _text: opts.text !== undefined ? opts.text : null,
                isConnected: true,
                innerHTML: "",
                value: "",
                checked: false,
                get id() { return attrs.id || ""; },
                set id(v) { attrs.id = v; },
                get className() { return Array.from(classes).join(" "); },
                set className(v) { classes.clear(); String(v || "").split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
                classList: {
                    add: (...cs) => cs.forEach((c) => classes.add(c)),
                    remove: (...cs) => cs.forEach((c) => classes.delete(c)),
                    contains: (c) => classes.has(c),
                    toggle: (c, force) => {
                        const next = force === undefined ? !classes.has(c) : Boolean(force);
                        if (next) classes.add(c);
                        else classes.delete(c);
                        return next;
                    },
                },
                get nextElementSibling() {
                    if (!el.parentElement) return null;
                    const idx = el.parentElement.children.indexOf(el);
                    return idx >= 0 && idx + 1 < el.parentElement.children.length ? el.parentElement.children[idx + 1] : null;
                },
                style: {
                    setProperty: (k, v) => styleMap.set(k, String(v)),
                    getPropertyValue: (k) => styleMap.get(k) || "",
                    cssText: "",
                },
                dataset: new Proxy({}, {
                    get: (_, prop) => attrs["data-" + toKebab(String(prop))],
                    set: (_, prop, val) => { attrs["data-" + toKebab(String(prop))] = String(val); return true; },
                    deleteProperty: (_, prop) => { delete attrs["data-" + toKebab(String(prop))]; return true; },
                }),
                setAttribute: (k, v) => { attrs[k] = String(v); },
                getAttribute: (k) => (k in attrs ? attrs[k] : null),
                hasAttribute: (k) => k in attrs,
                removeAttribute: (k) => { delete attrs[k]; },
                get textContent() { return el._text !== null ? el._text : children.map((c) => c.textContent).join(""); },
                set textContent(v) { el._text = String(v); },
                appendChild: (ch) => { ch.parentElement = el; ch.parentNode = el; children.push(ch); return ch; },
                append: (...chs) => chs.forEach((ch) => el.appendChild(ch)),
                prepend: (ch) => { if (ch && typeof ch === "object") { ch.parentElement = el; ch.parentNode = el; children.unshift(ch); } return ch; },
                contains: (target) => { let cur = target; while (cur) { if (cur === el) return true; cur = cur.parentElement; } return false; },
                play: () => Promise.resolve(),
                pause() {},
                load() {},
                getContext: () => null,
                remove: () => {
                    if (el.parentElement) {
                        const idx = el.parentElement.children.indexOf(el);
                        if (idx !== -1) el.parentElement.children.splice(idx, 1);
                        el.parentElement = null;
                        el.parentNode = null;
                    }
                },
                attachShadow: () => {
                    const sr = mkDom29("shadow-root");
                    const dummyCache = new Map();
                    const getDummy = (sel) => {
                        if (!dummyCache.has(sel)) {
                            const d = mkDom29("div", { id: sel.replace(/^#/, "") });
                            d.querySelectorAll = () => [];
                            d.querySelector = (s) => getDummy(s);
                            dummyCache.set(sel, d);
                        }
                        return dummyCache.get(sel);
                    };
                    sr.getElementById = (id) => sr.querySelector("#" + id);
                    sr.querySelector = (sel) => {
                        const real = sr.querySelectorAll(sel)[0];
                        return real || getDummy(sel);
                    };
                    return sr;
                },
                getBoundingClientRect: () => el._rect,
                matches: (sel) => matchesSel(el, sel),
                closest: (sel) => {
                    let cur = el;
                    while (cur && cur.nodeType === 1) {
                        if (matchesSel(cur, sel)) return cur;
                        cur = cur.parentElement;
                    }
                    return null;
                },
                querySelectorAll: (sel) => {
                    const res = [];
                    const walk = (n) => {
                        for (const ch of n.children) {
                            if (matchesSel(ch, sel)) res.push(ch);
                            walk(ch);
                        }
                    };
                    walk(el);
                    return res;
                },
                querySelector: (sel) => el.querySelectorAll(sel)[0] || null,
                addEventListener() {},
                removeEventListener() {},
            };
            return el;
        };

        const root29 = mkDom29("html", { rect: { width: 1280, height: 800 } });
        const head29 = mkDom29("head");
        const body29 = mkDom29("body", { rect: { width: 1280, height: 800 } });
        root29.append(head29, body29);

        const split29 = mkDom29("div", { attrs: { "data-split-panes": "true" }, rect: { width: 1280, height: 800 } });
        const leftPane29 = mkDom29("div", { attrs: { "data-tiling-pane": "true" }, rect: { width: 640, height: 800 } });
        const chatBody29 = mkDom29("div", { attrs: { "data-main-content-body": "true" }, rect: { width: 640, height: 800 } });
        const chatPill29 = mkDom29("div", { text: "Chat bubble", bg: "rgba(255, 255, 255, 0.40)", rect: { width: 160, height: 28 } });
        chatBody29.appendChild(chatPill29);
        leftPane29.appendChild(chatBody29);

        const rightPane29 = mkDom29("div", { attrs: { "data-tiling-pane": "true" }, rect: { width: 640, height: 800 } });
        const turnOuter29 = mkDom29("div", { classes: ["rounded-lg"], bg: "color(srgb 1 1 1 / 0.25)", rect: { width: 320, height: 32 } });
        const turnBadge29 = mkDom29("span", { text: "За ход", bg: "oklab(0.98 0 0 / 0.35)", rect: { width: 56, height: 22 } });
        const turnLabel29 = mkDom29("span", { text: "нет матовости в diff", bg: "transparent", rect: { width: 200, height: 22 } });
        turnOuter29.append(turnBadge29, turnLabel29);
        const oklchPill29 = mkDom29("button", { text: "+10", bg: "oklch(0.95 0.002 250 / 0.28)", rect: { width: 42, height: 22 } });
        const accentBtn29 = mkDom29("button", { text: "Apply", bg: "rgb(96, 165, 250)", rect: { width: 70, height: 26 } });
        const diffRemoved29 = mkDom29("div", { attrs: { "data-diff-type": "remove" }, text: "- old", bg: "rgba(255, 255, 255, 0.50)", rect: { width: 400, height: 22 } });
        const codeHost29 = mkDom29("div", { classes: ["monaco-diff-editor"], rect: { width: 600, height: 400 } });
        rightPane29.append(turnOuter29, oklchPill29, accentBtn29, diffRemoved29, codeHost29);

        split29.append(leftPane29, rightPane29);
        const looseShell29 = mkDom29("div", { classes: ["agy-inset-shell"], rect: { width: 640, height: 120 } });
        const looseTurnPill29 = mkDom29("div", { text: "За ход (outside pane)", bg: "oklch(0.96 0 none / 0.35)", rect: { width: 220, height: 30 } });
        looseShell29.appendChild(looseTurnPill29);
        const embeddedReview29 = mkDom29("div", { attrs: { "data-testid": "review-panel" }, rect: { width: 500, height: 120 } });
        const embeddedPill29 = mkDom29("button", { text: "Embedded review pill", bg: "rgba(10, 14, 22, 0.40)", rect: { width: 180, height: 28 } });
        embeddedReview29.appendChild(embeddedPill29);
        chatBody29.appendChild(embeddedReview29);
        body29.append(split29, looseShell29);

        const moHandlers29 = [];
        const timers29 = [];
        const CustomEvent29 = class { constructor(t, o) { this.type = t; this.detail = o?.detail; } };
        const sb29 = {
            window: {
                innerWidth: 1280,
                innerHeight: 800,
                matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }),
                addEventListener() {},
                removeEventListener() {},
                dispatchEvent() {},
                CustomEvent: CustomEvent29,
            },
            CustomEvent: CustomEvent29,
            document: {
                documentElement: root29,
                head: head29,
                body: body29,
                hidden: false,
                visibilityState: "visible",
                fonts: { add() {} },
                createElement: (t) => mkDom29(t),
                getElementById: (id) => root29.querySelector("#" + id),
                querySelector: (sel) => root29.querySelector(sel),
                querySelectorAll: (sel) => root29.querySelectorAll(sel),
                addEventListener() {},
                removeEventListener() {},
            },
            getComputedStyle: (el) => ({
                backgroundColor: el && el._bg ? el._bg : "rgba(0, 0, 0, 0)",
                color: "rgb(255, 255, 255)",
                getPropertyValue: (k) => (el && el.style ? el.style.getPropertyValue(k) : ""),
            }),
            FontFace: class { constructor() {} load() { return Promise.resolve(this); } },
            localStorage: { getItem: () => null, setItem() {} },
            MutationObserver: class {
                constructor(cb) { this._cb = cb; }
                observe(tgt) { moHandlers29.push({ cb: this._cb, tgt }); }
                disconnect() {}
            },
            EventSource: class { addEventListener() {} close() {} },
            fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({ videos: [], fonts: [] }) }),
            requestAnimationFrame: (fn) => { fn(); return 1; },
            setTimeout: (fn, ms) => { const entry = { id: timers29.length + 1, fn, ms, ran: false }; timers29.push(entry); return entry.id; },
            clearTimeout: (id) => { const f = timers29.find((t) => t.id === id); if (f) f.ran = true; },
            setInterval: () => 1,
            clearInterval() {},
            console,
            Math, Date, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, Promise, parseInt, parseFloat, isFinite, isNaN, encodeURIComponent,
        };
        sb29.window.window = sb29.window;
        sb29.window.document = sb29.document;
        sb29.globalThis = sb29;

        vm.runInNewContext(wpJs29, sb29, { filename: "wallpaperEngine.pills.test.js" });
        const api29 = sb29.window.__agyThemeApi;

        // Check editor pane tagging isolates diff pane from chat pane
        api29.syncEditorPaneTags(sb29.document);
        assert.strictEqual(rightPane29.getAttribute("data-agy-editor-pane"), "1", "Diff pane must receive data-agy-editor-pane='1'");
        assert.strictEqual(leftPane29.getAttribute("data-agy-editor-pane"), null, "Chat pane containing [data-main-content-body] must NOT get data-agy-editor-pane");

        // Phase A: Dark mode fixes bright white color(srgb), oklab(), and oklch() pills
        api29.setState({ themeMode: "dark" });
        api29.syncLightDarkPills(sb29.document);
        assert.strictEqual(turnOuter29.getAttribute("data-agy-light-fix"), "1", "Dark mode outer bright pill (color(srgb)) must be tagged '1'");
        assert.strictEqual(turnOuter29.getAttribute("data-agy-pill-surface"), "dark");
        assert.strictEqual(turnBadge29.getAttribute("data-agy-light-fix"), "2", "Dark mode nested bright badge (oklab) must be tagged '2'");
        assert.strictEqual(turnBadge29.getAttribute("data-agy-pill-surface"), "dark");
        assert.strictEqual(oklchPill29.getAttribute("data-agy-light-fix"), "1", "Dark mode bright oklch() pill must be tagged '1'");
        assert.strictEqual(looseTurnPill29.getAttribute("data-agy-light-fix"), "1", "Dark mode pill outside panes with oklch 'none' hue must be fixed");
        assert.strictEqual(turnLabel29.getAttribute("data-agy-light-fix"), null, "Transparent inner text label must stay untagged");
        assert.strictEqual(accentBtn29.getAttribute("data-agy-light-fix"), null, "Saturated accent button must stay untouched");
        assert.strictEqual(diffRemoved29.getAttribute("data-agy-light-fix"), null, "Diff row [data-diff-type] must stay untouched");
        assert.strictEqual(chatPill29.getAttribute("data-agy-light-fix"), null, "Chat panel elements must stay untouched");

        // Phase B: Re-scan under same Dark polarity preserves fixed tags (no flicker even when computed bg updates)
        turnOuter29._bg = "rgba(20, 24, 34, 0.85)";
        api29.syncLightDarkPills(sb29.document);
        assert.strictEqual(turnOuter29.getAttribute("data-agy-light-fix"), "1", "Same-surface re-scan must keep fixed pill without flicker");

        // Phase C: Switch to Light mode -> stale Dark-fixed non-inverted pills clear, and inverted dark pills get fixed
        turnOuter29._bg = "color(srgb 0.02 0.03 0.05 / 0.35)";
        turnBadge29._bg = "oklab(0.12 0 0 / 0.45)";
        oklchPill29._bg = "rgba(248, 250, 252, 0.85)";
        looseTurnPill29._bg = "oklch(0.18 0 none / 0.45)";
        api29.setState({ themeMode: "light" });
        api29.syncLightDarkPills(sb29.document);
        assert.strictEqual(turnOuter29.getAttribute("data-agy-light-fix"), "1", "Light mode outer dark pill must be tagged '1'");
        assert.strictEqual(turnOuter29.getAttribute("data-agy-pill-surface"), "light");
        assert.strictEqual(turnBadge29.getAttribute("data-agy-light-fix"), "2", "Light mode nested dark badge must be tagged '2'");
        assert.strictEqual(turnBadge29.getAttribute("data-agy-pill-surface"), "light");
        assert.strictEqual(oklchPill29.getAttribute("data-agy-light-fix"), null, "Stale dark-mode pill that is already light in Light mode must clear");
        assert.strictEqual(looseTurnPill29.getAttribute("data-agy-light-fix"), "1", "Pill outside editor/tiling/split-panes with oklch 'none' hue must be fixed in Light mode");
        assert.strictEqual(embeddedPill29.getAttribute("data-agy-light-fix"), "1", "Review pill inside [data-testid*='review'] must be fixed even under chat wrapper");

        // Phase D: Dynamic MutationObserver outside PANE_OBSERVER_SEL schedules pill sync
        const dynWrapper29 = mkDom29("div", { rect: { width: 320, height: 60 } });
        const dynPill29 = mkDom29("div", { text: "За ход dynamic", bg: "color(srgb 0 0 0 / 0.45)", rect: { width: 220, height: 28 } });
        dynWrapper29.appendChild(dynPill29);
        body29.appendChild(dynWrapper29);
        for (const h of moHandlers29) {
            if (h.tgt === body29) {
                h.cb([{ type: "childList", target: body29, addedNodes: [dynWrapper29] }]);
            }
        }
        for (const t of timers29) {
            if (!t.ran && t.ms > 0 && t.ms <= 80) { t.ran = true; t.fn(); }
        }
        assert.strictEqual(dynPill29.getAttribute("data-agy-light-fix"), "1", "MutationObserver outside pane selectors must still schedule & fix newly mounted pills");

        // Phase E: syncPanelSurfaces runtime tagging (Settings modal/backdrop/sticky header & Launcher)
        const backdrop29 = mkDom29("div", { rect: { width: 1280, height: 800 } });
        const settingsWrap29 = mkDom29("div", { rect: { width: 920, height: 640 } });
        const settingsSidebar29 = mkDom29("aside", { attrs: { "data-testid": "settings-sidebar" }, rect: { width: 240, height: 640 } });
        const settingsHeader29 = mkDom29("header", { text: "Ave Maria Patcher AG", rect: { width: 680, height: 64 } });
        settingsWrap29.appendChild(settingsSidebar29);
        settingsWrap29.appendChild(settingsHeader29);
        backdrop29.appendChild(settingsWrap29);
        body29.appendChild(backdrop29);

        const launcherCard29 = mkDom29("div", { rect: { width: 520, height: 320 } });
        launcherCard29.appendChild(mkDom29("input", { attrs: { type: "text" }, rect: { width: 480, height: 36 } }));
        launcherCard29.appendChild(mkDom29("button", { text: "Проверка", rect: { width: 480, height: 32 } }));
        launcherCard29.appendChild(mkDom29("button", { text: "Побочный вопрос", rect: { width: 480, height: 32 } }));
        body29.appendChild(launcherCard29);

        api29.syncPanelSurfaces(sb29.document);
        assert.strictEqual(settingsWrap29.getAttribute("data-agy-surface-panel"), "modal", "Settings wrapper must be tagged as modal panel");
        assert.strictEqual(backdrop29.getAttribute("data-agy-modal-backdrop"), "1", "Full-screen Settings overlay must be tagged as modal backdrop");
        assert.strictEqual(settingsHeader29.getAttribute("data-agy-sticky-header"), "1", "Settings header must be tagged as sticky header");
        assert.strictEqual(launcherCard29.getAttribute("data-agy-surface-panel"), "launcher", "Quick-launcher card must be tagged as launcher panel");
        }

        {
        console.log("[30/30] Testing Light washes, unified panel frost CSS, syncPanelSurfaces & shell blur=0...");
        const { buildUiDesignTokens } = contrast;
        const wallpaperEngine = wp;
        const agyShellViews = shell;
        const lightTok30 = buildUiDesignTokens({
            effectiveMode: "light",
            tintRgb: "250, 251, 254",
            accentRgb: "59, 130, 246",
            uiContrast: "default",
            panelAlpha: 0.45,
            reduceBackdropBlur: false,
            panelBlurPx: 32,
        });
        assert(!lightTok30.subtleBg.includes("15, 23, 42"), "Light subtleBg must not use dark slate soot");
        assert(!lightTok30.navBg.includes("15, 23, 42"), "Light navBg must not use dark slate soot");
        assert(!lightTok30.cardBg.includes("15, 23, 42"), "Light cardBg must not use dark slate soot");
        assert(!lightTok30.backdropBg.includes("15, 23, 42"), "Light backdropBg must not use dark slate veil");
        assert(typeof lightTok30.surfaceSticky === "string" && lightTok30.surfaceSticky.startsWith("rgba("), "surfaceSticky token must be emitted");

        const css30 = wallpaperEngine.buildInjectedCss({
            accentRgb: "59, 130, 246",
            tintRgb: "250, 251, 254",
            uiFont: "'Segoe UI', sans-serif",
            monoFont: "'Consolas', monospace",
            baseFontSizePx: 14,
            radiusPx: 10,
        });
        assert(css30.includes('[data-radix-popper-content-wrapper] > *'), "CSS must style Radix popper children");
        assert(css30.includes('[data-slot="hover-card-content"]'), "CSS must style hover-card popovers");
        assert(css30.includes('[data-agy-surface-panel="launcher"]'), "CSS must style centered launcher panel");
        assert(css30.includes('[data-agy-sticky-header="1"]'), "CSS must style sticky modal headers");
        assert(css30.includes('[data-agy-modal-backdrop="1"]'), "CSS must isolate modal backdrop scrims");
        assert(css30.includes('[class*="bg-ide-"]'), "CSS must neutralize dark bg-ide-* classes in Light mode");
        assert(css30.includes(':is([role="tab"], .tab, [data-testid*="tab"])'), "CSS must apply radius to open file tabs");
        assert(css30.includes('.breadcrumbs-below-tabs, .breadcrumbs-control'), "CSS must remove extra pill background on breadcrumbs");
        assert(css30.includes('[class*="animate-pulse"]'), "CSS must keep animated activity dots readable");
        }

        {
        console.log("[31/31] Testing Plain background mode, full 0%..100% panel opacity, ::before backdrop-filter & Backdrop Root cleanup...");
        const contrast31 = contrast;
        const wp31 = wp;
        const shell31 = shell;

        // 1. sanitizeAppearanceConfig supports wallpaperEnabled boolean & full [0, 1] panelAlpha range
        const sanZero = wp31.sanitizeAppearanceConfig({ wallpaperEnabled: false, panelAlpha: 0, panelBlurPx: 32 });
        assert.strictEqual(sanZero.wallpaperEnabled, false);
        assert.strictEqual(sanZero.panelAlpha, 0);
        const sanFull = wp31.sanitizeAppearanceConfig({ wallpaperEnabled: true, panelAlpha: 1 });
        assert.strictEqual(sanFull.wallpaperEnabled, true);
        assert.strictEqual(sanFull.panelAlpha, 1);

        // 2. Full 0%..100% opacity without dead zone when !reduceBackdropBlur (both Default & High Contrast, Dark & Light)
        for (const mode of ["dark", "light"]) {
            for (const uiContrast of ["default", "high"]) {
                const tintRgb = mode === "light" ? "250, 251, 254" : "12, 14, 20";
                const zeroTok = contrast31.buildUiDesignTokens({
                    effectiveMode: mode,
                    tintRgb,
                    accentRgb: "96, 165, 250",
                    uiContrast,
                    panelAlpha: 0,
                    reduceBackdropBlur: false,
                    panelBlurPx: 32,
                });
                const L0 = zeroTok.layers;
                for (const v of [L0.baseAlpha, L0.sidebarAlpha, L0.cardAlpha, L0.composerAlpha, L0.editorAlpha, L0.modalAlpha]) {
                    assert(v >= 0 && v <= 0.08, `${mode}/${uiContrast} 0% surface layer alpha must be in [0, 0.08], got ${v}`);
                }
                const popA0 = parseFloat(zeroTok.surfacePopover.split(",")[3]);
                const dlgA0 = parseFloat(zeroTok.surfaceDialog.split(",")[3]);
                const stkA0 = parseFloat(zeroTok.surfaceSticky.split(",")[3]);
                const bdA0 = parseFloat(zeroTok.backdropBg.split(",")[3]);
                const cardA0 = parseFloat(zeroTok.cardBg.split(",")[3]);
                const navA0 = parseFloat(zeroTok.navBg.split(",")[3]);
                assert(popA0 <= 0.08 && dlgA0 <= 0.08 && stkA0 <= 0.08, `${mode}/${uiContrast} 0% popup/dialog/sticky must be <= 0.08 (got pop=${popA0}, dlg=${dlgA0}, stk=${stkA0})`);
                assert(bdA0 <= 0.08 && cardA0 <= 0.08 && navA0 <= 0.08, `${mode}/${uiContrast} 0% Shadow DOM tokens must be clear glass (bd=${bdA0}, card=${cardA0}, nav=${navA0})`);

                const fullTok = contrast31.buildUiDesignTokens({
                    effectiveMode: mode,
                    tintRgb,
                    accentRgb: "96, 165, 250",
                    uiContrast,
                    panelAlpha: 1,
                    reduceBackdropBlur: false,
                    panelBlurPx: 32,
                });
                const L100 = fullTok.layers;
                assert(L100.sidebarAlpha >= 0.94 && L100.cardAlpha >= 0.96 && L100.modalAlpha >= 0.99, `${mode}/${uiContrast} 100% density must reach near-opaque (${JSON.stringify(L100)})`);
                assert(parseFloat(fullTok.surfaceDialog.split(",")[3]) >= 0.99, `${mode}/${uiContrast} 100% dialog must reach >= 0.99`);
            }
        }
        // High legibility floors MUST still be preserved when reduceBackdropBlur: true even at 0% panelAlpha
        const zeroNoBlurTok = contrast31.buildUiDesignTokens({
            effectiveMode: "light",
            tintRgb: "250, 251, 254",
            accentRgb: "37, 99, 235",
            uiContrast: "default",
            panelAlpha: 0,
            reduceBackdropBlur: true,
            panelBlurPx: 20,
        });
        assert(parseFloat(zeroNoBlurTok.surfaceDialog.split(",")[3]) >= 0.90, "reduceBackdropBlur:true must preserve >= 0.90 dialog legibility backing");
        assert(parseFloat(zeroNoBlurTok.surfacePopover.split(",")[3]) >= 0.92, "reduceBackdropBlur:true must preserve >= 0.92 popover legibility backing");

        // 3. CSS structure: ::before isolation, no opacity<1 animation, Light bg-white neutralization, plain-bg CSS
        const css31 = wp31.buildInjectedCss({ accentRgb: "96, 165, 250", tintRgb: "12, 14, 20" });
        assert(css31.includes('html[data-agy-plain-bg="1"] #agy-wallpaper-layer video'), "CSS must hide wallpaper media & scrim in plain background mode");
        assert(css31.includes('[data-slot="dropdown-menu-sub-content"]') && css31.includes('::before'), "Submenus & menus must use isolated ::before glass layer");
        assert(css31.includes('[data-agy-clear-bd-root="1"]'), "CSS must expose runtime Backdrop Root clearer");
        assert(css31.includes('[class*="backdrop-blur"]'), "CSS must clear Tailwind v4 arbitrary backdrop-blur-[...] ancestor wrappers");
        assert(css31.includes('[class*="bg-white"]'), "Light mode CSS must neutralize opaque bg-white containers in modals/settings");
        assert(!css31.includes("@keyframes agyUiEnter") && css31.includes("animation: none !important;"), "Floating glass panels must suppress transform/opacity enter animations that block nested Chromium backdrop-filter");

        // 5. Client VM test: #sw-plain-bg toggle, Shadow DOM --m-* at 0% & 100%, Backdrop Root & confirm header vs body parity
        const js31 = wp31.buildInjectedJs("default", { accentRgb: "96, 165, 250", tintRgb: "12, 14, 20" }, 0, "");
        const makeEl31 = (tag, opts = {}) => {
            const attrs = new Map(Object.entries(opts.attrs || {}));
            const styleMap = new Map();
            const children = [];
            const clsSet = new Set(opts.classes || []);
            const el = {
                tagName: tag.toUpperCase(),
                nodeType: 1,
                id: attrs.get("id") || "",
                parentElement: null,
                children,
                childNodes: children,
                dataset: {},
                textContent: opts.text || "",
                value: "",
                disabled: false,
                src: "",
                paused: false,
                readyState: 4,
                style: {
                    setProperty(k, v) { styleMap.set(k, String(v)); },
                    getPropertyValue(k) { return styleMap.get(k) || ""; },
                    removeProperty(k) { styleMap.delete(k); },
                },
                classList: {
                    add(...c) { c.forEach((x) => clsSet.add(x)); },
                    remove(...c) { c.forEach((x) => clsSet.delete(x)); },
                    toggle(c, f) { const on = f !== undefined ? !!f : !clsSet.has(c); if (on) clsSet.add(c); else clsSet.delete(c); return on; },
                    contains(c) { return clsSet.has(c); },
                },
                get className() { return Array.from(clsSet).join(" "); },
                set className(s) { clsSet.clear(); String(s || "").split(/\s+/).filter(Boolean).forEach((x) => clsSet.add(x)); },
                setAttribute(k, v) { attrs.set(k, String(v)); if (k === "id") this.id = String(v); },
                getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
                hasAttribute(k) { return attrs.has(k); },
                removeAttribute(k) { attrs.delete(k); },
                appendChild(c) { if (c) { c.parentElement = this; children.push(c); } return c; },
                prepend(c) { if (c) { c.parentElement = this; children.unshift(c); } return c; },
                append(...cs) { cs.forEach((c) => this.appendChild(c)); },
                getBoundingClientRect: () => opts.rect || { width: 320, height: 180 },
                getContext: () => null,
                pause() { this.paused = true; },
                play() { this.paused = false; return Promise.resolve(); },
                load() {},
                addEventListener() {},
                matches(sel) {
                    const role = attrs.get("role");
                    const slot = attrs.get("data-slot");
                    const tid = attrs.get("data-testid");
                    for (const part of String(sel).split(",").map((s) => s.trim())) {
                        if (!part) continue;
                        if (part.startsWith("#") && this.id === part.slice(1)) return true;
                        if (part.startsWith(".") && clsSet.has(part.slice(1))) return true;
                        if (part === '[role="dialog"]' && role === "dialog") return true;
                        if (part === '[role="alertdialog"]' && role === "alertdialog") return true;
                        if (part === '[role="menu"]' && role === "menu") return true;
                        if (part === '[aria-modal="true"]' && attrs.get("aria-modal") === "true") return true;
                        if (part === '[data-slot="hover-card-content"]' && slot === "hover-card-content") return true;
                        if (part === '[data-slot="dropdown-menu-sub-content"]' && slot === "dropdown-menu-sub-content") return true;
                        if (part === '[data-slot="dropdown-menu-content"]' && slot === "dropdown-menu-content") return true;
                        if (part === '[data-testid="settings-sidebar"]' && tid === "settings-sidebar") return true;
                        if (part === '[data-testid="settings-modal"]' && tid === "settings-modal") return true;
                        if (part === 'header' && this.tagName === "HEADER") return true;
                        if (part.startsWith("[") && part.endsWith("]")) {
                            const inner = part.slice(1, -1);
                            const eq = inner.indexOf("=");
                            if (eq > 0) {
                                const ak = inner.slice(0, eq).trim();
                                const av = inner.slice(eq + 1).replace(/^"|"$/g, "");
                                if (attrs.get(ak) === av) return true;
                            } else if (attrs.has(inner)) return true;
                        }
                    }
                    return false;
                },
                closest(sel) { let cur = this; while (cur) { if (cur.matches && cur.matches(sel)) return cur; cur = cur.parentElement; } return null; },
                querySelectorAll(sel) {
                    const out = [];
                    const walk = (n) => {
                        for (const ch of n.children || []) {
                            if (ch.matches && ch.matches(sel)) out.push(ch);
                            walk(ch);
                        }
                    };
                    walk(this);
                    return out;
                },
                querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
                attachShadow() {
                    const host = this;
                    const sr = makeEl31("shadow-root");
                    let _html = "";
                    sr.getElementById = (id) => sr.querySelector("#" + id);
                    sr.querySelector = (sel) => {
                        if (sel.startsWith("#")) return sr._byId?.get(sel.slice(1)) || null;
                        return makeEl31.prototype?.querySelector ? sr.querySelectorAll(sel)[0] : null;
                    };
                    sr.appendChild = (c) => {
                        if (c && typeof c.innerHTML === "string" && c.innerHTML.includes('id="seg-bg-mode"')) {
                            const map = new Map();
                            for (const idMatch of c.innerHTML.matchAll(/id="([^"]+)"/g)) {
                                map.set(idMatch[1], makeEl31("div", { attrs: { id: idMatch[1] } }));
                            }
                            const wpBtn = map.get("lbl-bgmode-wp");
                            const solBtn = map.get("lbl-bgmode-solid");
                            if (wpBtn) wpBtn.dataset.bgmode = "wallpaper";
                            if (solBtn) solBtn.dataset.bgmode = "solid";
                            sr._byId = map;
                            sr.querySelectorAll = (sel) => {
                                if (sel === "#seg-bg-mode button[data-bgmode]") return [wpBtn, solBtn].filter(Boolean);
                                return [];
                            };
                        }
                        host._shadowRootRef = sr;
                        return c;
                    };
                    host.shadowRoot = sr;
                    return sr;
                },
            };
            el._computed = Object.assign({
                position: "fixed",
                backdropFilter: "none",
                webkitBackdropFilter: "none",
                opacity: "1",
                filter: "none",
                clipPath: "none",
                maskImage: "none",
                mixBlendMode: "normal",
                backgroundColor: "rgba(0, 0, 0, 0)",
                borderTopWidth: "0px",
                borderLeftWidth: "0px",
                transform: "none",
                isolation: "auto",
                contain: "none",
                overflow: "visible",
                willChange: "auto",
                zIndex: "auto",
            }, opts.computed || {});
            return el;
        };

        const docEl31 = makeEl31("html");
        const body31 = makeEl31("body");
        docEl31.appendChild(body31);
        const doc31 = {
            documentElement: docEl31,
            body: body31,
            visibilityState: "visible",
            hidden: false,
            createElement: (t) => makeEl31(t),
            getElementById: (id) => body31.querySelector("#" + id) || docEl31.querySelector("#" + id),
            querySelectorAll: (s) => docEl31.querySelectorAll(s),
            querySelector: (s) => docEl31.querySelector(s),
            addEventListener() {},
        };
        const sb31 = vm.createContext({
            window: { addEventListener() {}, dispatchEvent() {}, innerWidth: 1280, innerHeight: 800, matchMedia: () => ({ matches: false, addEventListener() {} }) },
            document: doc31,
            getComputedStyle: (el) => el?._computed || { position: "relative", backdropFilter: "none", opacity: "1", filter: "none", clipPath: "none", maskImage: "none", mixBlendMode: "normal", backgroundColor: "transparent" },
            localStorage: { getItem: () => null, setItem() {} },
            fetch: () => Promise.resolve({ json: () => Promise.resolve({ videos: [], fonts: [] }) }),
            EventSource: function () { return { addEventListener() {}, close() {} }; },
            MutationObserver: function () { return { observe() {}, disconnect() {} }; },
            CustomEvent: function (t, o) { this.type = t; this.detail = o && o.detail; },
            setTimeout: (fn) => 0,
            clearTimeout() {},
            setInterval: () => 0,
            clearInterval() {},
            requestAnimationFrame: (fn) => fn(),
            Date, Math, Number, String, Boolean, Array, Object, Set, Map, JSON, Promise, RegExp, encodeURIComponent, parseInt, parseFloat,
        });
        sb31.window.document = doc31;
        sb31.self = sb31.window;
        vm.runInContext(js31, sb31);
        const api31 = sb31.window.__agyThemeApi;
        assert(api31 && typeof api31.inspectBackdropChain === "function", "__agyThemeApi must expose inspectBackdropChain");

        // Test Shadow DOM --m-* and 0% -> 100% alpha + plain background toggle
        api31.ensureModalUiBuilt();
        api31.setState({ themeMode: "light", panelAlpha: 0, reduceBackdropBlur: false, panelBlurPx: 32, wallpaperEnabled: false });
        assert.strictEqual(docEl31.dataset.agyPlainBg, "1", "Disabling wallpapers must set data-agy-plain-bg=1");
        assert.strictEqual(docEl31.style.getPropertyValue("--agy-scrim-opacity"), "0.000", "Plain background must zero scrim opacity");
        assert.strictEqual(docEl31.style.getPropertyValue("--agy-luma-boost"), "0.000", "Plain background must zero luma boost");
        const shadow31 = doc31.getElementById("agy-wp-shadow-host");
        assert(parseFloat(shadow31.style.getPropertyValue("--m-panel-bg").split(",")[3]) <= 0.08, "Personalization Shadow DOM modal must be genuine glass at 0%");
        assert(parseFloat(shadow31.style.getPropertyValue("--m-backdrop").split(",")[3]) <= 0.05, "Personalization backdrop must not black out 0% glass panel");
        const lblBgWp31 = shadow31.shadowRoot.getElementById("lbl-bgmode-wp");
        const lblBgSolid31 = shadow31.shadowRoot.getElementById("lbl-bgmode-solid");
        assert(lblBgSolid31 && lblBgSolid31.classList.contains("active") && !lblBgWp31.classList.contains("active"), "#seg-bg-mode must select Solid Color when wallpaperEnabled is false");
        const secWpMedia31 = shadow31.shadowRoot.getElementById("sec-wp-media-group");
        const bannerSolid31 = shadow31.shadowRoot.getElementById("banner-solid-bg");
        assert(secWpMedia31 && secWpMedia31.hidden === true, "Wallpaper controls group must hide when Solid background is active");
        assert(bannerSolid31 && bannerSolid31.hidden === false, "Solid background banner must appear when wallpapers are disabled");

        api31.setState({ wallpaperEnabled: true, panelAlpha: 1 });
        assert.strictEqual(docEl31.dataset.agyPlainBg, undefined, "Re-enabling wallpapers must remove data-agy-plain-bg");
        assert(lblBgWp31.classList.contains("active") && !lblBgSolid31.classList.contains("active"), "Re-enabling wallpapers must activate Wallpapers mode");
        assert(secWpMedia31.hidden === false && bannerSolid31.hidden === true, "Re-enabling wallpapers must restore wallpaper controls and hide solid banner");
        assert(parseFloat(shadow31.style.getPropertyValue("--m-panel-bg").split(",")[3]) >= 0.99, "100% density must make Personalization Shadow DOM opaque");

        // Test syncPanelSurfaces + inspectBackdropChain: ancestor Backdrop Root removal & compact confirm modal uniform header
        const bdWrap31 = makeEl31("div", { attrs: { id: "bd-wrap" }, computed: { position: "fixed", opacity: "0.98", backdropFilter: "blur(4px)" }, rect: { width: 1280, height: 800 } });
        const confirmDlg31 = makeEl31("div", { attrs: { role: "alertdialog", "aria-modal": "true" }, computed: { position: "static" }, rect: { width: 380, height: 180 } });
        const confirmHdr31 = makeEl31("header", { text: "Подтвердить отмену", computed: { backgroundColor: "rgb(255, 255, 255)" }, rect: { width: 380, height: 40 } });
        confirmHdr31.appendChild(makeEl31("span", { text: "Confirm" }));
        confirmDlg31.appendChild(confirmHdr31);
        bdWrap31.appendChild(confirmDlg31);
        body31.appendChild(bdWrap31);
        api31.syncPanelSurfaces(doc31);
        assert.strictEqual(bdWrap31.getAttribute("data-agy-clear-bd-root"), "1", "Ancestor with opacity<1 / backdropFilter must be tagged data-agy-clear-bd-root=1");
        assert.strictEqual(confirmDlg31.getAttribute("data-agy-pos-rel"), "1", "Static-positioned dialog host must be tagged data-agy-pos-rel=1 for ::before anchoring");
        assert.strictEqual(confirmHdr31.getAttribute("data-agy-sticky-header"), null, "Compact confirmation modal header must NOT receive uneven sticky-header tint");
        assert.strictEqual(confirmHdr31.getAttribute("data-agy-panel-inner-clear"), "1", "Opaque white header wrapper inside modal must be cleared for uniform density");
        const chain31 = api31.inspectBackdropChain(confirmDlg31);
        assert(chain31.length >= 2 && chain31.some((n) => n.id === "bd-wrap" && n.blocksBackdropFilter === true), "inspectBackdropChain must diagnose ancestor backdrop-filter blockers");
        }

        {
        console.log("[32/32] Testing runtime performance invariants (slider fast-paths, diff-cache, zero-privacy-cascade, blur-skip, zero-reflow)...");
        const contrast32 = contrast;
        const wp32 = wp;

        // 1. Memoized contrast helpers preserve exact deterministic outputs
        const palA = contrast32.getAccessibleTextPalette([12, 14, 20]);
        const palB = contrast32.getAccessibleTextPalette([12, 14, 20]);
        assert.deepStrictEqual(palA, palB, "Memoized getAccessibleTextPalette must return identical palette");
        const accA = contrast32.ensureReadableAccentOnSurface([96, 165, 250], [250, 251, 254], 4.8);
        const accB = contrast32.ensureReadableAccentOnSurface([96, 165, 250], [250, 251, 254], 4.8);
        assert.strictEqual(accA, accB, "Memoized ensureReadableAccentOnSurface must return identical hex");
        assert(contrast32.contrastRatio(contrast32.parseRgb(accA), [250, 251, 254]) >= 4.8, "Memoized accent must meet WCAG >= 4.8");

        // 2. Client VM harness with counters for root CSS writes, events, storage, fetch, and getBoundingClientRect
        const js32 = wp32.buildInjectedJs("default", { accentRgb: "96, 165, 250", tintRgb: "12, 14, 20" }, 0, "");
        const metrics32 = {
            rootSetProp: 0,
            localStorageSet: 0,
            fetchConfigPost: 0,
            privacySyncEvents: 0,
            visualSyncEvents: 0,
            bcrCalls: 0,
            reset() {
                this.rootSetProp = 0;
                this.localStorageSet = 0;
                this.fetchConfigPost = 0;
                this.privacySyncEvents = 0;
                this.visualSyncEvents = 0;
                this.bcrCalls = 0;
            },
        };
        const makeEl32 = (tag, opts = {}) => {
            const attrs = new Map(Object.entries(opts.attrs || {}));
            const styleMap = new Map();
            const children = [];
            const clsSet = new Set(opts.classes || []);
            const isRoot = opts.isRoot === true;
            const el = {
                tagName: tag.toUpperCase(),
                nodeType: 1,
                id: attrs.get("id") || "",
                parentElement: null,
                children,
                childNodes: children,
                dataset: {},
                textContent: opts.text || "",
                value: "",
                disabled: false,
                src: "",
                paused: false,
                readyState: 4,
                style: {
                    setProperty(k, v) {
                        if (isRoot) metrics32.rootSetProp++;
                        styleMap.set(k, String(v));
                    },
                    getPropertyValue(k) { return styleMap.get(k) || ""; },
                    removeProperty(k) { styleMap.delete(k); },
                },
                classList: {
                    add(...c) { c.forEach((x) => clsSet.add(x)); },
                    remove(...c) { c.forEach((x) => clsSet.delete(x)); },
                    toggle(c, f) { const on = f !== undefined ? !!f : !clsSet.has(c); if (on) clsSet.add(c); else clsSet.delete(c); return on; },
                    contains(c) { return clsSet.has(c); },
                },
                get className() { return Array.from(clsSet).join(" "); },
                set className(s) { clsSet.clear(); String(s || "").split(/\s+/).filter(Boolean).forEach((x) => clsSet.add(x)); },
                setAttribute(k, v) { attrs.set(k, String(v)); if (k === "id") this.id = String(v); },
                getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
                hasAttribute(k) { return attrs.has(k); },
                removeAttribute(k) { attrs.delete(k); },
                appendChild(c) { if (c) { c.parentElement = this; children.push(c); } return c; },
                prepend(c) { if (c) { c.parentElement = this; children.unshift(c); } return c; },
                append(...cs) { cs.forEach((c) => this.appendChild(c)); },
                getBoundingClientRect() {
                    metrics32.bcrCalls++;
                    return opts.rect || { width: 160, height: 28 };
                },
                getContext: () => null,
                pause() { this.paused = true; },
                play() { this.paused = false; return Promise.resolve(); },
                load() {},
                addEventListener() {},
                matches(sel) {
                    const role = attrs.get("role");
                    const tid = attrs.get("data-testid");
                    for (const part of String(sel).split(",").map((s) => s.trim())) {
                        if (!part) continue;
                        if (part.startsWith("#") && this.id === part.slice(1)) return true;
                        if (part.startsWith(".") && clsSet.has(part.slice(1))) return true;
                        if (part === '[role="dialog"]' && role === "dialog") return true;
                        if (part === '[data-testid="settings-sidebar"]' && tid === "settings-sidebar") return true;
                        if (part === '[data-main-content-body]' && attrs.has("data-main-content-body")) return true;
                        if (part.toUpperCase() === this.tagName) return true;
                        if (part.startsWith("[") && part.endsWith("]")) {
                            const inner = part.slice(1, -1);
                            const eq = inner.indexOf("=");
                            if (eq > 0) {
                                const ak = inner.slice(0, eq).trim();
                                const av = inner.slice(eq + 1).replace(/^"|"$/g, "");
                                if (attrs.get(ak) === av) return true;
                            } else if (attrs.has(inner)) return true;
                        }
                    }
                    return false;
                },
                closest(sel) { let cur = this; while (cur) { if (cur.matches && cur.matches(sel)) return cur; cur = cur.parentElement; } return null; },
                querySelectorAll(sel) {
                    const out = [];
                    const walk = (n) => {
                        for (const ch of n.children || []) {
                            if (ch.matches && ch.matches(sel)) out.push(ch);
                            walk(ch);
                        }
                    };
                    walk(this);
                    return out;
                },
                querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
                attachShadow() {
                    const host = this;
                    const sr = makeEl32("shadow-root");
                    sr.getElementById = (id) => sr._byId?.get(id) || null;
                    sr.querySelector = (sel) => (sel.startsWith("#") ? sr._byId?.get(sel.slice(1)) || null : null);
                    sr.appendChild = (c) => {
                        if (c && typeof c.innerHTML === "string" && c.innerHTML.includes('id="r-alpha"')) {
                            const map = new Map();
                            for (const idMatch of c.innerHTML.matchAll(/id="([^"]+)"/g)) {
                                map.set(idMatch[1], makeEl32("input", { attrs: { id: idMatch[1] } }));
                            }
                            sr._byId = map;
                        }
                        host._shadowRootRef = sr;
                        return c;
                    };
                    host.shadowRoot = sr;
                    return sr;
                },
            };
            el._computed = Object.assign({ backgroundColor: "rgba(0, 0, 0, 0)" }, opts.computed || {});
            return el;
        };

        const docEl32 = makeEl32("html", { isRoot: true });
        const body32 = makeEl32("body");
        docEl32.appendChild(body32);
        const doc32 = {
            documentElement: docEl32,
            body: body32,
            visibilityState: "visible",
            hidden: false,
            createElement: (t) => makeEl32(t),
            getElementById: (id) => body32.querySelector("#" + id) || docEl32.querySelector("#" + id),
            querySelectorAll: (s) => docEl32.querySelectorAll(s),
            querySelector: (s) => docEl32.querySelector(s),
            addEventListener() {},
        };
        const rafQueue32 = [];
        const sb32 = vm.createContext({
            window: {
                addEventListener() {},
                dispatchEvent(ev) {
                    if (ev && ev.type === "agy-privacy-sync") metrics32.privacySyncEvents++;
                    if (ev && ev.type === "agy-visual-sync") metrics32.visualSyncEvents++;
                },
                innerWidth: 1280,
                innerHeight: 800,
                matchMedia: () => ({ matches: false, addEventListener() {} }),
            },
            document: doc32,
            getComputedStyle: (el) => el?._computed || { backgroundColor: "rgba(0, 0, 0, 0)" },
            localStorage: {
                getItem: () => null,
                setItem() { metrics32.localStorageSet++; },
            },
            fetch: (url, init) => {
                if (String(url).includes("/config") && init && init.method === "POST") metrics32.fetchConfigPost++;
                return Promise.resolve({ json: () => Promise.resolve({ videos: [], fonts: [] }) });
            },
            EventSource: function () { return { addEventListener() {}, close() {} }; },
            MutationObserver: function () { return { observe() {}, disconnect() {} }; },
            CustomEvent: function (t, o) { this.type = t; this.detail = o && o.detail; },
            setTimeout: () => 1,
            clearTimeout() {},
            setInterval: () => 1,
            clearInterval() {},
            requestAnimationFrame: (fn) => { rafQueue32.push(fn); return rafQueue32.length; },
            Date, Math, Number, String, Boolean, Array, Object, Set, Map, JSON, Promise, RegExp, encodeURIComponent, parseInt, parseFloat,
        });
        sb32.window.document = doc32;
        sb32.self = sb32.window;
        vm.runInContext(js32, sb32);
        const flushRaf32 = () => {
            while (rafQueue32.length) {
                const fn = rafQueue32.shift();
                fn();
            }
        };
        flushRaf32();
        const api32 = sb32.window.__agyThemeApi;
        api32.ensureModalUiBuilt();
        const sh32 = doc32.getElementById("agy-wp-shadow-host").shadowRoot;

        // 2a. Verify #r-dim oninput fast-path: ZERO root CSS writes, ZERO visual/privacy sync, ZERO disk/localStorage writes
        api32.setState({ themeMode: "dark", panelAlpha: 0.50, panelBlurPx: 20, reduceBackdropBlur: false, wallpaperEnabled: true });
        flushRaf32();
        metrics32.reset();
        const rDim = sh32.getElementById("r-dim");
        for (let i = 0; i < 10; i++) {
            rDim.value = (0.20 + i * 0.05).toFixed(2);
            rDim.oninput({ target: rDim });
        }
        flushRaf32();
        assert.strictEqual(metrics32.rootSetProp, 0, "#r-dim oninput drag must update scrim directly with 0 :root CSS var writes");
        assert.strictEqual(metrics32.privacySyncEvents, 0, "#r-dim oninput must NOT dispatch agy-privacy-sync");
        assert.strictEqual(metrics32.visualSyncEvents, 0, "#r-dim oninput must NOT dispatch agy-visual-sync");
        assert.strictEqual(metrics32.localStorageSet, 0, "#r-dim oninput drag must NOT write localStorage on every tick");
        assert.strictEqual(metrics32.fetchConfigPost, 0, "#r-dim oninput drag must NOT POST /config on every tick");
        rDim.onchange();
        assert(metrics32.localStorageSet >= 1 && metrics32.fetchConfigPost >= 1, "#r-dim onchange must commit config to localStorage & /config");

        // 2b. Verify #r-alpha oninput rAF coalescing + diff-cache + zero privacy cascade
        metrics32.reset();
        const rAlpha = sh32.getElementById("r-alpha");
        for (let i = 30; i < 40; i++) {
            rAlpha.value = String(i);
            rAlpha.oninput({ target: rAlpha });
        }
        // All 10 rapid oninput ticks before next frame must coalesce into ONE rAF flush
        assert.strictEqual(metrics32.visualSyncEvents, 0, "#r-alpha rapid oninput ticks must coalesce into next rAF");
        flushRaf32();
        assert.strictEqual(metrics32.visualSyncEvents, 1, "10 rapid #r-alpha ticks must coalesce into exactly 1 agy-visual-sync");
        assert.strictEqual(metrics32.privacySyncEvents, 0, "#r-alpha drag must NOT dispatch agy-privacy-sync");
        assert.strictEqual(metrics32.localStorageSet, 0, "#r-alpha drag must NOT write localStorage during drag");
        assert.strictEqual(metrics32.fetchConfigPost, 0, "#r-alpha drag must NOT POST /config during drag");
        assert(metrics32.rootSetProp < 35, `Diff-cache must write only alpha-dependent :root vars (<35), got ${metrics32.rootSetProp}`);

        // 2c. Verify blur-skip activates only at >= 96% opacity and restores real blur at <= 95%
        api32.setState({ panelAlpha: 0.50, panelBlurPx: 20, reduceBackdropBlur: false });
        assert.strictEqual(docEl32.dataset.agyBlurSkip, undefined, "50% panelAlpha must NOT set data-agy-blur-skip");
        assert.strictEqual(docEl32.style.getPropertyValue("--agy-panel-blur"), "20px", "50% panelAlpha must keep full 20px panel blur");
        api32.setState({ panelAlpha: 0.98, panelBlurPx: 20, reduceBackdropBlur: false });
        assert.strictEqual(docEl32.dataset.agyBlurSkip, "1", "98% opaque panelAlpha must set data-agy-blur-skip=1");
        assert.strictEqual(docEl32.style.getPropertyValue("--agy-panel-blur"), "0px", "98% opaque panelAlpha must zero effective panel blur");
        api32.setState({ panelAlpha: 0.65, panelBlurPx: 20, reduceBackdropBlur: false });
        assert.strictEqual(docEl32.dataset.agyBlurSkip, undefined, "Returning to 65% must clear data-agy-blur-skip");
        assert.strictEqual(docEl32.style.getPropertyValue("--agy-panel-blur"), "20px", "Returning to 65% must restore 20px blur");

        // 2d. Verify privacyMode change DOES still dispatch agy-privacy-sync immediately
        metrics32.reset();
        api32.setState({ privacyMode: true });
        assert.strictEqual(metrics32.privacySyncEvents, 1, "Toggling privacyMode must dispatch agy-privacy-sync");
        api32.setState({ panelAlpha: 0.72 });
        assert.strictEqual(metrics32.privacySyncEvents, 1, "Subsequent non-privacy setState must NOT re-dispatch agy-privacy-sync");

        // 2e. Verify syncLightDarkPills avoids getBoundingClientRect on transparent elements & prunes plain chat subtrees
        const chatBody32 = makeEl32("div", { attrs: { "data-main-content-body": "true" } });
        for (let i = 0; i < 40; i++) {
            chatBody32.appendChild(makeEl32("div", { text: "Chat turn " + i, computed: { backgroundColor: "rgb(255, 255, 255)" } }));
        }
        const transparentHolder = makeEl32("div", { text: "Transparent container", computed: { backgroundColor: "rgba(0, 0, 0, 0)" } });
        const invertedWhitePill = makeEl32("div", { text: "Inverted badge", computed: { backgroundColor: "rgb(255, 255, 255)" }, rect: { width: 140, height: 28 } });
        transparentHolder.appendChild(invertedWhitePill);
        body32.appendChild(chatBody32);
        body32.appendChild(transparentHolder);
        api32.setState({ themeMode: "dark" });
        metrics32.reset();
        const tagged32 = api32.syncLightDarkPills(doc32);
        assert.strictEqual(invertedWhitePill.getAttribute("data-agy-light-fix"), "1", "Inverted white pill in dark mode must still be tagged");
        assert(tagged32 >= 1, "syncLightDarkPills must tag inverted pill");
        assert.strictEqual(metrics32.bcrCalls, 1, `syncLightDarkPills must call getBoundingClientRect ONLY on inverted pill candidates (1), got ${metrics32.bcrCalls}`);
        }

        {
        console.log("[33/33] Testing popover glass uniformity, hover-flicker guard, empty caret suppression, and Questionnaire i18n...");
        const wp33 = wp;
        const { buildI18nClientJs } = i18nPlugin;

        // 1. CSS invariants for uniform frosted menus/popovers without isolation Backdrop Root or hover flicker
        const css33 = wp33.buildInjectedCss({
            accentRgb: "96, 165, 250",
            tintRgb: "12, 14, 20",
            uiFont: "'Segoe UI Variable', sans-serif",
            monoFont: "'JetBrains Mono', monospace",
            fontSize: "14px",
        });
        assert(css33.includes(':not(:empty):not([data-agy-nested-popup-host="1"])'), "Popovers/menus must apply direct frosted glass when non-empty and not nesting an unportaled child popup");
        assert(css33.includes("isolation: auto !important;"), "Popovers/menus and cleared Backdrop Roots must reset isolation: auto so nested submenus (e.g. Usage) keep real blur");
        assert(css33.includes("[data-agy-nested-popup-host=\"1\"]:not(:empty)::before"), "Unportaled nested popup hosts must fall back to ::before blur without isolation");
        assert(css33.includes(":not([data-agy-surface-panel]):not([data-agy-nested-popup-host=\"1\"])"), "Standalone overlay rule must NOT override [data-agy-nested-popup-host=1] with double background/blur");
        assert(
            css33.indexOf("[data-agy-nested-popup-host=\"1\"]:not(:empty) {") > css33.indexOf(":not([data-agy-surface-panel]):not([data-agy-nested-popup-host=\"1\"])"),
            "Nested popup host rule must come after standalone overlay rules in CSS cascade"
        );
        assert(css33.includes(":empty::before") && css33.includes("::-webkit-scrollbar"), "Empty floating caret markers and aria-hidden composer mirrors must be suppressed");
        assert(css33.includes('html[data-agy-surface="dark"] body[data-agy-theme]') && css33.includes('[class*="bg-zinc-9"]'), "Dark floating menus/popovers must neutralize hardcoded dark fills to avoid double-blackening");
        assert(css33.includes('html[data-agy-theme-mode]:is([data-agy-no-blur="1"], [data-agy-blur-skip="1"]) body[data-agy-theme]'), "No-blur/blur-skip must match specificity of popover blur rules");

        // 2. Runtime VM test: isolation:isolate cleared on ancestor, nested popup host detected, row hover skips syncLightDarkPills & syncPanelSurfaces
        const js33 = wp33.buildInjectedJs("default", { accentRgb: "96, 165, 250", tintRgb: "12, 14, 20" }, 0, "");
        let observerCallback33 = null;
        const makeEl33 = (tag, opts = {}) => {
            const attrs = new Map(Object.entries(opts.attrs || {}));
            const styleMap = new Map();
            const children = [];
            const clsSet = new Set(opts.classes || []);
            const el = {
                tagName: tag.toUpperCase(),
                nodeType: 1,
                id: attrs.get("id") || "",
                parentElement: null,
                children,
                childNodes: children,
                dataset: {},
                textContent: opts.text || "",
                value: "",
                style: {
                    setProperty(k, v) { styleMap.set(k, String(v)); },
                    getPropertyValue(k) { return styleMap.get(k) || ""; },
                    removeProperty(k) { styleMap.delete(k); },
                },
                classList: {
                    add(...c) { c.forEach((x) => clsSet.add(x)); },
                    remove(...c) { c.forEach((x) => clsSet.delete(x)); },
                    toggle(c, f) { const on = f !== undefined ? !!f : !clsSet.has(c); if (on) clsSet.add(c); else clsSet.delete(c); return on; },
                    contains(c) { return clsSet.has(c); },
                },
                get className() { return Array.from(clsSet).join(" "); },
                set className(s) { clsSet.clear(); String(s || "").split(/\s+/).filter(Boolean).forEach((x) => clsSet.add(x)); },
                setAttribute(k, v) { attrs.set(k, String(v)); if (k === "id") this.id = String(v); },
                getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
                hasAttribute(k) { return attrs.has(k); },
                removeAttribute(k) { attrs.delete(k); },
                appendChild(c) { if (c) { c.parentElement = this; children.push(c); } return c; },
                prepend(c) { if (c) { c.parentElement = this; children.unshift(c); } return c; },
                append(...cs) { cs.forEach((c) => this.appendChild(c)); },
                getBoundingClientRect: () => opts.rect || { width: 220, height: 32 },
                getContext: () => null,
                pause() {},
                play() { return Promise.resolve(); },
                load() {},
                addEventListener() {},
                matches(sel) {
                    const role = attrs.get("role");
                    const slot = attrs.get("data-slot");
                    for (const part of String(sel).split(",").map((s) => s.trim())) {
                        if (!part) continue;
                        if (part.startsWith("#") && this.id === part.slice(1)) return true;
                        if (part.startsWith(".") && clsSet.has(part.slice(1))) return true;
                        if (part.toUpperCase() === this.tagName) return true;
                        if (part === '[role="menu"]' && role === "menu") return true;
                        if (part === '[role="listbox"]' && role === "listbox") return true;
                        if (part === '[role="option"]' && role === "option") return true;
                        if (part === '[role="menuitem"]' && role === "menuitem") return true;
                        if (part === '[data-slot="hover-card-content"]' && slot === "hover-card-content") return true;
                        if (part.startsWith("[") && part.endsWith("]")) {
                            const inner = part.slice(1, -1);
                            const eq = inner.indexOf("=");
                            if (eq > 0) {
                                const ak = inner.slice(0, eq).trim();
                                const av = inner.slice(eq + 1).replace(/^"|"$/g, "");
                                if (attrs.get(ak) === av) return true;
                            } else if (attrs.has(inner)) return true;
                        }
                    }
                    return false;
                },
                closest(sel) { let cur = this; while (cur) { if (cur.matches && cur.matches(sel)) return cur; cur = cur.parentElement; } return null; },
                querySelectorAll(sel) {
                    const out = [];
                    const walk = (n) => {
                        for (const ch of n.children || []) {
                            if (ch.matches && ch.matches(sel)) out.push(ch);
                            walk(ch);
                        }
                    };
                    walk(this);
                    return out;
                },
                querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
                attachShadow() {
                    const sr = makeEl33("shadow-root");
                    sr.getElementById = (id) => sr._byId?.get(id) || null;
                    sr.querySelector = (sel) => (sel.startsWith("#") ? sr._byId?.get(sel.slice(1)) || null : null);
                    sr.appendChild = (c) => {
                        if (c && typeof c.innerHTML === "string") {
                            const map = new Map();
                            for (const idMatch of c.innerHTML.matchAll(/id="([^"]+)"/g)) {
                                map.set(idMatch[1], makeEl33("div", { attrs: { id: idMatch[1] } }));
                            }
                            sr._byId = map;
                        }
                        return c;
                    };
                    this.shadowRoot = sr;
                    return sr;
                },
            };
            el._computed = Object.assign({
                position: "relative",
                backdropFilter: "none",
                webkitBackdropFilter: "none",
                opacity: "1",
                filter: "none",
                clipPath: "none",
                maskImage: "none",
                mixBlendMode: "normal",
                isolation: "auto",
                backgroundColor: "rgba(0, 0, 0, 0)",
                borderTopWidth: "0px",
                borderLeftWidth: "0px",
            }, opts.computed || {});
            return el;
        };

        const docEl33 = makeEl33("html");
        const body33 = makeEl33("body");
        docEl33.appendChild(body33);
        const isoAnc = makeEl33("div", { attrs: { id: "iso-anc" }, computed: { isolation: "isolate" } });
        const modelMenu = makeEl33("div", { attrs: { role: "menu", id: "model-menu" }, computed: { position: "relative" } });
        const darkInnerBox = makeEl33("div", { text: "Models", computed: { backgroundColor: "rgb(15, 16, 20)" } });
        darkInnerBox.appendChild(makeEl33("span", { text: "Gemini 4 Hydrogen" }));
        const usageHoverCard = makeEl33("div", { attrs: { "data-slot": "hover-card-content", id: "usage-card" }, text: "Usage 99%" });
        modelMenu.appendChild(darkInnerBox);
        modelMenu.appendChild(usageHoverCard);
        isoAnc.appendChild(modelMenu);

        const slashListbox = makeEl33("div", { attrs: { role: "listbox", id: "slash-list" } });
        const slashRow = makeEl33("div", { attrs: { role: "option" }, text: "grill-me", computed: { backgroundColor: "rgb(255, 255, 255)" } });
        slashListbox.appendChild(slashRow);
        body33.appendChild(isoAnc);
        body33.appendChild(slashListbox);

        const doc33 = {
            documentElement: docEl33,
            body: body33,
            visibilityState: "visible",
            hidden: false,
            createElement: (t) => makeEl33(t),
            getElementById: (id) => body33.querySelector("#" + id) || docEl33.querySelector("#" + id),
            querySelectorAll: (s) => docEl33.querySelectorAll(s),
            querySelector: (s) => docEl33.querySelector(s),
            addEventListener() {},
        };
        const timers33 = [];
        const sb33 = vm.createContext({
            window: { addEventListener() {}, dispatchEvent() {}, innerWidth: 1280, innerHeight: 800, matchMedia: () => ({ matches: false, addEventListener() {} }) },
            document: doc33,
            getComputedStyle: (el) => el?._computed || { backgroundColor: "rgba(0, 0, 0, 0)" },
            localStorage: { getItem: () => null, setItem() {} },
            fetch: () => Promise.resolve({ json: () => Promise.resolve({ videos: [], fonts: [] }) }),
            EventSource: function () { return { addEventListener() {}, close() {} }; },
            MutationObserver: function (cb) { return { observe() { if (!observerCallback33) observerCallback33 = cb; else observerCallback33 = cb; }, disconnect() {} }; },
            CustomEvent: function (t, o) { this.type = t; this.detail = o && o.detail; },
            setTimeout: (fn) => { timers33.push(fn); return timers33.length; },
            clearTimeout() {},
            setInterval: () => 0,
            clearInterval() {},
            requestAnimationFrame: (fn) => fn(),
            Date, Math, Number, String, Boolean, Array, Object, Set, Map, JSON, Promise, RegExp, encodeURIComponent, parseInt, parseFloat,
        });
        sb33.window.document = doc33;
        sb33.self = sb33.window;
        vm.runInContext(js33, sb33);
        const api33 = sb33.window.__agyThemeApi;
        api33.syncPanelSurfaces(doc33);
        assert.strictEqual(isoAnc.getAttribute("data-agy-clear-bd-root"), "1", "Ancestor with isolation:isolate must be cleared via data-agy-clear-bd-root=1");
        assert.strictEqual(darkInnerBox.getAttribute("data-agy-panel-inner-clear"), "1", "Opaque dark inner wrapper inside Model menu must be cleared to prevent double-blackening");
        assert.strictEqual(modelMenu.getAttribute("data-agy-nested-popup-host"), "1", "Parent menu hosting unportaled nested popup must be tagged data-agy-nested-popup-host=1");
        const usageChain = api33.inspectBackdropChain(usageHoverCard);
        assert(usageChain.some((n) => n.id === "iso-anc" && n.blocksBackdropFilter === true), "inspectBackdropChain must flag ancestor isolation:isolate");

        // Unportaled flyout submenu (e.g. Usage / Thinking Depth) without role="menu" or data-slot must keep frosted glass and lift parent to nested-popup-host
        const modelMenu2 = makeEl33("div", {
            attrs: { role: "menu", id: "model-menu-2" },
            computed: { position: "relative", zIndex: "auto" },
            rect: { left: 20, right: 320, top: 40, bottom: 420, width: 300, height: 380 },
        });
        const usageFlyout = makeEl33("div", {
            attrs: { id: "usage-flyout" },
            classes: ["bg-popover"],
            computed: { position: "absolute", backgroundColor: "rgb(18, 20, 26)", borderTopWidth: "1px", borderLeftWidth: "1px" },
            rect: { left: 324, right: 560, top: 260, bottom: 420, width: 236, height: 160 },
        });
        usageFlyout.appendChild(makeEl33("div", { text: "Использование 88%" }));
        modelMenu2.appendChild(usageFlyout);
        body33.appendChild(modelMenu2);
        api33.syncPanelSurfaces(doc33);
        assert.strictEqual(usageFlyout.getAttribute("data-agy-surface-panel"), "popover", "Flyout submenu without role/data-slot must be tagged data-agy-surface-panel=popover");
        assert.strictEqual(usageFlyout.getAttribute("data-agy-panel-inner-clear"), null, "Flyout submenu must NEVER be cleared via data-agy-panel-inner-clear");
        assert.strictEqual(modelMenu2.getAttribute("data-agy-nested-popup-host"), "1", "Parent menu with flyout submenu must switch to data-agy-nested-popup-host=1 (::before blur)");
        assert.strictEqual(modelMenu2.getAttribute("data-agy-nested-z"), "1", "Parent menu with zIndex:auto must get data-agy-nested-z=1 so ::before stays above page");
        modelMenu2.children.length = 0;
        api33.syncPanelSurfaces(doc33);
        assert.strictEqual(modelMenu2.getAttribute("data-agy-nested-popup-host"), null, "Closing flyout submenu must clear data-agy-nested-popup-host on parent");
        assert.strictEqual(modelMenu2.getAttribute("data-agy-nested-z"), null, "Closing flyout submenu must clear data-agy-nested-z on parent");

        api33.syncLightDarkPills(doc33);
        assert.strictEqual(slashRow.getAttribute("data-agy-light-fix"), null, "Menu/listbox option rows must never be tagged data-agy-light-fix on hover");

        // Hovering a slash-menu row must NOT schedule a syncPanelSurfaces/pill pass
        const prevTimerLen = timers33.length;
        if (observerCallback33) {
            observerCallback33([{ type: "attributes", attributeName: "class", target: slashRow, addedNodes: [] }]);
        }
        assert.strictEqual(timers33.length, prevTimerLen, "Hovering a row inside [role='listbox'] must NOT schedule syncPanelSurfaces/pill sync");

        }

        {
            const wp34 = wp;
        // 4. Verify injectWallpaperUi returns a Promise and runs insertCSS -> exJs -> wpJs in order
        const injectOrder34 = [];
        const fakeWc34 = {
            isDestroyed: () => false,
            getURL: () => "https://127.0.0.1:59999/",
            insertCSS: () => { injectOrder34.push("css"); return Promise.resolve(); },
            executeJavaScript: (code) => {
                if (code.includes("__agyExtrasInitialized")) {
                    injectOrder34.push("exJs");
                    return Promise.resolve();
                }
                if (code.includes("__agyWallpaperInitialized")) {
                    injectOrder34.push("wpJs");
                }
                return Promise.resolve();
            },
        };
        const wpInjPromise34 = wp34.injectWallpaperUi(fakeWc34, "default");
        assert(wpInjPromise34 && typeof wpInjPromise34.then === "function", "injectWallpaperUi must return a Promise");

            const injOk = await wpInjPromise34;
            assert.strictEqual(injOk, true, 'injectWallpaperUi Promise must resolve true');
            assert.deepStrictEqual(injectOrder34, ['css', 'exJs', 'wpJs'], 'insertCSS -> exJs -> wpJs must execute strictly sequentially');
        }

        {
            console.log("[35/35] Checking Base UI nested glass architecture, specificity & backdrop-root guards...");
            const wp35 = wp;
            const css35 = wp35.buildInjectedCss({
                accentRgb: "96, 165, 250",
                tintRgb: "12, 14, 20",
                panelAlpha: 0.72,
                panelBlurPx: 20,
                surfaceMode: "dark",
            });
            const modalBlockStart35 = css35.indexOf('/* Isolated glass backdrop layer via ::before on floating modal');
            const modalBlockEnd35 = css35.indexOf('::before {', modalBlockStart35);
            const modalRuleCss35 = css35.slice(modalBlockStart35, modalBlockEnd35);
            assert(
                modalBlockStart35 >= 0 &&
                modalRuleCss35.includes('isolation: auto !important;') &&
                !/isolation:\s*isolate\b/.test(css35),
                "Modals/dialogs must use isolation: auto !important and CSS must have zero isolation: isolate Backdrop Roots"
            );
            assert(css35.includes('[data-base-ui-portal]') && css35.includes('[data-base-ui-focusable]'), "CSS must support Base UI portals and focusable popups");
            assert(css35.includes('[role="presentation"]:not([data-base-ui-inert]):where([data-open], [data-side], [data-align], [data-nested])'), "Base UI positioner wrappers must stay transparent while preserving [data-base-ui-inert] click-guard clip-path");
            assert(css35.includes('.bg-card:not(:where(') && css35.includes('[role="menu"] .bg-card') && css35.includes('[data-base-ui-portal] .bg-card'), ".bg-card rule must exclude floating menus and use zero-specificity :not(:where(...))");
            assert(!css35.includes('):not(#agy-wallpaper-layer *)'), "Light/Dark neutralizers must keep #agy-wallpaper-layer * inside :not(:where(...)) so specificity never beats popup rules");
            const idxBgCard35 = css35.indexOf('.bg-card:not(:where(');
            const idxSelectTrig35 = css35.indexOf('.agy-select-trigger');
            const idxNoBlur35 = css35.indexOf('html[data-agy-theme-mode]:is([data-agy-no-blur="1"], [data-agy-blur-skip="1"]) body[data-agy-theme]');
            assert(idxNoBlur35 > idxBgCard35 && idxNoBlur35 > idxSelectTrig35, "no-blur/blur-skip rule must come AFTER .bg-card and .agy-select-trigger in cascade order");
            assert(css35.includes('[data-agy-nested-popup-host="1"]:not(:empty)') && css35.indexOf(':has(', css35.indexOf('/* Frame-0 + runtime rule:')) < css35.indexOf('[data-agy-nested-popup-host="1"]:not(:empty) {'), "Frame-0 :has() nested-host rule must apply before runtime tagging");

            const js35 = wp35.buildInjectedJs("default", {
                accentRgb: "96, 165, 250",
                tintRgb: "12, 14, 20",
                panelAlpha: 0.72,
                panelBlurPx: 20,
                surfaceMode: "dark",
            }, 0, "");
            const makeEl35 = (tag, opts = {}) => {
                const attrs = Object.assign({}, opts.attrs || {});
                if (opts.classes && opts.classes.length) attrs.class = opts.classes.join(" ");
                const el = {
                    nodeType: 1,
                    tagName: String(tag || "div").toUpperCase(),
                    parentElement: null,
                    children: [],
                    get childNodes() { return this.children; },
                    dataset: {},
                    value: "",
                    style: {
                        cssText: "",
                        setProperty(k, v) { this[k] = v; },
                        getPropertyValue(k) { return this[k] || ""; },
                        removeProperty(k) { delete this[k]; },
                    },
                    textContent: opts.text || "",
                    get id() { return attrs.id || ""; },
                    set id(v) { attrs.id = v; },
                    get className() { return attrs.class || ""; },
                    set className(v) { attrs.class = String(v || ""); },
                    classList: {
                        add(...cs) {
                            const s = new Set(String(attrs.class || "").split(/\s+/).filter(Boolean));
                            cs.forEach((c) => s.add(c));
                            attrs.class = Array.from(s).join(" ");
                        },
                        remove(...cs) {
                            const s = new Set(String(attrs.class || "").split(/\s+/).filter(Boolean));
                            cs.forEach((c) => s.delete(c));
                            attrs.class = Array.from(s).join(" ");
                        },
                        toggle(c, f) {
                            const s = new Set(String(attrs.class || "").split(/\s+/).filter(Boolean));
                            const on = f !== undefined ? !!f : !s.has(c);
                            if (on) s.add(c); else s.delete(c);
                            attrs.class = Array.from(s).join(" ");
                            return on;
                        },
                        contains: (c) => String(attrs.class || "").split(/\s+/).includes(c),
                    },
                    getAttribute(k) { return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null; },
                    setAttribute(k, v) { attrs[k] = String(v); },
                    hasAttribute(k) { return Object.prototype.hasOwnProperty.call(attrs, k); },
                    removeAttribute(k) { delete attrs[k]; },
                    appendChild(child) {
                        if (child) {
                            child.parentElement = el;
                            el.children.push(child);
                        }
                        return child;
                    },
                    prepend(child) {
                        if (child) {
                            child.parentElement = el;
                            el.children.unshift(child);
                        }
                        return child;
                    },
                    append(...cs) { cs.forEach((c) => el.appendChild(c)); },
                    removeChild(child) {
                        const idx = el.children.indexOf(child);
                        if (idx >= 0) el.children.splice(idx, 1);
                        if (child && child.parentElement === el) child.parentElement = null;
                        return child;
                    },
                    contains(other) {
                        let cur = other;
                        while (cur) {
                            if (cur === el) return true;
                            cur = cur.parentElement;
                        }
                        return false;
                    },
                    getContext: () => null,
                    pause() {},
                    play() { return Promise.resolve(); },
                    load() {},
                    getBoundingClientRect() { return opts.rect || { left: 10, right: 310, top: 10, bottom: 310, width: 300, height: 300 }; },
                    matches(sel) {
                        return String(sel).split(",").map((s) => s.trim()).filter(Boolean).some((s) => {
                            if (s.includes(" > ")) return false;
                            const tokens = s.match(/(?:#[^.[\s]+|\.[^.[\s]+|\[[^\]]+\]|^[a-zA-Z0-9_-]+)/g) || [];
                            if (tokens.length === 0) return false;
                            return tokens.every((tok) => {
                                if (tok.startsWith("#")) return el.id === tok.slice(1);
                                if (tok.startsWith(".")) return String(attrs.class || "").split(/\s+/).includes(tok.slice(1));
                                if (tok.startsWith("[")) {
                                    const m = tok.match(/^\[([a-zA-Z0-9_:-]+)(?:(\*?=)"([^"]*)")?\]$/);
                                    if (!m) return false;
                                    const av = attrs[m[1]];
                                    if (av === undefined) return false;
                                    if (!m[2]) return true;
                                    return m[2] === "*=" ? String(av).includes(m[3]) : String(av) === m[3];
                                }
                                return el.tagName === tok.toUpperCase();
                            });
                        });
                    },
                    closest(sel) {
                        let cur = el;
                        while (cur) {
                            if (cur.matches(sel)) return cur;
                            cur = cur.parentElement;
                        }
                        return null;
                    },
                    querySelectorAll(sel) {
                        const out = [];
                        const walk = (node) => {
                            for (const c of node.children) {
                                if (c.matches(sel)) out.push(c);
                                walk(c);
                            }
                        };
                        walk(el);
                        return out;
                    },
                    querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
                    addEventListener() {},
                    removeEventListener() {},
                    attachShadow() {
                        const sr = makeEl35("shadow-root");
                        sr.getElementById = (id) => sr._byId?.get(id) || null;
                        sr.querySelector = (sel) => (sel.startsWith("#") ? sr._byId?.get(sel.slice(1)) || null : null);
                        sr.appendChild = (c) => {
                            if (c && typeof c.innerHTML === "string") {
                                const map = new Map();
                                for (const idMatch of c.innerHTML.matchAll(/id="([^"]+)"/g)) {
                                    map.set(idMatch[1], makeEl35("div", { attrs: { id: idMatch[1] } }));
                                }
                                sr._byId = map;
                            }
                            return c;
                        };
                        el.shadowRoot = sr;
                        return sr;
                    },
                };
                el._computed = Object.assign({
                    position: "relative",
                    zIndex: "auto",
                    backdropFilter: "none",
                    webkitBackdropFilter: "none",
                    opacity: "1",
                    filter: "none",
                    clipPath: "none",
                    maskImage: "none",
                    mixBlendMode: "normal",
                    isolation: "auto",
                    contain: "none",
                    willChange: "auto",
                    display: "block",
                    visibility: "visible",
                    backgroundColor: "rgba(0, 0, 0, 0)",
                    borderTopWidth: "0px",
                    borderLeftWidth: "0px",
                }, opts.computed || {});
                return el;
            };

            const docEl35 = makeEl35("html");
            const body35 = makeEl35("body");
            docEl35.appendChild(body35);

            // Base UI State A: portal -> positioner -> parent menu #r8s
            const portal1 = makeEl35("div", { attrs: { "data-base-ui-portal": "", id: "portal-1" }, computed: { contain: "paint" } });
            const pos1 = makeEl35("div", { attrs: { role: "presentation", "data-open": "", "data-side": "top", id: "pos-1" }, computed: { position: "fixed", zIndex: "50", willChange: "isolation, transform" } });
            const menuR8s = makeEl35("div", {
                attrs: { role: "menu", "data-base-ui-focusable": "", id: "r8s" },
                classes: ["agy-overlay", "surface-glass", "bg-card"],
                computed: { position: "relative", zIndex: "auto" },
            });
            const modelPanelWrap = makeEl35("div", { attrs: { "data-testid": "model-selector-panel", id: "ms-panel" } });
            const menuItemUsage = makeEl35("div", { attrs: { role: "menuitem", id: "item-usage" }, text: "Show Usage" });
            modelPanelWrap.appendChild(menuItemUsage);
            menuR8s.appendChild(modelPanelWrap);
            pos1.appendChild(menuR8s);
            portal1.appendChild(pos1);
            body35.appendChild(portal1);

            // Modal dialog with zIndex:auto must get data-agy-nested-z=1 (not data-agy-nested-popup-host)
            const modal35 = makeEl35("div", { attrs: { role: "dialog", id: "modal-35" }, computed: { position: "fixed", zIndex: "auto" } });
            modal35.appendChild(makeEl35("div", { text: "Modal body" }));
            body35.appendChild(modal35);

            const doc35 = {
                documentElement: docEl35,
                body: body35,
                visibilityState: "visible",
                hidden: false,
                createElement: (t) => makeEl35(t),
                getElementById: (id) => docEl35.querySelector("#" + id),
                querySelectorAll: (s) => docEl35.querySelectorAll(s),
                querySelector: (s) => docEl35.querySelector(s),
                addEventListener() {},
            };
            const obsCbs35 = [];
            const timers35 = [];
            let rafCalls35 = 0;
            const sb35 = vm.createContext({
                window: { addEventListener() {}, dispatchEvent() {}, innerWidth: 1280, innerHeight: 800, matchMedia: () => ({ matches: false, addEventListener() {} }) },
                document: doc35,
                getComputedStyle: (el) => el?._computed || { backgroundColor: "rgba(0, 0, 0, 0)" },
                localStorage: { getItem: () => null, setItem() {} },
                fetch: () => Promise.resolve({ json: () => Promise.resolve({ videos: [], fonts: [] }) }),
                EventSource: function () { return { addEventListener() {}, close() {} }; },
                MutationObserver: function (cb) { return { observe() { if (!obsCbs35.includes(cb)) obsCbs35.push(cb); }, disconnect() {} }; },
                CustomEvent: function (t, o) { this.type = t; this.detail = o && o.detail; },
                setTimeout: (fn) => { timers35.push(fn); return timers35.length; },
                clearTimeout() {},
                setInterval: () => 0,
                clearInterval() {},
                requestAnimationFrame: (fn) => { rafCalls35++; fn(); return rafCalls35; },
                Date, Math, Number, String, Boolean, Array, Object, Set, Map, JSON, Promise, RegExp, encodeURIComponent, parseInt, parseFloat,
            });
            sb35.window.document = doc35;
            sb35.self = sb35.window;
            vm.runInContext(js35, sb35);
            const api35 = sb35.window.__agyThemeApi;

            // Verify State A
            api35.syncPanelSurfaces(doc35);
            assert.strictEqual(portal1.getAttribute("data-agy-surface-panel"), null, "Base UI portal must never be tagged as glass surface");
            assert.strictEqual(pos1.getAttribute("data-agy-surface-panel"), null, "Base UI positioner [role=presentation] must never be tagged as glass surface");
            assert.strictEqual(menuR8s.getAttribute("data-agy-nested-popup-host"), null, "State A menu with no submenu must NOT be nested host");
            assert.strictEqual(modal35.getAttribute("data-agy-nested-z"), "1", "Modal with zIndex:auto must get data-agy-nested-z=1 instead of relying on isolation:isolate");
            assert.strictEqual(modal35.getAttribute("data-agy-nested-popup-host"), null, "Modal must NOT get data-agy-nested-popup-host");
            assert.strictEqual(portal1.getAttribute("data-agy-clear-bd-root"), "1", "Ancestor portal with contain:paint must be cleared");
            assert.strictEqual(pos1.getAttribute("data-agy-clear-bd-root"), "1", "Ancestor positioner with will-change:isolation must be cleared");
            const r8sChain = api35.inspectBackdropChain(menuR8s);
            assert(r8sChain.some((n) => n.id === "portal-1" && n.blocksBackdropFilter === true), "inspectBackdropChain must flag contain:paint");
            assert(r8sChain.some((n) => n.id === "pos-1" && n.blocksBackdropFilter === true), "inspectBackdropChain must flag will-change:isolation");

            // State B: Mount unportaled Base UI submenu #pos-2[role="presentation"][data-nested] -> #rr1[role="menu"] inside #r8s
            const pos2 = makeEl35("div", {
                attrs: { role: "presentation", "data-open": "", "data-side": "right", "data-nested": "", id: "pos-2" },
                computed: { position: "fixed", zIndex: "6000" },
                rect: { left: 320, right: 540, top: 60, bottom: 260, width: 220, height: 200 },
            });
            const menuRr1 = makeEl35("div", {
                attrs: { role: "menu", "data-base-ui-focusable": "", id: "rr1" },
                classes: ["agy-overlay", "surface-glass", "bg-card"],
                computed: { position: "relative", zIndex: "auto" },
                rect: { left: 320, right: 540, top: 60, bottom: 260, width: 220, height: 200 },
            });
            menuRr1.appendChild(makeEl35("div", { attrs: { role: "menuitem", id: "rr1-item" }, text: "High" }));
            pos2.appendChild(menuRr1);
            modelPanelWrap.appendChild(pos2);
            api35.syncPanelSurfaces(doc35);
            assert.strictEqual(pos2.getAttribute("data-agy-surface-panel"), null, "Base UI nested [role=presentation] positioner must NOT receive data-agy-surface-panel=popover");
            assert.strictEqual(pos2.getAttribute("data-agy-nested-popup-host"), null, "Base UI nested [role=presentation] positioner must NOT become nested-popup-host");
            assert.strictEqual(menuR8s.getAttribute("data-agy-nested-popup-host"), "1", "Parent Base UI menu #r8s must switch to data-agy-nested-popup-host=1");
            assert.strictEqual(menuR8s.getAttribute("data-agy-nested-z"), "1", "Parent menu with zIndex:auto must get data-agy-nested-z=1");
            assert.strictEqual(menuRr1.getAttribute("data-agy-nested-popup-host"), null, "Leaf submenu #rr1 must remain direct glass layer");
            assert.strictEqual(menuRr1.getAttribute("data-agy-panel-inner-clear"), null, "Leaf submenu #rr1 must NEVER be inner-cleared");

            // Level 3 cascade inside #rr1
            const pos3 = makeEl35("div", { attrs: { role: "presentation", "data-open": "", "data-nested": "", id: "pos-3" }, computed: { position: "fixed", zIndex: "6100" } });
            const menuRr2 = makeEl35("div", { attrs: { role: "menu", "data-base-ui-focusable": "", id: "rr2" }, computed: { position: "relative", zIndex: "auto" } });
            menuRr2.appendChild(makeEl35("span", { text: "Level 3" }));
            pos3.appendChild(menuRr2);
            menuRr1.appendChild(pos3);
            api35.syncPanelSurfaces(doc35);
            assert.strictEqual(menuR8s.getAttribute("data-agy-nested-popup-host"), "1", "Level 1 parent #r8s must remain nested host in 3-level cascade");
            assert.strictEqual(menuRr1.getAttribute("data-agy-nested-popup-host"), "1", "Level 2 parent #rr1 must also switch to nested host in 3-level cascade");
            assert.strictEqual(menuRr2.getAttribute("data-agy-nested-popup-host"), null, "Level 3 leaf #rr2 must remain direct glass layer");

            // Closing Level 3 restores #rr1 to leaf and keeps #r8s as nested host
            menuRr1.removeChild(pos3);
            api35.syncPanelSurfaces(doc35);
            assert.strictEqual(menuRr1.getAttribute("data-agy-nested-popup-host"), null, "Closing Level 3 must restore #rr1 to leaf glass layer");
            assert.strictEqual(menuR8s.getAttribute("data-agy-nested-popup-host"), "1", "Closing Level 3 must keep #r8s as nested host while #rr1 is open");

            // Hiding #rr1 with hidden attribute must restore #r8s to direct leaf
            menuRr1.setAttribute("hidden", "");
            api35.syncPanelSurfaces(doc35);
            assert.strictEqual(menuR8s.getAttribute("data-agy-nested-popup-host"), null, "Hidden submenu must NOT keep parent locked in nested-host mode");
            menuRr1.removeAttribute("hidden");

            // MutationObserver: row hover ignored vs data-open attribute handled
            assert(obsCbs35.length >= 2, "MutationObserver callbacks including codeSyntaxObserver must be registered");
            const beforeTimers = timers35.length;
            const beforeRafs = rafCalls35;
            obsCbs35.forEach((cb) => cb([{ type: "attributes", target: menuItemUsage, attributeName: "class" }]));
            assert.strictEqual(timers35.length, beforeTimers, "Menuitem hover class mutation must NOT schedule surface re-scan");
            assert.strictEqual(rafCalls35, beforeRafs, "Menuitem hover class mutation must NOT schedule rAF surface re-scan");
            obsCbs35.forEach((cb) => cb([{ type: "attributes", target: pos2, attributeName: "data-open" }]));
            assert(timers35.length > beforeTimers || rafCalls35 > beforeRafs, "data-open toggle on Base UI positioner MUST schedule surface re-scan");

            // Idempotency regression test: simulate real Chromium CSS feedback where our own attributes change computed styles
            const settingsInnerPane = makeEl35("div", { id: "settings-right-pane", computed: { backgroundColor: "rgb(20, 22, 28)" } });
            settingsInnerPane.appendChild(makeEl35("span", { text: "General settings" }));
            modal35.appendChild(settingsInnerPane);
            modal35._computed.position = "static";
            modal35._computed.zIndex = "auto";
            menuR8s._computed.position = "static";
            menuR8s._computed.zIndex = "auto";
            sb35.getComputedStyle = (el) => {
                const base = Object.assign({}, el?._computed || { backgroundColor: "rgba(0, 0, 0, 0)" });
                if (el && el.getAttribute("data-agy-pos-rel") === "1") base.position = "relative";
                if (el && el.getAttribute("data-agy-nested-z") === "1") base.zIndex = "1";
                if (el && el.getAttribute("data-agy-clear-bd-root") === "1") {
                    base.contain = "none";
                    base.willChange = "auto";
                    base.isolation = "auto";
                    base.backdropFilter = "none";
                }
                if (el && el.getAttribute("data-agy-panel-inner-clear") === "1") {
                    base.backgroundColor = "rgba(0, 0, 0, 0)";
                }
                return base;
            };
            api35.syncPanelSurfaces(doc35);
            assert.strictEqual(modal35.getAttribute("data-agy-pos-rel"), "1", "Pass 1: modal gets data-agy-pos-rel=1");
            assert.strictEqual(modal35.getAttribute("data-agy-nested-z"), "1", "Pass 1: modal gets data-agy-nested-z=1");
            assert.strictEqual(settingsInnerPane.getAttribute("data-agy-panel-inner-clear"), "1", "Pass 1: opaque Settings inner pane gets data-agy-panel-inner-clear=1");
            assert.strictEqual(menuR8s.getAttribute("data-agy-pos-rel"), "1", "Pass 1: menu gets data-agy-pos-rel=1");
            assert.strictEqual(menuR8s.getAttribute("data-agy-nested-z"), "1", "Pass 1: nested host menu gets data-agy-nested-z=1");
            assert.strictEqual(portal1.getAttribute("data-agy-clear-bd-root"), "1", "Pass 1: portal gets data-agy-clear-bd-root=1");
            // Pass 2 & Pass 3 with live CSS feedback MUST NOT remove/ping-pong any attribute!
            api35.syncPanelSurfaces(doc35);
            api35.syncPanelSurfaces(doc35);
            assert.strictEqual(modal35.getAttribute("data-agy-pos-rel"), "1", "Pass 2/3: modal MUST retain data-agy-pos-rel=1 without ping-pong flicker");
            assert.strictEqual(modal35.getAttribute("data-agy-nested-z"), "1", "Pass 2/3: modal MUST retain data-agy-nested-z=1 without ping-pong flicker");
            assert.strictEqual(settingsInnerPane.getAttribute("data-agy-panel-inner-clear"), "1", "Pass 2/3: Settings inner pane MUST retain data-agy-panel-inner-clear=1 (no flicker / dark revert)");
            assert.strictEqual(menuR8s.getAttribute("data-agy-pos-rel"), "1", "Pass 2/3: menu MUST retain data-agy-pos-rel=1 without border flicker");
            assert.strictEqual(menuR8s.getAttribute("data-agy-nested-z"), "1", "Pass 2/3: menu MUST retain data-agy-nested-z=1 without border flicker");
            assert.strictEqual(portal1.getAttribute("data-agy-clear-bd-root"), "1", "Pass 2/3: portal MUST retain data-agy-clear-bd-root=1 without ping-pong");

            // Settings modal single-glass-layer & visual parity with Personalization modal:
            // Deeply nested [data-testid="settings-sidebar"] (7 levels inside [role="dialog"]) must NOT double-tag an inner div as modal
            assert(
                css35.includes('[data-split-root="true"]:has([data-testid="settings-sidebar"])\n)::before {\n    content: none !important;') ||
                css35.includes('[data-testid*="drawer"]\n)::before {\n    content: none !important;'),
                "Nested modal/split-root candidates inside [role=dialog] must suppress duplicate ::before glass layers"
            );
            assert(
                css35.includes('[data-testid="settings-sidebar"] :is(button, a, [role="tab"], [role="button"]):is(.bg-sidebar-secondary,') &&
                !css35.includes('[data-testid="settings-sidebar"] :is(button, a, [role="tab"], [role="button"]):is(.bg-sidebar-secondary, .bg-secondary, .bg-accent, .bg-muted, [class*="bg-sidebar-"]'),
                "Settings sidebar active items must use strict active states (never substring [class*='bg-sidebar-'] that matches hover: classes)"
            );
            assert(
                css35.includes(':has(> [data-testid^="mode-option-"])') &&
                css35.includes(':is(.agy-select-trigger, button[role="combobox"], select)'),
                "Settings must strip nested box-in-box wrapper around mode-option cards and unify select triggers"
            );
            let deepWrap = modal35;
            for (let lvl = 0; lvl < 7; lvl++) {
                const w = makeEl35("div", { attrs: { id: "settings-wrap-" + lvl } });
                deepWrap.appendChild(w);
                deepWrap = w;
            }
            const settingsSb35 = makeEl35("aside", { attrs: { "data-testid": "settings-sidebar", id: "settings-sb-35" } });
            const activeSettingsBtn = makeEl35("button", {
                attrs: { "aria-current": "page", id: "settings-btn-general" },
                classes: ["bg-white/10"],
                computed: { backgroundColor: "rgb(255, 255, 255)" },
            });
            settingsSb35.appendChild(activeSettingsBtn);
            deepWrap.appendChild(settingsSb35);
            api35.syncPanelSurfaces(doc35);
            for (let lvl = 0; lvl < 7; lvl++) {
                const w = doc35.getElementById("settings-wrap-" + lvl);
                assert.strictEqual(w.getAttribute("data-agy-surface-panel"), null, `Inner settings wrapper ${lvl} inside [role=dialog] must NEVER get duplicate modal tag`);
            }
            api35.syncLightDarkPills(doc35);
            assert.strictEqual(activeSettingsBtn.getAttribute("data-agy-light-fix"), null, "Active Settings sidebar tab must NOT be overwritten by syncLightDarkPills");
        }

        {
        console.log("[MD] Testing chat markdown list cascade (@layer base > @layer utilities !ps-4), cards & UI isolation...");
        const wpMd = wp;
        const css = wpMd.buildInjectedCss(wpMd.BASE_THEME);
        const mdCss = wpMd.buildMarkdownOverrideCss();
        const vmMod = require("vm");

        // 1. Validate buildInjectedJs compiles cleanly (catches accidental template-literal `, ${, or newline escaping bugs)
        const builtJs = wpMd.buildInjectedJs("default", wpMd.BASE_THEME, 12345, "tok_md_test");
        assert.doesNotThrow(() => new vmMod.Script(builtJs), "buildInjectedJs must compile with zero syntax errors");
        assert(builtJs.includes("agy-md-override-css"), "buildInjectedJs must mount #agy-md-override-css in document head");

        // 2. Parse CSS rules with @layer tracking + Cascade Level 5 resolver on realistic Antigravity DOM fixtures
        function parseCssWithLayers(source) {
            const clean = String(source || "").replace(/\/\*[\s\S]*?\*\//g, "");
            const layerOrder = [];
            const rules = [];
            const ensureLayer = (name) => { if (name && !layerOrder.includes(name)) layerOrder.push(name); };

            function walk(str, layer) {
                let i = 0;
                const n = str.length;
                while (i < n) {
                    while (i < n && /\s/.test(str[i])) i++;
                    if (i >= n) break;
                    if (str[i] === "@") {
                        const semi = str.indexOf(";", i);
                        const brace = str.indexOf("{", i);
                        if (brace === -1 || (semi !== -1 && semi < brace)) {
                            const stmt = str.slice(i, semi === -1 ? n : semi).trim();
                            if (stmt.startsWith("@layer ")) {
                                stmt.slice(7).split(",").forEach((l) => ensureLayer(l.trim()));
                            }
                            i = semi === -1 ? n : semi + 1;
                            continue;
                        }
                        const atHead = str.slice(i, brace).trim();
                        let depth = 1;
                        let j = brace + 1;
                        while (j < n && depth > 0) {
                            if (str[j] === "{") depth++;
                            else if (str[j] === "}") depth--;
                            j++;
                        }
                        const inner = str.slice(brace + 1, j - 1);
                        if (atHead.startsWith("@layer ")) {
                            const lname = atHead.slice(7).trim();
                            ensureLayer(lname);
                            walk(inner, lname);
                        } else {
                            walk(inner, layer);
                        }
                        i = j;
                        continue;
                    }
                    const brace = str.indexOf("{", i);
                    if (brace === -1) break;
                    const selectorText = str.slice(i, brace).trim();
                    let depth = 1;
                    let j = brace + 1;
                    while (j < n && depth > 0) {
                        if (str[j] === "{") depth++;
                        else if (str[j] === "}") depth--;
                        j++;
                    }
                    const body = str.slice(brace + 1, j - 1);
                    const decls = {};
                    let curDecl = "";
                    let pDepth = 0;
                    for (let k = 0; k <= body.length; k++) {
                        const ch = body[k] || ";";
                        if (ch === "(") pDepth++;
                        else if (ch === ")") pDepth = Math.max(0, pDepth - 1);
                        if (ch === ";" && pDepth === 0) {
                            const trimmed = curDecl.trim();
                            if (trimmed) {
                                const colon = trimmed.indexOf(":");
                                if (colon > 0) {
                                    const prop = trimmed.slice(0, colon).trim().toLowerCase();
                                    const rawVal = trimmed.slice(colon + 1).trim();
                                    const imp = /\s*!important\s*$/i.test(rawVal);
                                    const val = rawVal.replace(/\s*!important\s*$/i, "").trim();
                                    decls[prop] = { val, important: imp };
                                }
                            }
                            curDecl = "";
                        } else {
                            curDecl += ch;
                        }
                    }
                    rules.push({ selectorText, layer: layer || "", decls, order: rules.length });
                    i = j;
                }
            }
            walk(clean, "");
            return { layerOrder, rules };
        }

        function splitTopCommas(str) {
            const out = [];
            let cur = "";
            let p = 0;
            let b = 0;
            let q = "";
            for (let i = 0; i < str.length; i++) {
                const ch = str[i];
                if (q) { cur += ch; if (ch === q && str[i - 1] !== "\\") q = ""; continue; }
                if (ch === '"' || ch === "'") { q = ch; cur += ch; continue; }
                if (ch === "(") p++;
                else if (ch === ")") p = Math.max(0, p - 1);
                else if (ch === "[") b++;
                else if (ch === "]") b = Math.max(0, b - 1);
                if (ch === "," && p === 0 && b === 0) { out.push(cur.trim()); cur = ""; }
                else cur += ch;
            }
            if (cur.trim()) out.push(cur.trim());
            return out;
        }

        function splitTokens(sel) {
            const tokens = [];
            let cur = "";
            let p = 0;
            let b = 0;
            let q = "";
            const flush = (comb) => {
                if (cur.trim()) tokens.push({ type: "compound", text: cur.trim() });
                if (comb) tokens.push({ type: "comb", text: comb });
                cur = "";
            };
            for (let i = 0; i < sel.length; i++) {
                const ch = sel[i];
                if (q) { cur += ch; if (ch === q && sel[i - 1] !== "\\") q = ""; continue; }
                if (ch === '"' || ch === "'") { q = ch; cur += ch; continue; }
                if (ch === "(") { p++; cur += ch; continue; }
                if (ch === ")") { p = Math.max(0, p - 1); cur += ch; continue; }
                if (ch === "[") { b++; cur += ch; continue; }
                if (ch === "]") { b = Math.max(0, b - 1); cur += ch; continue; }
                if (p === 0 && b === 0) {
                    if (ch === ">" || ch === "+") { flush(ch); continue; }
                    if (/\s/.test(ch)) {
                        let j = i;
                        while (j < sel.length && /\s/.test(sel[j])) j++;
                        if (sel[j] === ">" || sel[j] === "+") { flush(sel[j]); i = j; continue; }
                        if (cur.trim() && j < sel.length) flush(" ");
                        i = j - 1;
                        continue;
                    }
                }
                cur += ch;
            }
            flush(null);
            return tokens;
        }

        function matchesSimplePart(el, part) {
            if (!el || !el.tag) return false;
            let idx = 0;
            while (idx < part.length) {
                if (part.startsWith("::marker", idx)) { idx += 8; continue; }
                if (part[idx] === "*") { idx++; continue; }
                if (part[idx] === "#") {
                    const m = /^#([a-zA-Z0-9_-]+)/.exec(part.slice(idx));
                    if (!m || el.id !== m[1]) return false;
                    idx += m[0].length;
                    continue;
                }
                if (part[idx] === ".") {
                    const m = /^\.((?:\\.|[a-zA-Z0-9_-])+)/.exec(part.slice(idx));
                    if (!m) return false;
                    const clsName = m[1].replace(/\\(.)/g, "$1");
                    if (!(el.classes || []).includes(clsName)) return false;
                    idx += m[0].length;
                    continue;
                }
                if (part[idx] === "[") {
                    const end = part.indexOf("]", idx);
                    if (end === -1) return false;
                    const expr = part.slice(idx + 1, end).trim();
                    const m = /^([a-zA-Z0-9_-]+)(?:(\*?=)"([^"]*)"(\s+i)?)?$/.exec(expr);
                    if (!m) return false;
                    const attrVal = (el.attrs || {})[m[1]];
                    if (!m[2]) { if (attrVal === undefined) return false; }
                    else if (m[2] === "=") {
                        if (attrVal === undefined) return false;
                        if (m[4] ? attrVal.toLowerCase() !== m[3].toLowerCase() : attrVal !== m[3]) return false;
                    } else if (m[2] === "*=") {
                        if (attrVal === undefined) return false;
                        if (m[4] ? !attrVal.toLowerCase().includes(m[3].toLowerCase()) : !attrVal.includes(m[3])) return false;
                    }
                    idx = end + 1;
                    continue;
                }
                if (part[idx] === ":") {
                    if (part.startsWith(":first-child", idx)) {
                        if (!el.parent || el.parent.children[0] !== el) return false;
                        idx += 12;
                        continue;
                    }
                    if (part.startsWith(":last-child", idx)) {
                        if (!el.parent || el.parent.children[el.parent.children.length - 1] !== el) return false;
                        idx += 11;
                        continue;
                    }
                    const fnMatch = /^:(is|not|has|where)\(/.exec(part.slice(idx));
                    if (!fnMatch) return false;
                    const fnName = fnMatch[1];
                    let d = 1;
                    let k = idx + fnMatch[0].length;
                    let q2 = "";
                    while (k < part.length && d > 0) {
                        const c = part[k];
                        if (q2) { if (c === q2 && part[k - 1] !== "\\") q2 = ""; }
                        else if (c === '"' || c === "'") q2 = c;
                        else if (c === "(") d++;
                        else if (c === ")") d--;
                        k++;
                    }
                    const argStr = part.slice(idx + fnMatch[0].length, k - 1);
                    const subSels = splitTopCommas(argStr);
                    if (fnName === "is" || fnName === "where") {
                        if (!subSels.some((s) => matchesComplex(el, s))) return false;
                    } else if (fnName === "not") {
                        if (subSels.some((s) => matchesComplex(el, s))) return false;
                    } else if (fnName === "has") {
                        const matchedChild = subSels.some((s) => {
                            const trimS = s.trim();
                            if (trimS.startsWith(">")) {
                                const sub = trimS.slice(1).trim();
                                return (el.children || []).some((ch) => matchesComplex(ch, sub));
                            }
                            const desc = [];
                            const collectDesc = (node) => { (node.children || []).forEach((ch) => { desc.push(ch); collectDesc(ch); }); };
                            collectDesc(el);
                            return desc.some((ch) => matchesComplex(ch, trimS));
                        });
                        if (!matchedChild) return false;
                    }
                    idx = k;
                    continue;
                }
                const tagM = /^[a-zA-Z0-9_-]+/.exec(part.slice(idx));
                if (!tagM) return false;
                if (el.tag !== tagM[0].toLowerCase()) return false;
                idx += tagM[0].length;
            }
            return true;
        }

        function matchesComplex(el, sel) {
            const toks = splitTokens(sel.trim());
            if (!toks.length) return false;
            function matchAt(node, ti) {
                if (!node) return false;
                const tok = toks[ti];
                if (!tok || tok.type !== "compound") return false;
                if (!matchesSimplePart(node, tok.text)) return false;
                if (ti === 0) return true;
                const comb = toks[ti - 1].text;
                if (comb === ">") return matchAt(node.parent, ti - 2);
                if (comb === "+") {
                    if (!node.parent) return false;
                    const pos = node.parent.children.indexOf(node);
                    return pos > 0 ? matchAt(node.parent.children[pos - 1], ti - 2) : false;
                }
                let anc = node.parent;
                while (anc) {
                    if (matchAt(anc, ti - 2)) return true;
                    anc = anc.parent;
                }
                return false;
            }
            return matchAt(el, toks.length - 1);
        }

        function calcSpec(sel) {
            let s = String(sel || "").replace(/::[a-zA-Z0-9_-]+/g, "");
            let a = 0, b = 0, c = 0;
            const step = (chunk) => {
                chunk = chunk.replace(/:(is|not|has|where)\(([^()]*|\([^()]*\))*\)/g, (full, fn) => {
                    if (fn === "where") return "";
                    const inner = full.slice(fn.length + 2, -1);
                    const opts = splitTopCommas(inner).map((o) => calcSpec(o));
                    const best = opts.sort((x, y) => (y[0] - x[0]) || (y[1] - x[1]) || (y[2] - x[2]))[0] || [0, 0, 0];
                    a += best[0]; b += best[1]; c += best[2];
                    return "";
                });
                a += (chunk.match(/#[a-zA-Z0-9_-]+/g) || []).length;
                b += (chunk.match(/\.(?:\\.|[a-zA-Z0-9_-])+|\[[^\]]+\]|:(?:first-child|last-child)/g) || []).length;
                c += (chunk.match(/(?:^|[\s>+~])([a-zA-Z][a-zA-Z0-9_-]*)/g) || []).length;
            };
            step(s);
            return [a, b, c];
        }

        function compareDeclPriority(d1, d2, layerOrder) {
            // Returns > 0 if d1 beats d2 according to CSS Cascade Level 5 Author rules + layers
            if (d1.important !== d2.important) return d1.important ? 1 : -1;
            const li1 = d1.layer ? layerOrder.indexOf(d1.layer) : -1;
            const li2 = d2.layer ? layerOrder.indexOf(d2.layer) : -1;
            if (d1.layer !== d2.layer) {
                if (!d1.layer) return d1.important ? -1 : 1; // unlayered beats @layer for normal; loses to @layer for !important
                if (!d2.layer) return d1.important ? 1 : -1;
                return d1.important ? (li1 < li2 ? 1 : -1) : (li1 > li2 ? 1 : -1);
            }
            const specCmp = (d1.spec[0] - d2.spec[0]) || (d1.spec[1] - d2.spec[1]) || (d1.spec[2] - d2.spec[2]);
            if (specCmp !== 0) return specCmp;
            return d1.order - d2.order;
        }

        function h(tag, attrs, children) {
            const clsStr = (attrs && attrs.class) || "";
            const mergedAttrs = Object.assign({}, attrs || {});
            if (mergedAttrs.class === undefined && clsStr) mergedAttrs.class = clsStr;
            const el = {
                tag: tag.toLowerCase(),
                id: (attrs && attrs.id) || "",
                classes: clsStr ? clsStr.trim().split(/\s+/) : [],
                attrs: mergedAttrs,
                children: children || [],
                parent: null,
            };
            el.children.forEach((ch) => { ch.parent = el; });
            return el;
        }

        const nativeTailwindCss = `
    @layer properties, theme, base, components, utilities;
    @layer base {
        ol { list-style-type: none; }
        ul { list-style-type: none; }
    }
    @layer utilities {
        :is(.\\[\\&_ul\\]\\:list-disc) ul { list-style-type: disc; }
        :is(.\\[\\&_ol\\]\\:list-decimal) ol { list-style-type: decimal; }
        :is(.\\[\\&_ul\\]\\:ps-10) ul { padding-inline-start: 40px; }
        :is(.\\[\\&_ol\\]\\:ps-10) ol { padding-inline-start: 40px; }
        :is(.\\[\\&\\>ul\\:not\\(\\.contains-task-list\\)\\]\\:\\!ps-4) > ul:not(.contains-task-list) { padding-inline-start: 16px !important; }
        :is(.\\[\\&\\>ol\\:not\\(\\.contains-task-list\\)\\]\\:\\!ps-4) > ol:not(.contains-task-list) { padding-inline-start: 16px !important; }
        :is(.\\[\\&\\>ul\\.contains-task-list\\]\\:ps-0) > ul.contains-task-list { padding-inline-start: 0px; }
        :is(.\\[\\&_ul\\:has\\(li\\.task-list-item\\)\\]\\:list-none) ul:has(li.task-list-item) { list-style-type: none; }
        :is(.\\[\\&_li\\.task-list-item\\]\\:list-none) li.task-list-item { list-style-type: none; }
        :is(.\\[\\&_h1\\]\\:\\!mt-6) h1 { margin-top: 24px !important; }
    }`;
        const parsedAll = parseCssWithLayers(nativeTailwindCss + "\n" + css);
        const parsedMdOnly = parseCssWithLayers(mdCss);
        assert(parsedAll.layerOrder.indexOf("base") < parsedAll.layerOrder.indexOf("utilities"), "@layer base must precede @layer utilities in Cascade Layer order");
        assert(parsedMdOnly.rules.length >= 10, "buildMarkdownOverrideCss must emit structured @layer base rules");

        function resolveProps(el, ruleSet = parsedAll) {
            const won = {};
            for (const r of ruleSet.rules) {
                const parts = splitTopCommas(r.selectorText);
                for (const selPart of parts) {
                    if (!matchesComplex(el, selPart)) continue;
                    const spec = calcSpec(selPart);
                    for (const [prop, dv] of Object.entries(r.decls)) {
                        const cand = { val: dv.val, important: dv.important, layer: r.layer, spec, order: r.order };
                        if (!won[prop] || compareDeclPriority(cand, won[prop], ruleSet.layerOrder) > 0) {
                            won[prop] = cand;
                        }
                    }
                }
            }
            return Object.fromEntries(Object.entries(won).map(([k, v]) => [k, v.val]));
        }

        // Build realistic Antigravity DOM fixtures matching live dump.json
        const rootClasses = "text-base [&>_ol:not(.contains-task-list)]:!ps-4 [&_ol]:ps-10 [&_ul]:ps-10 [&>ul.contains-task-list]:ps-0 [&_ul]:list-disc [&_ol]:list-decimal [&_ul:has(li.task-list-item)]:list-none [&_li.task-list-item]:list-none [&>ul:not(.contains-task-list)]:!ps-4 [&>ol:not(.contains-task-list)]:!ps-4 [&_h1]:!mt-6 md-divider-spacing";

        const regNested3Ol = h("ol", {}, [h("li", {}, [h("p", {}, [])])]);
        const regNested2Ul = h("ul", {}, [h("li", {}, [h("p", {}, []), regNested3Ol])]);
        const regTopOl = h("ol", {}, [h("li", {}, [h("p", {}, []), regNested2Ul])]);
        const regPureNestedTaskUl = h("ul", { class: "contains-task-list" }, [h("li", { class: "task-list-item" }, [])]);
        const regPureTaskUl = h("ul", { class: "contains-task-list" }, [h("li", { class: "task-list-item" }, [regPureNestedTaskUl])]);
        const regMixedTaskLi = h("li", { class: "task-list-item" }, []);
        const regMixedNormalLi = h("li", {}, [h("p", {}, [])]);
        const regMixedUl = h("ul", { class: "contains-task-list" }, [regMixedNormalLi, regMixedTaskLi]);
        const regLeadStyle = h("style", {}, []);
        const regH1 = h("h1", {}, []);

        const prevH1 = h("h1", {}, []);
        const prevTopOl = h("ol", {}, [h("li", {}, [h("p", {}, []), h("ul", {}, [h("li", {}, [])])])]);
        const prevCodeBlockInner = h("div", { class: "code-block w-full text-sm" }, []);
        const prevNestedJsCard = h("div", { class: "relative whitespace-pre-wrap my-2 rounded-xl bg-muted border" }, [
            h("div", { class: "min-h-7 border-b" }, [h("div", { class: "text-muted-foreground" }, [])]),
            h("div", { class: "p-3" }, [prevCodeBlockInner]),
        ]);
        const prevNestedPre = h("pre", {}, [prevNestedJsCard]);
        const prevMdRoot = h("div", { "data-markdown-root": "", class: rootClasses }, [h("style", {}, []), prevH1, prevTopOl, prevNestedPre]);
        const prevWrap = h("div", { "data-testid": "markdown-code-block-preview" }, [prevMdRoot]);
        const prevHeaderTitle = h("div", { class: "font-sans text-base text-muted-foreground" }, []);
        const prevHeaderBar = h("div", { class: "min-h-7 border-b border-border px-2 py-0.5" }, [prevHeaderTitle]);
        const prevCard = h("div", { class: "relative my-2 rounded-xl bg-muted border" }, [prevHeaderBar, h("div", { class: "p-3" }, [prevWrap])]);
        const prevPre = h("pre", {}, [prevCard]);
        const regMdRoot = h("div", { "data-markdown-root": "", class: rootClasses + " gap-2" }, [regLeadStyle, regH1, regTopOl, regPureTaskUl, regMixedUl, prevPre]);

        const bareProsePre = h("pre", {}, [h("code", {}, [])]);
        const proseBox = h("div", { class: "prose" }, [bareProsePre]);

        const breadcrumbOl = h("ol", { class: "list-none" }, [h("li", {}, [])]);
        const breadcrumbNav = h("nav", { "aria-label": "Breadcrumb" }, [breadcrumbOl]);
        const convNavOl = h("ol", { class: "list-none" }, [h("li", {}, [])]);
        const menuList = h("ul", { role: "menu" }, [h("li", { role: "menuitem" }, [])]);
        const insideMdNavUl = h("ul", {}, [h("li", {}, [])]);
        regMdRoot.children.push(h("nav", {}, [insideMdNavUl]));
        insideMdNavUl.parent.parent = regMdRoot;
        const directCardInPlanner = h("pre", {}, [h("div", { class: "relative my-2 rounded-xl bg-muted border" }, [])]);
        const mainBody = h("div", { "data-main-content-body": "" }, [
            h("div", { "data-testid": "planner-response-text" }, [regMdRoot, directCardInPlanner, proseBox]),
            h("nav", { "data-testid": "conversation-navigator" }, [convNavOl]),
        ]);
        h("html", { "data-agy-theme-mode": "dark" }, [
            h("body", { "data-agy-theme": "1" }, [breadcrumbNav, menuList, mainBody]),
        ]);

        // Assert regular chat lists & Cascade Layer precedence (beats Tailwind !ps-4 16px and ps-10 40px)
        const regTopOlCs = resolveProps(regTopOl);
        assert.strictEqual(regTopOlCs["padding-inline-start"], "max(2.35em, 4.5ch)", "Top-level <ol> in @layer base must override @layer utilities !ps-4 (16px) for 2-digit mono numbers");
        assert.strictEqual(regTopOlCs["margin-block"], "0.12em", "Regular chat .gap-2 top-level list must avoid stacking full my-2 on flex gap-2");

        const regNested2Cs = resolveProps(regNested2Ul);
        assert.strictEqual(regNested2Cs["padding-inline-start"], "max(1.4em, 2.3ch)", "Nested <ul> in regular chat must be compact instead of native 40px ps-10");

        const regNested3Cs = resolveProps(regNested3Ol);
        assert.strictEqual(regNested3Cs["padding-inline-start"], "max(2.05em, 3.8ch)", "Nested <ol> must stay aligned inside parent bullet without colliding");

        assert.strictEqual(resolveProps(regH1)["margin-top"], "0.15em", "Leading heading after <style> must clear native !mt-6 24px void");

        // Assert task list discrimination: mixed bullet+checkbox keeps disc on normal items; pure task list stays flush
        const pureTaskCs = resolveProps(regPureTaskUl);
        assert.strictEqual(pureTaskCs["list-style-type"], "none");
        assert.strictEqual(pureTaskCs["padding-inline-start"], "0.15em");
        assert.strictEqual(resolveProps(regPureNestedTaskUl)["padding-inline-start"], "max(1.35em, 2.2ch)", "Nested task list must avoid 40px ps-10 jump");

        const mixedUlCs = resolveProps(regMixedUl);
        assert.strictEqual(mixedUlCs["list-style-type"], "disc", "Mixed ul.contains-task-list must keep bullets for regular <li> items");
        assert.strictEqual(mixedUlCs["padding-inline-start"], "max(1.55em, 2.6ch)");
        assert.strictEqual(resolveProps(regMixedTaskLi)["list-style-type"], "none", "Checkbox item inside mixed list must hide its ::marker");

        // Assert Preview card list indent & single-frame <pre> / .rounded-xl / .code-block polish
        assert.strictEqual(resolveProps(prevTopOl)["padding-inline-start"], "max(2.35em, 4.5ch)", "Preview card top <ol> must give 2-digit markers room inside card border");
        assert.strictEqual(resolveProps(prevH1)["margin-top"], "0.15em", "Preview opening heading must not leave 24px gap below card header");

        const prevPreCs = resolveProps(prevPre);
        assert.strictEqual(prevPreCs["background-color"], "transparent", "Outer <pre> wrapper around .rounded-xl card must not draw a duplicate background");
        assert.strictEqual(prevPreCs["border"], "none", "Outer <pre> wrapper around .rounded-xl card must not draw a duplicate border");
        assert.strictEqual(resolveProps(directCardInPlanner)["border"], "none", "Wrapped <pre> directly under planner-response-text must also avoid double border");
        assert.strictEqual(resolveProps(bareProsePre)["background-color"], "var(--agy-surface-card)", "Bare .prose <pre> without .rounded-xl wrapper must keep its card surface");

        const prevCardCs = resolveProps(prevCard);
        assert.strictEqual(prevCardCs["background-color"], "var(--agy-surface-card)");
        assert.strictEqual(prevCardCs["border"], "1px solid var(--agy-border)");
        assert.strictEqual(prevCardCs["overflow"], "clip", "Card uses overflow: clip so header rounds cleanly without breaking sticky table menus");

        const prevNestedJsCs = resolveProps(prevNestedJsCard);
        assert.strictEqual(prevNestedJsCs["backdrop-filter"], "none", "Nested fenced card inside Preview must skip stacked backdrop-filter");
        assert.strictEqual(prevNestedJsCs["background-color"], "var(--agy-card-bg)");

        const innerCodeCs = resolveProps(prevCodeBlockInner);
        assert.strictEqual(innerCodeCs["background-color"], "transparent", "Inner .code-block inside .rounded-xl must not draw a 3rd box");
        assert.strictEqual(innerCodeCs["border"], "none");

        // Assert UI list isolation (breadcrumbs, conversation navigator, ARIA menus, <nav> never receive markdown overrides)
        assert.deepStrictEqual(resolveProps(breadcrumbOl, parsedMdOnly), {}, "Breadcrumb <ol class='list-none'> must never be matched by markdown overrides");
        assert.deepStrictEqual(resolveProps(convNavOl, parsedMdOnly), {}, "Conversation navigator <ol class='list-none'> inside [data-main-content-body] must never be matched");
        assert.deepStrictEqual(resolveProps(menuList, parsedMdOnly), {}, "Menu <ul role='menu'> must never be matched by markdown overrides");
        assert.deepStrictEqual(resolveProps(insideMdNavUl, parsedMdOnly), {}, "<ul> inside <nav> must stay isolated from markdown list overrides");
        }

        {
        console.log("[37/37] Testing built-in browser viewport punch-hole, header chrome styling & tab WCV cleanup...");
        const wpBrowser = wp;
        const builtCss37 = wpBrowser.buildInjectedCss(wpBrowser.BASE_THEME);
        const builtJs37 = wpBrowser.buildInjectedJs("default", wpBrowser.BASE_THEME, 0, "");

        assert.doesNotThrow(() => new vm.Script(builtJs37), "wallpaperEngine buildInjectedJs must compile cleanly with zero syntax/template bugs");
        assert(!builtCss37.includes(":has([data-agy-browser-hole-active"), "Built CSS must never use :has() pane invalidation for browser holes");
        for (const needle of [
            '[data-agy-browser-hole-active="1"]',
            '[data-agy-browser-hole-anc="1"]',
            '[data-agy-browser-chrome="1"]',
            '[data-agy-browser-bar]',
            '[data-agy-browser-tab="active"]',
            '[data-agy-browser-tab="inactive"]',
            '[data-agy-browser-omnibox="1"]',
        ]) {
            assert(builtCss37.includes(needle), `Built CSS must contain browser rule selector: ${needle}`);
        }

        const matchSingle37 = (el, raw) => {
            if (!el || el.nodeType !== 1 || !raw) return false;
            let s = raw.trim();
            if (!s) return false;
            const notParts = [];
            s = s.replace(/:not\(([^()]*)\)/g, (_, inner) => {
                notParts.push(inner.trim());
                return "";
            });
            for (const np of notParts) {
                if (np && matchSingle37(el, np)) return false;
            }
            const attrRe = /\[([^\]=*^$~|]+)(?:(\*?=)"([^"]*)")?\]/g;
            let m;
            while ((m = attrRe.exec(s)) !== null) {
                const attrName = m[1].trim();
                const op = m[2];
                const val = m[3];
                const actual = el.getAttribute(attrName);
                if (op === "=") {
                    if (actual !== val) return false;
                } else if (op === "*=") {
                    if (typeof actual !== "string" || !actual.includes(val)) return false;
                } else {
                    if (actual === null) return false;
                }
            }
            const cleaned = s.replace(attrRe, "").trim();
            if (!cleaned) return true;
            const tokens = cleaned.match(/(?:[#.][A-Za-z0-9_-]+|^[A-Za-z0-9_-]+)/g) || [];
            if (tokens.length === 0) return false;
            for (const tok of tokens) {
                if (tok.startsWith("#")) {
                    if (el.id !== tok.slice(1)) return false;
                } else if (tok.startsWith(".")) {
                    if (!el.classList.contains(tok.slice(1))) return false;
                } else {
                    if (el.tagName !== tok.toUpperCase()) return false;
                }
            }
            return true;
        };
        const matchChain37 = (el, clause) => {
            const parts = clause.trim().split(/\s+/).filter(Boolean);
            if (parts.length === 0) return false;
            if (!matchSingle37(el, parts[parts.length - 1])) return false;
            let cur = el.parentElement;
            for (let i = parts.length - 2; i >= 0; i--) {
                while (cur && !matchSingle37(cur, parts[i])) cur = cur.parentElement;
                if (!cur) return false;
                cur = cur.parentElement;
            }
            return true;
        };
        const matchesSel37 = (el, sel) => {
            if (!el || el.nodeType !== 1 || !sel) return false;
            return sel.split(",").some((part) => part.trim() && matchChain37(el, part));
        };

        const mkDom37 = (tag, opts = {}) => {
            const attrs = { ...(opts.attrs || {}) };
            const classSet = new Set(opts.classes || (attrs.class ? String(attrs.class).split(/\s+/).filter(Boolean) : []));
            const inlineMap = new Map();
            const htmlStubs = new Map();
            let rawHtml = "";
            const styleObj = {
                setProperty(k, v) { inlineMap.set(k, String(v)); },
                removeProperty(k) { inlineMap.delete(k); },
                getPropertyValue(k) { return inlineMap.get(k) || ""; },
                display: opts.display || "",
                cssText: "",
            };
            const el = {
                nodeType: 1,
                tagName: tag.toUpperCase(),
                children: [],
                parentElement: null,
                _rect: { left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0, ...(opts.rect || {}) },
                _computed: { display: opts.display || "block", visibility: "visible", backgroundColor: opts.bg || "rgba(0, 0, 0, 0)", color: "rgb(240, 240, 240)" },
                style: styleObj,
                dataset: {},
                textContent: opts.text || "",
                get innerHTML() { return rawHtml; },
                set innerHTML(v) {
                    rawHtml = String(v || "");
                    htmlStubs.clear();
                    for (const m of rawHtml.matchAll(/id="([^"]+)"/g)) {
                        if (!htmlStubs.has(m[1])) {
                            const stub = mkDom37("div", { id: m[1] });
                            stub.parentElement = el;
                            htmlStubs.set(m[1], stub);
                        }
                    }
                },
                get className() { return Array.from(classSet).join(" "); },
                set className(v) { classSet.clear(); String(v || "").split(/\s+/).filter(Boolean).forEach((c) => classSet.add(c)); },
                get id() { return attrs.id || ""; },
                set id(v) { attrs.id = String(v); },
                get previousElementSibling() {
                    if (!this.parentElement) return null;
                    const i = this.parentElement.children.indexOf(this);
                    return i > 0 ? this.parentElement.children[i - 1] : null;
                },
                classList: {
                    add: (...c) => c.forEach((x) => classSet.add(x)),
                    remove: (...c) => c.forEach((x) => classSet.delete(x)),
                    contains: (c) => classSet.has(c),
                    toggle: (c, f) => (f === undefined ? (classSet.has(c) ? (classSet.delete(c), false) : (classSet.add(c), true)) : (f ? (classSet.add(c), true) : (classSet.delete(c), false))),
                },
                getAttribute: (k) => (k === "class" ? Array.from(classSet).join(" ") : (Object.prototype.hasOwnProperty.call(attrs, k) ? String(attrs[k]) : null)),
                setAttribute: (k, v) => {
                    attrs[k] = String(v);
                    if (k === "class") el.className = v;
                },
                removeAttribute: (k) => { delete attrs[k]; },
                hasAttribute: (k) => Object.prototype.hasOwnProperty.call(attrs, k),
                appendChild(c) { c.parentElement = this; this.children.push(c); return c; },
                append(...nodes) { for (const n of nodes) { if (n && typeof n === "object") this.appendChild(n); } },
                prepend(...nodes) { for (let i = nodes.length - 1; i >= 0; i--) { const n = nodes[i]; if (n && typeof n === "object") { n.parentElement = this; this.children.unshift(n); } } },
                remove() { if (this.parentElement) { const idx = this.parentElement.children.indexOf(this); if (idx >= 0) this.parentElement.children.splice(idx, 1); this.parentElement = null; } },
                contains(node) { let c = node; while (c) { if (c === this) return true; c = c.parentElement; } return false; },
                get parentNode() { return this.parentElement; },
                getContext() { return null; },
                play() { return Promise.resolve(); },
                pause() {},
                addEventListener() {},
                removeEventListener() {},
                getBoundingClientRect() {
                    const r = this._rect;
                    const w = Number.isFinite(r.width) ? r.width : Math.max(0, (r.right || 0) - (r.left || 0));
                    const h = Number.isFinite(r.height) ? r.height : Math.max(0, (r.bottom || 0) - (r.top || 0));
                    return { left: r.left || 0, top: r.top || 0, width: w, height: h, right: Number.isFinite(r.right) ? r.right : ((r.left || 0) + w), bottom: Number.isFinite(r.bottom) ? r.bottom : ((r.top || 0) + h) };
                },
                matches(s) { return matchesSel37(this, s); },
                closest(s) {
                    let c = this;
                    while (c && c.nodeType === 1) {
                        if (c.matches(s)) return c;
                        c = c.parentElement;
                    }
                    return null;
                },
                querySelectorAll(s) {
                    const out = [];
                    const walk = (n) => {
                        for (const ch of n.children || []) {
                            if (ch.matches && ch.matches(s)) out.push(ch);
                            walk(ch);
                        }
                    };
                    walk(this);
                    for (const stub of htmlStubs.values()) {
                        if (stub.matches && stub.matches(s) && !out.includes(stub)) out.push(stub);
                    }
                    return out;
                },
                querySelector(s) {
                    const found = this.querySelectorAll(s)[0];
                    if (found) return found;
                    for (const ch of this.children || []) {
                        const sub = ch.querySelector && ch.querySelector(s);
                        if (sub) return sub;
                    }
                    return null;
                },
                attachShadow() {
                    const sr = mkDom37("shadow-root");
                    sr.getElementById = (id) => sr.querySelector("#" + id);
                    this.shadowRoot = sr;
                    return sr;
                },
            };
            if (opts.id) attrs.id = opts.id;
            return el;
        };

        const html37 = mkDom37("html", { rect: { left: 0, top: 0, width: 1280, height: 800, right: 1280, bottom: 800 } });
        html37.clientWidth = 1280;
        html37.clientHeight = 800;
        const head37 = mkDom37("head");
        const body37 = mkDom37("body", { rect: { left: 0, top: 0, width: 1280, height: 800, right: 1280, bottom: 800 } });
        html37.appendChild(head37);
        html37.appendChild(body37);

        const wpLayer37 = mkDom37("div", { id: "agy-wallpaper-layer", rect: { left: 0, top: 0, width: 1280, height: 800, right: 1280, bottom: 800 } });
        body37.appendChild(wpLayer37);

        const split37 = mkDom37("div", { attrs: { "data-split-panes": "true" }, rect: { left: 0, top: 0, width: 1280, height: 800, right: 1280, bottom: 800 } });
        body37.appendChild(split37);

        // Left pane: Chat
        const chatShell37 = mkDom37("div", { classes: ["agy-inset-shell"], rect: { left: 0, top: 0, width: 640, height: 800, right: 640, bottom: 800 } });
        const chatBody37 = mkDom37("div", { attrs: { "data-main-content-body": "true" }, rect: { left: 0, top: 0, width: 640, height: 800, right: 640, bottom: 800 } });
        chatShell37.appendChild(chatBody37);
        split37.appendChild(chatShell37);

        // Right pane: Built-in browser (two-row header + viewport hole + stray editor marker)
        const browserPane37 = mkDom37("div", { attrs: { "data-tiling-pane": "true" }, classes: ["agy-inset-shell"], rect: { left: 640, top: 0, width: 640, height: 800, right: 1280, bottom: 800 } });
        const browserInner37 = mkDom37("div", { rect: { left: 640, top: 0, width: 640, height: 800, right: 1280, bottom: 800 } });
        const headerWrap37 = mkDom37("div", { rect: { left: 640, top: 0, width: 640, height: 76, right: 1280, bottom: 76 } });
        const tabsRow37 = mkDom37("div", { rect: { left: 640, top: 0, width: 640, height: 36, right: 1280, bottom: 36 } });
        const activeTab37 = mkDom37("button", { attrs: { "aria-selected": "true" }, text: "FurMark2 download...", bg: "rgba(255, 255, 255, 0.14)", rect: { left: 648, top: 4, width: 170, height: 28, right: 818, bottom: 32 } });
        const inactiveTab37 = mkDom37("button", { attrs: { "aria-selected": "false" }, text: "Docs Tab", bg: "rgba(255, 255, 255, 0.25)", rect: { left: 822, top: 4, width: 110, height: 28, right: 932, bottom: 32 } });
        const newTabBtn37 = mkDom37("button", { attrs: { "aria-label": "New tab" }, text: "+", rect: { left: 936, top: 4, width: 28, height: 28, right: 964, bottom: 32 } });
        tabsRow37.appendChild(activeTab37);
        tabsRow37.appendChild(inactiveTab37);
        tabsRow37.appendChild(newTabBtn37);

        const navRow37 = mkDom37("div", { rect: { left: 640, top: 36, width: 640, height: 40, right: 1280, bottom: 76 } });
        const backBtn37 = mkDom37("button", { attrs: { "aria-label": "Back" }, text: "<", rect: { left: 648, top: 42, width: 28, height: 28, right: 676, bottom: 70 } });
        const fwdBtn37 = mkDom37("button", { attrs: { "aria-label": "Forward" }, text: ">", rect: { left: 678, top: 42, width: 28, height: 28, right: 706, bottom: 70 } });
        const reloadBtn37 = mkDom37("button", { attrs: { "aria-label": "Reload" }, text: "R", rect: { left: 708, top: 42, width: 28, height: 28, right: 736, bottom: 70 } });
        const omniboxPill37 = mkDom37("div", { classes: ["flex", "items-center", "rounded-md", "border"], rect: { left: 744, top: 40, width: 520, height: 32, right: 1264, bottom: 72 } });
        const urlInput37 = mkDom37("input", { attrs: { type: "text", value: "geeks3d.com/dl/sh..." }, rect: { left: 768, top: 44, width: 360, height: 24, right: 1128, bottom: 68 } });
        const dlBtn37 = mkDom37("button", { attrs: { "aria-label": "Download" }, text: "DL", rect: { left: 1140, top: 44, width: 24, height: 24, right: 1164, bottom: 68 } });
        const camBtn37 = mkDom37("button", { attrs: { "aria-label": "Screenshot" }, text: "SC", rect: { left: 1170, top: 44, width: 24, height: 24, right: 1194, bottom: 68 } });
        omniboxPill37.appendChild(urlInput37);
        omniboxPill37.appendChild(dlBtn37);
        omniboxPill37.appendChild(camBtn37);
        navRow37.appendChild(backBtn37);
        navRow37.appendChild(fwdBtn37);
        navRow37.appendChild(reloadBtn37);
        navRow37.appendChild(omniboxPill37);

        headerWrap37.appendChild(tabsRow37);
        headerWrap37.appendChild(navRow37);

        const holeWrap37 = mkDom37("div", { rect: { left: 640, top: 76, width: 640, height: 724, right: 1280, bottom: 800 } });
        const holeEl37 = mkDom37("div", { attrs: { "data-browser-hole": "true" }, rect: { left: 640, top: 76, width: 640, height: 724, right: 1280, bottom: 800 } });
        // Even if an editor/file-viewer marker lives in the pane tree, it must never paint an opaque editor backdrop over an active browser hole
        const strayMarker37 = mkDom37("div", { classes: ["file-viewer-root"], rect: { left: 640, top: 76, width: 0, height: 0, right: 640, bottom: 76 } });
        holeWrap37.appendChild(holeEl37);
        browserInner37.appendChild(headerWrap37);
        browserInner37.appendChild(holeWrap37);
        browserInner37.appendChild(strayMarker37);
        browserPane37.appendChild(browserInner37);
        split37.appendChild(browserPane37);

        const doc37 = {
            documentElement: html37,
            head: head37,
            body: body37,
            visibilityState: "visible",
            hidden: false,
            createElement: (t) => mkDom37(t),
            getElementById: (id) => html37.querySelector("#" + id),
            querySelectorAll: (s) => html37.querySelectorAll(s),
            querySelector: (s) => html37.querySelector(s),
            addEventListener() {},
        };
        let resizeObsInstance37 = null;
        let lastVarsDetail37 = null;
        const sb37 = vm.createContext({
            window: {
                addEventListener() {},
                dispatchEvent(ev) {
                    if (ev && ev.type === "agy-visual-vars-applied") lastVarsDetail37 = ev.detail;
                },
                innerWidth: 1280,
                innerHeight: 800,
                matchMedia: () => ({ matches: false, addEventListener() {} }),
            },
            document: doc37,
            getComputedStyle: (el) => el?._computed || { display: "block", visibility: "visible", backgroundColor: "rgba(0,0,0,0)", color: "rgb(240,240,240)" },
            localStorage: { getItem: () => null, setItem() {} },
            fetch: () => Promise.resolve({ json: () => Promise.resolve({ videos: [], fonts: [] }) }),
            EventSource: function () { return { addEventListener() {}, close() {} }; },
            MutationObserver: function () { return { observe() {}, disconnect() {} }; },
            ResizeObserver: function (cb) { resizeObsInstance37 = { cb, observed: [], observe(el) { this.observed.push(el); }, disconnect() {} }; return resizeObsInstance37; },
            CustomEvent: function (t, o) { this.type = t; this.detail = o && o.detail; },
            setTimeout: () => 0,
            clearTimeout() {},
            setInterval: () => 0,
            clearInterval() {},
            requestAnimationFrame: (fn) => fn(),
            Date, Math, Number, String, Boolean, Array, Object, Set, Map, JSON, Promise, RegExp, encodeURIComponent, parseInt, parseFloat,
        });
        sb37.window.document = doc37;
        sb37.self = sb37.window;
        vm.runInContext(builtJs37, sb37);

        const api37 = sb37.window.__agyThemeApi;
        assert(api37 && typeof api37.syncBrowserUi === "function", "__agyThemeApi must expose syncBrowserUi");
        assert(resizeObsInstance37 && resizeObsInstance37.observed.includes(holeEl37), "ResizeObserver must attach to active [data-browser-hole]");

        api37.syncBrowserUi();
        api37.syncEditorPaneTags();
        api37.syncPanelSurfaces();
        api37.syncLightDarkPills(doc37, api37.computeResolvedPalette());

        // 1. Viewport punch-hole assertions
        assert.strictEqual(holeEl37.getAttribute("data-agy-browser-hole-active"), "1", "Visible [data-browser-hole] must be tagged active");
        assert.strictEqual(browserPane37.getAttribute("data-agy-browser-hole-anc"), "1", "Browser split pane ancestor must be tagged for transparency");
        assert.strictEqual(chatBody37.getAttribute("data-agy-browser-hole-anc"), null, "Chat panel must NEVER receive browser hole transparency attribute");
        assert.strictEqual(browserPane37.getAttribute("data-agy-editor-pane"), null, "Browser pane must NOT be tagged as an opaque editor pane");
        assert.strictEqual(browserInner37.getAttribute("data-agy-editor-pane"), null, "Browser inner wrapper must NOT be tagged as an opaque editor pane");
        const clipPoly37 = wpLayer37.style.getPropertyValue("clip-path");
        assert(clipPoly37.startsWith("polygon(evenodd,"), "Wallpaper layer must use polygon(evenodd, ...) punch-hole clip-path");
        for (const coord of ["640px 76px", "640px 800px", "1280px 800px", "1280px 76px"]) {
            assert(clipPoly37.includes(coord), `Wallpaper clip-path must cut out browser hole vertex: ${coord}`);
        }

        // 2. Chrome & navigation styling + no-launcher/no-pill-clobber guards
        assert.strictEqual(headerWrap37.getAttribute("data-agy-browser-chrome"), "1", "Combined header wrapper must receive data-agy-browser-chrome=1");
        assert.strictEqual(tabsRow37.getAttribute("data-agy-browser-bar"), "tabs", "Top header row must receive data-agy-browser-bar=tabs");
        assert.strictEqual(navRow37.getAttribute("data-agy-browser-bar"), "nav", "Second header row must receive data-agy-browser-bar=nav");
        assert.strictEqual(activeTab37.getAttribute("data-agy-browser-tab"), "active", "Selected browser tab must receive data-agy-browser-tab=active");
        assert.strictEqual(inactiveTab37.getAttribute("data-agy-browser-tab"), "inactive", "Unselected browser tab must receive data-agy-browser-tab=inactive");
        assert.strictEqual(newTabBtn37.getAttribute("data-agy-browser-tab"), null, "Compact '+' button must not be tagged as a browser tab");
        assert.strictEqual(omniboxPill37.getAttribute("data-agy-browser-omnibox"), "1", "URL pill wrapper must receive data-agy-browser-omnibox=1");
        assert.notStrictEqual(omniboxPill37.getAttribute("data-agy-surface-panel"), "launcher", "Browser URL bar must NOT be misclassified as a Quick Launcher panel");
        assert.notStrictEqual(navRow37.getAttribute("data-agy-surface-panel"), "launcher", "Browser nav bar must NOT be misclassified as a Quick Launcher panel");
        assert.strictEqual(inactiveTab37.getAttribute("data-agy-pill-tone"), null, "syncLightDarkPills must skip elements inside browser chrome");

        // 3. Fullscreen hole switches to inset(100%), collapsing hole clears clip-path & attributes
        holeEl37._rect = { left: 0, top: 0, width: 1280, height: 800, right: 1280, bottom: 800 };
        api37.syncBrowserHole();
        assert.strictEqual(wpLayer37.style.getPropertyValue("clip-path"), "inset(100%)", "Fullscreen browser hole must clip wallpaper layer completely via inset(100%)");

        holeEl37._rect = { left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 };
        api37.syncBrowserHole();
        assert.strictEqual(wpLayer37.style.getPropertyValue("clip-path"), "", "Collapsing [data-browser-hole] must clear #agy-wallpaper-layer clip-path");
        assert.strictEqual(holeEl37.getAttribute("data-agy-browser-hole-active"), null, "Collapsing hole must remove active attribute");
        assert.strictEqual(browserPane37.getAttribute("data-agy-browser-hole-anc"), null, "Collapsing hole must remove ancestor transparency attribute");

        // 4. Chat markdown font-size scaling & header protection regression guard
        assert(!builtCss37.includes("calc(16px * var(--agy-font-scale, 1)) !important"), "Root html rem must NOT scale globally and overflow title-menu-bar into overflow menu");
        assert(!/html,\s*body\s*\{[^}]*font-size:\s*var\(--agy-base-font-size/.test(builtCss37), "wallpaperLayer.css must NOT override root html font-size and inflate rem-based title bar");
        assert(builtCss37.includes('[data-testid="title-menu-bar"] {\n    font-size: min(14px, var(--agy-base-font-size, 14px)) !important;'), "Top header bar must remain compact at large chat font sizes");
        assert(builtCss37.includes('[data-testid="title-menu-bar"] :is(') && builtCss37.includes('[data-testid="title-menu-bar-item"]'), "Title menu bar children must remain compact regardless of --agy-base-font-size");
        assert(builtCss37.includes('[data-testid="planner-response-text"]') && builtCss37.includes('font-size: var(--agy-base-font-size, 14px) !important'), "Chat markdown containers must enforce --agy-base-font-size over utility classes");
        assert(builtCss37.includes('[data-testid="user-message-bubble"]') && builtCss37.includes('[data-testid="user-message-content"]'), "Both default and tinted user message bubbles must scale with --agy-base-font-size");
        assert(builtCss37.includes('[data-lexical-editor="true"]') && builtCss37.includes('[data-lexical-placeholder="true"]'), "Prompt composer Lexical editor and placeholder must scale with --agy-base-font-size");
        assert(builtCss37.includes('.surface-composer .agy-composer-footer {\n    font-size: calc(13px * var(--agy-font-scale, 1)) !important;'), "Prompt composer footer controls must scale proportionally with fontSizePx");
        assert(builtCss37.includes('[data-testid="model-selector-trigger"]') && builtCss37.includes('[data-testid="permissions-selector-trigger"]'), "Model and permissions/mode selectors must scale proportionally with --agy-font-scale");
        assert(builtCss37.includes('--sdk-font-size-sm: calc(12px * var(--agy-font-scale, 1)) !important;') && builtCss37.includes('.text-\\[11px\\]'), "Jetbox --sdk-font-size-* tokens and Tailwind arbitrary pixel classes must scale across the whole UI");
        assert(builtCss37.includes('[role="textbox"]') && builtCss37.includes('input:not([type="checkbox"])'), "Non-composer inputs, textareas and Lexical textboxes must scale with --agy-base-font-size");
        assert(builtCss37.includes('font-size: calc(var(--agy-base-font-size, 14px) * 0.90) !important'), "Chat inline/fenced code blocks must scale proportionally with fontSizePx");
        const modalHtml37 = fs.readFileSync(path.join(ROOT, "customization", "agy", "renderer", "views", "settingsModal.html"), "utf8");
        assert(modalHtml37.includes('id="r-fsize" type="range" min="12" max="18"'), "Font size range slider must be capped at max=18px");
        api37.setState({ fontSizePx: 22 });
        assert(lastVarsDetail37 && lastVarsDetail37.fontSizePx === 18 && Math.abs(lastVarsDetail37.uiScale - (18 / 14)) < 0.001, "agy-visual-vars-applied must carry clamped fontSizePx=18 and uiScale ratio");
        assert.strictEqual(doc37.documentElement.style.getPropertyValue("--agy-base-font-size"), "14px", "CSS base font-size must remain 14px so Electron whole-UI zoom does not double-scale text");
        assert.strictEqual(doc37.documentElement.style.getPropertyValue("--agy-font-scale"), "1", "CSS --agy-font-scale must remain 1 under whole-UI Chromium zoom scaling");
        assert.strictEqual(doc37.documentElement.style.getPropertyValue("--app-font-scale"), "1", "CSS --app-font-scale must remain 1 under whole-UI Chromium zoom scaling");
        assert.strictEqual(doc37.documentElement.style.getPropertyValue("--agy-ui-scale"), (18 / 14).toFixed(4), "fontSizePx clamp must drive --agy-ui-scale for 18px");
        assert(builtCss37.includes('--text-base: calc(0.875rem * var(--agy-font-scale, 1)'), "ideSurfaces.css must scale Tailwind --text-* tokens via --agy-font-scale");
        assert(!/html\[data-agy-theme-mode\]\s+body\[data-agy-theme\]\s+\[data-testid="title-menu-bar"\]/.test(builtCss37), "Typography and titlebar protection must NOT depend on body[data-agy-theme] (Antigravity strips data-agy-theme when hasEditor=true)");
        assert(builtCss37.includes('--app-font-scale: 1 !important;') && builtCss37.includes('--text-base: 0.875rem !important;'), "title-menu-bar must pin --app-font-scale and resolved --text-* vars to compact defaults");
        body37.removeAttribute("data-agy-theme");
        doc37.documentElement.style.removeProperty("--app-font-scale");
        doc37.documentElement.style.removeProperty("--agy-ui-scale");
        api37.applyVisualVars();
        assert(body37.hasAttribute("data-agy-theme"), "applyVisualVars must restore data-agy-theme if Antigravity removes it on hasEditor=true");
        assert.strictEqual(doc37.documentElement.style.getPropertyValue("--app-font-scale"), "1", "applyVisualVars must keep --app-font-scale=1 after host removal");
        assert.strictEqual(doc37.documentElement.style.getPropertyValue("--agy-ui-scale"), (18 / 14).toFixed(4), "applyVisualVars must re-assert --agy-ui-scale after host removal");
        const sanitizedFontMax37 = mediaScanner.sanitizeAppearanceConfig({ fontSizePx: 22 });
        assert.strictEqual(sanitizedFontMax37.fontSizePx, 18, "mediaScanner must clamp persisted fontSizePx <= 18");
        const playerSrc37 = fs.readFileSync(path.join(ROOT, "customization", "agy", "renderer", "scripts", "playerWidget.js"), "utf8");
        assert(!playerSrc37.includes("measureTitleBarFreeGap") && !playerSrc37.includes("alignTopPlayerBar"), "Redesigned player must NOT overlay top title-menu-bar over chat header");
        assert(playerSrc37.includes("resolveEffectivePlayerPlacement"), "Redesigned player must route placement between tabbar and sidebar fallback");
        const settingsModalCss37 = fs.readFileSync(path.join(ROOT, "customization", "agy", "renderer", "styles", "settingsModal.css"), "utf8");
        assert(settingsModalCss37.includes("@media (max-width: 720px)") && settingsModalCss37.includes("@media (max-width: 540px)"), "Settings modal CSS must provide responsive breakpoints for narrow laptop viewports");

        }

        // [38/38] 3D Cursor Parallax, Weather Overlay & Open-Meteo Live Weather Sync
        {
        console.log("[38/38] Testing 3D Parallax, Weather Overlay & Open-Meteo sync...");
        // 1. Backend sanitization, WMO weather mapping, SSRF host restriction, caching & route
        const san38 = mediaScanner.sanitizeAppearanceConfig({
            parallaxEnabled: true,
            parallaxStrength: 5.5,
            weatherMode: "storm",
            weatherCity: "  Tokyo<script>  ",
            weatherIntensity: 0.05,
            weatherSoundEnabled: true,
            weatherVolume: 2.5,
            globalShortcutsEnabled: true,
            globalShortcutTabs: false,
            globalShortcutPrivacy: true,
            globalShortcutSummon: false,
        });
        assert.strictEqual(san38.parallaxEnabled, true);
        assert.strictEqual(san38.parallaxStrength, 2.0, "parallaxStrength must clamp to <= 2.0");
        assert.strictEqual(san38.weatherMode, "storm");
        assert.strictEqual(san38.weatherCity, "Tokyo script", "weatherCity must strip < > angle brackets");
        assert.strictEqual(san38.weatherIntensity, 0.2, "weatherIntensity must clamp to >= 0.2");
        assert.strictEqual(san38.weatherSoundEnabled, true);
        assert.strictEqual(san38.weatherVolume, 1.0, "weatherVolume must clamp to <= 1.0");
        assert.strictEqual(san38.globalShortcutsEnabled, true);
        assert.strictEqual(san38.globalShortcutTabs, false);
        assert.strictEqual(san38.globalShortcutPrivacy, true);
        assert.strictEqual(san38.globalShortcutSummon, false);

        const fallbackSan38 = mediaScanner.sanitizeAppearanceConfig({ weatherMode: "lava" });
        assert.strictEqual(fallbackSan38.weatherMode, undefined, "Invalid weatherMode must be rejected by sanitizeAppearanceConfig");

        assert.strictEqual(mediaScanner.mapWmoToWeatherEffect(95, 10), "storm");
        assert.strictEqual(mediaScanner.mapWmoToWeatherEffect(63, 12), "rain");
        assert.strictEqual(mediaScanner.mapWmoToWeatherEffect(75, 8), "snow");
        assert.strictEqual(mediaScanner.mapWmoToWeatherEffect(45, 5), "fog");
        assert.strictEqual(mediaScanner.mapWmoToWeatherEffect(1, 34), "wind");
        assert.strictEqual(mediaScanner.mapWmoToWeatherEffect(0, 6), "clear");

        const httpRes38 = await netSecurity.fetchSafePublicHttpsJson("http://api.open-meteo.com/v1/forecast");
        assert.deepStrictEqual(httpRes38, { ok: false, error: "invalid_url" }, "fetchSafePublicHttpsJson must reject non-HTTPS URLs");
        const privRes38 = await netSecurity.fetchSafePublicHttpsJson("https://127.0.0.1/secret");
        assert.deepStrictEqual(privRes38, { ok: false, error: "invalid_url" }, "fetchSafePublicHttpsJson must block loopback IPs");
        const hostRes38 = await netSecurity.fetchSafePublicHttpsJson("https://evil.example.com/x", { allowedHosts: ["api.open-meteo.com"] });
        assert.deepStrictEqual(hostRes38, { ok: false, error: "disallowed_host" }, "fetchSafePublicHttpsJson must enforce allowedHosts");

        mediaScanner.clearWeatherCache();
        let netCalls38 = 0;
        let weatherFail38 = false;
        const mockWeatherFetch = async (u) => {
            netCalls38 += 1;
            if (weatherFail38) return { ok: false, error: "network_down" };
            if (u.includes("geocoding-api.open-meteo.com")) {
                return { ok: true, data: { results: [{ name: "Oslo", country: "Norway", latitude: 59.91, longitude: 10.75 }] } };
            }
            if (u.includes("api.open-meteo.com")) {
                return { ok: true, data: { current: { temperature_2m: -2.4, weather_code: 73, wind_speed_10m: 11 } } };
            }
            return { ok: false, error: "unexpected_host" };
        };
        const live1 = await mediaScanner.fetchLiveWeatherForCity("Oslo", { fetchImpl: mockWeatherFetch });
        assert.strictEqual(live1.ok, true);
        assert.strictEqual(live1.cached, false);
        assert.strictEqual(live1.effect, "snow");
        assert.strictEqual(live1.city, "Oslo");
        assert.strictEqual(netCalls38, 2, "First uncached city lookup must query geocoding + forecast");

        const live2 = await mediaScanner.fetchLiveWeatherForCity("Oslo", { fetchImpl: mockWeatherFetch });
        assert.strictEqual(live2.cached, true, "Second lookup within 30m TTL must hit in-memory cache");
        assert.strictEqual(netCalls38, 2, "Cached lookup must perform zero HTTP calls");

        weatherFail38 = true;
        const liveStale = await mediaScanner.fetchLiveWeatherForCity("Oslo", { force: true, fetchImpl: mockWeatherFetch });
        assert.strictEqual(liveStale.ok, true);
        assert.strictEqual(liveStale.stale, true, "Forced refresh error must gracefully fall back to stale cache");
        assert.strictEqual(liveStale.effect, "snow");

        // Route check
        let routeStatus38 = 0;
        let routeBody38 = "";
        const routeDone38 = new Promise((resolve) => {
            wallpaperPlugin.handleWeatherLiveRoute({
                reqUrl: new URL("http://127.0.0.1/weather/live?city="),
                req: { method: "GET" },
                res: { writeHead(s) { routeStatus38 = s; }, end(b) { routeBody38 = b; resolve(); } },
            });
        });
        await routeDone38;
        assert.strictEqual(routeStatus38, 200);
        assert.strictEqual(JSON.parse(routeBody38).error, "city_required");

        // Weather real rain loop route check (/weather/audio/rain)
        assert.strictEqual(typeof wallpaperPlugin.handleWeatherAudioRoute, "function", "handleWeatherAudioRoute must be exported");
        let wAudioCode38 = 0, wAudioHdr38 = null, wAudioBuf38 = null;
        const wAudioRes38 = {
            writeHead(s, h) { wAudioCode38 = s; wAudioHdr38 = h || {}; },
            end(b) { wAudioBuf38 = b; },
        };
        const weatherModesAll = ["rain", "storm", "wind", "snow", "fog", "thunder"];
        const weatherDigests38 = new Set();
        const cryptoW38 = require("crypto");
        for (const wm of weatherModesAll) {
            wAudioCode38 = 0; wAudioHdr38 = null; wAudioBuf38 = null;
            assert.strictEqual(
                wallpaperPlugin.handleWeatherAudioRoute({ reqUrl: new URL(`http://127.0.0.1/weather/audio/${wm}`), req: { method: "GET" }, res: wAudioRes38 }),
                true,
                `/weather/audio/${wm} must be handled`
            );
            assert.strictEqual(wAudioCode38, 200, `/weather/audio/${wm} must return 200`);
            assert.strictEqual(wAudioHdr38["Content-Type"], "audio/ogg", `/weather/audio/${wm} must serve audio/ogg`);
            assert(Buffer.isBuffer(wAudioBuf38) && wAudioBuf38.length > 4096 && wAudioBuf38.slice(0, 4).toString("ascii") === "OggS", `/weather/audio/${wm} must serve real OGG audio`);
            weatherDigests38.add(cryptoW38.createHash("sha256").update(wAudioBuf38).digest("hex"));
        }
        assert.strictEqual(weatherDigests38.size, 6, "All 6 weather audio assets (rain/storm/wind/snow/fog/thunder) must be distinct recordings");
        assert.strictEqual(wallpaperPlugin.handleWeatherAudioRoute({ reqUrl: new URL("http://127.0.0.1/weather/audio/unknown"), req: { method: "GET" }, res: wAudioRes38 }), true);
        assert.strictEqual(wAudioCode38, 404);

        // 2. Frontend VM test: Parallax transform/overscan, canvas weather draw, pause gates & Web Audio
        const drawCalls38 = { clear: 0, arc: 0, moveTo: 0, fillRect: 0, ellipse: 0, fill: 0, drawImage: 0 };
        const audioOps38 = { created: 0, resumed: 0, suspended: 0, createBufCalls: 0, fetches: [], filters: [], gainTargets: [] };
        class MockAudioCtx38 {
            constructor() { this.state = "suspended"; this.sampleRate = 44100; this.currentTime = 0; this.destination = {}; audioOps38.created++; }
            createBuffer(ch, len) { audioOps38.createBufCalls++; return { getChannelData: () => new Float32Array(len) }; }
            decodeAudioData() { return Promise.resolve({ getChannelData: () => new Float32Array(128) }); }
            createBufferSource() { return { buffer: null, loop: false, connect() {}, start() {}, stop() {}, disconnect() {} }; }
            createBiquadFilter() {
                const f = { type: "", frequency: { value: 0, setValueAtTime(v) { this.value = v; }, exponentialRampToValueAtTime(v) { this.value = v; }, setTargetAtTime(v) { this.value = v; } }, Q: { value: 0, setTargetAtTime(v) { this.value = v; } }, connect() {}, disconnect() {} };
                audioOps38.filters.push(f);
                return f;
            }
            createOscillator() { return { type: "", frequency: { value: 0, setTargetAtTime() {} }, connect() {}, start() {} }; }
            createGain() {
                const destRef = this.destination;
                let isMaster = false;
                const g = {
                    gain: {
                        value: 0,
                        setValueAtTime(v) { this.value = v; },
                        linearRampToValueAtTime(v) { this.value = v; },
                        exponentialRampToValueAtTime(v) { this.value = v; },
                        setTargetAtTime(v) { this.value = v; if (isMaster) audioOps38.gainTargets.push(v); },
                    },
                    connect(d) { if (d === destRef) isMaster = true; },
                    disconnect() {},
                };
                return g;
            }
            resume() { this.state = "running"; audioOps38.resumed++; return Promise.resolve(); }
            suspend() { this.state = "suspended"; audioOps38.suspended++; return Promise.resolve(); }
            close() { this.state = "closed"; return Promise.resolve(); }
        }
        const mkEl38 = (tag, id) => {
            const stMap = new Map();
            const el = {
                nodeType: 1, tagName: tag.toUpperCase(), id: id || "", className: "", children: [], dataset: {}, _attrs: {},
                innerHTML: "", textContent: "", value: "", placeholder: "", title: "", disabled: false,
                style: {
                    display: "", opacity: "", filter: "", pointerEvents: "",
                    setProperty(k, v) { stMap.set(k, String(v)); },
                    getPropertyValue(k) { return stMap.get(k) || ""; },
                    removeProperty(k) { stMap.delete(k); },
                },
                classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
                setAttribute(k, v) { this._attrs[k] = String(v); },
                getAttribute(k) { return Object.prototype.hasOwnProperty.call(this._attrs, k) ? this._attrs[k] : null; },
                removeAttribute(k) { delete this._attrs[k]; },
                hasAttribute(k) { return Object.prototype.hasOwnProperty.call(this._attrs, k); },
                appendChild(c) { if (c && typeof c === "object") { c.parentElement = this; this.children.push(c); } return c; },
                append(...ns) { for (const n of ns) if (n && typeof n === "object") this.appendChild(n); },
                prepend(...ns) { for (let i = ns.length - 1; i >= 0; i--) { const n = ns[i]; if (n && typeof n === "object") { n.parentElement = this; this.children.unshift(n); } } },
                remove() {},
                contains(n) { let c = n; while (c) { if (c === this) return true; c = c.parentElement; } return false; },
                matches: () => false,
                closest: () => null,
                querySelector(sel) {
                    const idM = /^#([A-Za-z0-9_-]+)$/.exec(String(sel || "").trim());
                    if (idM) {
                        if (this.id === idM[1]) return this;
                        for (const c of this.children) { const f = c.querySelector?.(sel); if (f) return f; }
                    }
                    return null;
                },
                querySelectorAll: () => [],
                addEventListener() {},
                removeEventListener() {},
                getBoundingClientRect: () => ({ top: 0, left: 0, width: 100, height: 30, right: 100, bottom: 30 }),
                attachShadow() {
                    const sr = mkEl38("shadow");
                    const dummyCache = new Map();
                    const getDummy = (s) => {
                        if (!dummyCache.has(s)) {
                            const d = mkEl38("div");
                            d.querySelectorAll = () => [];
                            d.querySelector = (sub) => getDummy(sub);
                            dummyCache.set(s, d);
                        }
                        return dummyCache.get(s);
                    };
                    sr.getElementById = (sid) => sr.querySelector("#" + sid);
                    sr.querySelector = (s) => getDummy(s);
                    sr.querySelectorAll = () => [];
                    this.shadowRoot = sr;
                    return sr;
                },
                getContext(type) {
                    if (type !== "2d") return null;
                    return {
                        setTransform() {},
                        clearRect() { drawCalls38.clear++; },
                        beginPath() {},
                        closePath() {},
                        arc() { drawCalls38.arc++; },
                        moveTo() { drawCalls38.moveTo++; },
                        lineTo() {},
                        quadraticCurveTo() {},
                        ellipse() { drawCalls38.ellipse++; },
                        stroke() {},
                        fill() { drawCalls38.fill++; },
                        fillRect() { drawCalls38.fillRect++; },
                        drawImage() { drawCalls38.drawImage++; },
                        createLinearGradient() { return { addColorStop() {} }; },
                        createRadialGradient() { return { addColorStop() {} }; },
                        createImageData(w, h) { return { data: new Uint8ClampedArray(w * h * 4) }; },
                        putImageData() {},
                        save() {},
                        restore() {},
                    };
                },
                play: () => Promise.resolve(),
                pause() {},
                load() {},
            };
            if (id) el._attrs.id = id;
            return el;
        };
        const html38 = mkEl38("html");
        const head38 = mkEl38("head");
        const body38 = mkEl38("body");
        html38.appendChild(head38);
        html38.appendChild(body38);
        const sb38 = {
            __AGY_WP_BOOT__: {
                port: 12345, apiToken: "tok_38",
                baseTheme: { accentRgb: "96, 165, 250", darkTint: "12, 14, 20", uiFont: "Segoe UI" },
                initialConfig: { parallaxEnabled: false, weatherMode: "off", wallpaperEnabled: true },
            },
            window: {
                innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1,
                matchMedia: () => ({ matches: true, addEventListener() {} }),
                addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
                AudioContext: MockAudioCtx38,
                CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
            },
            CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
            AudioContext: MockAudioCtx38,
            document: {
                documentElement: html38, head: head38, body: body38, hidden: false, visibilityState: "visible",
                createElement: (t) => mkEl38(t),
                getElementById: (id) => html38.querySelector("#" + id),
                querySelector: (sel) => html38.querySelector(sel),
                querySelectorAll: () => [],
                addEventListener() {},
            },
            __AgyContrast: contrast,
            localStorage: { getItem: () => null, setItem() {} },
            MutationObserver: class { observe() {} disconnect() {} },
            EventSource: class { addEventListener() {} close() {} },
            fetch: (url) => {
                const u = String(url || "");
                audioOps38.fetches.push(u);
                if (u.includes("/weather/audio/")) {
                    return Promise.resolve({ ok: true, arrayBuffer: () => Promise.resolve(new Uint8Array([0x4f, 0x67, 0x67, 0x53]).buffer) });
                }
                return Promise.resolve({ ok: true, json: () => Promise.resolve({ videos: [], fonts: [] }) });
            },
            requestAnimationFrame: (fn) => { fn(); return 1; },
            cancelAnimationFrame() {},
            setTimeout: () => 1, clearTimeout() {}, setInterval: () => 1, clearInterval() {},
            console, Math, Date, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, Promise, Float32Array, Uint8ClampedArray, Uint8Array, parseInt, parseFloat, isFinite, isNaN, encodeURIComponent,
        };
        sb38.window.window = sb38.window;
        sb38.window.document = sb38.document;
        sb38.globalThis = sb38;
        const builtCss38 = wp.buildInjectedCss(wp.BASE_THEME);
        assert(builtCss38.includes("#agy-parallax-particles") && builtCss38.includes("#agy-weather-canvas"), "Built CSS must style parallax and weather canvases");
        assert(builtCss38.includes("agyAgentPulseWork") && builtCss38.includes("agyAgentPulseWait") && builtCss38.includes("agyAgentPulseDone"), "Built CSS must include Agent Pulse keyframes");
        sb38.self = sb38.window;
        vm.runInNewContext(wp.buildInjectedJs("default", wp.BASE_THEME, 12345, "tok_38"), sb38, { filename: "wallpaperEngine.fx.test.js" });

        const api38 = sb38.window.__agyThemeApi;
        assert(api38 && typeof api38.getFxRuntimeSnapshot === "function");
        const wpLayer38 = html38.querySelector("#agy-wallpaper-layer");
        assert(wpLayer38 && wpLayer38.querySelector("#agy-parallax-particles") && wpLayer38.querySelector("#agy-weather-canvas"), "Parallax & weather canvases must mount inside #agy-wallpaper-layer");
        assert.strictEqual(api38.getFxRuntimeSnapshot().parallaxActive, false, "Parallax must be opt-in (off by default)");
        assert.strictEqual(api38.getFxRuntimeSnapshot().weatherActive, false, "Weather must be off by default");

        // Enable parallax & simulate pointer
        api38.setState({ parallaxEnabled: true, parallaxStrength: 1.5 });
        api38.simulateParallaxPointer(0.8, -0.5);
        const snapP38 = api38.getFxRuntimeSnapshot();
        assert.strictEqual(snapP38.parallaxActive, true);
        assert.strictEqual(html38.dataset.agyParallax, "1");
        assert(snapP38.parallaxX < -10 && snapP38.parallaxY > 5, "Parallax cursor displacement must shift layer smoothly");
        assert(snapP38.mediaScale > 1.03, "Parallax must apply overscan scale to prevent exposed edges");
        assert(drawCalls38.arc >= 24, "Parallax must render depth particles onto #agy-parallax-particles");

        // Reduce motion pauses parallax cleanly
        api38.setState({ reduceMotion: true });
        assert.strictEqual(api38.getFxRuntimeSnapshot().parallaxActive, false, "reduceMotion must disable parallax");
        assert.strictEqual(api38.getFxRuntimeSnapshot().parallaxX, 0, "Disabling parallax must center displacement");

        // Enable weather rain + Web Audio, test active-tab vs background pause
        api38.setState({ reduceMotion: false, parallaxEnabled: false, weatherMode: "rain", weatherIntensity: 0.8, weatherSoundEnabled: true, weatherVolume: 0.6 });
        const snapW38 = api38.getFxRuntimeSnapshot();
        assert.strictEqual(snapW38.weatherActive, true);
        assert.strictEqual(snapW38.effectiveWeatherMode, "rain");
        assert.strictEqual(snapW38.weatherSoundPlaying, true);
        assert(audioOps38.created === 1 && audioOps38.resumed >= 1, "Weather sound must initialize & resume lazy AudioContext");
        assert(drawCalls38.moveTo > 20, "Rain mode must draw rain streaks onto #agy-weather-canvas");

        api38.setFxViewportState({ tabVisible: false });
        assert.strictEqual(api38.getFxRuntimeSnapshot().weatherActive, false, "Inactive tab must pause weather rendering");
        assert.strictEqual(api38.getFxRuntimeSnapshot().weatherSoundPlaying, false, "Inactive tab must silence procedural weather audio");
        assert(audioOps38.suspended >= 1, "Inactive tab must suspend AudioContext");

        // Anti-bass-boost highpass + safe 5% perceptual gain regression guard
        assert(audioOps38.filters.some((f) => f.type === "highpass" && f.frequency.value >= 200), "Weather rain audio must wire a >=200Hz highpass filter to prevent bass boost");
        api38.setFxViewportState({ tabVisible: true });
        audioOps38.gainTargets.length = 0;
        api38.setState({ weatherMode: "rain", weatherSoundEnabled: true, weatherVolume: 0.05 });
        const fivePctGains = audioOps38.gainTargets.filter((v) => v > 0);
        assert(fivePctGains.length > 0 && Math.max(...fivePctGains) < 0.002, "Weather volume at 5% must stay gentle (< 0.002 master gain)");

        // Per-mode weather audio: snow/fog/wind/storm must load their own real OGG loops with ZERO synthetic pink-noise waterfall buffers
        for (const wm of ["snow", "fog", "wind", "storm"]) {
            api38.setState({ weatherMode: wm, weatherSoundEnabled: true, weatherVolume: 0.45 });
            assert(audioOps38.fetches.some((u) => u.includes(`/weather/audio/${wm}`)), `Weather mode ${wm} must fetch /weather/audio/${wm}`);
        }
        assert.strictEqual(audioOps38.createBufCalls, 0, "Weather audio must NEVER generate synthetic pink-noise fallback buffers");

        // Fog visual overhaul: ZERO oval ctx.ellipse blobs, uses full-width mist strata / gradients
        drawCalls38.ellipse = 0;
        drawCalls38.fill = 0;
        drawCalls38.fillRect = 0;
        api38.setState({ weatherMode: "fog", weatherIntensity: 0.85, weatherSoundEnabled: false });
        assert.strictEqual(drawCalls38.ellipse, 0, "Fog renderer must NEVER draw oval ctx.ellipse blobs");
        assert(drawCalls38.fill >= 3 && drawCalls38.fillRect >= 1, "Fog renderer must paint full-viewport veil and multi-harmonic mist strata");

        // Honest 20% -> 100% weather intensity contrast across all 5 modes
        for (const wm of ["rain", "storm", "snow", "wind", "fog"]) {
            api38.setState({ weatherMode: wm, weatherIntensity: 0.2, weatherSoundEnabled: false });
            const lowCount = api38.getFxRuntimeSnapshot().weatherParticleCount;
            api38.setState({ weatherMode: wm, weatherIntensity: 1.0, weatherSoundEnabled: false });
            const highCount = api38.getFxRuntimeSnapshot().weatherParticleCount;
            const minRatio = wm === "fog" ? 2.0 : 3.0;
            assert(lowCount >= 2 && highCount >= lowCount * minRatio, `Weather mode ${wm} must scale strongly from 20% (${lowCount}) to 100% (${highCount})`);
        }

        // Upgraded Parallax at 200%: deep displacement (>=50px), safe overscan (>=1.08), direct GPU transform on active media & 2 static particle planes (42 total)
        drawCalls38.arc = 0;
        api38.setState({ weatherMode: "off", parallaxEnabled: true, parallaxStrength: 2.0 });
        api38.simulateParallaxPointer(1.0, -1.0);
        const snapP200 = api38.getFxRuntimeSnapshot();
        const bgVid38 = wpLayer38.children.find((c) => c.tagName === "VIDEO");
        const pFar38 = wpLayer38.querySelector("#agy-parallax-particles");
        const pNear38 = wpLayer38.querySelector("#agy-parallax-particles-fg");
        assert(snapP200.parallaxMaxShiftPx >= 50, `200% parallax shift must be expressive (>=50px, got ${snapP200.parallaxMaxShiftPx})`);
        assert(snapP200.mediaScale >= 1.08, `200% parallax must apply safe overscan >= 1.08 (got ${snapP200.mediaScale})`);
        assert(bgVid38 && String(bgVid38.style.transform || "").includes("translate3d(") && String(bgVid38.style.transform || "").includes("scale("), "Parallax must apply direct 2D translate3d+scale GPU transform on active media element");
        assert(!wpLayer38.style.getPropertyValue("--agy-parallax-x") && !wpLayer38.style.getPropertyValue("--agy-parallax-rx"), "Parallax must NOT write --agy-parallax-* CSS custom properties on #agy-wallpaper-layer");
        assert(pFar38 && pNear38 && String(pFar38.style.transform || "").includes("translate3d(") && String(pNear38.style.transform || "").includes("translate3d("), "Parallax must shift both pre-rendered depth particle planes via direct translate3d");
        assert(drawCalls38.arc >= 40, `3D parallax must render >=40 multi-plane depth particles once (got ${drawCalls38.arc})`);

        // 6-tab settings structure, weather row wrap layout, zero Backdrop-Root/spoiler delay, Agent Pulse volumetric glow & clean technical settings copy
        const modalHtml38 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/views/settingsModal.html"), "utf8");
        const modalJs38 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/settingsModal.js"), "utf8");
        const modalCss38 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/settingsModal.css"), "utf8");
        const popoversCss38 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/modalsAndPopovers.css"), "utf8");
        const surfacesCss38 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/ideSurfaces.css"), "utf8");
        const combinedSettingsCopy = (modalHtml38 + "\n" + modalJs38).toLowerCase();
        const forbiddenEpithets = [
            "деликатный клик", "натуральный отклик", "натуральные сэмплы", "без перегруза",
            "мягкое свечение", "максимальной отзывчивости", "адаптивная вуаль", "матовое стекло",
            "delicate click", "natural gentle", "soft glass aura", "authentic mechanical",
            "smooth multi-layer", "maximum snappiness", "btn-w-sfx-test", "lbl-w-sfx-test",
        ];
        for (const phrase of forbiddenEpithets) {
            assert(!combinedSettingsCopy.includes(phrase), `Settings copy must not contain flowery/deprecated phrase: "${phrase}"`);
        }

        // Regression: cold boot with pre-enabled weatherSound + snow + parallax in localStorage must NOT throw TDZ ReferenceError
        const htmlBoot38 = mkEl38("html");
        htmlBoot38.appendChild(mkEl38("head"));
        htmlBoot38.appendChild(mkEl38("body"));
        const docBoot38 = {
            documentElement: htmlBoot38, head: htmlBoot38.children[0], body: htmlBoot38.children[1], hidden: false, visibilityState: "visible",
            createElement: (t) => mkEl38(t),
            getElementById: (id) => htmlBoot38.querySelector("#" + id),
            querySelector: (sel) => htmlBoot38.querySelector(sel),
            querySelectorAll: () => [],
            addEventListener() {},
        };
        const winBoot38 = {
            innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1,
            matchMedia: () => ({ matches: true, addEventListener() {} }),
            addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
            AudioContext: MockAudioCtx38,
            CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
            document: docBoot38,
        };
        winBoot38.window = winBoot38;
        const sb38Boot = Object.assign({}, sb38, {
            document: docBoot38,
            window: winBoot38,
            self: winBoot38,
            __AGY_WP_BOOT__: {
                port: 12345, apiToken: "tok_38_boot",
                baseTheme: { accentRgb: "96, 165, 250", darkTint: "12, 14, 20", uiFont: "Segoe UI" },
                initialConfig: {
                    weatherMode: "snow", weatherSoundEnabled: true, weatherVolume: 0.45,
                    parallaxEnabled: true, parallaxStrength: 2.0, adaptiveAccent: true, accentRgb: "175, 132, 107",
                },
            },
            localStorage: {
                getItem: () => JSON.stringify({
                    weatherMode: "snow", weatherSoundEnabled: true, weatherVolume: 0.45,
                    parallaxEnabled: true, parallaxStrength: 2.0, adaptiveAccent: true, accentRgb: "175, 132, 107",
                }),
                setItem() {},
            },
        });
        sb38Boot.globalThis = sb38Boot;
        vm.runInNewContext(wp.buildInjectedJs("default", wp.BASE_THEME, 12345, "tok_38_boot"), sb38Boot, { filename: "wallpaperEngine.coldBootFx.test.js" });
        const bootFxSnap = sb38Boot.window.__agyThemeApi.getFxRuntimeSnapshot();
        assert.strictEqual(bootFxSnap.weatherActive, true, "Cold boot with snow + sound enabled must initialize weather without TDZ crash");
        assert.strictEqual(bootFxSnap.effectiveWeatherMode, "snow");
        assert.strictEqual(bootFxSnap.parallaxActive, true, "Cold boot with parallax=200% must initialize parallax cleanly");
        assert(!modalHtml38.includes('id="tab-effects"') && !modalHtml38.includes('id="pane-effects"'), "Deprecated Effects tab must be removed");
        assert(!modalHtml38.includes('id="sw-plain-bg"') && !modalHtml38.includes('id="sw-p-noblur"'), "Inverse sw-plain-bg and duplicate sw-p-noblur switches must be removed");
        assert(!modalHtml38.includes('id="luma-badge"') && !modalHtml38.includes('class="brand"'), "Sidebar chrome clutter (.brand and #luma-badge) must be removed");
        for (const t of ["wallpapers", "theme", "widgets", "accounts", "hotkeys", "perf"]) {
            assert(modalHtml38.includes(`id="tab-${t}"`) && modalHtml38.includes(`id="pane-${t}"`), `Settings modal must expose 6-tab structure (${t})`);
        }
        const wpPaneSlice = modalHtml38.split('id="pane-wallpapers"')[1].split('id="pane-theme"')[0];
        const themePaneSlice = modalHtml38.split('id="pane-theme"')[1].split('id="pane-widgets"')[0];
        const widgetsPaneSlice = modalHtml38.split('id="pane-widgets"')[1].split('id="pane-accounts"')[0];
        const accountsPaneSlice = modalHtml38.split('id="pane-accounts"')[1].split('id="pane-hotkeys"')[0];
        const hotkeysPaneSlice = modalHtml38.split('id="pane-hotkeys"')[1].split('id="pane-perf"')[0];
        const perfPaneSlice = modalHtml38.split('id="pane-perf"')[1];
        assert(wpPaneSlice.includes('id="seg-bg-mode"') && wpPaneSlice.includes('id="sw-wp-parallax"') && wpPaneSlice.includes('id="seg-weather-mode"'), "Wallpapers pane must unify background mode, parallax and weather");
        assert(themePaneSlice.includes('id="cs-lang"') && themePaneSlice.includes('data-lang="ru"') && themePaneSlice.includes('id="r-panel-blur"') && !themePaneSlice.includes('id="sw-privacy"'), "Appearance pane must house language dropdown + single blur slider without Privacy Mode");
        assert(widgetsPaneSlice.includes('id="sw-w-player"') && widgetsPaneSlice.includes('id="sw-w-ctx"') && widgetsPaneSlice.includes('id="sw-w-sfx"'), "Widgets pane must group Player, Chat Widgets and Interface SFX cleanly");
        assert(accountsPaneSlice.includes('id="seg-acc-startup"') && accountsPaneSlice.includes('id="sw-acc-topbar"') && accountsPaneSlice.includes('id="sw-privacy"') && !accountsPaneSlice.includes('id="sw-acc-gshortcuts"'), "Windows & Privacy pane must house Sessions, Tab Bar and Privacy Mode without hotkeys");
        assert(hotkeysPaneSlice.includes('id="sw-acc-gshortcuts"') && hotkeysPaneSlice.includes('id="sw-acc-gs-tabs"') && hotkeysPaneSlice.includes('id="sw-acc-gs-privacy"') && hotkeysPaneSlice.includes('id="sw-acc-gs-summon"'), "Dedicated Hotkeys pane must house OS global shortcuts");
        assert(perfPaneSlice.includes('id="seg-perf-preset"') && perfPaneSlice.includes('id="sw-p-static"') && perfPaneSlice.includes('id="sw-p-motion"'), "Perf pane must contain presets, video pausing and motion toggles");
        assert(/\.segmented\.cols-auto\s*\{[^}]*flex-wrap:\s*wrap/.test(modalCss38), "Weather segmented row must use even flex-wrap layout");
        assert(!/animation:\s*panelGlideIn/.test(modalCss38), "Modal panel must not run opacity/transform Backdrop-Root-delaying entry animation");
        assert(/\.modal-backdrop\s*\{[^}]*transition:\s*none/.test(modalCss38), "Modal backdrop must open with zero opacity transition delay");
        assert(/\.panel::before\s*\{[^}]*backdrop-filter:\s*blur\(/.test(modalCss38), "Modal panel must blur via ::before so nested dropdowns keep frosted backdrop-filter");
        assert(/\.cselect-menu\s*\{[^}]*backdrop-filter:\s*blur\(/.test(modalCss38), "Custom select dropdown menus must have frosted backdrop-filter and readable background");
        assert(/\.switch\s*\{[^}]*calc\(var\(--agy-radius/.test(modalCss38), "Toggle switches in Settings must scale corner radius via --agy-radius");
        assert(/--agy-surface-dropdown/.test(popoversCss38) && /backdrop-filter:\s*blur\(/.test(popoversCss38), "Global IDE dropdowns must apply frosted surface and blur");
        assert(/body\[data-agy-theme\]\s+\[role="switch"\]\s*\{[^}]*border-radius:\s*calc\(/.test(popoversCss38), "Global IDE switches must scale border radius with --agy-radius");
        assert(/transition:\s*none\s*!important/.test(popoversCss38) && /\[data-starting-style\]/.test(popoversCss38), "Global native popovers/dialogs must suppress blur/fade transition lag");
        assert(/html\[data-agy-privacy="1"\]\s+\[data-agy-spoiler="1"\]\s*\{[^}]*transition:\s*none\s*!important/.test(popoversCss38), "Privacy blur must apply instantly without entry transition delay");
        assert(surfacesCss38.includes(".surface-composer") && surfacesCss38.includes("agyAgentRimFlow") && surfacesCss38.includes("mask-composite: exclude"), "Agent Pulse must use multi-layer glass glow + traveling rim beam on ::before/::after");

        // Host OS window focus sync: sub-view window.blur (clicking _tabBarView) must NOT pause effects/video when host window stays focused
        {
            const winEvs39 = new Map();
            const videoOps39 = { pauses: 0, plays: 0 };
            const html39 = mkEl38("html");
            const head39 = mkEl38("head");
            const body39 = mkEl38("body");
            html39.appendChild(head39);
            html39.appendChild(body39);
            const sb39 = {
                __AGY_WP_BOOT__: {
                    port: 12345, apiToken: "tok_39",
                    baseTheme: { accentRgb: "96, 165, 250", darkTint: "12, 14, 20", uiFont: "Segoe UI" },
                    initialConfig: {
                        parallaxEnabled: true, parallaxStrength: 1.0,
                        weatherMode: "rain", weatherIntensity: 0.8, weatherSoundEnabled: false,
                        wallpaperEnabled: true, pauseVideoOnBlur: true,
                    },
                },
                window: {
                    innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1,
                    matchMedia: () => ({ matches: true, addEventListener() {} }),
                    addEventListener: (ev, fn) => {
                        if (!winEvs39.has(ev)) winEvs39.set(ev, []);
                        winEvs39.get(ev).push(fn);
                    },
                    removeEventListener() {},
                    dispatchEvent: (ev) => {
                        for (const fn of winEvs39.get(ev.type) || []) fn(ev);
                    },
                    AudioContext: MockAudioCtx38,
                    CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
                },
                CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
                AudioContext: MockAudioCtx38,
                document: {
                    documentElement: html39, head: head39, body: body39, hidden: false, visibilityState: "visible",
                    createElement: (t) => {
                        const el = mkEl38(t);
                        if (t === "video") {
                            el.pause = () => { videoOps39.pauses++; };
                            el.play = () => { videoOps39.plays++; return Promise.resolve(); };
                        }
                        return el;
                    },
                    getElementById: (id) => html39.querySelector("#" + id),
                    querySelector: (sel) => html39.querySelector(sel),
                    querySelectorAll: () => [],
                    addEventListener() {},
                },
                __AgyContrast: contrast,
                localStorage: { getItem: () => null, setItem() {} },
                MutationObserver: class { observe() {} disconnect() {} },
                EventSource: class { addEventListener() {} close() {} },
                fetch: (url) => {
                    const u = String(url || "");
                    if (u.includes("/list")) {
                        return Promise.resolve({ ok: true, json: () => Promise.resolve({ videos: [{ id: "v52", index: 0, kind: "video", title: "v52.mp4" }] }) });
                    }
                    if (u.includes("/config") && !u.includes("/extras/")) {
                        return Promise.resolve({ ok: true, json: () => Promise.resolve({ bgMode: "wallpaper", currentId: "v52", staticWallpaperMode: false, pauseVideoOnBlur: true, parallaxEnabled: false, weatherMode: "off", videoBlur: 0, videoSat: 1.5, videoContrast: 1.15 }) });
                    }
                    return Promise.resolve({ ok: true, json: () => Promise.resolve({ videos: [], fonts: [] }) });
                },
                requestAnimationFrame: () => 1,
                cancelAnimationFrame() {},
                setTimeout: () => 1, clearTimeout() {}, setInterval: () => 1, clearInterval() {},
                console, Math, Date, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, Promise, Float32Array, Uint8ClampedArray, Uint8Array, parseInt, parseFloat, isFinite, isNaN, encodeURIComponent,
            };
            sb39.window.window = sb39.window;
            sb39.window.document = sb39.document;
            sb39.globalThis = sb39;
            sb39.self = sb39.window;
            vm.runInNewContext(wp.buildInjectedJs("default", wp.BASE_THEME, 12345, "tok_39"), sb39, { filename: "wallpaperEngine.hostFocus.test.js" });

            const api39 = sb39.window.__agyThemeApi;
            api39.setState({
                weatherMode: "rain", weatherIntensity: 0.8, weatherSoundEnabled: false,
                parallaxEnabled: true, parallaxStrength: 1.0, reduceMotion: false, pauseVideoOnBlur: true,
            });
            assert.strictEqual(api39.getFxRuntimeSnapshot().weatherActive, true);
            assert.strictEqual(api39.getFxRuntimeSnapshot().parallaxActive, true);

            // Sync OS host focus = true (simulates Electron BaseWindow focused while clicking _tabBarView)
            sb39.window.dispatchEvent(new sb39.window.CustomEvent("agy-host-focus", { detail: { focused: true, source: "host" } }));
            const pausesBeforeSubViewBlur = videoOps39.pauses;
            sb39.window.dispatchEvent(new sb39.window.CustomEvent("blur", {}));
            assert.strictEqual(api39.getFxRuntimeSnapshot().weatherActive, true, "Sub-view window.blur must NOT pause weather when OS window stays focused");
            assert.strictEqual(api39.getFxRuntimeSnapshot().parallaxActive, true, "Sub-view window.blur must NOT pause parallax when OS window stays focused");
            assert.strictEqual(videoOps39.pauses, pausesBeforeSubViewBlur, "Sub-view window.blur must NOT pause background video when OS window stays focused");

            // Real OS window blur (switching to external app) MUST pause weather/parallax/video
            sb39.window.dispatchEvent(new sb39.window.CustomEvent("agy-host-focus", { detail: { focused: false, source: "host" } }));
            assert.strictEqual(api39.getFxRuntimeSnapshot().weatherActive, false, "Real OS window blur must pause weather");
            assert.strictEqual(api39.getFxRuntimeSnapshot().parallaxActive, false, "Real OS window blur must pause parallax");
            assert(videoOps39.pauses > pausesBeforeSubViewBlur, "Real OS window blur must pause background video");

            sb39.window.dispatchEvent(new sb39.window.CustomEvent("agy-host-focus", { detail: { focused: true, source: "host" } }));
            assert.strictEqual(api39.getFxRuntimeSnapshot().weatherActive, true, "Restoring OS window focus must resume weather");
            assert.strictEqual(api39.getFxRuntimeSnapshot().parallaxActive, true, "Restoring OS window focus must resume parallax");
        }

        // [40/40] Redesigned 5-Tab Settings Modal: Zero title/emoji, Progressive Disclosure, Conflict Banners, Perf Presets & Selective Reset
        {
            console.log("[40/40] Testing redesigned 6-tab Settings Modal, Progressive Disclosure, decoupled effects, frosted dropdowns & selective reset...");
            const html40 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/views/settingsModal.html"), "utf8");
            const js40 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/settingsModal.js"), "utf8");
            assert(!/\btitle\s*=/i.test(html40), "settingsModal.html must have zero native title attributes (only data-agy-tip)");
            assert(!/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(html40 + "\n" + js40), "Settings modal copy must contain zero emojis");

            let extrasResetCalls = [];
            let mockSamplePixel40 = [200, 90, 40, 255];
            let mockSampleFillFn40 = null;
            const exPluginSan40 = require(path.join(ROOT, "customization/agy/plugins/extrasPlugin.js"));
            const exState40 = {
                showPlayer: true, playerPosition: "tabbar", hidePlayerWhenIdle: false, playerOpenMode: "click",
                eqPosition: "composer", composerEqSize: "small", lyricsBarMode: "player",
                composerLyricsPlacement: "overlay", composerLyricsFontSize: 15, composerLyricsFont: "system",
                lyricsOffsetSec: 0, lyricsFontSize: 24, lyricsAlign: "center",
                showContextRing: true, showContextPercent: true, agentPulse: true,
                sfxEnabled: false, sfxProfile: "soft", sfxVolume: 0.35, sfxTyping: true, sfxUiClicks: true, sfxAgentEvents: true,
                tabbarPriority: "player", lang: "ru",
            };
            const html40Root = makeTreeEl("html");
            const head40 = makeTreeEl("head");
            const body40 = makeTreeEl("body");
            html40Root.appendChild(head40);
            html40Root.appendChild(body40);
            const doc40 = {
                documentElement: html40Root, head: head40, body: body40, hidden: false, visibilityState: "visible",
                createElement: (t) => {
                    const el = makeTreeEl(t);
                    let _inner = "";
                    Object.defineProperty(el, "innerHTML", {
                        get: () => _inner,
                        set(v) {
                            _inner = String(v || "");
                            el.children.length = 0;
                            if (_inner.includes("<")) hydrateDomFragment(el, _inner);
                        },
                    });
                    el.attachShadow = () => {
                        const sr = makeTreeEl("shadow-root");
                        sr.getElementById = (id) => sr.querySelector("#" + id);
                        el.shadowRoot = sr;
                        return sr;
                    };
                    if (t === "canvas") {
                        el.getContext = () => ({
                            drawImage() {},
                            clearRect() {},
                            fillRect() {},
                            setTransform() {},
                            beginPath() {},
                            closePath() {},
                            moveTo() {},
                            lineTo() {},
                            quadraticCurveTo() {},
                            arc() {},
                            ellipse() {},
                            stroke() {},
                            fill() {},
                            save() {},
                            restore() {},
                            createLinearGradient: () => ({ addColorStop() {} }),
                            createRadialGradient: () => ({ addColorStop() {} }),
                            createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
                            putImageData() {},
                            getImageData: (x, y, w, h) => {
                                const arr = new Uint8ClampedArray(w * h * 4);
                                if (typeof mockSampleFillFn40 === "function") {
                                    mockSampleFillFn40(arr, w, h);
                                } else {
                                    for (let i = 0; i < arr.length; i += 4) {
                                        arr[i] = mockSamplePixel40[0];
                                        arr[i + 1] = mockSamplePixel40[1];
                                        arr[i + 2] = mockSamplePixel40[2];
                                        arr[i + 3] = mockSamplePixel40[3];
                                    }
                                }
                                return { data: arr };
                            },
                        });
                    }
                    return el;
                },
                createTextNode: (t) => ({ nodeType: 3, textContent: String(t || "") }),
                getElementById: (id) => html40Root.querySelector("#" + id),
                querySelector: (s) => html40Root.querySelector(s),
                querySelectorAll: (s) => html40Root.querySelectorAll(s),
                addEventListener() {},
            };
            const winListeners40 = new Map();
            const dispatchedLangs = [];
            const sb40 = {
                document: doc40,
                getComputedStyle: () => ({ backgroundColor: "rgba(0, 0, 0, 0)" }),
                __AGY_EXTRAS_BOOT__: { mediaEnabled: true, contextEnabled: true, accountsEnabled: true, wallpaperEnabled: true },
                __AGY_WP_BOOT__: {
                    port: 40123, apiToken: "tok_40",
                    baseTheme: { accentRgb: "96, 165, 250", darkTint: "12, 14, 20", uiFont: "Segoe UI" },
                    settingsCss: wp.buildInjectedJs ? fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/settingsModal.css"), "utf8") : "",
                    settingsHtml: html40,
                    initialConfig: { wallpaperEnabled: true, reduceBackdropBlur: false, panelBlurPx: 20, panelAlpha: 0.68, lang: "ru", currentId: "img1" },
                },
                __agyGetExtrasState: () => ({ ...exState40 }),
                localStorage: { getItem: () => null, setItem() {} },
                fetch: (u) => {
                    const urlStr = String(u || "");
                    if (urlStr.includes("/list")) {
                        return Promise.resolve({
                            json: () => Promise.resolve({
                                videos: [
                                    { index: 0, id: "vid1", name: "Live Video", kind: "video", source: "custom", isMature: false, isLowRes: false },
                                    { index: 1, id: "img1", name: "Still Photo", kind: "image", source: "custom", isMature: false, isLowRes: false },
                                ],
                            }),
                        });
                    }
                    if (urlStr.includes("/config")) {
                        return Promise.resolve({ json: () => Promise.resolve({ wallpaperEnabled: true, reduceBackdropBlur: false, panelBlurPx: 20, panelAlpha: 0.68, lang: "ru", currentId: "img1", playMode: "lock" }) });
                    }
                    return Promise.resolve({ json: () => Promise.resolve({ ok: true, fonts: [], accounts: [], enabled: false, items: [], conflicts: [] }) });
                },
                EventSource: function () { return { addEventListener() {}, close() {} }; },
                MutationObserver: function () { return { observe() {}, disconnect() {} }; },
                matchMedia: () => ({ matches: false, addEventListener() {} }),
                CustomEvent: function (t, o) { this.type = t; this.detail = o && o.detail; },
                requestAnimationFrame: (fn) => { fn(); return 1; },
                cancelAnimationFrame() {},
                setTimeout, clearTimeout, setInterval: () => 1, clearInterval() {},
                Date, Math, Number, String, Boolean, Array, Object, Set, Map, JSON, Promise, RegExp, encodeURIComponent,
            };
            sb40.window = sb40;
            sb40.self = sb40;
            sb40.globalThis = sb40;
            sb40.addEventListener = (t, fn) => { if (!winListeners40.has(t)) winListeners40.set(t, []); winListeners40.get(t).push(fn); };
            sb40.removeEventListener = () => {};
            sb40.dispatchEvent = (ev) => {
                if (ev.type === "agy-extras-pref" && ev.detail) {
                    const cleanPref = exPluginSan40.sanitizeExtrasConfig(ev.detail);
                    Object.assign(exState40, cleanPref);
                    for (const fn of winListeners40.get("agy-extras-synced") || []) fn({});
                } else if (ev.type === "agy-extras-reset") {
                    extrasResetCalls.push(ev.detail || {});
                    const preserve = Boolean(ev.detail?.preserveLang);
                    const keepLang = exState40.lang;
                    Object.assign(exState40, { showPlayer: true, eqPosition: "composer", lyricsBarMode: "player", sfxEnabled: false, sfxVolume: 0.35, lang: preserve ? keepLang : "ru" });
                    for (const fn of winListeners40.get("agy-extras-synced") || []) fn({});
                } else if (ev.type === "agy-set-lang") {
                    dispatchedLangs.push(ev.detail?.lang);
                    exState40.lang = ev.detail?.lang || "ru";
                }
                for (const fn of winListeners40.get(ev.type) || []) fn(ev);
            };
            vm.runInNewContext(wp.buildInjectedJs("default", wp.BASE_THEME, 40123, "tok_40"), sb40, { filename: "settingsModal.redesign.test.js" });
            await new Promise((r) => setTimeout(r, 25));
            const api40 = sb40.window.__agyThemeApi;
            api40.ensureModalUiBuilt();
            const sh40 = doc40.getElementById("agy-wp-shadow-host").shadowRoot;

            // A) Master background mode & dependency hiding + Weather/Parallax decoupling
            sh40.getElementById("lbl-bgmode-solid").onclick();
            assert.strictEqual(api40.getState().wallpaperEnabled, false);
            assert.strictEqual(sh40.getElementById("sec-wp-media-group").hidden, true, "Solid mode must hide media group without blank scroll gap");
            assert.strictEqual(sh40.getElementById("banner-solid-bg").hidden, false);
            assert.strictEqual(sh40.getElementById("row-autocontrast").dataset.collapsed, "true", "Auto-contrast must collapse under Solid mode");
            assert.strictEqual(sh40.getElementById("row-adapt-acc").dataset.collapsed, "true", "Auto-accent must collapse under Solid mode");
            assert.strictEqual(sh40.getElementById("card-perf-video").dataset.collapsed, "true", "Video perf card must collapse under Solid mode");
            assert.strictEqual(sh40.getElementById("banner-perf-solid-bg").hidden, false);

            api40.setState({ weatherMode: "rain", parallaxEnabled: true });
            assert.strictEqual(api40.getFxRuntimeSnapshot().weatherActive, true, "Weather must keep running when wallpaper is disabled (solid background)");
            assert.strictEqual(api40.getFxRuntimeSnapshot().parallaxActive, true, "3D parallax must stay independent from wallpaper toggle");

            sh40.getElementById("lbl-bgmode-wp").onclick();
            assert.strictEqual(api40.getState().wallpaperEnabled, true);
            assert.strictEqual(sh40.getElementById("sec-wp-media-group").hidden, false);
            assert.strictEqual(sh40.getElementById("row-autocontrast").dataset.collapsed, "false");
            assert.strictEqual(sh40.getElementById("row-adapt-acc").dataset.collapsed, "false");

            // B) Static image/scene vs video gating + lock timer hiding + /stream/:index + mute SVG icon
            assert.strictEqual(api40.getState().currentId, "img1");
            const sceneImg40 = doc40.getElementById("agy-wallpaper-layer").querySelector("img");
            const bgVideo40 = doc40.getElementById("agy-wallpaper-layer").querySelector("video");
            assert(String(sceneImg40?.src || "").includes("/stream/1?"), "Wallpaper stream URL must use integer index from item.index, not item.id");
            assert.strictEqual(sh40.getElementById("c-play").hidden, true, "Static photo must hide play/pause button");
            assert.strictEqual(sh40.getElementById("c-mute").hidden, true, "Static photo must hide mute button");
            assert.strictEqual(sh40.getElementById("sec-wp-video-params").dataset.collapsed, "true", "Static photo must collapse video speed/volume section");
            assert.strictEqual(sh40.getElementById("banner-static-wp-video").hidden, false);
            assert.strictEqual(sh40.getElementById("timer-section").dataset.collapsed, "true", "Locked mode must collapse timer");

            // Select live video wallpaper via library row click and switch playMode to sequential
            const wpItems40 = sh40.getElementById("wp-list").children;
            assert.strictEqual(wpItems40.length, 2, "Library list must render both mock wallpapers");
            wpItems40[0].onclick();
            sh40.getElementById("t-m-seq").onclick();
            assert.strictEqual(api40.getState().currentId, "vid1");
            assert(String(bgVideo40?.src || "").includes("/stream/0?"), "Video wallpaper stream URL must resolve /stream/0");
            assert.strictEqual(sh40.getElementById("c-play").hidden, false, "Video wallpaper must show play/pause button");
            assert.strictEqual(sh40.getElementById("c-mute").hidden, false, "Video wallpaper must show mute button");
            assert(!sh40.getElementById("c-mute").innerHTML.includes("undefined") && sh40.getElementById("c-mute").innerHTML.includes("<svg"), "Mute button must render SVG.volOff/volOn instead of undefined");
            sh40.getElementById("c-mute").onclick();
            assert(!sh40.getElementById("c-mute").innerHTML.includes("undefined") && sh40.getElementById("c-mute").innerHTML.includes("<svg"), "Unmute toggle must render valid SVG icon");
            assert.strictEqual(sh40.getElementById("sec-wp-video-params").dataset.collapsed, "false");
            assert.strictEqual(sh40.getElementById("timer-section").dataset.collapsed, "false");

            // C) Widgets & Composer-lyrics/beat dual-parent disclosure (enforced against real extrasPlugin sanitizer)
            assert.strictEqual(sh40.getElementById("sec-w-comp-lyrics").dataset.collapsed, "true", "Composer lyrics settings collapse when lyricsBarMode=player");
            assert.strictEqual(sh40.getElementById("sec-w-eq-size").dataset.collapsed, "false", "Beat bar size shows when eqPosition=composer");
            sh40.getElementById("lbl-w-eqsize-large").onclick();
            assert.strictEqual(exState40.composerEqSize, "large", "Beat bar size large must pass extrasPlugin sanitizer");
            sh40.getElementById("lbl-w-eqsize-compact").onclick();
            assert.strictEqual(exState40.composerEqSize, "small", "Compact beat bar size must send canonical 'small'");
            sh40.getElementById("lbl-w-eq-player").onclick();
            assert.strictEqual(exState40.eqPosition, "header", "Beat position 'In player' must send canonical 'header'");
            assert.strictEqual(sh40.getElementById("sec-w-eq-size").dataset.collapsed, "true", "Size controls collapse when beat is in header");
            sh40.getElementById("lbl-w-eq-comp").onclick();
            assert.strictEqual(exState40.eqPosition, "composer");
            sh40.getElementById("lbl-w-lm-comp").onclick();
            assert.strictEqual(exState40.lyricsBarMode, "composer");
            assert.strictEqual(sh40.getElementById("sec-w-comp-lyrics").dataset.collapsed, "false");
            assert.strictEqual(sh40.getElementById("sec-w-comp-ly-pos").dataset.collapsed, "false", "Line vs beat pos shows when BOTH lyrics=composer & eq=composer");
            sh40.getElementById("lbl-w-eq-hide").onclick();
            assert.strictEqual(exState40.eqPosition, "off", "Hide beat button must send canonical 'off'");
            assert.strictEqual(sh40.getElementById("sec-w-eq-size").dataset.collapsed, "true");
            assert.strictEqual(sh40.getElementById("sec-w-comp-lyrics").dataset.collapsed, "false", "Font & size remain visible when lyrics=composer");
            assert.strictEqual(sh40.getElementById("sec-w-comp-ly-pos").dataset.collapsed, "true", "Line vs beat pos MUST hide when beat visualizer is hidden");
            sh40.getElementById("lbl-w-lm-hide").onclick();
            assert.strictEqual(exState40.lyricsBarMode, "off", "Hide lyrics bar button must send canonical 'off'");
            sh40.getElementById("lbl-w-lm-player").onclick();
            sh40.getElementById("lbl-w-eq-comp").onclick();

            // D) Accounts, Top Tab Bar positive wording & Player fallback warning
            sh40.getElementById("lbl-acc-st-primary").onclick();
            assert.strictEqual(sh40.getElementById("sec-primary-acc").dataset.collapsed, "false");
            sh40.getElementById("lbl-acc-st-picker").onclick();
            assert.strictEqual(sh40.getElementById("sec-primary-acc").dataset.collapsed, "true");
            sh40.getElementById("sw-acc-topbar").onclick();
            assert.strictEqual(api40.getState().showTopTabBar, false, "Top tab bar positive switch disables top bar cleanly");
            assert.strictEqual(sh40.getElementById("sec-acc-tb-priority").dataset.collapsed, "true");
            assert.strictEqual(sh40.getElementById("banner-ppos-topbar-hidden").hidden, false, "Hiding top bar warns player fallback to sidebar");

            sh40.getElementById("tab-hotkeys").onclick();
            assert.strictEqual(sh40.getElementById("pane-hotkeys").classList.contains("active"), true, "Hotkeys tab must activate dedicated pane-hotkeys");
            sh40.getElementById("sw-acc-gshortcuts").onclick();
            assert.strictEqual(api40.getState().globalShortcutsEnabled, true, "Global shortcuts switch must work inside Hotkeys tab");

            // E) Blur unification, 96% alpha-skip non-destructive hint, Perf Presets & Static-Frame decoupling
            const blurSlider40 = sh40.getElementById("r-panel-blur");
            blurSlider40.oninput({ target: { value: "24" } });
            assert.strictEqual(api40.getState().panelBlurPx, 24);
            assert.strictEqual(api40.getState().reduceBackdropBlur, false);
            assert.strictEqual(sh40.getElementById("v-panel-blur").textContent, "24 px");
            sh40.getElementById("r-alpha").oninput({ target: { value: "98" } });
            assert.strictEqual(sh40.getElementById("banner-blur-alpha-skip").hidden, false, ">=96% density shows blur-skip hint without altering blur slider");
            assert.strictEqual(api40.getState().panelBlurPx, 24);
            blurSlider40.oninput({ target: { value: "0" } });
            assert.strictEqual(api40.getState().panelBlurPx, 0);
            assert.strictEqual(api40.getState().reduceBackdropBlur, true);

            api40.setState({ parallaxEnabled: true, weatherMode: "rain" });
            sh40.getElementById("lbl-perf-eco").onclick();
            assert.strictEqual(sh40.getElementById("perf-preset-badge").textContent, "Экономия ресурсов");
            assert.strictEqual(sh40.getElementById("sec-perf-video-pause").dataset.collapsed, "true");
            assert.strictEqual(sh40.getElementById("banner-parallax-conflict").hidden, false);
            assert.strictEqual(sh40.getElementById("banner-weather-conflict").hidden, false);
            sh40.getElementById("btn-fix-parallax-conflict").onclick();
            assert.strictEqual(api40.getState().reduceMotion, false);
            assert.strictEqual(api40.getState().staticWallpaperMode, true, "Fixing motion conflict must preserve staticWallpaperMode (decoupled from effects)");
            assert.strictEqual(api40.getFxRuntimeSnapshot().parallaxActive, true, "3D parallax must run even while staticWallpaperMode=true");
            assert.strictEqual(api40.getFxRuntimeSnapshot().weatherActive, true, "Weather must run even while staticWallpaperMode=true");
            assert.strictEqual(sh40.getElementById("banner-weather-conflict").hidden, true, "Weather conflict banner clears when reduceMotion=false regardless of staticWallpaperMode");
            assert.strictEqual(sh40.getElementById("perf-preset-badge").textContent, "Пользовательский", "Breaking a preset manually switches badge to Custom without locking controls");

            // F) Inline Reset Confirmation Popover & Language Dropdown: Widgets-only keeps EN & theme; Reset All restores defaults
            sh40.getElementById("cs-lang-btn").onclick({ stopPropagation() {} });
            assert.strictEqual(sh40.getElementById("cs-lang-menu").classList.contains("open"), true, "Language dropdown button opens #cs-lang-menu");
            sh40.querySelector('button[data-lang="en"]').onclick();
            assert.strictEqual(sh40.getElementById("cs-lang-menu").classList.contains("open"), false, "Selecting language closes #cs-lang-menu");
            assert.strictEqual(sh40.getElementById("cs-lang-lbl").textContent, "English");
            sh40.querySelector('button[data-theme="light"]').onclick();
            sh40.getElementById("btn-reset").onclick({ stopPropagation() {} });
            assert.strictEqual(sh40.getElementById("reset-confirm-pop").hidden, false);
            sh40.getElementById("btn-reset-widgets").onclick();
            assert.strictEqual(extrasResetCalls.length, 1);
            assert.strictEqual(extrasResetCalls[0].preserveLang, true, "Widgets-only reset must preserve UI language");
            assert.strictEqual(api40.getState().lang, "en");
            assert.strictEqual(api40.getState().themeMode, "light");

            sh40.getElementById("btn-reset-all").onclick();
            assert.strictEqual(extrasResetCalls.length, 2);
            assert.strictEqual(extrasResetCalls[1].preserveLang, false, "Full reset restores default RU language across modules");
            assert.strictEqual(api40.getState().lang, "ru");
            assert.strictEqual(api40.getState().themeMode, "dark");

            // G) extrasPlugin mergeExtrasConfig({ _reset: true }) replaces/drops stale keys while retaining onboarding flags
            const exPlugin40 = require(path.join(ROOT, "customization/agy/plugins/extrasPlugin.js"));
            const mergedPartialReset = exPlugin40.mergeExtrasConfig(
                { showPlayer: false, sfxEnabled: true, sfxVolume: 0.9, agentPulse: false, onboardingDismissed: true, onboardingAcceptedV2: true, lang: "en" },
                { _reset: true, lang: "en" }
            );
            assert.strictEqual(mergedPartialReset.showPlayer, undefined, "Stale showPlayer override must be wiped on _reset");
            assert.strictEqual(mergedPartialReset.sfxEnabled, undefined, "Stale sfxEnabled override must be wiped on _reset");
            assert.strictEqual(mergedPartialReset.sfxVolume, undefined, "Stale sfxVolume override must be wiped on _reset");
            assert.strictEqual(mergedPartialReset.onboardingDismissed, true, "Widget reset must preserve onboardingDismissed flag");
            assert.strictEqual(mergedPartialReset.onboardingAcceptedV2, true, "Widget reset must preserve onboardingAcceptedV2 flag");
            assert.strictEqual(mergedPartialReset.lang, "en");
            const mergedFullReset = exPlugin40.mergeExtrasConfig(
                { showPlayer: false, sfxEnabled: true, sfxVolume: 0.9, agentPulse: false, onboardingDismissed: true },
                { _reset: true, showPlayer: true, sfxEnabled: false, agentPulse: true, lang: "en" }
            );
            assert.strictEqual(mergedFullReset.showPlayer, true);
            assert.strictEqual(mergedFullReset.sfxEnabled, false);
            assert.strictEqual(mergedFullReset.agentPulse, true);
            assert.strictEqual(mergedFullReset.sfxVolume, undefined, "Previous stale custom volume must not leak across _reset");
            assert.strictEqual(mergedFullReset.onboardingAcceptedV2, true);

            // H) [41/41] Portable Export/Import UI, Zero native title=, Adaptive Accent Tracer & Dev Tools
            const rawHtml41 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/views/settingsModal.html"), "utf8");
            assert(!/\stitle=/.test(rawHtml41), "settingsModal.html must have zero native title= attributes (use data-agy-tip)");

            assert.strictEqual(api40.getState().devModeEnabled, false, "Dev Mode must be OFF by default");
            assert.strictEqual(sh40.getElementById("agy-dev-dock").hidden, true, "Floating Dev Dock must stay hidden when Dev Mode is OFF");
            assert.strictEqual(sh40.getElementById("sec-perf-dev-children").dataset.collapsed, "true", "Dev tools card controls must collapse when OFF");

            const fetchLog41 = [];
            const origFetch41 = sb40.fetch;
            sb40.fetch = (u, opts) => {
                const urlStr = String(u || "");
                fetchLog41.push({ url: urlStr, method: opts?.method || "GET", body: opts?.body || "" });
                if (urlStr.includes("/settings/export-save")) {
                    return Promise.resolve({ json: () => Promise.resolve({ ok: true, fileName: "preset.json", path: "C:/tmp/preset.json" }) });
                }
                if (urlStr.includes("/settings/import")) {
                    return Promise.resolve({
                        json: () => Promise.resolve({
                            ok: true,
                            bundle: {
                                schema: "ave-maria-agy-settings-v1",
                                appearance: { themeMode: "light", panelBlurPx: 12, lang: "en", adaptiveAccent: true, accentRgb: "120, 80, 240" },
                                extras: { showPlayer: false },
                            },
                        }),
                    });
                }
                if (urlStr.includes("/dev/info")) {
                    return Promise.resolve({ json: () => Promise.resolve({ ok: true, devModeEnabled: true, userConfigDir: "C:/patcher/user_config", devDumpsDir: "C:/patcher/dev_dumps" }) });
                }
                if (urlStr.includes("/dev/hot-assets")) {
                    return Promise.resolve({ json: () => Promise.resolve({ ok: true, dir: "C:/patcher/customization/agy/renderer", assets: { tokensCss: ":root{--hot:1;}", settingsCss: ".hot-reload-marker{}", markdownOverrideCss: "" } }) });
                }
                if (urlStr.includes("/dev/dump")) {
                    return Promise.resolve({ json: () => Promise.resolve({ ok: true, fileName: "dom_dump_test.txt", path: "C:/patcher/dev_dumps/dom_dump_test.txt", lines: 42 }) });
                }
                return origFetch41(u, opts);
            };

            // Hotkeys do nothing while Dev Mode is OFF
            for (const fn of winListeners40.get("keydown") || []) {
                fn({ ctrlKey: true, altKey: true, shiftKey: true, code: "KeyD", key: "D", preventDefault() {} });
            }
            await new Promise((r) => setTimeout(r, 15));
            assert.strictEqual(fetchLog41.some((x) => x.url.includes("/dev/dump")), false, "Dev hotkey Ctrl+Alt+Shift+D must be ignored when Dev Mode is OFF");

            // Export / Import buttons in modal header
            await sh40.getElementById("btn-export-settings").onclick();
            assert(fetchLog41.some((x) => x.url.includes("/settings/export-save")), "Header Export button must call /settings/export-save");
            await sh40.getElementById("btn-import-settings").onclick();
            assert(fetchLog41.some((x) => x.url.includes("/settings/import")), "Header Import button must call /settings/import");
            assert.strictEqual(api40.getState().adaptiveRgb, "120, 80, 240", "Import must hydrate imported accentRgb cleanly");
            assert.strictEqual(api40.getState().lang, "en", "Import must apply imported language cleanly");

            // Toggle Dev Mode ON -> Dev Dock reveals + hotkeys + DOM Dump + Hot-Reload + Adaptive Accent Trace
            sh40.getElementById("sw-p-devmode").onclick();
            assert.strictEqual(api40.getState().devModeEnabled, true);
            assert.strictEqual(sh40.getElementById("agy-dev-dock").hidden, false, "Dev Dock must appear when Dev Mode is toggled ON");
            assert.strictEqual(sh40.getElementById("sec-perf-dev-children").dataset.collapsed, "false");

            const dumpText41 = api40.buildSerializedDomDump();
            assert(dumpText41.includes("[ROOT TOKENS & DATASET]") && dumpText41.includes("[ACCENT & FX TRACE]"), "Serialized DOM dump must include tokens and accent trace sections");
            assert(dumpText41.includes("[RAW SHADOW DOM: SETTINGS (#backdrop)]"), "Serialized DOM dump must include raw settings shadow DOM");

            for (const fn of winListeners40.get("keydown") || []) {
                fn({ ctrlKey: true, altKey: true, shiftKey: true, code: "KeyD", key: "D", preventDefault() {} });
                fn({ ctrlKey: true, altKey: true, shiftKey: true, code: "KeyR", key: "R", preventDefault() {} });
            }
            await new Promise((r) => setTimeout(r, 20));
            assert(fetchLog41.some((x) => x.url.includes("/dev/dump") && x.method === "POST"), "Ctrl+Alt+Shift+D must POST /dev/dump when Dev Mode is ON");
            assert(fetchLog41.some((x) => x.url.includes("/dev/hot-assets")), "Ctrl+Alt+Shift+R must fetch /dev/hot-assets when Dev Mode is ON");
            assert(doc40.getElementById("agy-dev-hot-css")?.textContent?.includes("--hot:1"), "Hot-Reload must inject #agy-dev-hot-css into document head");

            // Adaptive accent trace + black-frame guard
            mockSamplePixel40 = [200, 90, 40, 255];
            sh40.getElementById("lbl-bgmode-wp").onclick();
            wpItems40[1].onclick();
            sceneImg40.naturalWidth = 100;
            sceneImg40.naturalHeight = 100;
            sceneImg40.complete = true;
            api40.setState({ adaptiveAccent: true, wallpaperEnabled: true });
            const traceOk = api40.resampleAccent();
            assert.strictEqual(traceOk.reason, "ok_adaptive", "Live image accent resample must record reason=ok_adaptive");
            assert.strictEqual(api40.getAccentTrace().reason, "ok_adaptive");
            assert.notStrictEqual(api40.getState().adaptiveRgb, "96, 165, 250", "Sampled warm orange image must replace default blue accent");

            // Dark-frame video guard -> reason=dark_intro_frame_retry_scheduled (must NOT overwrite sampled accent)
            mockSamplePixel40 = [1, 1, 1, 255];
            wpItems40[0].onclick();
            bgVideo40.videoWidth = 100;
            bgVideo40.videoHeight = 100;
            bgVideo40.readyState = 4;
            const prevRgbBeforeDark = api40.getState().adaptiveRgb;
            const traceDark = api40.resampleAccent();
            assert.strictEqual(traceDark.reason, "dark_intro_frame_retry_scheduled", "Near-black video frame must schedule retry instead of overwriting accent");
            assert.strictEqual(api40.getState().adaptiveRgb, prevRgbBeforeDark);

            // Dominant hue histogram: 90% pink wallpaper + 10% bright orange spark must pick pink, not orange
            mockSampleFillFn40 = (arr, w, h) => {
                const total = w * h;
                const sparkCount = Math.max(1, Math.floor(total * 0.1));
                for (let p = 0; p < total; p++) {
                    const i = p * 4;
                    const px = p < sparkCount ? [255, 120, 0, 255] : [232, 92, 174, 255];
                    arr[i] = px[0]; arr[i + 1] = px[1]; arr[i + 2] = px[2]; arr[i + 3] = px[3];
                }
            };
            sh40.getElementById("lbl-bgmode-wp").onclick();
            wpItems40[1].onclick();
            sceneImg40.naturalWidth = 100;
            sceneImg40.naturalHeight = 100;
            sceneImg40.complete = true;
            const tracePink = api40.resampleAccent();
            assert.strictEqual(tracePink.reason, "ok_adaptive");
            const pinkParts = api40.getState().adaptiveRgb.split(",").map((x) => Number(x.trim()));
            assert(pinkParts[0] > 180 && pinkParts[2] > 130 && pinkParts[2] > pinkParts[1] + 20, `Dominant pink wallpaper with small orange spark must resolve to pink, got ${api40.getState().adaptiveRgb}`);
            mockSampleFillFn40 = null;

            // Boot race: once live wallpaper is sampled before /config returns, stale orange accentRgb in /config must NOT overwrite it
            const pinkRgbSaved = api40.getState().adaptiveRgb;
            assert.strictEqual(api40.getState().wallpaperSampled, true);
            {
                const raceHtmlRoot = makeTreeEl("html");
                const raceHead = makeTreeEl("head");
                const raceBody = makeTreeEl("body");
                raceHtmlRoot.appendChild(raceHead);
                raceHtmlRoot.appendChild(raceBody);
                const raceDoc = {
                    documentElement: raceHtmlRoot, head: raceHead, body: raceBody, hidden: false, visibilityState: "visible",
                    createElement: (t) => {
                        const el = makeTreeEl(t);
                        let _inner = "";
                        Object.defineProperty(el, "innerHTML", {
                            get: () => _inner,
                            set(v) {
                                _inner = String(v || "");
                                el.children.length = 0;
                                if (_inner.includes("<")) hydrateDomFragment(el, _inner);
                            },
                        });
                        el.attachShadow = () => {
                            const sr = makeTreeEl("shadow-root");
                            sr.getElementById = (id) => sr.querySelector("#" + id);
                            el.shadowRoot = sr;
                            return sr;
                        };
                        if (t === "img") {
                            const listeners = new Map();
                            el.addEventListener = (ev, fn) => { listeners.set(ev, fn); };
                            let _src = "";
                            Object.defineProperty(el, "src", {
                                get: () => _src,
                                set(v) {
                                    _src = String(v || "");
                                    el.complete = true;
                                    el.naturalWidth = 100;
                                    el.naturalHeight = 100;
                                    if (listeners.has("load")) setTimeout(() => listeners.get("load")(), 1);
                                },
                            });
                        } else if (t === "canvas") {
                            el.getContext = () => ({
                                drawImage() {}, clearRect() {}, fillRect() {}, setTransform() {},
                                createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
                                putImageData() {},
                                getImageData: (_x, _y, w, h) => {
                                    const arr = new Uint8ClampedArray(w * h * 4);
                                    for (let i = 0; i < arr.length; i += 4) {
                                        arr[i] = 232; arr[i + 1] = 92; arr[i + 2] = 174; arr[i + 3] = 255;
                                    }
                                    return { data: arr };
                                },
                            });
                        }
                        return el;
                    },
                    createTextNode: (txt) => ({ nodeType: 3, textContent: String(txt || "") }),
                    getElementById: (id) => raceHtmlRoot.querySelector("#" + id),
                    querySelector: (s) => raceHtmlRoot.querySelector(s),
                    querySelectorAll: (s) => raceHtmlRoot.querySelectorAll(s),
                    addEventListener() {}, removeEventListener() {},
                };
                const bootRaceSb = {
                    document: raceDoc,
                    localStorage: { getItem: () => null, setItem() {} },
                    getComputedStyle: () => ({ getPropertyValue: () => "" }),
                    fetch: (u) => {
                        const s = String(u || "");
                        if (s.includes("/config")) {
                            return new Promise((resolve) => setTimeout(() => resolve({ ok: true, json: () => Promise.resolve({ bgMode: "wallpaper", adaptiveAccent: true, accentRgb: "255, 130, 30", currentId: "wp_pink" }) }), 85));
                        }
                        if (s.includes("/list")) {
                            return Promise.resolve({ ok: true, json: () => Promise.resolve({ videos: [{ id: "wp_pink", index: 0, kind: "image", name: "Pink" }] }) });
                        }
                        return Promise.resolve({ ok: true, json: () => Promise.resolve({ fonts: [], accounts: [] }) });
                    },
                    EventSource: function () { return { addEventListener() {}, close() {} }; },
                    MutationObserver: function () { return { observe() {}, disconnect() {} }; },
                    matchMedia: () => ({ matches: false, addEventListener() {} }),
                    addEventListener() {},
                    removeEventListener() {},
                    dispatchEvent() {},
                    CustomEvent: function (t, o) { this.type = t; this.detail = o && o.detail; },
                    requestAnimationFrame: () => 1,
                    cancelAnimationFrame() {},
                    setTimeout, clearTimeout, setInterval: () => 1, clearInterval() {},
                    Date, Math, Number, String, Boolean, Array, Object, Set, Map, JSON, Promise, RegExp, encodeURIComponent, console,
                };
                bootRaceSb.window = bootRaceSb;
                bootRaceSb.self = bootRaceSb;
                bootRaceSb.globalThis = bootRaceSb;
                const prevCfgRace = wp.BASE_THEME;
                const injectedRace = wp.buildInjectedJs("default", prevCfgRace, 40124, "tok_race")
                    .replace('"initialMedia":null', '"initialMedia":{"id":"wp_pink","index":0,"kind":"image","src":"http://127.0.0.1:40124/stream/0?t=tok_race"}');
                vm.runInNewContext(injectedRace, bootRaceSb, { filename: "bootRace.accent.test.js" });
                await new Promise((r) => setTimeout(r, 130));
                const raceAcc = bootRaceSb.window.__agyThemeApi.getState().adaptiveRgb;
                const raceParts = String(raceAcc || "").split(",").map((x) => Number(x.trim()));
                assert(raceParts[0] > 180 && raceParts[2] > 130 && raceParts[2] > raceParts[1] + 20, `Delayed boot /config with stale orange accent must NOT overwrite live sampled pink accent (${raceAcc})`);
                assert.strictEqual(api40.getState().adaptiveRgb, pinkRgbSaved);
            }

            // Black-pixel normalization & built-in/composer font selector regressions
            const contrastMod41 = require(path.join(ROOT, "customization/agy/core/colorContrast.js"));
            assert.deepStrictEqual(contrastMod41.normalizeAdaptiveAccent([0, 0, 0]), [148, 163, 184], "Pure black RGB must NEVER normalize back to [0, 0, 0]");
            assert.deepStrictEqual(contrastMod41.normalizeAdaptiveAccent([2, 0, 0]), [148, 163, 184], "Near-black RGB noise must normalize to safe neutral slate");

            // P1-18: accent color picker & summary UI must read/render prof.accentHex (not prof.accHex)
            api40.setState({ themeMode: "dark", adaptiveAccent: false, darkCustomAccentHex: "#10b981" });
            const accentBtn40 = sh40.querySelectorAll(".color-btn").find((el) => el.dataset?.target === "accent");
            assert(accentBtn40, "Accent color picker button must exist");
            accentBtn40.onclick();
            assert.strictEqual(sh40.getElementById("cp-hex").value.toLowerCase(), "#10b981", "P1-18: openColorPicker('accent') must populate #cp-hex from prof.accentHex");
            assert.strictEqual(sh40.getElementById("prev-accent").style.background.toLowerCase(), "#10b981", "P1-18: syncColorSummaryUi() must render prof.accentHex on #prev-accent");
            sh40.getElementById("cp-close")?.onclick?.();

            // Select Inter & JetBrains Mono via #cs-font-btn / #cs-font-menu (regression for cssValue vs value bug)
            sh40.getElementById("cs-font-btn").onclick({ stopPropagation() {} });
            assert.strictEqual(sh40.getElementById("cs-font").classList.contains("open"), true, "#cs-font wrapper must receive .open for top stacking order");
            assert.strictEqual(sh40.getElementById("cs-font-menu").classList.contains("open"), true);
            const fontOpts41 = sh40.getElementById("cs-font-menu").children;
            const interOpt41 = fontOpts41.find((o) => o.textContent === "Inter");
            assert(interOpt41, "Inter font option must render in #cs-font-menu");
            interOpt41.onclick();
            assert.strictEqual(api40.getState().uiFontChoice.includes("'Inter'"), true, "Selecting Inter must update state.uiFontChoice from cssValue, not undefined");
            assert.strictEqual(sh40.getElementById("cs-font-lbl").textContent, "Inter");
            assert.strictEqual(sh40.getElementById("cs-font").classList.contains("open"), false);

            // Composer lyrics font dropdown + system fallback
            sh40.getElementById("lbl-w-lm-comp").onclick();
            sh40.getElementById("cs-w-compfont-btn").onclick({ stopPropagation() {} });
            const compOpts41 = sh40.getElementById("cs-w-compfont-menu").children;
            const jbCompOpt41 = compOpts41.find((o) => o.textContent === "JetBrains Mono");
            assert(jbCompOpt41, "JetBrains Mono must render in composer font menu");
            jbCompOpt41.onclick();
            assert(exState40.composerLyricsFont && exState40.composerLyricsFont.includes("JetBrains Mono"), "Composer lyrics font selection must save through extrasPlugin");
            sh40.getElementById("cs-w-compfont-menu").children[0].onclick();
            assert.strictEqual(exState40.composerLyricsFont, "system", "Selecting 'Interface font' must persist canonical 'system'");

            sh40.getElementById("sw-p-devmode").onclick();
            assert.strictEqual(api40.getState().devModeEnabled, false);
            assert.strictEqual(sh40.getElementById("agy-dev-dock").hidden, true, "Turning Dev Mode OFF must hide Dev Dock cleanly");
        }
        }

        // [41/41] Full-UI Proportional Zoom Scaling & Responsive Switch Corner Radius
        {
        console.log("[41/41] Testing proportional full-UI Electron zoom scaling & switch corner radius...");

        // 1. Switch corner radius multipliers (* 0.62 track, * 0.45 knob) across Antigravity & Patcher
        const smCss41 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/settingsModal.css"), "utf8");
        const popCss41 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/modalsAndPopovers.css"), "utf8");
        const patcherCss41 = fs.readFileSync(path.join(ROOT, "patcher/src/styles.css"), "utf8");
        const patcherApp41 = fs.readFileSync(path.join(ROOT, "patcher/src/App.tsx"), "utf8");
        const shellCss41 = fs.readFileSync(path.join(ROOT, "customization/agy/shell/shell.css"), "utf8");

        assert(smCss41.includes("border-radius: calc(var(--agy-radius, 10px) * 0.62);") && smCss41.includes("border-radius: calc(var(--agy-radius, 10px) * 0.45);"), "settingsModal.css .switch track/knob must scale across full 0..18px range");
        assert(/body\[data-agy-theme\]\s+\[role="switch"\]\s*\{[^}]*calc\(var\(--agy-radius(?:,\s*10px)?\)\s*\*\s*0\.62\)\s*!important/.test(popCss41), "modalsAndPopovers.css [role=switch] track must scale cleanly via * 0.62");
        assert(popCss41.includes("calc(var(--agy-radius) * 0.45) !important"), "modalsAndPopovers.css [role=switch] thumb must scale cleanly via * 0.45");
        assert(patcherCss41.includes("calc(var(--switch-radius, var(--radius)) * 0.62)") && patcherCss41.includes("calc(var(--switch-radius, var(--radius)) * 0.45)"), "Patcher styles.css .switch track/knob must scale via --switch-radius");
        assert(patcherApp41.includes("--switch-radius") && patcherApp41.includes("hint.radiusPx"), "Patcher App.tsx must wire --switch-radius from ThemeHint.radiusPx");
        assert(shellCss41.includes("164px"), "shell.css .bar must reserve >=164px right padding for Windows caption buttons at 0.857x scale");

        // 2. Settings modal percentage readout & agy-visual-vars-applied uiScale event detail
        const modalHtml41 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/views/settingsModal.html"), "utf8");
        const modalJs41 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/settingsModal.js"), "utf8");
        assert(modalHtml41.includes('id="v-fsize">14 px') && modalHtml41.includes("100%"), "Settings modal font scale readout must display px and percentage");
        assert(modalJs41.includes("formatFontScaleLabel") && modalJs41.includes('pct + "%"'), "settingsModal.js must display percentage scale");
        assert(modalJs41.includes('"/ui-scale"') && modalJs41.includes("fontScaleDragActive"), "settingsModal.js must push live /ui-scale updates cleanly while dragging");
        const sharedThemeSrc41 = fs.readFileSync(path.join(ROOT, "customization/agy/shell/sharedTheme.js"), "utf8");
        const tabbarSrc41 = fs.readFileSync(path.join(ROOT, "customization/agy/shell/tabbar.js"), "utf8");
        assert(sharedThemeSrc41.includes('setShellVar(rs, "--agy-base-font-size", "14px")'), "shell sharedTheme.js must keep --agy-base-font-size at 14px to avoid double-scaling zoomed shell views");
        assert(tabbarSrc41.includes("Math.max(34, Math.min(56, Math.round(40 * (f / 14))))"), "shell tabbar.js must match tabManager bar height formula cleanly");
        const rtSrc41 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/themeRuntime.js"), "utf8");
        assert(rtSrc41.includes("uiScale: Number(uiScale)") && rtSrc41.includes("--agy-ui-scale"), "themeRuntime.js must emit uiScale event detail and maintain --agy-ui-scale");

        // 3. tabManager.js proportional Electron zoom scaling & relative Ctrl+= user zoom preservation
        const tmPath41 = path.join(ROOT, "customization/agy/services/tabManager.js");
        const createdViews41 = [];
        const wcListeners41 = new Map();
        const winListeners41 = new Map();
        let nextWcId41 = 5000;
        const mainWin41 = {
            destroyed: false,
            getContentSize: () => [1280, 800],
            isDestroyed: () => mainWin41.destroyed,
            isMinimized: () => false,
            isMaximized: () => false,
            isFullScreen: () => false,
            isFocused: () => true,
            on(ev, fn) { if (!winListeners41.has(ev)) winListeners41.set(ev, []); winListeners41.get(ev).push(fn); },
            once(ev, fn) { this.on(ev, fn); },
            off() {},
            setTitle() {}, setBackgroundColor() {}, setMenuBarVisibility() {}, setAutoHideMenuBar() {},
            setMaximizable() {}, setMinimizable() {}, maximize() {}, restore() {},
            getContentBounds: () => ({ x: 0, y: 0, width: 1280, height: 800 }),
            contentView: { children: [], addChildView(v) { this.children.push(v); }, removeChildView() {}, setBounds() {} },
            setBounds() {}, getBounds: () => ({ width: 1280, height: 800 }), show() {}, focus() {},
            close() { mainWin41.destroyed = true; },
            destroy() { mainWin41.destroyed = true; },
        };
        const prevLoad41 = Module._load;
        Module._load = function (request, parent, isMain) {
            if (request === "electron") {
                return {
                    app: { getName: () => "Antigravity", getPath: () => os.tmpdir(), getAppPath: () => ROOT, isPackaged: false, on() {}, once() {}, whenReady: async () => {}, quit() {} },
                    BaseWindow: function () { mainWin41.destroyed = false; return mainWin41; },
                    WebContentsView: function () {
                        const wcId = ++nextWcId41;
                        const evMap = new Map();
                        wcListeners41.set(wcId, evMap);
                        const viewObj = {
                            bounds: null,
                            visible: false,
                            setBounds(b) { this.bounds = b; },
                            setBackgroundColor() {},
                            setVisible(v) { this.visible = Boolean(v); },
                            webContents: {
                                id: wcId,
                                _destroyed: false,
                                _zoomFactor: 1,
                                _zoomLevel: 0,
                                isDestroyed() { return this._destroyed; },
                                destroy() { this._destroyed = true; },
                                on(ev, fn) { if (!evMap.has(ev)) evMap.set(ev, []); evMap.get(ev).push(fn); },
                                once(ev, fn) { this.on(ev, fn); },
                                off() {},
                                setMaxListeners() {},
                                focus() {},
                                getURL: () => "https://127.0.0.1:55500/",
                                loadURL: async () => { for (const fn of (evMap.get("dom-ready") || [])) fn(); },
                                loadFile: async () => { for (const fn of (evMap.get("dom-ready") || [])) fn(); },
                                send() {},
                                executeJavaScript: async () => {},
                                setWindowOpenHandler() {},
                                setZoomFactor(f) { this._zoomFactor = f; this._zoomLevel = Math.log(f) / Math.log(1.2); },
                                getZoomFactor() { return this._zoomFactor; },
                                setZoomLevel(l) { this._zoomLevel = l; this._zoomFactor = Math.pow(1.2, l); },
                                getZoomLevel() { return this._zoomLevel; },
                                session: { setProxy: async () => {}, webRequest: { onHeadersReceived() {}, onBeforeRequest() {} } },
                            },
                        };
                        createdViews41.push(viewObj);
                        return viewObj;
                    },
                    session: {
                        fromPartition: () => ({ setProxy: async () => {}, closeAllConnections: async () => {}, webRequest: { onHeadersReceived() {}, onBeforeRequest() {} } }),
                        defaultSession: { setProxy: async () => {}, closeAllConnections: async () => {} },
                    },
                    nativeTheme: { shouldUseDarkColors: true, themeSource: "dark", on() {} },
                    screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1920, height: 1080 } }) },
                    Menu: { buildFromTemplate: () => ({}), setApplicationMenu() {} },
                };
            }
            return prevLoad41.apply(this, arguments);
        };
        delete require.cache[tmPath41];
        try {
            const tm41 = require(tmPath41);
            let activeHubArgs41 = null;
            let barHForWindow41 = 40;
            tm41.setHostDeps({
                electron: Module._load("electron"),
                constants: { URL_MAIN: "http://127.0.0.1:0", WINDOW_ORIGIN: "https://127.0.0.1", DEFAULT_TITLE: "Antigravity" },
                windowState: { MIN_WINDOW_WIDTH: 800, MIN_WINDOW_HEIGHT: 600, resolveInitialWindowState: () => ({ width: 1280, height: 800 }), trackWindowState() {} },
                utils: {
                    isMacOS: () => false, isWindows: () => true, getLocalHubWindows: () => [], getAllHubWebContents: () => [],
                    getHubCurtainColor: () => "#0c0e14", buildHubCurtainDataUrl: (c) => `data:text/html,${encodeURIComponent(c || "")}`,
                    setActiveHubViewForWindow(win, view, h) { activeHubArgs41 = { win, view, h }; if (view && typeof h === "number") view.setBounds({ x: 0, y: h, width: 1280, height: 800 - h }); },
                    setHubSurfaceTransparent() {},
                    setTabBarHeightForWindow(win, h) { barHForWindow41 = h; },
                    clearActiveHubViewForWindow() {},
                    registerTabHostWindow() {}, registerAccountTabWebContents() {}, registerWindowWebContents() {}, unregisterWindowWebContents() {},
                    setShowQuitConfirmation() {}, buildAppUrl: () => "https://127.0.0.1:55500/", createMenu: () => ({}),
                },
                languageServer: { ensureProfileServer: async () => ({ port: 55500, csrf: "csrf41" }), stopProfileServer: async () => {}, setupLocalCertTrustForSession() {}, setActiveProfileServer() {}, clearActiveProfileServer() {} },
                authBootstrap: { setupAuth: async () => {}, setupAuthForWebContents: async () => {}, buildLsRestartWindowUrl: (u) => u, mintBootstrapTokenForInstance: () => "tok41", redactUrlTokens: (u) => String(u || ""), withBootstrapTokenFragment: (u) => String(u || "") },
                customScheme: { register() {}, registerCustomSchemeHandlersForSession() {} },
                externalUrl: { setup() {}, isSameOrigin: () => true, openExternalSafely() {} },
                debugConsole: { setup() {}, isDebugConsoleEnabled: () => false },
                keybindings: { setup() {}, registerKeybindings() {} },
                previewViewers: { setup() {}, registerPreviewViewer() {} },
                wsl: { setup() {}, getActiveWslDistro: () => null },
                mainActuator: { startMainActuatorClient: async () => {}, stopMainActuatorClient: async () => {} },
                paths: { getUserDataDir: () => os.tmpdir(), isDefaultProfileIsolated: () => false, resolveAccountPaths: () => ({ userDataDir: os.tmpdir(), lsStateDir: os.tmpdir() }) },
                proxyForwarding: { resolveExternalProxy: async () => null },
                wallpaperEngine: { readAppearanceConfig: () => ({ fontSizePx: 14 }), ensureLocalServer() {}, getLocalServerPort: () => 12345, getLocalServerToken: () => "tok41", attachWallpaperCspToSession() {}, injectWallpaperUi() {} },
                wcvBrowserRegistry: { wcvBrowserRegistry: { entries: new Map(), dispose() {} } },
                accounts: { getAccountById: () => ({ id: "default", isolationReady: true, customLabel: "", displayName: "Test" }), loadAccounts: () => [{ id: "default" }], updateRuntimeState() {}, emitAccountsChanged() {}, readTabSessionState: () => ({ openIds: [], activeId: "default" }), saveTabSessionState() {} },
            });

            assert(Math.abs(tm41.resolveUiScaleFactorFromConfig({ fontSizePx: 18 }) - (18 / 14)) < 0.0001);
            assert(Math.abs(tm41.resolveUiScaleFactorFromConfig({ fontSizePx: 12 }) - (12 / 14)) < 0.0001);
            assert.strictEqual(tm41.resolveUiScaleFactorFromConfig({ fontSizePx: 99 }), Math.round((18 / 14) * 10000) / 10000, "Must clamp max fontSizePx=18");
            assert.strictEqual(tm41.resolveUiScaleFactorFromConfig({ fontSizePx: 6 }), Math.round((12 / 14) * 10000) / 10000, "Must clamp min fontSizePx=12");

            await tm41.createMainTabWindow(null, { initialAccountId: "default" });
            await tm41.openOrActivateAccount("default");

            const pickerView41 = createdViews41[1];
            const barView41 = createdViews41[2];
            const tabView41 = createdViews41[3];
            const tabWc41 = tm41.getTabWebContents("default");
            assert(barView41 && pickerView41 && tabView41 && tabWc41, "Expected tabbar, picker, and default tab WebContents");

            tm41.applyUiScaleFromConfig({ fontSizePx: 18 });
            assert.strictEqual(tm41.getTabBarHeight(), 51, "40px tabbar scaled by 18/14 must round to 51px");
            assert.strictEqual(barHForWindow41, 51, "Window tabBarHeight must sync to 51px");
            assert(Math.abs(barView41.webContents.getZoomFactor() - (18 / 14)) < 0.001, "Tabbar WebContents must scale to 18/14");
            assert(Math.abs(pickerView41.webContents.getZoomFactor() - (18 / 14)) < 0.001, "Picker WebContents must scale to 18/14");
            assert(Math.abs(tabWc41.getZoomFactor() - (18 / 14)) < 0.001, "Account tab WebContents must scale to 18/14");
            assert(barView41.bounds && barView41.bounds.height === 51, "Tabbar bounds height must resize to 51px");
            assert(tabView41.bounds && tabView41.bounds.y === 51, "Active tab top offset must match scaled 51px tabbar");

            // Simulate user Ctrl+= on active tab (+1.2x user zoom), then rescale UI to 12px (12/14)
            tabWc41.setZoomFactor((18 / 14) * 1.2);
            for (const fn of (wcListeners41.get(tabWc41.id)?.get("zoom-changed") || [])) fn();
            tm41.applyUiScaleFromConfig({ fontSizePx: 12 });
            assert.strictEqual(tm41.getTabBarHeight(), 34, "40px tabbar scaled by 12/14 must round to 34px");
            assert(Math.abs(barView41.webContents.getZoomFactor() - (12 / 14)) < 0.001);
            assert(Math.abs(tabWc41.getZoomFactor() - ((12 / 14) * 1.2)) < 0.005, "Relative user Ctrl+= zoom must compose multiplicatively with UI scale");

            await tm41.closeAllViewsForQuit();

            // 4. Standalone single-window proportional zoom scaling in windowRegistry.js
            const winReg41 = require(path.join(ROOT, "customization/agy/host/windowRegistry.js"));
            const swWinEvs41 = new Map();
            const swWcEvs41 = new Map();
            const swWin41 = {
                isFocused: () => true,
                isDestroyed: () => false,
                on: (ev, fn) => { if (!swWinEvs41.has(ev)) swWinEvs41.set(ev, []); swWinEvs41.get(ev).push(fn); },
                once: () => {},
                off: () => {},
            };
            const swWc41 = {
                _zoomFactor: 1,
                _zoomLevel: 0,
                isDestroyed: () => false,
                getURL: () => "vscode-file://mock/index.html",
                on: (ev, fn) => { if (!swWcEvs41.has(ev)) swWcEvs41.set(ev, []); swWcEvs41.get(ev).push(fn); },
                off: () => {},
                executeJavaScript: async () => {},
                setZoomFactor(f) { this._zoomFactor = f; this._zoomLevel = Math.log(f) / Math.log(1.2); },
                getZoomFactor() { return this._zoomFactor; },
                setZoomLevel(l) { this._zoomLevel = l; this._zoomFactor = Math.pow(1.2, l); },
                getZoomLevel() { return this._zoomLevel; },
            };
            winReg41.attachSingleWindowInjector(swWin41, swWc41);
            winReg41.applyUiScaleToSingleWindows({ fontSizePx: 18 });
            assert(Math.abs(swWc41.getZoomFactor() - (18 / 14)) < 0.001, "Single-window injector must scale hub WebContents to 18/14");
            swWc41.setZoomFactor((18 / 14) * 1.25);
            for (const fn of (swWcEvs41.get("zoom-changed") || [])) fn();
            winReg41.applyUiScaleToSingleWindows({ fontSizePx: 12 });
            assert(Math.abs(swWc41.getZoomFactor() - ((12 / 14) * 1.25)) < 0.005, "Single-window hub must preserve relative user zoom across UI scale changes");
            for (const fn of (swWcEvs41.get("destroyed") || [])) fn();
            for (const fn of (swWinEvs41.get("closed") || [])) fn();

            // 6. Regression: /ui-scale live preview route & #r-fsize pointer-drag / keyboard scaling
            const os41 = require("os");
            const { EventEmitter: EE41 } = require("events");
            const tmpCfgDir41 = fs.mkdtempSync(path.join(os41.tmpdir(), "agy-uiscale-"));
            const tmpCfgPath41 = path.join(tmpCfgDir41, "agy_appearance.json");
            const prevTmSvc41 = bootstrap.getService("tabManager");
            const prevWrSvc41 = bootstrap.getService("windowRegistry");
            const origGetCfgPath41 = mediaScanner.getAppearanceConfigPath;
            const origReadCfg41 = mediaScanner.readAppearanceConfig;
            mediaScanner.getAppearanceConfigPath = () => tmpCfgPath41;
            mediaScanner.readAppearanceConfig = () => {
                try { return JSON.parse(fs.readFileSync(tmpCfgPath41, "utf8")); } catch { return {}; }
            };
            wp.applyAppearanceConfigObject({ fontSizePx: 14 });
            const tmScaleCalls41 = [];
            const wrScaleCalls41 = [];
            bootstrap.registerService("tabManager", {
                applyUiScaleFromConfig(c) {
                    const s = tm41.resolveUiScaleFactorFromConfig(c);
                    tmScaleCalls41.push({ px: c?.fontSizePx, scale: s });
                    return s;
                },
            });
            bootstrap.registerService("windowRegistry", {
                applyUiScaleToSingleWindows(c) {
                    const s = Math.round((Math.max(12, Math.min(18, Math.round(Number(c?.fontSizePx) || 14))) / 14) * 10000) / 10000;
                    wrScaleCalls41.push({ px: c?.fontSizePx, scale: s });
                    return s;
                },
            });
            try {
                const routeReq41 = new EE41();
                routeReq41.method = "POST";
                let routeStatus41 = 0;
                let routeBody41 = "";
                const routeRes41 = {
                    headersSent: false,
                    writeHead(st) { routeStatus41 = st; },
                    end(b) { routeBody41 = String(b || ""); this.headersSent = true; },
                };
                const handledUi41 = wp.handleUiScaleRoute({ req: routeReq41, res: routeRes41 });
                assert.strictEqual(handledUi41, true);
                routeReq41.emit("data", Buffer.from(JSON.stringify({ fontSizePx: 99 })));
                routeReq41.emit("end");
                await new Promise((r) => setTimeout(r, 15));
                assert.strictEqual(routeStatus41, 200);
                const parsedRoute41 = JSON.parse(routeBody41);
                assert.strictEqual(parsedRoute41.fontSizePx, 18, "/ui-scale must clamp incoming fontSizePx <= 18");
                assert.strictEqual(parsedRoute41.uiScale, 1.2857);
                assert.strictEqual(tmScaleCalls41[tmScaleCalls41.length - 1].px, 18, "/ui-scale must immediately scale tabManager");
                assert.strictEqual(wrScaleCalls41[wrScaleCalls41.length - 1].px, 18, "/ui-scale must immediately scale single-window hub");
                assert.strictEqual(JSON.parse(fs.readFileSync(tmpCfgPath41, "utf8")).fontSizePx, 14, "/ui-scale preview must not write disk config until commit");

                // Releasing back at same disk value (14) after live preview to 18 must still re-sync Electron zoom
                const syncRes41 = wp.applyAppearanceConfigObject({ fontSizePx: 14 });
                assert.strictEqual(syncRes41.unchanged, true);
                assert.strictEqual(tmScaleCalls41[tmScaleCalls41.length - 1].px, 14, "applyAppearanceConfigObject must re-sync tabManager zoom even when unchanged on disk");
                assert.strictEqual(wrScaleCalls41[wrScaleCalls41.length - 1].px, 14, "applyAppearanceConfigObject must re-sync windowRegistry zoom even when unchanged on disk");
            } finally {
                mediaScanner.getAppearanceConfigPath = origGetCfgPath41;
                mediaScanner.readAppearanceConfig = origReadCfg41;
                if (prevTmSvc41) bootstrap.registerService("tabManager", prevTmSvc41);
                if (prevWrSvc41) bootstrap.registerService("windowRegistry", prevWrSvc41);
                fs.rmSync(tmpCfgDir41, { recursive: true, force: true });
            }

            // End-to-end #r-fsize slider drag & oninput/onchange inside real settingsModal.js
            const html41Modal = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/views/settingsModal.html"), "utf8");
            const html41Root = makeTreeEl("html");
            const head41 = makeTreeEl("head");
            const body41 = makeTreeEl("body");
            html41Root.appendChild(head41);
            html41Root.appendChild(body41);
            const doc41 = {
                documentElement: html41Root, head: head41, body: body41, hidden: false, visibilityState: "visible",
                createElement: (t) => {
                    const el = makeTreeEl(t);
                    let _inner = "";
                    Object.defineProperty(el, "innerHTML", {
                        get: () => _inner,
                        set(v) {
                            _inner = String(v || "");
                            el.children.length = 0;
                            if (_inner.includes("<")) hydrateDomFragment(el, _inner);
                        },
                    });
                    el.attachShadow = () => {
                        const sr = makeTreeEl("shadow-root");
                        sr.getElementById = (id) => sr.querySelector("#" + id);
                        el.shadowRoot = sr;
                        return sr;
                    };
                    return el;
                },
                createTextNode: (t) => ({ nodeType: 3, textContent: String(t || "") }),
                getElementById: (id) => html41Root.querySelector("#" + id),
                querySelector: (s) => html41Root.querySelector(s),
                querySelectorAll: (s) => html41Root.querySelectorAll(s),
                addEventListener() {},
            };
            const winListeners41 = new Map();
            const uiScalePosts41 = [];
            const configPosts41 = [];
            const sb41 = {
                document: doc41,
                getComputedStyle: () => ({ backgroundColor: "rgba(0, 0, 0, 0)" }),
                __AGY_EXTRAS_BOOT__: { mediaEnabled: false, contextEnabled: false, accountsEnabled: false, wallpaperEnabled: true },
                __AGY_WP_BOOT__: {
                    port: 41123, apiToken: "tok_41",
                    baseTheme: { accentRgb: "96, 165, 250", darkTint: "12, 14, 20", uiFont: "Segoe UI" },
                    settingsCss: fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/settingsModal.css"), "utf8"),
                    settingsHtml: html41Modal,
                    initialConfig: { wallpaperEnabled: true, lang: "ru", fontSizePx: 18 },
                },
                localStorage: { getItem: () => null, setItem() {} },
                fetch: (u, opts) => {
                    const urlStr = String(u || "");
                    if (urlStr.includes("/ui-scale")) {
                        const body = JSON.parse(String(opts?.body || "{}"));
                        uiScalePosts41.push(body.fontSizePx);
                        return Promise.resolve({ ok: true, json: () => Promise.resolve({ ok: true, fontSizePx: body.fontSizePx }) });
                    }
                    if (urlStr.includes("/config") && opts?.method === "POST") {
                        const body = JSON.parse(String(opts?.body || "{}"));
                        configPosts41.push(body.fontSizePx);
                        return Promise.resolve({ ok: true, json: () => Promise.resolve({ ok: true }) });
                    }
                    if (urlStr.includes("/config")) {
                        return Promise.resolve({ json: () => Promise.resolve({ wallpaperEnabled: true, lang: "ru", fontSizePx: 18 }) });
                    }
                    if (urlStr.includes("/list")) return Promise.resolve({ json: () => Promise.resolve({ videos: [] }) });
                    return Promise.resolve({ json: () => Promise.resolve({ ok: true, fonts: [], accounts: [], items: [] }) });
                },
                EventSource: function () { return { addEventListener() {}, close() {} }; },
                MutationObserver: function () { return { observe() {}, disconnect() {} }; },
                matchMedia: () => ({ matches: false, addEventListener() {} }),
                CustomEvent: function (t, o) { this.type = t; this.detail = o && o.detail; },
                requestAnimationFrame: (fn) => { fn(); return 1; },
                cancelAnimationFrame() {},
                setTimeout, clearTimeout, setInterval: () => 1, clearInterval() {},
                Date, Math, Number, String, Boolean, Array, Object, Set, Map, JSON, Promise, RegExp, encodeURIComponent,
            };
            sb41.window = sb41;
            sb41.self = sb41;
            sb41.globalThis = sb41;
            sb41.addEventListener = (t, fn) => {
                if (!winListeners41.has(t)) winListeners41.set(t, []);
                winListeners41.get(t).push(fn);
            };
            sb41.removeEventListener = (t, fn) => {
                if (!winListeners41.has(t)) return;
                winListeners41.set(t, winListeners41.get(t).filter((x) => x !== fn));
            };
            sb41.dispatchEvent = (ev) => {
                for (const fn of [...(winListeners41.get(ev.type) || [])]) fn(ev);
            };
            vm.runInNewContext(wp.buildInjectedJs("default", wp.BASE_THEME, 41123, "tok_41"), sb41, { filename: "settingsModal.uiscale.drag.test.js" });
            await new Promise((r) => setTimeout(r, 30));
            const api41 = sb41.window.__agyThemeApi;
            api41.ensureModalUiBuilt();
            const sh41 = doc41.getElementById("agy-wp-shadow-host").shadowRoot;
            const rFsize41 = sh41.getElementById("r-fsize");
            const vFsize41 = sh41.getElementById("v-fsize");
            assert.strictEqual(api41.getState().fontSizePx, 18);

            // Simulate keyboard/programmatic oninput at 16 without onchange yet: must immediately scale via /ui-scale
            rFsize41.value = "16";
            rFsize41.oninput({ target: rFsize41 });
            await new Promise((r) => setTimeout(r, 15));
            assert.strictEqual(api41.getState().fontSizePx, 16);
            assert.strictEqual(vFsize41.textContent, "16 px · 114%");
            assert(uiScalePosts41.includes(16), "oninput on #r-fsize must push live /ui-scale update immediately");
            assert.strictEqual(configPosts41.length, 0, "oninput alone must not hammer disk /config");

            // Simulate pointer drag while getBoundingClientRect shifts due to Chromium zoom shrink (must move monotonically without snap-back)
            const trackCssW41 = 415; // track = 415 - 15 = 400 CSS px; at 16/14 scale -> usableDipW ~ 457.14
            rFsize41.getBoundingClientRect = () => {
                const sc = api41.getState().fontSizePx / 14;
                const w = trackCssW41;
                const left = 500 - (w * sc) / 2;
                return { left, top: 100, width: w, height: 15, right: left + w, bottom: 115 };
            };
            uiScalePosts41.length = 0;
            let prevented41 = false;
            const thumbOffset41 = 7.5 + ((16 - 12) / 6) * 400;
            const startRect41 = rFsize41.getBoundingClientRect();
            rFsize41.dispatchEvent({
                type: "pointerdown",
                button: 0,
                isPrimary: true,
                pointerId: 1,
                clientX: startRect41.left + thumbOffset41,
                screenX: 600,
                preventDefault() { prevented41 = true; },
            });
            assert.strictEqual(prevented41, true, "Pointer drag on #r-fsize must lock pointer geometry across zoom changes");
            sb41.dispatchEvent({ type: "pointermove", pointerId: 1, screenX: 448 });
            await new Promise((r) => setTimeout(r, 15));
            assert.strictEqual(api41.getState().fontSizePx, 14, "Dragging thumb left by 1/3 track must step cleanly to 14 px");
            sb41.dispatchEvent({ type: "pointermove", pointerId: 1, screenX: 295 });
            await new Promise((r) => setTimeout(r, 15));
            assert.strictEqual(api41.getState().fontSizePx, 12, "Continuing drag left despite viewport shrink must step smoothly down to 12 px");
            assert.deepStrictEqual(uiScalePosts41, [14, 12], "Pointer drag steps must push monotonic /ui-scale updates without oscillation");
            sb41.dispatchEvent({ type: "pointerup", pointerId: 1 });
            await new Promise((r) => setTimeout(r, 15));
            assert.strictEqual(configPosts41[configPosts41.length - 1], 12, "Releasing pointer after drag must persist final fontSizePx=12 via /config");
        } finally {
            Module._load = prevLoad41;
            delete require.cache[tmPath41];
        }
        }

        // 42. Wave 1: WebGL2 Shaders, .agy-theme.json Export/Import & Quick Presets
        console.log("[42/42] Testing WebGL2 shaders, .agy-theme.json schema & quick presets...");
        {
            const contrastMod = require(path.join(ROOT, "customization/agy/core/colorContrast.js"));
            const msMod = require(path.join(ROOT, "customization/agy/services/mediaScanner.js"));
            const wpMod = require(path.join(ROOT, "customization/agy/plugins/wallpaperPlugin.js"));
            const shellRend = require(path.join(ROOT, "customization/agy/shell/shellRenderer.js"));
            const bootstrapMod = require(path.join(ROOT, "customization/agy/core/bootstrap.js"));
            const pluginHostMod = require(path.join(ROOT, "customization/agy/core/pluginHost.js"));

            assert.strictEqual(contrastMod.SHADER_PRESETS.length, 6, "Must define exactly 6 built-in shader presets");
            for (const eid of ["liquid-chrome", "aurora-mesh", "cyber-grid", "bioluminescent-waves", "obsidian-flow", "starlight-drift"]) {
                assert(contrastMod.SHADER_PRESET_IDS.includes(eid), `Missing shader preset ${eid}`);
                assert(contrastMod.getShaderPresetById(eid).code.includes("void mainImage"), `Preset ${eid} must define mainImage`);
            }
            assert.strictEqual(contrastMod.wrapShadertoyFragment("").ok, false, "Empty GLSL must fail");
            assert.strictEqual(contrastMod.wrapShadertoyFragment("a\0b").ok, false, "Null byte in GLSL must fail");
            assert.strictEqual(contrastMod.wrapShadertoyFragment("x".repeat(32769)).ok, false, "GLSL > 32768 bytes must be rejected");

            // Mock WebGL2 engine test: compile error keeps live program, contextlost pauses, DPR <= 1.5
            let compileFailNext = false;
            const deletedPrograms = [];
            const uniformCalls = {};
            const mockGl = {
                VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3, LINK_STATUS: 4,
                ARRAY_BUFFER: 5, STATIC_DRAW: 6, FLOAT: 7, TRIANGLE_STRIP: 8,
                createBuffer: () => ({ id: "vbo" }),
                bindBuffer() {},
                bufferData() {},
                createShader: (t) => ({ t }),
                shaderSource() {},
                compileShader() {},
                getShaderParameter: () => !compileFailNext,
                getShaderInfoLog: () => "ERROR: 0:22: ';' syntax error",
                deleteShader() {},
                createProgram: () => ({ id: ++mockProgSeq }),
                attachShader() {},
                linkProgram() {},
                getProgramParameter: () => true,
                getProgramInfoLog: () => "",
                deleteProgram: (p) => deletedPrograms.push(p.id),
                getAttribLocation: () => 0,
                getUniformLocation: (_p, n) => n,
                viewport() {},
                useProgram() {},
                enableVertexAttribArray() {},
                vertexAttribPointer() {},
                uniform1f: (loc, v) => { uniformCalls[loc] = v; },
                uniform2f: (loc, x, y) => { uniformCalls[loc] = [x, y]; },
                uniform3f: (loc, r, g, b) => { uniformCalls[loc] = [r, g, b]; },
                drawArrays() {},
            };
            let mockProgSeq = 0;
            const canvasListeners = {};
            const mockCanvas = {
                clientWidth: 1000, clientHeight: 500, width: 0, height: 0,
                getContext: (kind) => (kind === "webgl2" ? mockGl : null),
                addEventListener: (ev, fn) => { canvasListeners[ev] = fn; },
                removeEventListener() {},
            };
            const prevDpr = global.window?.devicePixelRatio;
            const prevWinRaf = global.requestAnimationFrame;
            global.requestAnimationFrame = () => 123;
            const eng = contrastMod.createWebglShaderEngine(mockCanvas, {});
            assert.strictEqual(eng.supported, true);
            const ok1 = eng.compile(contrastMod.SHADER_PRESETS[0].code);
            assert.strictEqual(ok1.ok, true);
            compileFailNext = true;
            const bad = eng.compile("void mainImage(out vec4 c, in vec2 f){ broken }");
            assert.strictEqual(bad.ok, false, "Syntax error must report ok:false");
            assert(bad.line >= 1, "Compile error must map to user line number");
            assert.strictEqual(eng.hasProgram, true, "Failed recompile must NOT drop previous working program");
            eng.setUniformState({ audioBass: 0.8, audioEnergy: 0.6, typingPulse: 0.5, ctxRatio: 0.4, agentBusy: 1.0, reactivity: 1.0, scale: 1.8 });
            eng.setActive(true);
            let renderLayoutReads = 0;
            Object.defineProperty(mockCanvas, "clientWidth", { get() { renderLayoutReads++; return 1920; }, configurable: true });
            Object.defineProperty(mockCanvas, "clientHeight", { get() { renderLayoutReads++; return 1080; }, configurable: true });
            for (let fi = 0; fi < 5; fi++) eng.renderFrame(1500 + fi * 16);
            assert.strictEqual(renderLayoutReads, 0, "renderFrame() must not trigger per-frame clientWidth/clientHeight layout reflow");
            assert(mockCanvas.width <= 1280, "Shader backing buffer must stay <= 1280px for GPU performance");
            assert.strictEqual(uniformCalls.u_scale, 1.8, "u_scale uniform must update inside renderFrame");
            assert.strictEqual(uniformCalls.u_audio_bass, 0.8);
            assert.strictEqual(uniformCalls.u_typing_pulse, 0.5);
            assert.strictEqual(uniformCalls.u_agent_busy, 1.0);
            let preventedLost = false;
            canvasListeners.webglcontextlost?.({ preventDefault() { preventedLost = true; } });
            assert.strictEqual(preventedLost, true, "webglcontextlost must call preventDefault()");
            assert.strictEqual(eng.hasProgram, false, "Context lost clears stale program until restore");
            compileFailNext = false;
            canvasListeners.webglcontextrestored?.();
            assert.strictEqual(eng.hasProgram, true, "webglcontextrestored must recompile active shader cleanly");
            eng.dispose();
            global.requestAnimationFrame = prevWinRaf;

            // mediaScanner sanitizer + .agy-theme.json + quick presets via wallpaperPlugin
            const sCfg = msMod.sanitizeAppearanceConfig({
                bgMode: "shader",
                shaderPresetId: "aurora-mesh",
                shaderSpeed: 99,
                shaderScale: 0.01,
                shaderReactivity: 0.85,
                shaderCustomCode: "a".repeat(32770),
            });
            assert.strictEqual(sCfg.bgMode, "shader");
            assert.strictEqual(sCfg.wallpaperEnabled, true);
            assert.strictEqual(sCfg.shaderPresetId, "aurora-mesh");
            assert.strictEqual(sCfg.shaderSpeed, 3.0, "shaderSpeed must clamp to <= 3.0");
            assert.strictEqual(sCfg.shaderScale, 0.3, "shaderScale must clamp to >= 0.3");
            assert.strictEqual(sCfg.shaderCustomCode, undefined, "shaderCustomCode > 32768 bytes must be discarded");

            const shellHtmlAttr = shellRend.getInitialThemeAttr({
                readAppearanceConfig: () => ({ themeMode: "light", bgMode: "shader" }),
            });
            assert(shellHtmlAttr.includes('data-agy-bg-mode="shader"'), "Shell zero-FOUC attr must emit data-agy-bg-mode=shader");
            assert(shellHtmlAttr.includes('data-agy-plain-bg="0"'), "Shader mode must not set plain-bg=1");
            const pickerHtml42 = fs.readFileSync(path.join(ROOT, "customization/agy/shell/picker.html"), "utf8");
            assert(pickerHtml42.includes('id="bg-shader"'), "picker.html must include <canvas id='bg-shader'>");

            // Regression checks: GLSL modal clickability (pointer-events:auto), shader parallax CSS, Light theme editors & zero native <select>
            const smCss42 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/settingsModal.css"), "utf8");
            const wpCss42 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/wallpaperLayer.css"), "utf8");
            const shellCss42 = fs.readFileSync(path.join(ROOT, "customization/agy/shell/shell.css"), "utf8");
            const pickerJs42 = fs.readFileSync(path.join(ROOT, "customization/agy/shell/picker.js"), "utf8");
            const ctxJs42 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/contextAndSidebar.js"), "utf8");
            const bundlesTabTsx42 = fs.readFileSync(path.join(ROOT, "patcher/src/components/ProfilesBundlesTab.tsx"), "utf8");
            assert(/\.glsl-modal-backdrop\s*\{[^}]*pointer-events:\s*auto/.test(smCss42), ".glsl-modal-backdrop must explicitly set pointer-events: auto over pointer-events:none shadowHost");
            assert(/#agy-shader-canvas\s*\{[^}]*transform:\s*translate3d\(0,\s*0,\s*0\)/.test(wpCss42) && !/#agy-shader-canvas\s*\{[^}]*perspective\(/.test(wpCss42), "#agy-shader-canvas must use lightweight 2D translate3d GPU compositing without heavy 3D perspective");
            assert(/\.bg-layer #bg-shader\s*\{[^}]*--agy-parallax-x/.test(shellCss42), "Picker #bg-shader must receive 3D parallax transform variables");
            assert(ctxJs42.includes('html[data-agy-surface="light"] #agy-vault-modal textarea.vm-ed'), "IDE Vault rule editor must adapt background/text for Light theme");
            assert(shellCss42.includes('html[data-agy-surface="light"] .vault-ed') && shellCss42.includes('html[data-agy-surface="light"] .shell-cselect-menu'), "Picker Vault editor & custom dropdowns must adapt for Light theme");
            for (const [fLabel, fSrc] of [["picker.html", pickerHtml42], ["picker.js", pickerJs42], ["contextAndSidebar.js", ctxJs42], ["ProfilesBundlesTab.tsx", bundlesTabTsx42]]) {
                assert(!fSrc.includes("<select"), `${fLabel} must use frosted custom dropdowns instead of native <select>`);
            }

            // Route tests: /settings/export?kind=theme, /settings/import (theme vs settings), /settings/presets/*
            const tmpThemeRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agy-w1-theme-"));
            const prevEnvCfg42 = process.env.AGY_CONFIG_DIR;
            try {
                process.env.AGY_CONFIG_DIR = tmpThemeRoot;
                fs.writeFileSync(path.join(tmpThemeRoot, "agy_appearance.json"), JSON.stringify({
                    themeMode: "dark",
                    bgMode: "shader",
                    shaderPresetId: "cyber-grid",
                    privacyMode: true,
                    globalShortcutsEnabled: true,
                    devModeEnabled: true,
                    accountStartupMode: "primary",
                    primaryAccountId: "acc_local",
                    stopServerOnTabClose: false,
                    currentId: "local_wp",
                    hiddenIds: ["wp_hidden"],
                }), "utf8");
                pluginHostMod.setModuleStateOverride({ wallpaper: true, media: true, context: true, i18n: true, accounts: true });
                pluginHostMod.initEnabledPlugins(bootstrapMod);

                const callWp = (method, urlPath, payload = null) => new Promise((resolve) => {
                    const { EventEmitter } = require("events");
                    const req = new EventEmitter();
                    req.method = method;
                    req.headers = { host: "127.0.0.1:43210", "content-type": "application/json" };
                    req.destroy = () => {};
                    const res = {
                        status: 0, body: "",
                        writeHead(c) { this.status = c; },
                        end(s = "") { this.body += String(s); resolve(this); },
                    };
                    const handled = bootstrapMod.dispatchHttpRoute(new URL(`http://127.0.0.1:43210${urlPath}`), req, res, { authRole: "tab", authProfile: "default" });
                    assert.strictEqual(handled, true, `Route ${method} ${urlPath} must be handled`);
                    if (payload !== null && method !== "GET") req.emit("data", Buffer.from(JSON.stringify(payload), "utf8"));
                    req.emit("end");
                });

                const tExp = await callWp("GET", "/settings/export?kind=theme");
                assert.strictEqual(tExp.status, 200);
                const tBundle = JSON.parse(tExp.body).bundle;
                assert.strictEqual(tBundle.schema, "ave-maria-agy-theme-v1");
                assert.strictEqual(tBundle.appearance.bgMode, "shader");
                assert.strictEqual(tBundle.appearance.shaderPresetId, "cyber-grid");
                for (const privKey of ["privacyMode", "globalShortcutsEnabled", "devModeEnabled", "accountStartupMode", "primaryAccountId", "stopServerOnTabClose", "currentId", "hiddenIds"]) {
                    assert.strictEqual(tBundle.appearance[privKey], undefined, `.agy-theme.json must exclude ${privKey}`);
                }
                assert.strictEqual(tBundle.extras, undefined, ".agy-theme.json must exclude extras/sfx/onboarding");

                const pSave = await callWp("POST", "/settings/presets/save", { name: "Cyber Night", kind: "theme" });
                assert.strictEqual(pSave.status, 200);
                const savedPresetId = JSON.parse(pSave.body).id;
                assert(savedPresetId && JSON.parse(pSave.body).presets.length >= 1, "Preset must save into user_config/presets");

                // Change local appearance & import theme -> local non-theme flags must survive!
                const tImp = await callWp("POST", "/settings/import", {
                    bundle: {
                        schema: "ave-maria-agy-theme-v1",
                        appearance: { themeMode: "light", bgMode: "solid", privacyMode: false, devModeEnabled: false, primaryAccountId: "hacker" },
                    },
                });
                assert.strictEqual(tImp.status, 200);
                const diskAfter = JSON.parse(fs.readFileSync(path.join(tmpThemeRoot, "agy_appearance.json"), "utf8"));
                assert.strictEqual(diskAfter.themeMode, "light");
                assert.strictEqual(diskAfter.bgMode, "solid");
                assert.strictEqual(diskAfter.privacyMode, true, "Theme import must preserve local privacyMode");
                assert.strictEqual(diskAfter.devModeEnabled, true, "Theme import must preserve local devModeEnabled");
                assert.strictEqual(diskAfter.primaryAccountId, "acc_local", "Theme import must preserve local primaryAccountId");

                const pApply = await callWp("POST", "/settings/presets/apply", { id: savedPresetId });
                assert.strictEqual(pApply.status, 200);
                assert.strictEqual(JSON.parse(fs.readFileSync(path.join(tmpThemeRoot, "agy_appearance.json"), "utf8")).bgMode, "shader");

                const badDel = await callWp("POST", "/settings/presets/delete", { id: "../../etc/passwd" });
                assert.strictEqual(badDel.status, 404, "Path traversal preset delete must fail cleanly");

                const pDel = await callWp("POST", "/settings/presets/delete", { id: savedPresetId });
                assert.strictEqual(pDel.status, 200);
                assert.strictEqual(JSON.parse(pDel.body).presets.length, 0);
            } finally {
                if (prevEnvCfg42 === undefined) delete process.env.AGY_CONFIG_DIR;
                else process.env.AGY_CONFIG_DIR = prevEnvCfg42;
                fs.rmSync(tmpThemeRoot, { recursive: true, force: true });
            }
        }

        // 43. Wave 4: Tauri Update Checker & Offline Profiles/.agy-bundle.zip Manager parity
        console.log("[43/43] Testing Wave 4 Tauri Update Checker & Offline Bundles schema parity...");
        {
            const msMod43 = require(path.join(ROOT, "customization/agy/services/mediaScanner.js"));
            const accStoreMod = require(path.join(ROOT, "customization/agy/services/accountsStore.js"));
            const cargoToml = fs.readFileSync(path.join(ROOT, "patcher/src-tauri/Cargo.toml"), "utf8");
            const bundlesRs = fs.readFileSync(path.join(ROOT, "patcher/src-tauri/src/bundles.rs"), "utf8");
            const patcherRs = fs.readFileSync(path.join(ROOT, "patcher/src-tauri/src/patcher.rs"), "utf8");
            const libRs = fs.readFileSync(path.join(ROOT, "patcher/src-tauri/src/lib.rs"), "utf8");
            const appTsx = fs.readFileSync(path.join(ROOT, "patcher/src/App.tsx"), "utf8");
            const tabTsx = fs.readFileSync(path.join(ROOT, "patcher/src/components/ProfilesBundlesTab.tsx"), "utf8");
            const i18nTs = fs.readFileSync(path.join(ROOT, "patcher/src/i18n.ts"), "utf8");

            assert(cargoToml.includes('zip = { version = "2", default-features = false, features = ["deflate"] }'), "Cargo.toml must configure zip with deflate and default-features = false");
            assert(bundlesRs.includes(`pub const BUNDLE_SCHEMA: &str = "ave-maria-agy-bundle-v1"`), "bundles.rs must define ave-maria-agy-bundle-v1");
            assert(bundlesRs.includes(accStoreMod.VAULT_MANIFEST_SCHEMA), "bundles.rs must match accountsStore VAULT_MANIFEST_SCHEMA");
            assert(bundlesRs.includes(msMod43.THEME_BUNDLE_SCHEMA), "bundles.rs must match mediaScanner THEME_BUNDLE_SCHEMA");
            for (const reqForbidden of ["installation_id", "antigravity_state.pbtxt", "conversations", "brain", "agy_usage_stats.json", ".dpapi"]) {
                assert(bundlesRs.includes(reqForbidden), `bundles.rs must exclude forbidden artifact ${reqForbidden}`);
            }
            for (const ipc of ["check_for_updates", "install_patcher_update", "open_release_url", "get_profiles_overview", "sync_shared_vault_offline", "export_agy_bundle", "inspect_agy_bundle", "import_agy_bundle"]) {
                assert(libRs.includes(ipc), `lib.rs must register Tauri command ${ipc}`);
            }
            assert(patcherRs.includes("loklp42/ave-maria-antigravity-patcher/releases/latest"), "patcher.rs Update Checker must target canonical GitHub releases/latest");
            assert(appTsx.includes("check_for_updates") && appTsx.includes("ProfilesBundlesTab"), "App.tsx must wire Update Checker & ProfilesBundlesTab");
            assert(tabTsx.includes("inspect_agy_bundle") && tabTsx.includes("import_agy_bundle") && tabTsx.includes("export_agy_bundle"), "ProfilesBundlesTab must wire bundle IPCs");
            assert(i18nTs.includes("Профили и перенос") && i18nTs.includes("Profiles & Transfer"), "i18n.ts must localize Profiles & Transfer in RU and EN");
        }

        // 44. v2.36.0 Total Audit Regressions: Dropdowns, Scrollbars, Personalization Open, Shader Delta Timing, Weekly PNG Models & Copy Hygiene
        console.log("[44/44] Testing v2.36.0 audit regressions (4x cselects, scrollbars, openModal resilience, shader delta, PNG models & plain copy)...");
        {
            const settingsCss44 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/settingsModal.css"), "utf8");
            const settingsHtml44 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/views/settingsModal.html"), "utf8");
            const settingsJs44 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/settingsModal.js"), "utf8");
            const ctxJs44 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/contextAndSidebar.js"), "utf8");
            const themeRt44 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/themeRuntime.js"), "utf8");
            const sharedTheme44 = fs.readFileSync(path.join(ROOT, "customization/agy/shell/sharedTheme.js"), "utf8");
            const shellCss44 = fs.readFileSync(path.join(ROOT, "customization/agy/shell/shell.css"), "utf8");
            const pickerJs44 = fs.readFileSync(path.join(ROOT, "customization/agy/shell/picker.js"), "utf8");
            const patcherCss44 = fs.readFileSync(path.join(ROOT, "patcher/src/styles.css"), "utf8");
            const tabTsx44 = fs.readFileSync(path.join(ROOT, "patcher/src/components/ProfilesBundlesTab.tsx"), "utf8");
            const bundlesRs44 = fs.readFileSync(path.join(ROOT, "patcher/src-tauri/src/bundles.rs"), "utf8");
            const libRs44 = fs.readFileSync(path.join(ROOT, "patcher/src-tauri/src/lib.rs"), "utf8");

            // All 4 custom selects must prevent flex item vertical squishing, support flip-up & have thin styled scrollbars
            assert(/\.cselect-opt\s*\{[^}]*flex-shrink:\s*0;[^}]*min-height:\s*30px/.test(settingsCss44), ".cselect-opt must prevent flex vertical squishing");
            assert(/\.vm-cselect-opt\s*\{[^}]*flex-shrink:\s*0;\s*min-height:\s*31px/.test(ctxJs44), ".vm-cselect-opt must prevent flex vertical squishing");
            assert(/\.shell-cselect-opt\s*\{[^}]*flex-shrink:\s*0;\s*min-height:\s*31px/.test(shellCss44), ".shell-cselect-opt must prevent flex vertical squishing");
            assert(/\.tauri-cselect-opt\s*\{[^}]*flex-shrink:\s*0;\s*min-height:\s*30px/.test(patcherCss44), ".tauri-cselect-opt must prevent flex vertical squishing");
            for (const [label, txt, cls] of [
                ["settingsModal.css", settingsCss44, ".cselect-menu.flip-up"],
                ["contextAndSidebar.js", ctxJs44, ".vm-cselect-menu.flip-up"],
                ["shell.css", shellCss44, ".shell-cselect-menu.flip-up"],
                ["patcher/src/styles.css", patcherCss44, ".tauri-cselect-menu.flip-up"],
            ]) {
                assert(txt.includes(cls), `${label} must define ${cls}`);
                assert(txt.includes("scrollbar-width") && txt.includes("::-webkit-scrollbar-thumb"), `${label} must style thin scrollbars`);
            }
            assert(tabTsx44.includes("setFlipUp") && pickerJs44.includes("openShellCselectMenu") && settingsJs44.includes('menu.classList?.toggle("flip-up"'), "All custom select JS/TSX controllers must auto-flip upward near bottom");
            assert(sharedTheme44.includes('"--agy-surface-dropdown"') && /dropdownAlpha[\s\S]{0,200}0\.9[6-9]/.test(themeRt44), "Both sharedTheme and themeRuntime must expose dense >=0.96 --agy-surface-dropdown");

            // Rule editors & GLSL editor must handle Tab/Ctrl+S cleanly and preserve cursor/scroll
            assert(settingsJs44.includes('"#glsl-code-input"') && settingsJs44.includes('e.key === "Tab"'), "GLSL editor must handle Tab indentation cleanly");
            assert(ctxJs44.includes('"#agy-vm-rule-text"') || ctxJs44.includes('"agy-vm-rule-text"'), "IDE Vault rule editor must exist");
            assert(ctxJs44.includes('String(e.key).toLowerCase() === "s"') && pickerJs44.includes('String(e.key).toLowerCase() === "s"'), "Rule editors must support Ctrl+S save");
            assert(ctxJs44.includes("selectionStart") && pickerJs44.includes("selectionStart"), "Rule quick snippets must insert at cursor preserving scrollTop");

            // No developer jargon in user-visible UI strings or Rust user-facing errors
            assert(!settingsHtml44.includes("Shadertoy") && !settingsJs44.includes("Shadertoy"), "settingsModal must not expose Shadertoy jargon");
            assert(!ctxJs44.includes("exact telemetry"), "Context ring must not expose 'exact telemetry' jargon");
            assert(tabTsx44.includes('p.isolationMode === "native"') && tabTsx44.includes('p.isolationMode === "winuser"'), "ProfilesBundlesTab must format isolationMode into human-readable labels");
            assert(!bundlesRs44.includes("zip bomb") && !bundlesRs44.includes("бандл") && !libRs44.includes("бандл"), "User-facing Rust errors must avoid бандл / zip bomb jargon");

            // Shader delta-time integration & scale up to 3.0 (no jump on speed change / unpause)
            {
                const contrastMod44 = require(path.join(ROOT, "customization/agy/core/colorContrast.js"));
                const uCalls44 = {};
                const mockGl44 = {
                    VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3, LINK_STATUS: 4,
                    ARRAY_BUFFER: 5, STATIC_DRAW: 6, FLOAT: 7, TRIANGLE_STRIP: 8,
                    createBuffer: () => ({ id: "v" }), bindBuffer() {}, bufferData() {},
                    createShader: (t) => ({ t }), shaderSource() {}, compileShader() {},
                    getShaderParameter: () => true, getShaderInfoLog: () => "", deleteShader() {},
                    createProgram: () => ({ id: 1 }), attachShader() {}, linkProgram() {},
                    getProgramParameter: () => true, getProgramInfoLog: () => "", deleteProgram() {},
                    getAttribLocation: () => 0, getUniformLocation: (_p, n) => n,
                    viewport() {}, useProgram() {}, enableVertexAttribArray() {}, vertexAttribPointer() {},
                    uniform1f: (loc, v) => { uCalls44[loc] = v; },
                    uniform2f() {}, uniform3f() {}, drawArrays() {},
                };
                const mockCanvas44 = { clientWidth: 800, clientHeight: 450, width: 0, height: 0, getContext: (k) => (k === "webgl2" ? mockGl44 : null), addEventListener() {}, removeEventListener() {} };
                const prevRaf44 = global.requestAnimationFrame;
                global.requestAnimationFrame = () => 1;
                const eng44 = contrastMod44.createWebglShaderEngine(mockCanvas44, {});
                eng44.compile(contrastMod44.SHADER_PRESETS[0].code);
                eng44.setActive(true);
                eng44.setUniformState({ speed: 1.0, scale: 3.0 });
                eng44.renderFrame(1000);
                eng44.renderFrame(1050); // +0.05s at speed 1 => 0.05
                const t1 = uCalls44.u_time;
                eng44.setActive(false); // simulate background tab pause
                eng44.setActive(true);
                eng44.setUniformState({ speed: 3.0, scale: 3.0 });
                eng44.renderFrame(61000); // first frame after resume must reset delta baseline -> no 180s jump!
                eng44.renderFrame(61020); // +0.02s * 3.0 => +0.06
                assert(Math.abs(t1 - 0.05) < 0.005, `Expected u_time ~0.05, got ${t1}`);
                assert(Math.abs(uCalls44.u_time - 0.11) < 0.005, `Shader speed/unpause must integrate smoothly without jump, got ${uCalls44.u_time}`);
                assert.strictEqual(uCalls44.u_scale, 3.0, "Shader scale must allow full 3.0 range");
                eng44.dispose();
                global.requestAnimationFrame = prevRaf44;
            }

            // Compact local DOM mock helper for [44/44]
            const mkEl44 = (tag) => {
                const attrs = {};
                const cls = new Set();
                const el = {
                    tagName: String(tag || "div").toUpperCase(),
                    nodeType: 1,
                    attrs,
                    children: [],
                    parentNode: null,
                    parentElement: null,
                    dataset: {},
                    hidden: false,
                    isConnected: true,
                    files: [],
                    _listeners: {},
                    style: {
                        _p: {},
                        cssText: "",
                        setProperty(k, v) { this._p[k] = String(v); },
                        getPropertyValue(k) { return this._p[k] || ""; },
                    },
                    classList: {
                        add: (...cs) => cs.forEach((c) => cls.add(c)),
                        remove: (...cs) => cs.forEach((c) => cls.delete(c)),
                        toggle: (c, f) => (f === undefined ? (cls.has(c) ? (cls.delete(c), false) : (cls.add(c), true)) : (f ? cls.add(c) : cls.delete(c), Boolean(f))),
                        contains: (c) => cls.has(c),
                    },
                    set id(v) { attrs.id = String(v); },
                    get id() { return attrs.id || ""; },
                    set className(v) { cls.clear(); String(v || "").split(/\s+/).filter(Boolean).forEach((c) => cls.add(c)); },
                    get className() { return Array.from(cls).join(" "); },
                    setAttribute(k, v) { attrs[k] = String(v); if (k.startsWith("data-")) el.dataset[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = String(v); },
                    getAttribute(k) { return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null; },
                    hasAttribute(k) { return Object.prototype.hasOwnProperty.call(attrs, k); },
                    removeAttribute(k) { delete attrs[k]; },
                    appendChild(c) {
                        if (!c) return c;
                        if (c.nodeType === 11 || c.tagName === "#FRAGMENT") {
                            const items = [...(c.children || [])];
                            c.children = [];
                            items.forEach((x) => el.appendChild(x));
                            return c;
                        }
                        c.parentNode = el;
                        c.parentElement = el;
                        el.children.push(c);
                        return c;
                    },
                    replaceChildren(...cs) { el.children = []; cs.forEach((c) => c && typeof c !== "string" && el.appendChild(c)); },
                    append(...cs) { cs.forEach((c) => c && typeof c !== "string" && el.appendChild(c)); },
                    prepend(...cs) { for (let i = cs.length - 1; i >= 0; i--) { const c = cs[i]; if (c && typeof c !== "string") { c.parentNode = el; c.parentElement = el; el.children.unshift(c); } } },
                    insertBefore(c, r) {
                        if (c && (c.nodeType === 11 || c.tagName === "#FRAGMENT")) {
                            const items = [...(c.children || [])];
                            c.children = [];
                            items.forEach((x) => el.insertBefore(x, r));
                            return c;
                        }
                        const idx = el.children.indexOf(r);
                        if (idx >= 0) { c.parentNode = el; c.parentElement = el; el.children.splice(idx, 0, c); } else el.appendChild(c);
                        return c;
                    },
                    get firstChild() { return el.children[0] || null; },
                    remove() { if (el.parentNode?.children) el.parentNode.children = el.parentNode.children.filter((x) => x !== el); },
                    addEventListener(ev, fn) { (el._listeners[ev] ||= []).push(fn); },
                    removeEventListener() {},
                    click() { (el._listeners.click || []).forEach((f) => f({ type: "click", target: el, stopPropagation() {}, preventDefault() {} })); if (typeof el.onclick === "function") el.onclick({ type: "click", target: el, stopPropagation() {}, preventDefault() {} }); },
                    matches(sel) {
                        return String(sel).split(",").some((s) => {
                            const toks = s.trim().split(/\s+/);
                            const leaf = toks[toks.length - 1];
                            if (!leaf) return false;
                            return leaf.startsWith("#") ? el.id === leaf.slice(1)
                                : leaf.startsWith(".") ? cls.has(leaf.slice(1))
                                : leaf === '[role="button"]' ? attrs.role === "button"
                                : leaf.toLowerCase() === el.tagName.toLowerCase();
                        });
                    },
                    closest(sel) {
                        let cur = el;
                        while (cur && cur.nodeType === 1) {
                            if (typeof cur.matches === "function" && cur.matches(sel)) return cur;
                            cur = cur.parentElement;
                        }
                        return null;
                    },
                    contains: (o) => o === el || el.children.some((c) => c.contains && c.contains(o)),
                    getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 32, right: 100, bottom: 32 }),
                    getContext: () => null,
                    attachShadow() {
                        const sr = mkEl44("shadow-root");
                        sr.host = el;
                        sr.getElementById = (id) => sr.querySelector("#" + id);
                        el.shadowRoot = sr;
                        return sr;
                    },
                    set innerHTML(html) {
                        el._inner = String(html || "");
                        el.children = [];
                        const re = /\sid="([^"]+)"/g;
                        let m;
                        while ((m = re.exec(el._inner))) {
                            const child = mkEl44(m[1].includes("inp") || m[1].includes("code") ? "textarea" : "div");
                            child.id = m[1];
                            el.appendChild(child);
                        }
                    },
                    get innerHTML() { return el._inner || ""; },
                    querySelectorAll(sel) {
                        const parts = String(sel).split(",").map((s) => s.trim()).filter(Boolean);
                        const out = [];
                        const walk = (node) => {
                            for (const c of node.children || []) {
                                if (!c || c.nodeType !== 1 || !c.classList) continue;
                                const hit = parts.some((p) => {
                                    const toks = p.split(/\s+/);
                                    const leaf = toks[toks.length - 1];
                                    const matchLeaf = leaf.startsWith("#") ? c.id === leaf.slice(1)
                                        : leaf.startsWith(".") ? c.classList.contains(leaf.slice(1))
                                        : leaf === '[role="button"]' || leaf.includes('[role="button"]') ? c.getAttribute("role") === "button"
                                        : leaf.startsWith("[aria-label") ? Boolean(c.getAttribute("aria-label"))
                                        : leaf.toLowerCase() === String(c.tagName || "").toLowerCase();
                                    return matchLeaf;
                                });
                                if (hit) out.push(c);
                                walk(c);
                            }
                        };
                        walk(el);
                        return out;
                    },
                    querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
                };
                return el;
            };

            // Picker Weekly Summary PNG must render Top Models & Privacy-safe titles
            {
                const fillTextCalls = [];
                const pickerById = new Map();
                const docP = {
                    documentElement: mkEl44("html"),
                    head: mkEl44("head"),
                    body: mkEl44("body"),
                    hidden: false, visibilityState: "visible",
                    getElementById: (id) => {
                        if (!pickerById.has(id)) {
                            const el = mkEl44(id === "bg-shader" || id.includes("canvas") ? "canvas" : "div");
                            el.id = id;
                            pickerById.set(id, el);
                        }
                        return pickerById.get(id);
                    },
                    querySelector: () => null,
                    querySelectorAll: () => [],
                    addEventListener() {}, removeEventListener() {},
                    createElement: (tag) => tag === "canvas" ? ({
                        width: 0, height: 0, style: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
                        setAttribute() {}, getAttribute: () => null, addEventListener() {}, removeEventListener() {},
                        getContext: (k) => k === "2d" ? ({
                            beginPath() {}, moveTo() {}, lineTo() {}, roundRect() {}, rect() {}, arc() {}, fill() {}, stroke() {}, fillRect() {}, clearRect() {}, save() {}, restore() {}, clip() {},
                            measureText: () => ({ width: 50 }),
                            createLinearGradient: () => ({ addColorStop() {} }),
                            createRadialGradient: () => ({ addColorStop() {} }),
                            fillText: (txt) => fillTextCalls.push(String(txt)),
                            fillStyle: "", strokeStyle: "", lineWidth: 1, font: "",
                        }) : null,
                        toDataURL: () => "data:image/png;base64,AAAA",
                    }) : mkEl44(tag),
                };
                docP.documentElement.dataset = { agySurface: "dark", agyPrivacy: "1", agyPrivacyStyle: "mask" };
                const contrastSrc44 = fs.readFileSync(path.join(ROOT, "customization/agy/core/colorContrast.js"), "utf8");
                const sbP = {
                    window: null, document: docP, module: { exports: {} }, exports: {},
                    localStorage: { getItem: () => null, setItem() {} },
                    addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
                    matchMedia: () => ({ matches: true, addEventListener() {} }),
                    getComputedStyle: () => ({ getPropertyValue: () => "" }),
                    CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
                    EventSource: function () { return { addEventListener() {}, close() {} }; },
                    fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) }),
                    requestAnimationFrame: () => 1, cancelAnimationFrame() {},
                    setTimeout, clearTimeout, setInterval: () => 1, clearInterval() {},
                    Math, Number, String, Boolean, Array, Object, Set, Map, JSON, Date, encodeURIComponent, URL, console,
                };
                sbP.window = sbP;
                sbP.window.document = docP;
                const pCtx = vm.createContext(sbP);
                vm.runInContext(contrastSrc44 + "\nObject.assign(window, module.exports);\n" + sharedTheme44 + "\n" + pickerJs44, pCtx);
                sbP.hydrateTheme({ privacyMode: true, privacyHideStyle: "blur" });
                sbP.applySharedThemeVars();
                const shellDdProp = docP.documentElement.style.getPropertyValue("--agy-surface-dropdown");
                const shellDdM = /rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\)/.exec(String(shellDdProp || ""));
                assert(shellDdM && parseFloat(shellDdM[1]) >= 0.96, `sharedTheme --agy-surface-dropdown alpha must be >=0.96, got '${shellDdProp}'`);
                const b64 = sbP.window.__agyPickerApi.renderWeeklySummaryPngBase64({
                    totalActiveMs: 3600000,
                    totalPrompts: 42,
                    activeDays: 3,
                    streakDays: 2,
                    topModel: { model: "Claude 4 Sonnet Ultra Long Name" },
                    daily: [{ date: "2026-11-30", activeMs: 3600000, prompts: 42 }],
                    accounts: [{ id: "acc1", displayName: "Secret Person", email: "secret@example.com", activeMs: 3600000, prompts: 42, sharePct: 100 }],
                    models: [{ model: "Claude 4 Sonnet", count: 42, sharePct: 100 }],
                }, false);
                assert.strictEqual(b64, "data:image/png;base64,AAAA");
                assert(fillTextCalls.includes("Top Models"), "Weekly PNG must render Top Models subheading");
                assert(fillTextCalls.some((t) => t.includes("Claude 4 Sonnet")), "Weekly PNG must render model breakdown rows");
                assert(!fillTextCalls.some((t) => t.includes("secret@example.com") || t.includes("Secret Person")), "Weekly PNG must never leak private account names/emails in Privacy Mode");
            }

            // Personalization sidebar mount with role="button" + TrustedTypes + openModal error resilience
            {
                assert(ctxJs44.includes('[role="button"]') && ctxJs44.includes('window.__agyWallpaperOpenModal'), "Sidebar trigger must detect role=button Settings and fall back to __agyWallpaperOpenModal");
                assert(settingsJs44.includes("setSafeInnerHtml") && settingsJs44.includes("trustedTypes"), "settingsModal must handle TrustedTypes HTML assignment safely");
                const exMod44 = require(path.join(ROOT, "customization/agy/plugins/extrasPlugin.js"));
                const wpMod44 = require(path.join(ROOT, "customization/agy/plugins/wallpaperPlugin.js"));
                const roleDoc = {
                    documentElement: mkEl44("html"),
                    head: mkEl44("head"),
                    body: mkEl44("body"),
                    readyState: "complete",
                    visibilityState: "visible",
                    hidden: false,
                    createElement: (t) => mkEl44(t),
                    getElementById: (id) => roleDoc.documentElement.querySelector("#" + id),
                    querySelector: (s) => roleDoc.documentElement.querySelector(s),
                    querySelectorAll: (s) => roleDoc.documentElement.querySelectorAll(s),
                    addEventListener() {}, removeEventListener() {},
                };
                roleDoc.documentElement.append(roleDoc.head, roleDoc.body);
                const roleSb = mkEl44("aside");
                const roleWrap = mkEl44("div");
                const roleSetBtn = mkEl44("div");
                roleSetBtn.setAttribute("role", "button");
                roleSetBtn.setAttribute("aria-label", "Settings");
                roleWrap.appendChild(roleSetBtn);
                roleSb.appendChild(roleWrap);
                roleDoc.body.appendChild(roleSb);
                const evListeners44 = new Map();
                const win44 = {
                    document: roleDoc, innerWidth: 1280, innerHeight: 800,
                    matchMedia: () => ({ matches: true, addEventListener() {} }),
                    addEventListener: (t, fn) => { if (!evListeners44.has(t)) evListeners44.set(t, []); evListeners44.get(t).push(fn); },
                    removeEventListener() {},
                    dispatchEvent: (ev) => { for (const fn of evListeners44.get(ev.type) || []) fn(ev); },
                    trustedTypes: { createPolicy: (_n, impl) => ({ createHTML: (s) => impl.createHTML(s) }) },
                    CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
                };
                win44.window = win44;
                const rtCtx44 = {
                    window: win44, globalThis: null, document: roleDoc,
                    localStorage: { getItem: () => null, setItem() {} },
                    getComputedStyle: () => ({ getPropertyValue: () => "" }),
                    MutationObserver: function () { return { observe() {}, takeRecords: () => [], disconnect() {} }; },
                    ResizeObserver: function () { return { observe() {}, disconnect() {} }; },
                    EventSource: function () { return { addEventListener() {}, close() {} }; },
                    fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) }),
                    requestAnimationFrame: () => 1, cancelAnimationFrame() {},
                    setTimeout, clearTimeout, setInterval: () => 1, clearInterval() {},
                    CustomEvent: win44.CustomEvent, console, Math, Date, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, Promise, parseInt, parseFloat, isFinite, isNaN, encodeURIComponent, URL,
                };
                rtCtx44.globalThis = rtCtx44;
                const compiledCtx = vm.createContext(rtCtx44);
                vm.runInContext(wpMod44.buildInjectedJs("default", null, 0, ""), compiledCtx);
                vm.runInContext(exMod44.buildExtrasClientJs("default", null, 0, ""), compiledCtx);
                const mountedStyleBtn = roleDoc.getElementById("agy-style-side-btn");
                assert(Boolean(mountedStyleBtn), "#agy-style-side-btn must mount next to div[role=button][aria-label=Settings]");
                const ddProp = roleDoc.documentElement.style.getPropertyValue("--agy-surface-dropdown");
                const ddAlphaM = /rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\)/.exec(String(ddProp || ""));
                assert(ddAlphaM && parseFloat(ddAlphaM[1]) >= 0.96, `Runtime --agy-surface-dropdown alpha must be >= 0.96, got '${ddProp}'`);
                mountedStyleBtn.click();
                const mountedBd = roleDoc.getElementById("agy-wp-shadow-host")?.shadowRoot?.querySelector("#backdrop");
                assert(mountedBd?.classList?.contains("open"), "Clicking #agy-style-side-btn must open Personalization backdrop");
                mountedStyleBtn.click();
                assert(!mountedBd?.classList?.contains("open"), "Clicking #agy-style-side-btn a second time must close Personalization backdrop");

                // Strict TrustedTypes (policy creation throws) + Shader mode boot (no TDZ on previewVideo / fxTabVisible)
                const ttDoc = {
                    documentElement: mkEl44("html"),
                    head: mkEl44("head"),
                    body: mkEl44("body"),
                    readyState: "complete",
                    visibilityState: "visible",
                    hidden: false,
                    createElement: (t) => mkEl44(t),
                    createElementNS: (_ns, t) => mkEl44(t),
                    createDocumentFragment: () => mkEl44("#fragment"),
                    createTextNode: (txt) => ({ nodeType: 3, textContent: String(txt || ""), parentNode: null, parentElement: null }),
                    getElementById: (id) => ttDoc.documentElement.querySelector("#" + id),
                    querySelector: (s) => ttDoc.documentElement.querySelector(s),
                    querySelectorAll: (s) => ttDoc.documentElement.querySelectorAll(s),
                    addEventListener() {}, removeEventListener() {},
                };
                ttDoc.documentElement.append(ttDoc.head, ttDoc.body);
                const ttSb = mkEl44("aside");
                const ttProjHdr = mkEl44("div");
                const ttProjManageBtn = mkEl44("button");
                ttProjManageBtn.setAttribute("aria-label", "Manage Projects");
                ttProjHdr.appendChild(ttProjManageBtn);
                const ttFooter = mkEl44("div");
                const ttSettingsBtn = mkEl44("button");
                ttSettingsBtn.textContent = "Настройки";
                ttFooter.appendChild(ttSettingsBtn);
                ttSb.append(ttProjHdr, ttFooter);
                ttDoc.body.appendChild(ttSb);
                const ttEvents = new Map();
                const ttWin = {
                    document: ttDoc, innerWidth: 1280, innerHeight: 800,
                    matchMedia: () => ({ matches: true, addEventListener() {} }),
                    addEventListener: (t, fn) => { if (!ttEvents.has(t)) ttEvents.set(t, []); ttEvents.get(t).push(fn); },
                    removeEventListener() {},
                    dispatchEvent: (ev) => { for (const fn of ttEvents.get(ev.type) || []) fn(ev); },
                    trustedTypes: { createPolicy: () => { throw new TypeError("Policy disallowed by CSP"); } },
                    CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
                };
                ttWin.window = ttWin;
                const ttCtx = {
                    window: ttWin, globalThis: null, document: ttDoc,
                    localStorage: { getItem: () => null, setItem() {} },
                    getComputedStyle: () => ({ getPropertyValue: () => "" }),
                    MutationObserver: function () { return { observe() {}, takeRecords: () => [], disconnect() {} }; },
                    ResizeObserver: function () { return { observe() {}, disconnect() {} }; },
                    EventSource: function () { return { addEventListener() {}, close() {} }; },
                    fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) }),
                    requestAnimationFrame: () => 1, cancelAnimationFrame() {},
                    setTimeout, clearTimeout, setInterval: () => 1, clearInterval() {},
                    CustomEvent: ttWin.CustomEvent, console, Math, Date, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, Promise, parseInt, parseFloat, isFinite, isNaN, encodeURIComponent, URL,
                };
                ttCtx.globalThis = ttCtx;
                const strictCtx = vm.createContext(ttCtx);
                const wpShaderStrictJs = wpMod44.buildInjectedJs("default", { wallpaperEnabled: true, themeMode: "dark", bgMode: "shader", shaderPresetId: "nebula" }, 0, "");
                vm.runInContext(wpShaderStrictJs, strictCtx);
                vm.runInContext(exMod44.buildExtrasClientJs("default", null, 0, ""), strictCtx);
                const gearSideBtn = ttDoc.getElementById("agy-style-side-btn");
                assert(gearSideBtn, "#agy-style-side-btn must mount next to bottom Настройки button");
                assert.strictEqual(gearSideBtn.parentElement, ttFooter, "#agy-style-side-btn must stay in the bottom footer container, NEVER moved into project header buttons");
                assert.strictEqual(ttProjHdr.children.length, 1, "Manage Projects icon button in upper sidebar must NOT receive injected sidebar buttons");
                gearSideBtn.click();
                const strictBd = ttDoc.getElementById("agy-wp-shadow-host")?.shadowRoot?.querySelector("#backdrop");
                assert(strictBd?.classList?.contains("open"), "Under strict TrustedTypes CSP & shader mode, clicking Personalization must open #backdrop cleanly");

                // Picker stats sharePct NaN/undefined guard + ProfilesBundlesTab optional guards + CSS layer fixes
                const pickerSrcNow = fs.readFileSync(path.join(ROOT, "customization/agy/shell/picker.js"), "utf8");
                assert(!pickerSrcNow.includes("(${a.sharePct}%)"), "Picker stats account breakdown must guard undefined sharePct instead of printing (undefined%)");
                const bundlesTsx = fs.readFileSync(path.join(ROOT, "patcher/src/components/ProfilesBundlesTab.tsx"), "utf8");
                assert(bundlesTsx.includes("overview.sharedCounts?.skills") && bundlesTsx.includes("Array.isArray(overview.presets)"), "ProfilesBundlesTab must safely guard overview subfields");

                const shellCssNow = fs.readFileSync(path.join(ROOT, "customization/agy/shell/shell.css"), "utf8");
                assert(shellCssNow.includes(".header:has(.shell-cselect.open)") && shellCssNow.includes(".card:has(.shell-cselect.open)"), "shell.css must elevate .header and .card stacking contexts when dropdowns open");
                assert(shellCssNow.includes("var(--agy-tb-right-pad, 164px)") && shellCssNow.includes(".vault-priv"), "shell.css must use dynamic --agy-tb-right-pad for .bar and .vault-priv blur styling");
                assert(shellCssNow.includes("::-webkit-scrollbar-button") && !shellCssNow.includes(".vault-body {\n    position: relative;\n    z-index: 1;\n    display: flex;\n    flex-direction: column;\n    gap: 10px;\n    max-height: 60vh;\n    overflow-y: auto;\n    padding: 2px 6px 14px 2px;\n    scrollbar-width: thin;"), "shell.css vault scrollbars must use webkit-scrollbar without thin collision");
                const tabbarSrcNow = fs.readFileSync(path.join(ROOT, "customization/agy/shell/tabbar.js"), "utf8");
                assert(tabbarSrcNow.includes("syncTabbarRightPadding") && tabbarSrcNow.includes("windowControlsOverlay"), "tabbar.js must compute scale-aware right padding for .tb-player");
                const ctxSrcNow = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/contextAndSidebar.js"), "utf8");
                assert(ctxSrcNow.includes("renderIdeVaultAccLabelHtml") && ctxSrcNow.includes(".vm-priv") && ctxSrcNow.includes("scrollbar-width:auto;") && ctxSrcNow.includes("::-webkit-scrollbar-button"), "contextAndSidebar.js must avoid double scrollbars and blur unlabelled PII cleanly");
                assert(pickerSrcNow.includes("renderVaultAccountLabelHtml"), "picker.js must render privacy-consistent account labels cleanly");
                const settingsCssNow = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/settingsModal.css"), "utf8");
                assert(/\.export-kind-seg button\s*\{[^}]*min-height:\s*0/.test(settingsCssNow), "settingsModal.css .export-kind-seg button must reset min-height: 0 so Tema/Full pill never overflows");
            }
        }

        // [45/45] Anti-flicker & freeze optimization regressions (accent restore, loop sample dedup, SSE dedup, hash CSS dedup, browser fast-bail, CSS stabilization)
        {
            console.log("[45/45] Testing anti-flicker & freeze optimization regressions...");
            // A) Bootstrap hash/fragment navigation CSS dedup
            const wpMod45 = require(path.join(ROOT, "customization/agy/plugins/wallpaperPlugin.js"));
            const boot45 = require(path.join(ROOT, "customization/agy/core/bootstrap.js"));
            let cssInjectCount45 = 0;
            let jsInjectCount45 = 0;
            let curHashUrl45 = "http://127.0.0.1:41000/workbench#tab1";
            const fakeWc45 = {
                isDestroyed: () => false,
                getURL: () => curHashUrl45,
                insertCSS: async () => { cssInjectCount45++; },
                executeJavaScript: async () => { jsInjectCount45++; },
            };
            await boot45.injectRendererIntoHub(fakeWc45, "default");
            curHashUrl45 = "http://127.0.0.1:41000/workbench#tab2";
            await boot45.injectRendererIntoHub(fakeWc45, "default");
            assert.strictEqual(cssInjectCount45, 1, "Same-document hash navigation must NOT re-insert identical author CSS");
            assert(jsInjectCount45 >= 2, "JS injector hook continues to run per explicit call");

            // B) Runtime VM: Accent restore after external style wipe + video loop seeked sample dedup + SSE config dedup + browser fast-bail
            const styleMap45 = new Map();
            const observers45 = [];
            const sseHandlers45 = new Map();
            let drawCount45 = 0;
            let bcrScanCount45 = 0;
            const makeEl45 = (tag, opts = {}) => {
                const attrs = new Map(Object.entries(opts.attrs || {}));
                const listeners = new Map();
                const children = [];
                const clsSet = new Set(opts.classes || []);
                const smap = opts.isRoot ? styleMap45 : new Map();
                const el = {
                    nodeType: 1,
                    tagName: String(tag || "div").toUpperCase(),
                    id: attrs.get("id") || opts.id || "",
                    parentElement: null,
                    children,
                    childNodes: children,
                    dataset: {},
                    style: {
                        setProperty(k, v) { smap.set(k, String(v)); },
                        getPropertyValue(k) { return smap.get(k) || ""; },
                        removeProperty(k) { smap.delete(k); },
                        opacity: "", display: "", filter: "",
                    },
                    classList: {
                        add(...c) { c.forEach((x) => clsSet.add(x)); },
                        remove(...c) { c.forEach((x) => clsSet.delete(x)); },
                        toggle(c, f) { const on = f !== undefined ? !!f : !clsSet.has(c); if (on) clsSet.add(c); else clsSet.delete(c); return on; },
                        contains: (c) => clsSet.has(c),
                    },
                    get className() { return Array.from(clsSet).join(" "); },
                    set className(s) { clsSet.clear(); String(s || "").split(/\s+/).filter(Boolean).forEach((x) => clsSet.add(x)); },
                    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
                    setAttribute(k, v) { attrs.set(k, String(v)); if (k === "id") this.id = String(v); },
                    hasAttribute(k) { return attrs.has(k); },
                    removeAttribute(k) { attrs.delete(k); },
                    appendChild(c) { if (c) { c.parentElement = this; children.push(c); } return c; },
                    prepend(c) { if (c) { c.parentElement = this; children.unshift(c); } return c; },
                    append(...cs) { cs.forEach((c) => this.appendChild(c)); },
                    addEventListener(ev, fn) {
                        if (!listeners.has(ev)) listeners.set(ev, []);
                        listeners.get(ev).push(fn);
                    },
                    _emit(ev, payload = {}) {
                        (listeners.get(ev) || []).forEach((fn) => fn(payload));
                    },
                    getBoundingClientRect() {
                        if (opts.trackBcr) bcrScanCount45++;
                        return opts.rect || { left: 0, top: 0, width: 120, height: 28, right: 120, bottom: 28 };
                    },
                    pause() { this.paused = true; },
                    play() { this.paused = false; return Promise.resolve(); },
                    load() {},
                    getContext(kind) {
                        if (kind !== "2d") return null;
                        return {
                            drawImage() { drawCount45++; },
                            getImageData() {
                                const px = new Uint8ClampedArray(24 * 14 * 4);
                                for (let i = 0; i < px.length; i += 4) { px[i] = 220; px[i + 1] = 80; px[i + 2] = 60; px[i + 3] = 255; }
                                return { data: px };
                            },
                        };
                    },
                    matches(sel) {
                        for (const p of String(sel).split(",").map((s) => s.trim())) {
                            if (/^[a-z0-9-]+$/i.test(p) && this.tagName === p.toUpperCase()) return true;
                            if (p.startsWith("#") && this.id === p.slice(1)) return true;
                            if (p.startsWith(".") && clsSet.has(p.slice(1))) return true;
                            const am = /^\[([^=\]]+)(?:="([^"]*)")?\]$/.exec(p);
                            if (am && attrs.has(am[1]) && (am[2] === undefined || attrs.get(am[1]) === am[2])) return true;
                        }
                        return false;
                    },
                    closest(sel) {
                        let cur = this;
                        while (cur) { if (cur.matches && cur.matches(sel)) return cur; cur = cur.parentElement; }
                        return null;
                    },
                    querySelectorAll(sel) {
                        const out = [];
                        const walk = (n) => {
                            for (const ch of n.children || []) {
                                if (ch.matches && ch.matches(sel)) out.push(ch);
                                walk(ch);
                            }
                        };
                        walk(this);
                        return out;
                    },
                    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
                    attachShadow() {
                        const sr = makeEl45("shadow-root");
                        sr.getElementById = (id) => sr.querySelector("#" + id);
                        this.shadowRoot = sr;
                        return sr;
                    },
                };
                return el;
            };

            const html45 = makeEl45("html", { isRoot: true });
            const head45 = makeEl45("head");
            const body45 = makeEl45("body");
            html45.appendChild(head45);
            html45.appendChild(body45);
            // 4 plain IDE inputs without browser chrome
            for (let i = 0; i < 4; i++) {
                const wrap = makeEl45("div", { trackBcr: true });
                wrap.appendChild(makeEl45("input", { attrs: { type: "text" }, trackBcr: true }));
                body45.appendChild(wrap);
            }
            const doc45 = {
                documentElement: html45,
                head: head45,
                body: body45,
                hidden: false,
                visibilityState: "visible",
                getElementById: (id) => html45.querySelector("#" + id),
                querySelector: (s) => html45.querySelector(s),
                querySelectorAll: (s) => html45.querySelectorAll(s),
                createElement: (t) => makeEl45(t),
                createElementNS: (_ns, t) => makeEl45(t),
                addEventListener() {},
                removeEventListener() {},
            };
            const winListeners45 = new Map();
            const win45 = {
                innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1, document: doc45,
                matchMedia: () => ({ matches: false, addEventListener() {} }),
                addEventListener(ev, fn) { if (!winListeners45.has(ev)) winListeners45.set(ev, []); winListeners45.get(ev).push(fn); },
                removeEventListener() {},
                dispatchEvent(ev) { if (ev && ev.type) { for (const fn of winListeners45.get(ev.type) || []) fn(ev); } },
                CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
                getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1", backgroundColor: "rgba(0,0,0,0)", color: "rgb(241,245,249)" }),
            };
            win45.window = win45;
            const cfgObj45 = { themeMode: "dark", bgMode: "wallpaper", wallpaperEnabled: true, adaptiveAccent: false, darkCustomAccentHex: "#10b981", currentId: "vid0", currentIndex: 0 };
            let visualApplyEvents45 = 0;
            let configPosts45 = 0;
            const origDispatch45 = win45.dispatchEvent;
            win45.dispatchEvent = (ev) => {
                if (ev && ev.type === "agy-visual-sync") visualApplyEvents45++;
                return origDispatch45(ev);
            };
            const createdIntervals45 = [];
            const createdTimeouts45 = [];
            const sb45 = {
                console, Math, Date, JSON, Number, String, Boolean, Array, Object, Set, Map, WeakMap, RegExp, Promise, Error,
                parseInt, parseFloat, isNaN, isFinite, encodeURIComponent, decodeURIComponent,
                setTimeout: (fn, ms, ...a) => { const h = setTimeout(fn, ms, ...a); if (h && h.unref) h.unref(); createdTimeouts45.push(h); return h; },
                clearTimeout,
                setInterval: (fn, ms, ...a) => { const h = setInterval(fn, ms, ...a); if (h && h.unref) h.unref(); createdIntervals45.push(h); return h; },
                clearInterval,
                document: doc45, window: win45, self: win45,
                navigator: { userAgent: "Mozilla/5.0" },
                localStorage: { getItem: () => JSON.stringify(cfgObj45), setItem() {} },
                EventSource: function () {
                    return {
                        addEventListener(ev, fn) { sseHandlers45.set(ev, fn); },
                        close() {},
                    };
                },
                MutationObserver: function (cb) {
                    const inst = { cb, targets: [], observe(t) { this.targets.push(t); }, disconnect() {}, takeRecords: () => [] };
                    observers45.push(inst);
                    return inst;
                },
                CustomEvent: win45.CustomEvent,
                __AGY_WP_BOOT__: {
                    port: 41001,
                    apiToken: "tok_45",
                    baseTheme: { accentRgb: "96, 165, 250", tintRgb: "12, 14, 20", uiFont: "Segoe UI", monoFont: "Consolas", fontSize: "14px" },
                    initialConfig: cfgObj45,
                    initialMedia: { id: "vid0", index: 0, kind: "video", src: "http://127.0.0.1:41001/stream/0?t=tok_45" },
                    markdownOverrideCss: "", settingsCss: "", settingsHtml: "<div></div>",
                },
                fetch: async (url, opts) => {
                    if (String(url).includes("/list")) return { ok: true, json: async () => ({ videos: [{ id: "vid0", index: 0, kind: "video", name: "vid0" }, { id: "vid1", index: 1, kind: "video", name: "vid1" }] }) };
                    if (String(url).includes("/config")) {
                        if (opts && String(opts.method || "").toUpperCase() === "POST") {
                            configPosts45++;
                            return { ok: true, json: async () => ({ ok: true }) };
                        }
                        return { ok: true, json: async () => cfgObj45 };
                    }
                    return { ok: true, json: async () => ({}) };
                },
            };
            sb45.globalThis = sb45;
            vm.runInNewContext(wpMod45.buildInjectedJs("default", wpMod45.BASE_THEME, 41001, "tok_45"), sb45, { filename: "wallpaperEngine.test45.js" });
            await new Promise((r) => setImmediate(r));

            // 1) Verify initial custom accent & restore after external html.style wipe
            assert.strictEqual(styleMap45.get("--agy-accent-rgb"), "16, 185, 129");
            styleMap45.delete("--agy-accent-rgb");
            styleMap45.delete("--primary");
            const bodyObs45 = observers45.find((o) => o.targets.includes(html45));
            assert(bodyObs45, "bodyThemeObserver must observe documentElement style attribute");
            bodyObs45.cb([{ type: "attributes", attributeName: "style", target: html45 }]);
            assert.strictEqual(styleMap45.get("--agy-accent-rgb"), "16, 185, 129", "External html[style] reset must immediately restore --agy-accent-rgb instead of staying stuck at default blue");
            assert.strictEqual(styleMap45.get("--primary"), "rgb(16, 185, 129)", "External html[style] reset must also restore --primary");

            // 2) Verify syncBrowserUi skips IDE inputs when no browser toolbar/hole exists
            bcrScanCount45 = 0;
            sb45.window.__agyThemeApi.syncBrowserUi(doc45);
            assert.strictEqual(bcrScanCount45, 0, "syncBrowserUi must NOT measure plain IDE inputs when no browser hole or nav toolbar exists");

            // 3) Verify SSE config deduplication skips redundant applyVisualVars cycles
            const configHandler45 = sseHandlers45.get("config");
            assert(typeof configHandler45 === "function", "SSE config listener must be registered");
            sb45.window.__agyLastWpSaveTs = 0;
            const eventsBeforeDup45 = visualApplyEvents45;
            configHandler45({ data: JSON.stringify(cfgObj45) });
            assert.strictEqual(visualApplyEvents45, eventsBeforeDup45, "Duplicate SSE config payload must be skipped without redundant applyVisualVars");

            // 4) Verify video loop seeked events don't re-sample already sampled stream
            const wpLayer45 = doc45.getElementById("agy-wallpaper-layer");
            const bgVid45 = wpLayer45.querySelector("video");
            bgVid45.readyState = 4;
            bgVid45.videoWidth = 1920;
            bgVid45.videoHeight = 1080;
            // Switch to adaptiveAccent mode & ready video
            configHandler45({ data: JSON.stringify({ ...cfgObj45, adaptiveAccent: true, accentRgb: "220, 80, 60" }) });
            const drawsBeforeLoop45 = drawCount45;
            bgVid45._emit("canplay");
            const drawsAfterInitSample45 = drawCount45;
            bgVid45._emit("seeked");
            bgVid45._emit("seeked");
            bgVid45._emit("seeked");
            assert.strictEqual(drawCount45, drawsAfterInitSample45, "Repeated <video loop> seeked events must NOT re-sample the already analyzed stream");
            assert(drawsAfterInitSample45 >= drawsBeforeLoop45);
            sb45.window.__agyThemeApi.resampleAccent();
            assert(drawCount45 > drawsAfterInitSample45, "Explicit resampleAccent() must bypass stream cache (force: true)");

            // 5) Regression: bgVideo.play() AbortError and hidden-tab SSE config must NEVER trigger pickRandom() / POST /config cascade
            configPosts45 = 0;
            let playCalls45 = 0;
            bgVid45.play = () => {
                playCalls45++;
                const err = new Error("The play() request was interrupted by a call to pause()");
                err.name = "AbortError";
                return Promise.reject(err);
            };
            configHandler45({ data: JSON.stringify({ ...cfgObj45, currentId: "vid1", currentIndex: 1 }) });
            await new Promise((r) => setTimeout(r, 20));
            assert.strictEqual(sb45.window.__agyThemeApi.getState().currentId, "vid1", "AbortError on play() must NOT trigger pickRandom() wallpaper bounce");
            assert.strictEqual(configPosts45, 0, "SSE-synced wallpaper load with AbortError must NOT POST /config back to server");
            playCalls45 = 0;
            win45.dispatchEvent(new win45.CustomEvent("agy-tab-visibility", { detail: { visible: false } }));
            configHandler45({ data: JSON.stringify({ ...cfgObj45, currentId: "vid0", currentIndex: 0 }) });
            await new Promise((r) => setTimeout(r, 20));
            assert.strictEqual(playCalls45, 0, "Hidden background tab must NOT call bgVideo.play() on SSE wallpaper switch");

            // 6) Regression: codeSyntaxObserver pauses while tab is hidden (no wasted style/DOM scans in background WebContentsViews)
            const bodyObsSyn45 = observers45.find((o) => o.targets.includes(body45));
            assert(bodyObsSyn45, "codeSyntaxObserver must observe document.body");
            bcrScanCount45 = 0;
            const hiddenNode45 = makeEl45("div", { trackBcr: true });
            body45.appendChild(hiddenNode45);
            bodyObsSyn45.cb([{ type: "childList", target: body45, addedNodes: [hiddenNode45], removedNodes: [] }]);
            await new Promise((r) => setTimeout(r, 75));
            assert.strictEqual(bcrScanCount45, 0, "codeSyntaxObserver must skip DOM scans while tab is hidden");
            win45.dispatchEvent(new win45.CustomEvent("agy-tab-visibility", { detail: { visible: true } }));

            // C) Verify CSS anti-flicker guarantees in modalsAndPopovers.css & ideSurfaces.css
            const popCss45 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/modalsAndPopovers.css"), "utf8");
            const surfCss45 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/ideSurfaces.css"), "utf8");
            assert(popCss45.includes('[data-slot="tooltip-content"], [hidden], [aria-hidden="true"], [data-closed]'), "modalsAndPopovers.css nested-host :has() must exclude transient tooltips and hidden/closed popups");
            assert(!/not\(:has\(:where\([^)]*\[data-slot\*="content"\]/.test(popCss45), "modalsAndPopovers.css nested-host :has() exclusion must not match generic [data-slot*='content']");
            assert(!surfCss45.includes("filter: blur(0.6px)"), "Agent Pulse ::after must not apply blur(0.6px) filter over mask-composite edge");
            assert(surfCss45.includes("[data-main-content-body] :is(.code-block, .prose pre, pre, pre > .rounded-xl.border)") && surfCss45.includes("backdrop-filter: none !important;"), "Chat streaming code blocks must skip stacked GPU backdrop-filter");
            createdTimeouts45.forEach((h) => clearTimeout(h));
            createdIntervals45.forEach((h) => clearInterval(h));
        }

        // [46/46] Deep audit regressions: reload CSS re-injection, single custom shader compile, lazy settings /accounts/list, surfaceTagger style cache
        {
            console.log("[46/46] Testing deep audit regressions (reload CSS, single shader compile, lazy accounts tab, surfaceTagger style cache)...");
            // A) Full reload / crash recovery invalidates _injectedCssByWc while same-doc hash keeps dedup
            const wpMod46 = require(path.join(ROOT, "customization/agy/plugins/wallpaperPlugin.js"));
            const boot46 = require(path.join(ROOT, "customization/agy/core/bootstrap.js"));
            assert.strictEqual(typeof wpMod46.buildInjectedCss, "function");
            let cssInjectCount46 = 0;
            const wcEv46 = new EventEmitter();
            const fakeWc46 = {
                isDestroyed: () => false,
                getURL: () => "http://127.0.0.1:41000/workbench",
                on: (ev, fn) => wcEv46.on(ev, fn),
                insertCSS: async () => { cssInjectCount46++; },
                executeJavaScript: async () => {},
            };
            await boot46.injectRendererIntoHub(fakeWc46, "default");
            assert.strictEqual(cssInjectCount46, 1, "Initial load injects author CSS");

            wcEv46.emit("did-start-navigation", { isMainFrame: true, isSameDocument: true });
            await boot46.injectRendererIntoHub(fakeWc46, "default");
            assert.strictEqual(cssInjectCount46, 1, "Same-document navigation keeps CSS deduped");

            wcEv46.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false });
            await boot46.injectRendererIntoHub(fakeWc46, "default");
            assert.strictEqual(cssInjectCount46, 2, "Full reload (isSameDocument=false) must clear cached CSS visit and re-insert CSS");

            wcEv46.emit("render-process-gone");
            await boot46.injectRendererIntoHub(fakeWc46, "default");
            assert.strictEqual(cssInjectCount46, 3, "Renderer crash recovery must re-insert author CSS");

            // B) Custom shader compiles ONCE (no key format mismatch double compile) + SSE accounts lazy fetch + surfaceTagger style cache
            const wpPlugin46 = require(path.join(ROOT, "customization/agy/plugins/wallpaperPlugin.js"));
            const sseHandlers46 = new Map();
            let accountsFetchCount46 = 0;
            let shaderCompileCalls46 = 0;
            const mkEl46 = (tag, opts = {}) => {
                const attrs = new Map(Object.entries(opts.attrs || {}));
                const smap = new Map();
                const clsSet = new Set(opts.classes || []);
                const ch = [];
                return {
                    nodeType: 1,
                    tagName: String(tag || "div").toUpperCase(),
                    id: opts.id || attrs.get("id") || "",
                    parentElement: null,
                    children: ch,
                    childNodes: ch,
                    dataset: {},
                    isConnected: true,
                    hidden: false,
                    className: (opts.classes || []).join(" "),
                    style: {
                        setProperty(k, v) { smap.set(k, String(v)); },
                        getPropertyValue(k) { return smap.get(k) || ""; },
                        removeProperty(k) { smap.delete(k); },
                        display: "", opacity: "", visibility: "",
                    },
                    classList: {
                        add(...c) { c.forEach((x) => clsSet.add(x)); },
                        remove(...c) { c.forEach((x) => clsSet.delete(x)); },
                        toggle(c, f) { const on = f !== undefined ? !!f : !clsSet.has(c); if (on) clsSet.add(c); else clsSet.delete(c); return on; },
                        contains: (c) => clsSet.has(c),
                    },
                    setAttribute(k, v) { attrs.set(k, String(v)); },
                    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
                    removeAttribute(k) { attrs.delete(k); },
                    hasAttribute(k) { return attrs.has(k); },
                    appendChild(c) { if (c && typeof c === "object") { c.parentElement = this; ch.push(c); } return c; },
                    prepend(c) { if (c && typeof c === "object") { c.parentElement = this; ch.unshift(c); } },
                    append(...ns) { for (const c of ns) this.appendChild(c); },
                    getContext: String(tag || "").toLowerCase() === "canvas" ? ((kind) => {
                        if (kind === "webgl2") {
                            return {
                                VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3, LINK_STATUS: 4,
                                ARRAY_BUFFER: 5, STATIC_DRAW: 6, FLOAT: 7, TRIANGLE_STRIP: 8,
                                createBuffer: () => ({}), bindBuffer() {}, bufferData() {},
                                createShader: () => ({}), shaderSource() {}, compileShader() {},
                                getShaderParameter: () => true, getShaderInfoLog: () => "",
                                createProgram: () => ({}), attachShader() {},
                                linkProgram() { shaderCompileCalls46++; },
                                getProgramParameter: () => true, getProgramInfoLog: () => "",
                                deleteShader() {}, deleteProgram() {},
                                getAttribLocation: () => 0, getUniformLocation: () => ({}),
                                useProgram() {}, viewport() {}, enableVertexAttribArray() {}, vertexAttribPointer() {},
                                uniform1f() {}, uniform2f() {}, uniform3f() {}, uniform3fv() {}, drawArrays() {},
                            };
                        }
                        return { clearRect() {}, setTransform() {}, drawImage() {}, getImageData: () => ({ data: new Uint8ClampedArray(24 * 14 * 4) }) };
                    }) : undefined,
                    matches: () => false,
                    closest: () => null,
                    querySelector: () => null,
                    querySelectorAll: () => [],
                    addEventListener() {},
                    attachShadow() {
                        const sr = {
                            appendChild() {}, append() {}, addEventListener() {},
                            querySelectorAll: () => [], querySelector: () => null,
                            getElementById: () => null,
                        };
                        this.shadowRoot = sr;
                        return sr;
                    },
                };
            };
            const html46 = mkEl46("html");
            const body46 = mkEl46("body");
            const doc46 = {
                documentElement: html46,
                head: mkEl46("head"),
                body: body46,
                hidden: false,
                visibilityState: "visible",
                createElement: (t) => mkEl46(t),
                getElementById: () => null,
                querySelector: () => null,
                querySelectorAll: () => [],
                addEventListener() {},
            };
            const timers46 = [];
            const intervals46 = [];
            const sb46 = {
                window: {
                    document: doc46,
                    innerWidth: 1280,
                    innerHeight: 800,
                    __AGY_EXTRAS_ENABLED__: true,
                    __AgyContrast: {
                        ...require(path.join(ROOT, "customization/agy/core/colorContrast.js")),
                        createWebglShaderEngine: () => ({
                            hasProgram: false,
                            supported: true,
                            compile() { shaderCompileCalls46++; this.hasProgram = true; return { ok: true }; },
                            setUniformState() {},
                            setActive() {},
                            renderFrame() {},
                            dispose() {},
                        }),
                    },
                    addEventListener() {},
                    removeEventListener() {},
                    dispatchEvent() {},
                    CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
                    matchMedia: () => ({ matches: true, addEventListener() {} }),
                },
                CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
                document: doc46,
                localStorage: { getItem: () => null, setItem() {} },
                EventSource: class {
                    addEventListener(ev, fn) { sseHandlers46.set(ev, fn); }
                    close() {}
                },
                fetch: (url) => {
                    const u = String(url);
                    if (u.includes("/accounts/list")) {
                        accountsFetchCount46++;
                        return Promise.resolve({ json: () => Promise.resolve({ accounts: [{ id: "default", displayName: "D" }] }) });
                    }
                    if (u.includes("/config")) return Promise.resolve({ json: () => Promise.resolve({ bgMode: "shader" }) });
                    if (u.includes("/list")) return Promise.resolve({ json: () => Promise.resolve({ videos: [] }) });
                    if (u.includes("/fonts/list")) return Promise.resolve({ json: () => Promise.resolve({ fonts: [] }) });
                    return Promise.resolve({ json: () => Promise.resolve({}) });
                },
                MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } },
                ResizeObserver: class { observe() {} disconnect() {} },
                getComputedStyle: () => ({ getPropertyValue: () => "", display: "block", visibility: "visible", position: "static", zIndex: "auto", backgroundColor: "transparent" }),
                requestAnimationFrame: () => 1,
                cancelAnimationFrame() {},
                setTimeout: (fn, ms) => { const h = setTimeout(fn, ms); timers46.push(h); return h; },
                clearTimeout,
                setInterval: (fn, ms) => { const h = setInterval(fn, ms); intervals46.push(h); return h; },
                clearInterval,
                Uint8Array, Math, Number, String, Boolean, Array, Object, Set, Map, WeakMap, WeakSet, JSON, Promise, RegExp, Date, Error, encodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
            };
            sb46.window.window = sb46.window;
            sb46.globalThis = sb46.window;
            const injJs46 = wpPlugin46.buildInjectedJs("default", { ...wpPlugin46.BASE_THEME, bgMode: "shader" }, 41001, "tok46");
            vm.runInNewContext(injJs46, sb46, { filename: "wallpaperEngine.audit46.test.js" });
            await new Promise((r) => setImmediate(r));
            await new Promise((r) => setImmediate(r));

            const compilesBefore46 = shaderCompileCalls46;
            const compRes46 = sb46.window.__agyThemeApi.compileShaderCode("void mainImage(out vec4 O, in vec2 U) { O = vec4(1.0); }");
            assert.strictEqual(compRes46.ok, true);
            assert.strictEqual(shaderCompileCalls46 - compilesBefore46, 1, "compileShaderCode -> syncShaderRuntime must compile custom GLSL shader exactly ONCE");

            const fetchesBeforeSse46 = accountsFetchCount46;
            const accSse46 = sseHandlers46.get("accounts");
            assert(typeof accSse46 === "function", "settingsModal must subscribe to accounts SSE");
            accSse46({ data: JSON.stringify({ accounts: [{ id: "default", displayName: "Updated" }] }) });
            accSse46({ data: "{}" });
            assert.strictEqual(accountsFetchCount46, fetchesBeforeSse46, "Background SSE accounts events must NOT trigger /accounts/list HTTP requests while Settings Modal is closed");

            timers46.forEach((h) => clearTimeout(h));
            intervals46.forEach((h) => clearInterval(h));

            // P1-09 & P1-22: Workshop zero-byte skip, /stream 404 before writeHead, and UNC isSafeOpenDirectory check
            {
                const ms47 = require(path.join(ROOT, "customization/agy/services/mediaScanner.js"));
                assert.strictEqual(ms47.isSafeOpenDirectory("//attacker/share"), false, "P1-09: UNC forward-slash //host/share must be rejected");
                assert.strictEqual(ms47.isSafeOpenDirectory("\\\\attacker\\share"), false, "P1-09: UNC backslash \\\\host\\share must be rejected");

                const tmp47 = fs.mkdtempSync(path.join(os.tmpdir(), "agy-p109-"));
                const cfgDir47 = path.join(tmp47, "cfg");
                const wsDir47 = path.join(tmp47, "ws");
                const customDir47 = path.join(tmp47, "custom");
                fs.mkdirSync(cfgDir47, { recursive: true });
                fs.mkdirSync(path.join(wsDir47, "empty_img"), { recursive: true });
                fs.mkdirSync(path.join(wsDir47, "empty_pkg"), { recursive: true });
                fs.mkdirSync(path.join(wsDir47, "ok_img"), { recursive: true });
                fs.writeFileSync(path.join(wsDir47, "empty_img", "project.json"), JSON.stringify({ title: "Zero Img" }));
                fs.writeFileSync(path.join(wsDir47, "empty_img", "wallpaper.png"), Buffer.alloc(0));
                fs.writeFileSync(path.join(wsDir47, "empty_pkg", "project.json"), JSON.stringify({ title: "Zero Pkg" }));
                fs.writeFileSync(path.join(wsDir47, "empty_pkg", "scene.pkg"), Buffer.alloc(0));
                fs.writeFileSync(path.join(wsDir47, "ok_img", "project.json"), JSON.stringify({ title: "Valid Img" }));
                const pngHdr47 = Buffer.from("89504e470d0a1a0a0000000d4948445200000780000004380806000000", "hex");
                fs.writeFileSync(path.join(wsDir47, "ok_img", "wallpaper.png"), pngHdr47);

                const paths47 = require(path.join(ROOT, "customization/agy/core/paths.js"));
                const prevCfg47 = process.env.AGY_CONFIG_DIR;
                const prevCustom47 = process.env.AGY_WALLPAPERS_DIR;
                process.env.AGY_CONFIG_DIR = cfgDir47;
                process.env.AGY_WALLPAPERS_DIR = customDir47;
                paths47.invalidatePathsCaches();
                ms47.invalidateAppearanceConfigCache();
                try {
                    fs.writeFileSync(path.join(cfgDir47, "wallpaper_config.json"), JSON.stringify({ wallpaperDir: wsDir47 }), "utf8");
                    const items47 = ms47.scanWallpapers(true);
                    assert.strictEqual(items47.length, 1, `P1-09/P1-22: 0-byte workshop items must be skipped (got ${items47.length})`);
                    assert.strictEqual(items47[0].folder, "ok_img");

                    // P1-22: truncate cached file to 0 bytes -> handleStreamRoute returns 404 without streaming Range 206/200
                    items47[0].size = 0;
                    let headStatus47 = 0;
                    const res47 = {
                        writeHead(code) { headStatus47 = code; },
                        end() {},
                    };
                    wpPlugin46.handleStreamRoute({
                        reqUrl: new URL("http://127.0.0.1/stream/0"),
                        req: { headers: {} },
                        res: res47,
                    });
                    assert.strictEqual(headStatus47, 404, "P1-22: handleStreamRoute must return 404 when item.size <= 0");
                } finally {
                    ms47.invalidateAppearanceConfigCache();
                    if (prevCfg47 === undefined) delete process.env.AGY_CONFIG_DIR;
                    else process.env.AGY_CONFIG_DIR = prevCfg47;
                    if (prevCustom47 === undefined) delete process.env.AGY_WALLPAPERS_DIR;
                    else process.env.AGY_WALLPAPERS_DIR = prevCustom47;
                    paths47.invalidatePathsCaches();
                    fs.rmSync(tmp47, { recursive: true, force: true });
                }
            }

            // Perf regressions: GPU opacity agyAgentRimFlow, own-root style takeRecords, and chat code block isolation
            {
                const surfCssPerf = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/ideSurfaces.css"), "utf8");
                const rimBlockMatch = /@keyframes\s+agyAgentRimFlow\s*\{[\s\S]*?\}/.exec(surfCssPerf);
                assert(rimBlockMatch, "agyAgentRimFlow keyframe must exist in ideSurfaces.css");
                assert(!/background-position/.test(rimBlockMatch[0]), "agyAgentRimFlow must animate opacity on GPU instead of main-thread background-position");
                assert(/opacity/.test(rimBlockMatch[0]), "agyAgentRimFlow must animate opacity");

                const wpPerf = require(path.join(ROOT, "customization/agy/plugins/wallpaperPlugin.js"));
                let takeRecCalls = 0;
                let surfaceQueries = 0;
                let syntaxSpanColSet = false;
                const mkPerfEl = (tag, opts = {}) => {
                    const attrs = new Map(Object.entries(opts.attrs || {}));
                    const smap = new Map();
                    const ch = [];
                    const clsSet = new Set(opts.classes || []);
                    const el = {
                        nodeType: 1,
                        tagName: String(tag || "div").toUpperCase(),
                        id: opts.id || "",
                        parentElement: null,
                        children: ch,
                        childNodes: ch,
                        dataset: {},
                        isConnected: true,
                        hidden: false,
                        className: (opts.classes || []).join(" "),
                        style: {
                            setProperty(k, v) { smap.set(k, String(v)); if (k === "color") syntaxSpanColSet = true; },
                            getPropertyValue(k) { return smap.get(k) || ""; },
                            removeProperty(k) { smap.delete(k); },
                            display: "", opacity: "", visibility: "",
                        },
                        classList: {
                            add(...c) { c.forEach((x) => clsSet.add(x)); },
                            remove(...c) { c.forEach((x) => clsSet.delete(x)); },
                            toggle(c, f) { const on = f !== undefined ? !!f : !clsSet.has(c); if (on) clsSet.add(c); else clsSet.delete(c); return on; },
                            contains: (c) => clsSet.has(c),
                        },
                        setAttribute(k, v) { attrs.set(k, String(v)); },
                        getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
                        removeAttribute(k) { attrs.delete(k); },
                        hasAttribute(k) { return attrs.has(k); },
                        appendChild(c) {
                            if (c && typeof c === "object") {
                                if (c.tagName === "FRAGMENT" && Array.isArray(c.children)) {
                                    const moved = c.children.splice(0, c.children.length);
                                    for (const x of moved) { x.parentElement = this; ch.push(x); }
                                    return c;
                                }
                                c.parentElement = this;
                                ch.push(c);
                            }
                            return c;
                        },
                        prepend(c) { if (c && typeof c === "object") { c.parentElement = this; ch.unshift(c); } },
                        append(...ns) { for (const c of ns) this.appendChild(c); },
                        matches(sel) {
                            const parts = sel.split(",").map((s) => s.trim());
                            for (const p of parts) {
                                if (p === ".prose pre" && el.tagName === "PRE" && el.parentElement?.classList?.contains?.("prose")) return true;
                                if (p === ".code-block" && clsSet.has("code-block")) return true;
                                if (p === "[data-main-content-body]" && el.hasAttribute("data-main-content-body")) return true;
                            }
                            return false;
                        },
                        closest(sel) {
                            let cur = el;
                            while (cur && cur.nodeType === 1) {
                                if (cur.matches && cur.matches(sel)) return cur;
                                cur = cur.parentElement;
                            }
                            return null;
                        },
                        querySelector: () => null,
                        querySelectorAll(sel) {
                            if (sel.includes("settings-sidebar") || sel.includes("dialog")) surfaceQueries++;
                            if (el.tagName === "PRE" && sel.includes("span")) return ch.filter((c) => c.tagName === "SPAN");
                            return [];
                        },
                        addEventListener() {},
                        attachShadow() {
                            const sr = { appendChild() {}, append() {}, addEventListener() {}, querySelectorAll: () => [], querySelector: () => null, getElementById: () => null };
                            this.shadowRoot = sr;
                            return sr;
                        },
                    };
                    return el;
                };
                const htmlP = mkPerfEl("html");
                const bodyP = mkPerfEl("body");
                const chatWrapP = mkPerfEl("div", { attrs: { "data-main-content-body": "1" } });
                const proseP = mkPerfEl("div", { classes: ["prose"] });
                chatWrapP.appendChild(proseP);
                bodyP.appendChild(chatWrapP);
                const docP = {
                    documentElement: htmlP,
                    head: mkPerfEl("head"),
                    body: bodyP,
                    hidden: false,
                    visibilityState: "visible",
                    createElement: (t) => mkPerfEl(t),
                    getElementById: () => null,
                    querySelector: () => null,
                    querySelectorAll(sel) {
                        if (sel.includes("settings-sidebar") || sel.includes("role=\"dialog\"")) surfaceQueries++;
                        return [];
                    },
                    addEventListener() {},
                };
                const moListP = [];
                const rafQueueP = [];
                const perfTimers = [];
                const sbP = {
                    window: {
                        document: docP, innerWidth: 1280, innerHeight: 800,
                        __AgyContrast: require(path.join(ROOT, "customization/agy/core/colorContrast.js")),
                        addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
                        CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
                        matchMedia: () => ({ matches: true, addEventListener() {} }),
                    },
                    CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
                    document: docP,
                    localStorage: { getItem: () => null, setItem() {} },
                    EventSource: class { addEventListener() {} close() {} },
                    fetch: () => Promise.resolve({ json: () => Promise.resolve({}) }),
                    MutationObserver: class {
                        constructor(cb) { this.cb = cb; this.targets = []; this.opts = null; moListP.push(this); }
                        observe(tgt, opts) { this.targets.push(tgt); this.opts = opts || null; }
                        disconnect() {}
                        takeRecords() { takeRecCalls++; return []; }
                    },
                    ResizeObserver: class { observe() {} disconnect() {} },
                    getComputedStyle: () => ({ getPropertyValue: () => "", display: "block", visibility: "visible", position: "static", zIndex: "auto", backgroundColor: "transparent" }),
                    requestAnimationFrame: (fn) => { rafQueueP.push(fn); return rafQueueP.length; },
                    cancelAnimationFrame() {},
                    setTimeout: (fn, ms) => { const h = setTimeout(fn, ms); perfTimers.push(h); return h; },
                    clearTimeout, setInterval: () => 1, clearInterval() {},
                    Uint8Array, Math, Number, String, Boolean, Array, Object, Set, Map, WeakMap, WeakSet, JSON, Promise, RegExp, Date, Error, encodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
                };
                sbP.window.window = sbP.window;
                sbP.globalThis = sbP.window;
                vm.runInNewContext(wpPerf.buildInjectedJs("default", wpPerf.BASE_THEME, 41001, "tokP"), sbP, { filename: "wallpaperEngine.perf.test.js" });
                while (rafQueueP.length) { const fn = rafQueueP.shift(); fn(); }
                const takeBeforeApply = takeRecCalls;
                sbP.window.__agyThemeApi.setState({ adaptiveAccent: false, darkCustomAccentHex: "#ef4444", customAccentHex: "#ef4444" });
                sbP.window.__agyThemeApi.applyVisualVars();
                while (rafQueueP.length) { const fn = rafQueueP.shift(); fn(); }
                assert(takeRecCalls > takeBeforeApply, "Own root CSS var writes must drain bodyThemeObserver records via takeRecords()");

                surfaceQueries = 0;
                const preP = mkPerfEl("pre");
                const spanP = mkPerfEl("span");
                spanP.style.setProperty("color", "rgb(15, 20, 25)");
                preP.appendChild(spanP);
                proseP.appendChild(preP);
                syntaxSpanColSet = false;
                const codeObsP = moListP.find((o) => o.targets.length === 1 && o.targets[0] === bodyP && Array.isArray(o.opts?.attributeFilter) && o.opts.attributeFilter.includes("style"));
                assert(codeObsP, "codeSyntaxObserver must observe body with style attributeFilter");
                codeObsP.cb([{ type: "childList", target: proseP, addedNodes: [preP], removedNodes: [] }]);
                while (rafQueueP.length) { const fn = rafQueueP.shift(); fn(); }
                assert.strictEqual(surfaceQueries, 0, "Fenced .prose pre block in chat must NOT trigger full-doc syncPanelSurfaces()");
                assert.strictEqual(syntaxSpanColSet, true, "Fenced .prose pre block in chat must still adapt syntax span contrast");
                perfTimers.forEach((h) => clearTimeout(h));
            }

            // [47/47] UI responsiveness regressions: scoped popover syncPanelSurfaces, single-query cleanup, fast openModal, keyed wp-list & GPU CSS
            {
                console.log("[47/47] Testing UI responsiveness regressions (scoped popovers, active-tab modal open, zero-reflow tips, GPU CSS)...");
                // 1) CSS GPU compositing & zero heavy settings :has() on toggle groups
                const modalsCss47 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/modalsAndPopovers.css"), "utf8");
                const surfCss47 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/ideSurfaces.css"), "utf8");
                const smCss47 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/settingsModal.css"), "utf8");
                const shCss47 = fs.readFileSync(path.join(ROOT, "customization/agy/shell/shell.css"), "utf8");
                assert(modalsCss47.includes('[data-agy-settings-host="1"] :is([data-slot="toggle-group"]'), "modalsAndPopovers.css must target [data-agy-settings-host='1'] instead of repeated descendant :has([data-testid='settings-sidebar'])");
                assert(!/:has\(\[data-testid="settings-sidebar"\]\)\s+:is\(\[data-slot="toggle-group"\]/.test(modalsCss47), "modalsAndPopovers.css must not repeat :has([data-testid='settings-sidebar']) on toggle groups");
                assert(!smCss47.includes(".cselect:has(.cselect-menu.open)"), "settingsModal.css must rely on .cselect.open instead of :has(.cselect-menu.open)");
                const doneKf47 = /@keyframes\s+agyAgentPulseDone\s*\{[\s\S]*?\}/.exec(surfCss47);
                assert(doneKf47 && !/background-position/.test(doneKf47[0]), "ideSurfaces.css agyAgentPulseDone must use GPU transform/opacity instead of background-position");
                assert(!/@keyframes\s+tbEq[ABC]\s*\{[^}]*\bheight\s*:/.test(shCss47), "shell.css equalizer keyframes must animate transform: scaleY instead of height");
                assert(!/@keyframes\s+agyPulseGlow\s*\{[^}]*\bbox-shadow\s*:/.test(shCss47), "shell.css agyPulseGlow must animate GPU opacity/transform instead of box-shadow");

                // 2) Scoped popover syncPanelSurfaces + fast active-tab openModal + keyed renderVideoList + zero-reflow showTipFor
                const wpMod47 = require(path.join(ROOT, "customization/agy/plugins/wallpaperPlugin.js"));
                let docAllQueries47 = 0;
                let docCleanupQueries47 = 0;
                let shadowQueries47 = 0;
                let wpItemCreates47 = 0;
                const opTrace47 = [];
                const sseHandlers47 = new Map();
                const moList47 = [];
                const timers47 = [];
                const intervals47 = [];
                const rafQueue47 = [];
                const winListeners47 = new Map();

                const mkEl47 = (tag, opts = {}) => {
                    const attrs = new Map(Object.entries(opts.attrs || {}));
                    const smap = new Map();
                    const ch = [];
                    const clsSet = new Set(opts.classes || []);
                    const dsObj = {};
                    for (const [ak, av] of attrs.entries()) {
                        if (ak.startsWith("data-")) {
                            const dk = ak.slice(5).replace(/-([a-z])/g, (_, ch2) => ch2.toUpperCase());
                            dsObj[dk] = String(av);
                        }
                    }
                    const el = {
                        nodeType: 1,
                        tagName: String(tag || "div").toUpperCase(),
                        id: opts.id || attrs.get("id") || "",
                        parentElement: null,
                        children: ch,
                        childNodes: ch,
                        dataset: dsObj,
                        isConnected: true,
                        hidden: false,
                        value: opts.value || "",
                        textContent: opts.text || "",
                        get className() { return Array.from(clsSet).join(" "); },
                        set className(v) { clsSet.clear(); String(v || "").split(/\s+/).filter(Boolean).forEach((x) => clsSet.add(x)); },
                        offsetWidth: 140,
                        offsetHeight: 28,
                        _evMap: new Map(),
                        pause() {},
                        load() {},
                        play() { opTrace47.push("video:play"); return Promise.resolve(); },
                        click() {
                            if (typeof el.onclick === "function") el.onclick({ target: el, stopPropagation() {} });
                            for (const fn of el._evMap.get("click") || []) fn({ target: el, currentTarget: el, stopPropagation() {} });
                        },
                        style: {
                            setProperty(k, v) { smap.set(k, String(v)); },
                            getPropertyValue(k) { return smap.get(k) || ""; },
                            removeProperty(k) { smap.delete(k); },
                            get left() { return smap.get("left") || ""; },
                            set left(v) { opTrace47.push("write:tipLeft:" + v); smap.set("left", String(v)); },
                            get top() { return smap.get("top") || ""; },
                            set top(v) { smap.set("top", String(v)); },
                            display: "", opacity: "", visibility: "",
                        },
                        classList: {
                            add(...c) { c.forEach((x) => clsSet.add(x)); },
                            remove(...c) { c.forEach((x) => clsSet.delete(x)); },
                            toggle(c, f) { const on = f !== undefined ? !!f : !clsSet.has(c); if (on) clsSet.add(c); else clsSet.delete(c); return on; },
                            contains: (c) => clsSet.has(c),
                        },
                        getBoundingClientRect() {
                            if (el.id === "tip-btn-47") opTrace47.push("read:targetRect");
                            return opts.rect || { left: 40, top: 40, right: 240, bottom: 180, width: 200, height: 140 };
                        },
                        setAttribute(k, v) { attrs.set(k, String(v)); },
                        getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
                        removeAttribute(k) { attrs.delete(k); },
                        hasAttribute(k) { return attrs.has(k); },
                        appendChild(c) {
                            if (c && typeof c === "object") {
                                if (c.tagName === "FRAGMENT" && Array.isArray(c.children)) {
                                    const moved = c.children.splice(0, c.children.length);
                                    for (const x of moved) { x.parentElement = this; ch.push(x); }
                                    return c;
                                }
                                c.parentElement = this;
                                ch.push(c);
                            }
                            return c;
                        },
                        prepend(c) { if (c && typeof c === "object") { c.parentElement = this; ch.unshift(c); } return c; },
                        append(...ns) { for (const c of ns) this.appendChild(c); },
                        removeChild(c) { const idx = ch.indexOf(c); if (idx >= 0) ch.splice(idx, 1); if (c) c.parentElement = null; return c; },
                        contains(other) { let c = other; while (c) { if (c === el) return true; c = c.parentElement; } return false; },
                        matches(sel) {
                            return String(sel).split(",").map((s) => s.trim()).filter(Boolean).some((s) => {
                                const toks = s.match(/(?:#[^.[\s]+|\.[^.[\s]+|\[[^\]]+\]|^[a-zA-Z0-9_-]+)/g) || [];
                                return toks.length > 0 && toks.every((tok) => {
                                    if (tok.startsWith("#")) return el.id === tok.slice(1);
                                    if (tok.startsWith(".")) return clsSet.has(tok.slice(1));
                                    if (tok.startsWith("[")) {
                                        const m = tok.match(/^\[([a-zA-Z0-9_:-]+)(?:(\*?=)"([^"]*)")?\]$/);
                                        if (!m) return false;
                                        const av = attrs.get(m[1]);
                                        if (av === undefined) return false;
                                        if (!m[2]) return true;
                                        return m[2] === "*=" ? String(av).includes(m[3]) : String(av) === m[3];
                                    }
                                    return el.tagName === tok.toUpperCase();
                                });
                            });
                        },
                        closest(sel) { let c = el; while (c && c.nodeType === 1) { if (c.matches(sel)) return c; c = c.parentElement; } return null; },
                        querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
                        querySelectorAll(sel) {
                            const res = [];
                            const walk = (n) => {
                                for (const child of n.children) {
                                    if (child.matches(sel)) res.push(child);
                                    walk(child);
                                }
                            };
                            walk(this);
                            return res;
                        },
                        addEventListener(ev, fn) {
                            if (ev === "pointerover") el._onPointerOver = fn;
                            if (!el._evMap.has(ev)) el._evMap.set(ev, []);
                            el._evMap.get(ev).push(fn);
                        },
                        attachShadow() {
                            const srCh = [];
                            const byId = new Map();
                            const trackIds = (n) => {
                                if (n && n.id) byId.set(n.id, n);
                                if (n && Array.isArray(n.children)) n.children.forEach(trackIds);
                            };
                            const sr = {
                                _listeners: new Map(),
                                appendChild(c) { srCh.push(c); trackIds(c); },
                                append(...ns) { ns.forEach((c) => this.appendChild(c)); },
                                addEventListener(ev, fn) { if (!this._listeners.has(ev)) this._listeners.set(ev, []); this._listeners.get(ev).push(fn); },
                                getElementById(id) {
                                    if (byId.has(id)) return byId.get(id);
                                    const walkId = (n) => {
                                        if (!n || !n.children) return null;
                                        for (const c of n.children) {
                                            if (c.id === id) return c;
                                            const r = walkId(c);
                                            if (r) return r;
                                        }
                                        return null;
                                    };
                                    for (const root of srCh) {
                                        if (root.id === id) { byId.set(id, root); return root; }
                                        const found = walkId(root);
                                        if (found) { byId.set(id, found); return found; }
                                    }
                                    return null;
                                },
                                querySelector(sel) {
                                    const walkOne = (n) => {
                                        if (!n) return null;
                                        if (n.matches && n.matches(sel)) return n;
                                        if (!n.children) return null;
                                        for (const c of n.children) {
                                            const r = walkOne(c);
                                            if (r) return r;
                                        }
                                        return null;
                                    };
                                    for (const root of srCh) { const r = walkOne(root); if (r) return r; }
                                    return null;
                                },
                                querySelectorAll(sel) {
                                    shadowQueries47++;
                                    const out = [];
                                    const walk = (n) => {
                                        if (!n) return;
                                        if (n.matches && n.matches(sel)) out.push(n);
                                        if (!n.children) return;
                                        for (const c of n.children) walk(c);
                                    };
                                    for (const root of srCh) walk(root);
                                    return out;
                                },
                            };
                            const wpListEl = mkEl47("div", { id: "wp-list" });
                            const origAppend = wpListEl.appendChild.bind(wpListEl);
                            wpListEl.appendChild = (c) => {
                                if (c && c.classList && c.classList.contains("wp-item")) wpItemCreates47++;
                                if (c && c.tagName === "FRAGMENT" && Array.isArray(c.children)) {
                                    c.children.forEach((x) => { if (x.classList?.contains("wp-item")) wpItemCreates47++; });
                                }
                                return origAppend(c);
                            };
                            const backdropEl = mkEl47("div", { id: "backdrop", classes: ["backdrop"] });
                            const tipEl = mkEl47("div", { id: "agy-tooltip" });
                            const tipTargetEl = mkEl47("button", { id: "tip-btn-47", attrs: { "data-agy-tip": "Helpful hint" } });
                            const pvEl = mkEl47("video", { id: "preview-video" });
                            const piEl = mkEl47("img", { id: "preview-img" });
                            const presetsListEl = mkEl47("div", { id: "presets-list" });
                            const paneWp = mkEl47("div", { id: "pane-wallpapers", classes: ["pane"] });
                            const panePerf = mkEl47("div", { id: "pane-perf", classes: ["pane"] });
                            const navWp = mkEl47("button", { classes: ["nav-item"], attrs: { "data-tab": "wallpapers" } });
                            const navPerf = mkEl47("button", { classes: ["nav-item"], attrs: { "data-tab": "perf" } });
                            const swDev = mkEl47("button", { id: "sw-p-devmode" });
                            backdropEl.append(navWp, navPerf, paneWp, panePerf, wpListEl, presetsListEl, tipEl, tipTargetEl, pvEl, piEl, swDev);
                            sr.appendChild(backdropEl);
                            this.shadowRoot = sr;
                            return sr;
                        },
                    };
                    return el;
                };
                const html47 = mkEl47("html");
                const body47 = mkEl47("body");
                html47.appendChild(body47);
                const dlg47 = mkEl47("div", { id: "dlg-47", attrs: { role: "dialog" }, rect: { left: 100, top: 100, right: 900, bottom: 700, width: 800, height: 600 } });
                const sb47 = mkEl47("aside", { attrs: { "data-testid": "settings-sidebar" } });
                dlg47.appendChild(sb47);
                body47.appendChild(dlg47);
                const doc47 = {
                    documentElement: html47,
                    head: mkEl47("head"),
                    body: body47,
                    hidden: false,
                    visibilityState: "visible",
                    createElement: (t) => mkEl47(t),
                    createDocumentFragment: () => mkEl47("fragment"),
                    getElementById: (id) => html47.querySelector("#" + id),
                    querySelector: (s) => html47.querySelector(s),
                    querySelectorAll(s) {
                        docAllQueries47++;
                        if (s.includes("data-agy-surface-panel") && s.includes("data-agy-modal-backdrop")) docCleanupQueries47++;
                        return html47.querySelectorAll(s);
                    },
                    addEventListener() {},
                };
                const sbEnv47 = {
                    window: {
                        document: doc47, innerWidth: 1280, innerHeight: 800,
                        __AgyContrast: require(path.join(ROOT, "customization/agy/core/colorContrast.js")),
                        addEventListener(ev, fn) { if (!winListeners47.has(ev)) winListeners47.set(ev, []); winListeners47.get(ev).push(fn); },
                        removeEventListener() {},
                        dispatchEvent(ev) { for (const fn of winListeners47.get(ev.type) || []) fn(ev); },
                        CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
                        matchMedia: () => ({ matches: false, addEventListener() {} }),
                    },
                    CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
                    document: doc47,
                    localStorage: { getItem: () => null, setItem() {} },
                    EventSource: class { addEventListener(ev, fn) { sseHandlers47.set(ev, fn); } close() {} },
                    fetch: (url) => {
                        const u = String(url);
                        if (u.includes("/list")) {
                            return Promise.resolve({
                                json: () => Promise.resolve({
                                    videos: [
                                        { id: "v1", name: "One", kind: "video", index: 0 },
                                        { id: "v2", name: "Two", kind: "video", index: 1 },
                                    ],
                                }),
                            });
                        }
                        if (u.includes("/config")) return Promise.resolve({ json: () => Promise.resolve({ themeMode: "dark", currentId: "v1" }) });
                        return Promise.resolve({ json: () => Promise.resolve({ fonts: [], presets: [] }) });
                    },
                    MutationObserver: class {
                        constructor(cb) { this.cb = cb; this.targets = []; this.opts = null; moList47.push(this); }
                        observe(tgt, opts) { this.targets.push(tgt); this.opts = opts || null; }
                        disconnect() {}
                        takeRecords() { return []; }
                    },
                    ResizeObserver: class { observe() {} disconnect() {} },
                    getComputedStyle: () => ({ getPropertyValue: () => "", display: "block", visibility: "visible", position: "static", zIndex: "auto", backgroundColor: "rgba(0,0,0,0)" }),
                    requestAnimationFrame: (fn) => { rafQueue47.push(fn); return rafQueue47.length; },
                    cancelAnimationFrame() {},
                    setTimeout: (fn, ms) => { const h = setTimeout(fn, ms); timers47.push(h); return h; },
                    clearTimeout,
                    setInterval: (fn, ms) => { const h = setInterval(fn, ms); intervals47.push(h); return h; },
                    clearInterval,
                    Uint8Array, Math, Number, String, Boolean, Array, Object, Set, Map, WeakMap, WeakSet, JSON, Promise, RegExp, Date, Error, encodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
                };
                sbEnv47.window.window = sbEnv47.window;
                sbEnv47.globalThis = sbEnv47.window;
                vm.runInNewContext(wpMod47.buildInjectedJs("default", wpMod47.BASE_THEME, 40199, "tok47"), sbEnv47, { filename: "perfAudit47.test.js" });
                await new Promise((r) => setTimeout(r, 25));
                while (rafQueue47.length) rafQueue47.shift()();

                // Check single-query cleanup & data-agy-settings-host on explicit full syncPanelSurfaces(doc47)
                docCleanupQueries47 = 0;
                sbEnv47.window.__agyThemeApi.syncPanelSurfaces(doc47);
                assert.strictEqual(docCleanupQueries47, 1, "syncPanelSurfaces cleanup must run a SINGLE combined query instead of 9 full-doc queries");
                assert.strictEqual(dlg47.getAttribute("data-agy-settings-host"), "1", "syncPanelSurfaces must tag [data-agy-settings-host='1'] on Settings modal");

                // Scoped popover open/close must trigger ZERO full-document querySelectorAll scans!
                const menuHost47 = mkEl47("div", { id: "menu-host-47", attrs: { role: "menu", "data-base-ui-focusable": "" }, rect: { left: 10, top: 10, width: 200, height: 150 } });
                const subWrap47 = mkEl47("div", { id: "sub-wrap-47" });
                const subMenu47 = mkEl47("div", { id: "sub-menu-47", attrs: { role: "menu", "data-base-ui-focusable": "" }, rect: { left: 210, top: 10, width: 180, height: 120 } });
                subWrap47.appendChild(subMenu47);
                body47.appendChild(menuHost47);
                const codeObs47 = moList47.find((o) => Array.isArray(o.opts?.attributeFilter) && o.opts.attributeFilter.includes("data-open"));
                assert(codeObs47, "codeSyntaxObserver must exist");
                docAllQueries47 = 0;
                menuHost47.appendChild(subWrap47);
                codeObs47.cb([{ type: "childList", target: menuHost47, addedNodes: [subWrap47], removedNodes: [] }]);
                while (rafQueue47.length) rafQueue47.shift()();
                assert.strictEqual(docAllQueries47, 0, "Opening nested popover must perform ZERO full-document querySelectorAll calls");
                assert.strictEqual(menuHost47.getAttribute("data-agy-nested-popup-host"), "1", "Scoped popover scan must still detect nested submenu host");
                menuHost47.removeChild(subWrap47);
                codeObs47.cb([{ type: "childList", target: menuHost47, addedNodes: [], removedNodes: [subWrap47] }]);
                while (rafQueue47.length) rafQueue47.shift()();
                assert.strictEqual(docAllQueries47, 0, "Closing nested popover must perform ZERO full-document querySelectorAll calls");
                assert.strictEqual(menuHost47.getAttribute("data-agy-nested-popup-host"), null, "Scoped removal scan must restore nested host to direct leaf");

                // Settings modal: SSE while closed performs ZERO shadow.querySelectorAll rebuilds
                const shadowQueriesBeforeClosedSse = shadowQueries47;
                sseHandlers47.get("config")?.({ data: JSON.stringify({ themeMode: "light", panelAlpha: 0.75 }) });
                sseHandlers47.get("extras")?.({ data: JSON.stringify({ showPlayer: true }) });
                assert.strictEqual(shadowQueries47, shadowQueriesBeforeClosedSse, "Background SSE updates while Settings modal is closed must skip Shadow DOM control rebuilds");

                // Opening Settings on 'perf' tab skips wallpaper list rebuild synchronously on frame 1 (lazy Shadow DOM: 0 items on boot!)
                const wpItemsBeforeOpen = wpItemCreates47;
                assert.strictEqual(wpItemsBeforeOpen, 0, "Lazy Settings Shadow DOM must create 0 .wp-item nodes before modal opens");
                sbEnv47.window.__agyWallpaperOpenModal("perf");
                assert.strictEqual(wpItemCreates47, wpItemsBeforeOpen, "Opening Settings on 'perf' tab must not rebuild wallpaper list synchronously on frame 1");
                // First switch to 'wallpapers' renders the 2 items once; subsequent tab switch & item click reuse cached DOM items
                const sh47 = doc47.getElementById("agy-wp-shadow-host").shadowRoot;
                const wpNavBtn47 = sh47.querySelectorAll('.nav-item').find((b) => b.getAttribute("data-tab") === "wallpapers");
                const perfNavBtn47 = sh47.querySelectorAll('.nav-item').find((b) => b.getAttribute("data-tab") === "perf");
                wpNavBtn47.click();
                const wpListEl47 = sh47.getElementById("wp-list");
                assert.strictEqual(wpListEl47.children.length, 2, "Wallpapers list must contain both items");
                const wpItemsAfterFirstRender = wpItemCreates47;
                assert.strictEqual(wpItemsAfterFirstRender, 2, "First switch to wallpapers tab must create each item once");
                perfNavBtn47?.click();
                wpNavBtn47.click();
                assert.strictEqual(wpItemCreates47, wpItemsAfterFirstRender, "Switching back to wallpapers tab with unchanged list must reuse DOM items");
                wpListEl47.children[1].click();
                assert.strictEqual(wpItemCreates47, wpItemsAfterFirstRender, "Selecting another wallpaper with unchanged list must reuse DOM items without recreating .wp-item nodes");
                assert(wpListEl47.children[1].classList.contains("active") && !wpListEl47.children[0].classList.contains("active"), "Keyed reuse must still update .active item class cleanly");

                // Zero-reflow tooltip read-before-write check
                opTrace47.length = 0;
                const sr47Listeners = sh47._listeners.get("pointerover") || [];
                const tipTarget47 = sh47.getElementById("tip-btn-47");
                sr47Listeners.forEach((fn) => fn({ target: tipTarget47 }));
                await new Promise((r) => setTimeout(r, 270));
                const firstReadIdx = opTrace47.indexOf("read:targetRect");
                const firstWriteIdx = opTrace47.findIndex((x) => x.startsWith("write:tipLeft:"));
                assert(firstReadIdx >= 0 && firstWriteIdx > firstReadIdx, "showTipFor must read target.getBoundingClientRect() BEFORE mutating tooltip position");

                timers47.forEach((h) => clearTimeout(h));
                intervals47.forEach((h) => clearInterval(h));
            }

            // [48/48] Deep INP & 60fps audit regressions: CSS :has() scoping, no nested modal blur, surfaceTagger scoped caches, toggleCselectMenu read-before-write, lazy openModal, scoped hidden tab return
            {
                console.log("[48/48] Testing deep INP/60fps audit regressions (CSS :has/blur/GPU, surfaceTagger caches, toggleCselectMenu, lazy openModal, scoped tab return)...");
                const modalsCss48 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/modalsAndPopovers.css"), "utf8");
                const smCss48 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/settingsModal.css"), "utf8");
                const shCss48 = fs.readFileSync(path.join(ROOT, "customization/agy/shell/shell.css"), "utf8");
                assert(!/\[data-agy-panel-inner-clear="1"\][\s\S]{0,120}\[data-split-root="true"\]:has\(\[data-testid="settings-sidebar"\]\)/.test(modalsCss48), "modalsAndPopovers.css nested dialog ::before reset must target [data-agy-settings-host='1'] instead of :has([data-testid='settings-sidebar'])");
                assert(modalsCss48.includes(':is([data-agy-settings-host="1"], [role="dialog"]) :is(div, section):has(> [data-testid^="mode-option-"])'), "modalsAndPopovers.css mode-option :has() must be scoped inside dialogs");
                const glslBdMatch48 = /\.glsl-modal-backdrop\s*\{[^}]*\}/.exec(smCss48);
                assert(glslBdMatch48 && !/backdrop-filter:\s*blur/i.test(glslBdMatch48[0]), "settingsModal.css .glsl-modal-backdrop must not stack blur over .panel::before");
                const isoBdMatch48 = /\.iso-modal-backdrop\s*\{[^}]*\}/.exec(shCss48);
                assert(isoBdMatch48 && !/backdrop-filter:\s*blur/i.test(isoBdMatch48[0]), "shell.css .iso-modal-backdrop must not stack blur under .iso-modal-card");
                const statsBarMatch48 = /\.stats-bar-fill\s*\{[^}]*\}/.exec(shCss48);
                assert(statsBarMatch48 && !/transition:[^;]*\bheight\b/i.test(statsBarMatch48[0]), "shell.css .stats-bar-fill must not animate layout height");
                const tbPlMatch48 = /\.tb-player\s*\{[^}]*\}/.exec(shCss48);
                const tbTxtMatch48 = /\.tb-pl-text\s*\{[^}]*\}/.exec(shCss48);
                assert(tbPlMatch48 && !/max-width\s+0\.\d+s/i.test(tbPlMatch48[0]), "shell.css .tb-player must not transition layout max-width");
                assert(tbTxtMatch48 && !/\bwidth\s+0\.\d+s/i.test(tbTxtMatch48[0]), "shell.css .tb-pl-text must not transition layout width");

                const wpMod48 = require(path.join(ROOT, "customization/agy/plugins/wallpaperPlugin.js"));
                let csCalls48 = 0;
                let docAllQueries48 = 0;
                let svgParseCount48 = 0;
                const opTrace48 = [];
                const moList48 = [];
                const rafQueue48 = [];
                const timers48 = [];
                const intervals48 = [];
                const winListeners48 = new Map();

                const mkEl48 = (tag, opts = {}) => {
                    const attrs = new Map(Object.entries(opts.attrs || {}));
                    const smap = new Map();
                    const ch = [];
                    const clsSet = new Set(opts.classes || []);
                    const dsObj = {};
                    for (const [ak, av] of attrs.entries()) {
                        if (ak.startsWith("data-")) {
                            const dk = ak.slice(5).replace(/-([a-z])/g, (_, ch2) => ch2.toUpperCase());
                            dsObj[dk] = String(av);
                        }
                    }
                    let _txt = opts.text || "";
                    const el = {
                        nodeType: 1,
                        tagName: String(tag || "div").toUpperCase(),
                        id: opts.id || attrs.get("id") || "",
                        parentElement: null,
                        children: ch,
                        childNodes: ch,
                        dataset: dsObj,
                        isConnected: true,
                        hidden: false,
                        value: opts.value || "",
                        get textContent() {
                            if (_txt) return _txt;
                            return ch.map((c) => c.textContent || "").join("");
                        },
                        set textContent(v) { _txt = String(v ?? ""); },
                        get className() { return Array.from(clsSet).join(" "); },
                        set className(v) { clsSet.clear(); String(v || "").split(/\s+/).filter(Boolean).forEach((x) => clsSet.add(x)); },
                        get innerHTML() { return ""; },
                        set innerHTML(v) { if (String(v).includes("<svg")) svgParseCount48++; },
                        offsetWidth: 140,
                        offsetHeight: 28,
                        _evMap: new Map(),
                        pause() {}, load() {}, play() { return Promise.resolve(); },
                        click() { if (typeof el.onclick === "function") el.onclick({ target: el, stopPropagation() {} }); },
                        cloneNode(deep) {
                            const cloned = mkEl48(tag, { id: el.id, classes: Array.from(clsSet), attrs: Object.fromEntries(attrs), text: _txt });
                            if (deep) ch.forEach((c) => cloned.appendChild(c.cloneNode(true)));
                            return cloned;
                        },
                        style: {
                            cssText: "",
                            setProperty(k, v) { smap.set(k, String(v)); },
                            getPropertyValue(k) { return smap.get(k) || ""; },
                            removeProperty(k) { smap.delete(k); },
                            display: "", opacity: "", visibility: "",
                        },
                        classList: {
                            add(...c) { c.forEach((x) => clsSet.add(x)); if (el.id === "cs-lang-menu" && c.includes("open")) opTrace48.push("addOpen:b"); },
                            remove(...c) { c.forEach((x) => clsSet.delete(x)); if (el.id === "cs-menu-a-48" && c.includes("open")) opTrace48.push("closeMenu:a"); },
                            toggle(c, f) { const on = f !== undefined ? !!f : !clsSet.has(c); if (on) this.add(c); else this.remove(c); return on; },
                            contains: (c) => clsSet.has(c),
                        },
                        getBoundingClientRect() {
                            if (el.id === "cs-wrap-b-48") opTrace48.push("readRect:b");
                            return opts.rect || { left: 20, top: 20, right: 220, bottom: 140, width: 200, height: 120 };
                        },
                        setAttribute(k, v) { attrs.set(k, String(v)); },
                        getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
                        removeAttribute(k) { attrs.delete(k); },
                        hasAttribute(k) { return attrs.has(k); },
                        appendChild(c) {
                            if (c && typeof c === "object") {
                                if (c.tagName === "FRAGMENT" && Array.isArray(c.children)) {
                                    const moved = c.children.splice(0, c.children.length);
                                    for (const x of moved) { x.parentElement = this; ch.push(x); }
                                    return c;
                                }
                                c.parentElement = this;
                                ch.push(c);
                            }
                            return c;
                        },
                        prepend(c) { if (c && typeof c === "object") { c.parentElement = this; ch.unshift(c); } return c; },
                        append(...ns) { for (const c of ns) this.appendChild(c); },
                        contains(other) { let c = other; while (c) { if (c === el) return true; c = c.parentElement; } return false; },
                        matches(sel) {
                            return String(sel).split(",").map((s) => s.trim()).filter(Boolean).some((s) => {
                                const toks = s.match(/(?:#[^.[\s]+|\.[^.[\s]+|\[[^\]]+\]|^[a-zA-Z0-9_-]+)/g) || [];
                                return toks.length > 0 && toks.every((tok) => {
                                    if (tok.startsWith("#")) return el.id === tok.slice(1);
                                    if (tok.startsWith(".")) return clsSet.has(tok.slice(1));
                                    if (tok.startsWith("[")) {
                                        const m = tok.match(/^\[([a-zA-Z0-9_:-]+)(?:(\*?=)"([^"]*)")?\]$/);
                                        if (!m) return false;
                                        const av = attrs.get(m[1]);
                                        if (av === undefined) return false;
                                        if (!m[2]) return true;
                                        return m[2] === "*=" ? String(av).includes(m[3]) : String(av) === m[3];
                                    }
                                    return el.tagName === tok.toUpperCase();
                                });
                            });
                        },
                        closest(sel) { let c = el; while (c && c.nodeType === 1) { if (c.matches(sel)) return c; c = c.parentElement; } return null; },
                        querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
                        querySelectorAll(sel) {
                            const res = [];
                            const walk = (n) => {
                                for (const child of n.children) {
                                    if (child.matches(sel)) res.push(child);
                                    walk(child);
                                }
                            };
                            walk(this);
                            return res;
                        },
                        addEventListener() {},
                        attachShadow() {
                            const srCh = [];
                            const byId = new Map();
                            const trackIds = (n) => {
                                if (n && n.id) byId.set(n.id, n);
                                if (n && Array.isArray(n.children)) n.children.forEach(trackIds);
                            };
                            const sr = {
                                appendChild(c) { srCh.push(c); trackIds(c); },
                                append(...ns) { ns.forEach((c) => this.appendChild(c)); },
                                addEventListener() {},
                                getElementById(id) {
                                    if (byId.has(id)) return byId.get(id);
                                    const walkId = (n) => {
                                        if (!n || !n.children) return null;
                                        for (const c of n.children) {
                                            if (c.id === id) return c;
                                            const r = walkId(c);
                                            if (r) return r;
                                        }
                                        return null;
                                    };
                                    for (const root of srCh) { const f = walkId(root); if (f) { byId.set(id, f); return f; } }
                                    return null;
                                },
                                querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
                                querySelectorAll(sel) {
                                    const out = [];
                                    const walk = (n) => { if (!n) return; if (n.matches?.(sel)) out.push(n); n.children?.forEach(walk); };
                                    srCh.forEach(walk);
                                    return out;
                                },
                            };
                            const backdropEl = mkEl48("div", { id: "backdrop", classes: ["backdrop"] });
                            const contentEl = mkEl48("div", { id: "content", classes: ["content"] });
                            const csWrapA = mkEl48("div", { id: "cs-wrap-a-48", classes: ["cselect", "open"] });
                            const csMenuA = mkEl48("div", { id: "cs-menu-a-48", classes: ["cselect-menu", "open"] });
                            csWrapA.appendChild(csMenuA);
                            const csWrapB = mkEl48("div", { id: "cs-wrap-b-48", classes: ["cselect"] });
                            const csBtnB = mkEl48("button", { id: "cs-lang-btn" });
                            const csMenuB = mkEl48("div", { id: "cs-lang-menu", classes: ["cselect-menu"] });
                            csWrapB.append(csBtnB, csMenuB);
                            const panePerf = mkEl48("div", { id: "pane-perf", classes: ["pane"] });
                            const paneTheme = mkEl48("div", { id: "pane-theme", classes: ["pane"] });
                            const paneWp = mkEl48("div", { id: "pane-wallpapers", classes: ["pane"] });
                            const wpListEl = mkEl48("div", { id: "wp-list" });
                            const presetsListEl = mkEl48("div", { id: "presets-list" });
                            const navPerf = mkEl48("button", { classes: ["nav-item"], attrs: { "data-tab": "perf" } });
                            const navTheme = mkEl48("button", { classes: ["nav-item"], attrs: { "data-tab": "theme" } });
                            const navWp = mkEl48("button", { classes: ["nav-item"], attrs: { "data-tab": "wallpapers" } });
                            contentEl.append(csWrapA, csWrapB, panePerf, paneTheme, paneWp, wpListEl, presetsListEl);
                            backdropEl.append(navPerf, navTheme, navWp, contentEl);
                            sr.appendChild(backdropEl);
                            this.shadowRoot = sr;
                            return sr;
                        },
                    };
                    return el;
                };
                const html48 = mkEl48("html");
                const body48 = mkEl48("body");
                html48.appendChild(body48);
                const doc48 = {
                    documentElement: html48, head: mkEl48("head"), body: body48,
                    hidden: false, visibilityState: "visible",
                    createElement: (t) => mkEl48(t),
                    createDocumentFragment: () => mkEl48("fragment"),
                    getElementById: (id) => html48.querySelector("#" + id),
                    querySelector: (s) => html48.querySelector(s),
                    querySelectorAll: (s) => { docAllQueries48++; return html48.querySelectorAll(s); },
                    addEventListener() {},
                };
                const sbEnv48 = {
                    window: {
                        document: doc48, innerWidth: 1280, innerHeight: 800,
                        __AgyContrast: require(path.join(ROOT, "customization/agy/core/colorContrast.js")),
                        addEventListener(ev, fn) { if (!winListeners48.has(ev)) winListeners48.set(ev, []); winListeners48.get(ev).push(fn); },
                        removeEventListener() {},
                        dispatchEvent(ev) { for (const fn of winListeners48.get(ev.type) || []) fn(ev); },
                        CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
                        matchMedia: () => ({ matches: false, addEventListener() {} }),
                    },
                    CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
                    document: doc48,
                    localStorage: { getItem: () => null, setItem() {} },
                    EventSource: class { addEventListener() {} close() {} },
                    fetch: (url) => {
                        const u = String(url);
                        if (u.includes("/list")) {
                            return Promise.resolve({
                                json: () => Promise.resolve({
                                    videos: Array.from({ length: 12 }, (_, idx) => ({ id: "v" + idx, name: "Item " + idx, kind: "video", index: idx })),
                                }),
                            });
                        }
                        if (u.includes("/config")) return Promise.resolve({ json: () => Promise.resolve({ themeMode: "dark", currentId: "v0" }) });
                        return Promise.resolve({ json: () => Promise.resolve({ fonts: [], presets: [{ id: "p1", name: "Preset 1" }] }) });
                    },
                    MutationObserver: class {
                        constructor(cb) { this.cb = cb; this.opts = null; moList48.push(this); }
                        observe(_tgt, opts) { this.opts = opts || null; }
                        disconnect() {}
                        takeRecords() { return []; }
                    },
                    ResizeObserver: class { observe() {} disconnect() {} },
                    getComputedStyle: () => {
                        csCalls48++;
                        return { getPropertyValue: () => "", display: "block", visibility: "visible", position: "static", zIndex: "auto", backgroundColor: "rgba(0,0,0,0)" };
                    },
                    requestAnimationFrame: (fn) => { rafQueue48.push(fn); return rafQueue48.length; },
                    cancelAnimationFrame() {},
                    setTimeout: (fn, ms) => { const h = setTimeout(fn, ms); timers48.push(h); return h; },
                    clearTimeout,
                    setInterval: (fn, ms) => { const h = setInterval(fn, ms); intervals48.push(h); return h; },
                    clearInterval,
                    Uint8Array, Math, Number, String, Boolean, Array, Object, Set, Map, WeakMap, WeakSet, JSON, Promise, RegExp, Date, Error, encodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
                };
                sbEnv48.window.window = sbEnv48.window;
                sbEnv48.globalThis = sbEnv48.window;
                vm.runInNewContext(wpMod48.buildInjectedJs("default", wpMod48.BASE_THEME, 40199, "tok48"), sbEnv48, { filename: "perfAudit48.test.js" });
                await new Promise((r) => setTimeout(r, 25));
                while (rafQueue48.length) rafQueue48.shift()();

                // 1) surfaceTagger scoped caches: 2nd scoped pass over unchanged popover/inner divs performs 0 getComputedStyle calls
                const popWrap48 = mkEl48("div", { id: "pop-48", attrs: { "data-slot": "popover-content" } });
                for (let i = 0; i < 15; i++) {
                    const row = mkEl48("div", { id: "pop-inner-" + i });
                    row.appendChild(mkEl48("span", { text: "Row " + i }));
                    popWrap48.appendChild(row);
                }
                body48.appendChild(popWrap48);
                csCalls48 = 0;
                sbEnv48.window.__agyThemeApi.syncPanelSurfaces(doc48, [popWrap48]);
                const firstSurfCs = csCalls48;
                assert(firstSurfCs >= 10, "First scoped syncPanelSurfaces must inspect inner divs");
                csCalls48 = 0;
                sbEnv48.window.__agyThemeApi.syncPanelSurfaces(doc48, [popWrap48]);
                assert(csCalls48 <= 1, `Second scoped syncPanelSurfaces on unchanged popover divs must hit WeakMap cache (<=1 getComputedStyle, got ${csCalls48})`);

                const pal48 = sbEnv48.window.__agyThemeApi.computeResolvedPalette();
                const pillPanel48 = mkEl48("div", { id: "pill-panel-48" });
                for (let i = 0; i < 12; i++) {
                    pillPanel48.appendChild(mkEl48("button", { id: "pill-btn-" + i, text: "Pill " + i }));
                }
                body48.appendChild(pillPanel48);
                csCalls48 = 0;
                sbEnv48.window.__agyThemeApi.syncLightDarkPills(doc48, pal48, [pillPanel48]);
                const firstPillCs = csCalls48;
                assert(firstPillCs >= 10, "First scoped syncLightDarkPills must inspect text elements");
                csCalls48 = 0;
                sbEnv48.window.__agyThemeApi.syncLightDarkPills(doc48, pal48, [pillPanel48]);
                assert.strictEqual(csCalls48, 0, "Second scoped syncLightDarkPills on unchanged nodes must hit WeakMap cache (0 getComputedStyle)");

                // 2) openModal("perf") does NOT schedule inactive tab rebuild; switching to wallpapers clones eyeOff SVG once
                sbEnv48.window.__agyEnsureModalUiBuilt();
                const sh48 = doc48.getElementById("agy-wp-shadow-host").shadowRoot;
                const presetsEl48 = sh48.getElementById("presets-list");
                presetsEl48.children.length = 0;
                sbEnv48.window.__agyWallpaperOpenModal("perf");
                await new Promise((r) => setTimeout(r, 25));
                assert.strictEqual(presetsEl48.children.length, 0, "openModal('perf') must keep inactive 'theme' tab lazy (0 background presets rebuild)");
                svgParseCount48 = 0;
                sh48.querySelectorAll(".nav-item").find((b) => b.getAttribute("data-tab") === "wallpapers").click();
                assert.strictEqual(sh48.getElementById("wp-list").children.length, 12, "Switching to wallpapers must render all 12 items");
                assert(svgParseCount48 <= 3, `renderVideoList must clone cached eyeOff SVG template instead of parsing 12 times (got ${svgParseCount48})`);

                // 3) toggleCselectMenu reads geometry BEFORE closing previously open menus
                opTrace48.length = 0;
                sh48.getElementById("cs-lang-btn").onclick?.({ stopPropagation() {} });
                const rIdx48 = opTrace48.indexOf("readRect:b");
                const cIdx48 = opTrace48.indexOf("closeMenu:a");
                assert(rIdx48 >= 0 && cIdx48 > rIdx48, `toggleCselectMenu must read bounding rect BEFORE closeAllCselectMenus DOM writes (trace=${opTrace48.join(",")})`);

                // 4) Scoped hidden-tab return in themeRuntime.js (must NOT trigger full-doc scan when 1 popover mutated in background)
                const codeObs48 = moList48.find((o) => Array.isArray(o.opts?.attributeFilter) && o.opts.attributeFilter.includes("data-open"));
                assert(codeObs48, "codeSyntaxObserver must exist");
                for (const fn of winListeners48.get("agy-tab-visibility") || []) fn({ detail: { visible: false } });
                const hiddenPop48 = mkEl48("div", { id: "hidden-pop-48", attrs: { role: "menu" } });
                body48.appendChild(hiddenPop48);
                codeObs48.cb([{ type: "childList", target: body48, addedNodes: [hiddenPop48], removedNodes: [] }]);
                docAllQueries48 = 0;
                for (const fn of winListeners48.get("agy-tab-visibility") || []) fn({ detail: { visible: true } });
                while (rafQueue48.length) rafQueue48.shift()();
                assert.strictEqual(docAllQueries48, 0, "Returning to tab after 1 background popup mutation must flush ONLY scoped root (0 full-document querySelectorAll calls)");

                timers48.forEach((h) => clearTimeout(h));
                intervals48.forEach((h) => clearInterval(h));
            }
        }
        {
            console.log("[49/49] Testing multi-tab 60fps & hidden-tab GPU/video decoder release...");
            // 1) wallpaperLayer.css & shell.css: non-parallax will-change off + hidden-tab CSS animation pause
            const wpLayerCss49 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/wallpaperLayer.css"), "utf8");
            const shellCss49 = fs.readFileSync(path.join(ROOT, "customization/agy/shell/shell.css"), "utf8");
            assert(wpLayerCss49.includes("html:not([data-agy-parallax=\"1\"])") && wpLayerCss49.includes("will-change: auto !important"), "wallpaperLayer.css must disable 3D transform & will-change when parallax is off");
            assert(wpLayerCss49.includes('html[data-agy-tab-hidden="1"]') && wpLayerCss49.includes("animation-play-state: paused !important"), "wallpaperLayer.css must pause CSS animations in hidden tabs");
            assert(shellCss49.includes('html[data-agy-tab-hidden="1"]') && shellCss49.includes("animation-play-state: paused !important"), "shell.css must pause CSS animations when Picker is hidden");

            // 2) WebGL2 shader engine: document.hidden blocks rAF + 60fps tick cap skips sub-13.5ms bursts
            const contrastMod49 = require(path.join(ROOT, "customization/agy/core/colorContrast.js"));
            let drawCalls49 = 0;
            const rafQueue49 = [];
            const prevDoc49 = global.document;
            const prevRaf49 = global.requestAnimationFrame;
            const prevCaf49 = global.cancelAnimationFrame;
            try {
                global.document = { hidden: true, visibilityState: "hidden" };
                global.requestAnimationFrame = (fn) => { rafQueue49.push(fn); return rafQueue49.length; };
                global.cancelAnimationFrame = () => {};
                const mockGl49 = {
                    VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3, LINK_STATUS: 4,
                    ARRAY_BUFFER: 5, STATIC_DRAW: 6, FLOAT: 7, TRIANGLE_STRIP: 8,
                    createBuffer: () => ({}), bindBuffer() {}, bufferData() {},
                    createShader: () => ({}), shaderSource() {}, compileShader() {},
                    getShaderParameter: () => true, deleteShader() {},
                    createProgram: () => ({}), attachShader() {}, linkProgram() {},
                    getProgramParameter: () => true, deleteProgram() {},
                    getAttribLocation: () => 0, getUniformLocation: () => ({}),
                    viewport() {}, useProgram() {}, enableVertexAttribArray() {}, vertexAttribPointer() {},
                    uniform1f() {}, uniform2f() {}, uniform3f() {},
                    drawArrays() { drawCalls49++; },
                };
                const mockCanvas49 = { clientWidth: 1280, clientHeight: 800, width: 1280, height: 800, getContext: () => mockGl49 };
                const eng49 = contrastMod49.createWebglShaderEngine(mockCanvas49, {});
                eng49.compile("void mainImage(out vec4 c, in vec2 u){c=vec4(1.0);}");
                eng49.setActive(true);
                assert.strictEqual(rafQueue49.length, 0, "Shader engine must NOT schedule rAF while document is hidden");
                global.document = { hidden: false, visibilityState: "visible" };
                eng49.setActive(true);
                assert.strictEqual(rafQueue49.length, 1, "Shader engine must schedule rAF once document is visible");
                rafQueue49.shift()(1000);
                assert.strictEqual(drawCalls49, 1, "First tick at 1000ms must draw frame");
                rafQueue49.shift()(1008); // +8ms (>60Hz burst) must skip extra draw!
                assert.strictEqual(drawCalls49, 1, "Sub-13.5ms tick at 1008ms must be throttled to save GPU");
                rafQueue49.shift()(1024); // +16ms after 1000ms draws cleanly!
                assert.strictEqual(drawCalls49, 2, "60fps tick at 1024ms must draw next frame");
                eng49.dispose();
            } finally {
                global.document = prevDoc49;
                global.requestAnimationFrame = prevRaf49;
                global.cancelAnimationFrame = prevCaf49;
            }

            // 3) Background tab boot (initialTabVisible: false): defers bgVideo.src & detaches decoder 350ms after hide
            const wpMod49 = require(path.join(ROOT, "customization/agy/plugins/wallpaperPlugin.js"));
            const cssMod49 = require(path.join(ROOT, "customization/agy/core/colorContrast.js"));
            const bhJs49 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/browserHoleChrome.js"), "utf8");
            const stJs49 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/surfaceTagger.js"), "utf8");
            const trJs49 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/themeRuntime.js"), "utf8");
            const smJs49 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/settingsModal.js"), "utf8");
            const winListeners49 = new Map();
            const docListeners49 = new Map();
            const videoOps49 = [];
            let bgVideoEl49 = null;
            const scheduledTimeouts49 = [];
            const mkEl49 = (tag, id = "") => {
                const attrs = new Map();
                const cls = new Set();
                let _src = "";
                const el = {
                    nodeType: 1, tagName: String(tag).toUpperCase(), id, children: [], dataset: {}, hidden: false,
                    textContent: "", innerHTML: "", poster: "", videoWidth: 1280, videoHeight: 720, duration: 10, currentTime: 2.5, paused: true,
                    style: { display: "", opacity: "", setProperty() {}, getPropertyValue: () => "" },
                    classList: {
                        add(...c) { c.forEach((x) => cls.add(x)); },
                        remove(...c) { c.forEach((x) => cls.delete(x)); },
                        toggle(c, f) { const on = f !== undefined ? !!f : !cls.has(c); if (on) cls.add(c); else cls.delete(c); return on; },
                        contains: (c) => cls.has(c),
                    },
                    get src() { return _src; },
                    set src(v) { _src = String(v || ""); if (el === bgVideoEl49) videoOps49.push("setSrc:" + _src); },
                    setAttribute(k, v) { if (k === "src") _src = String(v || ""); attrs.set(k, String(v)); },
                    getAttribute(k) { return k === "src" ? (_src || null) : (attrs.has(k) ? attrs.get(k) : null); },
                    removeAttribute(k) { if (k === "src") { _src = ""; if (el === bgVideoEl49) videoOps49.push("removeSrc"); } attrs.delete(k); },
                    hasAttribute: (k) => (k === "src" ? Boolean(_src) : attrs.has(k)),
                    appendChild(c) { el.children.push(c); return c; },
                    prepend(c) { el.children.unshift(c); return c; },
                    append(...ns) { ns.forEach((c) => el.appendChild(c)); },
                    addEventListener() {}, removeEventListener() {},
                    getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 30, right: 100, bottom: 30 }),
                    querySelector: () => null, querySelectorAll: () => [],
                    contains: () => false, closest: () => null, matches: () => false,
                    pause() { el.paused = true; if (el === bgVideoEl49) videoOps49.push("pause"); },
                    play() { el.paused = false; if (el === bgVideoEl49) videoOps49.push("play"); return Promise.resolve(); },
                    load() { if (el === bgVideoEl49) videoOps49.push("load"); },
                    getContext: () => ({ drawImage() {}, clearRect() {}, setTransform() {}, fillRect() {}, beginPath() {}, arc() {}, fill() {}, stroke() {}, moveTo() {}, lineTo() {}, save() {}, restore() {} }),
                    toDataURL: () => "data:image/jpeg;base64,AA==",
                    attachShadow() {
                        return {
                            appendChild() {}, prepend() {}, addEventListener() {},
                            getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
                        };
                    },
                };
                if (el.tagName === "VIDEO" && !bgVideoEl49) bgVideoEl49 = el;
                return el;
            };
            const html49 = mkEl49("html");
            const body49 = mkEl49("body");
            const doc49 = {
                documentElement: html49, body: body49, hidden: false, visibilityState: "visible",
                createElement: (t) => mkEl49(t),
                getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
                addEventListener(ev, fn) { if (!docListeners49.has(ev)) docListeners49.set(ev, []); docListeners49.get(ev).push(fn); },
                removeEventListener() {},
            };
            const sb49 = {
                BASE_THEME: { accentRgb: "99, 102, 241", darkBgHex: "#0f172a", lightBgHex: "#f8fafc", darkTextHex: "#f8fafc", lightTextHex: "#0f172a" },
                window: {
                    document: doc49, innerWidth: 1280, innerHeight: 800,
                    __AgyContrast: cssMod49,
                    __AGY_WP_BOOT__: {
                        port: 0, apiToken: "t49", initialBgMode: "wallpaper", initialWallpaperEnabled: true,
                        initialTabVisible: false,
                        initialConfig: { parallaxEnabled: true, parallaxStrength: 1.0, reduceMotion: false },
                        initialMedia: { id: "vid0", index: 0, kind: "video", src: "http://127.0.0.1:49999/stream/0?t=t49" },
                        settingsCss: "", settingsHtml: wpMod49.buildInjectedJs ? "" : "",
                    },
                    addEventListener(ev, fn) { if (!winListeners49.has(ev)) winListeners49.set(ev, []); winListeners49.get(ev).push(fn); },
                    removeEventListener() {}, dispatchEvent() {},
                },
                document: doc49,
                CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
                MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } },
                setTimeout: (fn, ms) => { const entry = { fn, ms, cleared: false }; scheduledTimeouts49.push(entry); return entry; },
                clearTimeout: (entry) => { if (entry && typeof entry === "object") entry.cleared = true; },
                setInterval: () => 1, clearInterval() {},
                requestAnimationFrame: () => 1, cancelAnimationFrame() {},
                localStorage: { getItem: () => null, setItem() {} },
                Date, Math, Number, String, Boolean, Array, Object, Set, Map, JSON, Promise, RegExp, encodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
            };
            sb49.window.window = sb49.window;
            vm.runInNewContext("(() => {\n" + bhJs49 + "\n" + stJs49 + "\n" + trJs49 + "\n" + smJs49 + "\n})();", sb49, { filename: "wp.tabvis49.test.js" });
            assert.strictEqual(html49.dataset.agyTabHidden, "1", "Background tab boot must set data-agy-tab-hidden='1' immediately");
            assert.strictEqual(bgVideoEl49.src, "", "Background tab boot must defer bgVideo.src instead of opening decoder immediately");
            assert(!videoOps49.includes("play"), "Background tab boot must NOT call bgVideo.play()");

            // Activate tab -> restores src, applies parallax overscan before FX loop jump, and starts lossless playback
            videoOps49.length = 0;
            for (const fn of winListeners49.get("agy-tab-visibility") || []) fn({ detail: { visible: true } });
            assert.strictEqual(html49.dataset.agyTabHidden, undefined, "Activating tab must clear data-agy-tab-hidden");
            assert.strictEqual(bgVideoEl49.src, "http://127.0.0.1:49999/stream/0?t=t49", "Activating tab must restore deferred bgVideo.src");
            assert(videoOps49.includes("play"), "Activating tab must start bgVideo playback");

            // Deactivate tab -> pauses immediately WITHOUT stripping src or creating blocky JPEG poster
            videoOps49.length = 0;
            for (const fn of winListeners49.get("agy-tab-visibility") || []) fn({ detail: { visible: false } });
            assert.strictEqual(html49.dataset.agyTabHidden, "1", "Deactivating tab must re-apply data-agy-tab-hidden='1'");
            assert(videoOps49.includes("pause"), "Deactivating tab must pause bgVideo immediately");
            for (const t of scheduledTimeouts49) {
                if (!t.cleared && t.ms === 350) t.fn();
            }
            assert(!videoOps49.includes("removeSrc") && !videoOps49.includes("load"), "Hidden tab must keep lossless video src intact when paused instead of tearing down to low-res poster");
            assert.strictEqual(bgVideoEl49.poster, "", "Hidden tab pause must NEVER downgrade wallpaper to a compressed JPEG poster");

            // Also verify active-tab startup parallax overscan scale is computed synchronously in applyVisualVars (no initial zoom jump)
            assert(
                !/function syncParallaxTransformOnly\(\)\s*\{\s*if\s*\(!fxRuntimeInitialized\)\s*return;/.test(trJs49),
                "syncParallaxTransformOnly must apply initial overscan scale synchronously before fxRuntimeInitialized"
            );
        }

        // [50/50] Diff viewer open/scroll/close performance invariants (no full-file syntax escalation, monaco span pruning, O(1) editor pane tagging, CSS containment)
        {
            console.log("[50/50] Testing diff viewer open/scroll/close performance invariants...");
            const bhJs50 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/browserHoleChrome.js"), "utf8");
            const stJs50 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/surfaceTagger.js"), "utf8");
            const trJs50 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/themeRuntime.js"), "utf8");
            const ideCss50 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/ideSurfaces.css"), "utf8");

            assert(
                ideCss50.includes(':is([data-agy-editor-pane="1"], .file-viewer-root, [data-testid="file-viewer"], .diff-view-mode-detail, .monaco-diff-editor, .monaco-editor, .cm-editor)') &&
                ideCss50.includes("contain: layout style;"),
                "Diff/editor containers must isolate layout & style via contain: layout style"
            );

            let monacoSpanQueries50 = 0;
            let parentPaneQueries50 = 0;
            let browserHoleQueries50 = 0;
            let existingDiffRowColorReads50 = 0;
            const obsList50 = [];
            const rafQueue50 = [];
            const mkEl50 = (tag, opts = {}) => {
                const attrs = new Map(Object.entries(opts.attrs || {}));
                const smap = new Map(Object.entries(opts.style || {}));
                const ch = [];
                const clsSet = new Set(opts.classes || []);
                const el = {
                    nodeType: 1,
                    tagName: String(tag || "div").toUpperCase(),
                    id: opts.id || attrs.get("id") || "",
                    parentElement: null,
                    children: ch,
                    childNodes: ch,
                    dataset: {},
                    isConnected: true,
                    textContent: opts.text || "",
                    get className() { return Array.from(clsSet).join(" "); },
                    set className(v) { clsSet.clear(); String(v || "").split(/\s+/).filter(Boolean).forEach((x) => clsSet.add(x)); },
                    style: {
                        setProperty(k, v) { smap.set(k, String(v)); },
                        getPropertyValue(k) {
                            if (opts.trackExistingColorRead && k === "color") existingDiffRowColorReads50++;
                            return smap.get(k) || "";
                        },
                        removeProperty(k) { smap.delete(k); },
                        get color() { return this.getPropertyValue("color"); },
                        cssText: "",
                    },
                    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
                    setAttribute(k, v) { attrs.set(k, String(v)); if (k === "id") this.id = String(v); },
                    hasAttribute(k) { return attrs.has(k); },
                    removeAttribute(k) { attrs.delete(k); },
                    appendChild(c) { if (c) { c.parentElement = this; c.parentNode = this; ch.push(c); } return c; },
                    append(...cs) { cs.forEach((c) => this.appendChild(c)); },
                    prepend(c) { if (c) { c.parentElement = this; c.parentNode = this; ch.unshift(c); } return c; },
                    addEventListener() {},
                    removeEventListener() {},
                    getBoundingClientRect: () => opts.rect || { left: 0, top: 0, width: 640, height: 600, right: 640, bottom: 600 },
                    getContext: () => null,
                    pause() {}, play() { return Promise.resolve(); }, load() {},
                    matches(sel) {
                        for (const p of String(sel).split(",").map((s) => s.trim())) {
                            if (!p) continue;
                            if (/^[a-z0-9-]+$/i.test(p) && this.tagName === p.toUpperCase()) return true;
                            if (p.startsWith("#") && this.id === p.slice(1)) return true;
                            if (p.startsWith(".") && clsSet.has(p.slice(1))) return true;
                            const am = /^\[([^=\]]+)(?:="([^"]*)")?\]$/.exec(p);
                            if (am && attrs.has(am[1]) && (am[2] === undefined || attrs.get(am[1]) === am[2])) return true;
                        }
                        return false;
                    },
                    closest(sel) {
                        let cur = this;
                        while (cur && cur.nodeType === 1) {
                            if (cur.matches && cur.matches(sel)) return cur;
                            cur = cur.parentElement;
                        }
                        return null;
                    },
                    querySelectorAll(sel) {
                        const s = String(sel || "");
                        if (opts.isFileViewer && s.includes("span, [style*='color']")) monacoSpanQueries50++;
                        if (s.includes("data-browser-hole")) browserHoleQueries50++;
                        const out = [];
                        const walk = (n) => {
                            for (const c of n.children || []) {
                                if (c.matches && c.matches(s)) out.push(c);
                                walk(c);
                            }
                        };
                        walk(this);
                        return out;
                    },
                    querySelector(sel) {
                        if (opts.trackPaneQuery) parentPaneQueries50++;
                        return this.querySelectorAll(sel)[0] || null;
                    },
                    attachShadow() {
                        const sr = mkEl50("shadow-root");
                        sr.getElementById = (id) => sr.querySelector("#" + id);
                        this.shadowRoot = sr;
                        return sr;
                    },
                };
                return el;
            };

            const html50 = mkEl50("html");
            const head50 = mkEl50("head");
            const body50 = mkEl50("body");
            html50.append(head50, body50);
            const split50 = mkEl50("div", { attrs: { "data-split-panes": "true" } });
            const pane50 = mkEl50("div", { attrs: { "data-tiling-pane": "true" }, trackPaneQuery: true });
            const paneInner50 = mkEl50("div", { trackPaneQuery: true });
            const diffDetail50 = mkEl50("div", { classes: ["file-viewer-root", "diff-view-mode-detail"], isFileViewer: true });
            for (let i = 0; i < 60; i++) {
                const row = mkEl50("div", { attrs: { "data-diff-type": "insert" }, text: `+ line ${i}` });
                row.appendChild(mkEl50("span", { style: { color: "#1e293b" }, text: "tok", trackExistingColorRead: true }));
                diffDetail50.appendChild(row);
            }
            const monacoDiff50 = mkEl50("div", { classes: ["monaco-diff-editor"] });
            for (let i = 0; i < 40; i++) {
                monacoDiff50.appendChild(mkEl50("span", { style: { color: "#1e293b" }, text: `m${i}` }));
            }
            diffDetail50.appendChild(monacoDiff50);
            paneInner50.appendChild(diffDetail50);
            pane50.appendChild(paneInner50);
            split50.appendChild(pane50);
            body50.appendChild(split50);

            const doc50 = {
                documentElement: html50, head: head50, body: body50, hidden: false, visibilityState: "visible",
                getElementById: (id) => html50.querySelector("#" + id),
                querySelector: (s) => html50.querySelector(s),
                querySelectorAll: (s) => html50.querySelectorAll(s),
                createElement: (t) => mkEl50(t),
                createElementNS: (_ns, t) => mkEl50(t),
                addEventListener() {}, removeEventListener() {},
            };
            const win50 = {
                innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1, document: doc50,
                matchMedia: () => ({ matches: false, addEventListener() {} }),
                addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
                CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
                getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1", backgroundColor: "rgba(0,0,0,0)", color: "rgb(241,245,249)" }),
            };
            win50.window = win50;
            const sb50 = {
                window: win50, globalThis: null, document: doc50, self: win50,
                console, Math, Date, JSON, Number, String, Boolean, Array, Object, Set, Map, WeakMap, RegExp, Promise, Error,
                parseInt, parseFloat, isNaN, isFinite, encodeURIComponent, decodeURIComponent,
                setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
                requestAnimationFrame: (fn) => { rafQueue50.push(fn); return rafQueue50.length; },
                cancelAnimationFrame() {},
                MutationObserver: function (cb) { const o = { cb, targets: [], observe(t) { this.targets.push(t); }, disconnect() {}, takeRecords: () => [] }; obsList50.push(o); return o; },
                EventSource: function () { return { addEventListener() {}, close() {} }; },
                CustomEvent: win50.CustomEvent,
                localStorage: { getItem: () => null, setItem() {} },
                __AGY_WP_BOOT__: { port: 0, baseTheme: { accentRgb: "96, 165, 250", tintRgb: "12, 14, 20", uiFont: "Segoe UI", monoFont: "Consolas", fontSize: "14px" }, initialConfig: { themeMode: "dark", wallpaperEnabled: false } },
                __AgyContrast: contrast,
                DEFAULT_CONFIG: {},
            };
            sb50.globalThis = sb50;
            vm.runInNewContext("(() => {\n" + bhJs50 + "\n" + stJs50 + "\n" + trJs50 + "\nwindow.__agyTest50 = { syncEditorPaneTags, adaptCodeSyntaxColors };\n})();", sb50, { filename: "diff.perf50.test.js" });

            // 1) syncEditorPaneTags must deduplicate ancestor walks across 60 [data-diff-type] rows
            parentPaneQueries50 = 0;
            sb50.window.__agyTest50.syncEditorPaneTags(doc50);
            assert.strictEqual(pane50.getAttribute("data-agy-editor-pane"), "1");
            assert(parentPaneQueries50 <= 4, `syncEditorPaneTags must prune repeated ancestor walks across 60+ diff rows (got ${parentPaneQueries50} queries)`);

            // 2) Full-box adaptCodeSyntaxColors must NOT call querySelectorAll("span, [style*='color']") on a container holding .monaco-diff-editor
            monacoSpanQueries50 = 0;
            sb50.window.__agyTest50.adaptCodeSyntaxColors(doc50, [diffDetail50]);
            assert.strictEqual(monacoSpanQueries50, 0, "adaptCodeSyntaxColors must walk non-Monaco nodes cleanly instead of running querySelectorAll over 10k+ Monaco tokens");

            // 3) Partial scrolled diff row must NEVER escalate to scanning existing 60 rows in .diff-view-mode-detail
            existingDiffRowColorReads50 = 0;
            const scrolledRow50 = mkEl50("div", { attrs: { "data-diff-type": "insert" }, text: "+ new line" });
            const scrolledSpan50 = mkEl50("span", { style: { color: "#1e293b" }, text: "kw" });
            scrolledRow50.appendChild(scrolledSpan50);
            diffDetail50.appendChild(scrolledRow50);
            sb50.window.__agyTest50.adaptCodeSyntaxColors(doc50, [scrolledRow50]);
            assert.strictEqual(existingDiffRowColorReads50, 0, "Scoped adaptCodeSyntaxColors on a scrolled diff row must NEVER re-scan the 60 existing diff rows");
            assert.strictEqual(scrolledSpan50.getAttribute("data-agy-code-adapted"), "1", "Scrolled diff row span must still be WCAG-adapted");

            // 4) codeSyntaxObserver must NOT trigger browserHole or editorPane full-rescan on scrolled diff rows or virtual-scroll style transforms inside tagged pane
            const syntaxObs50 = obsList50.find((o) => o.targets.includes(body50) && o.cb.toString().includes("HIGH_CHURN_IGNORE_SEL"));
            assert(syntaxObs50, "codeSyntaxObserver must be attached");
            rafQueue50.length = 0;
            browserHoleQueries50 = 0;
            parentPaneQueries50 = 0;
            syntaxObs50.cb([
                { type: "childList", target: diffDetail50, addedNodes: [scrolledRow50], removedNodes: [] },
                { type: "attributes", attributeName: "style", target: scrolledRow50, addedNodes: [], removedNodes: [] },
                { type: "childList", target: diffDetail50, addedNodes: [], removedNodes: [scrolledRow50] },
            ]);
            while (rafQueue50.length > 0) rafQueue50.shift()();
            assert.strictEqual(browserHoleQueries50, 0, "Virtual diff scroll/close mutations inside tagged diff pane must NOT query [data-browser-hole]");
            assert.strictEqual(parentPaneQueries50, 0, "Virtual diff scroll rows inside tagged diff pane must NOT re-run syncEditorPaneTags");
        }

        // [51/51] Parallax GPU optimization invariants: zero per-frame 2D canvas redraws, zero CSS var Style Recalc, cached viewport/metrics, FPS throttle, fast settle & blur/hidden cleanup
        {
            console.log("[51/51] Testing parallax GPU optimization invariants (static particle planes, direct transform, cached metrics, FPS throttle & blur/hidden stop)...");
            const wpLayerCss51 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/wallpaperLayer.css"), "utf8");
            const ideCss51 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/ideSurfaces.css"), "utf8");
            const modCss51 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/modalsAndPopovers.css"), "utf8");
            const bhJs51 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/browserHoleChrome.js"), "utf8");
            const stJs51 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/surfaceTagger.js"), "utf8");
            const trJs51 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/themeRuntime.js"), "utf8");

            // 1) CSS invariants: no 3D perspective/rotateX/rotateY or per-frame --agy-parallax-* vars; parallax blur budget rules present
            assert(!wpLayerCss51.includes("perspective(") && !wpLayerCss51.includes("rotateX(") && !wpLayerCss51.includes("rotateY("), "wallpaperLayer.css must not apply costly 3D perspective/rotateX/rotateY warp on full-screen media");
            assert(!wpLayerCss51.includes("--agy-parallax-"), "wallpaperLayer.css must not depend on per-frame --agy-parallax-* CSS custom properties");
            assert(wpLayerCss51.includes("#agy-parallax-particles") && wpLayerCss51.includes("#agy-parallax-particles-fg"), "wallpaperLayer.css must style both pre-rendered particle depth layers");
            assert(ideCss51.includes('html[data-agy-parallax="1"]:not([data-agy-no-blur="1"]):not([data-agy-blur-skip="1"])') && ideCss51.includes("min(var(--agy-panel-blur, 20px), 8px)"), "ideSurfaces.css must cap structural backdrop-filter blur and skip per-bubble blur during parallax");
            assert(modCss51.includes('html[data-agy-parallax="1"]:not([data-agy-no-blur="1"]):not([data-agy-blur-skip="1"])') && modCss51.includes(".bg-card") && modCss51.includes("min(var(--agy-panel-blur, 20px), 8px)"), "modalsAndPopovers.css must skip per-card blur and cap chrome blur during parallax");

            // 2) Runtime VM test with instrumented canvas, style.setProperty, getPropertyValue, innerWidth/innerHeight, and rAF queue
            const stats51 = {
                arc: 0, clearRect: 0, fill: 0,
                layerSetProp: 0, accentReads: 0,
                viewportReads: 0, rafCancellations: 0,
            };
            const winEvs51 = new Map();
            const docEvs51 = new Map();
            const rafQueue51 = [];
            let nextRafId51 = 1;
            let curWidth51 = 1280;
            let curHeight51 = 800;

            const mkEl51 = (tag) => {
                const smap = new Map();
                const attrs = new Map();
                const ch = [];
                const el = {
                    nodeType: 1, tagName: String(tag).toUpperCase(), id: "", children: ch, dataset: {}, hidden: false,
                    width: 0, height: 0, textContent: "", innerHTML: "", isConnected: true,
                    style: {
                        display: "", opacity: "", transform: "", willChange: "", filter: "", colorScheme: "",
                        setProperty(k, v) {
                            if (el.id === "agy-wallpaper-layer") stats51.layerSetProp++;
                            smap.set(k, String(v));
                        },
                        getPropertyValue(k) {
                            if (el.tagName === "HTML" && k === "--agy-accent-rgb") stats51.accentReads++;
                            return smap.get(k) || "";
                        },
                        removeProperty(k) { smap.delete(k); },
                    },
                    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
                    setAttribute(k, v) { attrs.set(k, String(v)); if (k === "id") el.id = String(v); },
                    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
                    removeAttribute(k) { attrs.delete(k); },
                    hasAttribute(k) { return attrs.has(k); },
                    appendChild(c) { if (c) { c.parentElement = el; ch.push(c); } return c; },
                    prepend(c) { if (c) { c.parentElement = el; ch.unshift(c); } },
                    append(...ns) { ns.forEach((c) => el.appendChild(c)); },
                    addEventListener() {}, removeEventListener() {},
                    pause() {}, play: () => Promise.resolve(), load() {},
                    getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 30, right: 100, bottom: 30 }),
                    attachShadow() {
                        const sr = mkEl52("shadow");
                        const dummyCache = new Map();
                        const getDummy = (s) => {
                            if (!dummyCache.has(s)) {
                                const d = mkEl52("div");
                                d.querySelectorAll = () => [];
                                d.querySelector = (sub) => getDummy(sub);
                                dummyCache.set(s, d);
                            }
                            return dummyCache.get(s);
                        };
                        sr.getElementById = (sid) => sr.querySelector("#" + sid);
                        sr.querySelector = (s) => getDummy(s);
                        sr.querySelectorAll = () => [];
                        this.shadowRoot = sr;
                        return sr;
                    },
                    matches(sel) {
                        if (sel.startsWith("#")) return el.id === sel.slice(1);
                        return el.tagName.toLowerCase() === sel.toLowerCase();
                    },
                    closest: () => null,
                    contains: () => false,
                    querySelectorAll(sel) {
                        const out = [];
                        const walk = (n) => {
                            for (const c of n.children || []) {
                                if (c.matches && c.matches(sel)) out.push(c);
                                walk(c);
                            }
                        };
                        walk(el);
                        return out;
                    },
                    querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
                    getContext(type) {
                        if (type !== "2d") return null;
                        return {
                            setTransform() {},
                            clearRect() { stats51.clearRect++; },
                            beginPath() {},
                            arc() { stats51.arc++; },
                            fill() { stats51.fill++; },
                            fillRect() {},
                            stroke() {},
                            moveTo() {},
                            lineTo() {},
                        };
                    },
                };
                return el;
            };

            const html51 = mkEl51("html");
            const head51 = mkEl51("head");
            const body51 = mkEl51("body");
            html51.append(head51, body51);
            const doc51 = {
                documentElement: html51, head: head51, body: body51, hidden: false, visibilityState: "visible",
                createElement: (t) => mkEl51(t),
                getElementById: (id) => html51.querySelector("#" + id),
                querySelector: (s) => html51.querySelector(s),
                querySelectorAll: (s) => html51.querySelectorAll(s),
                addEventListener(ev, fn) { if (!docEvs51.has(ev)) docEvs51.set(ev, []); docEvs51.get(ev).push(fn); },
                removeEventListener() {},
                dispatchEvent(ev) { for (const fn of [...(docEvs51.get(ev.type) || [])]) fn(ev); },
            };
            const win51 = {
                devicePixelRatio: 1.5,
                document: doc51,
                get innerWidth() { stats51.viewportReads++; return curWidth51; },
                get innerHeight() { stats51.viewportReads++; return curHeight51; },
                matchMedia: () => ({ matches: true, addEventListener() {} }),
                addEventListener(ev, fn) { if (!winEvs51.has(ev)) winEvs51.set(ev, []); winEvs51.get(ev).push(fn); },
                removeEventListener() {},
                dispatchEvent(ev) { for (const fn of [...(winEvs51.get(ev.type) || [])]) fn(ev); },
                CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
            };
            win51.window = win51;
            const sb51 = {
                window: win51, self: win51, document: doc51,
                __AgyContrast: contrast,
                __AGY_WP_BOOT__: {
                    port: 0, apiToken: "t51",
                    baseTheme: { accentRgb: "96, 165, 250", tintRgb: "12, 14, 20", uiFont: "Segoe UI" },
                    initialBgMode: "wallpaper", initialWallpaperEnabled: true, initialTabVisible: true,
                    initialConfig: { parallaxEnabled: true, parallaxStrength: 1.5, reduceMotion: false, pauseVideoOnBlur: false, weatherMode: "off" },
                },
                CustomEvent: win51.CustomEvent,
                MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } },
                EventSource: class { addEventListener() {} close() {} },
                localStorage: { getItem: () => null, setItem() {} },
                requestAnimationFrame: (fn) => {
                    const id = nextRafId51++;
                    rafQueue51.push({ id, fn, cancelled: false });
                    return id;
                },
                cancelAnimationFrame: (id) => {
                    stats51.rafCancellations++;
                    for (const item of rafQueue51) { if (item.id === id) item.cancelled = true; }
                },
                setTimeout: () => 1, clearTimeout() {}, setInterval: () => 1, clearInterval() {},
                console, Math, Date, Number, String, Boolean, Array, Object, Set, Map, WeakMap, JSON, RegExp, Error, Promise, parseInt, parseFloat, isNaN, isFinite, encodeURIComponent,
            };
            sb51.globalThis = sb51;
            vm.runInNewContext("(() => {\n" + bhJs51 + "\n" + stJs51 + "\n" + trJs51 + "\n})();", sb51, { filename: "parallax.gpu51.test.js" });

            const api51 = win51.__agyThemeApi;
            const layer51 = html51.querySelector("#agy-wallpaper-layer");
            const bgVid51 = layer51.querySelector("video");
            const sceneImg51 = layer51.querySelector("img");
            const shader51 = layer51.querySelector("#agy-shader-canvas");
            const pFar51 = layer51.querySelector("#agy-parallax-particles");
            const pNear51 = layer51.querySelector("#agy-parallax-particles-fg");

            // Initial pre-render painted 42 particles ONCE across both planes at 1x DPR (+96px overscan pad)
            assert.strictEqual(stats51.arc, 42, `Initial parallax paint must draw 42 static particles once (got ${stats51.arc})`);
            assert.strictEqual(stats51.clearRect, 2, `Initial parallax paint must clear both plane canvases once (got ${stats51.clearRect})`);
            assert.strictEqual(pFar51.width, 1280 + 192, "Particle canvas must use 1x DPR + overscan pad instead of 1.5x DPR");
            assert.strictEqual(pNear51.width, 1280 + 192, "Foreground particle canvas must use 1x DPR + overscan pad");
            assert.strictEqual(stats51.layerSetProp, 0, "Parallax must NEVER set CSS variables on #agy-wallpaper-layer");

            // Reset counters and run pointermove + multi-frame rAF animation until settled
            stats51.arc = 0;
            stats51.clearRect = 0;
            stats51.fill = 0;
            stats51.layerSetProp = 0;
            stats51.accentReads = 0;
            stats51.viewportReads = 0;
            rafQueue51.length = 0;

            const stepRaf51 = (ts) => {
                const item = rafQueue51.shift();
                if (item && !item.cancelled) item.fn(ts);
            };

            // Move pointer across viewport -> verify adaptive 144Hz/240Hz frame throttle + zero canvas redraws + zero CSS var writes + zero viewport/accent reads
            win51.dispatchEvent({ type: "pointermove", clientX: 1180, clientY: 120 });
            assert.strictEqual(api51.getFxRuntimeSnapshot().rafScheduled, true, "pointermove must schedule rAF");
            stepRaf51(1000);
            const tfAfter1000 = bgVid51.style.transform;
            assert(tfAfter1000.includes("translate3d(") && tfAfter1000.includes("scale("), "Active bgVideo must receive direct 2D translate3d+scale transform");
            assert.strictEqual(bgVid51.style.willChange, "transform", "Active bgVideo must set will-change: transform");
            assert.strictEqual(sceneImg51.style.transform, "", "Inactive sceneImg must NOT receive transform");
            assert.strictEqual(shader51.style.transform, "", "Inactive shaderCanvas must NOT receive transform");
            assert(pFar51.style.transform.includes("translate3d(") && pNear51.style.transform.includes("translate3d("), "Both particle layers must shift via direct translate3d");
            assert.notStrictEqual(pFar51.style.transform, pNear51.style.transform, "Far and near particle planes must move at distinct counter-phase depths");

            // Sub-15ms burst (simulating 144Hz/240Hz monitor): must skip redundant render and keep rAF scheduled
            stepRaf51(1007);
            assert.strictEqual(bgVid51.style.transform, tfAfter1000, "Sub-15ms rAF tick (144Hz/240Hz burst) must be throttled without re-updating transform");
            assert.strictEqual(api51.getFxRuntimeSnapshot().rafScheduled, true, "Throttled tick must keep rAF scheduled for next ~60fps slot");

            // Next >=15ms slot updates smoothly and converges cleanly to parallaxSettled=true within 25 frames
            let curTs51 = 1020;
            let ticks51 = 0;
            while (rafQueue51.length > 0 && ticks51 < 30) {
                stepRaf51(curTs51);
                curTs51 += 20;
                ticks51++;
            }
            assert(ticks51 < 25, `Parallax must settle rapidly within <25 frames (took ${ticks51})`);
            assert.strictEqual(api51.getFxRuntimeSnapshot().parallaxSettled, true, "Parallax must mark parallaxSettled=true on convergence");
            assert.strictEqual(api51.getFxRuntimeSnapshot().rafScheduled, false, "Settled parallax must stop rAF loop completely");
            assert.strictEqual(stats51.arc, 0, "Pointer movement rAF loop must perform ZERO 2D canvas arc() redraws");
            assert.strictEqual(stats51.clearRect, 0, "Pointer movement rAF loop must perform ZERO 2D canvas clearRect() calls");
            assert.strictEqual(stats51.fill, 0, "Pointer movement rAF loop must perform ZERO 2D canvas fill() calls");
            assert.strictEqual(stats51.layerSetProp, 0, "Pointer movement rAF loop must perform ZERO CSS variable setProperty() calls on #agy-wallpaper-layer");
            assert.strictEqual(stats51.accentReads, 0, "Pointer movement rAF loop must perform ZERO getPropertyValue('--agy-accent-rgb') reads");
            assert.strictEqual(stats51.viewportReads, 0, "Pointer movement & rAF loop must use cached viewport dimensions (0 innerWidth/innerHeight reads)");

            // mouseleave (e.g. moving pointer up to TabBar) must preserve current parallax pose without recentering drift
            const preLeaveSnap51 = api51.getFxRuntimeSnapshot();
            win51.dispatchEvent({ type: "mouseleave" });
            assert.strictEqual(api51.getFxRuntimeSnapshot().rafScheduled, false, "mouseleave must NOT schedule recentering drift rAF");
            assert.strictEqual(api51.getFxRuntimeSnapshot().parallaxX, preLeaveSnap51.parallaxX, "mouseleave must preserve parallaxX");
            assert.strictEqual(api51.getFxRuntimeSnapshot().parallaxY, preLeaveSnap51.parallaxY, "mouseleave must preserve parallaxY");

            // Resize updates cached viewport & repaints static particles exactly once
            curWidth51 = 2560;
            curHeight51 = 1440;
            const prevNow51 = sb51.Date.now;
            sb51.Date.now = () => 999999;
            try {
                win51.dispatchEvent({ type: "resize" });
            } finally {
                sb51.Date.now = prevNow51;
            }
            assert.strictEqual(api51.getFxRuntimeSnapshot().cachedViewportWidth, 2560, "resize must refresh cached viewport width");
            assert.strictEqual(api51.getFxRuntimeSnapshot().cachedViewportHeight, 1440, "resize must refresh cached viewport height");
            assert.strictEqual(stats51.arc, 42, "resize must repaint static particles once for new viewport");

            // OS window blur (even with pauseVideoOnBlur: false) immediately stops rAF and releases canvas GPU memory
            win51.dispatchEvent({ type: "pointermove", clientX: 200, clientY: 200 });
            assert.strictEqual(api51.getFxRuntimeSnapshot().rafScheduled, true);
            const cancelsBeforeBlur51 = stats51.rafCancellations;
            win51.dispatchEvent(new win51.CustomEvent("agy-host-focus", { detail: { focused: false } }));
            assert.strictEqual(api51.getFxRuntimeSnapshot().parallaxActive, false, "OS window blur must immediately deactivate parallax even when pauseVideoOnBlur=false");
            assert.strictEqual(api51.getFxRuntimeSnapshot().rafScheduled, false, "OS window blur must immediately stop rAF");
            assert(stats51.rafCancellations > cancelsBeforeBlur51, "OS window blur must call cancelAnimationFrame");
            assert.strictEqual(pFar51.style.display, "none", "OS window blur must hide far particle canvas");
            assert.strictEqual(pNear51.style.display, "none", "OS window blur must hide foreground particle canvas");
            assert.strictEqual(pFar51.width, 0, "OS window blur must release far particle canvas backing store");
            assert.strictEqual(pNear51.width, 0, "OS window blur must release foreground particle canvas backing store");
            assert(bgVid51.style.transform.includes("translate3d("), "OS window blur must preserve active media transform pose (zero snap/zoom jump)");
            assert.strictEqual(bgVid51.style.willChange, "", "OS window blur must clear active media will-change");

            // Pointer movement while blurred must NOT schedule rAF
            win51.dispatchEvent({ type: "pointermove", clientX: 900, clientY: 500 });
            assert.strictEqual(api51.getFxRuntimeSnapshot().rafScheduled, false, "pointermove while window unfocused must not schedule rAF");

            // Restore focus -> then hidden document (visibilitychange) immediately stops rAF & clears resources
            win51.dispatchEvent(new win51.CustomEvent("agy-host-focus", { detail: { focused: true } }));
            win51.dispatchEvent({ type: "pointermove", clientX: 300, clientY: 300 });
            assert.strictEqual(api51.getFxRuntimeSnapshot().rafScheduled, true);
            doc51.hidden = true;
            doc51.visibilityState = "hidden";
            doc51.dispatchEvent({ type: "visibilitychange" });
            assert.strictEqual(api51.getFxRuntimeSnapshot().parallaxActive, false, "Hidden document visibilitychange must deactivate parallax");
            assert.strictEqual(api51.getFxRuntimeSnapshot().rafScheduled, false, "Hidden document visibilitychange must stop rAF immediately");
            assert.strictEqual(pFar51.width, 0, "Hidden document must release particle canvas memory");

            // Restore visibility -> test shader & solid mode active target isolation
            doc51.hidden = false;
            doc51.visibilityState = "visible";
            doc51.dispatchEvent({ type: "visibilitychange" });
            api51.setState({ bgMode: "shader" });
            api51.simulateParallaxPointer(0.5, 0.5);
            assert(shader51.style.transform.includes("translate3d("), "Shader mode must apply direct parallax transform on #agy-shader-canvas");
            assert.strictEqual(bgVid51.style.transform, "", "Shader mode must clear bgVideo transform");
            api51.setState({ bgMode: "solid" });
            api51.simulateParallaxPointer(0.5, 0.5);
            assert.strictEqual(bgVid51.style.transform, "", "Solid mode must NOT transform hidden bgVideo");
            assert.strictEqual(sceneImg51.style.transform, "", "Solid mode must NOT transform hidden sceneImg");
            assert.strictEqual(shader51.style.transform, "", "Solid mode must NOT transform hidden shaderCanvas");
        }

        // [52/52] iGPU idle/blur pause, stable backdrop-filter FX budget, weather sprite/batch scaling & hidden 4K video decoder detach
        {
            console.log("[52/52] Testing iGPU blur-pause, stable backdrop-filter FX budget, weather scaling/batching & hidden video detach...");
            const wpLayerCss52 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/wallpaperLayer.css"), "utf8");
            const ideCss52 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/ideSurfaces.css"), "utf8");
            const modCss52 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/modalsAndPopovers.css"), "utf8");
            const shellCss52 = fs.readFileSync(path.join(ROOT, "customization/agy/shell/shell.css"), "utf8");
            const sharedThemeJs52 = fs.readFileSync(path.join(ROOT, "customization/agy/shell/sharedTheme.js"), "utf8");

            assert(wpLayerCss52.includes('html[data-agy-window-blurred="1"] :not(.animate-spin):not([data-agy-spinner="1"])') && wpLayerCss52.includes("animation-play-state: paused !important"), "wallpaperLayer.css must pause non-spinner CSS animations when host window loses focus");
            assert(shellCss52.includes('html[data-agy-window-blurred="1"] *') && shellCss52.includes("animation-play-state: paused !important"), "shell.css must pause Tabbar/Picker CSS animations when host window loses focus");
            assert(ideCss52.includes('html[data-agy-fx-budget="1"]:not([data-agy-no-blur="1"]):not([data-agy-blur-skip="1"])'), "ideSurfaces.css must apply persistent data-agy-fx-budget blur cap independently of parallax");
            assert(modCss52.includes('html[data-agy-fx-budget="1"]:not([data-agy-no-blur="1"]):not([data-agy-blur-skip="1"])') && modCss52.includes('[data-testid*="browser-toolbar"]') && modCss52.includes('[data-testid*="drawer"]'), "modalsAndPopovers.css must enforce persistent data-agy-fx-budget blur cap including drawers & browser toolbars");
            assert(/\.surface-composer\[data-agy-agent-pulse="1"\]\[data-agy-agent-state="working"\]::before[\s\S]*?will-change:\s*opacity/.test(ideCss52), "Agent Pulse working ::before must hint will-change: opacity");

            const wxStats52 = { stroke: 0, fill: 0, drawImage: 0, moveTo: 0, arc: 0, pauseCalls: 0, loadCalls: 0, removedSrc: 0 };
            const timers52 = [];
            let nextTid52 = 1;
            const winEvs52 = new Map();
            const docEvs52 = new Map();
            const rafQueue52 = [];
            let nextRaf52 = 1;

            const mkEl52 = (tag) => {
                const smap = new Map();
                const attrs = new Map();
                const ch = [];
                const el = {
                    nodeType: 1, tagName: String(tag).toUpperCase(), id: "", children: ch, dataset: {}, hidden: false,
                    width: 0, height: 0, textContent: "", innerHTML: "", isConnected: true,
                    src: "", currentSrc: "", paused: true, currentTime: 2.5, duration: 10, readyState: 4, videoWidth: 3840, videoHeight: 2160,
                    style: {
                        display: "", opacity: "", transform: "", willChange: "", filter: "", colorScheme: "",
                        setProperty(k, v) { smap.set(k, String(v)); },
                        getPropertyValue(k) { return smap.get(k) || ""; },
                        removeProperty(k) { smap.delete(k); },
                    },
                    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
                    setAttribute(k, v) { attrs.set(k, String(v)); if (k === "id") el.id = String(v); },
                    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
                    removeAttribute(k) {
                        attrs.delete(k);
                        if (k === "src") { el.src = ""; el.currentSrc = ""; wxStats52.removedSrc++; }
                    },
                    hasAttribute(k) { return attrs.has(k); },
                    appendChild(c) { if (c) { c.parentElement = el; ch.push(c); } return c; },
                    prepend(c) { if (c) { c.parentElement = el; ch.unshift(c); } },
                    append(...ns) { ns.forEach((c) => el.appendChild(c)); },
                    addEventListener() {}, removeEventListener() {},
                    pause() { el.paused = true; wxStats52.pauseCalls++; },
                    play: () => { el.paused = false; return Promise.resolve(); },
                    load() { wxStats52.loadCalls++; },
                    getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 30, right: 100, bottom: 30 }),
                    attachShadow() {
                        const sr = mkEl52("shadow");
                        const dummyCache = new Map();
                        const getDummy = (s) => {
                            if (!dummyCache.has(s)) {
                                const d = mkEl52("div");
                                d.querySelectorAll = () => [];
                                d.querySelector = (sub) => getDummy(sub);
                                dummyCache.set(s, d);
                            }
                            return dummyCache.get(s);
                        };
                        sr.getElementById = (sid) => sr.querySelector("#" + sid);
                        sr.querySelector = (s) => getDummy(s);
                        sr.querySelectorAll = () => [];
                        this.shadowRoot = sr;
                        return sr;
                    },
                    matches(sel) {
                        if (sel.startsWith("#")) return el.id === sel.slice(1);
                        return el.tagName.toLowerCase() === sel.toLowerCase();
                    },
                    closest: () => null, contains: () => false,
                    querySelectorAll(sel) {
                        const out = [];
                        const walk = (n) => { for (const c of n.children || []) { if (c.matches?.(sel)) out.push(c); walk(c); } };
                        walk(el);
                        return out;
                    },
                    querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
                    getContext(type) {
                        if (type !== "2d") return null;
                        const isWeatherCanvas = el.id === "agy-weather-canvas";
                        return {
                            setTransform() {},
                            clearRect() {},
                            beginPath() {},
                            closePath() {},
                            arc() { if (isWeatherCanvas) wxStats52.arc++; },
                            moveTo() { if (isWeatherCanvas) wxStats52.moveTo++; },
                            lineTo() {},
                            quadraticCurveTo() {},
                            ellipse() {},
                            stroke() { if (isWeatherCanvas) wxStats52.stroke++; },
                            fill() { if (isWeatherCanvas) wxStats52.fill++; },
                            fillRect() {},
                            drawImage() { if (isWeatherCanvas) wxStats52.drawImage++; },
                            createLinearGradient() { return { addColorStop() {} }; },
                            createRadialGradient() { return { addColorStop() {} }; },
                            createImageData(w, h) { return { data: new Uint8ClampedArray(w * h * 4) }; },
                            putImageData() {},
                        };
                    },
                };
                return el;
            };

            const html52 = mkEl52("html");
            const head52 = mkEl52("head");
            const body52 = mkEl52("body");
            html52.append(head52, body52);
            const doc52 = {
                documentElement: html52, head: head52, body: body52, hidden: false, visibilityState: "visible",
                createElement: (t) => mkEl52(t),
                getElementById: (id) => html52.querySelector("#" + id),
                querySelector: (s) => html52.querySelector(s),
                querySelectorAll: (s) => html52.querySelectorAll(s),
                addEventListener(ev, fn) { if (!docEvs52.has(ev)) docEvs52.set(ev, []); docEvs52.get(ev).push(fn); },
                removeEventListener() {},
                dispatchEvent(ev) { for (const fn of [...(docEvs52.get(ev.type) || [])]) fn(ev); },
            };
            const win52 = {
                devicePixelRatio: 1.5, innerWidth: 1920, innerHeight: 1080, document: doc52,
                matchMedia: () => ({ matches: true, addEventListener() {} }),
                addEventListener(ev, fn) { if (!winEvs52.has(ev)) winEvs52.set(ev, []); winEvs52.get(ev).push(fn); },
                removeEventListener() {},
                dispatchEvent(ev) { for (const fn of [...(winEvs52.get(ev.type) || [])]) fn(ev); },
                CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
            };
            win52.window = win52;
            const sb52 = {
                window: win52, self: win52, document: doc52,
                __AgyContrast: contrast,
                __AGY_WP_BOOT__: {
                    port: 12345, apiToken: "tok_52",
                    baseTheme: { accentRgb: "96, 165, 250", tintRgb: "12, 14, 20", uiFont: "Segoe UI" },
                    initialBgMode: "wallpaper", initialWallpaperEnabled: true, initialTabVisible: true,
                    initialMedia: { kind: "video", src: "http://127.0.0.1:12345/stream/0?t=tok_52" },
                    initialConfig: {
                        bgMode: "wallpaper", staticWallpaperMode: false, pauseVideoOnBlur: true,
                        parallaxEnabled: false, weatherMode: "off", videoBlur: 0, videoSat: 1.5, videoContrast: 1.15,
                    },
                },
                CustomEvent: win52.CustomEvent,
                MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } },
                EventSource: class { addEventListener() {} close() {} },
                localStorage: { getItem: () => null, setItem() {} },
                fetch: (url) => {
                    const u = String(url || "");
                    if (u.includes("/list")) {
                        return Promise.resolve({ ok: true, json: () => Promise.resolve({ videos: [{ id: "v52", index: 0, kind: "video", title: "v52.mp4" }] }) });
                    }
                    if (u.includes("/config") && !u.includes("/extras/")) {
                        return Promise.resolve({ ok: true, json: () => Promise.resolve({ bgMode: "wallpaper", currentId: "v52", staticWallpaperMode: false, pauseVideoOnBlur: true, parallaxEnabled: false, weatherMode: "off", videoBlur: 0, videoSat: 1.5, videoContrast: 1.15 }) });
                    }
                    return Promise.resolve({ ok: true, json: () => Promise.resolve({ videos: [], fonts: [] }) });
                },
                requestAnimationFrame: (fn) => { const id = nextRaf52++; rafQueue52.push({ id, fn, cancelled: false }); return id; },
                cancelAnimationFrame: (id) => { for (const r of rafQueue52) if (r.id === id) r.cancelled = true; },
                setTimeout: (fn, ms) => { const item = { id: nextTid52++, fn, ms: Number(ms) || 0, cleared: false }; timers52.push(item); return item.id; },
                clearTimeout: (id) => { for (const t of timers52) if (t.id === id) t.cleared = true; },
                setInterval: () => 1, clearInterval() {},
                console, Math, Date, Number, String, Boolean, Array, Object, Set, Map, WeakMap, JSON, RegExp, Error, Promise, Float32Array, Uint8ClampedArray, Uint8Array, parseInt, parseFloat, isNaN, isFinite, encodeURIComponent,
            };
            sb52.globalThis = sb52;
            vm.runInNewContext(wp.buildInjectedJs("default", wp.BASE_THEME, 12345, "tok_52"), sb52, { filename: "igpu52.test.js" });
            for (let m = 0; m < 10; m++) await Promise.resolve();
            while (rafQueue52.length > 0) {
                const r52 = rafQueue52.shift();
                if (r52 && !r52.cancelled) r52.fn(1000);
            }

            const api52 = win52.__agyThemeApi;
            const wpLayer52 = html52.querySelector("#agy-wallpaper-layer");
            const bgVid52 = wpLayer52 && wpLayer52.children.find((c) => c.tagName === "VIDEO");
            assert(bgVid52, "bgVideo element must mount inside #agy-wallpaper-layer");

            // 1) videoBlur === 0 omits redundant blur(0px) from filter string
            api52.setState({ bgMode: "wallpaper", staticWallpaperMode: false, pauseVideoOnBlur: true, parallaxEnabled: false, weatherMode: "off", videoBlur: 0, videoSat: 1.5, videoContrast: 1.15 });
            assert.strictEqual(bgVid52.style.filter, "saturate(1.5) contrast(1.15)", "bgVideo filter must omit blur(0px) when videoBlur is 0");
            api52.setState({ videoBlur: 0, videoSat: 1.0, videoContrast: 1.0 });
            assert.strictEqual(bgVid52.style.filter, "none", "Neutral video filters must resolve to 'none' for hardware overlay");

            // 2) Live FX budget stays active across focus/blur (no 8px -> 20px jump); window blur sets data-agy-window-blurred='1'
            assert.strictEqual(html52.dataset.agyFxBudget, "1", "Live video wallpaper must keep data-agy-fx-budget='1'");
            assert.strictEqual(html52.dataset.agyWindowBlurred, undefined);
            win52.dispatchEvent(new win52.CustomEvent("agy-host-focus", { detail: { focused: false } }));
            assert.strictEqual(html52.dataset.agyWindowBlurred, "1", "Unfocused host window must set data-agy-window-blurred='1'");
            assert.strictEqual(html52.dataset.agyFxBudget, "1", "Unfocused host window must KEEP data-agy-fx-budget='1' to prevent 8px -> 20px blur spike");
            win52.dispatchEvent(new win52.CustomEvent("agy-host-focus", { detail: { focused: true } }));
            assert.strictEqual(html52.dataset.agyWindowBlurred, undefined, "Refocusing host window must clear data-agy-window-blurred");

            // Static wallpaper without parallax/weather drops FX budget so full panel blur is preserved
            api52.setState({ staticWallpaperMode: true, parallaxEnabled: false, weatherMode: "off" });
            assert.strictEqual(html52.dataset.agyFxBudget, undefined, "Static wallpaper without parallax/weather must clear data-agy-fx-budget");

            const stepRaf52 = (ts) => {
                const item = rafQueue52.shift();
                if (item && !item.cancelled) item.fn(ts);
            };
            // 3) Weather 1080p render scaling, 4-bucket batching, radial snow sprites & adaptive FPS
            api52.setState({ staticWallpaperMode: false, weatherMode: "fog", weatherIntensity: 1.0 });
            stepRaf52(1000);
            const fogSnap52 = api52.getFxRuntimeSnapshot();
            assert(fogSnap52.weatherCanvasWidth > 0 && fogSnap52.weatherCanvasWidth <= 760 && fogSnap52.weatherCanvasHeight <= 440, `Fog canvas at 1920x1080 must downscale <=760px (got ${fogSnap52.weatherCanvasWidth}x${fogSnap52.weatherCanvasHeight})`);
            assert.strictEqual(fogSnap52.fxTargetFrameMs, 16.67, "Idle fog cadence must run at smooth 60fps (16.67ms)");

            wxStats52.drawImage = 0; wxStats52.arc = 0; wxStats52.fill = 0;
            api52.setState({ weatherMode: "snow", weatherIntensity: 1.0 });
            stepRaf52(1100);
            const snowSnap52 = api52.getFxRuntimeSnapshot();
            assert.strictEqual(snowSnap52.weatherCanvasWidth, 1280, "Snow canvas at 1920x1080 (DPR 1.5) must cap longest edge at 1280px instead of 2880px");
            assert.strictEqual(snowSnap52.weatherCanvasHeight, 720);
            assert.strictEqual(snowSnap52.fxTargetFrameMs, 16.67, "Idle snow cadence must run at smooth 60fps (16.67ms)");
            assert(wxStats52.drawImage >= 200, `Snow must render via pre-rendered bokeh sprite drawImage calls (got ${wxStats52.drawImage})`);
            assert.strictEqual(wxStats52.arc, 0, "Sprite-accelerated snow frame must perform ZERO per-flake ctx.arc calls");

            wxStats52.stroke = 0; wxStats52.moveTo = 0;
            api52.setState({ weatherMode: "rain", weatherIntensity: 1.0 });
            stepRaf52(1200);
            const rainSnap52 = api52.getFxRuntimeSnapshot();
            assert.strictEqual(rainSnap52.fxTargetFrameMs, 16.67, "Idle rain cadence must align to 60fps (16.67ms, 60Hz divisor)");
            assert(rainSnap52.weatherParticleCount >= 240 && wxStats52.moveTo >= 240, "Batched rain must still plot every raindrop streak");
            assert(wxStats52.stroke >= 1 && wxStats52.stroke <= 6, `Batched rain must collapse 270 strokes into <=6 alpha buckets (got ${wxStats52.stroke})`);

            // Moving cursor with parallaxEnabled shifts FX cadence up to 60fps (15ms) while moving
            api52.setState({ parallaxEnabled: true });
            win52.dispatchEvent({ type: "pointermove", clientX: 1600, clientY: 900 });
            assert.strictEqual(api52.getFxRuntimeSnapshot().fxTargetFrameMs, 15, "Active cursor parallax movement must restore 60fps (15ms) cadence");

            // 4) Background tab detaches video decoder after 3500ms & restores stream on tab reactivation
            api52.setState({ weatherMode: "off", parallaxEnabled: false });
            bgVid52.src = "http://127.0.0.1:12345/stream/0?t=tok_52";
            bgVid52.currentTime = 3.25;
            timers52.length = 0;
            wxStats52.removedSrc = 0;
            win52.dispatchEvent(new win52.CustomEvent("agy-tab-visibility", { detail: { visible: false } }));
            const detachTimer52 = timers52.find((t) => !t.cleared && t.ms === 3500);
            assert(detachTimer52, "Hiding tab with active video must schedule 3500ms decoder detach timer");
            detachTimer52.fn();
            assert.strictEqual(bgVid52.src, "", "Delayed hidden detach must release bgVideo src");
            assert(wxStats52.removedSrc >= 1 && wxStats52.loadCalls >= 1, "Detaching hidden video decoder must call removeAttribute('src') + load()");
            win52.dispatchEvent(new win52.CustomEvent("agy-tab-visibility", { detail: { visible: true } }));
            assert.strictEqual(bgVid52.src, "http://127.0.0.1:12345/stream/0?t=tok_52", "Returning to tab must restore detached bgVideo stream");

            // 5) sharedTheme.js host-focus blur attribute synchronization
            const shHtml52 = mkEl52("html");
            const shWinEvs52 = new Map();
            const shSb52 = {
                window: {
                    document: { documentElement: shHtml52, hidden: false, addEventListener() {} },
                    addEventListener(ev, fn) { if (!shWinEvs52.has(ev)) shWinEvs52.set(ev, []); shWinEvs52.get(ev).push(fn); },
                    removeEventListener() {}, dispatchEvent() {}, matchMedia: () => ({ matches: true }),
                },
                document: null, __AgyContrast: contrast, __AGY_SHELL_BOOT__: { baseUrl: "http://127.0.0.1:12345", apiToken: "t" },
                Map, Set, Array, Object, Number, String, Boolean, Math, Date, RegExp, Error, Promise, parseInt, parseFloat, encodeURIComponent,
            };
            shSb52.document = shSb52.window.document;
            shSb52.window.window = shSb52.window;
            shSb52.globalThis = shSb52.window;
            vm.runInNewContext(sharedThemeJs52, shSb52, { filename: "sharedTheme52.test.js" });
            assert.strictEqual(shHtml52.dataset.agyWindowBlurred, "0", "sharedTheme must boot with agyWindowBlurred='0' when focused");
            for (const fn of shWinEvs52.get("agy-host-focus") || []) fn({ detail: { focused: false, source: "host" } });
            assert.strictEqual(shHtml52.dataset.agyWindowBlurred, "1", "sharedTheme must set agyWindowBlurred='1' on host window blur");
            for (const fn of shWinEvs52.get("agy-host-focus") || []) fn({ detail: { focused: true, source: "host" } });
            assert.strictEqual(shHtml52.dataset.agyWindowBlurred, "0", "sharedTheme must clear agyWindowBlurred to '0' on host window focus");
        }

        // [53/53] Display-matched 1080p video proxy cache, browserChrome FX blur cap, dynamic parallax will-change & hidden weather timer gating
        {
            console.log("[53/53] Testing display-matched video proxy cache, browserChrome blur budget, settled parallax will-change & hidden weather timer gating...");
            const brCss53 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/browserChrome.css"), "utf8");
            const wpLayerCss53 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/wallpaperLayer.css"), "utf8");
            const trSrc53 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/themeRuntime.js"), "utf8");

            assert(brCss53.includes('html[data-agy-theme-mode][data-agy-fx-budget="1"]:not([data-agy-no-blur="1"]):not([data-agy-blur-skip="1"])') && brCss53.includes("blur(min(var(--agy-panel-blur, 20px), 8px))"), "browserChrome.css must cap blur at 8px under data-agy-fx-budget='1'");
            assert(!/#agy-parallax-particles,\s*#agy-parallax-particles-fg\s*\{[^}]*will-change:\s*transform/m.test(wpLayerCss53), "wallpaperLayer.css must NOT lock permanent will-change: transform on static particle canvases");
            assert(trSrc53.includes('const wantWillChange = parallaxSettled ? "" : "transform";'), "themeRuntime.js must clear parallax will-change once cursor parallax settles");
            assert(/weatherAutoSyncTimer\s*=\s*setInterval\([\s\S]{0,180}if\s*\(!fxTabVisible\s*\|\|\s*isDocumentHidden\(\)\)\s*return;/.test(trSrc53), "weatherAutoSyncTimer must skip auto-weather polling while tab is hidden");

            // Display-matched video proxy helper checks (zero real ffmpeg spawn needed)
            const cap1080 = wp.resolveDisplayVideoCap({ getPrimaryDisplay: () => ({ size: { width: 1920, height: 1080 }, scaleFactor: 1 }) });
            assert.deepStrictEqual(cap1080, { width: 1920, height: 1080 });
            const cap4k = wp.resolveDisplayVideoCap({ getPrimaryDisplay: () => ({ size: { width: 3840, height: 2160 }, scaleFactor: 1 }) });
            assert.deepStrictEqual(cap4k, { width: 3840, height: 2160 });

            const tmpVidDir53 = fs.mkdtempSync(path.join(os.tmpdir(), "agy-vproxy53-"));
            const big4kPath53 = path.join(tmpVidDir53, "wall_4k.mp4");
            fs.writeFileSync(big4kPath53, Buffer.alloc(300 * 1024, 1));
            const big4kItem = { kind: "video", filePath: big4kPath53, offset: 0, size: 300 * 1024, width: 3840, height: 2160, mime: "video/mp4" };
            const native1080Item = { kind: "video", filePath: big4kPath53, offset: 0, size: 300 * 1024, width: 1920, height: 1080, mime: "video/mp4" };
            const pkgEmbeddedItem = { kind: "video", filePath: big4kPath53, offset: 1024, size: 300 * 1024, width: 3840, height: 2160, mime: "video/mp4" };

            try {
                assert.strictEqual(wp.shouldProxyVideoItem(big4kItem, cap1080), true, "4K standalone video on 1080p screen must qualify for display-matched proxy");
                assert.strictEqual(wp.shouldProxyVideoItem(big4kItem, cap4k), false, "4K video on native 4K screen must NOT be downgraded");
                assert.strictEqual(wp.shouldProxyVideoItem(native1080Item, cap1080), false, "Native 1080p video on 1080p screen must stream untouched");
                assert.strictEqual(wp.shouldProxyVideoItem(pkgEmbeddedItem, cap1080), false, "Offset-embedded .pkg video must not trigger ffmpeg proxy");

                const spawnCalls53 = [];
                let spawnCloseCb53 = null;
                let readyEvents53 = [];
                const mockSpawn53 = (cmd, args) => {
                    spawnCalls53.push({ cmd, args });
                    return {
                        once(ev, fn) { if (ev === "close") spawnCloseCb53 = fn; },
                        unref() {},
                        kill() {},
                    };
                };
                const st53 = fs.statSync(big4kPath53);
                const expectedProxyPath53 = wp.computeVideoProxyCachePath(big4kItem, cap1080, st53.mtimeMs);
                try { if (expectedProxyPath53 && fs.existsSync(expectedProxyPath53)) fs.unlinkSync(expectedProxyPath53); } catch {}

                // Cold miss: immediately streams original without blocking and queues background 1080p@30fps transcode
                const coldSrc53 = wp.resolveStreamMediaSource(big4kItem, {
                    cap: cap1080,
                    spawnImpl: mockSpawn53,
                    onReady: (info) => readyEvents53.push(info),
                });
                assert.strictEqual(coldSrc53.isProxy, false, "Cache miss must immediately stream original file with 0ms wait");
                assert.strictEqual(coldSrc53.filePath, big4kPath53);
                assert.strictEqual(spawnCalls53.length, 1, "Cache miss must queue background ffmpeg proxy build");
                assert(spawnCalls53[0].args.includes("libx264") && spawnCalls53[0].args.includes("60") && spawnCalls53[0].args.includes("-an"), "ffmpeg proxy build must target 60fps muted libx264");
                assert(spawnCalls53[0].args.includes("18") && spawnCalls53[0].args.includes("-maxrate") && spawnCalls53[0].args.includes("12000k"), "ffmpeg proxy build must use high visual quality -crf 18 and -maxrate 12000k for 1080p60");
                assert(spawnCalls53[0].args.some((a) => String(a).includes("flags=lanczos")), "ffmpeg proxy downscale must use sharp Lanczos filter");
                assert(path.basename(expectedProxyPath53).startsWith("v3_"), "v3 proxy cache filenames must use v3_ prefix so stale legacy cache auto-prunes");
                assert(spawnCalls53[0].args.includes("-refs") && spawnCalls53[0].args.includes("2"), "ffmpeg proxy build must limit DPB reference frames (-refs 2) for lower GPU VRAM");

                // Simulating ffmpeg close(0) promotes tmp -> proxyPath and emits onReady for instant SSE hot-swap
                const tmpOut53 = `${expectedProxyPath53}.${process.pid}.tmp.mp4`;
                fs.mkdirSync(path.dirname(expectedProxyPath53), { recursive: true });
                fs.writeFileSync(tmpOut53, Buffer.alloc(64 * 1024, 2));
                assert.strictEqual(typeof spawnCloseCb53, "function");
                spawnCloseCb53(0);
                assert.strictEqual(readyEvents53.length, 1, "Completed ffmpeg proxy must fire onReady callback for SSE hot-swap");
                assert.strictEqual(fs.existsSync(expectedProxyPath53), true, "Completed ffmpeg proxy must atomically promote tmp file");

                // Warm hit: once cached proxy exists, resolveStreamMediaSource serves it transparently
                const warmSrc53 = wp.resolveStreamMediaSource(big4kItem, { cap: cap1080, spawnImpl: mockSpawn53 });
                assert.strictEqual(warmSrc53.isProxy, true, "Cached 1080p proxy must be served transparently on subsequent streams");
                assert.strictEqual(warmSrc53.filePath, expectedProxyPath53);
                assert.strictEqual(warmSrc53.size, 64 * 1024);

                // High-bitrate 1080p@60fps video (>8 Mbps) also qualifies for proxy, while normal 4 Mbps 1080p stays untouched
                const highBitrate1080 = { kind: "video", filePath: big4kPath53, offset: 0, size: 25 * 1024 * 1024, duration: 10, width: 1920, height: 1080, mime: "video/mp4" };
                const normalBitrate1080 = { kind: "video", filePath: big4kPath53, offset: 0, size: 5 * 1024 * 1024, duration: 10, width: 1920, height: 1080, mime: "video/mp4" };
                assert.strictEqual(wp.shouldProxyVideoItem(highBitrate1080, cap1080), true, "High-bitrate (>8 Mbps) 1080p video must qualify for gentle 30fps proxy");
                assert.strictEqual(wp.shouldProxyVideoItem(normalBitrate1080, cap1080), false, "Normal-bitrate 1080p video must not be re-encoded");

                // Idle background pre-warmer skips already-cached videos, sorts shortest-first, and runs gently with -threads 1
                const shortPath53 = path.join(tmpVidDir53, "short_4k.mp4");
                const longPath53 = path.join(tmpVidDir53, "long_4k.mp4");
                fs.writeFileSync(shortPath53, Buffer.alloc(300 * 1024, 3));
                fs.writeFileSync(longPath53, Buffer.alloc(300 * 1024, 4));
                const shortItem53 = { id: "s4k", index: 1, kind: "video", filePath: shortPath53, offset: 0, size: 300 * 1024, duration: 6, width: 3840, height: 2160, mime: "video/mp4" };
                const longItem53 = { id: "l4k", index: 2, kind: "video", filePath: longPath53, offset: 0, size: 300 * 1024, duration: 180, width: 3840, height: 2160, mime: "video/mp4" };
                const pending53 = wp.getPendingVideoProxyItems([big4kItem, longItem53, shortItem53], cap1080);
                assert.strictEqual(pending53.length, 2, "Pre-warmer must skip already-cached big4kItem and queue only uncached items");
                assert.strictEqual(pending53[0].item.id, "s4k", "Pre-warmer must prioritize shortest videos first");
                const prewarmSpawns53 = [];
                wp.scheduleIdleVideoProxyPrewarm({
                    delayMs: 0,
                    immediate: true,
                    cap: cap1080,
                    items: [big4kItem, longItem53, shortItem53],
                    spawnImpl: (cmd, args) => {
                        prewarmSpawns53.push({ cmd, args });
                        return { once() {}, unref() {}, kill() {} };
                    },
                });
                assert.strictEqual(prewarmSpawns53.length, 1, "Idle pre-warmer must spawn only 1 gentle ffmpeg worker at a time");
                const tIdx53 = prewarmSpawns53[0].args.indexOf("-threads");
                assert.strictEqual(prewarmSpawns53[0].args[tIdx53 + 1], "1", "Idle background pre-warmer must throttle ffmpeg to -threads 1");
                try { fs.unlinkSync(expectedProxyPath53); } catch {}
            } finally {
                wp.dispose();
                fs.rmSync(tmpVidDir53, { recursive: true, force: true });
            }
        }

        // [54/54] Static sceneImg hidden deferral/detach, one-shot filter/downscale pre-bake, weather canvas chrome inset & decoupled snow FPS
        {
            console.log("[54/54] Testing static sceneImg hidden detach, one-shot filter pre-bake, weather canvas chrome inset & decoupled snow FPS...");
            const timers54 = [];
            let tid54 = 1;
            const rafQueue54 = [];
            let rafId54 = 1;
            const winEvs54 = new Map();
            const docEvs54 = new Map();
            let blobCounter54 = 0;
            const revokedBlobs54 = [];
            const bakeDraws54 = [];
            let weatherClearCount54 = 0;
            let sceneImgRemoveSrc54 = 0;

            const mkStyle54 = () => {
                const props = new Map();
                return {
                    display: "", opacity: "", filter: "", transform: "", willChange: "", objectFit: "",
                    colorScheme: "",
                    setProperty(k, v) { props.set(String(k), String(v)); },
                    getPropertyValue(k) { return props.get(String(k)) || ""; },
                    removeProperty(k) { props.delete(String(k)); },
                };
            };
            const mkEl54 = (tag, id = "") => {
                const attrs = new Map();
                const evs = new Map();
                const ch = [];
                const el = {
                    nodeType: 1, tagName: String(tag).toUpperCase(), id, className: "",
                    dataset: {}, children: ch, style: mkStyle54(), isConnected: true,
                    src: "", naturalWidth: 0, naturalHeight: 0, width: 0, height: 0,
                    paused: true, muted: true, volume: 0, playbackRate: 1, currentTime: 0, duration: 0,
                    parentElement: null,
                    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
                    setAttribute(k, v) { attrs.set(k, String(v)); },
                    getAttribute(k) { return k === "src" ? (el.src || null) : (attrs.has(k) ? attrs.get(k) : null); },
                    hasAttribute(k) { return k === "src" ? Boolean(el.src) : attrs.has(k); },
                    removeAttribute(k) {
                        attrs.delete(k);
                        if (k === "src") {
                            el.src = "";
                            if (el.tagName === "IMG") sceneImgRemoveSrc54++;
                        }
                    },
                    appendChild(c) { if (c) { c.parentElement = el; ch.push(c); } return c; },
                    prepend(c) { if (c) { c.parentElement = el; ch.unshift(c); } },
                    append(...ns) { ns.forEach((c) => el.appendChild(c)); },
                    remove() {},
                    addEventListener(ev, fn) { if (!evs.has(ev)) evs.set(ev, []); evs.get(ev).push(fn); },
                    removeEventListener() {},
                    dispatchEvent(ev) { for (const fn of (evs.get(ev.type) || []).slice()) fn(ev); },
                    dispatchEvent(ev) { for (const fn of (evs.get(ev.type) || []).slice()) fn(ev); },
                    pause() { el.paused = true; },
                    play() { el.paused = false; return Promise.resolve(); },
                    load() {},
                    matches(sel) {
                        if (sel.startsWith("#")) return el.id === sel.slice(1);
                        if (sel.startsWith(".")) return String(el.className || "").split(/\s+/).includes(sel.slice(1));
                        return el.tagName.toLowerCase() === sel.toLowerCase();
                    },
                    closest: () => null, contains: () => false,
                    querySelector(sel) {
                        for (const c of ch) {
                            if (sel.startsWith("#") && c.id === sel.slice(1)) return c;
                            if (sel.startsWith(".") && String(c.className || "").split(/\s+/).includes(sel.slice(1))) return c;
                            const found = c.querySelector(sel);
                            if (found) return found;
                        }
                        return null;
                    },
                    querySelectorAll() { return []; },
                    attachShadow() {
                        const sr = mkEl54("shadow");
                        const dummyCache = new Map();
                        const getDummy = (s) => {
                            if (!dummyCache.has(s)) {
                                const d = mkEl54("div");
                                d.querySelectorAll = () => [];
                                d.querySelector = (sub) => getDummy(sub);
                                dummyCache.set(s, d);
                            }
                            return dummyCache.get(s);
                        };
                        sr.getElementById = (x) => sr.querySelector("#" + x);
                        sr.querySelector = (s) => getDummy(s);
                        sr.querySelectorAll = () => [];
                        this.shadowRoot = sr;
                        return sr;
                    },
                    getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }),
                    getContext() {
                        const isWeather = el.id === "agy-weather-canvas";
                        const ctx = {
                            filter: "none", globalAlpha: 1, fillStyle: "", strokeStyle: "", lineWidth: 1, lineCap: "butt",
                            setTransform() {},
                            clearRect() { if (isWeather) weatherClearCount54++; },
                            beginPath() {}, moveTo() {}, lineTo() {}, arc() {}, fill() {}, stroke() {}, fillRect() {},
                            createRadialGradient: () => ({ addColorStop() {} }),
                            createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
                            putImageData() {},
                            drawImage(img, x, y, w, h) {
                                if (!isWeather && img && img.tagName === "IMG") {
                                    bakeDraws54.push({ filter: ctx.filter, w, h });
                                }
                            },
                            getImageData: () => ({ data: new Uint8ClampedArray(4 * 4 * 4) }),
                        };
                        return ctx;
                    },
                    toBlob(cb, mime) {
                        cb({ size: 12345, type: mime || "image/jpeg" });
                    },
                };
                return el;
            };

            const html54 = mkEl54("html");
            const head54 = mkEl54("head");
            const body54 = mkEl54("body");
            html54.appendChild(head54);
            html54.appendChild(body54);
            const sidebar54 = mkEl54("aside");
            sidebar54.setAttribute("aria-label", "Sidebar");
            sidebar54.getBoundingClientRect = () => ({ left: 0, top: 36, right: 260, bottom: 1080, width: 260, height: 1044 });
            const titlebar54 = mkEl54("div");
            titlebar54.setAttribute("data-testid", "title-menu-bar");
            titlebar54.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1920, bottom: 36, width: 1920, height: 36 });
            body54.appendChild(sidebar54);
            body54.appendChild(titlebar54);

            const doc54 = {
                documentElement: html54, head: head54, body: body54, hidden: false, visibilityState: "visible",
                createElement: (t) => mkEl54(t),
                getElementById: (id) => body54.querySelector("#" + id) || head54.querySelector("#" + id),
                querySelector(sel) {
                    if (sel.includes('aria-label="Sidebar"')) return sidebar54;
                    if (sel.includes('title-menu-bar')) return titlebar54;
                    return body54.querySelector(sel);
                },
                querySelectorAll: () => [],
                addEventListener(ev, fn) { if (!docEvs54.has(ev)) docEvs54.set(ev, []); docEvs54.get(ev).push(fn); },
                removeEventListener() {},
            };
            const CustomEvent54 = class { constructor(t, o) { this.type = t; this.detail = o?.detail; } };
            const win54 = {
                document: doc54, innerWidth: 1920, innerHeight: 1080, devicePixelRatio: 1,
                CustomEvent: CustomEvent54,
                matchMedia: () => ({ matches: true, addEventListener() {} }),
                addEventListener(ev, fn) { if (!winEvs54.has(ev)) winEvs54.set(ev, []); winEvs54.get(ev).push(fn); },
                removeEventListener() {},
                dispatchEvent(ev) { for (const fn of (winEvs54.get(ev.type) || []).slice()) fn(ev); },
                requestAnimationFrame(fn) { const id = rafId54++; rafQueue54.push({ id, fn, cancelled: false }); return id; },
                cancelAnimationFrame(id) { for (const r of rafQueue54) if (r.id === id) r.cancelled = true; },
                performance: { now: () => 1000 },
                URL: {
                    createObjectURL: () => "blob:mock-baked-" + (++blobCounter54),
                    revokeObjectURL: (u) => { revokedBlobs54.push(u); },
                },
            };
            win54.window = win54;
            const sb54 = {
                window: win54, self: win54, document: doc54, console,
                __AgyContrast: contrast,
                __AGY_WP_BOOT__: {
                    port: 12345, apiToken: "tok_54",
                    baseTheme: { accentRgb: "96, 165, 250", tintRgb: "12, 14, 20", uiFont: "Segoe UI" },
                    initialBgMode: "wallpaper", initialWallpaperEnabled: true, initialTabVisible: false,
                    initialMedia: { kind: "image", src: "http://127.0.0.1:12345/stream/0?t=tok_54", id: "img54" },
                    initialConfig: {
                        bgMode: "wallpaper", wallpaperEnabled: true,
                        videoBlur: 0, videoSat: 1.5, videoContrast: 1.15,
                        parallaxEnabled: true, parallaxStrength: 2,
                        weatherMode: "snow", weatherIntensity: 1,
                        pauseVideoOnBlur: true, reduceMotion: false,
                    },
                },
                URL: win54.URL, CustomEvent: CustomEvent54, performance: win54.performance,
                localStorage: { getItem: () => null, setItem() {} },
                requestAnimationFrame: win54.requestAnimationFrame, cancelAnimationFrame: win54.cancelAnimationFrame,
                setTimeout: (fn, ms) => { const item = { id: tid54++, fn, ms: Number(ms) || 0, cleared: false }; timers54.push(item); return item.id; },
                clearTimeout: (id) => { for (const t of timers54) if (t.id === id) t.cleared = true; },
                setInterval: () => 1, clearInterval() {},
                fetch: (u) => {
                    const s = String(u || "");
                    if (s.includes("/list")) return Promise.resolve({ ok: true, json: () => Promise.resolve({ videos: [{ id: "img54", index: 0, kind: "image", title: "wall.tex" }] }) });
                    if (s.includes("/config") && !s.includes("/extras/")) {
                        return Promise.resolve({ ok: true, json: () => Promise.resolve({ bgMode: "wallpaper", currentId: "img54", videoBlur: 0, videoSat: 1.5, videoContrast: 1.15, parallaxEnabled: true, parallaxStrength: 2, weatherMode: "snow", weatherIntensity: 1, pauseVideoOnBlur: true }) });
                    }
                    return Promise.resolve({ ok: true, json: () => Promise.resolve({ videos: [], fonts: [] }) });
                },
                EventSource: class { addEventListener() {} close() {} },
                MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } },
                Math, Date, Number, String, Boolean, Array, Object, Set, Map, WeakMap, JSON, RegExp, Error, Promise, Float32Array, Uint8ClampedArray, Uint8Array, parseInt, parseFloat, isFinite, isNaN, encodeURIComponent,
            };
            sb54.globalThis = sb54;
            vm.runInNewContext(wp.buildInjectedJs("default", wp.BASE_THEME, 12345, "tok_54", { initialTabVisible: false }), sb54, { filename: "themeRuntime54.test.js" });
            for (let m = 0; m < 8; m++) await Promise.resolve();

            const layer54 = body54.querySelector("#agy-wallpaper-layer");
            const sceneImg54 = layer54.querySelector(".agy-scene-bg");
            const weatherCanvas54 = layer54.querySelector("#agy-weather-canvas");
            assert(sceneImg54 && weatherCanvas54, "Wallpaper layer must contain sceneImg and weatherCanvas");

            // 1) Cold hidden tab pre-loads static sceneImg.src (0% GPU when hidden, eliminates 433ms black screen on first switch)
            assert.strictEqual(sceneImg54.src, "http://127.0.0.1:12345/stream/0?t=tok_54", "Cold hidden tab must pre-load static sceneImg.src so first tab switch has zero black screen");

            // 2) Becoming visible keeps sceneImg.src and triggers one-shot filter/downscale pre-bake on load
            win54.__agyThemeApi.setState({
                bgMode: "wallpaper", wallpaperEnabled: true,
                videoBlur: 0, videoSat: 1.5, videoContrast: 1.15,
                parallaxEnabled: true, parallaxStrength: 2,
                weatherMode: "snow", weatherIntensity: 1,
                pauseVideoOnBlur: true, reduceMotion: false,
            });
            timers54.length = 0;
            win54.dispatchEvent(new CustomEvent54("agy-tab-visibility", { detail: { visible: true } }));
            assert.strictEqual(sceneImg54.src, "http://127.0.0.1:12345/stream/0?t=tok_54", "Visible tab must have static sceneImg stream ready");
            sceneImg54.complete = true;
            sceneImg54.naturalWidth = 3840;
            sceneImg54.naturalHeight = 2160;
            sceneImg54.dispatchEvent({ type: "load" });
            const bakeTimer54 = timers54.find((t) => !t.cleared && t.ms === 120);
            assert(bakeTimer54, "Loaded static sceneImg must schedule one-shot pre-bake timer");
            bakeTimer54.fn();
            assert.strictEqual(bakeDraws54.length, 1, "Pre-bake must render static wallpaper once into offscreen canvas");
            assert(bakeDraws54[0].w <= 2230 && bakeDraws54[0].h <= 1260, `Pre-bake must downscale 4K image to viewport overscan budget (got ${bakeDraws54[0].w}x${bakeDraws54[0].h})`);
            assert.strictEqual(bakeDraws54[0].filter, "saturate(1.5) contrast(1.15)", "Pre-bake must apply CSS saturate/contrast filter once in canvas");
            assert(sceneImg54.src.startsWith("blob:mock-baked-"), "Pre-bake must swap sceneImg.src to baked blob URL");
            assert.strictEqual(sceneImg54.style.filter, "none", "Pre-baked sceneImg must clear live CSS filter to avoid per-frame Filter RenderPass");
            assert.strictEqual(win54.__agyThemeApi.getFxRuntimeSnapshot().bakedSceneImgActive, true);

            // 3) Changing filter revokes old blob URL and restores raw src
            win54.__agyThemeApi.setState({ videoSat: 1.0, videoContrast: 1.0 });
            assert(revokedBlobs54.length >= 1, "Changing filter must revoke previous baked blob URL");
            assert.strictEqual(sceneImg54.src, "http://127.0.0.1:12345/stream/0?t=tok_54", "Filter reset must restore raw sceneImg src cleanly");

            // 4) Weather canvas insets outside docked Sidebar (260px) and Titlebar (36px) without overlapping them
            const snap54 = win54.__agyThemeApi.getFxRuntimeSnapshot();
            assert.strictEqual(snap54.weatherInsetLeft, 260, "Weather canvas must inset past docked 260px Sidebar");
            assert.strictEqual(snap54.weatherInsetTop, 36, "Weather canvas must inset below 36px Titlebar");
            assert.strictEqual(weatherCanvas54.style.getPropertyValue("--agy-weather-left"), "260px");
            assert.strictEqual(weatherCanvas54.style.getPropertyValue("--agy-weather-top"), "36px");
            assert.strictEqual(weatherCanvas54.style.transform, "", "Inset weatherCanvas must not translate3d back over Sidebar/Titlebar");

            // 5) Moving cursor runs both parallax and snow smoothly at 60fps (16ms)
            for (const fn of (winEvs54.get("pointermove") || [])) fn({ clientX: 1600, clientY: 200 });
            weatherClearCount54 = 0;
            const seenSceneTransforms54 = new Set();
            let simTs54 = 2000;
            for (let step = 0; step < 6; step++) {
                const pending = rafQueue54.filter((r) => !r.cancelled);
                rafQueue54.length = 0;
                if (pending.length === 0) break;
                pending[pending.length - 1].fn(simTs54);
                if (sceneImg54.style.transform) seenSceneTransforms54.add(sceneImg54.style.transform);
                simTs54 += 16;
            }
            assert(seenSceneTransforms54.size >= 4, `Parallax must animate smoothly at 60fps during cursor movement (got ${seenSceneTransforms54.size} distinct transforms)`);
            assert(weatherClearCount54 >= 5, `60fps snow must draw smoothly alongside parallax (got ${weatherClearCount54} draws in 6x16ms frames)`);

            // 6) Hiding tab keeps static sceneImg attached (0% GPU when hidden, zero black flash on return)
            timers54.length = 0;
            win54.dispatchEvent(new CustomEvent54("agy-tab-visibility", { detail: { visible: false } }));
            const imgDetTimer54 = timers54.find((t) => !t.cleared && t.ms === 3500);
            assert(imgDetTimer54, "Hiding tab must still schedule hidden detach timer");
            imgDetTimer54.fn();
            assert.strictEqual(sceneImg54.src, "http://127.0.0.1:12345/stream/0?t=tok_54", "Static sceneImg must stay attached on hidden tab to prevent black flash on return");
            assert.strictEqual(sceneImgRemoveSrc54, 0, "Static sceneImg must not call removeAttribute('src') when hidden");
            win54.dispatchEvent(new CustomEvent54("agy-tab-visibility", { detail: { visible: true } }));
            assert.strictEqual(sceneImg54.src, "http://127.0.0.1:12345/stream/0?t=tok_54", "Returning to tab must immediately show attached static sceneImg");
        }

        // [55/55] Live-video 5px blur cap, constant audio glow shadow radius, requestVideoFrameCallback weather lock & SSE video-proxy-ready hot-swap
        {
            console.log("[55/55] Testing live-video 5px blur cap, fixed audio glow shadow, video-frame weather sync & SSE proxy hot-swap...");
            const ideCss55 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/ideSurfaces.css"), "utf8");
            const modCss55 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/modalsAndPopovers.css"), "utf8");
            const brCss55 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/browserChrome.css"), "utf8");
            assert(ideCss55.includes('html[data-agy-live-video="1"]:not([data-agy-no-blur="1"]):not([data-agy-blur-skip="1"]) [aria-label="Sidebar"]') && ideCss55.includes("backdrop-filter: none !important;"), "ideSurfaces.css must skip tall Sidebar backdrop-filter RenderPass during live video");
            assert(ideCss55.includes('html[data-agy-live-video="1"]:not([data-agy-no-blur="1"]):not([data-agy-blur-skip="1"]) body[data-agy-theme] .surface-composer') && ideCss55.includes("blur(min(var(--agy-panel-blur, 20px), 5px))"), "ideSurfaces.css must keep 5px frosted glass cap on composer/editors under data-agy-live-video='1'");
            assert(modCss55.includes('html[data-agy-live-video="1"]:not([data-agy-no-blur="1"]):not([data-agy-blur-skip="1"]) div:has(> div > [data-testid="title-menu-bar"])::before') && modCss55.includes("backdrop-filter: none !important;"), "modalsAndPopovers.css must skip titlebar backdrop-filter RenderPass during live video");
            assert(ideCss55.includes('html[data-agy-tab-hidden="1"] :is(') && ideCss55.includes('html[data-agy-window-blurred="1"] :is(') && ideCss55.includes('[class*="animate-"]:not(.animate-spin)') && ideCss55.includes("animation-play-state: paused !important;"), "ideSurfaces.css must pause stock Antigravity animations on hidden tab and non-spinner animations on blur");
            assert(brCss55.includes('html[data-agy-theme-mode][data-agy-live-video="1"]:not([data-agy-no-blur="1"]):not([data-agy-blur-skip="1"])') && brCss55.includes("blur(min(var(--agy-panel-blur, 20px), 5px))"), "browserChrome.css must cap browser bar blur at 5px under data-agy-live-video='1'");
            assert(!ideCss55.includes("calc(6px + var(--agy-audio-bass"), "Audio border pulse on .surface-composer must use constant box-shadow blur radius to avoid per-frame shadow mask re-rasterization");

            const winEvs55 = new Map();
            const sseEvs55 = new Map();
            const rafQ55 = [];
            const vfcQ55 = [];
            let nextRaf55 = 1;
            let nextVfc55 = 1;
            let vfcCancelled55 = 0;

            const mkStyle55 = () => {
                const props = new Map();
                return {
                    display: "", opacity: "", filter: "", transform: "", willChange: "", objectFit: "", colorScheme: "",
                    setProperty(k, v) { props.set(String(k), String(v)); },
                    getPropertyValue(k) { return props.get(String(k)) || ""; },
                    removeProperty(k) { props.delete(String(k)); },
                };
            };
            const mkEl55 = (tag, id = "") => {
                const attrs = new Map();
                const evs = new Map();
                const ch = [];
                const el = {
                    nodeType: 1, tagName: String(tag).toUpperCase(), id, className: "",
                    dataset: {}, children: ch, style: mkStyle55(), isConnected: true,
                    src: "", width: 0, height: 0, paused: true, muted: true, volume: 0, playbackRate: 1,
                    currentTime: 18.5, duration: 120, parentElement: null,
                    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
                    setAttribute(k, v) { attrs.set(k, String(v)); },
                    getAttribute(k) { return k === "src" ? (el.src || null) : (attrs.has(k) ? attrs.get(k) : null); },
                    hasAttribute(k) { return k === "src" ? Boolean(el.src) : attrs.has(k); },
                    removeAttribute(k) { attrs.delete(k); if (k === "src") el.src = ""; },
                    appendChild(c) { if (c) { c.parentElement = el; ch.push(c); } return c; },
                    prepend(c) { if (c) { c.parentElement = el; ch.unshift(c); } },
                    append(...ns) { ns.forEach((c) => el.appendChild(c)); },
                    remove() {},
                    addEventListener(ev, fn, opts) { if (!evs.has(ev)) evs.set(ev, []); evs.get(ev).push({ fn, once: Boolean(opts && opts.once) }); },
                    removeEventListener() {},
                    dispatchEvent(ev) {
                        const list = evs.get(ev.type) || [];
                        const keep = [];
                        for (const item of list.slice()) {
                            item.fn(ev);
                            if (!item.once) keep.push(item);
                        }
                        evs.set(ev.type, keep);
                    },
                    pause() { el.paused = true; el.dispatchEvent({ type: "pause" }); },
                    play() { el.paused = false; el.dispatchEvent({ type: "play" }); return Promise.resolve(); },
                    load() {},
                    requestVideoFrameCallback(cb) { const hid = nextVfc55++; vfcQ55.push({ id: hid, cb, cancelled: false }); return hid; },
                    cancelVideoFrameCallback(hid) { for (const x of vfcQ55) if (x.id === hid && !x.cancelled) { x.cancelled = true; vfcCancelled55++; } },
                    matches: () => false, closest: () => null, contains: () => false,
                    querySelector(sel) {
                        for (const c of ch) {
                            if (sel.startsWith("#") && c.id === sel.slice(1)) return c;
                            const f = c.querySelector(sel);
                            if (f) return f;
                        }
                        return null;
                    },
                    querySelectorAll: () => [],
                    attachShadow() {
                        const sr = mkEl55("shadow");
                        const dc = new Map();
                        const gd = (s) => { if (!dc.has(s)) { const d = mkEl55("div"); d.querySelector = gd; d.querySelectorAll = () => []; dc.set(s, d); } return dc.get(s); };
                        sr.getElementById = (x) => gd("#" + x);
                        sr.querySelector = gd;
                        sr.querySelectorAll = () => [];
                        this.shadowRoot = sr;
                        return sr;
                    },
                    getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }),
                    getContext: () => ({
                        setTransform() {}, clearRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, arc() {}, fill() {}, stroke() {}, fillRect() {}, drawImage() {},
                        createRadialGradient: () => ({ addColorStop() {} }),
                        createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
                        putImageData() {}, getImageData: () => ({ data: new Uint8ClampedArray(64) }),
                    }),
                };
                return el;
            };
            const html55 = mkEl55("html");
            const head55 = mkEl55("head");
            const body55 = mkEl55("body");
            html55.appendChild(head55);
            html55.appendChild(body55);
            const doc55 = {
                documentElement: html55, head: head55, body: body55, hidden: false, visibilityState: "visible",
                createElement: (t) => mkEl55(t),
                getElementById: (id) => body55.querySelector("#" + id) || head55.querySelector("#" + id),
                querySelector: (s) => body55.querySelector(s),
                querySelectorAll: () => [],
                addEventListener() {}, removeEventListener() {},
            };
            const CustomEvent55 = class { constructor(t, o) { this.type = t; this.detail = o?.detail; } };
            const win55 = {
                document: doc55, innerWidth: 1920, innerHeight: 1080, devicePixelRatio: 1,
                CustomEvent: CustomEvent55,
                matchMedia: () => ({ matches: true, addEventListener() {} }),
                addEventListener(ev, fn) { if (!winEvs55.has(ev)) winEvs55.set(ev, []); winEvs55.get(ev).push(fn); },
                removeEventListener() {},
                dispatchEvent(ev) { for (const fn of (winEvs55.get(ev.type) || []).slice()) fn(ev); },
                requestAnimationFrame(fn) { const id = nextRaf55++; rafQ55.push({ id, fn, cancelled: false }); return id; },
                cancelAnimationFrame(id) { for (const r of rafQ55) if (r.id === id) r.cancelled = true; },
                performance: { now: () => 5000 },
            };
            win55.window = win55;
            const sb55 = {
                window: win55, self: win55, document: doc55, console,
                __AgyContrast: contrast,
                CustomEvent: CustomEvent55, performance: win55.performance,
                localStorage: { getItem: () => null, setItem() {} },
                requestAnimationFrame: win55.requestAnimationFrame, cancelAnimationFrame: win55.cancelAnimationFrame,
                setTimeout: () => 1, clearTimeout() {}, setInterval: () => 1, clearInterval() {},
                fetch: (u) => {
                    const s = String(u || "");
                    if (s.includes("/list")) return Promise.resolve({ ok: true, json: () => Promise.resolve({ videos: [{ id: "vid55", index: 0, kind: "video", title: "wall4k.mp4" }] }) });
                    if (s.includes("/config") && !s.includes("/extras/")) {
                        return Promise.resolve({ ok: true, json: () => Promise.resolve({ bgMode: "wallpaper", currentId: "vid55", paused: false, staticWallpaperMode: false, parallaxEnabled: true, weatherMode: "snow", weatherIntensity: 1 }) });
                    }
                    return Promise.resolve({ ok: true, json: () => Promise.resolve({ videos: [], fonts: [] }) });
                },
                EventSource: class {
                    addEventListener(ev, fn) { if (!sseEvs55.has(ev)) sseEvs55.set(ev, []); sseEvs55.get(ev).push(fn); }
                    close() {}
                },
                MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } },
                Math, Date, Number, String, Boolean, Array, Object, Set, Map, WeakMap, JSON, RegExp, Error, Promise, Float32Array, Uint8ClampedArray, Uint8Array, parseInt, parseFloat, isFinite, isNaN, encodeURIComponent,
            };
            sb55.globalThis = sb55;
            vm.runInNewContext(wp.buildInjectedJs("default", wp.BASE_THEME, 12345, "tok_55", { initialTabVisible: true }), sb55, { filename: "themeRuntime55.test.js" });
            for (let m = 0; m < 10; m++) await Promise.resolve();

            const layer55 = body55.querySelector("#agy-wallpaper-layer");
            const bgVid55 = layer55.children.find((c) => c.tagName === "VIDEO");
            assert(bgVid55, "bgVideo must mount in #agy-wallpaper-layer");
            win55.__agyThemeApi.setState({ bgMode: "wallpaper", wallpaperEnabled: true, paused: false, staticWallpaperMode: false, parallaxEnabled: true, weatherMode: "snow", weatherIntensity: 1 });
            bgVid55.src = "http://127.0.0.1:12345/stream/0?t=tok_55";
            bgVid55.play();
            win55.__agyThemeApi.syncParallaxAndWeather();

            // 1) Playing video sets data-agy-live-video="1" and keeps 60fps weather unthrottled on rAF (never downgraded by 30fps rVFC)
            assert.strictEqual(html55.dataset.agyLiveVideo, "1", "Active playing video must set data-agy-live-video='1'");
            const snapLive55 = win55.__agyThemeApi.getFxRuntimeSnapshot();
            assert.strictEqual(snapLive55.liveVideoActive, true);
            assert.strictEqual(snapLive55.weatherSyncedToVideo, false, "60fps weather must run on 60fps rAF instead of throttling to video frames via rVFC");

            // 2) Moving cursor continues smooth 60fps parallax rAF
            for (const fn of (winEvs55.get("pointermove") || [])) fn({ clientX: 1500, clientY: 300 });
            assert(rafQ55.length >= 1, "Active cursor parallax must schedule 60fps rAF");
            assert.strictEqual(win55.__agyThemeApi.getFxRuntimeSnapshot().weatherSyncedToVideo, false, "Active cursor parallax must switch back to 60fps rAF");

            // 3) SSE video-proxy-ready hot-swaps bgVideo.src with &vp= cache-buster, clears live CSS filter when bakedFilter matches, and falls back to raw=1 if sliders change
            win55.__agyThemeApi.setState({ videoBlur: 0, videoSat: 1.5, videoContrast: 1.15 });
            bgVid55.currentTime = 42.5;
            for (const fn of (sseEvs55.get("video-proxy-ready") || [])) {
                fn({ data: JSON.stringify({ id: "vid55", index: 0, bakedFilter: { sat: 1.5, con: 1.15 }, ts: 987654321 }) });
            }
            assert(bgVid55.src.includes("/stream/0?t=tok_55&vp=987654321"), `SSE video-proxy-ready must hot-swap bgVideo.src to proxied stream (got ${bgVid55.src})`);
            assert.strictEqual(bgVid55.style.filter, "none", "Pre-baked video proxy matching current sat/contrast must clear bgVideo CSS filter to 'none'");
            assert.strictEqual(win55.__agyThemeApi.getFxRuntimeSnapshot().videoFilterPrebaked, true);
            bgVid55.currentTime = 0;
            bgVid55.dispatchEvent({ type: "loadedmetadata" });
            assert.strictEqual(bgVid55.currentTime, 42.5, "Hot-swapped video proxy must restore previous playback position on loadedmetadata");

            // Changing videoSat away from baked value swaps cleanly to raw=1 + live CSS filter (zero double-filtering)
            win55.__agyThemeApi.setState({ videoSat: 1.25 });
            assert(bgVid55.src.includes("raw=1"), `Changing slider away from baked proxy must request raw=1 stream (got ${bgVid55.src})`);
            assert(bgVid55.style.filter.includes("saturate(1.25)"), `Raw fallback stream must restore live CSS saturate filter (got ${bgVid55.style.filter})`);

            // 4) Pausing video clears data-agy-live-video so static 8px blur cap restores
            bgVid55.pause();
            assert.strictEqual(html55.dataset.agyLiveVideo, undefined, "Pausing video must clear data-agy-live-video");
        }

        // === [56/56] Cold-start First-Frame Paint Gate, Zero-FOUC CSS, Compositor-Only Reveal & reduceMotion ===
        {
            console.log("[56/56] Testing cold-start paint gate, zero-FOUC CSS, timeout fallback, cold all_open tab & reduceMotion...");
            const wp56 = require(path.join(ROOT, "customization/agy/plugins/wallpaperPlugin.js"));
            const mediaScanner56 = require(path.join(ROOT, "customization/agy/services/mediaScanner.js"));
            const contrastMod56 = require(path.join(ROOT, "customization/agy/core/colorContrast.js"));

            // 1) Zero-FOUC CSS & Compositor-Only Reveal Choreography invariants
            const css56 = wp56.buildInjectedCss(wp56.BASE_THEME);
            const shellCss56 = fs.readFileSync(path.join(ROOT, "customization/agy/shell/shell.css"), "utf8");
            assert(
                css56.includes('[data-testid="custom-window-controls"],\n[data-window-controls],'),
                "Native window controls must be hidden unconditionally without waiting for html[data-agy-theme-mode]"
            );
            assert(
                css56.includes('[data-testid="context-usage-indicator"]'),
                "Native context usage indicator must remain hidden immediately on CSS injection"
            );
            assert(
                css56.includes('html[data-agy-boot="pending"] body > :not(#agy-wallpaper-layer)') &&
                css56.includes('opacity: 0 !important;') &&
                !css56.includes('html[data-agy-boot="pending"] #agy-wallpaper-layer,'),
                "Paint gate must hide UI layers via opacity: 0 while keeping #agy-wallpaper-layer seamlessly visible (zero black/white flash)"
            );
            assert(
                css56.includes('html[data-agy-boot="revealing"]:not([data-agy-reduce-motion="1"]) *') &&
                css56.includes('animation-play-state: running !important;') &&
                shellCss56.includes('html[data-agy-boot="revealing"]:not([data-agy-reduce-motion="1"]) *') &&
                shellCss56.includes('animation-play-state: running !important;'),
                "window-blurred animation pause must NEVER freeze active cold-start reveal keyframes"
            );
            assert(
                css56.includes('html[data-agy-boot="ready"] :is(#agy-wallpaper-layer, #root, #app, #agy-extras-shadow-host)') &&
                css56.includes('will-change: auto;'),
                "Paint gate must automatically clear will-change back to auto once data-agy-boot='ready'"
            );
            assert(
                css56.includes('html[data-agy-reduce-motion="1"]') && css56.includes('@media (prefers-reduced-motion: reduce)'),
                "Reveal CSS must respect both data-agy-reduce-motion='1' and OS prefers-reduced-motion"
            );
            // Verify every startup reveal @keyframes block animates STRICTLY opacity & transform (never backdrop-filter/width/height/box-shadow/filter)
            const allRevealCss56 = css56 + "\n" + shellCss56;
            const kfRe56 = /@keyframes\s+(agyBoot\w+|agySurfaceEnter\w+|agyShell\w+)\s*\{([\s\S]*?\})\s*\}/g;
            let kfCount56 = 0;
            let mKf56;
            while ((mKf56 = kfRe56.exec(allRevealCss56)) !== null) {
                kfCount56++;
                const body = mKf56[2];
                for (const forbidden of ["backdrop-filter", "width", "height", "box-shadow", "filter"]) {
                    assert(
                        !new RegExp("\\b" + forbidden + "\\s*:", "i").test(body),
                        `Startup reveal keyframe ${mKf56[1]} must NEVER animate ${forbidden} (2-CU iGPU budget)`
                    );
                }
            }
            assert(kfCount56 >= 7, `Expected >= 7 compositor-only cold-start keyframes across renderer + shell CSS (got ${kfCount56})`);

            // 2) Pre-boot attributes script applies zero-FOUC flags synchronously before insertCSS
            const preAttrs56 = new Map();
            const preBodyAttrs56 = new Map();
            const preSb56 = {
                window: { matchMedia: () => ({ matches: false }) },
                document: {
                    documentElement: {
                        getAttribute: (k) => (preAttrs56.has(k) ? preAttrs56.get(k) : null),
                        setAttribute: (k, v) => preAttrs56.set(k, String(v)),
                        removeAttribute: (k) => preAttrs56.delete(k),
                    },
                    body: {
                        getAttribute: (k) => (preBodyAttrs56.has(k) ? preBodyAttrs56.get(k) : null),
                        setAttribute: (k, v) => preBodyAttrs56.set(k, String(v)),
                    },
                },
            };
            const origReadCfg56 = mediaScanner56.readAppearanceConfig;
            const origScanWp56 = mediaScanner56.scanWallpapers;
            mediaScanner56.readAppearanceConfig = () => ({
                themeMode: "light",
                uiContrast: "high",
                bgMode: "wallpaper",
                reduceMotion: true,
                showTopTabBar: false,
                reduceBackdropBlur: false,
                privacyMode: true,
            });
            try {
                vm.runInNewContext(wp56.buildPreBootAttrsJs(), preSb56, { filename: "preboot56.test.js" });
            } finally {
                mediaScanner56.readAppearanceConfig = origReadCfg56;
            }
            assert.strictEqual(preAttrs56.get("data-agy-boot"), "pending", "Pre-boot script must arm data-agy-boot='pending'");
            assert.strictEqual(preAttrs56.get("data-agy-surface"), "light", "Pre-boot script must set light surface before insertCSS");
            assert.strictEqual(preAttrs56.get("data-agy-contrast"), "high", "Pre-boot script must set contrast before insertCSS");
            assert.strictEqual(preAttrs56.get("data-agy-reduce-motion"), "1", "Pre-boot script must set reduce-motion before insertCSS");
            assert.strictEqual(preAttrs56.get("data-agy-no-topbar"), "1", "Pre-boot script must set no-topbar before insertCSS");
            assert.strictEqual(preBodyAttrs56.get("data-agy-theme"), "custom", "Pre-boot script must mark body[data-agy-theme]");

            // Helper to boot real themeRuntime.js + settingsModal.js with controllable DOM, media & timers
            const runRendererBootScenario = async (opts = {}) => {
                const {
                    cfg = { bgMode: "wallpaper", wallpaperEnabled: true, paused: false, staticWallpaperMode: false, reduceMotion: false, weatherMode: "rain" },
                    hasInitialMedia = true,
                    initialTabVisible = true,
                    startWithEmptyRoot = true,
                } = opts;
                const prevRead56 = mediaScanner56.readAppearanceConfig;
                const prevScan56 = mediaScanner56.scanWallpapers;
                mediaScanner56.readAppearanceConfig = () => ({ ...cfg, currentId: hasInitialMedia ? "vid56" : "" });
                mediaScanner56.scanWallpapers = () => (hasInitialMedia ? [{ id: "vid56", index: 0, kind: "video", name: "vid56.mp4", path: "/tmp/vid56.mp4", size: 1024 }] : []);
                let js56 = "";
                try {
                    js56 = wp56.buildInjectedJs("acc56", wp56.BASE_THEME, 12356, "tok_56", { initialTabVisible });
                } finally {
                    mediaScanner56.readAppearanceConfig = prevRead56;
                    mediaScanner56.scanWallpapers = prevScan56;
                }

                const styleProps = new Map();
                const html = {
                    nodeType: 1,
                    dataset: {},
                    style: {
                        setProperty: (k, v) => styleProps.set(k, String(v)),
                        getPropertyValue: (k) => styleProps.get(k) || "",
                        removeProperty: (k) => styleProps.delete(k),
                    },
                    getAttribute: (k) => {
                        const ds = k.replace(/^data-/, "").replace(/-([a-z])/g, (_, c) => c.toUpperCase());
                        return html.dataset[ds] ?? null;
                    },
                    setAttribute: (k, v) => {
                        const ds = k.replace(/^data-/, "").replace(/-([a-z])/g, (_, c) => c.toUpperCase());
                        html.dataset[ds] = String(v);
                    },
                    removeAttribute: (k) => {
                        const ds = k.replace(/^data-/, "").replace(/-([a-z])/g, (_, c) => c.toUpperCase());
                        delete html.dataset[ds];
                    },
                    appendChild() {},
                };
                const makeEl = (tag) => {
                    const listeners = new Map();
                    const el = {
                        nodeType: 1,
                        tagName: String(tag || "DIV").toUpperCase(),
                        id: "",
                        className: "",
                        children: [],
                        childNodes: [],
                        dataset: {},
                        attributes: new Map(),
                        style: {
                            display: "",
                            opacity: "",
                            filter: "",
                            transform: "",
                            setProperty(k, v) { this[k] = String(v); },
                            getPropertyValue(k) { return this[k] || ""; },
                            removeProperty(k) { delete this[k]; },
                        },
                        classList: {
                            _s: new Set(),
                            add(c) { this._s.add(c); },
                            remove(c) { this._s.delete(c); },
                            toggle(c, f) { const on = f === undefined ? !this._s.has(c) : Boolean(f); if (on) this._s.add(c); else this._s.delete(c); return on; },
                            contains(c) { return this._s.has(c); },
                        },
                        paused: true,
                        readyState: 0,
                        currentTime: 0,
                        duration: 60,
                        src: "",
                        complete: false,
                        naturalWidth: 0,
                        width: 0,
                        height: 0,
                        getContext: () => ({
                            clearRect() {}, fillRect() {}, beginPath() {}, arc() {}, fill() {}, stroke() {}, moveTo() {}, lineTo() {},
                            save() {}, restore() {}, translate() {}, scale() {}, setTransform() {}, createLinearGradient: () => ({ addColorStop() {} }),
                            createRadialGradient: () => ({ addColorStop() {} }), createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {},
                        }),
                        appendChild(c) { if (c) { c.parentNode = el; el.children.push(c); el.childNodes.push(c); } return c; },
                        prepend(c) { if (c) { c.parentNode = el; el.children.unshift(c); el.childNodes.unshift(c); } return c; },
                        removeChild(c) { el.children = el.children.filter((x) => x !== c); el.childNodes = el.childNodes.filter((x) => x !== c); },
                        setAttribute(k, v) { el.attributes.set(k, String(v)); if (k === "id") el.id = String(v); },
                        getAttribute(k) { return el.attributes.has(k) ? el.attributes.get(k) : null; },
                        hasAttribute(k) { return el.attributes.has(k); },
                        removeAttribute(k) { el.attributes.delete(k); if (k === "src") el.src = ""; },
                        addEventListener(ev, fn, o) {
                            if (!listeners.has(ev)) listeners.set(ev, []);
                            listeners.get(ev).push({ fn, once: Boolean(o && o.once) });
                        },
                        removeEventListener(ev, fn) {
                            const arr = listeners.get(ev);
                            if (arr) listeners.set(ev, arr.filter((x) => x.fn !== fn));
                        },
                        dispatchEvent(ev) {
                            const type = typeof ev === "string" ? ev : ev?.type;
                            const arr = (listeners.get(type) || []).slice();
                            for (const entry of arr) {
                                if (entry.once) el.removeEventListener(type, entry.fn);
                                entry.fn(typeof ev === "string" ? { type } : ev);
                            }
                        },
                        play() { el.paused = false; return Promise.resolve(); },
                        pause() { el.paused = true; el.dispatchEvent("pause"); },
                        load() {},
                        attachShadow() {
                            const sr = makeEl("shadow");
                            sr.getElementById = () => null;
                            sr.querySelector = () => null;
                            sr.querySelectorAll = () => [];
                            el.shadowRoot = sr;
                            return sr;
                        },
                        querySelector: (sel) => {
                            if (sel === "#agy-wallpaper-layer") return el.children.find((c) => c.id === "agy-wallpaper-layer") || null;
                            return null;
                        },
                        querySelectorAll: () => [],
                        closest: () => null,
                        matches: () => false,
                    };
                    return el;
                };
                const rootEl = makeEl("div");
                rootEl.id = "root";
                const body = makeEl("body");
                if (startWithEmptyRoot) body.appendChild(rootEl);
                let mountedSidebar = null;
                let mountedTitlebar = null;
                let mountedComposer = null;

                const timers = [];
                let tid = 1;
                const moCallbacks = [];
                const winEvs = new Map();
                const readyPosts = [];
                const uiReadyEvents = [];
                let widgetSyncCalls = 0;

                const doc = {
                    documentElement: html,
                    body,
                    head: makeEl("head"),
                    hidden: false,
                    visibilityState: "visible",
                    createElement: makeEl,
                    getElementById: (id) => {
                        if (id === "root") return startWithEmptyRoot ? rootEl : null;
                        if (id === "agy-wallpaper-layer") return body.children.find((c) => c.id === "agy-wallpaper-layer") || null;
                        return null;
                    },
                    querySelector: (sel) => {
                        if (sel.includes('[aria-label="Sidebar"]') && mountedSidebar) return mountedSidebar;
                        if (sel.includes('[data-testid="title-menu-bar"]') && mountedTitlebar) return mountedTitlebar;
                        if (sel.includes(".surface-composer") && mountedComposer) return mountedComposer;
                        return null;
                    },
                    querySelectorAll: () => [],
                    addEventListener() {},
                    removeEventListener() {},
                };
                const win = {
                    innerWidth: 1600,
                    innerHeight: 900,
                    devicePixelRatio: 1,
                    document: doc,
                    __AgyContrast: contrastMod56,
                    __agySyncWidgetsNow: () => { widgetSyncCalls++; },
                    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
                    addEventListener: (ev, fn) => {
                        if (!winEvs.has(ev)) winEvs.set(ev, []);
                        winEvs.get(ev).push(fn);
                    },
                    removeEventListener() {},
                    dispatchEvent: (ev) => {
                        if (ev && ev.type === "agy-ui-ready") uiReadyEvents.push(ev.detail);
                        for (const fn of (winEvs.get(ev?.type) || []).slice()) fn(ev);
                    },
                };
                const sb = {
                    window: win,
                    document: doc,
                    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
                    CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
                    EventSource: class { addEventListener() {} close() {} },
                    fetch: (url, reqOpts) => {
                        const u = String(url || "");
                        if (u.includes("/ui/ready")) {
                            readyPosts.push(JSON.parse(String(reqOpts?.body || "{}")));
                            return Promise.resolve({ json: async () => ({ ok: true }) });
                        }
                        if (u.includes("/list")) return Promise.resolve({ json: async () => ({ videos: [] }) });
                        if (u.includes("/fonts/list")) return Promise.resolve({ json: async () => ({ fonts: [] }) });
                        return Promise.resolve({ json: async () => ({}) });
                    },
                    setTimeout: (fn, ms) => {
                        const item = { id: tid++, fn, ms: Number(ms) || 0, cleared: false };
                        timers.push(item);
                        return item.id;
                    },
                    clearTimeout: (id) => { for (const t of timers) if (t.id === id) t.cleared = true; },
                    setInterval: () => 1,
                    clearInterval() {},
                    requestAnimationFrame: () => 1,
                    cancelAnimationFrame() {},
                    MutationObserver: class {
                        constructor(cb) { this._cb = cb; }
                        observe() { moCallbacks.push(this._cb); }
                        disconnect() {}
                        takeRecords() { return []; }
                    },
                    Math, Date, Number, String, Boolean, Array, Object, Set, Map, WeakMap, JSON, RegExp, Error, Promise, Float32Array, Uint8ClampedArray, Uint8Array, parseInt, parseFloat, isFinite, isNaN, encodeURIComponent,
                };
                sb.globalThis = sb;
                vm.runInNewContext(js56, sb, { filename: "themeRuntime56.test.js" });
                const layer = body.children.find((c) => c.id === "agy-wallpaper-layer");
                const bgVid = layer?.children?.find((c) => c.tagName === "VIDEO") || null;
                return {
                    win, html, rootEl, bgVid, timers, moCallbacks, readyPosts, uiReadyEvents,
                    getWidgetSyncCalls: () => widgetSyncCalls,
                    mountIdeShell: () => {
                        mountedSidebar = makeEl("div");
                        mountedSidebar.getBoundingClientRect = () => ({ left: 0, top: 0, right: 260, bottom: 900, width: 260, height: 900 });
                        mountedTitlebar = makeEl("div");
                        mountedTitlebar.getAttribute = (k) => (k === "data-testid" ? "title-menu-bar" : null);
                        mountedTitlebar.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1600, bottom: 36, width: 1600, height: 36 });
                        mountedComposer = makeEl("div");
                        rootEl.appendChild(mountedSidebar);
                        rootEl.appendChild(mountedComposer);
                        for (const cb of moCallbacks.slice()) cb([]);
                    },
                    fireTimersByMs: (targetMs) => {
                        for (const t of timers.slice()) {
                            if (!t.cleared && t.ms === targetMs) {
                                t.cleared = true;
                                t.fn();
                            }
                        }
                    },
                };
            };

            // 3) Full two-phase synchronized barrier:
            //    - ignores empty React loading wrapper inside #root
            //    - waits for real IDE chrome + first video frame -> sends POST /ui/ready while HOLDING in 'pending' (zero off-screen animation!)
            //    - starts 'revealing' ONLY after host dispatches agy-reveal -> auto-clears will-change into 'ready' at 480ms
            const sc1 = await runRendererBootScenario({ startWithEmptyRoot: true, hasInitialMedia: true, initialTabVisible: true });
            assert.strictEqual(sc1.html.dataset.agyBoot, "pending", "Visible cold boot with empty #root + unready video must hold paint gate in 'pending'");
            assert.strictEqual(sc1.html.dataset.agyLiveVideo, "1", "liveVideoBootIntent must pre-apply data-agy-live-video='1' on cold video boot to prevent backdrop-filter jump");
            assert.strictEqual(sc1.readyPosts.length, 0, "Must not emit /ui/ready before DOM and media are ready");

            // Simulate React mounting a loading spinner wrapper inside #root before Sidebar/Titlebar/Composer exist
            sc1.rootEl.appendChild({ nodeType: 1, tagName: "DIV", className: "loading-spinner" });
            for (const cb of sc1.moCallbacks.slice()) cb([]);
            assert.strictEqual(sc1.html.dataset.agyBoot, "pending", "Empty React loading wrapper inside #root must NOT prematurely release the paint gate");
            assert.strictEqual(sc1.readyPosts.length, 0, "Must NOT send /ui/ready when only a loading spinner is mounted");

            sc1.mountIdeShell();
            assert.strictEqual(sc1.html.dataset.agyBoot, "pending", "Mounting DOM alone must still wait for initial video frame (up to 320ms grace)");

            sc1.bgVid.readyState = 2;
            sc1.bgVid.dispatchEvent("loadeddata");
            assert.strictEqual(sc1.readyPosts.length, 1, "Once real IDE chrome + first video frame are ready, must POST /ui/ready");
            assert.strictEqual(sc1.readyPosts[0].view, "tab");
            assert.strictEqual(sc1.uiReadyEvents.length, 1, "Must dispatch agy-ui-ready event");
            assert.strictEqual(sc1.getWidgetSyncCalls(), 1, "Pre-reveal barrier must synchronously mount/sync extras widgets before first paint");
            assert.strictEqual(sc1.win.__agyThemeApi.getFxRuntimeSnapshot().weatherInsetLeft, 260, "Pre-reveal barrier must refresh weather canvas left inset from mounted Sidebar");
            assert.strictEqual(sc1.win.__agyThemeApi.getFxRuntimeSnapshot().weatherInsetTop, 36, "Pre-reveal barrier must refresh weather canvas top inset from mounted Titlebar");
            assert.strictEqual(sc1.html.dataset.agyBoot, "pending", "Phase 1 READY must hold data-agy-boot='pending' until host dispatches agy-reveal after BaseWindow.show()/setVisible(true)");

            // Phase 2: Host shows window/view and dispatches agy-reveal -> VSync frame -> revealing -> ready
            sc1.win.dispatchEvent({ type: "agy-reveal", detail: { cold: true, firstReveal: true, view: "tab" } });
            sc1.fireTimersByMs(64);
            assert.strictEqual(sc1.html.dataset.agyBoot, "revealing", "Host agy-reveal + VSync paint frame must transition paint gate into 'revealing'");

            sc1.fireTimersByMs(620);
            assert.strictEqual(sc1.html.dataset.agyBoot, "ready", "Reveal timer (620ms) must flip data-agy-boot to 'ready' to auto-clear will-change");

            // 4) Failsafe timeout fallback: startup never hangs when DOM/media AND host agy-reveal never resolve
            const scTimeout = await runRendererBootScenario({ startWithEmptyRoot: true, hasInitialMedia: true, initialTabVisible: true });
            assert.strictEqual(scTimeout.html.dataset.agyBoot, "pending");
            scTimeout.fireTimersByMs(1600);
            assert.strictEqual(scTimeout.readyPosts.length, 1, "1600ms DOM/media failsafe must still signal /ui/ready");
            scTimeout.fireTimersByMs(550);
            assert.strictEqual(scTimeout.html.dataset.agyBoot, "revealing", "550ms host-reveal failsafe must release paint gate into 'revealing' even if host never sends agy-reveal");
            scTimeout.fireTimersByMs(620);
            assert.strictEqual(scTimeout.html.dataset.agyBoot, "ready");

            // 5) Respect reduceMotion: instant 0ms reveal without 'revealing' state or timers
            const scRed = await runRendererBootScenario({
                cfg: { bgMode: "solid", wallpaperEnabled: false, reduceMotion: true },
                hasInitialMedia: false,
                startWithEmptyRoot: false,
                initialTabVisible: true,
            });
            assert.strictEqual(scRed.html.dataset.agyReduceMotion, "1");
            assert.strictEqual(scRed.html.dataset.agyBoot, "ready", "reduceMotion=true must jump straight to 'ready' (0ms, no reveal animation)");
            assert.strictEqual(scRed.win.__agyThemeApi.getBootState().phase, "ready");
            assert(!scRed.timers.some((t) => !t.cleared && t.ms === 620), "reduceMotion=true must not schedule reveal cleanup timer");

            // 6) Cold all_open hidden tab (initialTabVisible: false): notifies /ui/ready and pre-warms straight to 'ready' (zero black screen or flying panels on first click)
            const scCold = await runRendererBootScenario({
                cfg: { bgMode: "solid", wallpaperEnabled: false, reduceMotion: false },
                hasInitialMedia: false,
                startWithEmptyRoot: false,
                initialTabVisible: false,
            });
            assert.strictEqual(scCold.readyPosts.length, 1, "Hidden cold tab must still notify /ui/ready so host does not stall");
            assert.strictEqual(scCold.html.dataset.agyBoot, "ready", "Pre-warmed hidden cold tab must transition straight to data-agy-boot='ready' so first click is instant with zero pop-in");
            assert.strictEqual(scCold.win.__agyThemeApi.getBootState().pendingFirstReveal, false);

            scCold.win.dispatchEvent({ type: "agy-tab-visibility", detail: { visible: true } });
            assert.strictEqual(scCold.html.dataset.agyBoot, "ready", "Activating pre-warmed cold tab must remain immediately 'ready'");
        }

        // 57) Unlimited video duration, scene.pkg raw PNG/MP4/DXT5-LZ4 extraction, project.json file & no-preview guard
        {
            console.log("[57/57] Testing unlimited video duration, scene.pkg image/MP4/DXT5-LZ4 extraction & preview exclusion...");
            const ms57 = require(path.join(ROOT, "customization/agy/services/mediaScanner.js"));
            const wp57 = require(path.join(ROOT, "customization/agy/plugins/wallpaperPlugin.js"));
            const paths57 = require(path.join(ROOT, "customization/agy/core/paths.js"));
            const { PassThrough } = require("stream");

            const buildPkg = (entries) => {
                const ver = Buffer.from("PKGV0001", "utf8");
                const hdrParts = [];
                const verLenBuf = Buffer.alloc(4);
                verLenBuf.writeUInt32LE(ver.length, 0);
                hdrParts.push(verLenBuf, ver);
                const cntBuf = Buffer.alloc(4);
                cntBuf.writeUInt32LE(entries.length, 0);
                hdrParts.push(cntBuf);
                let curOff = 0;
                const dataParts = [];
                for (const ent of entries) {
                    const nb = Buffer.from(ent.name, "utf8");
                    const meta = Buffer.alloc(4 + nb.length + 8);
                    meta.writeUInt32LE(nb.length, 0);
                    nb.copy(meta, 4);
                    meta.writeUInt32LE(curOff, 4 + nb.length);
                    meta.writeUInt32LE(ent.data.length, 8 + nb.length);
                    hdrParts.push(meta);
                    dataParts.push(ent.data);
                    curOff += ent.data.length;
                }
                return Buffer.concat([...hdrParts, ...dataParts]);
            };

            const buildTexB3 = ({ fmt, texW, texH, imgW, imgH, isLz4, decompSize, payload }) => {
                const h1 = Buffer.from("TEXV0005\0TEXI0001\0", "ascii");
                const texi = Buffer.alloc(28);
                texi.writeUInt32LE(fmt, 0);
                texi.writeUInt32LE(0, 4);
                texi.writeUInt32LE(texW, 8);
                texi.writeUInt32LE(texH, 12);
                texi.writeUInt32LE(imgW, 16);
                texi.writeUInt32LE(imgH, 20);
                const h2 = Buffer.from("TEXB0003\0", "ascii");
                const texb = Buffer.alloc(12);
                texb.writeUInt32LE(1, 0);
                texb.writeInt32LE(0, 4);
                texb.writeUInt32LE(1, 8);
                const mip = Buffer.alloc(20);
                mip.writeUInt32LE(texW, 0);
                mip.writeUInt32LE(texH, 4);
                mip.writeUInt32LE(isLz4 ? 1 : 0, 8);
                mip.writeUInt32LE(decompSize || 0, 12);
                mip.writeUInt32LE(payload.length, 16);
                return Buffer.concat([h1, texi, h2, texb, mip, payload]);
            };

            const buildMp4Stub = (durSec, width, height) => {
                const ftyp = Buffer.from("000000146674797069736f6d0000020069736f6d", "hex");
                const mvhd = Buffer.alloc(36);
                mvhd.write("mvhd", 4, "ascii");
                mvhd[8] = 0; // version 0
                mvhd.writeUInt32BE(1000, 20); // timescale (idx + 16)
                mvhd.writeUInt32BE(durSec * 1000, 24); // duration (idx + 20)
                const tkhd = Buffer.alloc(96);
                tkhd.write("tkhd", 4, "ascii");
                tkhd[8] = 0;
                tkhd.writeUInt32BE(width * 65536, 84); // idx + 80
                tkhd.writeUInt32BE(height * 65536, 88); // idx + 84
                return Buffer.concat([ftyp, mvhd, tkhd]);
            };

            const makeLz4LiteralsOnly = (rawBuf) => {
                // Encode buffer as pure LZ4 literal sequence (valid for small test blocks)
                const len = rawBuf.length;
                const extra = len >= 15 ? Math.floor((len - 15) / 255) + 1 : 0;
                const out = Buffer.allocUnsafe(1 + extra + len);
                let p = 0;
                if (len < 15) {
                    out[p++] = len << 4;
                } else {
                    out[p++] = 0xf0;
                    let rem = len - 15;
                    while (rem >= 255) { out[p++] = 255; rem -= 255; }
                    out[p++] = rem;
                }
                rawBuf.copy(out, p);
                return out;
            };

            const tmp57 = fs.mkdtempSync(path.join(os.tmpdir(), "agy-wpscene-"));
            const cfg57 = path.join(tmp57, "cfg");
            const ws57 = path.join(tmp57, "ws");
            const custom57 = path.join(tmp57, "custom");
            fs.mkdirSync(cfg57, { recursive: true });
            fs.mkdirSync(custom57, { recursive: true });

            // 1) Long video (> 240s, e.g. 600s = 10 min) must NOT be skipped
            fs.mkdirSync(path.join(ws57, "long_vid"), { recursive: true });
            fs.writeFileSync(path.join(ws57, "long_vid", "project.json"), JSON.stringify({ title: "Long 10min Video", type: "video" }));
            fs.writeFileSync(path.join(ws57, "long_vid", "bg.mp4"), buildMp4Stub(600, 1920, 1080));

            // 2) Small MP4-in-.tex (< 800KB) in scene.pkg + tiny 336x336 mask sprite
            fs.mkdirSync(path.join(ws57, "small_mp4_tex"), { recursive: true });
            fs.writeFileSync(path.join(ws57, "small_mp4_tex", "project.json"), JSON.stringify({ title: "Compact MP4 Tex", type: "scene" }));
            const smallMp4 = Buffer.concat([buildMp4Stub(15, 1080, 1080), Buffer.alloc(100000)]);
            const smallMp4Tex = buildTexB3({ fmt: 0, texW: 1080, texH: 1080, imgW: 1080, imgH: 1080, isLz4: 0, payload: smallMp4 });
            const tinyEyeMp4Tex = buildTexB3({ fmt: 0, texW: 336, texH: 336, imgW: 336, imgH: 336, isLz4: 0, payload: buildMp4Stub(5, 336, 336) });
            fs.writeFileSync(path.join(ws57, "small_mp4_tex", "scene.pkg"), buildPkg([
                { name: "materials/main.tex", data: smallMp4Tex },
                { name: "materials/eye.tex", data: tinyEyeMp4Tex },
            ]));

            // 3) Single-layer scene.pkg with raw PNG -> zero-copy direct streaming + mask exclusion
            fs.mkdirSync(path.join(ws57, "raw_png_scene"), { recursive: true });
            fs.writeFileSync(path.join(ws57, "raw_png_scene", "project.json"), JSON.stringify({ title: "Raw PNG Scene", type: "scene" }));
            fs.writeFileSync(path.join(ws57, "raw_png_scene", "preview.jpg"), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]));
            const fakePng = Buffer.from("89504e470d0a1a0a0000000d4948445200000780000004380806000000", "hex");
            const bgPngTex = buildTexB3({ fmt: 0, texW: 2048, texH: 2048, imgW: 1920, imgH: 1080, isLz4: 0, payload: fakePng });
            const maskTex = buildTexB3({ fmt: 9, texW: 1920, texH: 1080, imgW: 1920, imgH: 1080, isLz4: 0, payload: Buffer.alloc(128) });
            fs.writeFileSync(path.join(ws57, "raw_png_scene", "scene.pkg"), buildPkg([
                { name: "scene.json", data: Buffer.from(JSON.stringify({
                    general: { orthogonalprojection: { width: 1920, height: 1080 } },
                    objects: [
                        { name: "bg", image: "models/bg.json", visible: true },
                    ],
                })) },
                { name: "models/bg.json", data: Buffer.from(JSON.stringify({ material: "materials/bg.json" })) },
                { name: "materials/bg.json", data: Buffer.from(JSON.stringify({ passes: [{ textures: ["bg"] }] })) },
                { name: "materials/masks/bad.tex", data: maskTex },
                { name: "materials/bg.tex", data: bgPngTex },
            ]));

            // 3b) Multi-layer scene.pkg compositing (blue opaque bg + centered red half-alpha overlay)
            const zlib57 = require("zlib");
            const makeSolidPng = (w, h, r, g, b, a) => {
                const stride = w * 4;
                const raw = Buffer.alloc((stride + 1) * h);
                for (let y = 0; y < h; y++) {
                    const row = y * (stride + 1);
                    for (let x = 0; x < w; x++) {
                        const p = row + 1 + x * 4;
                        raw[p] = r; raw[p + 1] = g; raw[p + 2] = b; raw[p + 3] = a;
                    }
                }
                const mkChunk = (tp, d) => {
                    const l = d ? d.length : 0;
                    const o = Buffer.alloc(12 + l);
                    o.writeUInt32BE(l, 0);
                    o.write(tp, 4, 4, "ascii");
                    if (l) d.copy(o, 8);
                    o.writeUInt32BE(zlib57.crc32(o.subarray(4, 8 + l)) >>> 0, 8 + l);
                    return o;
                };
                const ihdr = Buffer.alloc(13);
                ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
                ihdr[8] = 8; ihdr[9] = 6;
                return Buffer.concat([
                    Buffer.from("89504e470d0a1a0a", "hex"),
                    mkChunk("IHDR", ihdr),
                    mkChunk("IDAT", zlib57.deflateSync(raw)),
                    mkChunk("IEND", null),
                ]);
            };
            fs.mkdirSync(path.join(ws57, "multi_layer_scene"), { recursive: true });
            fs.writeFileSync(path.join(ws57, "multi_layer_scene", "project.json"), JSON.stringify({ title: "Multi Layer Scene", type: "scene" }));
            const mlBgTex = buildTexB3({ fmt: 0, texW: 960, texH: 540, imgW: 960, imgH: 540, isLz4: 0, payload: makeSolidPng(960, 540, 0, 0, 255, 255) });
            const mlFgTex = buildTexB3({ fmt: 0, texW: 960, texH: 540, imgW: 960, imgH: 540, isLz4: 0, payload: makeSolidPng(960, 540, 255, 0, 0, 128) });
            fs.writeFileSync(path.join(ws57, "multi_layer_scene", "scene.pkg"), buildPkg([
                { name: "scene.json", data: Buffer.from(JSON.stringify({
                    general: { orthogonalprojection: { width: 960, height: 540 } },
                    objects: [
                        { name: "bg", image: "models/bg.json", visible: true, size: "960 540", origin: "480 270 0" },
                        { name: "fg", image: "models/fg.json", visible: true, size: "960 540", origin: "480 270 0" },
                    ],
                })) },
                { name: "models/bg.json", data: Buffer.from(JSON.stringify({ material: "materials/bg.json" })) },
                { name: "models/fg.json", data: Buffer.from(JSON.stringify({ material: "materials/fg.json" })) },
                { name: "materials/bg.json", data: Buffer.from(JSON.stringify({ passes: [{ textures: ["bg"] }] })) },
                { name: "materials/fg.json", data: Buffer.from(JSON.stringify({ passes: [{ textures: ["fg"] }] })) },
                { name: "materials/bg.tex", data: mlBgTex },
                { name: "materials/fg.tex", data: mlFgTex },
            ]));

            // 3c) Disassembled animated puppet atlas scene -> must be skipped cleanly
            fs.mkdirSync(path.join(ws57, "puppet_atlas_scene"), { recursive: true });
            fs.writeFileSync(path.join(ws57, "puppet_atlas_scene", "project.json"), JSON.stringify({ title: "Puppet Atlas", type: "scene" }));
            fs.writeFileSync(path.join(ws57, "puppet_atlas_scene", "scene.pkg"), buildPkg([
                { name: "scene.json", data: Buffer.from(JSON.stringify({
                    general: { orthogonalprojection: { width: 1920, height: 1080 } },
                    objects: [
                        {
                            name: "char",
                            image: "models/char.json",
                            visible: true,
                            size: "1920 1080",
                            origin: "960 540 0",
                            animationlayers: [{ id: 1, animation: 1 }],
                        },
                    ],
                })) },
                { name: "models/char.json", data: Buffer.from(JSON.stringify({ material: "materials/char.json", puppet: "models/char_puppet.mdl" })) },
                { name: "materials/char.json", data: Buffer.from(JSON.stringify({ passes: [{ textures: ["char"] }] })) },
                { name: "materials/char.tex", data: bgPngTex },
            ]));

            // 4) Scene.pkg with LZ4-compressed DXT5 (fmt=4, 960x540)
            fs.mkdirSync(path.join(ws57, "dxt5_scene"), { recursive: true });
            fs.writeFileSync(path.join(ws57, "dxt5_scene", "project.json"), JSON.stringify({ title: "DXT5 LZ4 Scene", type: "scene" }));
            const dxtBlocks = (960 / 4) * Math.ceil(540 / 4) * 16;
            const rawDxt = Buffer.alloc(dxtBlocks, 0xff);
            const lz4Dxt = makeLz4LiteralsOnly(rawDxt);
            const dxtTex = buildTexB3({ fmt: 4, texW: 960, texH: 540, imgW: 960, imgH: 540, isLz4: 1, decompSize: rawDxt.length, payload: lz4Dxt });
            fs.writeFileSync(path.join(ws57, "dxt5_scene", "scene.pkg"), buildPkg([
                { name: "materials/hero.tex", data: dxtTex },
            ]));

            // 5) project.json "file" with high-res WebP + rejected low-res/preview-only items
            fs.mkdirSync(path.join(ws57, "pj_webp", "art"), { recursive: true });
            fs.writeFileSync(path.join(ws57, "pj_webp", "project.json"), JSON.stringify({ title: "WebP Cover", type: "image", file: "art/cover.webp" }));
            const webpHdr = Buffer.alloc(32);
            webpHdr.write("RIFF", 0, "ascii");
            webpHdr.writeUInt32LE(24, 4);
            webpHdr.write("WEBP", 8, "ascii");
            webpHdr.write("VP8X", 12, "ascii");
            webpHdr.writeUIntLE(1920 - 1, 24, 3);
            webpHdr.writeUIntLE(1080 - 1, 27, 3);
            fs.writeFileSync(path.join(ws57, "pj_webp", "art", "cover.webp"), webpHdr);

            fs.mkdirSync(path.join(ws57, "preview_only"), { recursive: true });
            fs.writeFileSync(path.join(ws57, "preview_only", "project.json"), JSON.stringify({ title: "Web Preview Only", type: "web", file: "index.html", preview: "preview.jpg" }));
            fs.writeFileSync(path.join(ws57, "preview_only", "preview.jpg"), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]));

            fs.mkdirSync(path.join(ws57, "lowres_img"), { recursive: true });
            fs.writeFileSync(path.join(ws57, "lowres_img", "project.json"), JSON.stringify({ title: "LowRes Cover", type: "image", file: "small.png" }));
            const smallPng = Buffer.from("89504e470d0a1a0a0000000d49484452000001900000012c0806000000", "hex"); // 400x300
            fs.writeFileSync(path.join(ws57, "lowres_img", "small.png"), smallPng);

            const prevCfg57 = process.env.AGY_CONFIG_DIR;
            const prevCustom57 = process.env.AGY_WALLPAPERS_DIR;
            process.env.AGY_CONFIG_DIR = cfg57;
            process.env.AGY_WALLPAPERS_DIR = custom57;
            paths57.invalidatePathsCaches();
            ms57.invalidateAppearanceConfigCache();
            try {
                fs.writeFileSync(path.join(cfg57, "wallpaper_config.json"), JSON.stringify({ wallpaperDir: ws57 }), "utf8");
                const items57 = ms57.scanWallpapers(true);
                const byFolder = new Map(items57.map((it) => [it.folder, it]));

                assert(byFolder.has("long_vid"), "Video longer than 240s must be included without duration limit");
                assert.strictEqual(byFolder.get("long_vid").duration, 600);

                const smallMp4Items = items57.filter((it) => it.folder === "small_mp4_tex");
                assert.strictEqual(smallMp4Items.length, 1, "MP4-in-.tex <800KB must be included while 336x336 sprite is skipped");
                assert.strictEqual(smallMp4Items[0].id, "small_mp4_tex_main.tex");

                assert(byFolder.has("raw_png_scene"), "scene.pkg with raw PNG must be included");
                assert.strictEqual(byFolder.get("raw_png_scene").id, "raw_png_scene_bg.tex", "Single-layer scene must stream directly");
                assert.strictEqual(byFolder.get("raw_png_scene").mime, "image/png");
                assert.strictEqual(byFolder.get("raw_png_scene").width, 1920);
                assert(!byFolder.get("raw_png_scene").texDecode, "Single-layer raw PNG must use zero-copy direct streaming");

                assert(byFolder.has("multi_layer_scene"), "Multi-layer scene.pkg must be included");
                const mlItem = byFolder.get("multi_layer_scene");
                assert(mlItem.texDecode && mlItem.texDecode.sceneComposite, "Multi-layer scene must carry sceneComposite");
                assert.strictEqual(mlItem.texDecode.sceneComposite.layers.length, 2);
                const mlRes = ms57.resolveWeTexImageSource(mlItem);
                assert(mlRes && mlRes.filePath && fs.existsSync(mlRes.filePath), "Multi-layer scene must composite to cached PNG");
                const mlPng = fs.readFileSync(mlRes.filePath);
                assert.strictEqual(mlPng.readUInt32BE(16), 960);
                assert.strictEqual(mlPng.readUInt32BE(20), 540);
                // Verify alpha blend: red(255,0,0,128) over blue(0,0,255,255) -> r~128, g=0, b~127
                const mlIdat = zlib57.inflateSync(mlPng.subarray(8 + 25 + 8, mlPng.length - 12 - 4));
                assert(mlIdat[1] >= 126 && mlIdat[1] <= 130, `Blended red channel expected ~128, got ${mlIdat[1]}`);
                assert.strictEqual(mlIdat[2], 0);
                assert(mlIdat[3] >= 125 && mlIdat[3] <= 129, `Blended blue channel expected ~127, got ${mlIdat[3]}`);

                assert(!byFolder.has("puppet_atlas_scene"), "Animated skeletal puppet atlas scene must be skipped cleanly");

                assert(byFolder.has("dxt5_scene"), "scene.pkg with LZ4+DXT5 must be included");
                const dxtItem = byFolder.get("dxt5_scene");
                assert(dxtItem.texDecode, "DXT5 scene item must carry texDecode descriptor");

                assert(byFolder.has("pj_webp"), "project.json file WebP must be included");
                assert.strictEqual(byFolder.get("pj_webp").width, 1920);
                assert.strictEqual(byFolder.get("pj_webp").height, 1080);

                assert(!byFolder.has("preview_only"), "preview.*-only items must never be ingested");
                assert(!byFolder.has("lowres_img"), "low-res 400x300 scene image must be excluded");

                // Verify handleStreamRoute decodes LZ4+DXT5 to valid 960x540 PNG and caches it
                const dxtChunks = [];
                let dxtStatus = 0;
                const dxtRes = new PassThrough();
                dxtRes.writeHead = (code) => { dxtStatus = code; };
                dxtRes.on("data", (c) => dxtChunks.push(c));
                const dxtDone = new Promise((resolve) => dxtRes.on("finish", resolve));
                wp57.handleStreamRoute({
                    reqUrl: new URL(`http://127.0.0.1/stream/${dxtItem.index}`),
                    req: { method: "GET", headers: {} },
                    res: dxtRes,
                });
                await dxtDone;
                const pngOut = Buffer.concat(dxtChunks);
                assert.strictEqual(dxtStatus, 200);
                assert.strictEqual(pngOut.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", "Streamed decoded DXT5 must be valid PNG");
                assert.strictEqual(pngOut.readUInt32BE(16), 960);
                assert.strictEqual(pngOut.readUInt32BE(20), 540);
            } finally {
                ms57.clearWallpaperCache();
                ms57.invalidateAppearanceConfigCache();
                if (prevCfg57 === undefined) delete process.env.AGY_CONFIG_DIR;
                else process.env.AGY_CONFIG_DIR = prevCfg57;
                if (prevCustom57 === undefined) delete process.env.AGY_WALLPAPERS_DIR;
                else process.env.AGY_WALLPAPERS_DIR = prevCustom57;
                paths57.invalidatePathsCaches();
                fs.rmSync(tmp57, { recursive: true, force: true });
            }
        }

        // 58) Runtime UI smoothness: static-chat blur skip, reveal blur cap, deferred/skipped getImageData & non-blocking boot pill sync
        {
            console.log("[58/58] Testing runtime smoothness (chat card blur skip, reveal blur cap, getImageData skip/defer & deferred pill sync)...");
            const ideCss58 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/ideSurfaces.css"), "utf8");
            const modCss58 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/modalsAndPopovers.css"), "utf8").replace(/\r\n/g, "\n");
            const shellCss58 = fs.readFileSync(path.join(ROOT, "customization/agy/shell/shell.css"), "utf8");
            const themeRt58 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/themeRuntime.js"), "utf8");

            assert(
                ideCss58.includes("[data-main-content-body] .agy-user-bubble") &&
                ideCss58.includes("contain: layout style;"),
                "ideSurfaces.css must skip stacked backdrop-filter on scrollable chat bubbles and isolate layout/style"
            );
            assert(
                ideCss58.includes('html[data-agy-boot="revealing"]:not([data-agy-reduce-motion="1"]):not([data-agy-no-blur="1"]):not([data-agy-blur-skip="1"]):not([data-agy-live-video="1"]) :is([aria-label="Sidebar"], .surface-composer)') &&
                ideCss58.includes("blur(min(var(--agy-panel-blur, 20px), 6px))"),
                "ideSurfaces.css must cap Sidebar & composer blur radius during reveal transform animation"
            );
            assert(
                modCss58.includes("[data-main-content-body] :is(\n    .bg-card,\n    .group\\/terminal-card,\n    .group\\/run-command") &&
                modCss58.includes('html[data-agy-boot="revealing"]:not([data-agy-reduce-motion="1"]):not([data-agy-no-blur="1"]):not([data-agy-blur-skip="1"]):not([data-agy-live-video="1"]) div:has(> div > [data-testid="title-menu-bar"])::before'),
                "modalsAndPopovers.css must skip per-card blur inside scrollable chat viewport and cap titlebar blur during reveal"
            );
            assert(
                shellCss58.includes('html:is([data-agy-live-video="1"], [data-agy-parallax="1"]):not([data-agy-no-blur="1"]) .card') &&
                shellCss58.includes('html[data-agy-boot="revealing"]:not([data-agy-reduce-motion="1"]):not([data-agy-no-blur="1"]) .page .card'),
                "shell.css must skip Picker per-card blur during live video, parallax, and reveal choreography"
            );
            assert(
                !themeRt58.includes("setTimeout(() => schedulePillSync({ full: true }), 350);") &&
                !themeRt58.includes("runDeferredBootPillSync"),
                "themeRuntime.js must not fire redundant mid-boot full-DOM schedulePillSync sweeps"
            );

            // Real VM check of analyzeCurrentWallpaperOnce skip (manual accent + autoContrast=false) and reveal deferral
            const wpMod58 = require(path.join(ROOT, "customization/agy/plugins/wallpaperPlugin.js"));
            const msMod58 = require(path.join(ROOT, "customization/agy/services/mediaScanner.js"));
            const buildWpHarness58 = ({ adaptiveAccent, autoContrast, initialBoot }) => {
                let getImageDataCalls = 0;
                const scheduledTimers = [];
                const docDataset = { agyBoot: initialBoot || "ready" };
                const prevRead58 = msMod58.readAppearanceConfig;
                const prevScan58 = msMod58.scanWallpapers;
                let js58 = "";
                msMod58.readAppearanceConfig = () => ({
                    bgMode: "wallpaper",
                    wallpaperEnabled: true,
                    adaptiveAccent,
                    autoContrast,
                    reduceMotion: false,
                    currentId: "img58",
                });
                msMod58.scanWallpapers = () => [{ id: "img58", index: 0, kind: "image", name: "img58.png", path: "/tmp/img58.png", size: 1024 }];
                try {
                    js58 = wpMod58.buildInjectedJs("default", wpMod58.BASE_THEME, 12358, "tok_58", { initialTabVisible: true });
                } finally {
                    msMod58.readAppearanceConfig = prevRead58;
                    msMod58.scanWallpapers = prevScan58;
                }
                const makeEl58 = (tag) => {
                    const listeners = new Map();
                    const el = {
                        tagName: String(tag || "DIV").toUpperCase(),
                        id: "",
                        className: "",
                        style: {
                            _props: new Map(),
                            setProperty(k, v) { this._props.set(k, String(v)); },
                            getPropertyValue(k) { return this._props.get(k) || ""; },
                            removeProperty(k) { this._props.delete(k); },
                        },
                        dataset: {},
                        children: [],
                        childNodes: [],
                        attributes: new Map(),
                        classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
                        setAttribute(k, v) { this.attributes.set(k, String(v)); },
                        getAttribute(k) { return this.attributes.has(k) ? this.attributes.get(k) : null; },
                        hasAttribute(k) { return this.attributes.has(k); },
                        removeAttribute(k) { this.attributes.delete(k); },
                        appendChild(c) { this.children.push(c); return c; },
                        prepend(c) { this.children.unshift(c); return c; },
                        addEventListener(t, fn) {
                            if (!listeners.has(t)) listeners.set(t, []);
                            listeners.get(t).push(fn);
                        },
                        removeEventListener() {},
                        dispatchLocal(t) {
                            const arr = listeners.get(t) || [];
                            for (const fn of arr.slice()) fn();
                        },
                        querySelector: () => null,
                        querySelectorAll: () => [],
                        closest: () => null,
                        matches: () => false,
                        attachShadow() {
                            return {
                                appendChild() {},
                                prepend() {},
                                querySelector: () => null,
                                querySelectorAll: () => [],
                                getElementById: () => null,
                            };
                        },
                    };
                    if (el.tagName === "CANVAS") {
                        el.getContext = () => ({
                            drawImage() {},
                            clearRect() {},
                            setTransform() {},
                            getImageData() {
                                getImageDataCalls++;
                                return { data: new Uint8ClampedArray(32 * 18 * 4).fill(180) };
                            },
                        });
                    }
                    if (el.tagName === "IMG") {
                        el.complete = true;
                        el.naturalWidth = 1920;
                        el.naturalHeight = 1080;
                    }
                    return el;
                };
                const htmlEl = makeEl58("html");
                htmlEl.dataset = docDataset;
                htmlEl.setAttribute = (k, v) => {
                    htmlEl.attributes.set(k, String(v));
                    if (k === "data-agy-boot") docDataset.agyBoot = String(v);
                };
                const bodyEl = makeEl58("body");
                const doc58 = {
                    documentElement: htmlEl,
                    body: bodyEl,
                    head: makeEl58("head"),
                    hidden: false,
                    visibilityState: "visible",
                    readyState: "complete",
                    createElement: makeEl58,
                    getElementById: () => null,
                    querySelector: () => null,
                    querySelectorAll: () => [],
                    addEventListener() {},
                    removeEventListener() {},
                };
                const win58 = {
                    document: doc58,
                    innerWidth: 1440,
                    innerHeight: 900,
                    devicePixelRatio: 1,
                    addEventListener() {},
                    removeEventListener() {},
                    dispatchEvent() {},
                    matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }),
                    getComputedStyle: () => ({}),
                    CustomEvent: function CustomEvent(t, o) { this.type = t; this.detail = o?.detail; },
                    location: { href: "http://127.0.0.1/" },
                    navigator: { language: "en-US" },
                };
                const sb58 = {
                    window: win58,
                    document: doc58,
                    console,
                    Date,
                    Math,
                    Number,
                    String,
                    Boolean,
                    Array,
                    Object,
                    Set,
                    Map,
                    WeakSet,
                    WeakMap,
                    RegExp,
                    JSON,
                    URL,
                    Promise,
                    Uint8ClampedArray,
                    Float32Array,
                    Uint8Array,
                    parseInt,
                    parseFloat,
                    isFinite,
                    isNaN,
                    encodeURIComponent,
                    CustomEvent: win58.CustomEvent,
                    MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } },
                    ResizeObserver: class { observe() {} disconnect() {} },
                    setTimeout: (fn, ms) => {
                        const rec = { fn, ms: Number(ms) || 0, cleared: false };
                        scheduledTimers.push(rec);
                        return scheduledTimers.length;
                    },
                    clearTimeout: (id) => {
                        if (scheduledTimers[id - 1]) scheduledTimers[id - 1].cleared = true;
                    },
                    setInterval: () => 1,
                    clearInterval() {},
                    requestAnimationFrame: () => 1,
                    cancelAnimationFrame() {},
                    fetch: async () => ({ ok: false, json: async () => ({}) }),
                };
                sb58.globalThis = sb58;
                vm.runInNewContext(js58, sb58);
                const layerEl = bodyEl.children.find((c) => c.id === "agy-wallpaper-layer");
                const imgEl = layerEl?.children?.find((c) => c.tagName === "IMG") || null;
                return {
                    win: win58,
                    doc: doc58,
                    imgEl,
                    getImageDataCalls: () => getImageDataCalls,
                    scheduledTimers,
                };
            };

            const hSkip = buildWpHarness58({ adaptiveAccent: false, autoContrast: false, initialBoot: "ready" });
            hSkip.win.__agyThemeApi.buildSerializedDomDump();
            assert.strictEqual(hSkip.win.__agyThemeApi.getAccentTrace().reason, "sampling_not_needed", "Manual accent + autoContrast=false must report sampling_not_needed");
            assert.strictEqual(hSkip.getImageDataCalls(), 0, "Manual accent + autoContrast=false must NOT trigger synchronous GPU->CPU getImageData readback");
            const forcedRes58 = hSkip.win.__agyThemeApi.resampleAccent();
            assert(hSkip.getImageDataCalls() >= 1 && forcedRes58, "Explicit force resampleAccent() must still work even when adaptiveAccent=false");

            const hReveal = buildWpHarness58({ adaptiveAccent: true, autoContrast: true, initialBoot: "revealing" });
            hReveal.doc.documentElement.dataset.agyBoot = "revealing";
            const beforeRevealCalls = hReveal.getImageDataCalls();
            hReveal.win.__agyThemeApi.buildSerializedDomDump();
            assert.strictEqual(hReveal.win.__agyThemeApi.getAccentTrace().reason, "deferred_during_reveal", "Non-forced sampling during data-agy-boot='revealing' must defer instead of stalling reveal");
            assert.strictEqual(hReveal.getImageDataCalls(), beforeRevealCalls, "Deferred reveal-phase sampling must perform 0 getImageData calls while revealing");
            const revealDeferTimer = hReveal.scheduledTimers.find((t) => !t.cleared && t.ms === 520);
            assert(revealDeferTimer, "Reveal-phase wallpaper sampling must schedule a 520ms post-reveal deferral timer");
            hReveal.doc.documentElement.dataset.agyBoot = "ready";
            revealDeferTimer.fn();
            assert(hReveal.getImageDataCalls() > beforeRevealCalls, "Deferred timer must complete wallpaper sampling once reveal finishes");
        }

        // 59) Weather rendering smoothness (cached canvas/fog gradient, precomputed rain vectors, 128x64 fog tile) & cross-account FX parity
        {
            console.log("[59/59] Testing weather gradient/canvas caching, precomputed rain vectors, Sidebar ResizeObserver & cross-account FX parity...");
            const themeRt59 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/themeRuntime.js"), "utf8").replace(/\r\n/g, "\n");
            assert(
                themeRt59.includes("let cachedWeatherCanvasInfo =") &&
                themeRt59.includes("let cachedFogVeilGrad = null;") &&
                themeRt59.includes("function attachWeatherSidebarResizeObserver()"),
                "themeRuntime.js must cache weather canvas/fog gradient and track Sidebar resizes across accounts"
            );
            assert(
                themeRt59.includes("dx: (vx / norm) * len,") &&
                themeRt59.includes("fxBuckets[b].push(rx, ry, rx + p.dx, ry + p.dy);"),
                "Rain/storm particles must precompute dx/dy vectors once instead of calling Math.hypot per drop per frame"
            );
            assert(
                themeRt59.includes("const tw = 128, th = 64;") &&
                themeRt59.includes("for (let t = 0; t < Math.min(1, weatherParticles.length); t++)"),
                "Fog must use lightweight 128x64 noise tile and single mist sheet pass for 2-CU iGPU"
            );
            assert(
                themeRt59.includes("if (ranSync) {\n            fxSyncRafDetected = true;") &&
                themeRt59.includes("fxSyncRafDetected = false;\n        weatherInsetCache.ts = 0;"),
                "themeRuntime.js must never poison fxSyncRafDetected on nested calls and must reset FX cadence/inset on tab activation"
            );
            assert(
                themeRt59.includes('document.documentElement?.dataset?.agyBoot === "revealing"') &&
                themeRt59.includes("bakeSceneImgTimer = setTimeout(runBake, 550);"),
                "scheduleBakeStaticSceneImg must defer JPEG canvas encoding while data-agy-boot='revealing'"
            );
        }

        // 60) Stage 2: Lazy Shadow DOM, spinner continuity, _listRouteCache & INITIAL_MEDIA filter fixes, host metrics cache, FX continuity bus, cached fog gradients & zero 2.5s BCR polling
        {
            console.log("[60/60] Testing Stage 2 (lazy Shadow DOM, smooth spinner CSS, host metrics cache, INITIAL_MEDIA filter, cross-tab FX continuity & zero BCR polling)...");
            const wpMod60 = require(path.join(ROOT, "customization/agy/plugins/wallpaperPlugin.js"));
            const msMod60 = require(path.join(ROOT, "customization/agy/services/mediaScanner.js"));
            const wpLayerCss60 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/wallpaperLayer.css"), "utf8");
            const ideCss60 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/ideSurfaces.css"), "utf8");
            const plJs60 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/playerWidget.js"), "utf8");

            // 1) Spinner smoothness CSS & no-blur .switch-overlay & zero agyBootWallpaperSettle scale jump
            assert(!wpLayerCss60.includes("@keyframes agyBootWallpaperSettle"), "wallpaperLayer.css must not scale-jump #agy-wallpaper-layer on reveal");
            assert(wpLayerCss60.includes('html[data-agy-window-blurred="1"] :not(.animate-spin):not([data-agy-spinner="1"])'), "wallpaperLayer.css must keep .animate-spin smooth when window is blurred");
            assert(ideCss60.includes('[class*="animate-"]:not(.animate-spin)') && ideCss60.includes('html:not([data-agy-tab-hidden="1"]):not([data-agy-reduce-motion="1"]) .animate-spin'), "ideSurfaces.css must exclude .animate-spin from blur pause and hint will-change: transform");
            assert(plJs60.includes(':host-context(html[data-agy-live-video="1"]) .switch-overlay') && plJs60.includes("will-change: transform;"), "playerWidget.js must disable switch-overlay blur under live video and compositor-hint .spinner");

            // 2) INITIAL_MEDIA filtering respects hiddenIds / hideMature / hideLowRes / mediaFilter & _listRouteCache null-safety
            const sampleItems60 = [
                { id: "hidden0", index: 0, kind: "video", isMature: false, isLowRes: false },
                { id: "mature1", index: 1, kind: "video", isMature: true, isLowRes: false },
                { id: "low2", index: 2, kind: "image", isMature: false, isLowRes: true },
                { id: "goodImg3", index: 3, kind: "image", isMature: false, isLowRes: false },
            ];
            const picked60 = wpMod60.selectActiveWallpaperItem(sampleItems60, {
                hiddenIds: ["hidden0"],
                hideMature: true,
                hideLowRes: true,
                mediaFilter: "image",
                currentId: "hidden0",
            });
            assert.strictEqual(picked60?.id, "goodImg3", "selectActiveWallpaperItem must filter hiddenIds, hideMature, hideLowRes & mediaFilter");

            // Host metrics cache round-trip + SSE broadcast
            const sseBroadcasts60 = [];
            const savedM60 = wpMod60.setCachedWallpaperMetrics(
                { id: "goodImg3", adaptiveRgb: "110, 190, 250", brightLuma: 195, darkLuma: 60, lumaBoost: 0.24 },
                (ev, p) => sseBroadcasts60.push({ ev, p })
            );
            assert.strictEqual(savedM60?.adaptiveRgb, "110, 190, 250");
            assert.strictEqual(wpMod60.getCachedWallpaperMetrics("goodImg3")?.lumaBoost, 0.24);
            assert.strictEqual(sseBroadcasts60.length, 1);
            assert.strictEqual(sseBroadcasts60[0].ev, "wallpaper-metrics");

            // _listRouteCache defensive guard when handleListRoute runs after cache reset
            const prevScan60 = msMod60.scanWallpapers;
            const prevRead60 = msMod60.readAppearanceConfig;
            msMod60.scanWallpapers = () => sampleItems60;
            msMod60.readAppearanceConfig = () => ({ bgMode: "wallpaper", currentId: "goodImg3", hiddenIds: ["hidden0"], hideMature: true, hideLowRes: true, mediaFilter: "image" });
            let listResBody60 = "";
            try {
                wpMod60.handleListRoute({
                    reqUrl: new URL("http://127.0.0.1:12345/list"),
                    res: { writeHead() {}, end(b) { listResBody60 = String(b || ""); } },
                });
            } finally {
                msMod60.scanWallpapers = prevScan60;
                msMod60.readAppearanceConfig = prevRead60;
            }
            assert(listResBody60.includes("goodImg3"), "handleListRoute must return valid JSON cleanly");

            // 3) Dual-tab VM verification: Lazy Shadow DOM + host metrics skip getImageData + identical cross-tab parallax/weather + zero 2.5s BCR polling + fog gradient cache + video poster before 3.5s detach
            const spawnTabVm60 = (label, bootOverrides = {}, hooks = {}) => {
                let getImgDataCount = 0;
                let bcrSidebarCount = 0;
                let linearGradCount = 0;
                let shadowAttachCount = 0;
                const sampleFill = Number.isFinite(hooks.sampleFill) ? hooks.sampleFill : 180;
                const winEvs = new Map();
                const rafQ = [];
                const timers = [];
                let nextRaf = 1;
                let nextTid = 1;
                let mockNow = 1700000050000;
                const contrast60 = require(path.join(ROOT, "customization/agy/core/colorContrast.js"));
                const mkStyle = () => {
                    const p = new Map();
                    return {
                        display: "", opacity: "", filter: "", transform: "", willChange: "", objectFit: "", colorScheme: "", cssText: "", visibility: "",
                        setProperty(k, v) { p.set(String(k), String(v)); },
                        getPropertyValue(k) { return p.get(String(k)) || ""; },
                        removeProperty(k) { p.delete(String(k)); },
                    };
                };
                const mkEl = (tag, id = "") => {
                    const attrs = new Map();
                    const evs = new Map();
                    const ch = [];
                    const cls = new Set();
                    const el = {
                        nodeType: 1, tagName: String(tag || "DIV").toUpperCase(), id, className: "",
                        dataset: {}, children: ch, style: mkStyle(), isConnected: true, parentNode: null, parentElement: null,
                        src: "", width: 0, height: 0, naturalWidth: 1920, naturalHeight: 1080, complete: true,
                        videoWidth: 1920, videoHeight: 1080, readyState: 4, paused: true, muted: true, volume: 0, playbackRate: 1, currentTime: 12.5, duration: 60,
                        classList: {
                            add(...a) { a.forEach((c) => cls.add(c)); },
                            remove(...a) { a.forEach((c) => cls.delete(c)); },
                            toggle(c, f) { if (f === undefined) { if (cls.has(c)) cls.delete(c); else cls.add(c); } else if (f) cls.add(c); else cls.delete(c); },
                            contains: (c) => cls.has(c),
                        },
                        setAttribute(k, v) { attrs.set(k, String(v)); if (k === "src") el.src = String(v); },
                        getAttribute(k) { return k === "src" ? (el.src || null) : (attrs.has(k) ? attrs.get(k) : null); },
                        hasAttribute(k) { return k === "src" ? Boolean(el.src) : attrs.has(k); },
                        removeAttribute(k) { attrs.delete(k); if (k === "src") el.src = ""; },
                        appendChild(c) { if (c) { c.parentNode = el; c.parentElement = el; ch.push(c); } return c; },
                        prepend(c) { if (c) { c.parentNode = el; c.parentElement = el; ch.unshift(c); } },
                        append(...ns) { ns.forEach((c) => el.appendChild(c)); },
                        addEventListener(ev, fn) { if (!evs.has(ev)) evs.set(ev, []); evs.get(ev).push(fn); },
                        removeEventListener() {},
                        attachShadow() {
                            shadowAttachCount++;
                            const sr = mkEl("#shadow-root");
                            sr.getElementById = (x) => sr.querySelector("#" + x);
                            el.shadowRoot = sr;
                            return sr;
                        },
                        querySelector(sel) {
                            if (sel.startsWith("#")) {
                                const want = sel.slice(1);
                                const stack = [...ch];
                                while (stack.length) {
                                    const cur = stack.shift();
                                    if (cur.id === want) return cur;
                                    if (cur.children) stack.push(...cur.children);
                                }
                                // Return synthetic backdrop/panel on demand when innerHTML wasn't parsed in mini-DOM
                                if (el.tagName === "#SHADOW-ROOT" && (want === "backdrop" || want === "panel")) {
                                    const syn = mkEl("div", want);
                                    el.appendChild(syn);
                                    return syn;
                                }
                            }
                            return null;
                        },
                        querySelectorAll: () => [],
                        getContext: () => ({
                            setTransform() {}, clearRect() {}, beginPath() {},
                            moveTo(x, y) { if (typeof hooks.onMoveTo === "function") hooks.onMoveTo(x, y, el.id); },
                            lineTo() {}, closePath() {}, stroke() {}, fill() {}, arc() {}, ellipse() {}, fillRect() {}, drawImage() {},
                            getImageData: () => { getImgDataCount++; return { data: new Uint8ClampedArray(64 * 36 * 4).fill(sampleFill) }; },
                            createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
                            putImageData() {},
                            createLinearGradient: () => { linearGradCount++; return { addColorStop() {} }; },
                            createRadialGradient: () => ({ addColorStop() {} }),
                        }),
                        toDataURL: () => "data:image/jpeg;base64,TABPOSTER60",
                        play: () => { el.paused = false; return Promise.resolve(); },
                        pause: () => { el.paused = true; },
                        load() {},
                    };
                    return el;
                };
                const html = mkEl("html");
                const head = mkEl("head");
                const body = mkEl("body");
                const sidebar = mkEl("aside");
                sidebar.setAttribute("aria-label", "Sidebar");
                sidebar.getBoundingClientRect = () => { bcrSidebarCount++; return { left: 0, top: 0, right: 260, bottom: 800, width: 260, height: 800 }; };
                body.appendChild(sidebar);
                html.append(head, body);
                const doc = {
                    documentElement: html, head, body, hidden: false, visibilityState: "visible", readyState: "complete",
                    createElement: (t) => mkEl(t),
                    getElementById: (id) => html.querySelector("#" + id),
                    querySelector: (s) => (s.includes("Sidebar") ? sidebar : html.querySelector(s)),
                    querySelectorAll: () => [],
                    addEventListener() {}, removeEventListener() {},
                };
                const CustomEvent60 = class { constructor(t, o) { this.type = t; this.detail = o?.detail; } };
                const win = {
                    document: doc, innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1,
                    CustomEvent: CustomEvent60,
                    matchMedia: () => ({ matches: true, addEventListener() {} }),
                    addEventListener(ev, fn) { if (!winEvs.has(ev)) winEvs.set(ev, []); winEvs.get(ev).push(fn); },
                    removeEventListener() {},
                    dispatchEvent(ev) { for (const fn of (winEvs.get(ev.type) || []).slice()) fn(ev); },
                    requestAnimationFrame: (fn) => { const id = nextRaf++; rafQ.push({ id, fn, cancelled: false }); return id; },
                    cancelAnimationFrame: (id) => { const r = rafQ.find((x) => x.id === id); if (r) r.cancelled = true; },
                    performance: { now: () => mockNow },
                };
                win.window = win;
                const MockDate = class extends Date { constructor(...a) { super(...a); } static now() { return mockNow; } };
                const sb = {
                    window: win, self: win, document: doc, console,
                    __AgyContrast: contrast60,
                    __AGY_WP_BOOT__: {
                        port: 12360, apiToken: "tok_60",
                        baseTheme: wpMod60.BASE_THEME,
                        initialTabVisible: true,
                        initialBgMode: "wallpaper",
                        initialWallpaperEnabled: true,
                        videoEpochMs: 1700000000000,
                        weatherEpochMs: 1700000000000,
                        initialMedia: { id: "vid60", index: 0, kind: "video", src: "http://127.0.0.1:12360/stream/0?t=tok_60" },
                        initialWallpaperMetrics: { id: "vid60", adaptiveRgb: "110, 190, 250", brightLuma: 195, darkLuma: 60, lumaBoost: 0.24 },
                        initialConfig: {
                            bgMode: "wallpaper", wallpaperEnabled: true, adaptiveAccent: true, autoContrast: true,
                            parallaxEnabled: true, parallaxStrength: 1.0, weatherMode: "fog", weatherIntensity: 0.8,
                            reduceMotion: false, currentId: "vid60",
                        },
                        ...bootOverrides,
                    },
                    CustomEvent: CustomEvent60, Date: MockDate, performance: win.performance,
                    localStorage: { getItem: () => null, setItem() {} },
                    requestAnimationFrame: win.requestAnimationFrame, cancelAnimationFrame: win.cancelAnimationFrame,
                    setTimeout: (fn, ms) => { const it = { id: nextTid++, fn, ms: Number(ms) || 0, cleared: false }; timers.push(it); return it.id; },
                    clearTimeout: (id) => { const it = timers.find((x) => x.id === id); if (it) it.cleared = true; },
                    setInterval: () => 1, clearInterval() {},
                    EventSource: class { addEventListener() {} close() {} },
                    MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } },
                    ResizeObserver: class { observe() {} disconnect() {} },
                    fetch: async (url, reqOpts) => {
                        if (typeof hooks.onFetch === "function") hooks.onFetch(url, reqOpts);
                        return { ok: true, json: async () => ({ videos: [], fonts: [] }) };
                    },
                    Math, Number, String, Boolean, Array, Object, Set, Map, WeakMap, JSON, RegExp, Error, Promise, Float32Array, Uint8ClampedArray, Uint8Array, parseInt, parseFloat, isFinite, isNaN, encodeURIComponent,
                };
                sb.globalThis = sb;
                const rtFiles = [
                    fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/browserHoleChrome.js"), "utf8"),
                    fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/surfaceTagger.js"), "utf8"),
                    fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/themeRuntime.js"), "utf8"),
                    fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/settingsModal.js"), "utf8"),
                ].join("\n");
                vm.runInNewContext(`(() => {\n${rtFiles}\n})();`, sb, { filename: `tab_${label}.test.js` });
                return {
                    win, doc, timers, rafQ,
                    setNow(v) { mockNow = v; },
                    getCounts: () => ({ getImgDataCount, bcrSidebarCount, linearGradCount, shadowAttachCount }),
                    resetCounts: () => { getImgDataCount = 0; bcrSidebarCount = 0; linearGradCount = 0; },
                };
            };

            const tabA = spawnTabVm60("A");
            const tabB = spawnTabVm60("B");

            // Lazy Shadow DOM: ZERO attachShadow & DOM mount before openModal()
            assert.strictEqual(tabA.win.__agyThemeApi.isModalUiReady(), false, "Shadow DOM modal must stay lazy before openModal()");
            assert.strictEqual(tabA.getCounts().shadowAttachCount, 0, "Cold tab boot must perform ZERO attachShadow() calls");
            assert.strictEqual(tabA.doc.getElementById("agy-wp-shadow-host"), null, "Cold tab boot must not mount #agy-wp-shadow-host before openModal()");
            tabA.win.__agyWallpaperOpenModal("perf");
            assert.strictEqual(tabA.win.__agyThemeApi.isModalUiReady(), true, "openModal() must build Shadow DOM lazily on first open");
            assert.strictEqual(tabA.getCounts().shadowAttachCount, 1);

            // Host-cached wallpaper metrics skip canvas getImageData() completely on Tab B
            tabB.resetCounts();
            tabB.win.__agyThemeApi.getAccentTrace();
            assert.strictEqual(tabB.getCounts().getImgDataCount, 0, "Tab with initialWallpaperMetrics must perform 0 getImageData() readbacks");
            assert.strictEqual(tabB.win.__agyThemeApi.getState().adaptiveRgb, "110, 190, 250");

            // Identical cross-account parallax snap from Host Continuity Bus
            const busEv = { visible: true, parallax: { nx: 0.6, ny: -0.4 }, videoEpochMs: 1700000000000, weatherEpochMs: 1700000000000 };
            tabA.win.dispatchEvent(new tabA.win.CustomEvent("agy-tab-visibility", { detail: busEv }));
            tabB.win.dispatchEvent(new tabB.win.CustomEvent("agy-tab-visibility", { detail: busEv }));
            const snapA60 = tabA.win.__agyThemeApi.getFxRuntimeSnapshot();
            const snapB60 = tabB.win.__agyThemeApi.getFxRuntimeSnapshot();
            assert.strictEqual(snapA60.parallaxX, snapB60.parallaxX, "Account A & B must have identical parallaxX on switch");
            assert.strictEqual(snapA60.parallaxY, snapB60.parallaxY, "Account A & B must have identical parallaxY on switch");
            assert.strictEqual(snapA60.mediaScale, snapB60.mediaScale, "Account A & B must have identical overscan mediaScale");
            assert.strictEqual(snapA60.weatherParticleCount, snapB60.weatherParticleCount, "Account A & B must have identical weather particle count");

            // Event-driven weather inset (ZERO 2.5s getBoundingClientRect() polling) & cached fog band gradients
            tabA.resetCounts();
            tabA.setNow(1700000060000); // +10 seconds later (well past old 2500ms TTL!)
            let stepTs60 = 5000;
            for (let f = 0; f < 4; f++) {
                const pending = tabA.rafQ.filter((r) => !r.cancelled);
                tabA.rafQ.length = 0;
                if (pending.length) pending[pending.length - 1].fn(stepTs60);
                stepTs60 += 40;
            }
            assert.strictEqual(tabA.getCounts().bcrSidebarCount, 0, "drawWeatherFrame must perform ZERO 2.5s getBoundingClientRect() polling when Sidebar did not resize");
            assert.strictEqual(tabA.getCounts().linearGradCount, 0, "Cached fog band gradients must perform ZERO createLinearGradient() allocations on steady frames");

            // Hidden tab preserves parallax pose + captures bgVideo.poster before 3500ms detach
            const bgVidA60 = tabA.doc.getElementById("agy-wallpaper-layer").children.find((c) => c.tagName === "VIDEO");
            assert(bgVidA60, "bgVideo must exist in wallpaper layer");
            bgVidA60.src = "http://127.0.0.1:12360/stream/0?t=tok_60";
            tabA.timers.length = 0;
            tabA.win.dispatchEvent(new tabA.win.CustomEvent("agy-tab-visibility", { detail: { visible: false } }));
            assert.strictEqual(tabA.win.__agyThemeApi.getFxRuntimeSnapshot().parallaxX, snapA60.parallaxX, "Hiding tab must preserve parallaxX without snapping to 0");
            const detTimerA60 = tabA.timers.find((t) => !t.cleared && t.ms === 3500);
            assert(detTimerA60, "Hiding tab must schedule 3500ms video detach");
            detTimerA60.fn();
            assert.strictEqual(bgVidA60.src, "", "3500ms hidden detach must clear bgVideo.src");
            assert.strictEqual(bgVidA60.getAttribute("poster"), "data:image/jpeg;base64,TABPOSTER60", "3500ms hidden detach must capture video poster before clearing src");

            // Regression (Bug #1): __agyWaitFirstMediaFrame hydrates deferred INITIAL_MEDIA when tab.view starts behind /shell/splash (document.hidden === true)
            {
                const tabBehindSplash = spawnTabVm60("SplashImg", {
                    initialTabVisible: true,
                    initialMedia: { id: "imgSplash", index: 2, kind: "image", src: "http://127.0.0.1:12360/stream/2?t=tok_60" },
                    initialConfig: { bgMode: "wallpaper", wallpaperEnabled: true, currentId: "imgSplash" },
                });
                // Simulate Chromium hidden-WCV initial state before setVisible(true): reset sceneImg.src & force hidden
                const splashImgEl = tabBehindSplash.doc.getElementById("agy-wallpaper-layer").children.find((c) => c.tagName === "IMG");
                assert(splashImgEl, "sceneImg must exist");
                // Re-run with document.hidden=true at boot time to verify real Electron cold-boot path
                let hiddenBootResolved = false;
                const hiddenWinEvs = new Map();
                const hiddenImgEvs = new Map();
                const mkHiddenEl = (tag) => {
                    const attrs = new Map();
                    const el = {
                        tagName: String(tag || "div").toUpperCase(),
                        id: "", className: "", dataset: {}, children: [], childNodes: [], parentNode: null,
                        src: "", complete: false, naturalWidth: 0, naturalHeight: 0, readyState: 0, paused: true,
                        style: { display: "", opacity: "", filter: "", transform: "", setProperty(k, v) { this[k] = String(v); }, getPropertyValue(k) { return this[k] || ""; }, removeProperty(k) { delete this[k]; } },
                        classList: { _s: new Set(), add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); }, toggle() {}, contains: () => false },
                        setAttribute(k, v) { attrs.set(k, String(v)); if (k === "id") el.id = String(v); },
                        getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
                        hasAttribute(k) { return attrs.has(k); },
                        removeAttribute(k) { attrs.delete(k); if (k === "src") el.src = ""; },
                        appendChild(c) { if (c) { c.parentNode = el; el.children.push(c); el.childNodes.push(c); } return c; },
                        prepend(c) { if (c) { c.parentNode = el; el.children.unshift(c); el.childNodes.unshift(c); } return c; },
                        addEventListener(ev, fn) { if (el.tagName === "IMG") { if (!hiddenImgEvs.has(ev)) hiddenImgEvs.set(ev, []); hiddenImgEvs.get(ev).push(fn); } },
                        removeEventListener() {},
                        querySelector: () => null, querySelectorAll: () => [],
                        getContext: () => ({ clearRect() {}, fillRect() {}, drawImage() {}, setTransform() {}, getImageData: () => ({ data: new Uint8ClampedArray(16) }) }),
                        play: () => Promise.resolve(), pause() {}, load() {},
                    };
                    return el;
                };
                const hHtml = mkHiddenEl("html");
                const hBody = mkHiddenEl("body");
                hHtml.appendChild(hBody);
                const hDoc = {
                    documentElement: hHtml, body: hBody, head: mkHiddenEl("head"),
                    hidden: true, visibilityState: "hidden", readyState: "complete",
                    createElement: mkHiddenEl,
                    getElementById: (id) => hBody.children.find((c) => c.id === id) || null,
                    querySelector: () => null, querySelectorAll: () => [],
                    addEventListener() {}, removeEventListener() {},
                };
                const hWin = {
                    document: hDoc, innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1,
                    CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
                    matchMedia: () => ({ matches: false, addEventListener() {} }),
                    addEventListener(ev, fn) { if (!hiddenWinEvs.has(ev)) hiddenWinEvs.set(ev, []); hiddenWinEvs.get(ev).push(fn); },
                    removeEventListener() {}, dispatchEvent() {},
                };
                hWin.window = hWin;
                const hSb = {
                    window: hWin, self: hWin, document: hDoc, console, __AgyContrast: require(path.join(ROOT, "customization/agy/core/colorContrast.js")),
                    __AGY_WP_BOOT__: {
                        port: 12360, apiToken: "tok_60", baseTheme: wpMod60.BASE_THEME,
                        initialTabVisible: true, initialBgMode: "wallpaper", initialWallpaperEnabled: true,
                        initialMedia: { id: "imgSplash", index: 2, kind: "image", src: "http://127.0.0.1:12360/stream/2?t=tok_60" },
                        initialConfig: { bgMode: "wallpaper", wallpaperEnabled: true, currentId: "imgSplash" },
                    },
                    CustomEvent: hWin.CustomEvent, Date, performance: { now: () => Date.now() },
                    localStorage: { getItem: () => null, setItem() {} },
                    requestAnimationFrame: () => 1, cancelAnimationFrame() {},
                    setTimeout, clearTimeout, setInterval: () => 1, clearInterval() {},
                    EventSource: class { addEventListener() {} close() {} },
                    MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } },
                    ResizeObserver: class { observe() {} disconnect() {} },
                    fetch: async (url, reqOpts) => {
                        if (typeof hooks.onFetch === "function") hooks.onFetch(url, reqOpts);
                        return { ok: true, json: async () => ({ videos: [], fonts: [] }) };
                    },
                    Math, Number, String, Boolean, Array, Object, Set, Map, WeakMap, JSON, RegExp, Error, Promise, Float32Array, Uint8ClampedArray, Uint8Array, parseInt, parseFloat, isFinite, isNaN, encodeURIComponent,
                };
                hSb.globalThis = hSb;
                const rtFilesH = [
                    fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/browserHoleChrome.js"), "utf8"),
                    fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/surfaceTagger.js"), "utf8"),
                    fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/themeRuntime.js"), "utf8"),
                ].join("\n");
                vm.runInNewContext(`(() => {\n${rtFilesH}\n})();`, hSb, { filename: "splashHiddenBoot.test.js" });
                const hImg = hDoc.getElementById("agy-wallpaper-layer").children.find((c) => c.tagName === "IMG");
                assert.strictEqual(hImg.src, "http://127.0.0.1:12360/stream/2?t=tok_60", "Static sceneImg pre-loads immediately even while behind splash");
                const waitP = hWin.__agyWaitFirstMediaFrame(500).then(() => { hiddenBootResolved = true; });
                await Promise.resolve();
                assert.strictEqual(hiddenBootResolved, false, "__agyWaitFirstMediaFrame must genuinely wait for image load instead of resolving before decode");
                hImg.complete = true;
                hImg.naturalWidth = 1920;
                for (const fn of (hiddenImgEvs.get("load") || []).slice()) fn();
                await waitP;
                assert.strictEqual(hiddenBootResolved, true, "__agyWaitFirstMediaFrame must resolve as soon as image load + paint frame complete");
            }

            // Regression (Bug #3): Rain return from long hide (>10s) resyncs modularly to sharedWeatherEpochMs without clumping all drops at top edge
            {
                const drawnRainYs = [];
                let recordYs = false;
                const tabRain = spawnTabVm60("RainSync", {
                    initialConfig: {
                        bgMode: "wallpaper", wallpaperEnabled: true, adaptiveAccent: false, autoContrast: false,
                        parallaxEnabled: false, weatherMode: "rain", weatherIntensity: 0.7, reduceMotion: false, currentId: "vid60",
                    },
                }, {
                    onMoveTo(_x, y, id) { if (recordYs && id === "agy-weather-canvas") drawnRainYs.push(y); },
                });
                tabRain.win.dispatchEvent(new tabRain.win.CustomEvent("agy-tab-visibility", { detail: { visible: true, weatherEpochMs: 1700000000000 } }));
                tabRain.win.dispatchEvent(new tabRain.win.CustomEvent("agy-tab-visibility", { detail: { visible: false } }));
                tabRain.setNow(1700000062000); // hidden for 12s
                recordYs = true;
                tabRain.win.dispatchEvent(new tabRain.win.CustomEvent("agy-tab-visibility", { detail: { visible: true, weatherEpochMs: 1700000000000 } }));
                recordYs = false;
                assert(drawnRainYs.length >= 20, `Expected rain drops drawn on return (got ${drawnRainYs.length})`);
                const belowMid = drawnRainYs.filter((y) => y > 350).length;
                assert(belowMid >= Math.floor(drawnRainYs.length * 0.25), `Returning from 12s hide must keep raindrops distributed across viewport instead of clumping at top edge (belowMid=${belowMid}/${drawnRainYs.length})`);
            }

            // Regression (Bug #3a): Light mode dark wallpaper POSTs accurate inverted-luma state.lumaBoost to /wallpaper/metrics
            {
                const postedMetrics = [];
                const tabLightSample = spawnTabVm60("LightSample", {
                    initialWallpaperMetrics: null,
                    initialMedia: { id: "darkWp", index: 0, kind: "image", src: "http://127.0.0.1:12360/stream/0?t=tok_60" },
                    initialConfig: {
                        themeMode: "light", bgMode: "wallpaper", wallpaperEnabled: true,
                        adaptiveAccent: true, autoContrast: true, dim: 0.36, currentId: "darkWp",
                    },
                }, {
                    sampleFill: 20,
                    onFetch(url, reqOpts) {
                        if (String(url || "").includes("/wallpaper/metrics") && reqOpts?.method === "POST") {
                            postedMetrics.push(JSON.parse(String(reqOpts.body || "{}")));
                        }
                    },
                });
                const imgLS = tabLightSample.doc.getElementById("agy-wallpaper-layer").children.find((c) => c.tagName === "IMG");
                imgLS.complete = true;
                imgLS.naturalWidth = 1920;
                imgLS.naturalHeight = 1080;
                const resTrace = tabLightSample.win.__agyThemeApi.resampleAccent();
                const cc60 = require(path.join(ROOT, "customization/agy/core/colorContrast.js"));
                const expectedLightBoost = cc60.getContrastBoost(255 - resTrace.darkLuma, 0.36);
                assert(expectedLightBoost > 0.15, `Dark wallpaper (darkLuma=${resTrace.darkLuma}) in light mode must produce significant boost (expected=${expectedLightBoost})`);
                assert.strictEqual(tabLightSample.win.__agyThemeApi.getState().lumaBoost, expectedLightBoost, "state.lumaBoost in light mode must match getContrastBoost(255 - darkLuma, dim)");
                assert.strictEqual(postedMetrics.length, 1, "resampleAccent() must POST metrics to /wallpaper/metrics");
                assert.strictEqual(postedMetrics[0].lumaBoost, expectedLightBoost, `POST /wallpaper/metrics must send exact light-mode lumaBoost=${expectedLightBoost} (got ${postedMetrics[0].lumaBoost})`);
            }
        }

        // [61/61] Frame-by-frame video regressions: atomic pre-decoded static bake (zero 1-frame flash), 60fps Sidebar scroll, zero visibilitychange parallax reset & __agyPreSyncFrame
        {
            console.log("[61/61] Testing video-audit fixes (atomic pre-decoded bake, 60fps Sidebar scroll, zero visibilitychange parallax reset, __agyPreSyncFrame & Picker/Splash parity)...");
            const ideCss61 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/ideSurfaces.css"), "utf8");
            const shellCss61 = fs.readFileSync(path.join(ROOT, "customization/agy/shell/shell.css"), "utf8");
            const rtSrc61 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/themeRuntime.js"), "utf8");
            const ctxSrc61 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/contextAndSidebar.js"), "utf8");

            // 1) 60fps Sidebar chat-list scroll invariants
            assert(rtSrc61.includes('[data-testid="conversation-list-sidebar"]'), "codeSyntaxObserver HIGH_CHURN_IGNORE_SEL must exclude virtualized chat list");
            assert(ctxSrc61.includes('[data-testid="conversation-list-sidebar"]'), "domMountObserver HIGH_CHURN_AND_OWN_CLOSEST_SEL must exclude virtualized chat list");
            assert(!ideCss61.includes('linear-gradient(to right, #000 calc(100% - 82px)'), "Sidebar chat rows must not trigger per-hover GPU mask-image render passes");
            assert(ideCss61.includes('html[data-agy-parallax="1"]:not([data-agy-no-blur="1"]):not([data-agy-blur-skip="1"]) [aria-label="Sidebar"]'), "Sidebar must skip live backdrop-filter during parallax/FX for 60fps scroll");
            assert(!ideCss61.includes("@keyframes agySurfaceEnterLeft"), "Flying/sliding Sidebar reveal choreography must be removed for calm instant account switching");

            // 2) Picker brightness parity & zero-jump floating banner
            assert(shellCss61.includes("background-color: var(--agy-surface-base);"), "Picker .page must match IDE tab --agy-surface-base wash");
            assert(shellCss61.includes(".banner {\n    position: fixed;") || /\.banner\s*\{\s*position:\s*fixed;/.test(shellCss61), "Picker .banner must use position: fixed toast overlay so cards never jump 50px");
            assert(shellCss61.includes("animation: agyShellCardEnter") && /animation:\s*agyShellCardEnter[^\n;]*calc\(45ms\s*\+\s*var\(--agy-stagger,\s*0\)\s*\*\s*32ms\)/.test(shellCss61), "Picker cards must use GPU-only synced staggered enter animation (45ms base + 32ms step) after content sync");

            // 3) Atomic pre-decoded bake swap (zero 1-frame unfiltered flash when Image.decode() is pending)
            let pendingDecodeResolve = null;
            let bakedSwapBlob = "";
            const bakeTimers61 = [];
            const imgEvs61 = new Map();
            const docEvs61 = new Map();
            const winEvs61 = new Map();
            const mkS61 = () => {
                const p = new Map();
                return { display: "", opacity: "", filter: "", transform: "", willChange: "", objectFit: "", colorScheme: "", setProperty: (k, v) => p.set(k, String(v)), getPropertyValue: (k) => p.get(k) || "", removeProperty: (k) => p.delete(k) };
            };
            const mkE61 = (tag, id = "") => {
                const ch = [];
                const a = new Map();
                const e = {
                    nodeType: 1, tagName: String(tag).toUpperCase(), id, className: "", dataset: {}, children: ch, style: mkS61(),
                    isConnected: true, src: "", complete: false, naturalWidth: 0, naturalHeight: 0, width: 0, height: 0,
                    parentElement: null,
                    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
                    setAttribute: (k, v) => a.set(k, String(v)),
                    getAttribute: (k) => (k === "src" ? (e.src || null) : (a.get(k) ?? null)),
                    hasAttribute: (k) => (k === "src" ? Boolean(e.src) : a.has(k)),
                    removeAttribute: (k) => { a.delete(k); if (k === "src") e.src = ""; },
                    appendChild(c) { if (c) { c.parentElement = e; ch.push(c); } return c; },
                    prepend(c) { if (c) { c.parentElement = e; ch.unshift(c); } },
                    append(...ns) { ns.forEach((c) => e.appendChild(c)); },
                    remove() {},
                    addEventListener(ev, fn) { if (tag === "img") { if (!imgEvs61.has(ev)) imgEvs61.set(ev, []); imgEvs61.get(ev).push(fn); } },
                    removeEventListener() {}, matches: () => false, closest: () => null, contains: () => false,
                    querySelector(s) {
                        for (const c of ch) {
                            if (s.startsWith("#") && c.id === s.slice(1)) return c;
                            if (s.startsWith(".") && String(c.className || "").includes(s.slice(1))) return c;
                            const f = c.querySelector(s);
                            if (f) return f;
                        }
                        return null;
                    },
                    querySelectorAll: () => [],
                    getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }),
                    getContext: () => ({
                        filter: "", setTransform() {}, clearRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, arc() {}, fill() {}, stroke() {}, fillRect() {}, drawImage() {},
                        createRadialGradient: () => ({ addColorStop() {} }), createLinearGradient: () => ({ addColorStop() {} }),
                        createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {}, getImageData: () => ({ data: new Uint8ClampedArray(64) }),
                    }),
                    toBlob(cb) { cb({ size: 2048, type: "image/jpeg" }); },
                };
                return e;
            };
            const html61 = mkE61("html"), head61 = mkE61("head"), body61 = mkE61("body");
            html61.appendChild(head61); html61.appendChild(body61);
            const doc61 = {
                documentElement: html61, head: head61, body: body61, hidden: false, visibilityState: "visible",
                createElement: (t) => mkE61(t),
                getElementById: (id) => body61.querySelector("#" + id) || head61.querySelector("#" + id),
                querySelector: (s) => body61.querySelector(s),
                querySelectorAll: () => [],
                addEventListener(ev, fn) { if (!docEvs61.has(ev)) docEvs61.set(ev, []); docEvs61.get(ev).push(fn); },
                removeEventListener() {},
            };
            const CE61 = class { constructor(t, o) { this.type = t; this.detail = o?.detail; } };
            const win61 = {
                document: doc61, innerWidth: 1920, innerHeight: 1080, devicePixelRatio: 1, CustomEvent: CE61,
                matchMedia: () => ({ matches: false, addEventListener() {} }),
                addEventListener(ev, fn) { if (!winEvs61.has(ev)) winEvs61.set(ev, []); winEvs61.get(ev).push(fn); },
                removeEventListener() {},
                dispatchEvent(ev) { for (const fn of (winEvs61.get(ev.type) || []).slice()) fn(ev); },
                requestAnimationFrame(fn) { fn(Date.now()); return 1; },
                cancelAnimationFrame() {},
                URL: { createObjectURL: () => { bakedSwapBlob = "blob:atomic-61"; return bakedSwapBlob; }, revokeObjectURL() {} },
            };
            win61.window = win61;
            const MockImage61 = class {
                constructor() { this.src = ""; this.decoding = ""; }
                decode() { return new Promise((r) => { pendingDecodeResolve = r; }); }
            };
            const sb61 = {
                window: win61, self: win61, document: doc61, console, __AgyContrast: contrast,
                Image: MockImage61, URL: win61.URL, CustomEvent: CE61, Date, performance: { now: () => Date.now() },
                localStorage: { getItem: () => null, setItem() {} },
                requestAnimationFrame: win61.requestAnimationFrame, cancelAnimationFrame() {},
                setTimeout: (fn, ms) => { const it = { id: bakeTimers61.length + 1, fn, ms: Number(ms) || 0, cleared: false }; bakeTimers61.push(it); return it.id; },
                clearTimeout: (id) => { for (const t of bakeTimers61) if (t.id === id) t.cleared = true; },
                setInterval: () => 1, clearInterval() {},
                fetch: async () => ({ ok: true, json: async () => ({ videos: [], fonts: [] }) }),
                EventSource: class { addEventListener() {} close() {} },
                MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } },
                ResizeObserver: class { observe() {} disconnect() {} },
                __AGY_WP_BOOT__: {
                    port: 12361, apiToken: "tok_61", baseTheme: wp.BASE_THEME,
                    initialTabVisible: true, initialBgMode: "wallpaper", initialWallpaperEnabled: true,
                    initialMedia: { id: "scene61", index: 0, kind: "image", src: "http://127.0.0.1:12361/stream/0?t=tok_61" },
                    initialConfig: { bgMode: "wallpaper", wallpaperEnabled: true, videoSat: 1.4, videoContrast: 1.15, parallaxEnabled: true, parallaxStrength: 1.0, weatherMode: "snow" },
                },
                Math, Number, String, Boolean, Array, Object, Set, Map, WeakMap, JSON, RegExp, Error, Promise, Float32Array, Uint8ClampedArray, Uint8Array, parseInt, parseFloat, isFinite, isNaN, encodeURIComponent,
            };
            sb61.globalThis = sb61;
            const rtBundle61 = [
                fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/browserHoleChrome.js"), "utf8"),
                fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/surfaceTagger.js"), "utf8"),
                rtSrc61,
            ].join("\n");
            vm.runInNewContext(`(() => {\n${rtBundle61}\n})();`, sb61, { filename: "videoAudit61.test.js" });

            const img61 = doc61.getElementById("agy-wallpaper-layer").children.find((c) => c.tagName === "IMG");
            img61.complete = true; img61.naturalWidth = 3840; img61.naturalHeight = 2160;
            for (const fn of (imgEvs61.get("load") || []).slice()) fn();
            const bTimer = bakeTimers61.find((t) => !t.cleared && t.ms === 120);
            assert(bTimer, "Static image load must schedule bake timer");
            bTimer.fn();
            assert(typeof pendingDecodeResolve === "function", "Bake swap must pre-decode blob via Image.decode() before touching live sceneImg");
            assert.strictEqual(img61.src, "http://127.0.0.1:12361/stream/0?t=tok_61", "sceneImg.src must remain raw URL until blob pre-decode finishes");
            assert.notStrictEqual(img61.style.filter, "none", "sceneImg.style.filter must NOT clear to 'none' before pre-decode finishes (prevents 1-frame bright flash)");
            pendingDecodeResolve();
            for (let m = 0; m < 6; m++) await Promise.resolve();
            assert.strictEqual(img61.src, "blob:atomic-61", "After pre-decode resolves, sceneImg.src must swap atomically");
            assert.strictEqual(img61.style.filter, "none", "After pre-decode resolves, sceneImg.style.filter must clear atomically");

            // 4) Zero parallax reset on visibilitychange + __agyPreSyncFrame instant alignment
            await win61.__agyPreSyncFrame({ parallax: { nx: 0.6, ny: -0.4 }, videoEpochMs: 1700000000000, weatherEpochMs: 1700000000000 });
            const poseBeforeHide = win61.__agyThemeApi.getFxRuntimeSnapshot();
            assert(Math.abs(poseBeforeHide.parallaxX) > 10 && Math.abs(poseBeforeHide.parallaxY) > 5, "__agyPreSyncFrame must align parallax pose immediately before view becomes visible");
            doc61.hidden = true; doc61.visibilityState = "hidden";
            for (const fn of (docEvs61.get("visibilitychange") || []).slice()) fn();
            const poseAfterHide = win61.__agyThemeApi.getFxRuntimeSnapshot();
            assert.strictEqual(poseAfterHide.parallaxX, poseBeforeHide.parallaxX, "visibilitychange(hidden) must preserve parallaxX without snapping to 0");
            assert.strictEqual(poseAfterHide.parallaxY, poseBeforeHide.parallaxY, "visibilitychange(hidden) must preserve parallaxY without snapping to 0");
        }

        // [62/62] Recording #3 frame-by-frame regressions: zero occluder re-parent black flash, outgoing parallax handoff,
        // zero telemetry/onboarding flash, snow-over-black guard, 60fps smooth sidebar wheel + rAF privacySpoiler & compositor-only UI animations
        {
            console.log("[62/62] Testing Recording #3 fixes (zero occluder re-parent, outgoing parallax handoff, zero telemetry flash, snow guard, 60fps smooth wheel & compositor animations)...");
            const tmSrc62 = fs.readFileSync(path.join(ROOT, "customization/agy/services/tabManager.js"), "utf8");
            const rtSrc62 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/themeRuntime.js"), "utf8");
            const pickerSrc62 = fs.readFileSync(path.join(ROOT, "customization/agy/shell/picker.js"), "utf8");
            const ctxSrc62 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/contextAndSidebar.js"), "utf8");
            const privSrc62 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/privacySpoiler.js"), "utf8");
            const i18nSrc62 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/i18nEngine.js"), "utf8");
            const wpLayerCss62 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/wallpaperLayer.css"), "utf8");
            const ideCss62 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/ideSurfaces.css"), "utf8");
            const modalsCss62 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/modalsAndPopovers.css"), "utf8");
            const shellCss62 = fs.readFileSync(path.join(ROOT, "customization/agy/shell/shell.css"), "utf8");
            const settingsCss62 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/settingsModal.css"), "utf8");

            // 1) Zero occluder re-parenting in mountViewOccludedBehindCurrent & zero re-parent swap in raiseViewAboveContent
            const mountMatch62 = tmSrc62.match(/function mountViewOccludedBehindCurrent[\s\S]*?\n\}/);
            assert(mountMatch62, "mountViewOccludedBehindCurrent must exist in tabManager.js");
            assert(!mountMatch62[0].includes("addChildView(occluderView)"), "mountViewOccludedBehindCurrent must NEVER call addChildView(occluderView) (causes 67-150ms DWM black flash)");
            assert(tmSrc62.includes("captureOutgoingParallaxNorm"), "tabManager.js must capture exact rendered parallax norm from outgoing view before switching");
            assert(rtSrc62.includes("window.__agyGetParallaxNorm"), "themeRuntime.js must expose window.__agyGetParallaxNorm() for exact outgoing parallax handoff");
            assert(pickerSrc62.includes("window.__agyGetParallaxNorm"), "picker.js must expose window.__agyGetParallaxNorm() for exact outgoing parallax handoff");

            // 2) Zero telemetry/onboarding modal flash (CSS + background tab auto-dismiss + pre-boot flag)
            assert(modalsCss62.includes('html[data-agy-onboarding-accepted="1"]') && modalsCss62.includes('post-onboarding-terms-body'), "modalsAndPopovers.css must suppress accepted onboarding modal with 0 frames painted");
            assert(ctxSrc62.includes("window.__agyDismissOnboardingIfNeeded = handleRepeatedOnboardingModal"), "contextAndSidebar.js must expose __agyDismissOnboardingIfNeeded for pre-sync dismissal");
            assert(ctxSrc62.includes("syncOnboardingAcceptedFlag"), "contextAndSidebar.js must sync data-agy-onboarding-accepted flag at boot and on acceptance");

            // 3) Pending-boot luminance veil + snow-over-black guard when wallpaper media is configured
            assert(wpLayerCss62.includes('html[data-agy-boot="pending"] #agy-wallpaper-layer::after'), "wallpaperLayer.css must apply base-surface veil during pending boot to match final luminance");
            assert(rtSrc62.includes("const expectsWallpaperMedia = Boolean("), "drawWeatherFrame must guard against snow/rain over black when wallpaper media is configured but undecoded");

            // 4) Native scrolling (zero custom wheel hijacking) + rAF privacySpoiler + i18nEngine row fast-skip
            assert(!rtSrc62.includes("attachSmoothSidebarWheel"), "themeRuntime.js must NOT attach custom wheel scroll hijacking");
            assert(privSrc62.includes("textMightHaveSensitiveInfoFast") && privSrc62.includes("queueDeferredPrivacyNode"), "privacySpoiler.js must fast-check & rAF-defer conversation-list-sidebar mutations");
            assert(i18nSrc62.includes('conversation-row-sidebar'), "i18nEngine.js isFastIgnoredMutationTarget must fast-skip conversation-row-sidebar user titles");
            assert(ideCss62.includes('[aria-label="Sidebar"] [data-testid="conversation-list-sidebar"]'), "ideSurfaces.css must promote conversation-list-sidebar with translateZ(0) & overscroll-behavior: contain");

            // 5) All new per-element UI @keyframes must animate STRICTLY opacity & transform (2-CU iGPU compositor-only) & respect reduceMotion
            const allAnimCss62 = [ideCss62, modalsCss62, shellCss62, settingsCss62].join("\n");
            const newKfNames62 = [
                "agyUiDropIn", "agyUiSlideSoft", "agyUiRiseSoft", "agyUiCardPop", "agyUiMicroPop", "agyUiTabSettle",
                "agyPopoverEnter", "agyDialogEnter", "agyShellSoftSettle", "agyShellToastIn",
                "agyModalBackdropIn", "agyModalPanelIn", "agyModalPaneIn",
            ];
            for (const kfName of newKfNames62) {
                const m = allAnimCss62.match(new RegExp(`@keyframes\\s+${kfName}\\s*\\{([\\s\\S]*?\\})\\s*\\}`));
                assert(m, `Expected compositor-only @keyframes ${kfName} to be defined`);
                for (const forbidden of ["backdrop-filter", "width", "height", "box-shadow", "filter"]) {
                    assert(
                        !new RegExp("\\b" + forbidden + "\\s*:", "i").test(m[1]),
                        `@keyframes ${kfName} must NEVER animate ${forbidden} (2-CU iGPU compositor-only invariant)`
                    );
                }
            }
            assert(ideCss62.includes('html[data-agy-tab-enter="1"][data-agy-boot="ready"]:not([data-agy-reduce-motion="1"])'), "ideSurfaces.css must apply calm compositor-only tab-enter micro-settle");
            assert(modalsCss62.includes('html[data-agy-reduce-motion="1"]') && modalsCss62.includes('@media (prefers-reduced-motion: reduce)'), "modalsAndPopovers.css animations must respect reduceMotion");
            assert(settingsCss62.includes('@media (prefers-reduced-motion: reduce)'), "settingsModal.css animations must respect OS prefers-reduced-motion");
        }

        // [63/63] Recording #4 regressions: zero bokeh/snow over undecoded black, initialParallax seeding,
        // agyBootVeil spinner hold & fadeout crossfade, 60fps smooth wheel zero-reflow + agyScrolling lock,
        // and auth-screen card tagging & contrast
        {
            console.log("[63/63] Testing Recording #4 regressions (snow/bokeh paint gate, initialParallax, boot veil fade, zero-reflow smooth scroll & auth card tagging)...");
            const rtSrc63 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/themeRuntime.js"), "utf8");
            const pickerSrc63 = fs.readFileSync(path.join(ROOT, "customization/agy/shell/picker.js"), "utf8");
            const wpLayerCss63 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/wallpaperLayer.css"), "utf8");
            const ideCss63 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/ideSurfaces.css"), "utf8");
            const shellCss63 = fs.readFileSync(path.join(ROOT, "customization/agy/shell/shell.css"), "utf8");
            const settingsCss63 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/settingsModal.css"), "utf8");

            // Setup VM DOM for themeRuntime.js + surfaceTagger.js
            let pendingDecodeResolve63 = null;
            let arcDraws63 = 0;
            let scrollerHeightReads63 = 0;
            let scrollerClientReads63 = 0;
            const timers63 = [];
            const rafQueue63 = [];
            const winEvs63 = new Map();
            const docEvs63 = new Map();
            const imgEvs63 = new Map();
            const moCallbacks63 = [];

            const mkS63 = () => {
                const p = new Map();
                return {
                    display: "", opacity: "", filter: "", transform: "", willChange: "", objectFit: "", colorScheme: "", width: "", height: "", left: "", top: "",
                    setProperty: (k, v) => p.set(k, String(v)),
                    getPropertyValue: (k) => p.get(k) || "",
                    removeProperty: (k) => p.delete(k),
                };
            };
            const matchSimpleSel63 = (el, part) => {
                const p = part.trim();
                if (!p) return false;
                if (p === "*") return true;
                let rest = p;
                const attrMatches = [];
                rest = rest.replace(/\[([^\]=]+)(?:="([^"]*)")?\]/g, (_, k, v) => { attrMatches.push([k.trim(), v]); return ""; });
                const tagPart = rest.trim().toUpperCase();
                if (tagPart && el.tagName !== tagPart) return false;
                for (const [k, v] of attrMatches) {
                    const got = el.getAttribute(k);
                    if (v === undefined ? !el.hasAttribute(k) : got !== v) return false;
                }
                return true;
            };
            const mkE63 = (tag, id = "", attrsObj = {}, textVal = "") => {
                const ch = [];
                const a = new Map();
                const e = {
                    nodeType: 1, tagName: String(tag).toUpperCase(), id, className: "", dataset: {}, children: ch, childNodes: ch, style: mkS63(),
                    isConnected: true, src: "", complete: false, naturalWidth: 0, naturalHeight: 0, width: 0, height: 0,
                    parentElement: null, scrollTop: 0,
                    _text: textVal,
                    get textContent() {
                        if (this._text) return this._text;
                        return ch.map((c) => c.textContent || "").join(" ");
                    },
                    set textContent(v) { this._text = String(v ?? ""); },
                    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
                    setAttribute(k, v) {
                        a.set(k, String(v));
                        if (k.startsWith("data-")) {
                            const camel = k.slice(5).replace(/-([a-z])/g, (_, ch2) => ch2.toUpperCase());
                            e.dataset[camel] = String(v);
                        }
                    },
                    getAttribute(k) {
                        if (k === "src") return e.src || null;
                        if (k.startsWith("data-")) {
                            const camel = k.slice(5).replace(/-([a-z])/g, (_, ch2) => ch2.toUpperCase());
                            if (camel in e.dataset) return String(e.dataset[camel]);
                        }
                        return a.has(k) ? a.get(k) : null;
                    },
                    hasAttribute(k) { return k === "src" ? Boolean(e.src) : (a.has(k) || (k.startsWith("data-") && (k.slice(5).replace(/-([a-z])/g, (_, c2) => c2.toUpperCase()) in e.dataset))); },
                    removeAttribute(k) {
                        a.delete(k);
                        if (k === "src") e.src = "";
                        if (k.startsWith("data-")) {
                            const camel = k.slice(5).replace(/-([a-z])/g, (_, ch2) => ch2.toUpperCase());
                            delete e.dataset[camel];
                        }
                    },
                    appendChild(c) { if (c) { c.parentElement = e; ch.push(c); } return c; },
                    prepend(c) { if (c) { c.parentElement = e; ch.unshift(c); } },
                    append(...ns) { ns.forEach((c) => e.appendChild(c)); },
                    remove() {},
                    addEventListener(ev, fn) { if (tag === "img") { if (!imgEvs63.has(ev)) imgEvs63.set(ev, []); imgEvs63.get(ev).push(fn); } },
                    removeEventListener() {},
                    matches(sel) {
                        return String(sel || "").split(",").some((s) => {
                            const trimmed = s.trim();
                            if (!trimmed || trimmed.includes(" ") || trimmed.includes(">")) return false;
                            return matchSimpleSel63(e, trimmed);
                        });
                    },
                    closest(sel) {
                        for (let cur = e; cur && cur.nodeType === 1; cur = cur.parentElement) {
                            if (cur.matches(sel)) return cur;
                        }
                        return null;
                    },
                    contains(node) {
                        for (let cur = node; cur; cur = cur.parentElement) if (cur === e) return true;
                        return false;
                    },
                    querySelector(s) { return e.querySelectorAll(s)[0] || null; },
                    querySelectorAll(s) {
                        const out = [];
                        const parts = String(s || "").split(",").map((x) => x.trim()).filter(Boolean);
                        const walk = (n) => {
                            for (const c of n.children) {
                                if (parts.some((p) => {
                                    if (p === "#root button" || p === "#app button") return c.tagName === "BUTTON" && c.closest("#root, #app");
                                    if (p === "#root input" || p === "#app input") return c.tagName === "INPUT" && c.closest("#root, #app");
                                    if (p.startsWith("#")) return c.id === p.slice(1);
                                    if (p.includes(" ") || p.includes(">")) return false;
                                    return matchSimpleSel63(c, p);
                                })) {
                                    out.push(c);
                                }
                                walk(c);
                            }
                        };
                        walk(e);
                        return out;
                    },
                    getBoundingClientRect: () => ({ left: 0, top: 0, right: 1920, bottom: 1080, width: 1920, height: 1080 }),
                    getContext: () => ({
                        filter: "", setTransform() {}, clearRect() {}, beginPath() {}, moveTo() {}, lineTo() {},
                        arc() { arcDraws63++; },
                        fill() {}, stroke() {}, fillRect() {}, drawImage() {},
                        createRadialGradient: () => ({ addColorStop() {} }), createLinearGradient: () => ({ addColorStop() {} }),
                        createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {},
                        getImageData: () => ({ data: new Uint8ClampedArray(64) }),
                    }),
                    toBlob(cb) { cb({ size: 2048, type: "image/jpeg" }); },
                    decode() { return new Promise((r) => { pendingDecodeResolve63 = r; }); },
                };
                for (const [k, v] of Object.entries(attrsObj || {})) e.setAttribute(k, v);
                return e;
            };

            const html63 = mkE63("html");
            const head63 = mkE63("head");
            const body63 = mkE63("body");
            const root63 = mkE63("div", "root");
            const sidebar63 = mkE63("div", "", { "aria-label": "Sidebar" });
            const chatScroller63 = mkE63("div", "", { "data-testid": "conversation-list-sidebar" });
            Object.defineProperty(chatScroller63, "scrollHeight", { get: () => { scrollerHeightReads63++; return 2000; } });
            Object.defineProperty(chatScroller63, "clientHeight", { get: () => { scrollerClientReads63++; return 500; } });
            const chatRow63 = mkE63("div", "", { "data-testid": "conversation-row-sidebar" }, "My chat");
            chatScroller63.appendChild(chatRow63);
            sidebar63.appendChild(chatScroller63);
            const mainBody63 = mkE63("div", "", { "data-main-content-body": "true" });
            const mainInnerScroll63 = mkE63("div");
            Object.defineProperty(mainInnerScroll63, "scrollHeight", { get: () => 1800 });
            Object.defineProperty(mainInnerScroll63, "clientHeight", { get: () => 600 });
            mainBody63.appendChild(mainInnerScroll63);
            // Keep root63 empty at boot until section (d) so section (c) verifies the 1600ms bare-spinner veil flow
            html63.appendChild(head63);
            html63.appendChild(body63);
            body63.appendChild(root63);
            const stepRafFrame63 = (ts) => {
                const batch = rafQueue63.splice(0, rafQueue63.length);
                for (const fn of batch) fn(ts);
            };

            let docQsaCalls63 = 0;
            const doc63 = {
                documentElement: html63, head: head63, body: body63, hidden: false, visibilityState: "visible",
                createElement: (t) => mkE63(t),
                getElementById: (id) => (id === "root" ? root63 : (body63.querySelector("#" + id) || head63.querySelector("#" + id))),
                querySelector: (s) => {
                    if (s === '#root button, #root input, #app button, #app input') return root63.querySelectorAll("button, input")[0] || null;
                    return body63.querySelector(s);
                },
                querySelectorAll: (s) => { docQsaCalls63++; return body63.querySelectorAll(s); },
                addEventListener(ev, fn) { if (!docEvs63.has(ev)) docEvs63.set(ev, []); docEvs63.get(ev).push(fn); },
                removeEventListener() {},
            };
            const CE63 = class { constructor(t, o) { this.type = t; this.detail = o?.detail; } };
            const win63 = {
                document: doc63, innerWidth: 1920, innerHeight: 1080, devicePixelRatio: 1, CustomEvent: CE63,
                matchMedia: () => ({ matches: false, addEventListener() {} }),
                getComputedStyle: (el) => ({
                    overflowY: el === mainInnerScroll63 ? "auto" : "visible",
                    backgroundColor: "rgba(0,0,0,0)", opacity: "1", filter: "none", backdropFilter: "none",
                    clipPath: "none", maskImage: "none", mixBlendMode: "normal", isolation: "auto", contain: "none", willChange: "auto",
                    borderTopWidth: "0px", borderLeftWidth: "0px", position: "static",
                    getPropertyValue: () => "",
                }),
                addEventListener(ev, fn) { if (!winEvs63.has(ev)) winEvs63.set(ev, []); winEvs63.get(ev).push(fn); },
                removeEventListener() {},
                dispatchEvent(ev) { for (const fn of (winEvs63.get(ev.type) || []).slice()) fn(ev); },
                requestAnimationFrame(fn) { rafQueue63.push(fn); return rafQueue63.length; },
                cancelAnimationFrame() {},
                URL: { createObjectURL: () => "blob:baked-63", revokeObjectURL() {} },
            };
            win63.window = win63;
            const sb63 = {
                window: win63, self: win63, document: doc63, console, __AgyContrast: contrast,
                getComputedStyle: win63.getComputedStyle,
                Image: class { constructor() { this.src = ""; } decode() { return Promise.resolve(); } },
                URL: win63.URL, CustomEvent: CE63, Date, performance: { now: () => 1000 },
                localStorage: { getItem: () => null, setItem() {} },
                requestAnimationFrame: win63.requestAnimationFrame, cancelAnimationFrame: win63.cancelAnimationFrame,
                setTimeout: (fn, ms) => { const it = { id: timers63.length + 1, fn, ms: Number(ms) || 0, cleared: false }; timers63.push(it); return it.id; },
                clearTimeout: (id) => { for (const t of timers63) if (t.id === id) t.cleared = true; },
                setInterval: () => 1, clearInterval() {},
                fetch: async () => ({ ok: true, json: async () => ({ videos: [], fonts: [] }) }),
                EventSource: class { addEventListener() {} close() {} },
                MutationObserver: class { constructor(cb) { this._cb = cb; moCallbacks63.push(cb); } observe() {} disconnect() {} takeRecords() { return []; } },
                ResizeObserver: class { observe() {} disconnect() {} },
                __AGY_WP_BOOT__: {
                    port: 12363, apiToken: "tok_63", baseTheme: wp.BASE_THEME,
                    initialTabVisible: true, initialBgMode: "wallpaper", initialWallpaperEnabled: true,
                    initialParallax: { nx: 0.4, ny: -0.3 },
                    initialMedia: { id: "scene63", index: 0, kind: "image", src: "http://127.0.0.1:12363/stream/0?t=tok_63" },
                    initialConfig: { bgMode: "wallpaper", wallpaperEnabled: true, parallaxEnabled: true, parallaxStrength: 1.0, weatherMode: "snow" },
                },
                Math, Number, String, Boolean, Array, Object, Set, Map, WeakMap, JSON, RegExp, Error, Promise, Float32Array, Uint8ClampedArray, Uint8Array, parseInt, parseFloat, isFinite, isNaN, encodeURIComponent,
            };
            sb63.globalThis = sb63;
            const bundle63 = [
                fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/browserHoleChrome.js"), "utf8"),
                fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/surfaceTagger.js"), "utf8"),
                rtSrc63,
            ].join("\n");
            vm.runInNewContext(`(() => {\n${bundle63}\n})();`, sb63, { filename: "videoAudit63.test.js" });

            // (a) Zero bokeh/snow over undecoded black wallpaper frame:
            // Even if sceneImg.complete becomes true, BEFORE sceneImg.decode() resolves neither depth particles nor snow draw!
            const img63 = doc63.getElementById("agy-wallpaper-layer").children.find((c) => c.tagName === "IMG");
            assert(img63, "sceneImg element must exist");
            arcDraws63 = 0;
            // Step single VSync frames before image decodes
            stepRafFrame63(1016);
            assert.strictEqual(arcDraws63, 0, "Zero snow/bokeh particles must draw while initial wallpaper image has not decoded yet");
            img63.complete = true; img63.naturalWidth = 1920; img63.naturalHeight = 1080;
            for (const fn of (imgEvs63.get("load") || []).slice()) fn();
            // Still pending decode() promise -> 0 draws!
            arcDraws63 = 0;
            stepRafFrame63(1032);
            assert.strictEqual(arcDraws63, 0, "sceneImg.complete=true before sceneImg.decode() finishes must still block all particle/weather draws");
            // Now resolve decode() -> particle + snow draws resume
            assert(typeof pendingDecodeResolve63 === "function", "sceneImg load must await decode() before marking sceneImgDecodedSrc ready");
            pendingDecodeResolve63();
            pendingDecodeResolve63 = null;
            for (let i = 0; i < 6; i++) await Promise.resolve();
            stepRafFrame63(1064);
            stepRafFrame63(1096);
            assert(arcDraws63 > 0, "Once sceneImg.decode() resolves, depth particles and snow must resume drawing");

            // (b) Initial parallax parity from __AGY_WP_BOOT__.initialParallax & __agyWaitFirstMediaFrame handoff
            const snapBoot63 = win63.__agyThemeApi.getFxRuntimeSnapshot();
            assert(Math.abs(snapBoot63.parallaxX) > 1 && Math.abs(snapBoot63.parallaxY) > 1, `initialParallax {0.4, -0.3} must apply parallax pose from frame 0 (got x=${snapBoot63.parallaxX}, y=${snapBoot63.parallaxY})`);
            pendingDecodeResolve63 = null;
            const waitFramePromise63 = win63.__agyWaitFirstMediaFrame(1200, { parallax: { nx: -0.6, ny: 0.5 } });
            for (let pump = 0; pump < 6; pump++) {
                if (typeof pendingDecodeResolve63 === "function") {
                    const resolveDec = pendingDecodeResolve63;
                    pendingDecodeResolve63 = null;
                    resolveDec();
                }
                for (let m = 0; m < 4; m++) await Promise.resolve();
                stepRafFrame63(1120 + pump * 16.67);
            }
            await waitFramePromise63;
            const snapHandoff63 = win63.__agyThemeApi.getFxRuntimeSnapshot();
            assert(snapHandoff63.parallaxX > 0 && snapBoot63.parallaxX < 0, "__agyWaitFirstMediaFrame({ parallax }) must immediately update parallax pose without waiting for pointermove");

            // (c) Boot gate 1600ms timeout + host agy-reveal arms data-agy-boot-veil="1" on bare spinner -> smoothly transitions "1" -> "fading" -> removed when auth/IDE DOM mounts
            const gateTimers1600 = timers63.filter((t) => !t.cleared && t.ms === 1600);
            assert(gateTimers1600.length >= 1, "BOOT_GATE_TIMEOUT_MS must schedule 1600ms boot failsafe");
            for (const gt of gateTimers1600) gt.fn();
            win63.dispatchEvent(new CE63("agy-reveal", { detail: { reason: "tab-show" } }));
            stepRafFrame63(1220);
            stepRafFrame63(1240);
            assert.strictEqual(html63.dataset.agyBootVeil, "1", "1600ms timeout + agy-reveal while only bare spinner is present (no interactive auth/IDE DOM) must arm data-agy-boot-veil='1'");
            const loginBtn63 = mkE63("button", "", {}, "Continue with Google");
            root63.appendChild(loginBtn63);
            for (const cb of moCallbacks63.slice()) {
                try { cb([{ type: "childList", target: root63, addedNodes: [loginBtn63] }]); } catch {}
            }
            assert.strictEqual(html63.dataset.agyBootVeil, "fading", "Mounting auth/IDE interactive DOM must transition agyBootVeil '1' -> 'fading'");
            const veilFadeTimer = timers63.find((t) => !t.cleared && t.ms === 290);
            assert(veilFadeTimer, "Releasing boot spinner veil must schedule 290ms fade-out cleanup timer");
            veilFadeTimer.fn();
            assert.strictEqual(html63.dataset.agyBootVeil, undefined, "After 290ms fade-out, data-agy-boot-veil must clear cleanly");

            // (d) Native wheel scroll preserved everywhere (Sidebar + main chat body + Picker .page): zero wheel preventDefault or scrollTop hijacking
            root63.appendChild(sidebar63);
            root63.appendChild(mainBody63);
            let prevented63 = false;
            win63.dispatchEvent({
                type: "wheel",
                deltaX: 0,
                deltaY: 120,
                deltaMode: 0,
                target: chatRow63,
                defaultPrevented: false,
                preventDefault() { prevented63 = true; },
            });
            assert.strictEqual(prevented63, false, "Wheel over sidebar chat list must remain native without preventDefault()");
            assert.strictEqual(html63.dataset.agyScrolling, undefined, "Native wheel must not force data-agy-scrolling");
            assert.strictEqual(chatScroller63.scrollTop, 0, "Native wheel must not be overridden via manual scrollTop");
            let mainPrev63 = false;
            win63.dispatchEvent({
                type: "wheel", deltaX: 0, deltaY: 100, deltaMode: 0,
                target: mainInnerScroll63, defaultPrevented: false, preventDefault() { mainPrev63 = true; },
            });
            assert.strictEqual(mainPrev63, false, "Wheel over [data-main-content-body] must remain native without preventDefault()");
            assert.strictEqual(mainInnerScroll63.scrollTop, 0, "Main chat scroller scrollTop must remain untouched by custom wheel handlers");
            assert(!pickerSrc63.includes("pickerSmoothScrollRaf") && !pickerSrc63.includes("stopPickerSmoothWheel"), "picker.js must NOT hijack wheel scrolling on .page");

            // (e) Login card tagging in surfaceTagger + CSS polish/compositor checks
            sidebar63.removeAttribute("aria-label"); // simulate pure login screen without IDE Sidebar
            const authOuter63 = mkE63("div", "auth-outer");
            const authCard63 = mkE63("div", "auth-card");
            const bizBtn63 = mkE63("button", "", {}, "Use Business Account");
            authCard63.appendChild(loginBtn63);
            authCard63.appendChild(bizBtn63);
            authOuter63.appendChild(authCard63);
            root63.appendChild(authOuter63);
            win63.__agyThemeApi.syncPanelSurfaces(doc63);
            assert.strictEqual(authCard63.getAttribute("data-agy-auth-card"), "1", "surfaceTagger must tag login card with data-agy-auth-card='1'");
            assert.strictEqual(authOuter63.getAttribute("data-agy-auth-screen"), "1", "surfaceTagger must tag login screen container with data-agy-auth-screen='1'");
            docQsaCalls63 = 0;
            win63.__agyThemeApi.syncPanelSurfaces(doc63, [authCard63]);
            assert.strictEqual(docQsaCalls63, 0, "Scoped syncPanelSurfaces must still perform zero full-document querySelectorAll scans");

            assert(wpLayerCss63.includes("agyBootVeilFadeOut") && wpLayerCss63.includes("data-agy-boot-veil"), "wallpaperLayer.css must crossfade boot veil smoothly across pending->revealing->ready");
            assert(ideCss63.includes('data-agy-scrolling="1"') && ideCss63.includes("contain: layout style"), "ideSurfaces.css must isolate chat rows and pause hover churn during agyScrolling");
            assert(ideCss63.includes('[data-agy-auth-card="1"]') && ideCss63.includes('[data-agy-auth-screen="1"]'), "ideSurfaces.css must style login cards for readable contrast over wallpapers");
            const shellModalMatch63 = shellCss63.match(/@keyframes\s+agyShellModalIn\s*\{([\s\S]*?\})\s*\}/);
            assert(shellModalMatch63 && !/\b(width|height|filter|backdrop-filter|box-shadow)\s*:/i.test(shellModalMatch63[1]), "shell.css agyShellModalIn must animate strictly transform + opacity");
            assert(settingsCss63.includes("agyModalPaneIn") && settingsCss63.includes(".cselect-menu.open") && settingsCss63.includes('prefers-reduced-motion: reduce'), "settingsModal.css must define compositor dropdown/pane animations with reduced-motion fallback");
        }

        // [64/64] Desktop recording audit: backdrop-filter defaults & Backdrop Root cleanup, Splash/Tab/Picker parallax parity & lerp, stable Weather seed
        {
            console.log("[64/64] Testing blur defaults, Backdrop Root elimination, Splash/Picker parallax lerp parity & stable Weather seed...");
            const wpMod64 = require(path.join(ROOT, "customization/agy/plugins/wallpaperPlugin.js"));
            const shellMod64 = require(path.join(ROOT, "customization/agy/shell/shellRenderer.js"));
            const contrast64 = require(path.join(ROOT, "customization/agy/core/colorContrast.js"));
            const settingsCss64 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/settingsModal.css"), "utf8");
            const modalsCss64 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/modalsAndPopovers.css"), "utf8");
            const ideCss64 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/ideSurfaces.css"), "utf8");
            const shellCss64 = fs.readFileSync(path.join(ROOT, "customization/agy/shell/shell.css"), "utf8");
            const sharedSrc64 = fs.readFileSync(path.join(ROOT, "customization/agy/shell/sharedTheme.js"), "utf8");
            const pickerSrc64 = fs.readFileSync(path.join(ROOT, "customization/agy/shell/picker.js"), "utf8");

            // 1) reduceBackdropBlur defaults to false across client, sharedTheme & plugin boot
            const injected64 = wpMod64.buildInjectedJs("default", wpMod64.BASE_THEME, 12345, "tok64");
            assert(injected64.includes("reduceBackdropBlur: false"), "themeRuntime FACTORY_DEFAULTS must default reduceBackdropBlur to false");
            assert(sharedSrc64.includes("reduceBackdropBlur: false"), "sharedTheme THEME_DEFAULTS must default reduceBackdropBlur to false");
            assert(!/\.cselect-menu[^{]*\{[^}]*isolation\s*:\s*isolate/.test(settingsCss64), "settingsModal.css must not isolate .cselect-menu dropdowns (kills child/backdrop blur)");
            for (const ruleRe of [
                /\.modal-backdrop\.open\s*\{[^}]*animation\s*:[^}]*\bboth\b/,
                /\.modal-backdrop\.open\s+\.panel\s*\{[^}]*animation\s*:[^}]*\bboth\b/,
                /\.cselect-menu\.open\s*\{[^}]*animation\s*:[^}]*\bboth\b/,
            ]) {
                assert(!ruleRe.test(settingsCss64), `settingsModal.css must not lock persistent animation fill-mode: both on blur containers (${ruleRe})`);
            }
            assert(!modalsCss64.includes("agyPopoverEnter 150ms") && !modalsCss64.includes("agyDialogEnter 180ms"), "modalsAndPopovers.css must keep Backdrop Root animation-fill-mode rules removed on radix/slot dialogs & popovers");
            assert(!/:is\(#root,\s*#app\)[^{]*animation\s*:\s*agyUiTabSettle/.test(ideCss64), "ideSurfaces.css must not apply agyUiTabSettle to #root/#app (protects titlebar & creates Backdrop Root)");
            const dropInBlock64 = ideCss64.match(/@keyframes\s+agyUiDropIn\s*\{([\s\S]*?\})\s*\}/);
            assert(dropInBlock64 && !dropInBlock64[1].includes("translate3d") && dropInBlock64[1].includes("transform: none"), "agyUiDropIn must avoid vertical titlebar translate3d drop");
            for (const shellRuleRe of [
                /^\s*\.bar\s*\{[^}]*animation\s*:[^}]*\bboth\b/m,
                /\.iso-modal-card\s*\{[^}]*animation\s*:[^}]*\bboth\b/,
                /\.shell-cselect-menu\s*\{[^}]*animation\s*:[^}]*\bboth\b/,
                /\.page\s+\.header\s*\{[^}]*animation\s*:[^}]*\bboth\b/,
            ]) {
                assert(!shellRuleRe.test(shellCss64), `shell.css must not trap backdrop-filter with persistent animation-fill-mode: both (${shellRuleRe})`);
            }

            // 2) Non-1920x1040 viewport Splash <-> themeRuntime exact 4-decimal overscan scale parity
            const splashVp = shellMod64.renderSplashHtml(45678, "stok64", {
                viewportW: 1536,
                viewportH: 824,
                readAppearanceConfig: () => ({
                    bgMode: "wallpaper", wallpaperEnabled: true, parallaxEnabled: true, parallaxStrength: 1.5, currentId: "img64", reduceMotion: false,
                }),
                scanWallpapers: () => [{ id: "img64", index: 0, kind: "image" }],
            });
            const splashScaleMatch = splashVp.match(/scale\(([0-9.]+)\)/);
            assert(splashScaleMatch, "Splash with viewportW/viewportH must render overscan scale");
            const expectedScaleNum = Math.max(1, 1 + Math.max(0.05, ((28 * 1.5 * Math.max(1, Math.min(1.45, 1536 / 1440))) * 2.45) / Math.min(1536, 824))).toFixed(4);
            assert.strictEqual(splashScaleMatch[1], expectedScaleNum, `Splash scale (${splashScaleMatch[1]}) must match viewport formula (${expectedScaleNum})`);

            // 3) Picker smooth exponential lerp on pointermove + 0px __agyPreSyncFrame handoff + sync rAF guard
            const pListeners = new Map();
            const pBgStyleProps = new Map();
            const pBgEl = {
                style: {
                    setProperty(k, v) { pBgStyleProps.set(String(k), String(v)); },
                    getPropertyValue(k) { return pBgStyleProps.get(String(k)) || ""; },
                },
            };
            const pMkEl = (id = "", selMatch = "") => {
                const s = new Map();
                const el = {
                    nodeType: 1, tagName: "DIV", id, dataset: {}, value: "", checked: false, innerHTML: "", textContent: "",
                    className: "", style: { display: "", opacity: "", transform: "", filter: "", setProperty(k, v) { s.set(k, v); }, getPropertyValue(k) { return s.get(k) || ""; } },
                    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
                    addEventListener() {}, removeEventListener() {}, setAttribute() {}, getAttribute: () => null, removeAttribute() {},
                    appendChild() {}, remove() {},
                    querySelector: () => null, querySelectorAll: () => [],
                };
                return el;
            };
            const pRafQueue = [];
            let pRafSeq = 1;
            let pPerfNow = 1000;
            const pWin = {
                innerWidth: 1920, innerHeight: 1040,
                performance: { now: () => pPerfNow },
                __AGY_SHELL_BOOT__: {
                    port: 12345, token: "stok64", initialVisible: true,
                    initialConfig: { bgMode: "wallpaper", wallpaperEnabled: true, parallaxEnabled: true, parallaxStrength: 1.0, reduceMotion: false, reduceBackdropBlur: false },
                    initialParallax: { nx: 0, ny: 0 },
                    initialVideos: [{ id: "img64", index: 0, kind: "image", title: "wall" }],
                },
                addEventListener(ev, fn) { if (!pListeners.has(ev)) pListeners.set(ev, []); pListeners.get(ev).push(fn); },
                removeEventListener() {},
                dispatchEvent() {},
                matchMedia: () => ({ matches: true, addEventListener() {} }),
                __AgyContrast: contrast64,
            };
            const pElCache = new Map();
            const pDoc = {
                hidden: false, visibilityState: "visible",
                documentElement: pMkEl("html"),
                body: pMkEl("body"),
                createElement: (t) => pMkEl(t),
                getElementById: (id) => {
                    if (!pElCache.has(id)) pElCache.set(id, pMkEl(id));
                    return pElCache.get(id);
                },
                querySelector: (sel) => (sel === ".bg-layer" ? pBgEl : null),
                querySelectorAll: () => [],
                addEventListener() {},
            };
            pWin.document = pDoc;
            const pSb = {
                window: pWin, document: pDoc, performance: pWin.performance, console,
                Math, Date, Number, String, Boolean, Array, Object, Set, Map, RegExp, JSON, Promise, encodeURIComponent,
                setTimeout: () => 1, clearTimeout() {}, setInterval: () => 1, clearInterval() {},
                requestAnimationFrame: (fn) => { const id = pRafSeq++; pRafQueue.push({ id, fn, cancelled: false }); return id; },
                cancelAnimationFrame: (id) => { for (const r of pRafQueue) if (r.id === id) r.cancelled = true; },
                fetch: async () => ({ ok: false, json: async () => ({}) }),
            };
            pSb.globalThis = pSb;
            vm.runInNewContext(sharedSrc64 + "\n" + pickerSrc64, pSb, { filename: "pickerSmooth64.test.js" });

            pWin.__agyPreSyncFrame({ parallax: { nx: 0, ny: 0 } });
            pRafQueue.length = 0;
            for (const fn of (pListeners.get("pointermove") || [])) fn({ clientX: 1920, clientY: 520 }); // target nx=1.0 -> maxPx=-37.33px
            assert(pRafQueue.some((r) => !r.cancelled), "Picker pointermove must schedule rAF lerp step");
            const firstFrame = pRafQueue.filter((r) => !r.cancelled).pop();
            pRafQueue.length = 0;
            pPerfNow = 1016;
            firstFrame.fn(pPerfNow);
            const pxAfter1Frame = Math.abs(parseFloat(pBgStyleProps.get("--agy-parallax-x") || "0"));
            assert(pxAfter1Frame > 1 && pxAfter1Frame < 18, `Picker parallax must smoothly ease on frame 1 (~7px) instead of instant snap (got ${pxAfter1Frame}px)`);
            for (let s = 0; s < 35; s++) {
                const next = pRafQueue.filter((r) => !r.cancelled).shift();
                pRafQueue.length = 0;
                if (!next) break;
                pPerfNow += 16.67;
                next.fn(pPerfNow);
            }
            const normConverged = pWin.__agyGetParallaxNorm();
            assert(normConverged.nx > 0.96, `Picker smooth lerp must converge to target nx=1 (got ${normConverged.nx})`);
            pWin.__agyPreSyncFrame({ parallax: { nx: -0.5, ny: 0.25 } });
            const normHandoff = pWin.__agyGetParallaxNorm();
            assert(Math.abs(normHandoff.nx - (-0.5)) < 0.01 && Math.abs(normHandoff.ny - 0.25) < 0.01, "Picker __agyPreSyncFrame must snap synchronously to handed-off pose");

            // 4) themeRuntime stable weather particle seed across Sidebar mount/resize + initial weatherCanvas transform guard
            let sidebarWidth64 = 0;
            const winEvs64 = new Map();
            const timers64 = [];
            const rafQ64 = [];
            let tid64 = 1;
            let rafId64 = 1;
            const mkEl64 = (tag, id = "") => {
                const attrs = new Map();
                const evs = new Map();
                const ch = [];
                const sProps = new Map();
                const el = {
                    nodeType: 1, tagName: String(tag || "DIV").toUpperCase(), id, className: "", dataset: {}, children: ch, parentElement: null, parentNode: null, isConnected: true,
                    src: "", width: 0, height: 0, naturalWidth: 1920, naturalHeight: 1080, complete: true,
                    style: {
                        display: "", opacity: "", transform: "", filter: "", willChange: "", objectFit: "", colorScheme: "",
                        setProperty(k, v) { sProps.set(String(k), String(v)); },
                        getPropertyValue(k) { return sProps.get(String(k)) || ""; },
                        removeProperty(k) { sProps.delete(String(k)); },
                    },
                    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
                    setAttribute(k, v) { attrs.set(k, String(v)); if (k === "id") el.id = String(v); if (k === "src") el.src = String(v); },
                    getAttribute(k) { return k === "src" ? (el.src || null) : (attrs.has(k) ? attrs.get(k) : null); },
                    hasAttribute(k) { return k === "src" ? Boolean(el.src) : attrs.has(k); },
                    removeAttribute(k) { attrs.delete(k); if (k === "src") el.src = ""; },
                    appendChild(c) { if (c) { c.parentElement = el; c.parentNode = el; ch.push(c); } return c; },
                    prepend(c) { if (c) { c.parentElement = el; c.parentNode = el; ch.unshift(c); } },
                    append(...ns) { ns.forEach((c) => el.appendChild(c)); },
                    addEventListener(ev, fn) { if (!evs.has(ev)) evs.set(ev, []); evs.get(ev).push(fn); },
                    removeEventListener() {},
                    dispatchEvent(ev) { for (const fn of (evs.get(ev.type) || []).slice()) fn(ev); },
                    querySelector(sel) {
                        const stack = [...ch];
                        while (stack.length) {
                            const cur = stack.shift();
                            if (sel.startsWith("#") && cur.id === sel.slice(1)) return cur;
                            if (sel.startsWith(".") && cur.className && cur.className.split(/\s+/).includes(sel.slice(1))) return cur;
                            if (cur.children) stack.push(...cur.children);
                        }
                        return null;
                    },
                    querySelectorAll: () => [],
                    getContext: () => ({
                        clearRect() {}, setTransform() {}, fillRect() {}, beginPath() {}, arc() {}, fill() {}, moveTo() {}, lineTo() {}, stroke() {},
                        drawImage(_img, dx, dy, dw, dh) {
                            if (typeof drawnFlakes64 !== "undefined") drawnFlakes64.push({ x: dx, y: dy, d: dw });
                        },
                        createRadialGradient: () => ({ addColorStop() {} }),
                    }),
                    decode: () => Promise.resolve(),
                };
                return el;
            };
            const html64 = mkEl64("html");
            const head64 = mkEl64("head");
            const body64 = mkEl64("body");
            html64.appendChild(head64);
            html64.appendChild(body64);
            const sidebar64 = mkEl64("aside");
            sidebar64.setAttribute("aria-label", "Sidebar");
            sidebar64.getBoundingClientRect = () => (sidebarWidth64 > 0 ? { left: 0, top: 36, right: sidebarWidth64, bottom: 1040, width: sidebarWidth64, height: 1004 } : { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 });
            body64.appendChild(sidebar64);
            const doc64 = {
                documentElement: html64, head: head64, body: body64, hidden: false, visibilityState: "visible",
                createElement: (t) => mkEl64(t),
                getElementById: (id) => body64.querySelector("#" + id),
                querySelector: (sel) => (sel.includes('aria-label="Sidebar"') && sidebarWidth64 > 0 ? sidebar64 : body64.querySelector(sel)),
                querySelectorAll: () => [],
                addEventListener() {}, removeEventListener() {},
            };
            const CustomEvent64 = class { constructor(t, o) { this.type = t; this.detail = o?.detail; } };
            const win64 = {
                document: doc64, innerWidth: 1920, innerHeight: 1040, devicePixelRatio: 1, CustomEvent: CustomEvent64,
                performance: { now: () => 2000 },
                matchMedia: () => ({ matches: true, addEventListener() {} }),
                addEventListener(ev, fn) { if (!winEvs64.has(ev)) winEvs64.set(ev, []); winEvs64.get(ev).push(fn); },
                removeEventListener() {}, dispatchEvent() {},
                requestAnimationFrame: (fn) => { const id = rafId64++; rafQ64.push({ id, fn }); return id; },
                cancelAnimationFrame() {},
            };
            win64.window = win64;
            const sb64 = {
                window: win64, self: win64, document: doc64, console, CustomEvent: CustomEvent64, performance: win64.performance,
                __AgyContrast: contrast64,
                __AGY_WP_BOOT__: {
                    port: 12345, apiToken: "tok64",
                    baseTheme: { accentRgb: "96, 165, 250", tintRgb: "12, 14, 20", uiFont: "Segoe UI" },
                    initialBgMode: "wallpaper", initialWallpaperEnabled: true, initialTabVisible: true,
                    initialMedia: { kind: "image", src: "http://127.0.0.1:12345/stream/0?t=tok64", id: "img64" },
                    initialParallax: { nx: 0.4, ny: -0.2 },
                    initialConfig: {
                        bgMode: "wallpaper", wallpaperEnabled: true, parallaxEnabled: true, parallaxStrength: 1.5,
                        weatherMode: "snow", weatherIntensity: 0.8, reduceMotion: false,
                    },
                },
                localStorage: { getItem: () => null, setItem() {} },
                requestAnimationFrame: win64.requestAnimationFrame, cancelAnimationFrame() {},
                setTimeout: (fn, ms) => { const t = { id: tid64++, fn, ms, cleared: false }; timers64.push(t); return t.id; },
                clearTimeout: (id) => { for (const t of timers64) if (t.id === id) t.cleared = true; },
                setInterval: () => 1, clearInterval() {},
                fetch: (u) => {
                    const s = String(u || "");
                    if (s.includes("/list")) return Promise.resolve({ ok: true, json: () => Promise.resolve({ videos: [{ id: "img64", index: 0, kind: "image", title: "wall" }] }) });
                    if (s.includes("/config")) {
                        return Promise.resolve({ ok: true, json: () => Promise.resolve({ bgMode: "wallpaper", wallpaperEnabled: true, currentId: "img64", parallaxEnabled: true, parallaxStrength: 1.5, weatherMode: "snow", weatherIntensity: 0.8, reduceMotion: false }) });
                    }
                    return Promise.resolve({ ok: true, json: () => Promise.resolve({ videos: [], fonts: [] }) });
                },
                EventSource: class { addEventListener() {} close() {} },
                MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } },
                Math, Date, Number, String, Boolean, Array, Object, Set, Map, WeakMap, JSON, RegExp, Error, Promise, Float32Array, Uint8ClampedArray, Uint8Array, parseInt, parseFloat, isFinite, isNaN, encodeURIComponent,
            };
            sb64.globalThis = sb64;
            let resizeObsCb64 = null;
            let drawnFlakes64 = [];
            sb64.ResizeObserver = class { constructor(cb) { resizeObsCb64 = cb; } observe() {} disconnect() {} };
            vm.runInNewContext(injected64, sb64, { filename: "themeRuntime64.test.js" });
            for (let m = 0; m < 6; m++) await Promise.resolve();

            win64.__agyThemeApi.setState({
                bgMode: "wallpaper", wallpaperEnabled: true, parallaxEnabled: true, parallaxStrength: 1.5,
                weatherMode: "snow", weatherIntensity: 0.8, reduceMotion: false,
            });
            const weatherCanvas64 = body64.querySelector("#agy-weather-canvas");
            const sceneImg64 = body64.querySelector(".agy-scene-bg");
            sceneImg64.src = "http://127.0.0.1:12345/stream/0?t=tok64";
            sceneImg64.complete = true;
            sceneImg64.naturalWidth = 1920;
            sceneImg64.dispatchEvent({ type: "load" });
            for (let m = 0; m < 6; m++) await Promise.resolve();
            drawnFlakes64 = [];
            win64.__agyPreSyncFrame({ weatherEpochMs: Date.now() });
            const flakesBefore = drawnFlakes64.slice();
            assert(flakesBefore.length > 20, `Snow weather must draw snowflakes before Sidebar mounts (got ${flakesBefore.length})`);

            sidebarWidth64 = 260;
            if (typeof resizeObsCb64 === "function") resizeObsCb64();
            drawnFlakes64 = [];
            win64.__agyPreSyncFrame({});
            const flakes260 = drawnFlakes64.slice();
            assert.strictEqual(flakes260.length, flakesBefore.length, `Mounting 260px Sidebar must preserve exact snowflake count (${flakes260.length} vs ${flakesBefore.length})`);
            assert.deepStrictEqual(flakes260.map((f) => f.d), flakesBefore.map((f) => f.d), "Mounting 260px Sidebar must preserve exact snowflake radii/order without PRNG respawn");
            assert.strictEqual(weatherCanvas64.style.transform, "", "Inset weatherCanvas must clear parallax transform immediately when Sidebar mounts");
            assert.strictEqual(win64.__agyThemeApi.getFxRuntimeSnapshot().weatherInsetLeft, 260);

            sidebarWidth64 = 320;
            if (typeof resizeObsCb64 === "function") resizeObsCb64();
            drawnFlakes64 = [];
            win64.__agyPreSyncFrame({});
            const flakes320 = drawnFlakes64.slice();
            assert.strictEqual(flakes320.length, flakesBefore.length, "Resizing Sidebar to 320px must preserve exact snowflake count");
            assert.deepStrictEqual(flakes320.map((f) => f.d), flakesBefore.map((f) => f.d), "Resizing Sidebar to 320px must preserve snowflake stream without respawn");
            assert.strictEqual(win64.__agyThemeApi.getFxRuntimeSnapshot().weatherInsetLeft, 320);
        }

        // ---- [65/65] Desktop recording audit #1-#3: Blur parity, Topbar ::before paint containment, Weather world coords & pre-reveal flush ----
        {
            console.log("[65/65] Testing blur parity, topbar ::before containment, world-coord weather & pre-reveal i18n/privacy flush...");
            const ideCss65 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/ideSurfaces.css"), "utf8");
            const shellCss65 = fs.readFileSync(path.join(ROOT, "customization/agy/shell/shell.css"), "utf8");
            const modCss65 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/modalsAndPopovers.css"), "utf8");
            const setCss65 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/settingsModal.css"), "utf8");

            assert(/html\[data-agy-parallax="1"\]\S*\s+\[aria-label="Sidebar"\][\s\S]*?blur\(min\(var\(--agy-panel-blur,\s*20px\),\s*8px\)\)/m.test(ideCss65), "Sidebar must keep static-parallax 8px blur");
            assert(/html\[data-agy-live-video="1"\]\S*\s+\[aria-label="Sidebar"\]\s*\{[\s\S]*?backdrop-filter:\s*none\s*!important/m.test(ideCss65), "Sidebar must still disable blur during live video");
            assert(/:is\(\[data-agy-live-video="1"\],\s*\[data-agy-parallax="1"\]\)[^\{]+\.card\s*\{[\s\S]*?blur\(min\(var\(--agy-panel-blur,\s*20px\),\s*6px\)\)/m.test(shellCss65), "Picker .card must keep 6px blur under static parallax");
            assert(/html\[data-agy-live-video="1"\]\S*\s+\.card[\s\S]*?backdrop-filter:\s*none\s*!important/m.test(shellCss65), "Picker .card must disable blur during live video");
            assert(/div:has\(>\s*div\s*>\s*\[data-testid="title-menu-bar"\]\)::before[\s\S]*?contain:\s*layout style paint\s*!important[\s\S]*?transform:\s*translateZ\(0\)\s*!important/m.test(modCss65), "title-menu-bar::before must keep paint containment & GPU promotion");
            assert(/\.panel::before\s*\{[\s\S]*?backdrop-filter:\s*blur\(var\(--m-panel-blur,\s*var\(--agy-panel-blur,\s*20px\)\)\)/m.test(setCss65), "Settings modal .panel::before must fall back from --m-panel-blur to --agy-panel-blur");

            const wpMod65 = require(path.join(ROOT, "customization/agy/plugins/wallpaperPlugin.js"));
            const injected65 = wpMod65.buildInjectedJs("default", wpMod65.BASE_THEME, 12345, "tok65");
            const contrast65 = require(path.join(ROOT, "customization/agy/core/colorContrast.js"));
            let sidebarW65 = 0;
            let resizeCb65 = null;
            let flakes65 = [];
            let captureFlakes65 = false;
            let i18nFlushCalls65 = 0;
            let privFlushCalls65 = 0;
            let rafSeq65 = 1;
            let tid65 = 1;
            const rafQ65 = [];
            const timers65 = [];
            const mkEl65 = (tag, idInit = "") => {
                const attrs = {};
                const ds = {};
                const vars = new Map();
                const evs = new Map();
                const styleObj = {
                    display: "", opacity: "", transform: "", filter: "", willChange: "", objectFit: "", colorScheme: "",
                    setProperty: (k, v) => vars.set(String(k), String(v)),
                    getPropertyValue: (k) => vars.get(String(k)) || "",
                    removeProperty: (k) => vars.delete(String(k)),
                };
                const el = {
                    nodeType: 1, tagName: String(tag || "DIV").toUpperCase(),
                    id: idInit, className: "", children: [], childNodes: [], parentElement: null, parentNode: null, isConnected: true,
                    src: "", width: 0, height: 0, naturalWidth: 1920, naturalHeight: 1080, complete: true,
                    style: styleObj, dataset: ds, shadowRoot: null, _vars: vars,
                    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
                    setAttribute: (k, v) => {
                        attrs[k] = String(v);
                        if (k === "id") el.id = String(v);
                        if (k === "src") el.src = String(v);
                        if (k.startsWith("data-")) {
                            const ck = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
                            ds[ck] = String(v);
                        }
                    },
                    getAttribute: (k) => (k === "src" ? (el.src || null) : (k in attrs ? attrs[k] : null)),
                    hasAttribute: (k) => (k === "src" ? Boolean(el.src) : (k in attrs)),
                    removeAttribute: (k) => { delete attrs[k]; if (k === "src") el.src = ""; },
                    appendChild: (c) => {
                        if (!c) return c;
                        c.parentElement = el; c.parentNode = el;
                        if (c.nodeType === 1) el.children.push(c);
                        el.childNodes.push(c);
                        return c;
                    },
                    prepend: (c) => {
                        if (!c) return;
                        c.parentElement = el; c.parentNode = el;
                        if (c.nodeType === 1) el.children.unshift(c);
                        el.childNodes.unshift(c);
                    },
                    append: (...ns) => { ns.forEach((c) => el.appendChild(c)); },
                    attachShadow: () => { const sr = mkEl65("shadow"); el.shadowRoot = sr; return sr; },
                    addEventListener: (ev, fn) => { if (!evs.has(ev)) evs.set(ev, []); evs.get(ev).push(fn); },
                    removeEventListener() {},
                    dispatchEvent: (ev) => { for (const fn of (evs.get(ev?.type) || []).slice()) fn(ev); },
                    querySelector: (sel) => {
                        const st = [...el.children];
                        while (st.length) {
                            const n = st.shift();
                            if (sel.startsWith("#") && n.id === sel.slice(1)) return n;
                            if (sel.startsWith(".") && String(n.className).split(/\s+/).includes(sel.slice(1))) return n;
                            if (n.children) st.push(...n.children);
                        }
                        return null;
                    },
                    querySelectorAll: () => [],
                    getContext: () => ({
                        clearRect() {}, setTransform() {}, fillRect() {}, beginPath() {}, arc() {}, fill() {}, moveTo() {}, lineTo() {}, stroke() {},
                        drawImage(_img, dx, dy, dw) { if (captureFlakes65) flakes65.push({ x: dx, y: dy, d: dw }); },
                        createRadialGradient: () => ({ addColorStop() {} }),
                    }),
                    decode: () => Promise.resolve(),
                };
                return el;
            };
            const html65 = mkEl65("html");
            const head65 = mkEl65("head");
            const body65 = mkEl65("body");
            html65.appendChild(head65);
            html65.appendChild(body65);
            const sbSidebar65 = mkEl65("aside");
            sbSidebar65.setAttribute("aria-label", "Sidebar");
            sbSidebar65.getBoundingClientRect = () => (sidebarW65 > 0 ? { left: 0, top: 36, right: sidebarW65, bottom: 1040, width: sidebarW65, height: 1004 } : { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 });
            body65.appendChild(sbSidebar65);
            const doc65 = {
                documentElement: html65, head: head65, body: body65, hidden: false, visibilityState: "visible", readyState: "complete",
                createElement: (t) => mkEl65(t),
                getElementById: (id) => {
                    if (id === "agy-extras-shadow-host" || id === "agy-wp-shadow-host") return body65.querySelector("#" + id);
                    return body65.querySelector("#" + id);
                },
                querySelector: (sel) => (sel.includes('aria-label="Sidebar"') && sidebarW65 > 0 ? sbSidebar65 : body65.querySelector(sel)),
                querySelectorAll: () => [],
                addEventListener() {}, removeEventListener() {},
            };
            const shadowHost65 = mkEl65("div");
            shadowHost65.id = "agy-extras-shadow-host";
            body65.appendChild(shadowHost65);
            const win65 = {
                document: doc65, innerWidth: 1920, innerHeight: 1040, devicePixelRatio: 1,
                CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
                performance: { now: () => 2500 },
                matchMedia: () => ({ matches: true, addEventListener() {} }),
                addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
                requestAnimationFrame: (fn) => { rafQ65.push(fn); return rafSeq65++; },
                cancelAnimationFrame() {},
                __agyI18n: { refresh: () => { i18nFlushCalls65++; } },
                __agyPrivacy: { refresh: () => { privFlushCalls65++; } },
            };
            win65.window = win65;
            const sb65 = {
                window: win65, self: win65, document: doc65, console, CustomEvent: win65.CustomEvent, performance: win65.performance,
                __AgyContrast: contrast65,
                __AGY_WP_BOOT__: {
                    port: 12345, apiToken: "tok65",
                    baseTheme: { accentRgb: "96, 165, 250", tintRgb: "12, 14, 20", uiFont: "Segoe UI" },
                    initialBgMode: "wallpaper", initialWallpaperEnabled: true, initialTabVisible: true,
                    initialParallax: { nx: 0.5, ny: -0.3 },
                    initialConfig: { bgMode: "wallpaper", wallpaperEnabled: true, parallaxEnabled: true, parallaxStrength: 1.5, panelBlurPx: 18, weatherMode: "snow", weatherIntensity: 0.8, reduceMotion: false },
                },
                localStorage: { getItem: () => null, setItem() {} },
                requestAnimationFrame: win65.requestAnimationFrame, cancelAnimationFrame() {},
                setTimeout: (fn, ms) => { const t = { id: tid65++, fn, ms, cleared: false }; timers65.push(t); return t.id; },
                clearTimeout: (id) => { for (const t of timers65) if (t.id === id) t.cleared = true; },
                setInterval: () => 1, clearInterval() {},
                ResizeObserver: class { constructor(cb) { resizeCb65 = cb; } observe() {} disconnect() {} },
                MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } },
                EventSource: class { addEventListener() {} close() {} },
                fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({ videos: [], fonts: [] }) }),
                Math, Date, Number, String, Boolean, Array, Object, Set, Map, WeakMap, JSON, RegExp, Error, Promise, Float32Array, Uint8ClampedArray, Uint8Array, parseInt, parseFloat, isFinite, isNaN, encodeURIComponent,
            };
            sb65.globalThis = sb65;
            vm.runInNewContext(injected65, sb65, { filename: "themeRuntime65.test.js" });
            for (let m = 0; m < 6; m++) await Promise.resolve();

            win65.__agyThemeApi.setState({ bgMode: "wallpaper", wallpaperEnabled: true, parallaxEnabled: true, parallaxStrength: 1.5, panelBlurPx: 18, weatherMode: "snow", weatherIntensity: 0.8, reduceMotion: false });
            win65.__agyThemeApi.syncThemeVisuals?.();
            assert.strictEqual(shadowHost65._vars.get("--agy-panel-blur"), "18px", "Shadow host must mirror --agy-panel-blur");

            const wCanvas65 = body65.querySelector("#agy-weather-canvas");
            const scene65 = body65.querySelector(".agy-scene-bg");
            scene65.src = "http://127.0.0.1:12345/stream/0?t=tok65";
            scene65.complete = true;
            scene65.naturalWidth = 1920;

            flakes65 = [];
            captureFlakes65 = true;
            win65.__agyPreSyncFrame({ weatherEpochMs: Date.now() });
            captureFlakes65 = false;
            assert.strictEqual(wCanvas65.style.transform, "", "Weather canvas must not apply CSS parallax transform on top of canvas coordinate parallax");
            const xsNoSidebar = flakes65.map((f) => f.x);
            assert(xsNoSidebar.length > 20, "Must paint snow before Sidebar mounts");

            sidebarW65 = 260;
            if (typeof resizeCb65 === "function") resizeCb65();
            flakes65 = [];
            captureFlakes65 = true;
            win65.__agyPreSyncFrame({});
            captureFlakes65 = false;
            const xsWithSidebar = flakes65.map((f) => f.x);
            assert.strictEqual(xsWithSidebar.length, xsNoSidebar.length);
            for (let k = 0; k < Math.min(8, xsNoSidebar.length); k++) {
                assert(Math.abs((xsWithSidebar[k] + 260) - xsNoSidebar[k]) <= 2, `Snowflake ${k} world X must stay stationary across Sidebar inset (noSidebar=${xsNoSidebar[k]}, with260+260=${xsWithSidebar[k] + 260})`);
            }

            // Pre-reveal media gate must flush i18n + privacy BEFORE reveal settles
            i18nFlushCalls65 = 0;
            privFlushCalls65 = 0;
            rafQ65.length = 0;
            const waitP65 = win65.__agyWaitFirstMediaFrame({ waitDom: false, maxWaitMs: 60 });
            for (let pass = 0; pass < 4; pass++) {
                await Promise.resolve();
                while (rafQ65.length > 0) rafQ65.shift()();
                for (const t of timers65.splice(0)) {
                    if (!t.cleared) t.fn();
                }
            }
            await waitP65;
            assert(i18nFlushCalls65 >= 1, "__agyWaitFirstMediaFrame must flush __agyI18n.refresh before lifting reveal veil");
            assert(privFlushCalls65 >= 1, "__agyWaitFirstMediaFrame must flush __agyPrivacy.refresh before lifting reveal veil");
        }

        // ---- [66/66] First-tab wallpaper sharpness (DPR-aware sceneImg bake, trailing-edge resize invalidation/re-bake, cross-tab parity & video poster loadeddata clear) ----
        {
            console.log("[66/66] Testing DPR-aware sceneImg bake, resize re-bake, hidden-tab parity & first-tab poster loadeddata clear...");
            const wpMod66 = require(path.join(ROOT, "customization/agy/plugins/wallpaperPlugin.js"));
            const contrast66 = require(path.join(ROOT, "customization/agy/core/colorContrast.js"));

            const runSceneScenario66 = async (opts) => {
                let fakeNow = 5000;
                const FakeDate = class extends Date {
                    constructor(...args) { super(...(args.length ? args : [fakeNow])); }
                    static now() { return fakeNow; }
                };
                const timers = [];
                let tid = 1;
                let blobIdx = 0;
                const revokedBlobs = [];
                const bakeDraws = [];
                const imgEvs = new Map();
                const vidEvs = new Map();
                const winEvs = new Map();
                const makeEl = (tag, idInit = "") => {
                    const attrs = {};
                    const ds = {};
                    const vars = new Map();
                    const children = [];
                    const style = {
                        display: "", opacity: "", transform: "", filter: "", willChange: "", objectFit: "", colorScheme: "",
                        setProperty: (k, v) => vars.set(String(k), String(v)),
                        getPropertyValue: (k) => vars.get(String(k)) || "",
                        removeProperty: (k) => vars.delete(String(k)),
                    };
                    const el = {
                        nodeType: 1, tagName: String(tag || "DIV").toUpperCase(), id: idInit, className: "",
                        children, childNodes: children, parentElement: null, parentNode: null, isConnected: true,
                        src: "", complete: false, naturalWidth: 0, naturalHeight: 0, width: 0, height: 0,
                        readyState: 0, paused: true, muted: true, volume: 0, playbackRate: 1, duration: 0, currentTime: 0,
                        style, dataset: ds, shadowRoot: null,
                        classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
                        setAttribute(k, v) {
                            attrs[k] = String(v);
                            if (k === "id") el.id = String(v);
                            if (k === "src") el.src = String(v);
                            if (k.startsWith("data-")) ds[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = String(v);
                        },
                        getAttribute: (k) => (k === "src" ? (el.src || null) : (k in attrs ? attrs[k] : null)),
                        hasAttribute: (k) => (k === "src" ? Boolean(el.src) : (k in attrs)),
                        removeAttribute(k) { delete attrs[k]; if (k === "src") el.src = ""; },
                        appendChild(c) { if (c) { c.parentElement = el; children.push(c); } return c; },
                        prepend(c) { if (c) { c.parentElement = el; children.unshift(c); } },
                        append(...ns) { ns.forEach((c) => el.appendChild(c)); },
                        attachShadow() { el.shadowRoot = makeEl("shadow"); return el.shadowRoot; },
                        addEventListener(ev, fn) {
                            if (el.tagName === "IMG") {
                                if (!imgEvs.has(ev)) imgEvs.set(ev, []);
                                imgEvs.get(ev).push(fn);
                            } else if (el.tagName === "VIDEO") {
                                if (!vidEvs.has(ev)) vidEvs.set(ev, []);
                                vidEvs.get(ev).push(fn);
                            }
                        },
                        removeEventListener() {},
                        dispatchEvent(ev) {
                            const map = el.tagName === "IMG" ? imgEvs : (el.tagName === "VIDEO" ? vidEvs : null);
                            if (!map) return;
                            for (const fn of (map.get(ev?.type) || []).slice()) fn(ev);
                        },
                        play() { el.paused = false; return Promise.resolve(); },
                        pause() { el.paused = true; },
                        load() {},
                        querySelector(sel) {
                            const st = [...children];
                            while (st.length) {
                                const n = st.shift();
                                if (sel.startsWith("#") && n.id === sel.slice(1)) return n;
                                if (sel.startsWith(".") && String(n.className).split(/\s+/).includes(sel.slice(1))) return n;
                                if (n.children) st.push(...n.children);
                            }
                            return null;
                        },
                        querySelectorAll: () => [],
                        getBoundingClientRect: () => ({ left: 0, top: 0, right: win.innerWidth, bottom: win.innerHeight, width: win.innerWidth, height: win.innerHeight }),
                        getContext() {
                            const ctx = {
                                filter: "", imageSmoothingEnabled: false, imageSmoothingQuality: "",
                                setTransform() {}, clearRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, arc() {}, fill() {}, stroke() {}, fillRect() {},
                                drawImage(img, _dx, _dy, dw, dh) {
                                    if (img && img.tagName === "IMG" && dw >= 64 && dh >= 64) {
                                        bakeDraws.push({ w: dw, h: dh, canvasW: el.width, canvasH: el.height, filter: ctx.filter, quality: ctx.imageSmoothingQuality });
                                    }
                                },
                                createRadialGradient: () => ({ addColorStop() {} }),
                            };
                            return ctx;
                        },
                        toBlob(cb, mime, quality) { cb({ size: 2048, type: mime || "image/jpeg", quality }); },
                    };
                    return el;
                };
                const html = makeEl("html");
                const head = makeEl("head");
                const body = makeEl("body");
                html.appendChild(head);
                html.appendChild(body);
                const doc = {
                    documentElement: html, head, body, hidden: false, visibilityState: "visible", readyState: "complete",
                    createElement: (t) => makeEl(t),
                    getElementById: (id) => body.querySelector("#" + id),
                    querySelector: (s) => body.querySelector(s),
                    querySelectorAll: () => [],
                    addEventListener() {}, removeEventListener() {},
                };
                const CE = class { constructor(t, o) { this.type = t; this.detail = o?.detail; } };
                const win = {
                    document: doc,
                    innerWidth: opts.innerWidth ?? 1920,
                    innerHeight: opts.innerHeight ?? 1080,
                    devicePixelRatio: opts.devicePixelRatio ?? 1,
                    CustomEvent: CE,
                    matchMedia: () => ({ matches: false, addEventListener() {} }),
                    addEventListener(ev, fn) { if (!winEvs.has(ev)) winEvs.set(ev, []); winEvs.get(ev).push(fn); },
                    removeEventListener() {},
                    dispatchEvent(ev) { for (const fn of (winEvs.get(ev.type) || []).slice()) fn(ev); },
                    requestAnimationFrame: (fn) => { fn(fakeNow); return 1; },
                    cancelAnimationFrame() {},
                    performance: { now: () => fakeNow },
                    URL: {
                        createObjectURL: () => "blob:bake66-" + (++blobIdx),
                        revokeObjectURL: (u) => revokedBlobs.push(u),
                    },
                };
                win.window = win;
                let pendingDecode66 = null;
                const sb = {
                    window: win, self: win, document: doc, console,
                    Date: FakeDate, URL: win.URL, CustomEvent: CE, performance: win.performance,
                    __AgyContrast: contrast66,
                    Image: class {
                        constructor() { this.src = ""; }
                        decode() {
                            if (opts.deferDecode) return new Promise((r) => { pendingDecode66 = r; });
                            return Promise.resolve();
                        }
                    },
                    localStorage: { getItem: () => null, setItem() {} },
                    requestAnimationFrame: win.requestAnimationFrame, cancelAnimationFrame() {},
                    setTimeout: (fn, ms) => { const item = { id: tid++, fn, ms: Number(ms) || 0, cleared: false }; timers.push(item); return item.id; },
                    clearTimeout: (id) => { for (const t of timers) if (t.id === id) t.cleared = true; },
                    setInterval: () => 1, clearInterval() {},
                    MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } },
                    ResizeObserver: class { observe() {} disconnect() {} },
                    EventSource: class { addEventListener() {} close() {} },
                    fetch: (u) => {
                        const s = String(u || "");
                        if (s.includes("/list")) return Promise.resolve({ ok: true, json: () => Promise.resolve({ videos: [opts.initialMedia || { id: "img66", index: 0, kind: "image", src: "http://127.0.0.1:12366/stream/0?t=tok66" }] }) });
                        if (s.includes("/config")) return Promise.resolve({ ok: true, json: () => Promise.resolve(opts.initialConfig || { bgMode: "wallpaper", currentId: "img66", wallpaperEnabled: true, parallaxEnabled: false, videoBlur: 0, videoSat: 1, videoContrast: 1 }) });
                        return Promise.resolve({ ok: true, json: () => Promise.resolve({ videos: [], fonts: [] }) });
                    },
                    __AGY_WP_BOOT__: {
                        port: 12366, apiToken: "tok66", baseTheme: wpMod66.BASE_THEME,
                        initialTabVisible: opts.initialTabVisible !== false,
                        initialBgMode: "wallpaper", initialWallpaperEnabled: true,
                        initialMedia: opts.initialMedia || { id: "img66", index: 0, kind: "image", src: "http://127.0.0.1:12366/stream/0?t=tok66" },
                        initialConfig: opts.initialConfig || { bgMode: "wallpaper", currentId: "img66", wallpaperEnabled: true, parallaxEnabled: false, videoBlur: 0, videoSat: 1, videoContrast: 1 },
                    },
                    Math, Number, String, Boolean, Array, Object, Set, Map, WeakMap, JSON, RegExp, Error, Promise, Float32Array, Uint8ClampedArray, Uint8Array, parseInt, parseFloat, isFinite, isNaN, encodeURIComponent,
                };
                sb.globalThis = sb;
                const injected = [
                    fs.readFileSync(path.join(ROOT, "customization/agy/core/colorContrast.js"), "utf8"),
                    fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/browserHoleChrome.js"), "utf8"),
                    fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/surfaceTagger.js"), "utf8"),
                    fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/themeRuntime.js"), "utf8"),
                    fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/settingsModal.js"), "utf8"),
                ].join("\n");
                vm.runInNewContext(`(() => {\n${injected}\n})();`, sb, { filename: "themeRuntime66.test.js" });
                for (let m = 0; m < 8; m++) await Promise.resolve();
                const layer = body.querySelector("#agy-wallpaper-layer");
                const sceneImg = layer.children.find((c) => c.tagName === "IMG");
                const bgVideo = layer.children.find((c) => c.tagName === "VIDEO");
                return {
                    win, sceneImg, bgVideo, timers, bakeDraws, revokedBlobs,
                    advanceMs: (ms) => { fakeNow += ms; },
                    resolveDeferredDecode: () => {
                        const r = pendingDecode66;
                        pendingDecode66 = null;
                        if (r) r();
                    },
                    flushTimers: (filterFn = null) => {
                        for (const t of timers.slice()) {
                            if (!t.cleared && (!filterFn || filterFn(t))) {
                                t.cleared = true;
                                t.fn();
                            }
                        }
                    },
                };
            };

            // (a) 1080p @ 125% Windows scaling (1536x864 CSS px, dpr=1.25) with 1920x1080 image must NOT downscale below physical resolution
            const scHidpi = await runSceneScenario66({ initialTabVisible: true, innerWidth: 1536, innerHeight: 864, devicePixelRatio: 1.25 });
            scHidpi.sceneImg.complete = true;
            scHidpi.sceneImg.naturalWidth = 1920;
            scHidpi.sceneImg.naturalHeight = 1080;
            scHidpi.sceneImg.dispatchEvent({ type: "load" });
            scHidpi.flushTimers((t) => t.ms === 120);
            for (let m = 0; m < 6; m++) await Promise.resolve();
            assert.strictEqual(scHidpi.bakeDraws.length, 0, "1080p image on 125%-scaled viewport (1536x864 dpr=1.25) must NOT downscale into blurry JPEG blob");
            assert.strictEqual(scHidpi.sceneImg.src, "http://127.0.0.1:12366/stream/0?t=tok66", "First visible tab on 125% scaling must preserve raw sharp stream");

            // 4K filtered wallpaper at dpr=2 must keep full 4K physical pixel target (not capped at 2560x1440) and high quality smoothing
            const sc4k = await runSceneScenario66({
                initialTabVisible: true, innerWidth: 1920, innerHeight: 1080, devicePixelRatio: 2,
                initialConfig: { bgMode: "wallpaper", currentId: "img66", wallpaperEnabled: true, parallaxEnabled: false, videoBlur: 0, videoSat: 1.4, videoContrast: 1.0 },
            });
            sc4k.sceneImg.complete = true;
            sc4k.sceneImg.naturalWidth = 3840;
            sc4k.sceneImg.naturalHeight = 2160;
            sc4k.sceneImg.dispatchEvent({ type: "load" });
            sc4k.flushTimers((t) => t.ms === 120);
            for (let m = 0; m < 6; m++) await Promise.resolve();
            assert.strictEqual(sc4k.bakeDraws.length, 1);
            assert.strictEqual(sc4k.bakeDraws[0].w, 3840, `HiDPI 4K bake width must reach 3840 physical px (got ${sc4k.bakeDraws[0].w})`);
            assert.strictEqual(sc4k.bakeDraws[0].quality, "high", "Static sceneImg pre-bake must request high imageSmoothingQuality");

            // (b) Pre-maximize cold boot (1200x800 -> burst resize <80ms to 1920x1080) must invalidate stale small blob and restore crisp full-res image
            const scResize = await runSceneScenario66({ initialTabVisible: true, innerWidth: 1200, innerHeight: 800, devicePixelRatio: 1 });
            scResize.sceneImg.complete = true;
            scResize.sceneImg.naturalWidth = 1920;
            scResize.sceneImg.naturalHeight = 1080;
            scResize.sceneImg.dispatchEvent({ type: "load" });
            scResize.flushTimers((t) => t.ms === 120);
            for (let m = 0; m < 6; m++) await Promise.resolve();
            assert.strictEqual(scResize.bakeDraws.length, 1, "Pre-maximize smaller window triggers initial scale bake");
            assert(scResize.sceneImg.src.startsWith("blob:bake66-"), "Initial unmaximized boot should hold small blob before maximize");
            scResize.win.innerWidth = 1400; scResize.win.innerHeight = 900;
            scResize.win.dispatchEvent({ type: "resize" });
            scResize.advanceMs(20);
            scResize.win.innerWidth = 1920; scResize.win.innerHeight = 1080;
            scResize.win.dispatchEvent({ type: "resize" });
            scResize.advanceMs(80);
            scResize.flushTimers((t) => t.ms !== 900);
            for (let m = 0; m < 6; m++) await Promise.resolve();
            assert.strictEqual(scResize.revokedBlobs.length, 1, "Trailing resize to 1920x1080 must revoke stale pre-maximize blob");
            assert.strictEqual(scResize.sceneImg.src, "http://127.0.0.1:12366/stream/0?t=tok66", "Maximized neutral-filter 1920x1080 tab must restore raw crisp stream instead of staying stuck on pre-maximize blob");

            // (c) Hidden background tab that finishes loading + boot sync BEFORE activation must still align bake pipeline on agy-tab-visibility
            const scBg = await runSceneScenario66({
                initialTabVisible: false, innerWidth: 1920, innerHeight: 1080, devicePixelRatio: 1,
                initialConfig: { bgMode: "wallpaper", currentId: "img66", wallpaperEnabled: true, parallaxEnabled: false, videoBlur: 0, videoSat: 1.3, videoContrast: 1.0 },
            });
            scBg.sceneImg.complete = true;
            scBg.sceneImg.naturalWidth = 1920;
            scBg.sceneImg.naturalHeight = 1080;
            scBg.sceneImg.dispatchEvent({ type: "load" });
            scBg.flushTimers();
            for (let m = 0; m < 8; m++) await Promise.resolve();
            scBg.flushTimers((t) => t.ms === 120);
            for (let m = 0; m < 6; m++) await Promise.resolve();
            assert.strictEqual(scBg.bakeDraws.length, 0, "Hidden background tab must defer bake while invisible");
            scBg.win.dispatchEvent(new scBg.win.CustomEvent("agy-tab-visibility", { detail: { visible: true } }));
            scBg.flushTimers((t) => t.ms === 120);
            for (let m = 0; m < 6; m++) await Promise.resolve();
            assert.strictEqual(scBg.bakeDraws.length, 1, "Pre-loaded background tab must run the same pre-bake pipeline upon activation");
            assert(scBg.sceneImg.src.startsWith("blob:bake66-"));

            // (d) First-tab cold-boot video must clear poster on loadeddata even if paused before playing fires
            const scVid = await runSceneScenario66({
                initialTabVisible: true,
                initialMedia: { id: "vid66", index: 0, kind: "video", src: "http://127.0.0.1:12366/stream/0?t=tok66", posterUrl: "http://127.0.0.1:12366/poster/0?t=tok66" },
            });
            assert.strictEqual(scVid.bgVideo.getAttribute("poster"), "http://127.0.0.1:12366/poster/0?t=tok66");
            scVid.bgVideo.dispatchEvent({ type: "loadeddata" });
            assert.strictEqual(scVid.bgVideo.getAttribute("poster"), null, "Cold-start video must clear poster on loadeddata");

            // (e) Portrait / 4:3 object-fit: cover wallpapers must keep >= viewport physical covered width (never shrink via Math.min)
            const scPortrait = await runSceneScenario66({
                initialTabVisible: true, innerWidth: 1920, innerHeight: 1080, devicePixelRatio: 1,
                initialConfig: { bgMode: "wallpaper", currentId: "img66", wallpaperEnabled: true, parallaxEnabled: false, videoFit: "cover", videoBlur: 0, videoSat: 1, videoContrast: 1 },
            });
            scPortrait.sceneImg.complete = true;
            scPortrait.sceneImg.naturalWidth = 2160;
            scPortrait.sceneImg.naturalHeight = 3840;
            scPortrait.sceneImg.dispatchEvent({ type: "load" });
            scPortrait.flushTimers((t) => t.ms === 120);
            for (let m = 0; m < 6; m++) await Promise.resolve();
            assert.strictEqual(scPortrait.bakeDraws.length, 0, "Portrait 2160x3840 wallpaper in cover mode must NOT downscale width to 620px via Math.min");
            assert.strictEqual(scPortrait.sceneImg.src, "http://127.0.0.1:12366/stream/0?t=tok66");

            const sc43 = await runSceneScenario66({
                initialTabVisible: true, innerWidth: 1920, innerHeight: 1080, devicePixelRatio: 1,
                initialConfig: { bgMode: "wallpaper", currentId: "img66", wallpaperEnabled: true, parallaxEnabled: false, videoFit: "cover", videoBlur: 0, videoSat: 1, videoContrast: 1 },
            });
            sc43.sceneImg.complete = true;
            sc43.sceneImg.naturalWidth = 2560;
            sc43.sceneImg.naturalHeight = 1920;
            sc43.sceneImg.dispatchEvent({ type: "load" });
            sc43.flushTimers((t) => t.ms === 120);
            for (let m = 0; m < 6; m++) await Promise.resolve();
            assert.strictEqual(sc43.bakeDraws.length, 1);
            assert(sc43.bakeDraws[0].w >= 1920, `4:3 cover wallpaper must preserve full >=1920px covered width (got ${sc43.bakeDraws[0].w})`);

            // (f) Resize during pending async pre.decode() must still reschedule and commit updated viewport bake
            const scDecodeRace = await runSceneScenario66({
                initialTabVisible: true, innerWidth: 1200, innerHeight: 800, devicePixelRatio: 1, deferDecode: true,
                initialConfig: { bgMode: "wallpaper", currentId: "img66", wallpaperEnabled: true, parallaxEnabled: false, videoFit: "cover", videoBlur: 0, videoSat: 1.4, videoContrast: 1 },
            });
            scDecodeRace.sceneImg.complete = true;
            scDecodeRace.sceneImg.naturalWidth = 3840;
            scDecodeRace.sceneImg.naturalHeight = 2160;
            scDecodeRace.sceneImg.dispatchEvent({ type: "load" });
            scDecodeRace.flushTimers((t) => t.ms === 120);
            for (let m = 0; m < 6; m++) await Promise.resolve();
            scDecodeRace.win.innerWidth = 1920;
            scDecodeRace.win.innerHeight = 1080;
            scDecodeRace.win.dispatchEvent({ type: "resize" });
            scDecodeRace.resolveDeferredDecode();
            for (let m = 0; m < 6; m++) await Promise.resolve();
            scDecodeRace.flushTimers((t) => t.ms === 120);
            for (let m = 0; m < 6; m++) await Promise.resolve();
            scDecodeRace.resolveDeferredDecode();
            for (let m = 0; m < 6; m++) await Promise.resolve();
            assert.strictEqual(scDecodeRace.bakeDraws.length, 2, "Resize while pre.decode() is in-flight must reschedule bake for new viewport");
            assert(scDecodeRace.bakeDraws[1].w >= 1920, `Rescheduled post-maximize bake must cover 1920px width (got ${scDecodeRace.bakeDraws[1].w})`);
            assert(scDecodeRace.sceneImg.src.startsWith("blob:bake66-"), "Final sceneImg must commit new maximized baked blob");

            // (g) 900ms runSettingsBootSync must preserve Tab 1's valid baked blob without revoking or resetting sceneImg.src
            const scBootSync = await runSceneScenario66({
                initialTabVisible: true, innerWidth: 1920, innerHeight: 1080, devicePixelRatio: 1,
                initialConfig: { bgMode: "wallpaper", currentId: "img66", wallpaperEnabled: true, parallaxEnabled: false, videoFit: "cover", videoBlur: 0, videoSat: 1.4, videoContrast: 1 },
            });
            scBootSync.sceneImg.complete = true;
            scBootSync.sceneImg.naturalWidth = 1920;
            scBootSync.sceneImg.naturalHeight = 1080;
            scBootSync.sceneImg.dispatchEvent({ type: "load" });
            scBootSync.flushTimers((t) => t.ms === 120);
            for (let m = 0; m < 6; m++) await Promise.resolve();
            assert.strictEqual(scBootSync.sceneImg.src, "blob:bake66-1");
            scBootSync.flushTimers((t) => t.ms === 900);
            for (let m = 0; m < 8; m++) await Promise.resolve();
            scBootSync.flushTimers((t) => t.ms === 120);
            for (let m = 0; m < 6; m++) await Promise.resolve();
            assert.strictEqual(scBootSync.revokedBlobs.length, 0, "900ms runSettingsBootSync must NOT revoke already-valid Tab 1 baked blob");
            assert.strictEqual(scBootSync.sceneImg.src, "blob:bake66-1", "900ms runSettingsBootSync must preserve Tab 1 baked blob without reload flash");
            assert.strictEqual(scBootSync.bakeDraws.length, 1, "900ms runSettingsBootSync must NOT cause redundant second bake on Tab 1");
        }

        // ---- [67/67] End-to-End 60 FPS GPU Compositor Motion System, Sync Content Barriers & Zero Backdrop Root Traps ----
        {
            console.log("[67/67] Testing 60 FPS compositor motion AST, zero Backdrop Roots, sync boot barriers & Settings Modal animations...");
            const motionFiles = [
                "customization/agy/renderer/styles/tokens.css",
                "customization/agy/renderer/styles/ideSurfaces.css",
                "customization/agy/renderer/styles/modalsAndPopovers.css",
                "customization/agy/renderer/styles/settingsModal.css",
                "customization/agy/renderer/styles/browserChrome.css",
                "customization/agy/shell/shell.css",
                "customization/agy/renderer/scripts/playerWidget.js",
                "customization/agy/renderer/scripts/contextAndSidebar.js",
            ];
            const tokensCss67 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/tokens.css"), "utf8");
            const sharedThemeJs67 = fs.readFileSync(path.join(ROOT, "customization/agy/shell/sharedTheme.js"), "utf8");
            const settingsCss67 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/settingsModal.css"), "utf8");
            const modCss67 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/modalsAndPopovers.css"), "utf8");
            const ideCss67 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/ideSurfaces.css"), "utf8");
            const browserCss67 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/browserChrome.css"), "utf8");
            const playerJs67 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/playerWidget.js"), "utf8");
            const ctxJs67 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/contextAndSidebar.js"), "utf8");
            const shellCss67 = fs.readFileSync(path.join(ROOT, "customization/agy/shell/shell.css"), "utf8");

            // 1) Unified motion tokens & reduced-motion 0ms collapse
            for (const tok of ["--agy-ease-out:", "--agy-ease-in:", "--agy-ease-swap:", "--agy-dur-fast:", "--agy-dur-ui:", "--agy-dur-modal:", "--agy-dur-enter:"]) {
                assert(tokensCss67.includes(tok), "tokens.css must define motion token " + tok);
                assert(sharedThemeJs67.includes(tok.slice(0, -1)), "sharedTheme.js must sync motion token " + tok.slice(0, -1));
            }
            assert(/data-agy-reduce-motion="1"[\s\S]*--agy-dur-fast:\s*0ms/.test(tokensCss67), "tokens.css must zero motion durations under reduce-motion");

            // 2) Full CSS AST Gate across ALL 8 stylesheets & embedded widget CSS: ZERO forbidden keyframe/transition properties
            for (const rel of motionFiles) {
                const content = fs.readFileSync(path.join(ROOT, rel), "utf8");
                const kfRe = /@keyframes\s+([A-Za-z0-9_-]+)\s*\{((?:[^{}]|\{[^{}]*\})*)\}/g;
                let km;
                while ((km = kfRe.exec(content))) {
                    assert(
                        !/(?:^|[\s;{])(?:width|height|top|left|right|bottom|margin|padding|backdrop-filter|filter|box-shadow)\s*:/i.test(km[2]),
                        `${rel} @keyframes ${km[1]} must animate ONLY GPU compositor properties (transform/opacity/stroke-dashoffset)`
                    );
                }
                const trRe = /transition\s*:\s*([^;\n}]+)/gi;
                let tm;
                while ((tm = trRe.exec(content))) {
                    assert(
                        !/\b(?:width|height|top|left|right|bottom|margin|padding|backdrop-filter|box-shadow)\b/i.test(tm[1]),
                        `${rel} transition "${tm[1].trim()}" must not animate layout/blur/box-shadow properties`
                    );
                }
            }

            // 3) Zero Chromium Backdrop Root traps & Split-Layer structure invariants
            assert(!/#agy-vault-modal\s*\{[^}]*backdrop-filter\s*:\s*blur\(/i.test(ctxJs67), "#agy-vault-modal outer backdrop must NOT apply backdrop-filter blur (kills .vm-card glass)");
            assert(!/\.glsl-modal-box\s*\{[^}]*isolation\s*:\s*isolate/i.test(settingsCss67), ".glsl-modal-box must NOT set isolation: isolate");
            assert(!/\.vm-cselect-menu\s*\{[^}]*isolation\s*:\s*isolate/i.test(ctxJs67), ".vm-cselect-menu must NOT set isolation: isolate");
            assert(!/\.shell-cselect-menu\s*\{[^}]*isolation\s*:\s*isolate/i.test(shellCss67), ".shell-cselect-menu must NOT set isolation: isolate");
            assert(playerJs67.includes('class="player-card-bg"') && playerJs67.includes('class="player-card-body"'), "Player card must isolate glass into .player-card-bg Split-Layer freeing #c-vol-pop");
            assert(settingsCss67.includes(".modal-backdrop::before") && settingsCss67.includes(".pane.active"), "Settings modal must use .modal-backdrop::before dim and fixed .pane.active selector");
            assert(modCss67.includes('[data-sonner-toast]') && modCss67.includes('[data-state="closed"], [data-ending-style]'), "modalsAndPopovers.css must animate Split-Layer overlays, safe exits and native toasts");
            assert(!ideCss67.includes("data-agy-msg-enter") && !ideCss67.includes("data-agy-row-enter") && !ideCss67.includes(".agy-user-bubble:not([data-agy-seen"), "ideSurfaces.css must NOT animate chat messages or sidebar rows on mount/scroll");
            assert(!/\[data-agy-browser-omnibox="1"\][^}]*box-shadow\s+0\.\d+s/i.test(browserCss67), "browserChrome.css omnibox must NOT transition box-shadow");

            // 4) Sync Pre-Reveal Content Barrier VM test (data-agy-boot="pending" must drain privacy synchronously even in [data-testid="conversation-list-sidebar"] without waiting for queued rAF!)
            const pendingDocEl = {
                dataset: { agyBoot: "pending", agyPrivacy: "1", agyPrivacyStyle: "mask" },
                getAttribute: (k) => (k === "data-agy-boot" ? pendingDocEl.dataset.agyBoot : (k === "data-agy-privacy" ? "1" : (k === "data-agy-privacy-style" ? "mask" : null))),
                hasAttribute: (k) => k === "data-agy-boot" || k === "data-agy-privacy" || k === "data-agy-privacy-style",
                setAttribute(k, v) { if (k === "data-agy-boot") this.dataset.agyBoot = v; },
            };
            const queuedRafs = [];
            const privTextNode = { nodeType: 3, nodeValue: "Email leak@secret.dev ready", parentElement: null, parentNode: null };
            const convListEl = {
                nodeType: 1, tagName: "DIV", id: "", className: "", children: [], childNodes: [],
                isConnected: true, dataset: {}, _a: new Map([["data-testid", "conversation-list-sidebar"]]),
                getAttribute(k) { return this._a.get(k) ?? null; },
                setAttribute(k, v) { this._a.set(k, String(v)); },
                hasAttribute(k) { return this._a.has(k); },
                removeAttribute(k) { this._a.delete(k); },
                matches: (s) => s.includes("conversation-list-sidebar"),
                closest: (s) => (s.includes("conversation-list-sidebar") ? convListEl : null),
                querySelectorAll: () => [],
            };
            const privHostEl = {
                nodeType: 1, tagName: "SPAN", id: "", className: "", children: [], childNodes: [privTextNode],
                get firstChild() { return privTextNode; },
                get textContent() { return privTextNode.nodeValue; },
                parentElement: convListEl, parentNode: convListEl,
                isConnected: true, dataset: {}, _a: new Map(),
                getAttribute(k) { return this._a.get(k) ?? null; },
                setAttribute(k, v) { this._a.set(k, String(v)); },
                hasAttribute(k) { return this._a.has(k); },
                removeAttribute(k) { this._a.delete(k); },
                matches: () => false,
                closest: (s) => (s.includes("conversation-list-sidebar") ? convListEl : null),
                querySelectorAll: () => [],
            };
            convListEl.children.push(privHostEl);
            convListEl.childNodes.push(privHostEl);
            privTextNode.parentElement = privHostEl;
            privTextNode.parentNode = privHostEl;
            const barBodyEl = {
                nodeType: 1, tagName: "BODY", isConnected: true, children: [convListEl], childNodes: [convListEl],
                getAttribute: () => null, hasAttribute: () => false, setAttribute() {}, removeAttribute() {},
                matches: () => false, closest: () => null, querySelectorAll: () => [],
            };
            const barDoc67 = {
                documentElement: pendingDocEl,
                body: barBodyEl,
                hidden: false, visibilityState: "visible",
                createTreeWalker: () => { let done = false; return { nextNode: () => (!done ? (done = true, privTextNode) : null) }; },
                createElement: () => ({ style: {}, classList: { add() {}, remove() {} }, setAttribute() {}, removeAttribute() {}, getAttribute: () => null, hasAttribute: () => false, appendChild() {} }),
                createTextNode: (t) => ({ nodeType: 3, nodeValue: t }),
                getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
                addEventListener() {}, removeEventListener() {},
            };
            let privMoCb = null;
            const privSrc67 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/privacySpoiler.js"), "utf8");
            const privWin67 = {
                document: barDoc67, __AGY_EXTRAS_BOOT__: { initialAccounts: [{ id: "a1", email: "leak@secret.dev" }], initialPrivacy: { enabled: true, hideStyle: "mask" } },
                addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
                matchMedia: () => ({ matches: false, addEventListener() {} }),
            };
            const privSb67 = {
                window: privWin67, document: barDoc67, self: privWin67,
                NodeFilter: { SHOW_TEXT: 4 }, WeakMap, WeakSet, Set, Map,
                MutationObserver: class { constructor(cb) { privMoCb = cb; } observe() {} disconnect() {} takeRecords() { return []; } },
                requestAnimationFrame: (fn) => { queuedRafs.push(fn); return queuedRafs.length; },
                cancelAnimationFrame() {},
                EXT_PRIVACY_ENABLED: true, accountsList: [{ id: "a1", email: "leak@secret.dev" }],
                isTabVisible: true, isHostWindowFocused: () => true,
                console, Math, Date, Number, String, Boolean, Array, Object, RegExp, Error,
            };
            privWin67.window = privWin67;
            vm.runInNewContext(privSrc67, privSb67, { filename: "privacy.barrier67.test.js" });
            assert(!privTextNode.nodeValue.includes("leak@secret.dev"), "Boot-pending initial pass must mask email synchronously");
            privTextNode.nodeValue = "Contact leak@secret.dev now";
            privMoCb([{ type: "childList", target: convListEl, addedNodes: [privHostEl] }]);
            assert(!privTextNode.nodeValue.includes("leak@secret.dev"), "During data-agy-boot='pending', Privacy MutationObserver must drain sidebar nodes synchronously without deferring to rAF");
            assert.strictEqual(queuedRafs.length, 0, "Pending boot drain must NOT queue rAF deferral");

            // Once revealed (data-agy-boot='ready'), sidebar virtualized rows cleanly coalesce into rAF queue
            pendingDocEl.dataset.agyBoot = "ready";
            privTextNode.nodeValue = "Warm leak@secret.dev row";
            privMoCb([{ type: "childList", target: convListEl, addedNodes: [privHostEl] }]);
            assert.strictEqual(queuedRafs.length, 1, "Under data-agy-boot='ready', sidebar row scan defers to rAF budget until flushed");
            queuedRafs.shift()();
            assert(!privTextNode.nodeValue.includes("leak@secret.dev"), "Flushed rAF masks deferred sidebar row");

            // 5) Settings Modal motion helpers VM verification (synchronous close state + .closing / data-agy-closing + reduceMotion skip)
            const setJs67 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/settingsModal.js"), "utf8");
            const mkSmEl = (id = "", extra = {}) => {
                const cls = new Set();
                const attrs = new Map();
                return {
                    id, hidden: false, dataset: {}, _attrs: attrs,
                    style: { setProperty() {}, removeProperty() {} },
                    classList: {
                        add: (...a) => a.forEach((x) => cls.add(x)),
                        remove: (...a) => a.forEach((x) => cls.delete(x)),
                        toggle: (x, f) => { const on = f === undefined ? !cls.has(x) : Boolean(f); if (on) cls.add(x); else cls.delete(x); return on; },
                        contains: (x) => cls.has(x),
                    },
                    setAttribute: (k, v) => attrs.set(k, String(v)),
                    getAttribute: (k) => attrs.get(k) ?? null,
                    removeAttribute: (k) => attrs.delete(k),
                    querySelectorAll: () => [],
                    ...extra,
                };
            };
            const smTimers67 = [];
            let smTid = 1;
            const smHeadLeft = mkSmEl("hl");
            const smBackdrop = mkSmEl("backdrop");
            const smDepGroup = mkSmEl("sec-dep");
            smDepGroup.dataset.collapsed = "false";
            const smToast = mkSmEl("settings-io-toast");
            const smMap = new Map([
                [".panel-head-left", smHeadLeft],
                ["#backdrop", smBackdrop],
                ["#sec-dep", smDepGroup],
                ["#settings-io-toast", smToast],
            ]);
            const smHelperSnippet = setJs67.match(/const _smCloseTimers[\s\S]*?function setDepCollapsed\([\s\S]*?\n\}/)[0];
            const smSb = {
                state: { reduceMotion: false },
                backdrop: smBackdrop,
                shadowHost: { getAttribute: () => (smSb.state.reduceMotion ? "1" : "0") },
                document: { documentElement: { getAttribute: () => (smSb.state.reduceMotion ? "1" : "0") } },
                window: { matchMedia: () => ({ matches: false }) },
                $: (sel) => smMap.get(sel) || null,
                setTimeout: (fn, ms) => { const e = { id: smTid++, fn, ms, cleared: false }; smTimers67.push(e); return e.id; },
                clearTimeout: (id) => { const f = smTimers67.find((x) => x.id === id); if (f) f.cleared = true; },
                requestAnimationFrame: (fn) => { fn(); return 1; },
                cancelAnimationFrame() {},
                WeakMap, Set, Boolean, String, Error,
            };
            vm.runInNewContext(smHelperSnippet, smSb, { filename: "settingsModal.motion67.test.js" });
            smSb.setOpenAnimated(smBackdrop, true, "open", "closing", 195);
            assert(smBackdrop.classList.contains("open") && !smBackdrop.classList.contains("closing"), "Opening modal must add .open cleanly");
            smSb.triggerSettingsHeadSwap();
            assert(smHeadLeft.classList.contains("agy-head-swap"), "Tab switch head swap must apply .agy-head-swap");
            smSb.setDepCollapsed(smDepGroup, true);
            assert.strictEqual(smDepGroup.dataset.collapsed, "true", "setDepCollapsed must update dataset.collapsed synchronously");
            assert.strictEqual(smDepGroup.getAttribute("data-agy-collapsing"), "1", "Live collapse inside open modal must mark data-agy-collapsing='1'");
            smSb.setHiddenAnimated(smToast, true, 135);
            assert.strictEqual(smToast.hidden, true, "Toast hide must set hidden=true synchronously");
            assert.strictEqual(smToast.getAttribute("data-agy-closing"), "1", "Visible toast must receive transient data-agy-closing='1'");
            smSb.setOpenAnimated(smBackdrop, false, "open", "closing", 160);
            assert(!smBackdrop.classList.contains("open") && smBackdrop.classList.contains("closing"), "Modal close must remove .open synchronously and hold .closing during fade out");
            for (const t of smTimers67) if (!t.cleared) t.fn();
            assert(!smBackdrop.classList.contains("closing") && smToast.getAttribute("data-agy-closing") === null && smDepGroup.getAttribute("data-agy-collapsing") === null, "Completed exit timers must clear closing attributes/classes");
            smSb.state.reduceMotion = true;
            smSb.setOpenAnimated(smBackdrop, true, "open", "closing", 195);
            smSb.setOpenAnimated(smBackdrop, false, "open", "closing", 160);
            assert(!smBackdrop.classList.contains("closing"), "reduceMotion must skip .closing timer synchronously");
        }

        // ---- [68/68] Performance, Responsiveness, Post-Splash Replay & Multi-Account Wallpaper Playback Regressions ----
        {
            console.log("[68/68] Testing budgeted boot hydration, splash reveal replay, warm tab switch latency & multi-account video recovery...");
            const i18nSrc68 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/i18nEngine.js"), "utf8");
            const privSrc68 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/privacySpoiler.js"), "utf8");
            const rtSrc68 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/themeRuntime.js"), "utf8");
            const setSrc68 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/settingsModal.js"), "utf8");
            const tmSrc68 = fs.readFileSync(path.join(ROOT, "customization/agy/services/tabManager.js"), "utf8");
            const wpCss68 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/wallpaperLayer.css"), "utf8");
            const modCss68 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/modalsAndPopovers.css"), "utf8");
            const ideCss68 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/ideSurfaces.css"), "utf8");
            const shCss68 = fs.readFileSync(path.join(ROOT, "customization/agy/shell/shell.css"), "utf8");
            const tbSrc68 = fs.readFileSync(path.join(ROOT, "customization/agy/shell/tabbar.js"), "utf8");
            const pkSrc68 = fs.readFileSync(path.join(ROOT, "customization/agy/shell/picker.js"), "utf8");

            // 1) Startup hydration must remain time-budgeted (zero unbounded synchronous freeze during pending boot)
            assert(!/isBootPendingI18n\(\)\)\s*\{\s*useTimeBudget\s*=\s*false/.test(i18nSrc68), "i18nEngine must keep bounded time budget even while data-agy-boot='pending'");
            assert(!/isBootPendingI18n\(\)[^}]*flushPendingI18nBatch\(false\)/.test(i18nSrc68), "i18nEngine MutationObserver must use time-budgeted flush during pending boot");
            assert(privSrc68.includes("isBulkMount") && privSrc68.includes("queueDeferredPrivacyNode(n)"), "privacySpoiler must defer bulk boot subtrees via rAF instead of blocking startup synchronously");

            // 2) Barrier dedup + hidden-behind-splash replay + detached video restore in __agyPreSyncFrame (VM verification)
            assert(rtSrc68.includes("everVisiblyRevealed") && rtSrc68.includes("canReplayUnseen"), "themeRuntime must track everVisiblyRevealed so unseen splash/hidden reveals replay cleanly when visible");
            assert(!tmSrc68.includes('replayReveal: true, view: "tabbar"') && !tbSrc68.includes("canReplaySplash"), "tabManager & tabbar must NEVER replay/reset an already-visible TabBar back to pending when splash dismisses");
            assert(pkSrc68.includes("everVisiblyRevealed") && pkSrc68.includes("canReplayUnseen"), "picker.js must track everVisiblyRevealed for first-visible entrance after hidden pre-warm");

            // Real VM check for themeRuntime + settingsModal multi-account video resume (>8s uptime, document.hasFocus override & detachedBgVideoSrc restore)
            const wpPlugin68 = require(path.join(ROOT, "customization/agy/plugins/wallpaperPlugin.js"));
            const bundle68 = wpPlugin68.buildInjectedJs("acc2", {}, 55680, "tok68", { initialTabVisible: false });
            const timers68 = [];
            let tid68 = 1;
            const winEvs68 = new Map();
            const docEvs68 = new Map();
            const mkEl68 = (tag, id = "") => {
                const attrs = new Map();
                const cls = new Set();
                const smap = new Map();
                const st = {
                    display: "", opacity: "", transform: "", filter: "", objectFit: "", colorScheme: "",
                    setProperty: (k, v) => smap.set(k, String(v)),
                    getPropertyValue: (k) => smap.get(k) || "",
                    removeProperty: (k) => smap.delete(k),
                };
                const ch = [];
                const el = {
                    nodeType: 1, tagName: String(tag).toUpperCase(), id, dataset: {}, style: st, children: ch, childNodes: ch,
                    hidden: false, muted: true, volume: 0.35, playbackRate: 1, paused: true, readyState: 3, currentTime: 0, duration: 12,
                    _src: "",
                    get src() { return el._src; },
                    set src(v) { el._src = String(v || ""); if (el._src) attrs.set("src", el._src); else attrs.delete("src"); },
                    get currentSrc() { return el._src; },
                    _evs: new Map(),
                    addEventListener: (ev, fn) => { if (!el._evs.has(ev)) el._evs.set(ev, []); el._evs.get(ev).push(fn); },
                    removeEventListener() {},
                    dispatchEvent: (ev) => { const t = typeof ev === "string" ? ev : ev.type; for (const f of (el._evs.get(t) || []).slice()) f(typeof ev === "object" ? ev : { type: t }); },
                    classList: {
                        add: (...a) => a.forEach((x) => cls.add(x)),
                        remove: (...a) => a.forEach((x) => cls.delete(x)),
                        toggle: (x, f) => { const on = f === undefined ? !cls.has(x) : Boolean(f); if (on) cls.add(x); else cls.delete(x); return on; },
                        contains: (x) => cls.has(x),
                    },
                    setAttribute: (k, v) => attrs.set(k, String(v)),
                    getAttribute: (k) => attrs.get(k) ?? null,
                    hasAttribute: (k) => attrs.has(k),
                    removeAttribute: (k) => { attrs.delete(k); if (k === "src") el._src = ""; },
                    get firstChild() { return ch[0] || null; },
                    insertBefore: (c, ref) => { const idx = ref ? ch.indexOf(ref) : -1; if (idx >= 0) ch.splice(idx, 0, c); else ch.push(c); c.parentNode = el; c.parentElement = el; return c; },
                    prepend: (...ns) => { for (let i = ns.length - 1; i >= 0; i--) if (typeof ns[i] === "object" && ns[i]) el.insertBefore(ns[i], ch[0] || null); },
                    appendChild: (c) => { ch.push(c); c.parentNode = el; c.parentElement = el; return c; },
                    append: (...ns) => { for (const n of ns) if (typeof n === "object" && n) el.appendChild(n); },
                    querySelector: () => null, querySelectorAll: () => [], getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 800, right: 1280, bottom: 800 }),
                    play: () => { el.paused = false; el.playCalls = (el.playCalls || 0) + 1; return Promise.resolve(); },
                    pause: () => { el.paused = true; },
                    load: () => {},
                    attachShadow: () => mkEl68("shadow"),
                    playCalls: 0,
                };
                return el;
            };
            const html68 = mkEl68("html");
            const head68 = mkEl68("head");
            const body68 = mkEl68("body");
            const root68 = mkEl68("div", "root");
            body68.appendChild(root68);
            let nowMs68 = 100000;
            let hasFocus68 = false;
            const doc68 = {
                documentElement: html68, head: head68, body: body68, readyState: "complete", visibilityState: "hidden", hidden: true,
                hasFocus: () => hasFocus68,
                createElement: (t) => mkEl68(t), createTextNode: (t) => ({ nodeType: 3, nodeValue: t }),
                getElementById: (id) => (id === "root" ? root68 : (id === "agy-wallpaper-layer" ? body68.children.find((c) => c.id === "agy-wallpaper-layer") || null : null)),
                querySelector: () => null, querySelectorAll: () => [],
                addEventListener: (ev, fn) => { if (!docEvs68.has(ev)) docEvs68.set(ev, []); docEvs68.get(ev).push(fn); },
                removeEventListener() {},
                dispatchEvent: (ev) => { const t = typeof ev === "string" ? ev : ev.type; for (const f of (docEvs68.get(t) || []).slice()) f(typeof ev === "object" ? ev : { type: t }); },
            };
            const win68 = {
                innerWidth: 1440, innerHeight: 900, devicePixelRatio: 1, document: doc68,
                __agyHostFocusSync: true, __agyHostWindowFocused: false,
                matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
                addEventListener: (ev, fn) => { if (!winEvs68.has(ev)) winEvs68.set(ev, []); winEvs68.get(ev).push(fn); },
                removeEventListener() {},
                dispatchEvent: (ev) => { const t = typeof ev === "string" ? ev : ev.type; for (const f of (winEvs68.get(t) || []).slice()) f(typeof ev === "object" ? ev : { type: t }); },
            };
            const Date68 = class extends Date { static now() { return nowMs68; } };
            const sb68 = {
                window: win68, document: doc68, Date: Date68,
                localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
                CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
                EventSource: class { addEventListener() {} close() {} },
                fetch: (u) => Promise.resolve({ json: async () => (String(u).includes("/list") ? { videos: [{ id: "v68", name: "Live68", url: "/stream/0", kind: "video" }] } : {}) }),
                setTimeout: (fn, ms) => { const e = { id: tid68++, fn, ms: Number(ms) || 0, cleared: false }; timers68.push(e); return e.id; },
                clearTimeout: (id) => { const f = timers68.find((t) => t.id === id); if (f) f.cleared = true; },
                setInterval: () => 1, clearInterval() {}, requestAnimationFrame: (fn) => { fn(); return 1; }, cancelAnimationFrame() {},
                MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } },
                Math, Number, String, Boolean, Array, Object, Set, Map, WeakMap, JSON, RegExp, Error, Promise, Float32Array, Uint8ClampedArray, Uint8Array, parseInt, parseFloat, isFinite, isNaN, encodeURIComponent,
            };
            sb68.globalThis = sb68;
            vm.runInNewContext(bundle68, sb68, { filename: "multiAccountVideo68.test.js" });
            const wpLayer68 = body68.children.find((c) => c.id === "agy-wallpaper-layer");
            const bgVid68 = wpLayer68.children.find((c) => c.tagName === "VIDEO");
            // Seed a detached video stream & simulate >30s uptime + stale blurred flag while real Electron view receives focus & visibility
            bgVid68.src = "http://127.0.0.1:55680/stream/0?token=tok68";
            bgVid68.pause();
            bgVid68.removeAttribute("src");
            // Inject deferred video source cleanly as if background account detached, then switch to acc2 with fastWarm preSync + visible + native focus
            nowMs68 += 30000;
            await win68.__agyPreSyncFrame({ fastWarm: true, skipVideoWait: true });
            doc68.visibilityState = "visible";
            doc68.hidden = false;
            hasFocus68 = true;
            win68.dispatchEvent({ type: "agy-tab-visibility", detail: { visible: true, postShow: true } });
            assert(typeof setSrc68.includes === "function" && setSrc68.includes("ensureActiveBgVideoPlayback") && !setSrc68.includes("(Date.now() - initTs) < 8000"), "settingsModal must recover video pause events beyond 8s session uptime and on canplay/loadeddata");
            assert(setSrc68.includes("lastShaderGridLang") && setSrc68.includes("lastPresetsListSig"), "settingsModal must cache shader preset & theme preset grids against click-time rebuilds");
            // Simulate direct playback then spurious pause >8s after boot -> must auto-resume cleanly
            bgVid68.src = "http://127.0.0.1:55680/stream/0?token=tok68";
            bgVid68.style.display = "block";
            win68.dispatchEvent({ type: "focus" });
            bgVid68.dispatchEvent("canplay");
            assert.strictEqual(bgVid68.paused, false, "Active secondary account must start playing on focus + canplay even when initial __agyHostWindowFocused was stale false");
            const playsBeforeSpuriousPause = bgVid68.playCalls;
            bgVid68.pause();
            bgVid68.dispatchEvent("pause");
            for (const t of timers68.slice()) if (!t.cleared && t.ms === 70) { t.cleared = true; t.fn(); }
            assert.strictEqual(bgVid68.paused, false, "Spurious pause >8s after init must auto-resume cleanly");
            assert(bgVid68.playCalls > playsBeforeSpuriousPause, "Auto-resume must invoke bgVideo.play()");

            // 3) TabManager warm switch & post-show dispatch + CSS non-blocking invariants
            assert(tmSrc68.includes("broadcastHostWindowFocus(_mainWindowFocused, tab.view.webContents)") && tmSrc68.includes("postShow: true"), "tabManager must sync host focus & dispatch postShow visibility AFTER setVisible(true)");
            assert(tmSrc68.includes("fastWarm ?\n") || tmSrc68.includes("fastWarm"), "tabManager preSyncTargetViewBeforeShow must support snappy fastWarm budget");
            assert(wpCss68.includes('body[data-agy-theme] :is([role="dialog"]') && wpCss68.includes("animation-play-state: running !important"), "wallpaperLayer.css must not freeze UI overlays/dynamic items during transient focus blur");
            assert(shCss68.includes(".modal-backdrop.open") && !shCss68.includes(":not(:has(.shell-cselect.open)):hover"), "shell.css must exempt modal/tab/card enter animations from blur freeze and avoid card hover :has()");
            assert(!modCss68.slice(modCss68.indexOf("agyPopoverEnter")).includes('[data-split-root="true"]:has([data-testid="settings-sidebar"])') && !modCss68.includes(':is(.fixed, [role="dialog"], [aria-modal="true"]):has([data-testid="post-onboarding-terms-body"])'), "modalsAndPopovers.css motion block must drop expensive split-root / .fixed :has() selectors");
            assert(!/body\[data-agy-theme\]\s*:is\(\.agy-sidebar-row,\s*\[data-testid="conversation-row-sidebar"\],\s*\[data-testid="conversation-row-history"\]\):active\b/.test(ideCss68), "ideSurfaces.css must not promote whole multi-element sidebar rows via :active transform");
        }

        // [69/69] Cold-start optimization regressions: mediaScanner disk index cache, trimmed splash budgets, auth-screen DOM check & zero lsPool cold proxy sleep
        {
            console.log("[69/69] Testing cold-start speedups (mediaScanner disk cache, trimmed splash budgets, auth waitDom & zero lsPool cold sleep)...");
            const tmp69 = fs.mkdtempSync(path.join(os.tmpdir(), "agy-cold69-"));
            const cfgDir69 = path.join(tmp69, "cfg");
            const customDir69 = path.join(tmp69, "custom");
            const wsDir69 = path.join(tmp69, "ws", "item1");
            fs.mkdirSync(cfgDir69, { recursive: true });
            fs.mkdirSync(customDir69, { recursive: true });
            fs.mkdirSync(wsDir69, { recursive: true });
            fs.writeFileSync(path.join(cfgDir69, "wallpaper_config.json"), JSON.stringify({ wallpaperDir: path.join(tmp69, "ws") }), "utf8");
            // Minimal valid 1920x1080 PNG header for wallpaper.png
            const png69 = Buffer.concat([
                Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"),
                Buffer.from([0x00, 0x00, 0x07, 0x80, 0x00, 0x00, 0x04, 0x38, 8, 6, 0, 0, 0]),
                Buffer.alloc(16),
            ]);
            fs.writeFileSync(path.join(wsDir69, "wallpaper.png"), png69);
            const prevCfg69 = process.env.AGY_CONFIG_DIR;
            const prevCustom69 = process.env.AGY_WALLPAPERS_DIR;
            const msPath69 = require.resolve(path.join(ROOT, "customization/agy/services/mediaScanner.js"));
            const paths69 = require(path.join(ROOT, "customization/agy/core/paths.js"));
            try {
                process.env.AGY_CONFIG_DIR = cfgDir69;
                process.env.AGY_WALLPAPERS_DIR = customDir69;
                paths69.invalidatePathsCaches();
                delete require.cache[msPath69];
                const ms69a = require(msPath69);
                ms69a.clearWallpaperCache();
                const itemsA = ms69a.scanWallpapers(false);
                assert.strictEqual(itemsA.length, 1, "Initial scanWallpapers must discover ws/item1");
                const cacheFile69 = path.join(cfgDir69, "agy_wallpapers_cache.json");
                assert(fs.existsSync(cacheFile69), "scanWallpapers must persist agy_wallpapers_cache.json for cold startups");

                // Simulate cold process restart (fresh require without memory cache) -> must hit disk cache without deep subfolder readdirSync
                delete require.cache[msPath69];
                const ms69b = require(msPath69);
                const origReaddir = fs.readdirSync;
                let wsSubReaddirCalls = 0;
                fs.readdirSync = function (p, ...rest) {
                    if (String(p).includes("item1")) wsSubReaddirCalls++;
                    return origReaddir.call(this, p, ...rest);
                };
                try {
                    const itemsB = ms69b.scanWallpapers(false);
                    assert.strictEqual(itemsB.length, 1, "Cold scanWallpapers must return disk-cached wallpaper list");
                    assert.strictEqual(itemsB[0].id, itemsA[0].id);
                    assert.strictEqual(wsSubReaddirCalls, 0, "Cold disk cache hit must skip recursive subfolder readdirSync");
                } finally {
                    fs.readdirSync = origReaddir;
                }

                // Adding a second folder changes root entry count -> invalidates disk cache automatically
                const wsDir69b = path.join(tmp69, "ws", "item2");
                fs.mkdirSync(wsDir69b, { recursive: true });
                fs.writeFileSync(path.join(wsDir69b, "wallpaper.png"), png69);
                delete require.cache[msPath69];
                const ms69c = require(msPath69);
                const itemsC = ms69c.scanWallpapers(false);
                assert.strictEqual(itemsC.length, 2, "Adding a new wallpaper folder must invalidate agy_wallpapers_cache.json cleanly");
                ms69c.clearWallpaperCache();
            } finally {
                if (prevCfg69 === undefined) delete process.env.AGY_CONFIG_DIR;
                else process.env.AGY_CONFIG_DIR = prevCfg69;
                if (prevCustom69 === undefined) delete process.env.AGY_WALLPAPERS_DIR;
                else process.env.AGY_WALLPAPERS_DIR = prevCustom69;
                paths69.invalidatePathsCaches();
                delete require.cache[msPath69];
                fs.rmSync(tmp69, { recursive: true, force: true });
            }

            const tmSrc69 = fs.readFileSync(path.join(ROOT, "customization/agy/services/tabManager.js"), "utf8");
            const rtSrc69 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/themeRuntime.js"), "utf8");
            const lsSrc69 = fs.readFileSync(path.join(ROOT, "customization/agy/host/lsPool.js"), "utf8");
            const wi69 = require(path.join(ROOT, "customization/agy/services/winIsolation.js"));
            const bs69 = require(path.join(ROOT, "customization/agy/core/bootstrap.js"));
            const pf69 = require(path.join(ROOT, "customization/agy/services/proxyForwarding.js"));
            assert(!lsSrc69.includes("hasWindowsProxyStartupHint") && !lsSrc69.includes("await sleep(350)"), "lsPool.js must NOT block cold LS startup with 350+500ms proxy retry sleeps");
            assert(!tmSrc69.includes("waitDomBehindSplash ? 4500") && !tmSrc69.includes("_curtainShowingSplash ? 5200"), "tabManager.js must not hold splash curtain for 4.5-5.2s");
            assert(rtSrc69.includes("hasInteractiveAuthOrIdeDom()") && rtSrc69.includes("isDomReadyNow"), "themeRuntime.js waitDomIfRequested must accept interactive Auth/Login DOM as ready");
            const runnerSrc69 = wi69.buildRunnerScriptContent();
            assert(runnerSrc69.includes("AgyJobHelper.v1.dll") && runnerSrc69.includes("-OutputAssembly"), "winIsolation runner must cache precompiled AgyJobHelper DLL to avoid cold csc.exe compiles");
            assert(runnerSrc69.includes(".agy_proxy_sync.sig") && runnerSrc69.includes("if ($proxyRegSynced)"), "winIsolation runner must skip redundant proxy reg add and 120ms sleep unless proxy registry changed");

            // Verify resolveExternalProxy runs agLs and regSettings concurrently and caps PAC fallback timeout
            pf69.resetProxyCache();
            let pacOpts69 = null;
            let regStartedBeforeAgLsSettled69 = false;
            let releaseAgLs69 = null;
            const agLsPending69 = new Promise((r) => { releaseAgLs69 = r; });
            const parallelProxy69 = await pf69.resolveExternalProxy({
                force: true,
                env: {},
                readAgLsProxy: () => agLsPending69,
                readSettings: () => {
                    regStartedBeforeAgLsSettled69 = true;
                    releaseAgLs69(null);
                    return { enabled: true, server: "127.0.0.1:10809" };
                },
                resolveSystemProxy: async (_u, o) => { pacOpts69 = o; return []; },
                probe: async () => true,
            });
            assert.strictEqual(regStartedBeforeAgLsSettled69, true, "resolveExternalProxy must query readSettings concurrently with readAgLsProxy");
            assert.strictEqual(parallelProxy69?.hostPort, "127.0.0.1:10809");

            pf69.resetProxyCache();
            await pf69.resolveExternalProxy({
                force: true,
                env: {},
                readAgLsProxy: async () => null,
                readSettings: async () => ({ enabled: false, server: "" }),
                resolveSystemProxy: async (_u, o) => { pacOpts69 = o; return []; },
            });
            assert(pacOpts69 && pacOpts69.timeoutMs <= 900, `resolveExternalProxy must cap PAC resolveProxy fallback timeout (got ${pacOpts69?.timeoutMs})`);

            const wpPluginSrc69 = fs.readFileSync(path.join(ROOT, "customization/agy/plugins/wallpaperPlugin.js"), "utf8");
            const exPluginSrc69 = fs.readFileSync(path.join(ROOT, "customization/agy/plugins/extrasPlugin.js"), "utf8");
            assert(wpPluginSrc69.includes("_assembledCssCache") && wpPluginSrc69.includes("_assembledJsTailCache"), "wallpaperPlugin must cache assembled CSS and static JS tail across tabs");
            assert(exPluginSrc69.includes("_assembledExtrasTailCache"), "extrasPlugin must cache assembled static JS tail across tabs");
        }

        // [70/70] Frame-by-frame recording audit fixes: 0ms TabBar reset flash, no boot-veil luma pulse, 2x rAF on fastWarm switches, capturePage frame confirmation & background warmup
        {
            console.log("[70/70] Testing frame-by-frame recording fixes (no TabBar replay, no veil pulse, preSync paint gate, confirmCompositorFrame & bg warmup)...");
            const wpCss70 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/wallpaperLayer.css"), "utf8");
            const tmSrc70 = fs.readFileSync(path.join(ROOT, "customization/agy/services/tabManager.js"), "utf8");
            const rtSrc70 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/themeRuntime.js"), "utf8");

            // 1) wallpaperLayer.css must not fade out #agy-wallpaper-layer::after while data-agy-boot-veil="1" is active (no 6.5s/12.2s bright pulse)
            assert(wpCss70.includes('html[data-agy-boot="revealing"]:not([data-agy-reduce-motion="1"]):not([data-agy-boot-veil="1"]) #agy-wallpaper-layer::after'), "wallpaperLayer.css must guard revealing fade-out against active data-agy-boot-veil='1'");

            // 2) themeRuntime __agyPreSyncFrame waitPaint must ALWAYS run rAF even when skipVideoWait=true
            const preSyncIdx70 = rtSrc70.indexOf("window.__agyPreSyncFrame = function preSyncTabFrame");
            const preSyncSlice70 = rtSrc70.slice(preSyncIdx70, preSyncIdx70 + 2500);
            assert(!preSyncSlice70.includes('if (typeof requestAnimationFrame !== "function" || skipVideoWait)'), "__agyPreSyncFrame waitPaint must still wait for rAF when skipVideoWait=true");

            // 3) tabManager must use transparent:true on _pickerView, confirmCompositorFrame() + >=220ms occluder wait (no 72ms blackout cutoff), and unthrottle background hydration until ui-ready
            assert(tmSrc70.includes("async function confirmCompositorFrame(") && tmSrc70.includes("capturePage({ x: 0, y: 0, width: 1, height: 1 })"), "tabManager must verify real GPU frame composition via confirmCompositorFrame");
            assert(tmSrc70.includes("canTransparentPrepaintAbove") && !tmSrc70.includes("Math.min(72, Math.max(24"), "tabManager must prepaint above-occluder views transparently until GPU frame settles without 72ms cutoff");
            assert(tmSrc70.includes("_bgWarmupTimer") && tmSrc70.includes("syncViewBackgroundThrottling(wc, false)"), "tabManager must temporarily unthrottle cold background tabs during initial hydration until ui-ready");
            const pickerCtorIdx70 = tmSrc70.indexOf("// Account Picker WebContentsView");
            const pickerCtorSlice70 = tmSrc70.slice(pickerCtorIdx70, pickerCtorIdx70 + 450);
            assert(pickerCtorSlice70.includes("transparent: true"), "_pickerView must allow transparent pre-paint over active tab before switching");
        }

        // [71/71] Cold-start spinner #root veil gating, composer grace wait, background tab no-replay & poster+budget __agyPreSyncFrame
        {
            console.log("[71/71] Testing cold-start #root spinner hide, composer grace wait, background no-replay & poster preSync...");
            const wpLayerCss71 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/wallpaperLayer.css"), "utf8");
            assert(wpLayerCss71.includes('html[data-agy-boot-veil="1"] :is(#root, #app)') && wpLayerCss71.includes("opacity: 0 !important"), "wallpaperLayer.css must hide #root/#app under data-agy-boot-veil='1' so white spinner never peeks through");
            assert(wpLayerCss71.includes('html[data-agy-boot-veil="fading"] :is(#root, #app)'), "wallpaperLayer.css must crossfade #root/#app cleanly under data-agy-boot-veil='fading'");

            const runBootVm71 = async ({ initialTabVisible, initialMedia }) => {
                const timers71 = [];
                const rafQueue71 = [];
                const winEvs71 = new Map();
                const moCallbacks71 = [];
                const fetchCalls71 = [];
                let i18nRefreshCount71 = 0;
                let privacyRefreshCount71 = 0;
                let i18nDuringVeilSet = 0;
                const matchSimpleSel71 = (el, part) => {
                    const p = part.trim();
                    if (!p) return false;
                    if (p === "*") return true;
                    let rest = p;
                    const classMatches = [];
                    rest = rest.replace(/\.([A-Za-z0-9_-]+)/g, (_, cls) => { classMatches.push(cls); return ""; });
                    const attrMatches = [];
                    rest = rest.replace(/\[([^\]=]+)(?:="([^"]*)")?\]/g, (_, k, v) => { attrMatches.push([k.trim(), v]); return ""; });
                    const tagPart = rest.trim().toUpperCase();
                    if (tagPart && el.tagName !== tagPart) return false;
                    if (classMatches.length > 0) {
                        const clsSet = new Set(String(el.className || "").split(/\s+/).filter(Boolean));
                        for (const cls of classMatches) if (!clsSet.has(cls)) return false;
                    }
                    for (const [k, v] of attrMatches) {
                        const got = el.getAttribute(k);
                        if (v === undefined ? !el.hasAttribute(k) : got !== v) return false;
                    }
                    return true;
                };
                const mkEl71 = (tag, id = "", attrsObj = {}, className = "") => {
                    const ch = [];
                    const a = new Map();
                    const evs = new Map();
                    let _src = "";
                    let _poster = "";
                    const el = {
                        nodeType: 1, tagName: String(tag).toUpperCase(), id, className, dataset: {},
                        children: ch, childNodes: ch, isConnected: true, parentElement: null,
                        complete: false, naturalWidth: 0, naturalHeight: 0, readyState: 0, videoWidth: 0, paused: true,
                        style: {
                            opacity: "", display: "", visibility: "", filter: "", transform: "",
                            setProperty() {}, getPropertyValue: () => "", removeProperty() {},
                        },
                        get src() { return _src; },
                        set src(v) { _src = String(v || ""); if (_src) a.set("src", _src); else a.delete("src"); },
                        get poster() { return _poster; },
                        set poster(v) { _poster = String(v || ""); if (_poster) a.set("poster", _poster); else a.delete("poster"); },
                        play: async () => {}, pause() {}, load() {},
                        decode: () => Promise.resolve(),
                        classList: {
                            add: (...xs) => { const s = new Set(String(el.className || "").split(/\s+/).filter(Boolean)); xs.forEach((x) => s.add(x)); el.className = [...s].join(" "); },
                            remove: (...xs) => { const s = new Set(String(el.className || "").split(/\s+/).filter(Boolean)); xs.forEach((x) => s.delete(x)); el.className = [...s].join(" "); },
                            contains: (x) => String(el.className || "").split(/\s+/).includes(x),
                        },
                        setAttribute(k, v) {
                            if (k === "src") { el.src = v; return; }
                            if (k === "poster") { el.poster = v; return; }
                            a.set(k, String(v));
                            if (k.startsWith("data-")) {
                                const c = k.slice(5).replace(/-([a-z])/g, (_, l) => l.toUpperCase());
                                el.dataset[c] = String(v);
                            }
                        },
                        getAttribute(k) {
                            if (k === "src") return _src || null;
                            if (k === "poster") return _poster || null;
                            if (k.startsWith("data-")) {
                                const c = k.slice(5).replace(/-([a-z])/g, (_, l) => l.toUpperCase());
                                if (c in el.dataset) return String(el.dataset[c]);
                            }
                            return a.has(k) ? a.get(k) : null;
                        },
                        hasAttribute(k) { return k === "src" ? Boolean(_src) : (k === "poster" ? Boolean(_poster) : a.has(k)); },
                        removeAttribute(k) {
                            if (k === "src") { _src = ""; a.delete("src"); return; }
                            if (k === "poster") { _poster = ""; a.delete("poster"); return; }
                            a.delete(k);
                            if (k.startsWith("data-")) delete el.dataset[k.slice(5).replace(/-([a-z])/g, (_, l) => l.toUpperCase())];
                        },
                        appendChild(c) { if (c) { c.parentElement = el; ch.push(c); } return c; },
                        prepend(c) { if (c) { c.parentElement = el; ch.unshift(c); } },
                        append(...ns) { ns.forEach((c) => el.appendChild(c)); },
                        remove() {},
                        addEventListener(ev, fn) { if (!evs.has(ev)) evs.set(ev, []); evs.get(ev).push(fn); },
                        removeEventListener(ev, fn) { const arr = evs.get(ev); if (arr) evs.set(ev, arr.filter((x) => x !== fn)); },
                        emitEv(ev) { for (const fn of (evs.get(ev) || []).slice()) fn({ type: ev, target: el }); },
                        matches(sel) { return String(sel || "").split(",").some((s) => matchSimpleSel71(el, s)); },
                        closest(sel) { for (let c = el; c && c.nodeType === 1; c = c.parentElement) if (c.matches(sel)) return c; return null; },
                        contains(node) { for (let c = node; c; c = c.parentElement) if (c === el) return true; return false; },
                        querySelector(s) { return el.querySelectorAll(s)[0] || null; },
                        querySelectorAll(s) {
                            const out = [];
                            const parts = String(s || "").split(",").map((x) => x.trim()).filter(Boolean);
                            const walk = (n) => {
                                for (const c of n.children) {
                                    if (parts.some((p) => {
                                        if (p === "#root button" || p === "#app button") return c.tagName === "BUTTON" && c.closest("#root, #app");
                                        if (p === "#root input" || p === "#app input") return c.tagName === "INPUT" && c.closest("#root, #app");
                                        if (p.startsWith("#")) return c.id === p.slice(1);
                                        return matchSimpleSel71(c, p);
                                    })) out.push(c);
                                    walk(c);
                                }
                            };
                            walk(el);
                            return out;
                        },
                        getBoundingClientRect: () => ({ left: 0, top: 0, right: 1920, bottom: 1080, width: 1920, height: 1080 }),
                        getContext: () => ({ filter: "", setTransform() {}, clearRect() {}, beginPath() {}, arc() {}, fill() {}, stroke() {}, fillRect() {}, drawImage() {}, createRadialGradient: () => ({ addColorStop() {} }), createLinearGradient: () => ({ addColorStop() {} }), getImageData: () => ({ data: new Uint8ClampedArray(64) }) }),
                    };
                    for (const [k, v] of Object.entries(attrsObj || {})) el.setAttribute(k, v);
                    return el;
                };
                const html71 = mkEl71("html");
                const head71 = mkEl71("head");
                const body71 = mkEl71("body");
                const root71 = mkEl71("div", "root");
                html71.append(head71, body71);
                body71.appendChild(root71);
                const doc71 = {
                    documentElement: html71, head: head71, body: body71,
                    hidden: !initialTabVisible, visibilityState: initialTabVisible ? "visible" : "hidden",
                    createElement: (t) => mkEl71(t),
                    getElementById: (id) => (id === "root" ? root71 : (body71.querySelector("#" + id) || head71.querySelector("#" + id))),
                    querySelector: (s) => (s === "#root button, #root input, #app button, #app input" ? root71.querySelectorAll("button, input")[0] || null : body71.querySelector(s)),
                    querySelectorAll: (s) => body71.querySelectorAll(s),
                    addEventListener() {}, removeEventListener() {},
                };
                const CE71 = class { constructor(t, o) { this.type = t; this.detail = o?.detail; } };
                const win71 = {
                    document: doc71, innerWidth: 1920, innerHeight: 1080, devicePixelRatio: 1, CustomEvent: CE71,
                    matchMedia: () => ({ matches: false, addEventListener() {} }),
                    getComputedStyle: () => ({ overflowY: "visible", backgroundColor: "rgba(0,0,0,0)", opacity: "1", filter: "none", backdropFilter: "none", getPropertyValue: () => "" }),
                    addEventListener(ev, fn) { if (!winEvs71.has(ev)) winEvs71.set(ev, []); winEvs71.get(ev).push(fn); },
                    removeEventListener() {},
                    dispatchEvent(ev) { for (const fn of (winEvs71.get(ev.type) || []).slice()) fn(ev); },
                    requestAnimationFrame: (fn) => { rafQueue71.push(fn); return rafQueue71.length; },
                    cancelAnimationFrame() {},
                    URL: { createObjectURL: () => "blob:b71", revokeObjectURL() {} },
                    __agyI18n: { refresh: () => { i18nRefreshCount71++; return i18nRefreshCount71; } },
                    __agyPrivacy: { refresh: () => { privacyRefreshCount71++; return privacyRefreshCount71; } },
                };
                win71.window = win71;
                const sb71 = {
                    window: win71, self: win71, document: doc71, console, __AgyContrast: contrast,
                    getComputedStyle: win71.getComputedStyle,
                    Image: class { constructor() { this.src = ""; } decode() { return Promise.resolve(); } },
                    URL: win71.URL, CustomEvent: CE71, Date, performance: { now: () => 1000 },
                    localStorage: { getItem: () => null, setItem() {} },
                    requestAnimationFrame: win71.requestAnimationFrame, cancelAnimationFrame: win71.cancelAnimationFrame,
                    setTimeout: (fn, ms) => { const it = { id: timers71.length + 1, fn, ms: Number(ms) || 0, cleared: false }; timers71.push(it); return it.id; },
                    clearTimeout: (id) => { const f = timers71.find((t) => t.id === id); if (f) f.cleared = true; },
                    setInterval: () => 1, clearInterval() {},
                    fetch: async (url, opts) => {
                        let body = null;
                        try { body = opts?.body ? JSON.parse(opts.body) : null; } catch {}
                        fetchCalls71.push({ url: String(url || ""), body });
                        if (String(url).includes("/ui/ready") && body?.reason === "veil-dom-mounted") {
                            i18nDuringVeilSet = i18nRefreshCount71;
                        }
                        return { ok: true, json: async () => ({ videos: [], fonts: [] }) };
                    },
                    EventSource: class { addEventListener() {} close() {} },
                    MutationObserver: class { constructor(cb) { moCallbacks71.push(cb); } observe() {} disconnect() {} takeRecords() { return []; } },
                    ResizeObserver: class { observe() {} disconnect() {} },
                    __AGY_WP_BOOT__: {
                        port: 12371, apiToken: "tok_71", baseTheme: wp.BASE_THEME,
                        initialTabVisible,
                        initialBgMode: "wallpaper", initialWallpaperEnabled: true,
                        initialMedia,
                        initialConfig: { bgMode: "wallpaper", wallpaperEnabled: true },
                    },
                    Math, Number, String, Boolean, Array, Object, Set, Map, WeakMap, JSON, RegExp, Error, Promise, Float32Array, Uint8ClampedArray, Uint8Array, parseInt, parseFloat, isFinite, isNaN, encodeURIComponent,
                };
                sb71.globalThis = sb71;
                const bundle71 = [
                    fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/browserHoleChrome.js"), "utf8"),
                    fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/surfaceTagger.js"), "utf8"),
                    fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/themeRuntime.js"), "utf8"),
                ].join("\n");
                vm.runInNewContext(`(() => {\n${bundle71}\n})();`, sb71, { filename: "themeRuntime.71.test.js" });
                const flushRaf = (ts = 1016) => { for (const fn of rafQueue71.splice(0, rafQueue71.length)) fn(ts); };
                return { win71, doc71, html71, root71, timers71, rafQueue71, moCallbacks71, fetchCalls71, mkEl71, flushRaf, getCounts: () => ({ i18n: i18nRefreshCount71, privacy: privacyRefreshCount71, i18nDuringVeilSet }) };
            };

            // (a) Foreground cold start: hold veil over bare spinner AND partial titlebar+sidebar until composer/mainBody arrives, flushing i18n/privacy before reveal
            const vmA = await runBootVm71({
                initialTabVisible: true,
                initialMedia: { id: "img71", index: 0, kind: "image", src: "http://127.0.0.1:12371/stream/0?t=tok_71" },
            });
            const gateTimerA = vmA.timers71.find((t) => !t.cleared && t.ms === 1600);
            assert(gateTimerA, "Foreground VM must arm 1600ms boot gate timeout");
            gateTimerA.fn();
            const timeoutReadyA = vmA.fetchCalls71.find((c) => c.url.includes("/ui/ready") && c.body?.reason === "timeout-fallback");
            assert(timeoutReadyA && timeoutReadyA.body.domReady === false, "1600ms timeout-fallback on bare spinner must report domReady: false");
            vmA.win71.dispatchEvent(new vmA.win71.CustomEvent("agy-reveal", { detail: { cold: true, reason: "tab-show" } }));
            vmA.flushRaf(1032);
            vmA.flushRaf(1048);
            assert.strictEqual(vmA.html71.dataset.agyBootVeil, "1", "Cold reveal on bare spinner must arm data-agy-boot-veil='1'");

            const titlebar71 = vmA.mkEl71("div", "", { "data-testid": "title-menu-bar" });
            const sidebar71 = vmA.mkEl71("div", "", { "aria-label": "Sidebar" });
            vmA.root71.append(titlebar71, sidebar71);
            for (const cb of vmA.moCallbacks71) cb([{ type: "childList", target: vmA.root71, addedNodes: [titlebar71, sidebar71] }]);
            assert.strictEqual(vmA.html71.dataset.agyBootVeil, "1", "Must hold data-agy-boot-veil='1' after Titlebar/Sidebar mount until composer/mainBody appears or partial grace fires");
            const partialVeilTimerA = vmA.timers71.find((t) => !t.cleared && (t.ms === 140 || t.ms === 150));
            assert(partialVeilTimerA, "Partial Titlebar/Sidebar mount must schedule 140-150ms composer grace timer");

            const composer71 = vmA.mkEl71("div", "", {}, "surface-composer");
            vmA.root71.appendChild(composer71);
            for (const cb of vmA.moCallbacks71) cb([{ type: "childList", target: vmA.root71, addedNodes: [composer71] }]);
            assert.strictEqual(vmA.html71.dataset.agyBootVeil, "fading", "Mounting .surface-composer must transition boot veil '1' -> 'fading'");
            const veilMountedReq = vmA.fetchCalls71.find((c) => c.url.includes("/ui/ready") && c.body?.reason === "veil-dom-mounted");
            assert(veilMountedReq && veilMountedReq.body.domReady === true, "Releasing boot veil must emit /ui/ready with reason='veil-dom-mounted' and domReady: true");
            assert(vmA.getCounts().i18nDuringVeilSet >= 1 && vmA.getCounts().privacy >= 1, "i18n and privacy refreshes must execute synchronously BEFORE boot veil fades out");
            const fadeCleanupTimerA = vmA.timers71.find((t) => !t.cleared && t.ms === 290);
            assert(fadeCleanupTimerA, "Boot veil release must schedule 290ms cleanup timer");
            fadeCleanupTimerA.fn();
            assert.strictEqual(vmA.html71.dataset.agyBootVeil, undefined, "290ms fade cleanup must clear data-agy-boot-veil");

            // (b) Background tab (initialTabVisible=false, video + posterUrl): NO replay dip on tab-show, synchronous posterUrl + <=55ms cap + i18n flush in __agyPreSyncFrame
            const vmB = await runBootVm71({
                initialTabVisible: false,
                initialMedia: { id: "vid71", index: 0, kind: "video", src: "http://127.0.0.1:12371/stream/0?t=tok_71", posterUrl: "http://127.0.0.1:12371/poster71.jpg" },
            });
            const gateTimerB = vmB.timers71.find((t) => !t.cleared && t.ms === 1600);
            if (gateTimerB) gateTimerB.fn();
            const bgSb71 = vmB.mkEl71("div", "", { "aria-label": "Sidebar" });
            const bgComp71 = vmB.mkEl71("div", "", {}, "surface-composer");
            vmB.root71.append(bgSb71, bgComp71);
            for (const cb of vmB.moCallbacks71) cb([{ type: "childList", target: vmB.root71, addedNodes: [bgSb71, bgComp71] }]);
            assert.strictEqual(vmB.html71.dataset.agyBoot, "ready");
            vmB.win71.dispatchEvent(new vmB.win71.CustomEvent("agy-reveal", { detail: { cold: false, reason: "tab-show" } }));
            assert.strictEqual(vmB.html71.dataset.agyBoot, "ready", "Background tab hydrated before first view must NOT replay agyBoot='revealing' (no 500ms opacity dip on switch)");

            const preSyncBeforeCounts = vmB.getCounts();
            const preTimersBefore = vmB.timers71.length;
            const bgVid71 = vmB.doc71.querySelector("video") || vmB.doc71.body.querySelector("video");
            assert(bgVid71, "Background wallpaper layer must have <video> element");
            let preSyncDone = false;
            const preSyncPromise = vmB.win71.__agyPreSyncFrame(220, { reason: "tab-show", restoreMedia: true }).then((ok) => { preSyncDone = ok; return ok; });
            assert(bgVid71.src.includes("/stream/0"), "restoreMedia in __agyPreSyncFrame must restore deferred video src");
            assert.strictEqual(bgVid71.poster, "http://127.0.0.1:12371/poster71.jpg", "Restoring deferred video must attach INITIAL_MEDIA.posterUrl synchronously for zero black frame");
            const addedTimersB = vmB.timers71.slice(preTimersBefore).filter((t) => !t.cleared);
            const videoWaitTimerB = addedTimersB.find((t) => t.ms >= 40 && t.ms <= 100);
            assert(videoWaitTimerB && videoWaitTimerB.ms <= 60, `With posterUrl fallback, __agyPreSyncFrame video wait must be capped <= 60ms (got ${videoWaitTimerB?.ms}ms)`);
            videoWaitTimerB.fn();
            for (let m = 0; m < 6; m++) await Promise.resolve();
            vmB.flushRaf(1200);
            vmB.flushRaf(1216);
            await preSyncPromise;
            assert.strictEqual(preSyncDone, true, "With posterUrl fallback, __agyPreSyncFrame must settle on the 55ms video cap + 2 rAFs without waiting for the 220ms outer deadline");
            assert(vmB.getCounts().i18n > preSyncBeforeCounts.i18n && vmB.getCounts().privacy > preSyncBeforeCounts.privacy, "__agyPreSyncFrame waitPaint must synchronously flush i18n and privacy before returning frame ready");
            bgVid71.emitEv("playing");
            assert.strictEqual(bgVid71.poster, "", "Once restored background video starts playing, poster must be stripped cleanly");
        }

        // [72/72] Recording #6 fixes: client /poster/cache (0 ffmpeg dependency), sceneImg video poster backdrop, data-agy-prepaint-wait & instant bg Sidebar veil release
        {
            console.log("[72/72] Testing client /poster/cache endpoint, sceneImg video poster backdrop, prepaint-wait guard & instant bg Sidebar veil release...");
            const os72 = require("os");
            const wpCss72 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/wallpaperLayer.css"), "utf8");
            assert(wpCss72.includes('html[data-agy-prepaint-wait="1"] #agy-wallpaper-layer') && wpCss72.includes("background: transparent !important"), "wallpaperLayer.css must keep #agy-wallpaper-layer transparent during data-agy-prepaint-wait='1'");
            assert(wpCss72.includes('html[data-agy-prepaint-wait="1"] :is(#root, #app)') && wpCss72.includes("opacity: 0 !important"), "wallpaperLayer.css must hide #root/#app during data-agy-prepaint-wait='1' to prevent double-exposure over outgoing tab");
            assert(wpCss72.includes('#agy-wallpaper-layer img.agy-scene-bg[data-agy-video-poster="1"]') && wpCss72.includes("transition: none !important"), "sceneImg video poster backdrop must disable opacity transition flicker");

            // 1) Client poster cache endpoint (saveClientVideoPosterCache + handlePosterCacheRoute + handleListRoute posterCached + SSE video-poster-ready)
            const tmpWp72 = fs.mkdtempSync(path.join(os72.tmpdir(), "agy-poster-cache-72-"));
            const vidFile72 = path.join(tmpWp72, "bg72.mp4");
            fs.writeFileSync(vidFile72, Buffer.alloc(4096, 0x11));
            const wpPath72 = require.resolve(path.join(ROOT, "customization/agy/plugins/wallpaperPlugin.js"));
            const msPath72 = require.resolve(path.join(ROOT, "customization/agy/services/mediaScanner.js"));
            const prevLoad72 = Module._load;
            const fakeItems72 = [{ index: 0, id: "vid_72", name: "bg72.mp4", folder: "", source: "custom", kind: "video", filePath: vidFile72, offset: 0, size: 4096, duration: 10, width: 1920, height: 1080 }];
            Module._load = function (request, parent, isMain) {
                if (request === "../services/mediaScanner" || request === "./mediaScanner") {
                    const realMs = prevLoad72.call(this, request, parent, isMain);
                    return {
                        ...realMs,
                        scanWallpapers: () => fakeItems72,
                        getActiveProfile: () => "default",
                        getCustomWallpaperDir: () => tmpWp72,
                        getUserDataDir: () => tmpWp72,
                        readAppearanceConfig: () => ({}),
                        sanitizeAppearanceConfig: (c) => c || {},
                    };
                }
                return prevLoad72.call(this, request, parent, isMain);
            };
            delete require.cache[msPath72];
            delete require.cache[wpPath72];
            try {
                const wp72 = require(wpPath72);
                const sse72 = [];
                const badMagicRes = wp72.saveClientVideoPosterCache("vid_72", "data:image/jpeg;base64," + Buffer.alloc(1500, 0x00).toString("base64"));
                assert.strictEqual(badMagicRes.ok, false, "saveClientVideoPosterCache must reject non-JPEG bytes");
                const fakeJpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2048, 0x55)]);
                const okSave = wp72.saveClientVideoPosterCache("vid_72", "data:image/jpeg;base64," + fakeJpg.toString("base64"), (ev, d) => sse72.push({ ev, d }));
                assert.strictEqual(okSave.ok, true);
                assert.strictEqual(okSave.cached, true);
                assert.strictEqual(sse72[0]?.ev, "video-poster-ready");
                assert.strictEqual(sse72[0]?.d?.id, "vid_72");
                assert(Boolean(wp72.getExistingVideoPosterPath(fakeItems72[0])), "Saved client poster must immediately resolve via getExistingVideoPosterPath without ffmpeg");
                let listJson72 = "";
                wp72.handleListRoute({
                    reqUrl: new URL("http://127.0.0.1:12372/list"),
                    res: { writeHead() {}, end(s) { listJson72 = String(s || ""); } },
                });
                const parsedList72 = JSON.parse(listJson72);
                assert.strictEqual(parsedList72.videos[0].posterCached, true, "/list must report posterCached:true once client poster is cached");
            } finally {
                Module._load = prevLoad72;
                delete require.cache[wpPath72];
                delete require.cache[msPath72];
                fs.rmSync(tmpWp72, { recursive: true, force: true });
            }

            // 2) Runtime VM checks: foreground poster upload + background poster backdrop + un-cached prepaint wait + bg Sidebar instant veil release
            const runPosterVm72 = async ({ initialTabVisible, initialMedia, noPoster = false }) => {
                const timers72 = [];
                const rafQ72 = [];
                const fetchCalls72 = [];
                const moCbs72 = [];
                const mkEl72 = (tag, id = "", attrsObj = {}) => {
                    const ch = [];
                    const a = new Map();
                    const evs = new Map();
                    let _src = "";
                    let _poster = "";
                    const el = {
                        nodeType: 1, tagName: String(tag).toUpperCase(), id, className: "", dataset: {},
                        children: ch, childNodes: ch, isConnected: true, parentElement: null,
                        complete: false, naturalWidth: 0, naturalHeight: 0, readyState: 0, videoWidth: 1920, videoHeight: 1080, paused: true, duration: 10, currentTime: 1,
                        style: {
                            opacity: "", display: "", visibility: "", filter: "", transform: "", willChange: "",
                            setProperty() {}, getPropertyValue: () => "", removeProperty() {},
                        },
                        get src() { return _src; },
                        set src(v) { _src = String(v || ""); if (_src) a.set("src", _src); else a.delete("src"); },
                        get currentSrc() { return _src; },
                        get poster() { return _poster; },
                        set poster(v) { _poster = String(v || ""); if (_poster) a.set("poster", _poster); else a.delete("poster"); },
                        play: async () => { el.paused = false; }, pause: () => { el.paused = true; }, load() {},
                        decode: () => Promise.resolve(),
                        getContext: () => ({ drawImage() {}, clearRect() {}, setTransform() {}, fillRect() {}, beginPath() {}, arc() {}, fill() {}, stroke() {}, moveTo() {}, lineTo() {}, createRadialGradient: () => ({ addColorStop() {} }), createLinearGradient: () => ({ addColorStop() {} }), getImageData: () => ({ data: new Uint8ClampedArray(64) }) }),
                        toDataURL: () => "data:image/jpeg;base64," + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(1200, 0xaa)]).toString("base64"),
                        attachShadow: () => mkEl72("shadow"),
                        classList: { add() {}, remove() {}, contains: () => false, toggle() {} },
                        setAttribute(k, v) {
                            if (k === "src") { el.src = v; return; }
                            if (k === "poster") { el.poster = v; return; }
                            a.set(k, String(v));
                            if (k.startsWith("data-")) el.dataset[k.slice(5).replace(/-([a-z])/g, (_, l) => l.toUpperCase())] = String(v);
                        },
                        getAttribute(k) {
                            if (k === "src") return _src || null;
                            if (k === "poster") return _poster || null;
                            if (k.startsWith("data-")) {
                                const c = k.slice(5).replace(/-([a-z])/g, (_, l) => l.toUpperCase());
                                if (c in el.dataset) return String(el.dataset[c]);
                            }
                            return a.has(k) ? a.get(k) : null;
                        },
                        hasAttribute(k) { return k === "src" ? Boolean(_src) : (k === "poster" ? Boolean(_poster) : a.has(k)); },
                        removeAttribute(k) {
                            if (k === "src") { _src = ""; a.delete("src"); return; }
                            if (k === "poster") { _poster = ""; a.delete("poster"); return; }
                            a.delete(k);
                            if (k.startsWith("data-")) delete el.dataset[k.slice(5).replace(/-([a-z])/g, (_, l) => l.toUpperCase())];
                        },
                        appendChild(c) { if (c) { c.parentElement = el; ch.push(c); } return c; },
                        prepend(c) { if (c) { c.parentElement = el; ch.unshift(c); } },
                        append(...ns) { ns.forEach((c) => el.appendChild(c)); },
                        remove() {},
                        addEventListener(ev, fn) { if (!evs.has(ev)) evs.set(ev, []); evs.get(ev).push(fn); },
                        removeEventListener() {},
                        emitEv(ev) { for (const fn of (evs.get(ev) || []).slice()) fn({ type: ev, target: el }); },
                        matches(sel) {
                            return String(sel || "").split(",").some((part) => {
                                const p = part.trim();
                                const m = p.match(/^\[([^\]=]+)="([^"]*)"\]$/);
                                if (m) return el.getAttribute(m[1]) === m[2];
                                if (p.startsWith("#")) return el.id === p.slice(1);
                                return p.toUpperCase() === el.tagName;
                            });
                        },
                        closest(sel) { for (let c = el; c && c.nodeType === 1; c = c.parentElement) if (c.matches(sel)) return c; return null; },
                        contains(node) { for (let c = node; c; c = c.parentElement) if (c === el) return true; return false; },
                        querySelector(s) { return el.querySelectorAll(s)[0] || null; },
                        querySelectorAll(s) {
                            const out = [];
                            const walk = (n) => {
                                for (const c of n.children) {
                                    if (c.matches(s)) out.push(c);
                                    walk(c);
                                }
                            };
                            walk(el);
                            return out;
                        },
                        getBoundingClientRect: () => ({ left: 0, top: 0, right: 1920, bottom: 1080, width: 1920, height: 1080 }),
                    };
                    for (const [k, v] of Object.entries(attrsObj || {})) el.setAttribute(k, v);
                    return el;
                };
                const html72 = mkEl72("html");
                const head72 = mkEl72("head");
                const body72 = mkEl72("body");
                const root72 = mkEl72("div", "root");
                html72.append(head72, body72);
                body72.appendChild(root72);
                const doc72 = {
                    documentElement: html72, head: head72, body: body72,
                    hidden: !initialTabVisible, visibilityState: initialTabVisible ? "visible" : "hidden",
                    createElement: (t) => mkEl72(t),
                    getElementById: (id) => (id === "root" ? root72 : (body72.querySelector("#" + id) || head72.querySelector("#" + id))),
                    querySelector: (s) => (s === "#root button, #root input, #app button, #app input" ? null : body72.querySelector(s)),
                    querySelectorAll: (s) => body72.querySelectorAll(s),
                    addEventListener() {}, removeEventListener() {},
                };
                const CE72 = class { constructor(t, o) { this.type = t; this.detail = o?.detail; } };
                const winEvs72 = new Map();
                const win72 = {
                    document: doc72, innerWidth: 1920, innerHeight: 1080, devicePixelRatio: 1, CustomEvent: CE72,
                    matchMedia: () => ({ matches: false, addEventListener() {} }),
                    getComputedStyle: () => ({ overflowY: "visible", backgroundColor: "rgba(0,0,0,0)", opacity: "1", filter: "none", backdropFilter: "none", getPropertyValue: () => "" }),
                    addEventListener(ev, fn) { if (!winEvs72.has(ev)) winEvs72.set(ev, []); winEvs72.get(ev).push(fn); },
                    removeEventListener() {},
                    dispatchEvent(ev) { for (const fn of (winEvs72.get(ev.type) || []).slice()) fn(ev); },
                    requestAnimationFrame: (fn) => { rafQ72.push(fn); return rafQ72.length; },
                    cancelAnimationFrame() {},
                    URL: { createObjectURL: () => "blob:b72", revokeObjectURL() {} },
                };
                win72.window = win72;
                const sb72 = {
                    window: win72, self: win72, document: doc72, console, __AgyContrast: contrast,
                    getComputedStyle: win72.getComputedStyle,
                    Image: class { constructor() { this.src = ""; } decode() { return Promise.resolve(); } },
                    URL: win72.URL, CustomEvent: CE72, Date, performance: { now: () => 1000 },
                    localStorage: { getItem: () => null, setItem() {} },
                    requestAnimationFrame: win72.requestAnimationFrame, cancelAnimationFrame: win72.cancelAnimationFrame,
                    setTimeout: (fn, ms) => { const it = { id: timers72.length + 1, fn, ms: Number(ms) || 0, cleared: false }; timers72.push(it); return it.id; },
                    clearTimeout: (id) => { const f = timers72.find((t) => t.id === id); if (f) f.cleared = true; },
                    setInterval: () => 1, clearInterval() {},
                    fetch: async (u, o) => { fetchCalls72.push({ url: String(u || ""), method: o?.method || "GET", body: o?.body }); return { ok: true, json: async () => ({ videos: [], fonts: [] }) }; },
                    EventSource: class { addEventListener() {} close() {} },
                    MutationObserver: class { constructor(cb) { moCbs72.push(cb); } observe() {} disconnect() {} takeRecords() { return []; } },
                    ResizeObserver: class { observe() {} disconnect() {} },
                    __AGY_WP_BOOT__: {
                        port: 12372, apiToken: "tok_72", baseTheme: wp.BASE_THEME,
                        initialTabVisible, initialBgMode: "wallpaper", initialWallpaperEnabled: true,
                        initialMedia: noPoster ? { id: "vid72", index: 0, kind: "video", src: "http://127.0.0.1:12372/stream/0?t=tok_72" } : initialMedia,
                        initialConfig: { bgMode: "wallpaper", wallpaperEnabled: true },
                    },
                    Math, Number, String, Boolean, Array, Object, Set, Map, WeakMap, JSON, RegExp, Error, Promise, Float32Array, Uint8ClampedArray, Uint8Array, parseInt, parseFloat, isFinite, isNaN, encodeURIComponent,
                };
                sb72.globalThis = sb72;
                const bundle72 = [
                    fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/browserHoleChrome.js"), "utf8"),
                    fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/surfaceTagger.js"), "utf8"),
                    fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/themeRuntime.js"), "utf8"),
                    fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/settingsModal.js"), "utf8"),
                ].join("\n");
                vm.runInNewContext(`(() => {\n${bundle72}\n})();`, sb72, { filename: "poster72.test.js" });
                const flushRaf = (ts = 1016) => { for (const fn of rafQ72.splice(0, rafQ72.length)) fn(ts); };
                return { win72, doc72, html72, root72, timers72, rafQ72, fetchCalls72, moCbs72, mkEl72, flushRaf };
            };

            // (a) Foreground video without posterUrl uploads client frame poster after playing
            const fgVm72 = await runPosterVm72({ initialTabVisible: true, noPoster: true });
            const fgVid72 = fgVm72.doc72.body.querySelector("video");
            fgVid72.readyState = 3;
            fgVid72.paused = false;
            fgVid72.emitEv("playing");
            const upTimer72 = fgVm72.timers72.find((t) => !t.cleared && t.ms === 450);
            assert(upTimer72, "Foreground video without cached poster must schedule 450ms idle client poster capture");
            upTimer72.fn();
            const postCacheCall72 = fgVm72.fetchCalls72.find((c) => c.url.includes("/poster/cache"));
            assert(postCacheCall72 && JSON.parse(postCacheCall72.body).id === "vid72", "Idle client poster upload must POST JPEG to /poster/cache");

            // (b) Background tab with cached posterUrl pre-loads sceneImg backdrop immediately, releases veil on Sidebar mount, and swaps to video cleanly on playing
            const bgVmPoster72 = await runPosterVm72({
                initialTabVisible: false,
                initialMedia: { id: "vid72", index: 0, kind: "video", src: "http://127.0.0.1:12372/stream/0?t=tok_72", posterUrl: "http://127.0.0.1:12372/poster/0?t=tok_72" },
            });
            const bgSceneImg72 = bgVmPoster72.doc72.body.querySelector("img");
            const bgVid72 = bgVmPoster72.doc72.body.querySelector("video");
            assert.strictEqual(bgSceneImg72.getAttribute("data-agy-video-poster"), "1", "Background video tab with posterUrl must pre-arm sceneImg video poster backdrop before switch");
            assert.strictEqual(bgSceneImg72.src, "http://127.0.0.1:12372/poster/0?t=tok_72");
            assert.strictEqual(bgSceneImg72.style.opacity, "1");
            const bgGate72 = bgVmPoster72.timers72.find((t) => !t.cleared && t.ms === 1600);
            bgGate72.fn();
            assert.strictEqual(bgVmPoster72.html72.dataset.agyBootVeil, "1");
            const bgSb72 = bgVmPoster72.mkEl72("div", "", { "aria-label": "Sidebar" });
            bgVmPoster72.root72.appendChild(bgSb72);
            for (const cb of bgVmPoster72.moCbs72) cb([{ type: "childList", target: bgVmPoster72.root72, addedNodes: [bgSb72] }]);
            assert.strictEqual(bgVmPoster72.html72.dataset.agyBootVeil, undefined, "Background tab with Sidebar mounted must release boot veil immediately without 150ms stall");

            // Simulate decoded poster image -> __agyPreSyncFrame skips wait & skips prepaintWait cleanly
            bgSceneImg72.complete = true;
            bgSceneImg72.naturalWidth = 1920;
            bgVmPoster72.win72.__agyPreSyncFrame({ fromTabSwitch: true });
            assert.strictEqual(bgVmPoster72.html72.dataset.agyPrepaintWait, undefined, "With decoded sceneImg poster, __agyPreSyncFrame must NOT set agyPrepaintWait");
            bgVid72.readyState = 3;
            bgVid72.emitEv("playing");
            bgVmPoster72.flushRaf(1032);
            assert.strictEqual(bgSceneImg72.getAttribute("data-agy-video-poster"), null, "Once live video starts playing + 1 rAF, sceneImg video poster backdrop must clear");
            assert.strictEqual(bgSceneImg72.style.display, "none");

            // (c) Hidden 3500ms detach mirrors framePoster onto sceneImg too so warm tab return >3.5s has zero double-exposure
            bgVmPoster72.timers72.length = 0;
            bgVid72.src = "http://127.0.0.1:12372/stream/0?t=tok_72";
            bgVid72.paused = false;
            bgVmPoster72.win72.dispatchEvent(new bgVmPoster72.win72.CustomEvent("agy-tab-visibility", { detail: { visible: false } }));
            const det72 = bgVmPoster72.timers72.find((t) => !t.cleared && t.ms === 3500);
            assert(det72, "3500ms hidden detach must still be scheduled");
            det72.fn();
            assert.strictEqual(bgSceneImg72.getAttribute("data-agy-video-poster"), "1", "3500ms hidden detach must mirror captured framePoster onto sceneImg");
            assert.strictEqual(bgSceneImg72.style.opacity, "1");

            // (d) Uncached background video without poster sets data-agy-prepaint-wait='1' up to 210ms then clears cleanly
            const bgVmNoPoster72 = await runPosterVm72({ initialTabVisible: false, noPoster: true });
            let preNoPosterDone = false;
            const pNoPoster = bgVmNoPoster72.win72.__agyPreSyncFrame({ fromTabSwitch: true }).then(() => { preNoPosterDone = true; });
            assert.strictEqual(bgVmNoPoster72.html72.dataset.agyPrepaintWait, "1", "Uncached background video during tab switch must set data-agy-prepaint-wait='1' until media paints");
            const uncachedWaitTimer = bgVmNoPoster72.timers72.find((t) => !t.cleared && t.ms === 210);
            assert(uncachedWaitTimer, "Uncached background video without poster must hold prepaint wait up to 210ms");
            uncachedWaitTimer.fn();
            for (let m = 0; m < 6; m++) await Promise.resolve();
            bgVmNoPoster72.flushRaf(1200);
            bgVmNoPoster72.flushRaf(1216);
            await pNoPoster;
            assert.strictEqual(preNoPosterDone, true);
            assert.strictEqual(bgVmNoPoster72.html72.dataset.agyPrepaintWait, undefined, "data-agy-prepaint-wait must clear cleanly before preSync finishes");
        }

        // [73/73] Recording #7/#8 regressions: zero Backdrop Roots on #root/#app/Sidebar/Composer during reveals & tab-enter,
        // immediate poster-parity snow & depth particles before bgVideo readyState>=2, sceneImg/bgVideo transform parity & skipPrepaintWait
        {
            console.log("[73/73] Testing Backdrop Root elimination, immediate poster snow/particles, parallax parity & skipPrepaintWait...");
            const wpCss73 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/wallpaperLayer.css"), "utf8");
            const ideCss73 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/ideSurfaces.css"), "utf8");
            const rtSrc73 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/themeRuntime.js"), "utf8");
            const tmSrc73 = fs.readFileSync(path.join(ROOT, "customization/agy/services/tabManager.js"), "utf8");
            const wp73 = require(path.join(ROOT, "customization/agy/plugins/wallpaperPlugin.js"));
            const contrast73 = require(path.join(ROOT, "customization/agy/core/colorContrast.js"));

            // 1) CSS Backdrop Root invariants: #root, #app, [data-main-content-body], [aria-label="Sidebar"], and .surface-composer must NOT get opacity/will-change/animation wrappers
            const veilFadeRule73 = wpCss73.match(/html\[data-agy-boot-veil="fading"\][^\{]*:is\(#root,\s*#app\)\s*\{([^\}]*)\}/);
            assert(veilFadeRule73 && !/animation\s*:\s*agyBootFadeIn/.test(veilFadeRule73[1]) && veilFadeRule73[1].includes("will-change: auto"), "wallpaperLayer.css must not turn #root/#app into an opacity/will-change Backdrop Root during reveal");
            assert(!/:is\(#root,\s*#app[^)]*\)[^\{]*\{[^}]*agyBootFadeIn/.test(wpCss73), "wallpaperLayer.css must not animate agyBootFadeIn on #root/#app");
            assert(!/html\[data-agy-boot="revealing"\][^\n]*\[aria-label="Sidebar"\]\s*\{/.test(ideCss73), "ideSurfaces.css must animate [aria-label='Sidebar'] > * rather than the glass Sidebar container itself");
            assert(!/html\[data-agy-boot="revealing"\][^\n]*\[data-main-content-body\]\s*\{/.test(ideCss73), "ideSurfaces.css must not animate [data-main-content-body] (Backdrop Root ancestor of .surface-composer)");
            assert(!/html\[data-agy-boot="revealing"\][^\n]*\.surface-composer\s*\{/.test(ideCss73), "ideSurfaces.css must animate .surface-composer > * rather than .surface-composer itself");
            assert(!/html\[data-agy-tab-enter="1"\][^\n]*\[data-main-content-body\]\s*\{/.test(ideCss73), "ideSurfaces.css agyUiTabSettle must not animate [data-main-content-body] directly");
            assert(tmSrc73.includes("skipPrepaintWait: Boolean(isBehindOccluder)") && tmSrc73.includes("forwardTabBarParallaxNorm"), "tabManager.js must pass skipPrepaintWait for occluded views & expose forwardTabBarParallaxNorm");

            // 2) Real VM test: video wallpaper with decoded poster paints snow + depth particles immediately (readyState=0), keeps sceneImg===bgVideo transform parity & handles skipPrepaintWait
            let pendingDecode73 = null;
            let arcDraws73 = 0;
            const rafQueue73 = [];
            const winEvs73 = new Map();
            const mkS73 = () => {
                const p = new Map();
                return {
                    display: "", opacity: "", filter: "", transform: "", willChange: "", objectFit: "", colorScheme: "", width: "", height: "", left: "", top: "",
                    setProperty: (k, v) => p.set(k, String(v)),
                    getPropertyValue: (k) => p.get(k) || "",
                    removeProperty: (k) => p.delete(k),
                };
            };
            const mkE73 = (tag, id = "") => {
                const ch = [];
                const a = new Map();
                const evs = new Map();
                const e = {
                    nodeType: 1, tagName: String(tag).toUpperCase(), id, className: "", dataset: {}, children: ch, childNodes: ch, style: mkS73(),
                    isConnected: true, src: "", complete: false, naturalWidth: 0, naturalHeight: 0, width: 0, height: 0,
                    readyState: 0, paused: true, muted: true, volume: 0.25, playbackRate: 1, duration: 15, currentTime: 0,
                    parentElement: null,
                    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
                    setAttribute(k, v) { a.set(k, String(v)); if (k.startsWith("data-")) e.dataset[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = String(v); },
                    getAttribute(k) { return k === "src" ? (e.src || null) : (a.has(k) ? a.get(k) : null); },
                    hasAttribute(k) { return k === "src" ? Boolean(e.src) : a.has(k); },
                    removeAttribute(k) { a.delete(k); if (k === "src") e.src = ""; },
                    appendChild(c) { if (c) { c.parentElement = e; ch.push(c); } return c; },
                    prepend(c) { if (c) { c.parentElement = e; ch.unshift(c); } },
                    append(...ns) { ns.forEach((c) => e.appendChild(c)); },
                    remove() {},
                    addEventListener(ev, fn) { if (!evs.has(ev)) evs.set(ev, []); evs.get(ev).push(fn); },
                    removeEventListener() {},
                    emitEv(ev) { for (const fn of (evs.get(ev) || []).slice()) fn({ type: ev }); },
                    matches: () => false, closest: () => null, contains: () => false,
                    querySelector(s) { return s.startsWith("#") ? e.querySelectorAll(s)[0] || null : null; },
                    querySelectorAll(s) {
                        const out = [];
                        const idSel = s.startsWith("#") ? s.slice(1) : "";
                        const walk = (n) => { for (const c of n.children) { if (idSel && c.id === idSel) out.push(c); walk(c); } };
                        walk(e);
                        return out;
                    },
                    getBoundingClientRect: () => ({ left: 0, top: 0, right: 1920, bottom: 1040, width: 1920, height: 1040 }),
                    getContext: () => ({
                        filter: "", setTransform() {}, clearRect() {}, beginPath() {}, moveTo() {}, lineTo() {},
                        arc() { arcDraws73++; }, fill() {}, stroke() {}, fillRect() {}, drawImage() {},
                        createRadialGradient: () => ({ addColorStop() {} }), createLinearGradient: () => ({ addColorStop() {} }),
                    }),
                    decode() { return new Promise((r) => { pendingDecode73 = r; }); },
                    play: () => Promise.resolve(), pause() {},
                };
                return e;
            };
            const html73 = mkE73("html");
            const head73 = mkE73("head");
            const body73 = mkE73("body");
            const root73 = mkE73("div", "root");
            html73.append(head73, body73);
            body73.appendChild(root73);
            const doc73 = {
                documentElement: html73, head: head73, body: body73, hidden: false, visibilityState: "visible",
                createElement: (t) => mkE73(t),
                getElementById: (id) => (id === "root" ? root73 : (body73.querySelector("#" + id) || head73.querySelector("#" + id))),
                querySelector: () => null, querySelectorAll: () => [],
                addEventListener() {}, removeEventListener() {},
            };
            const CE73 = class { constructor(t, o) { this.type = t; this.detail = o?.detail; } };
            const win73 = {
                document: doc73, innerWidth: 1920, innerHeight: 1040, devicePixelRatio: 1, CustomEvent: CE73,
                matchMedia: () => ({ matches: false, addEventListener() {} }),
                getComputedStyle: () => ({ backgroundColor: "rgba(0,0,0,0)", opacity: "1", filter: "none", backdropFilter: "none", getPropertyValue: () => "" }),
                addEventListener(ev, fn) { if (!winEvs73.has(ev)) winEvs73.set(ev, []); winEvs73.get(ev).push(fn); },
                removeEventListener() {},
                dispatchEvent(ev) { for (const fn of (winEvs73.get(ev.type) || []).slice()) fn(ev); },
                requestAnimationFrame(fn) { rafQueue73.push(fn); return rafQueue73.length; },
                cancelAnimationFrame() {},
            };
            win73.window = win73;
            const sb73 = {
                window: win73, self: win73, document: doc73, console, __AgyContrast: contrast73,
                getComputedStyle: win73.getComputedStyle, CustomEvent: CE73, Date, performance: { now: () => 2000 },
                localStorage: { getItem: () => null, setItem() {} },
                requestAnimationFrame: win73.requestAnimationFrame, cancelAnimationFrame: win73.cancelAnimationFrame,
                setTimeout: () => 1, clearTimeout() {}, setInterval: () => 1, clearInterval() {},
                fetch: async () => ({ ok: true, json: async () => ({ videos: [], fonts: [] }) }),
                EventSource: class { addEventListener() {} close() {} },
                MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } },
                ResizeObserver: class { observe() {} disconnect() {} },
                __AGY_WP_BOOT__: {
                    port: 12373, apiToken: "tok_73", baseTheme: wp73.BASE_THEME,
                    initialTabVisible: true, initialBgMode: "wallpaper", initialWallpaperEnabled: true,
                    initialParallax: { nx: 0.45, ny: -0.35 },
                    initialMedia: { id: "vid73", index: 0, kind: "video", src: "http://127.0.0.1:12373/stream/0?t=tok_73", posterUrl: "http://127.0.0.1:12373/poster/0?t=tok_73" },
                    initialConfig: { bgMode: "wallpaper", wallpaperEnabled: true, parallaxEnabled: true, parallaxStrength: 1.0, weatherMode: "snow" },
                },
                Math, Number, String, Boolean, Array, Object, Set, Map, WeakMap, JSON, RegExp, Error, Promise, Float32Array, Uint8ClampedArray, Uint8Array, parseInt, parseFloat, isFinite, isNaN, encodeURIComponent,
            };
            sb73.globalThis = sb73;
            const bundle73 = [
                fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/browserHoleChrome.js"), "utf8"),
                fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/surfaceTagger.js"), "utf8"),
                rtSrc73,
            ].join("\n");
            vm.runInNewContext(`(() => {\n${bundle73}\n})();`, sb73, { filename: "videoAudit73.test.js" });

            const layer73 = doc73.getElementById("agy-wallpaper-layer");
            const img73 = layer73.children.find((c) => c.tagName === "IMG");
            const vid73 = layer73.children.find((c) => c.tagName === "VIDEO");
            const snap73 = win73.__agyThemeApi.getFxRuntimeSnapshot();
            assert(Math.abs(snap73.parallaxX) > 1 && Math.abs(snap73.parallaxY) > 1, "Initial parallax pose must snap on runtime boot without waiting for 4s jump");
            assert.strictEqual(img73.style.transform, vid73.style.transform, "Decoded poster sceneImg must inherit identical parallax transform as bgVideo on frame 0");
            // While poster is not yet decoded, particles stay gated; once poster decode resolves, snow & depth particles paint immediately BEFORE bgVideo readyState>=2
            img73.complete = true; img73.naturalWidth = 1920;
            img73.emitEv("load");
            arcDraws73 = 0;
            if (typeof pendingDecode73 === "function") pendingDecode73();
            for (let m = 0; m < 6; m++) await Promise.resolve();
            const batch73 = rafQueue73.splice(0, rafQueue73.length);
            for (const fn of batch73) fn(2016);
            assert(arcDraws73 > 0, "Once video poster sceneImg finishes decode(), snow and bokeh particles must paint on frame 0 without waiting for bgVideo readyState>=2");

            // Occluded skipPrepaintWait must NOT hide #root, and __agySetParallaxTarget must schedule smooth FX frame
            win73.__agyPreSyncFrame({ fromTabSwitch: true, skipPrepaintWait: true, parallax: { nx: -0.2, ny: 0.4 } });
            assert.strictEqual(html73.dataset.agyPrepaintWait, undefined, "skipPrepaintWait=true must NEVER hide #root with data-agy-prepaint-wait='1'");
            assert.strictEqual(win73.__agySyncParallaxImmediate({ nx: 0.75, ny: -0.25 }), true, "__agySyncParallaxImmediate must apply outgoing pose immediately");
            const snapImm73 = win73.__agyThemeApi.getFxRuntimeSnapshot();
            assert(snapImm73.parallaxX < 0 && snapImm73.parallaxY > 0 && img73.style.transform === vid73.style.transform, "__agySyncParallaxImmediate must update both bgVideo & poster sceneImg transforms immediately");
            win73.__agySetParallaxTarget(-0.8, -1.0);
            assert.strictEqual(win73.__agyThemeApi.getFxRuntimeSnapshot().parallaxSettled, false, "__agySetParallaxTarget must smoothly start parallax glide across TabBar");
        }
    } finally {
        Module._load = origLoad;
        if (prevWin === undefined) delete global.window;
        else global.window = prevWin;
        if (prevLs === undefined) delete global.localStorage;
        else global.localStorage = prevLs;
        if (prevDoc === undefined) delete global.document;
        else global.document = prevDoc;
        if (prevMo === undefined) delete global.MutationObserver;
        else global.MutationObserver = prevMo;
        if (prevEnvDns === undefined) delete process.env.AGY_DISABLE_AUTO_DNS_WARM;
        else process.env.AGY_DISABLE_AUTO_DNS_WARM = prevEnvDns;
    }
}

module.exports = { run };

if (require.main === module) {
    run().catch((err) => {
        console.error("TEST FAILURE:", err);
        process.exit(1);
    });
}
