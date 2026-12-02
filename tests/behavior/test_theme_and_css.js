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

        // Upgraded 3D Parallax at 200%: deep displacement (>=50px), safe overscan (>=1.08), GPU tilt CSS vars, and 42 depth particles
        drawCalls38.arc = 0;
        api38.setState({ weatherMode: "off", parallaxEnabled: true, parallaxStrength: 2.0 });
        api38.simulateParallaxPointer(1.0, -1.0);
        const snapP200 = api38.getFxRuntimeSnapshot();
        assert(snapP200.parallaxMaxShiftPx >= 50, `200% parallax shift must be expressive (>=50px, got ${snapP200.parallaxMaxShiftPx})`);
        assert(snapP200.mediaScale >= 1.08, `200% parallax must apply safe overscan >= 1.08 (got ${snapP200.mediaScale})`);
        assert(wpLayer38.style.getPropertyValue("--agy-parallax-rx").includes("deg") && wpLayer38.style.getPropertyValue("--agy-parallax-ry").includes("deg"), "3D parallax must set GPU rotateX/rotateY tilt custom properties");
        assert(drawCalls38.arc >= 40, `3D parallax must render >=40 multi-plane depth particles (got ${drawCalls38.arc})`);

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
                fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({ videos: [], fonts: [] }) }),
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
            assert(/#agy-shader-canvas\s*\{[^}]*--agy-parallax-x/.test(wpCss42), "#agy-shader-canvas must receive 3D parallax transform variables");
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
            for (const ipc of ["check_for_updates", "open_release_url", "get_profiles_overview", "sync_shared_vault_offline", "export_agy_bundle", "inspect_agy_bundle", "import_agy_bundle"]) {
                assert(libRs.includes(ipc), `lib.rs must register Tauri command ${ipc}`);
            }
            assert(patcherRs.includes("ave-maria-dev/ave-maria-antigravity-patcher/releases/latest"), "patcher.rs Update Checker must target canonical GitHub releases/latest");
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

                // Opening Settings on 'perf' tab skips wallpaper list rebuild synchronously on frame 1
                const wpItemsBeforeOpen = wpItemCreates47;
                sbEnv47.window.__agyWallpaperOpenModal("perf");
                assert.strictEqual(wpItemCreates47, wpItemsBeforeOpen, "Opening Settings on 'perf' tab must not rebuild wallpaper list synchronously on frame 1");
                // Switching to 'wallpapers' reuses cached list without recreating nodes; selecting another item also reuses existing .wp-item nodes
                const sh47 = doc47.getElementById("agy-wp-shadow-host").shadowRoot;
                sh47.querySelectorAll('.nav-item').find((b) => b.getAttribute("data-tab") === "wallpapers").click();
                const wpListEl47 = sh47.getElementById("wp-list");
                assert.strictEqual(wpListEl47.children.length, 2, "Wallpapers list must contain both items");
                assert.strictEqual(wpItemCreates47, wpItemsBeforeOpen, "Switching to wallpapers tab with unchanged list must reuse DOM items");
                wpListEl47.children[1].click();
                assert.strictEqual(wpItemCreates47, wpItemsBeforeOpen, "Selecting another wallpaper with unchanged list must reuse DOM items without recreating .wp-item nodes");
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
