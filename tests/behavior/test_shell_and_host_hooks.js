"use strict";

const assert = require("assert");
const fs = require("fs");
const http = require("http");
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
                getGeminiDirForProfile: (id) => path.join(os.tmpdir(), ".agy-test-sh-prof-" + String(id || "default")),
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
        console.log("=== Suite: Shell Views & Host Hooks ===");
        const applyHostHooks = (targetRel) => {
            const hooksManifest = JSON.parse(fs.readFileSync(path.join(ROOT, "customization/hooks/host-hooks.json"), "utf8"));
            const entry = hooksManifest.files.find((f) => f.target === targetRel);
            assert(entry, `Missing host hook spec for ${targetRel}`);
            let code = fs.readFileSync(path.join(ROOT, "customization/original_system", path.basename(targetRel)), "utf8").replace(/\r\n/g, "\n");
            for (const h of entry.hooks) {
                const parts = code.split(h.anchor);
                assert.strictEqual(parts.length - 1, h.expectedCount ?? 1, `Hook ${targetRel}:${h.id} expected ${h.expectedCount ?? 1} anchor match(es), got ${parts.length - 1}`);
                if (h.mode === "insert_after") code = parts[0] + h.anchor + h.code + parts.slice(1).join(h.anchor);
                else if (h.mode === "insert_before") code = parts[0] + h.code + h.anchor + parts.slice(1).join(h.anchor);
                else code = parts[0] + h.code + parts.slice(1).join(h.anchor);
            }
            return code;
        };
        const loadPatchedHostModule = (targetRel) => {
            const code = applyHostHooks(targetRel);
            const virtualPath = path.join(ROOT, "customization", path.basename(targetRel));
            const mod = new Module(virtualPath);
            mod.filename = virtualPath;
            mod.paths = Module._nodeModulePaths(path.join(ROOT, "customization"));
            mod._compile(code, virtualPath);
            return mod.exports;
        };
        const pathsMock = {
            getSharedConfigDir: () => os.tmpdir(),
            getActiveProfileName: () => "",
            getGeminiDirForProfile: (id) => path.join(os.tmpdir(), ".agy-test-sh-prof-" + String(id || "default")),
        };
        const pluginHost = require(path.join(ROOT, "customization/agy/core/pluginHost.js"));
        const bootstrap = require(path.join(ROOT, "customization/agy/core/bootstrap.js"));
        const mediaScanner = require(path.join(ROOT, "customization/agy/services/mediaScanner.js"));
        const accountsStore = require(path.join(ROOT, "customization/agy/services/accountsStore.js"));
        const wallpaperPlugin = require(path.join(ROOT, "customization/agy/plugins/wallpaperPlugin.js"));
        const extrasMod = require(path.join(ROOT, "customization/agy/plugins/extrasPlugin.js"));
        const accountsPlugin = require(path.join(ROOT, "customization/agy/plugins/accountsPlugin.js"));
        const mediaPlugin = require(path.join(ROOT, "customization/agy/plugins/mediaPlugin.js"));
        const i18nPlugin = require(path.join(ROOT, "customization/agy/plugins/i18nPlugin.js"));
        const shellRenderer = require(path.join(ROOT, "customization/agy/shell/shellRenderer.js"));
        mediaScanner.setPathsProvider(pathsMock);
        extrasMod.setPathsProvider(pathsMock);
        bootstrap.registerService("paths", pathsMock);
        bootstrap.registerService("readAppearanceConfig", mediaScanner.readAppearanceConfig);
        bootstrap.registerService("readExtrasConfigSync", extrasMod.readExtrasConfigSync);
        bootstrap.registerService("accountsStore", accountsStore);
        for (const p of [i18nPlugin, mediaPlugin, extrasMod, wallpaperPlugin, accountsPlugin]) {
            pluginHost.registerPlugin(p);
        }
        pluginHost.initEnabledPlugins(bootstrap);
        const wp = { ...mediaScanner, ...bootstrap, ...wallpaperPlugin };
        const wpCode = [
            "customization/agy/core/bootstrap.js",
            "customization/agy/services/mediaScanner.js",
            "customization/agy/plugins/wallpaperPlugin.js",
            "customization/agy/plugins/extrasPlugin.js",
        ].map((rel) => fs.readFileSync(path.join(ROOT, rel), "utf8")).join("\n");
        const shellDeps = {
            readAppearanceConfig: mediaScanner.readAppearanceConfig,
            readExtrasConfigSync: extrasMod.readExtrasConfigSync,
            getAccountsSnapshot: accountsStore.getAccountsSnapshot,
        };
        const shell = {
            renderTabBarHtml: (port, t, deps) => shellRenderer.renderTabBarHtml(port, t, deps || shellDeps),
            renderPickerHtml: (port, t, deps) => shellRenderer.renderPickerHtml(port, t, deps || shellDeps),
        };
        const tok = wp.getLocalServerToken();
        const MockCustomEvent = class { constructor(t, o) { this.type = t; this.detail = o?.detail; } };
        console.log("[7/23] Testing real main.js + appLifecycle.js accountStartupMode wiring & initialAccountId handling...");
        (() => {
            const mainCode = applyHostHooks("dist/main.js");
            const appLifecycleCode = fs.readFileSync(path.join(ROOT, "customization/agy/host/appLifecycle.js"), "utf8");
            const tmCode = fs.readFileSync(path.join(ROOT, "customization/agy/services/tabManager.js"), "utf8");
            assert(mainCode.includes("_agyLifecycle.bootTabbedApplication("), "hooked main.js must delegate to _agyLifecycle.bootTabbedApplication");
            assert(appLifecycleCode.includes("accountStartupMode"), "appLifecycle.js must read accountStartupMode");
            assert(appLifecycleCode.includes("primaryAccountId"), "appLifecycle.js must read primaryAccountId");
            assert(appLifecycleCode.includes("initialAccountId"), "appLifecycle.js must pass initialAccountId to createMainTabWindow");
            assert(tmCode.includes("options.initialAccountId"), "tabManager.js must support options.initialAccountId");
        })();

        const readShellAssets = () => {
            const shellDir = path.join(ROOT, "customization/agy/shell");
            return fs.readdirSync(shellDir)
                .filter((f) => /\.(?:css|html|js)$/.test(f))
                .sort()
                .map((f) => fs.readFileSync(path.join(shellDir, f), "utf8"))
                .join("\n");
        };

        {
            const shellViewsCode = readShellAssets();
            // 2. agyShellViews transitions
            assert(shellViewsCode.includes("@keyframes agyPulseGlow"), "agyPulseGlow keyframes missing in agyShellViews");
            assert(shellViewsCode.includes(".st-sq.working, .st-sq.ready"), "Status square pulse glow missing");
            assert(shellViewsCode.includes("transform: translate3d(0, -2px, 0)"), "Card hover lift GPU transform transition missing");
            assert(shellViewsCode.includes("transition: transform 0.45s cubic-bezier"), "Quota progress fill GPU transform animation missing");
            assert(shellViewsCode.includes(".btn:hover:not(:disabled)"), "Button hover transitions missing");
        }

        // 7b. Real /tabs/close option forwarding (must NOT force stopServer=true when omitted)
        {
            const closeCalls = [];
            const prevTmSvc = bootstrap.getService("tabManager");
            bootstrap.registerService("tabManager", {
                hasMainWindow: () => true,
                closeAccountTab: async (id, opts) => {
                    closeCalls.push({ id, opts });
                    return { ok: true, id };
                },
            });
            try {
                const invokeFreshClose = (payload) => new Promise((resolve) => {
                    const req = new EventEmitter();
                    req.method = "POST";
                    req.headers = { host: "127.0.0.1:12345", "content-type": "application/json", "x-agy-token": tok };
                    req.destroy = () => {};
                    const res = {
                        status: 0, headersSent: false, writableEnded: false, destroyed: false, body: "",
                        writeHead(code) { this.status = code; this.headersSent = true; },
                        end(chunk = "") { this.body += String(chunk); this.writableEnded = true; resolve(this); },
                    };
                    bootstrap.dispatchHttpRoute(new URL("http://127.0.0.1:12345/tabs/close"), req, res, { authRole: "shell" });
                    req.emit("data", Buffer.from(JSON.stringify(payload)));
                    req.emit("end");
                });
                await invokeFreshClose({ id: "acc1" });
                await invokeFreshClose({ id: "acc1", stopServer: true });
                await invokeFreshClose({ id: "acc1", stopServer: false });
                assert.strictEqual(closeCalls.length, 3, "All 3 /tabs/close calls must reach real closeAccountTab");
                assert.deepStrictEqual(closeCalls[0], { id: "acc1", opts: {} }, "Default /tabs/close must NOT force stopServer=true");
                assert.deepStrictEqual(closeCalls[1], { id: "acc1", opts: { stopServer: true } }, "Explicit stopServer=true must be forwarded");
                assert.deepStrictEqual(closeCalls[2], { id: "acc1", opts: { stopServer: false } }, "Explicit stopServer=false must be forwarded");
            } finally {
                bootstrap.registerService("tabManager", prevTmSvc);
            }
        }

        console.log("[14/16] Testing P0-1 agyShellViews inline script compilation & token injection...");
        for (const [name, html] of [
            ["tabbar", shell.renderTabBarHtml(12345, "shell_tok_777")],
            ["picker", shell.renderPickerHtml(12345, "shell_tok_777")],
        ]) {
            const match = html.match(/<script>([\s\S]*?)<\/script>/);
            assert(match && match[1], `${name} must contain inline <script>`);
            new vm.Script(match[1], { filename: `agyShellViews.${name}.js` });
            assert(match[1].includes("shell_tok_777"), `${name} must embed API token`);
            assert(match[1].includes("X-Agy-Token"), `${name} must attach X-Agy-Token header`);
            assert(!match[1].includes("fetch(BASE_URL +"), `${name} must not use raw unauthenticated fetch(BASE_URL +`);
        }

        const mainPatchedCode = applyHostHooks("dist/main.js");
        const appLifecycleCode = fs.readFileSync(path.join(ROOT, "customization/agy/host/appLifecycle.js"), "utf8");
        const hostHooksRaw = fs.readFileSync(path.join(ROOT, "customization/hooks/host-hooks.json"), "utf8");
        assert(mainPatchedCode.includes("handleSecondInstanceDeepLink") && mainPatchedCode.includes("resolveDeepLinkGetStored"), "hooked main.js must wire OAuth & deep-link handlers");
        assert(appLifecycleCode.includes("consumeOAuthInitiator"), "appLifecycle.js must consume OAuth initiator");
        assert(appLifecycleCode.includes("isAuthorizedHubMainFrameEvent"), "deep-link:get-stored must check isAuthorizedHubMainFrameEvent");
        assert(appLifecycleCode.includes("getAccountIdForWebContents"), "deep-link:get-stored must verify sender accountId");
        assert(hostHooksRaw.includes("main-handle-deep-link-oauth") && hostHooksRaw.includes("main-deep-link-get-stored"), "host-hooks.json must wire main.js OAuth and deep-link hooks");

        {
    console.log("[21/23] Testing P1-1 & P1-4 cross-profile isolation (customScheme, partition purge, paths sandbox, grantWorkspaceAccess)...");
        // 1. customScheme per-session extensionAuthorities + loopback-only check
        const prevCsLoad = Module._load;
        const defaultSession = { name: "default" };
        const sesA = { name: "acc_a" };
        const sesB = { name: "acc_b" };
        Module._load = function (request, parent, isMain) {
            if (request === "electron") {
                return { session: { defaultSession }, protocol: { registerSchemesAsPrivileged() {}, handle() {} } };
            }
            if (request === "./faviconStore") return { FAVICON_SCHEME: "agy-favicon", lookupFaviconToken: () => undefined };
            if (request === "./mcpAppViews") return { MCP_APP_VIEW_SCHEME: "agy-mcp-app", isMcpAppViewSession: () => false, installMcpAppViewAttachPolicy() {}, configureMcpAppViewGuest() {}, registerMcpAppViewIpc() {} };
            if (request === "./redirects") return { fetchWithoutFollowing: async () => new Response(), pluginResponse: (r) => r };
            return prevCsLoad.apply(this, arguments);
        };
        try {
            const cs = loadPatchedHostModule("dist/customScheme.js");

            assert.strictEqual(cs.isAllowedSidecarAuthorityUrl("http://127.0.0.1:41234"), true);
            assert.strictEqual(cs.isAllowedSidecarAuthorityUrl("https://localhost:8443"), true);
            assert.strictEqual(cs.isAllowedSidecarAuthorityUrl("https://evil.example:443"), false, "External authority URL must be rejected");
            assert.strictEqual(cs.isAllowedSidecarAuthorityUrl("file:///etc/passwd"), false, "file:// authority URL must be rejected");

            cs.setExtensionAuthoritiesForSession(sesA, {
                ext1: "http://127.0.0.1:40001",
                evil: "https://attacker.example",
            });
            cs.setExtensionAuthoritiesForSession(sesB, {
                ext1: "http://127.0.0.1:40002",
            });
            assert.strictEqual(cs.getExtensionAuthoritiesForSession(sesA).get("ext1"), "http://127.0.0.1:40001");
            assert.strictEqual(cs.getExtensionAuthoritiesForSession(sesA).has("evil"), false, "Non-loopback authority must be filtered");
            assert.strictEqual(cs.getExtensionAuthoritiesForSession(sesB).get("ext1"), "http://127.0.0.1:40002", "Session B must not overwrite Session A");
            assert.strictEqual(cs.extensionAuthorities.has("ext1"), false, "Default session must remain isolated from secondary sessions");
        } finally {
            Module._load = prevCsLoad;
        }
        }

        {
        // 4. agyShellViews esc() escapes single quotes too
        const shellCode = fs.readFileSync(path.join(ROOT, "customization/agy/shell/sharedTheme.js"), "utf8");
        assert(shellCode.includes(`.replace(/'/g, "&#39;")`), "agyShellViews esc() must escape single quotes");
        }

        {
        // 2. Shell views & wallpaperEngine privacy invariants
        const shellHtmlTab = shell.renderTabBarHtml(12345, "t");
        const shellHtmlPick = shell.renderPickerHtml(12345, "t");
        assert(shellHtmlTab.includes("safeTipTitle"), "TabBar must hide email from tab.title in privacy mode");
        assert(shellHtmlTab.includes('title.includes("@")') && /isEmailTitle\s*\?\s*"\s*tab-email"/.test(shellHtmlTab), "TabBar must tag fallback email with .tab-email");
        assert(!shellHtmlTab.includes(".tab:hover .tab-email"), "TabBar must NOT reveal email merely by hovering entire .tab");
        assert(!shellHtmlPick.includes(".card:hover .ident-email"), "Picker must NOT reveal email merely by hovering entire .card");
        assert(shellHtmlPick.includes('[data-agy-privacy-reveal="hover"] .ident-email:hover'), "Picker hover reveal must apply only directly to the hidden element");
        assert(shellHtmlPick.includes(".ident-name.is-email"), "Picker must blur fallback email in .ident-name");
        const wpThemeSrc = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/themeRuntime.js"), "utf8");
        const wpModalSrc = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/settingsModal.js"), "utf8");
        assert(wpThemeSrc.includes("const INITIAL_PRIVACY ="), "wallpaperEngine must pass synchronous INITIAL_PRIVACY to avoid flash");
        assert(wpModalSrc.includes("function formatPrimaryAccountOption(acc)"), "wallpaperEngine must mask email in Shadow DOM primary-account dropdown");
        }

        // P2-3: agyShellViews 30s interval must not clobber active rename/delete confirmation
        const shellCodeP2 = fs.readFileSync(path.join(ROOT, "customization/agy/shell/picker.js"), "utf8");
        assert(shellCodeP2.includes("if (isVisible && !editingId && !confirmDelId) render();"), "P2-3: 30s interval must skip render during rename or delete confirm");
        assert(shellCodeP2.includes('window.addEventListener("pagehide"'), "agyShellViews must close EventSource on pagehide");

        // P2-7: bootstrap port-0 guard + sequential extrasPlugin(20)->wallpaperPlugin(30) chain
        assert(wpCode.includes("Skipping UI injection: local server port unavailable"), "P2-7: waitAndInject must abort when serverPort is 0");
        assert(
            wpCode.includes("chain = chain.then(() =>") &&
            /extrasPlugin[\s\S]*priority:\s*20/.test(fs.readFileSync(path.join(ROOT, "customization/agy/plugins/extrasPlugin.js"), "utf8")) &&
            /priority:\s*30[\s\S]*buildInjectedJs/.test(fs.readFileSync(path.join(ROOT, "customization/agy/plugins/wallpaperPlugin.js"), "utf8")),
            "P2-7: wpJs (priority 30) must chain sequentially after exJs (priority 20)"
        );

        {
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
        // 7. Regression: agyShellViews (TabBar & Picker) synchronize surface layers, contrast & per-mode custom colors
        const shellMod = shell;
        const pickerHtml = shellMod.renderPickerHtml(43210, "tok_shell_sync");
        const pickerScript = pickerHtml.match(/<script>([\s\S]*?)<\/script>/)[1];
        const shDocEl = mkNode("html");
        const shHead = mkNode("head");
        const shBody = mkNode("body");
        shDocEl.append(shHead, shBody);
        const shById = new Map();
        for (const id of ["bg-video", "bg-img", "banner", "banner-text", "grid", "hdr-title", "hdr-sub", "new-label", "lbl-add", "btn-lang", "add-form"]) {
            shById.set(id, mkNode(id === "add-form" ? "form" : "div", { id }));
        }
        const shMqListeners = [];
        const shMq = { matches: true, addEventListener: (ev, fn) => { if (ev === "change") shMqListeners.push(fn); } };
        const shCfg = {
            themeMode: "system",
            uiContrast: "high",
            panelAlpha: 0.45,
            reduceBackdropBlur: true,
            darkUseCustomBg: true,
            darkCustomBgHex: "#111827",
            lightUseCustomBg: true,
            lightCustomBgHex: "#fff7ed",
            lightUseCustomText: true,
            lightCustomTextHex: "#1c1917",
        };
        const shSandbox = {
            window: {
                innerWidth: 1200,
                innerHeight: 800,
                matchMedia: () => shMq,
                addEventListener() {},
                CustomEvent: MockCustomEvent,
            },
            document: {
                documentElement: shDocEl,
                head: shHead,
                body: shBody,
                createElement: (t) => mkNode(t),
                getElementById: (id) => shById.get(id) || shDocEl.querySelector("#" + id),
                addEventListener() {},
            },
            EventSource: class { addEventListener() {} close() {} },
            fetch: (url) => {
                if (String(url).includes("/extras/config")) return Promise.resolve({ json: () => Promise.resolve({ lang: "ru" }) });
                if (String(url).includes("/config")) return Promise.resolve({ json: () => Promise.resolve(shCfg) });
                if (String(url).includes("/list")) return Promise.resolve({ json: () => Promise.resolve({ videos: [] }) });
                if (String(url).includes("/accounts/list")) return Promise.resolve({ json: () => Promise.resolve({ accounts: [] }) });
                if (String(url).includes("/fonts/list")) return Promise.resolve({ json: () => Promise.resolve({ fonts: [] }) });
                return Promise.resolve({ json: () => Promise.resolve({}) });
            },
            setTimeout: () => 1,
            clearTimeout() {},
            setInterval: () => 1,
            console,
            Math, Date, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, Promise, parseInt, parseFloat, isFinite, isNaN, encodeURIComponent,
        };
        shSandbox.window.window = shSandbox.window;
        shSandbox.window.document = shSandbox.document;
        shSandbox.globalThis = shSandbox;
        vm.runInNewContext(pickerScript, shSandbox, { filename: "agyShellViews.picker.sync.test.js" });
        await new Promise((r) => setImmediate(r));
        await new Promise((r) => setImmediate(r));
        assert.strictEqual(shDocEl.dataset.agyThemeMode, "dark");
        assert.strictEqual(shDocEl.dataset.agyContrast, "high");
        assert.strictEqual(shDocEl.dataset.agyNoBlur, "1");
        assert.strictEqual(shDocEl.style.getPropertyValue("--agy-tint-rgb"), "17, 24, 39");
        assert(shDocEl.style.getPropertyValue("--agy-surface-card").startsWith("rgba(17, 24, 39,"), "Picker must compute --agy-surface-card");
        // OS switches to light while themeMode === "system"
        shMq.matches = false;
        shMqListeners.forEach((fn) => fn({ matches: false }));
        assert.strictEqual(shDocEl.dataset.agyThemeMode, "light");
        assert.strictEqual(shDocEl.dataset.agySurface, "light");
        assert.strictEqual(shDocEl.style.getPropertyValue("--agy-tint-rgb"), "255, 247, 237", "Picker system light mode must apply lightCustomBgHex");
        assert.strictEqual(shDocEl.style.getPropertyValue("--agy-fg"), "#1c1917", "Picker system light mode must apply lightCustomTextHex");

        }


        const shellViewsSrc = fs.readFileSync(path.join(ROOT, "customization/agy/shell/picker.js"), "utf8");
        assert(shellViewsSrc.includes('class="st-sq \' + esc(st.key)'), "Picker .st-sq must include st.key class");
        assert(shellViewsSrc.includes("deferredAccountsRender"), "Picker must defer SSE accounts re-render during rename/confirm");
        assert(shellViewsSrc.includes("cancelRename"), "Picker inline rename must guard Escape against blur commit");


        // 5. Shell views recording-safe privacy rendering (mask + modifier + no whole-card hover)
        const tabRenderOut = shell.renderTabBarHtml(19000, "tok_28");
        const pickRenderOut = shell.renderPickerHtml(19000, "tok_28");
        assert(tabRenderOut.includes("formatPrivacyValue") && tabRenderOut.includes('[data-agy-privacy-reveal="modifier"][data-agy-mod-held="1"]'));
        assert(pickRenderOut.includes("formatPrivacyValue") && pickRenderOut.includes('[data-agy-privacy-style="mask"]'));


        {
            const agyShellViews = shell;
        const tabBarHtml30 = agyShellViews.renderTabBarHtml(0, "");
        assert(tabBarHtml30.includes("panelBlurPx: safeBlur"), "Shared theme script must pass clamped panelBlurPx including 0");
        }

        {
            const shell31 = shell;
        // 4. agyShellViews honors wallpaperEnabled: false & full [0, 1] panelAlpha
        const pickHtml31 = shell31.renderPickerHtml(0, "");
        assert(pickHtml31.includes('html[data-agy-plain-bg="1"]') && pickHtml31.includes("themeState.wallpaperEnabled === false"), "Picker shell view must honor plain background toggle");
        assert(!pickHtml31.includes("Math.max(0.15, Math.min(0.96, Number(cfg.panelAlpha)))"), "Shell views must not clamp panelAlpha to legacy [0.15, 0.96] dead-zone");
        const tabHtml31 = shell31.renderTabBarHtml(0, "");
        assert(tabHtml31.includes("root.dataset.agyPlainBg"), "Tab bar shell view must sync data-agy-plain-bg");
        }

        {
            const shellViews34 = shell;
        // 2. Picker Custom Scrollbar + Zero-FOUC Bootstrap + Local Avatar URLs
        const pickerHtml34 = shellViews34.renderPickerHtml(55999, "tok34");
        const tabBarHtml34 = shellViews34.renderTabBarHtml(55999, "tok34");
        assert(pickerHtml34.includes("--agy-scrollbar-thumb:"), "Picker CSS must define --agy-scrollbar-thumb");
        assert(pickerHtml34.includes("--agy-scrollbar-thumb-hover:"), "Picker CSS must define --agy-scrollbar-thumb-hover");
        assert(pickerHtml34.includes(".page::-webkit-scrollbar"), "Picker CSS must style .page::-webkit-scrollbar");
        assert(pickerHtml34.includes("scrollbar-width: thin"), "Picker CSS must set scrollbar-width: thin");
        assert(pickerHtml34.includes("setShellVar(rs, \"--agy-scrollbar-thumb\", tok.scrollbarThumb)"), "applySharedThemeVars must push --agy-scrollbar-thumb");
        assert(pickerHtml34.includes("const INITIAL_CONFIG =") && pickerHtml34.includes("hydrateTheme(INITIAL_CONFIG, INITIAL_EXTRAS);"), "Picker must synchronously hydrate initial config before first paint (Zero FOUC)");
        assert(tabBarHtml34.includes("const INITIAL_CONFIG =") && tabBarHtml34.includes("hydrateTheme(INITIAL_CONFIG, INITIAL_EXTRAS);"), "TabBar must synchronously hydrate initial config before first paint (Zero FOUC)");
        assert(pickerHtml34.includes("/accounts/avatar/") && tabBarHtml34.includes("/accounts/avatar/"), "Picker and TabBar must load avatars via /accounts/avatar/:id");
        assert(!pickerHtml34.includes("onerror="), "Picker HTML must not use inline onerror handlers (CSP compliance)");

        }

        {
            const extrasSrcPrivacy = [
                "customization/agy/plugins/extrasPlugin.js",
                "customization/agy/renderer/scripts/privacySpoiler.js",
            ].map((rel) => fs.readFileSync(path.join(ROOT, rel), "utf8")).join("\n");
            const shellSrcPrivacy = fs.readFileSync(path.join(ROOT, 'customization/agy/shell/sharedTheme.js'), 'utf8');
    // ---- displayName hiding in top tab bar + Picker (real shell helpers executed in a VM) ----
    const tabHtml = shell.renderTabBarHtml(19000, "tok_dn");
    const pickHtml = shell.renderPickerHtml(19000, "tok_dn");
    assert(tabHtml.includes("tab-private") && tabHtml.includes("isAccountTitlePrivate"), "TabBar must mark displayName titles as .tab-private");
    assert(pickHtml.includes("ident-name") && pickHtml.includes("is-private") && pickHtml.includes("isAccountTitlePrivate"), "Picker must mark displayName as .ident-name.is-private");
    for (const [label, html] of [["tabbar", tabHtml], ["picker", pickHtml]]) {
        const s = html.indexOf("const EMAIL_MASK_RE");
        const e = html.indexOf("function syncModHeld(");
        assert(s >= 0 && e > s, label + ": privacy helper block must be present");
        const theme = { privacyMode: true, privacyHideStyle: "mask", privacyHidePaths: true };
        const ctx = vm.createContext({ themeState: theme });
        const api = vm.runInContext(html.slice(s, e) + "\n({ setShellKnownDisplayNames, isAccountTitlePrivate, formatPrivacyValue, getSafePrivacyTip })", ctx);
        api.setShellKnownDisplayNames([{ displayName: "Alice Demo", email: "alice.demo@example.com" }]);
        const acc = { id: "acc1", displayName: "Alice Demo", email: "alice.demo@example.com" };
        assert.strictEqual(api.isAccountTitlePrivate(acc, "Alice Demo"), true, label + ": displayName title must be private");
        assert.strictEqual(api.isAccountTitlePrivate({ id: "x", displayName: "Alice Demo", customLabel: "Work" }, "Work"), true, label + ": renamed customLabel must also stay blurred/masked when Privacy Mode is on");
        assert.strictEqual(api.isAccountTitlePrivate({ id: "default" }, "Основной аккаунт"), false, label + ": generic fallback title stays readable");
        assert.strictEqual(api.formatPrivacyValue("Alice Demo", false, true), "A•••• D••••", label + ": mask displayName");
        assert.strictEqual(api.formatPrivacyValue("alice.demo@example.com", true, false), "a••••@••••.com", label + ": mask e-mail");
        const tip = api.getSafePrivacyTip("Alice Demo — alice.demo@example.com in C:\\Users\\Bob\\x");
        assert(!tip.includes("Alice Demo") && !tip.includes("alice.demo@example.com") && !tip.includes("Bob"), label + ": tooltips must not leak name/e-mail/path: " + tip);
        theme.privacyHideStyle = "blur";
        assert.strictEqual(api.formatPrivacyValue("Alice Demo", false, true), "Alice Demo", label + ": blur style keeps text and hides via CSS");
        assert(!api.getSafePrivacyTip("Alice Demo").includes("Alice Demo"), label + ": tooltips are masked in blur style too");
        theme.privacyMode = false;
        assert.strictEqual(api.formatPrivacyValue("Alice Demo", false, true), "Alice Demo", label + ": privacy off -> raw");
    }

        }

        // Regression test for ERR_UNSAFE_PORT blank screen:
        // real wallpaperPlugin + tabManager.waitForWallpaperServerPort must yield port > 0
        // and both /shell/tabbar and /shell/picker must serve executable inline bundles with 200 OK.
        {
            const tmMod = require(path.join(ROOT, "customization/agy/services/tabManager.js"));
            tmMod.setHostDeps({ wallpaperEngine: null });
            try {
                const livePort = await tmMod.waitForWallpaperServerPort(3000);
                assert(Number.isInteger(livePort) && livePort > 0, `Expected real shell server port > 0, got ${livePort}`);
                const wpSvc = bootstrap.getService("wallpaperPlugin");
                assert(wpSvc && typeof wpSvc.getLocalServerPort === "function", "wallpaperPlugin service must expose getLocalServerPort");
                assert.strictEqual(wpSvc.getLocalServerPort(), livePort);
                const shellTok = wpSvc.getShellServerToken();
                assert(shellTok && shellTok.length >= 16, "Shell token must be non-empty");

                const httpGet = (reqPath) => new Promise((resolve, reject) => {
                    const req = http.request({
                        host: "127.0.0.1",
                        port: livePort,
                        path: reqPath,
                        method: "GET",
                        headers: { Host: `127.0.0.1:${livePort}`, Connection: "close" },
                    }, (res) => {
                        let body = "";
                        res.setEncoding("utf8");
                        res.on("data", (c) => { body += c; });
                        res.on("end", () => resolve({ status: res.statusCode, body }));
                    });
                    req.on("error", reject);
                    req.end();
                });

                const makeShellDomSandbox = () => {
                    const els = new Map();
                    const makeEl = (id = "") => {
                        const obj = {
                            id,
                            tagName: "DIV",
                            style: { setProperty() {}, removeProperty() {}, cssText: "" },
                            dataset: {},
                            className: "",
                            classList: {
                                _s: new Set(),
                                add(...xs) { xs.forEach((x) => this._s.add(x)); },
                                remove(...xs) { xs.forEach((x) => this._s.delete(x)); },
                                toggle(x, f) { if (f === undefined ? !this._s.has(x) : f) this._s.add(x); else this._s.delete(x); },
                                contains(x) { return this._s.has(x); },
                            },
                            children: [],
                            innerHTML: "",
                            textContent: "",
                            value: "",
                            placeholder: "",
                            title: "",
                            disabled: false,
                            append(...nodes) { this.children.push(...nodes); },
                            appendChild(n) { this.children.push(n); return n; },
                            setAttribute() {},
                            getAttribute() { return ""; },
                            removeAttribute() {},
                            addEventListener() {},
                            removeEventListener() {},
                            querySelectorAll() { return []; },
                            querySelector() { return makeEl(); },
                            pause() {},
                            load() {},
                            play() { return Promise.resolve(); },
                            getBoundingClientRect() { return { left: 0, top: 0, width: 100, height: 24, right: 100, bottom: 24 }; },
                        };
                        return obj;
                    };
                    const getOrMake = (id) => {
                        if (!els.has(id)) els.set(id, makeEl(id));
                        return els.get(id);
                    };
                    const docEl = makeEl("html");
                    const bodyEl = makeEl("body");
                    const doc = {
                        documentElement: docEl,
                        head: makeEl("head"),
                        body: bodyEl,
                        hidden: false,
                        getElementById: (id) => getOrMake(id),
                        createElement: () => makeEl(),
                        querySelector: () => makeEl(),
                        querySelectorAll: () => [],
                        addEventListener() {},
                        removeEventListener() {},
                    };
                    const win = {
                        document: doc,
                        innerWidth: 1200,
                        innerHeight: 800,
                        addEventListener() {},
                        removeEventListener() {},
                        matchMedia: () => ({ matches: true, addEventListener() {} }),
                    };
                    return vm.createContext({
                        window: win,
                        globalThis: win,
                        document: doc,
                        console,
                        CustomEvent: MockCustomEvent,
                        URL,
                        URLSearchParams,
                        Map,
                        Set,
                        Array,
                        Object,
                        Math,
                        JSON,
                        Number,
                        String,
                        Boolean,
                        Promise,
                        fetch: () => Promise.resolve({ json: async () => ({}) }),
                        EventSource: function () { return { addEventListener() {}, close() {} }; },
                        setTimeout: () => 0,
                        clearTimeout: () => {},
                        setInterval: () => 0,
                        clearInterval: () => {},
                    });
                };

                for (const route of [`/shell/tabbar?t=${encodeURIComponent(shellTok)}`, `/shell/picker?t=${encodeURIComponent(shellTok)}`]) {
                    const resp = await httpGet(route);
                    assert.strictEqual(resp.status, 200, `${route} must respond 200 OK`);
                    const scriptMatch = /<script>\s*([\s\S]*?)\s*<\/script>/i.exec(resp.body);
                    assert(scriptMatch && scriptMatch[1], `${route} must contain inline shell script`);
                    vm.runInContext(scriptMatch[1], makeShellDomSandbox(), { filename: route });
                }

                // Verify tabbar adaptive priority layout, canvas text width measurement, zero native titles, & /tabs/tooltip auth
                const tabbarResp = await httpGet(`/shell/tabbar?t=${encodeURIComponent(shellTok)}`);
                assert.strictEqual(tabbarResp.status, 200);
                assert(!tabbarResp.body.includes('id="btn-picker" title='), "TabBar HTML must use data-agy-tip instead of native title");
                const tbMatch = /<script>\s*([\s\S]*?)\s*<\/script>/i.exec(tabbarResp.body);
                const tbCtx = makeShellDomSandbox();
                tbCtx.performance = { now: () => 1000 };
                const tbEsHandlers = {};
                const withAttrs = (el) => {
                    if (el && !el._attrs) {
                        el._attrs = new Map();
                        el.setAttribute = (k, v) => { el._attrs.set(k, String(v)); };
                        el.getAttribute = (k) => (el._attrs.has(k) ? el._attrs.get(k) : "");
                        el.hasAttribute = (k) => el._attrs.has(k);
                        el.removeAttribute = (k) => { el._attrs.delete(k); };
                    }
                    return el;
                };
                const origTbGetById = tbCtx.document.getElementById;
                tbCtx.document.getElementById = (id) => withAttrs(origTbGetById(id));
                tbCtx.EventSource = function () {
                    return {
                        addEventListener(ev, fn) { tbEsHandlers[ev] = fn; },
                        close() {},
                    };
                };
                tbCtx.document.createElement = (tag) => {
                    const el = makeShellDomSandbox().document.createElement(tag);
                    if (tag === "canvas") {
                        el.getContext = () => ({
                            font: "",
                            measureText: (s) => ({ width: String(s || "").length * 7.5 }),
                        });
                    }
                    return el;
                };
                vm.runInContext(tbMatch[1], tbCtx, { filename: "tabbar.layout.test.js" });
                const tbApi = tbCtx.window.__agyTabbarApi;
                assert(tbApi && typeof tbApi.computeTabbarLayout === "function", "TabBar must expose __agyTabbarApi");

                if (typeof tbEsHandlers.media === "function") {
                    tbCtx.document.getElementById("tb-pl-info").setAttribute("data-agy-tip", "stale");
                    tbEsHandlers.media({ data: JSON.stringify({ title: "Track", artist: "Artist", appName: "Yandex Music", status: "Playing", pos: 1, dur: 60 }) });
                    const tbInfoEl = tbCtx.document.getElementById("tb-pl-info");
                    const tbPlayEl = tbCtx.document.getElementById("tb-pl-play");
                    assert(!tbInfoEl.getAttribute("data-agy-tip") && !tbInfoEl.getAttribute("title"), "#tb-pl-info must not show redundant player/track tooltip");
                    assert(tbPlayEl.getAttribute("data-agy-tip"), "#tb-pl-play button must still carry its tooltip");
                }

                const widePlayerPrio = tbApi.computeTabbarLayout({
                    barW: 1600, openCount: 3, hasTrack: true, showPlayer: true, showHeaderEq: true, desiredTextW: 260, priority: "player",
                });
                assert.strictEqual(widePlayerPrio.tabDensity, "full");
                assert.strictEqual(widePlayerPrio.playerTier, "full");
                assert.strictEqual(widePlayerPrio.textW, 260);

                const tightPlayerPrio = tbApi.computeTabbarLayout({
                    barW: 920, openCount: 5, hasTrack: true, showPlayer: true, showHeaderEq: false, desiredTextW: 260, priority: "player",
                });
                assert.strictEqual(tightPlayerPrio.tabDensity, "avatar", "priority='player' must compress tabs to avatar-only before shrinking player");
                assert.strictEqual(tightPlayerPrio.playerTier, "full");
                assert.strictEqual(tightPlayerPrio.textW, 260);

                const tightTabsPrio = tbApi.computeTabbarLayout({
                    barW: 980, openCount: 4, hasTrack: true, showPlayer: true, showHeaderEq: false, desiredTextW: 260, priority: "tabs",
                });
                assert.strictEqual(tightTabsPrio.tabDensity, "full", "priority='tabs' must keep tabs full while shrinking player");
                assert.notStrictEqual(tightTabsPrio.textW, 260);

                const manyTabsPrio = tbApi.computeTabbarLayout({
                    barW: 900, openCount: 20, hasTrack: true, showPlayer: true, showHeaderEq: false, desiredTextW: 220, priority: "player",
                });
                assert.strictEqual(manyTabsPrio.tabDensity, "avatar");
                assert.strictEqual(manyTabsPrio.scrollTabs, true, "Overflowing avatar tabs must enable horizontal scroll");

                // Shell-only POST /tabs/tooltip route rejects tab tokens and broadcasts tab-tooltip on shell tokens
                const tipEvents = [];
                const origTipBroadcast = bootstrap.broadcastSseEvent;
                const tabTok = wpSvc.getProfileToken ? wpSvc.getProfileToken("default") : wpSvc.getLocalServerToken();
                bootstrap.broadcastSseEvent = (ev, data) => tipEvents.push({ ev, data });
                try {
                    const postJson = (urlPath, tokenHdr, payload) => new Promise((resolve, reject) => {
                        const raw = JSON.stringify(payload);
                        const req = http.request({
                            host: "127.0.0.1",
                            port: livePort,
                            path: urlPath,
                            method: "POST",
                            headers: {
                                Host: `127.0.0.1:${livePort}`,
                                "Content-Type": "application/json",
                                "Content-Length": Buffer.byteLength(raw),
                                "X-Agy-Token": tokenHdr,
                                Connection: "close",
                            },
                        }, (res) => {
                            let body = "";
                            res.on("data", (c) => { body += c; });
                            res.on("end", () => resolve({ status: res.statusCode, body }));
                        });
                        req.on("error", reject);
                        req.write(raw);
                        req.end();
                    });
                    const denyResp = await postJson("/tabs/tooltip", tabTok, { show: true, text: "Tab", anchorCenterX: 100 });
                    assert.strictEqual(denyResp.status, 403, "Tab token must receive 403 on shell-only /tabs/tooltip");
                    const allowResp = await postJson("/tabs/tooltip", shellTok, { show: true, text: "Acc 1 — Working", anchorCenterX: 256 });
                    assert.strictEqual(allowResp.status, 200, "Shell token must succeed on POST /tabs/tooltip");
                    const tipEv = tipEvents.find((e) => e.ev === "tab-tooltip");
                    assert(tipEv && tipEv.data.show === true && tipEv.data.text === "Acc 1 — Working" && tipEv.data.anchorCenterX === 256, "POST /tabs/tooltip must broadcast tab-tooltip SSE");
                } finally {
                    bootstrap.broadcastSseEvent = origTipBroadcast;
                }

                // Wave 2: Isolation disclaimer & usage stats security gates + Picker VM disclaimer & Privacy Mode checks
                {
                    const reqJson = (method, urlPath, tokenHdr, payload = null) => new Promise((resolve, reject) => {
                        const raw = payload === null ? "" : JSON.stringify(payload);
                        const headers = {
                            Host: `127.0.0.1:${livePort}`,
                            "X-Agy-Token": tokenHdr,
                            Connection: "close",
                        };
                        if (raw) {
                            headers["Content-Type"] = "application/json";
                            headers["Content-Length"] = Buffer.byteLength(raw);
                        }
                        const req = http.request({
                            host: "127.0.0.1",
                            port: livePort,
                            path: urlPath,
                            method,
                            headers,
                        }, (res) => {
                            let body = "";
                            res.on("data", (c) => { body += c; });
                            res.on("end", () => resolve({ status: res.statusCode, body }));
                        });
                        req.on("error", reject);
                        if (raw) req.write(raw);
                        req.end();
                    });
                    const pickerResp = await httpGet(`/shell/picker?t=${encodeURIComponent(shellTok)}`);
                    assert.strictEqual(pickerResp.status, 200);
                    const pickerMarkup = pickerResp.body
                        .replace(/<script>[\s\S]*?<\/script>/gi, "")
                        .replace(/<style>[\s\S]*?<\/style>/gi, "");
                    assert(!/\btitle\s*=/i.test(pickerMarkup), "Picker HTML must use data-agy-tip and never native title= attributes");
                    for (const reqId of ["btn-stats-toggle", "btn-isolation-info", "stats-drawer", "isolation-disclaimer-modal", "chk-iso-confirm", "btn-iso-proceed"]) {
                        assert(pickerResp.body.includes(`id="${reqId}"`), `Picker HTML must include #${reqId}`);
                    }

                    const tabTokW2 = wpSvc.getProfileToken ? wpSvc.getProfileToken("default") : wpSvc.getLocalServerToken();
                    assert.strictEqual((await reqJson("GET", "/accounts/isolation-disclaimer", tabTokW2)).status, 403, "Tab token must be denied on /accounts/isolation-disclaimer");
                    assert.strictEqual((await reqJson("POST", "/accounts/isolation-disclaimer", tabTokW2, { accepted: true })).status, 403, "Tab token must be denied POST /accounts/isolation-disclaimer");
                    assert.strictEqual((await reqJson("GET", "/stats/summary?days=7", tabTokW2)).status, 403, "Tab token must be denied on shell-only /stats/summary");
                    assert.strictEqual((await reqJson("POST", "/stats/reset", tabTokW2, {})).status, 403, "Tab token must be denied on shell-only /stats/reset");
                    assert.strictEqual((await reqJson("POST", "/stats/export-png", tabTokW2, { pngBase64: "" })).status, 403, "Tab token must be denied on shell-only /stats/export-png");

                    // /stats/report rejects spoofed accountId when invoked by tab token, accepts bound profile
                    const spoofResp = await reqJson("POST", "/stats/report", tabTokW2, { accountId: "acc_spoofed", prompts: 2, activeMs: 5000, model: "Gemini 2.5 Pro" });
                    assert.strictEqual(spoofResp.status, 403, "/stats/report must reject spoofed accountId from tab token");
                    const okReport = await reqJson("POST", "/stats/report", tabTokW2, { prompts: 2, activeMs: 12000, model: "Gemini 2.5 Pro" });
                    assert.strictEqual(okReport.status, 200, "/stats/report must record usage for bound tab profile");
                    assert.strictEqual(JSON.parse(okReport.body).profile, "default");

                    const sumOk = await reqJson("GET", "/stats/summary?days=7", shellTok);
                    assert.strictEqual(sumOk.status, 200);
                    assert(JSON.parse(sumOk.body).totalPrompts >= 2);

                    const badPng = await reqJson("POST", "/stats/export-png", shellTok, { pngBase64: "aGVsbG8=" });
                    assert.strictEqual(badPng.status, 400, "/stats/export-png must reject non-PNG bytes");
                    const hugePng = await reqJson("POST", "/stats/export-png", shellTok, { pngBase64: "A".repeat(5_800_000) });
                    assert.strictEqual(hugePng.status, 400, "/stats/export-png must reject PNG payloads exceeding 4MB");
                    const minPng = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("IEND")]).toString("base64");
                    const okPng = await reqJson("POST", "/stats/export-png", shellTok, { pngBase64: "data:image/png;base64," + minPng });
                    assert.strictEqual(okPng.status, 200);
                    const okPngBody = JSON.parse(okPng.body);
                    if (okPngBody.path && fs.existsSync(okPngBody.path)) {
                        fs.rmSync(okPngBody.path, { force: true });
                    }
                    assert.strictEqual((await reqJson("POST", "/stats/reset", shellTok, {})).status, 200);

                    // Picker script VM: mandatory first-account isolation modal, info modal, & Privacy Mode masking
                    const pickerScriptMatch = /<script>\s*([\s\S]*?)\s*<\/script>/i.exec(pickerResp.body);
                    const pickerCalls = [];
                    const pkCtx = makeShellDomSandbox();
                    const pkEsHandlers = {};
                    pkCtx.EventSource = function () {
                        return {
                            addEventListener(ev, fn) { pkEsHandlers[ev] = fn; },
                            close() {},
                        };
                    };
                    pkCtx.fetch = (url, opts) => {
                        const u = String(url);
                        pickerCalls.push({ url: u, method: opts?.method || "GET", body: opts?.body ? JSON.parse(opts.body) : null });
                        if (u.includes("/stats/summary")) {
                            return Promise.resolve({
                                json: async () => ({
                                    ok: true,
                                    windowDays: 7,
                                    totalActiveMs: 120000,
                                    totalPrompts: 3,
                                    activeDays: 1,
                                    streakDays: 1,
                                    peakDay: { date: "2026-11-30", activeMs: 120000, prompts: 3 },
                                    topModel: { model: "Gemini 2.5 Pro", count: 3, sharePct: 100 },
                                    topAccount: { id: "default", activeMs: 120000, prompts: 3, sharePct: 100 },
                                    daily: [{ date: "2026-11-30", activeMs: 120000, prompts: 3 }],
                                    models: [{ model: "Gemini 2.5 Pro", count: 3, sharePct: 100 }],
                                    accounts: [{ id: "default", displayName: "Secret Person", email: "secret.user@example.com", activeMs: 120000, prompts: 3, sharePct: 100 }],
                                }),
                            });
                        }
                        if (u.includes("/accounts/isolation-disclaimer")) {
                            return Promise.resolve({ json: async () => ({ ok: true, isolationDisclaimerAccepted: true }) });
                        }
                        return Promise.resolve({ json: async () => ({ ok: true, accounts: [] }) });
                    };
                    const listenersMap = new Map();
                    const origPkGetId = pkCtx.document.getElementById;
                    pkCtx.document.getElementById = (id) => {
                        const el = origPkGetId(id);
                        if (!el._w2Wrapped) {
                            el._w2Wrapped = true;
                            el.checked = false;
                            el.hidden = false;
                            el.addEventListener = (ev, fn) => {
                                if (!listenersMap.has(id)) listenersMap.set(id, {});
                                listenersMap.get(id)[ev] = fn;
                            };
                        }
                        return el;
                    };
                    vm.runInContext(pickerScriptMatch[1], pkCtx, { filename: "picker.w2.test.js" });
                    assert(typeof pkEsHandlers.accounts === "function", "Picker must subscribe to accounts SSE");
                    pkEsHandlers.accounts({
                        data: JSON.stringify({
                            platform: "win32",
                            isolationDisclaimerAccepted: false,
                            accounts: [{ id: "default", displayName: "Secret Person", email: "secret.user@example.com", isolated: false }],
                        }),
                    });
                    const isoModalEl = pkCtx.document.getElementById("isolation-disclaimer-modal");
                    const chkEl = pkCtx.document.getElementById("chk-iso-confirm");
                    const proceedEl = pkCtx.document.getElementById("btn-iso-proceed");
                    pkCtx.document.getElementById("new-label").value = "Work";
                    pkCtx.document.getElementById("add-form").onsubmit({ preventDefault() {} });
                    assert.strictEqual(isoModalEl.hidden, false, "Creating first extra account must show isolation disclaimer modal");
                    assert.strictEqual(proceedEl.disabled, true, "Proceed button must stay disabled until checkbox is ticked");
                    assert(!pickerCalls.some((c) => c.url.includes("/accounts/add")), "/accounts/add must wait until disclaimer confirmation");

                    chkEl.checked = true;
                    listenersMap.get("chk-iso-confirm")?.change?.({ target: chkEl });
                    assert.strictEqual(proceedEl.disabled, false);
                    listenersMap.get("btn-iso-proceed")?.click?.();
                    await new Promise((r) => setTimeout(r, 25));
                    assert(pickerCalls.some((c) => c.url.includes("/accounts/isolation-disclaimer")), "Confirming modal must POST /accounts/isolation-disclaimer");
                    assert(pickerCalls.some((c) => c.url.includes("/accounts/add")), "Confirming modal must then proceed with /accounts/add");

                    // Info mode opens without requiring confirmation checkbox & renders 4-tab patch guide
                    listenersMap.get("btn-isolation-info")?.click?.();
                    assert.strictEqual(isoModalEl.hidden, false);
                    assert.strictEqual(pkCtx.document.getElementById("iso-chk-row").hidden, true);
                    assert.strictEqual(proceedEl.disabled, false);
                    assert(pkCtx.document.getElementById("iso-guide-tabs").innerHTML.includes("Права Windows"), "Info modal must render interactive 4-tab Patch Guide");
                    assert(pkCtx.document.getElementById("iso-guide-body").innerHTML.includes("Windows"), "Overview guide must explain Windows profile separation cleanly");
                    listenersMap.get("btn-iso-x")?.click?.();

                    // Privacy Mode masking in Weekly Summary card model & stats drawer (both blur class and mask strings)
                    assert(typeof pkEsHandlers.config === "function", "Picker must subscribe to config SSE");
                    pkEsHandlers.config({ data: JSON.stringify({ privacyMode: true, privacyHideStyle: "blur" }) });
                    listenersMap.get("btn-stats-toggle")?.click?.();
                    await new Promise((r) => setTimeout(r, 25));
                    const blurDrawerHtml = pkCtx.document.getElementById("stats-drawer").innerHTML;
                    assert(blurDrawerHtml.includes("Gemini 2.5 Pro") && blurDrawerHtml.includes("stats-dist-name is-private"), "Rendered stats drawer must show models and tag PII with is-private in blur mode");
                    pkEsHandlers.config({ data: JSON.stringify({ privacyMode: true, privacyHideStyle: "mask" }) });
                    const maskedDrawerHtml = pkCtx.document.getElementById("stats-drawer").innerHTML;
                    assert(maskedDrawerHtml.includes("Gemini 2.5 Pro") && !maskedDrawerHtml.includes("Secret Person") && !maskedDrawerHtml.includes("secret.user"), "Rendered stats drawer must mask account PII in mask mode");
                    pkEsHandlers.config({ data: JSON.stringify({ privacyMode: true, privacyHideStyle: "blur" }) });
                    const maskedModel = pkCtx.window.__agyPickerApi.buildWeeklySummaryCardModel({
                        totalActiveMs: 120000,
                        totalPrompts: 3,
                        activeDays: 1,
                        streakDays: 1,
                        peakDay: { date: "2026-11-30", activeMs: 120000, prompts: 3 },
                        topModel: { model: "Gemini 2.5 Pro", count: 3, sharePct: 100 },
                        daily: [{ date: "2026-11-30", activeMs: 120000, prompts: 3 }],
                        accounts: [{ id: "default", displayName: "Secret Person", email: "secret.user@example.com", activeMs: 120000, prompts: 3, sharePct: 100 }],
                    }, false);
                    assert(maskedModel.accounts.length === 1 && !maskedModel.accounts[0].title.includes("Secret Person") && !maskedModel.accounts[0].title.includes("secret.user"), "Weekly summary card model must always mask account identity for PNG export even under blur mode");

                    // Clean up temp stats & meta JSON artifacts in os.tmpdir()
                    for (const f of [accountsStore.getUsageStatsFile(), accountsStore.getUsageStatsFile() + ".bak", accountsStore.getAccountsMetaFile(), accountsStore.getAccountsMetaFile() + ".bak"]) {
                        try { if (fs.existsSync(f)) fs.rmSync(f, { force: true }); } catch {}
                    }

                    // Wave 3+: Unified 3-Tab Vault Hub routes & Picker/IDE parity checks
                    assert(pickerResp.body.includes('id="btn-vault-hub"') && !pickerResp.body.includes('id="new-preset"') && pickerResp.body.includes('id="vault-hub-modal"'), "Picker HTML must include Vault Hub button and hub modal without #new-preset dropdown");
                    const w3VaultTmp = fs.mkdtempSync(path.join(os.tmpdir(), "agy-w3-http-"));
                    const shAccFile = path.join(os.tmpdir(), "accounts.json");
                    const prevAccRawW3 = fs.existsSync(shAccFile) ? fs.readFileSync(shAccFile, "utf8") : null;
                    const prevVaultEnvW3 = process.env.AGY_SHARED_VAULT_DIR;
                    const rulesHistFileW3 = accountsStore.getRulesHistoryFile();
                    for (const hf of [rulesHistFileW3, rulesHistFileW3 + ".bak"]) {
                        try { if (fs.existsSync(hf)) fs.rmSync(hf, { force: true }); } catch {}
                    }
                    process.env.AGY_SHARED_VAULT_DIR = w3VaultTmp;
                    try {
                        // Shell-only routes (/accounts/delete, /shell/picker) remain locked to SHELL_TOKEN, while unified /vault/* works from both Shell and IDE tab
                        assert.strictEqual((await reqJson("POST", "/accounts/delete", tabTokW2, { id: "default" })).status, 403, "Tab token must still receive 403 on shell-only /accounts/delete");
                        assert.strictEqual((await reqJson("GET", "/vault/file?scope=shared&relPath=../secret.txt", shellTok)).status, 403, "Path traversal on /vault/file must return 403");
                        assert.strictEqual((await reqJson("GET", "/vault/file?scope=shared&relPath=../secret.txt", tabTokW2)).status, 403, "Path traversal on /vault/file from tab must return 403");

                        const tabTree = await reqJson("GET", "/vault/tree", tabTokW2);
                        assert.strictEqual(tabTree.status, 200, "IDE tab token must be able to read unified /vault/tree");
                        const tabSave = await reqJson("POST", "/vault/save", tabTokW2, { scope: "shared", relPath: "rules/GEMINI.md", content: "# Shared Rule v1\n" });
                        assert.strictEqual(tabSave.status, 200, "IDE tab token must be able to edit shared rules in unified hub");
                        const tabSave2 = await reqJson("POST", "/vault/save", tabTokW2, { scope: "shared", relPath: "rules/GEMINI.md", content: "# Shared Rule v2\n" });
                        assert.strictEqual(tabSave2.status, 200);
                        const tabHist = await reqJson("GET", "/vault/history?scope=shared&relPath=rules%2FGEMINI.md", tabTokW2);
                        assert.strictEqual(tabHist.status, 200);
                        const tabHistBody = JSON.parse(tabHist.body);
                        assert.strictEqual(tabHistBody.versions.length, 2, "Unified /vault/history must return both saved rule versions");
                        const v1Id = tabHistBody.versions[1].id;
                        const tabRoll = await reqJson("POST", "/vault/rollback", tabTokW2, { scope: "shared", relPath: "rules/GEMINI.md", versionId: v1Id });
                        assert.strictEqual(tabRoll.status, 200);
                        assert.strictEqual(JSON.parse(tabRoll.body).content, "# Shared Rule v1\n", "Unified /vault/rollback must restore selected rule version");

                        const shProjects = await reqJson("GET", "/vault/projects", tabTokW2);
                        assert.strictEqual(shProjects.status, 200);
                        const autoRes = await reqJson("POST", "/vault/auto-apply", tabTokW2, { enabled: true });
                        assert.strictEqual(autoRes.status, 200);
                        assert.strictEqual(JSON.parse(autoRes.body).autoApplySharedOnNew, true);

                        const renRes = await reqJson("POST", "/vault/profile-rename", tabTokW2, { id: "default", label: "WorkAcc", renameWinUser: false });
                        assert.strictEqual(renRes.status, 200, "/vault/profile-rename must allow renaming profile label from hub");
                        const renBody = JSON.parse(renRes.body);
                        assert.strictEqual(renBody.ok, true);
                        assert.strictEqual(renBody.customLabel, "WorkAcc");

                        // P0-02: Tab token must be blocked from shell-only /vault/* OS-mutating routes, cross-profile vault mutations, and applyModules
                        assert.strictEqual((await reqJson("POST", "/vault/acl/check", tabTokW2, { profileId: "default", folderPath: w3VaultTmp })).status, 403, "Tab token must get 403 on /vault/acl/check");
                        assert.strictEqual((await reqJson("POST", "/vault/acl/fix", tabTokW2, { profileId: "default", folderPath: w3VaultTmp })).status, 403, "Tab token must get 403 on /vault/acl/fix");
                        assert.strictEqual((await reqJson("POST", "/vault/presets/save", tabTokW2, { name: "x" })).status, 403, "Tab token must get 403 on /vault/presets/save");
                        assert.strictEqual((await reqJson("POST", "/vault/presets/delete", tabTokW2, { id: "x" })).status, 403, "Tab token must get 403 on /vault/presets/delete");
                        assert.strictEqual((await reqJson("POST", "/vault/profile-rename", tabTokW2, { id: "default", label: "Hack", renameWinUser: true })).status, 403, "Tab token must get 403 when requesting renameWinUser=true");
                        assert.strictEqual((await reqJson("POST", "/vault/profile-rename", tabTokW2, { id: "acc_other", label: "Hack", renameWinUser: false })).status, 403, "Tab token must get 403 renaming another profile");
                        assert.strictEqual((await reqJson("GET", "/vault/file?scope=profile&profileId=acc_other&relPath=rules%2FGEMINI.md", tabTokW2)).status, 403, "Tab token must get 403 reading another profile's vault file");
                        assert.strictEqual((await reqJson("POST", "/vault/save", tabTokW2, { scope: "profile", profileId: "acc_other", relPath: "rules/GEMINI.md", content: "# x" })).status, 403, "Tab token must get 403 writing another profile's vault file");
                        assert.strictEqual((await reqJson("POST", "/vault/save", tabTokW2, { scope: "profile", profileId: "default", relPath: "config/mcp_config.json", content: "{}" })).status, 403, "Tab token must get 403 writing mcp_config.json");
                        assert.strictEqual((await reqJson("POST", "/vault/override", tabTokW2, { profileId: "acc_other", override: true })).status, 403, "Tab token must get 403 toggling override for another profile");
                        assert.strictEqual((await reqJson("POST", "/vault/promote", tabTokW2, { profileId: "acc_other", category: "rules", relPath: "rules/GEMINI.md" })).status, 403, "Tab token must get 403 promoting another profile's item");
                        assert.strictEqual((await reqJson("POST", "/vault/sync", tabTokW2, { targetProfileIds: ["acc_other"], force: true })).status, 403, "Tab token must get 403 syncing another profile");
                        assert.strictEqual((await reqJson("POST", "/vault/projects/sync", tabTokW2, { targetProfileIds: ["acc_other"], folderUris: ["file:///c:/tmp"] })).status, 403, "Tab token must get 403 syncing projects to another profile");
                        assert.strictEqual((await reqJson("POST", "/settings/import", tabTokW2, { applyModules: true, bundle: { schema: "ave-maria-agy-settings-v1", modules: { accounts: false } } })).status, 403, "Tab token must get 403 on /settings/import with applyModules=true");
                        assert.strictEqual((await reqJson("POST", "/settings/presets/apply", tabTokW2, { id: "missing", applyModules: true })).status, 403, "Tab token must get 403 on /settings/presets/apply with applyModules=true");
                        const shImportOk = await reqJson("POST", "/settings/import", shellTok, { applyModules: true, bundle: { schema: "ave-maria-agy-settings-v1", modules: { accounts: true } } });
                        assert.strictEqual(shImportOk.status, 200, "SHELL_TOKEN must be allowed to import settings with applyModules=true");

                        // Picker SSE vault-open-hub opens unified 3-tab Vault Hub modal cleanly (no quick snippets, no starter kits tab, single-row project chips)
                        assert(typeof pkEsHandlers["vault-open-hub"] === "function", "Picker must listen for vault-open-hub SSE");
                        pkEsHandlers["vault-open-hub"]({ data: JSON.stringify({ tab: "projects" }) });
                        assert.strictEqual(pkCtx.document.getElementById("vault-hub-modal").hidden, false, "SSE vault-open-hub must reveal #vault-hub-modal");
                        const vhHtml = pkCtx.document.getElementById("vault-hub-card").innerHTML;
                        assert(vhHtml.includes("Проекты и доступ по аккаунтам") || vhHtml.includes("Projects &amp; Account Access") || vhHtml.includes("Projects & Account Access"), "Picker Vault Hub modal must render selected Projects tab");
                        assert(!vhHtml.includes("Готовые наборы") && !vhHtml.includes("Быстрые вставки"), "Unified Vault Hub must not render Starter Kits tab or Quick Snippets");
                        assert(!vhHtml.includes("tag-danger"), "Projects tab must use unified interactive pills without duplicate status tags row");

                        const ctxSrcNow = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/contextAndSidebar.js"), "utf8");
                        assert(!ctxSrcNow.includes("Быстрые вставки") && !ctxSrcNow.includes("Готовые наборы") && !ctxSrcNow.includes("openPickerVaultHub"), "IDE Vault Hub must match Picker 3-tab UI with zero stubs or redirects");

                        // Regression: Picker Vault Hub opening rules tab directly must render #vh-rule-text
                        pkEsHandlers["vault-open-hub"]({ data: JSON.stringify({ tab: "rules" }) });
                        assert(pkCtx.document.getElementById("vault-hub-card").innerHTML.includes('id="vh-rule-text"'), "Picker Vault Hub rules tab must render #vh-rule-text");

                        // Regression: IDE Vault Hub clicking "Правила для ИИ" tab & switching accounts must never throw (e.g. ReferenceError: escHtml)
                        {
                            const ideListeners = new Map();
                            const ideNodes = new Map();
                            const extractBtns = (htmlStr, attr) => {
                                const out = [];
                                const re = new RegExp(`data-${attr}="([^"]*)"`, "g");
                                let m;
                                while ((m = re.exec(htmlStr)) !== null) {
                                    const val = m[1];
                                    const key = `${attr}:${val}`;
                                    const btn = {
                                        getAttribute: (a) => (a === `data-${attr}` ? val : null),
                                        addEventListener: (ev, fn) => { ideListeners.set(`${key}:${ev}`, fn); },
                                    };
                                    out.push(btn);
                                }
                                return out;
                            };
                            const mkIdeEl = (tag, id = "") => {
                                let _html = "";
                                const ch = [];
                                const el = {
                                    nodeType: 1,
                                    tagName: String(tag || "div").toUpperCase(),
                                    id,
                                    dataset: {},
                                    style: { setProperty() {}, removeProperty() {}, cssText: "" },
                                    classList: {
                                        _s: new Set(),
                                        add(c) { this._s.add(c); },
                                        remove(c) { this._s.delete(c); },
                                        toggle(c, f) { if (f === undefined ? !this._s.has(c) : f) this._s.add(c); else this._s.delete(c); },
                                        contains(c) { return this._s.has(c); },
                                    },
                                    children: ch,
                                    childNodes: ch,
                                    setAttribute() {},
                                    getAttribute: () => null,
                                    removeAttribute() {},
                                    appendChild(c) { ch.push(c); if (c && c.id) ideNodes.set(c.id, c); return c; },
                                    addEventListener() {},
                                    querySelector: (sel) => (sel === ".vm-card" ? mkIdeEl("div") : null),
                                    querySelectorAll: (sel) => {
                                        if (sel === "[data-vm-tab]") return extractBtns(_html, "vm-tab");
                                        if (sel === "[data-vm-ctx]") return extractBtns(_html, "vm-ctx");
                                        if (sel === "[data-vm-file-idx]") return extractBtns(_html, "vm-file-idx");
                                        return [];
                                    },
                                    contains: () => false,
                                    get innerHTML() { return _html; },
                                    set innerHTML(v) {
                                        _html = String(v || "");
                                        ideListeners.clear();
                                    },
                                };
                                if (id) ideNodes.set(id, el);
                                return el;
                            };
                            const ideDocEl = mkIdeEl("html");
                            const ideHead = mkIdeEl("head");
                            const ideBody = mkIdeEl("body");
                            const ideDoc = {
                                documentElement: ideDocEl,
                                head: ideHead,
                                body: ideBody,
                                readyState: "complete",
                                visibilityState: "visible",
                                createElement: (t) => mkIdeEl(t),
                                getElementById: (id) => ideNodes.get(id) || null,
                                querySelector: () => null,
                                querySelectorAll: () => [],
                                addEventListener() {},
                                removeEventListener() {},
                                createTreeWalker: () => ({ nextNode: () => null }),
                            };
                            const contrastSrcIde = fs.readFileSync(path.join(ROOT, "customization/agy/core/colorContrast.js"), "utf8");
                            const ideWin = {
                                __AGY_EXTRAS_BOOT__: { profile: "default", port: 43211, apiToken: "tok_ide_vault", accountsEnabled: true },
                                addEventListener() {},
                                removeEventListener() {},
                                dispatchEvent() {},
                                CustomEvent: MockCustomEvent,
                                document: ideDoc,
                            };
                            const ideSandbox = {
                                window: ideWin,
                                document: ideDoc,
                                __AgyContrast: undefined,
                                localStorage: { getItem: () => null, setItem() {} },
                                getComputedStyle: () => ({ getPropertyValue: () => "" }),
                                MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } },
                                EventSource: class { addEventListener() {} close() {} },
                                fetch: (u) => {
                                    const s = String(u || "");
                                    if (s.includes("/accounts/list")) {
                                        return Promise.resolve({ ok: true, json: () => Promise.resolve({ accounts: [{ id: "default", displayName: "One" }, { id: "acc_2", customLabel: "Two" }] }) });
                                    }
                                    if (s.includes("/vault/tree")) {
                                        return Promise.resolve({ ok: true, json: () => Promise.resolve({ ok: true, shared: {}, profiles: { default: {}, acc_2: {} }, accounts: [{ id: "default", displayName: "One" }, { id: "acc_2", customLabel: "Two" }] }) });
                                    }
                                    if (s.includes("/vault/projects")) {
                                        return Promise.resolve({ ok: true, json: () => Promise.resolve({ projects: [] }) });
                                    }
                                    if (s.includes("/vault/file")) {
                                        if (s.includes("scope=shared")) {
                                            return Promise.resolve({ ok: true, json: () => Promise.resolve({ ok: true, content: "# Shared Rule", secretsRedactedCount: 1, hardcodedUserPaths: [] }) });
                                        }
                                        if (s.includes("profileId=acc_2")) {
                                            return Promise.resolve({ ok: false, status: 403, json: () => Promise.resolve({ ok: false, error: "forbidden_profile_binding" }) });
                                        }
                                        return Promise.resolve({ ok: true, json: () => Promise.resolve({ ok: true, content: "# Default Rule", secretsRedactedCount: 0, hardcodedUserPaths: [] }) });
                                    }
                                    if (s.includes("/vault/history")) {
                                        return Promise.resolve({ ok: true, json: () => Promise.resolve({ ok: true, versions: [] }) });
                                    }
                                    return Promise.resolve({ ok: true, json: () => Promise.resolve({ ok: true }) });
                                },
                                TextEncoder,
                                performance: { now: () => 0 },
                                requestAnimationFrame: () => 1,
                                cancelAnimationFrame() {},
                                setTimeout: () => 1,
                                clearTimeout() {},
                                setInterval: () => 1,
                                clearInterval() {},
                                console, Math, Date, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, Promise, parseInt, parseFloat, isFinite, encodeURIComponent,
                            };
                            ideWin.window = ideWin;
                            ideSandbox.globalThis = ideSandbox;
                            vm.runInNewContext(contrastSrcIde + "\n" + ctxSrcNow, ideSandbox, { filename: "contextAndSidebar.vault.test.js" });
                            await new Promise((r) => setTimeout(r, 20));

                            ideSandbox.openIdeVaultModal("skills");
                            await new Promise((r) => setTimeout(r, 20));
                            const modalNode = ideNodes.get("agy-vault-modal");
                            assert(modalNode && modalNode.innerHTML.includes("Навыки, правила и проекты"), "IDE Vault modal must open on skills tab");

                            // Click "Правила для ИИ" tab
                            const rulesTabClick = ideListeners.get("vm-tab:rules:click");
                            assert(typeof rulesTabClick === "function", "IDE Vault modal must bind click on Правила для ИИ tab");
                            rulesTabClick();
                            await new Promise((r) => setTimeout(r, 25));
                            assert(modalNode.innerHTML.includes('id="agy-vm-rule-text"'), "Clicking Правила для ИИ must render #agy-vm-rule-text instead of staying on previous tab");
                            assert(modalNode.innerHTML.includes("# Default Rule"), "Rules tab must load default profile GEMINI.md content");

                            // Switch account context to "Общие для всех" while on Rules tab
                            const sharedCtxClick = ideListeners.get("vm-ctx:shared::click");
                            assert(typeof sharedCtxClick === "function", "IDE Vault modal must bind click on shared context option");
                            sharedCtxClick();
                            await new Promise((r) => setTimeout(r, 25));
                            assert(modalNode.innerHTML.includes("# Shared Rule"), "Switching context to Shared on Rules tab must load shared rules");
                            assert(modalNode.innerHTML.includes("Ключи и пароли скрыты"), "loadIdeVaultFile must safely escape secretsRedactedCount notice via escHtml");

                            // Switching to another bound profile from IDE tab must clear stale content and mark editor readonly
                            const otherCtxClick = ideListeners.get("vm-ctx:profile:acc_2:click");
                            assert(typeof otherCtxClick === "function", "IDE Vault modal must bind click on other profile context option");
                            otherCtxClick();
                            await new Promise((r) => setTimeout(r, 25));
                            assert(!modalNode.innerHTML.includes("# Shared Rule"), "Switching to forbidden profile must clear stale rule content");
                            assert(modalNode.innerHTML.includes('id="agy-vm-rule-text" readonly'), "Forbidden profile rule view must be readonly");

                            // Switching back to active profile must still work and restore editable rule view
                            const defCtxClick = ideListeners.get("vm-ctx:profile:default:click");
                            assert(typeof defCtxClick === "function", "IDE Vault modal must remain switchable back to active profile");
                            defCtxClick();
                            await new Promise((r) => setTimeout(r, 25));
                            assert(modalNode.innerHTML.includes("# Default Rule") && !modalNode.innerHTML.includes('id="agy-vm-rule-text" readonly'), "Switching back to default profile must restore editable rule content");
                        }
                    } finally {
                        if (prevVaultEnvW3 === undefined) delete process.env.AGY_SHARED_VAULT_DIR;
                        else process.env.AGY_SHARED_VAULT_DIR = prevVaultEnvW3;
                        if (prevAccRawW3 === null) fs.rmSync(shAccFile, { force: true });
                        else fs.writeFileSync(shAccFile, prevAccRawW3, "utf8");
                        fs.rmSync(path.join(os.tmpdir(), ".agy-test-sh-prof-default"), { recursive: true, force: true });
                        fs.rmSync(w3VaultTmp, { recursive: true, force: true });
                        for (const hf of [rulesHistFileW3, rulesHistFileW3 + ".bak"]) {
                            try { if (fs.existsSync(hf)) fs.rmSync(hf, { force: true }); } catch {}
                        }
                    }
                }

                // Verify windowRegistry broadcasts agy-host-focus across hub WebContents on OS focus/blur
                const winReg = require(path.join(ROOT, "customization/agy/host/windowRegistry.js"));
                const winEvs = new Map();
                const execCalls = [];
                const mockWin = {
                    isFocused: () => true,
                    isDestroyed: () => false,
                    on: (ev, fn) => {
                        if (!winEvs.has(ev)) winEvs.set(ev, []);
                        winEvs.get(ev).push(fn);
                    },
                    once: () => {},
                    off: () => {},
                };
                const mockWc = {
                    isDestroyed: () => false,
                    getURL: () => "vscode-file://mock/index.html",
                    on: () => {},
                    off: () => {},
                    executeJavaScript: (js) => { execCalls.push(js); return Promise.resolve(); },
                };
                winReg.attachSingleWindowInjector(mockWin, mockWc);
                for (const fn of winEvs.get("blur") || []) fn();
                for (const fn of winEvs.get("focus") || []) fn();
                assert(execCalls.some((s) => s.includes("agy-host-focus") && s.includes("focused:false")), "Host window blur must dispatch agy-host-focus focused:false");
                assert(execCalls.some((s) => s.includes("agy-host-focus") && s.includes("focused:true")), "Host window focus must dispatch agy-host-focus focused:true");

                // Verify accountStartupMode === "all_open" UI controls, sanitization & appLifecycle restore wiring
                {
                    const modalHtmlAllOpen = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/views/settingsModal.html"), "utf8");
                    const modalJsAllOpen = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/settingsModal.js"), "utf8");
                    const themeJsAllOpen = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/themeRuntime.js"), "utf8");
                    assert(modalHtmlAllOpen.includes('id="seg-acc-startup"') && modalHtmlAllOpen.includes('data-startup="all_open"') && modalHtmlAllOpen.includes('id="lbl-acc-st-all-open"'), "settingsModal.html must include all_open startup mode button");
                    assert(modalJsAllOpen.includes('#lbl-acc-st-all-open') && modalJsAllOpen.includes('"Все открытые"') && modalJsAllOpen.includes('"All open"'), "settingsModal.js must localize Все открытые / All open");
                    assert(themeJsAllOpen.includes('src.accountStartupMode === "all_open"'), "themeRuntime.js must hydrate accountStartupMode=all_open");
                    assert.strictEqual(mediaScanner.sanitizeAppearanceConfig({ accountStartupMode: "all_open" }).accountStartupMode, "all_open", "sanitizeAppearanceConfig must preserve accountStartupMode=all_open");

                    const appLifecycleMod = require(path.join(ROOT, "customization/agy/host/appLifecycle.js"));
                    const tabManagerMod = require(path.join(ROOT, "customization/agy/services/tabManager.js"));
                    const origReadCfg = mediaScanner.readAppearanceConfig;
                    const origLoadAcc = accountsStore.loadAccounts;
                    const origReadSess = accountsStore.readTabSessionState;
                    const origCreateWin = tabManagerMod.createMainTabWindow;
                    const origRestoreTabs = tabManagerMod.restoreAccountTabs;
                    const origOpenAcc = tabManagerMod.openOrActivateAccount;
                    const origEnsureProxy = tabManagerMod.ensureProxyAuthHandler;
                    const origSyncGs = tabManagerMod.syncGlobalShortcuts;
                    const origSetActiveCb = tabManagerMod.setActiveLsChangedCallback;
                    const origInitPlugins = pluginHost.initEnabledPlugins;
                    const origIsPlugEn = pluginHost.isPluginEnabled;
                    const origEnsureSrv = bootstrap.ensureLocalServer;
                    try {
                        mediaScanner.readAppearanceConfig = () => ({ accountStartupMode: "all_open" });
                        accountsStore.loadAccounts = () => [{ id: "default" }, { id: "acc_a" }, { id: "acc_b" }];
                        accountsStore.readTabSessionState = () => ({
                            openIds: ["acc_deleted", "acc_b", "default", "acc_a", "acc_b"],
                            activeId: "acc_a",
                            viewMode: "tab",
                        });
                        assert.strictEqual(
                            appLifecycleMod.resolveColdStartDeepLinkAccountId({ headless: false, devUrl: "", cliProfile: "" }),
                            "acc_a",
                            "resolveColdStartDeepLinkAccountId under all_open must prefer saved valid activeId"
                        );

                        const createWinCalls = [];
                        const restoreCalls = [];
                        const openAccCalls = [];
                        tabManagerMod.createMainTabWindow = async (_sm, opts) => { createWinCalls.push(opts); };
                        tabManagerMod.restoreAccountTabs = async (ids, opts) => { restoreCalls.push({ ids, opts }); return { ok: true }; };
                        tabManagerMod.openOrActivateAccount = async (id, opts) => { openAccCalls.push({ id, opts }); return { ok: true }; };
                        tabManagerMod.ensureProxyAuthHandler = () => {};
                        tabManagerMod.syncGlobalShortcuts = () => {};
                        tabManagerMod.setActiveLsChangedCallback = () => {};
                        pluginHost.initEnabledPlugins = () => ({ initialized: [] });
                        pluginHost.isPluginEnabled = () => true;
                        bootstrap.ensureLocalServer = () => {};

                        const noop = () => {};
                        const bootOk = await appLifecycleMod.bootTabbedApplication({
                            app: { getName: () => "Antigravity", isPackaged: false, focus: noop, quit: noop },
                            Menu: null,
                            constants: { WINDOW_ORIGIN: "https://127.0.0.1", RC_BROWSER_STREAM_FLAG: "k1", CUSTOM_FLAG_OVERRIDES_STORAGE_KEY: "k2" },
                            lsLogPath: "",
                            electronLogFile: "",
                            wslOptions: null,
                            hostBridgeServer: { url: "", token: "" },
                            storageManager: { onDidChange: () => ({ dispose: noop }), getItemsSync: () => ({}) },
                            computerUseOn: false,
                            mendelFlagSyncMod: { evaluateRemoteControlBrowserStreamEnabled: () => false },
                            browserViewerHandlerMod: { unregisterBrowserViewer: async () => {}, syncBrowserViewerHostPresence: noop },
                            captureWindowMod: { disposeCaptureWindow: noop },
                            menuMod: { setupApplicationMenu: noop, wslConnectMenuTemplate: async () => null },
                            trayMod: { createTray: noop, insertTrayMenuItem: noop },
                            updaterMod: { initAutoUpdater: noop },
                            openStartupSshWindows: noop,
                            cliProfile: "",
                            pendingDeepLink: null,
                            plugins: [],
                            hostDeps: { languageServer: { setupLocalCertTrust: noop, configureLanguageServerPool: noop } },
                            isQuitting: () => false,
                            getBrowserViewerRegistered: () => false,
                            setBrowserViewerRegistered: noop,
                            getBrowserViewerStorageSub: () => null,
                            setBrowserViewerStorageSub: noop,
                            getMendelFlagSync: () => null,
                            setMendelFlagSync: noop,
                            setHasStarted: noop,
                        });
                        assert.strictEqual(bootOk, true);
                        assert.strictEqual(createWinCalls[0]?.initialAccountId, "acc_a", "all_open boot must pass valid saved activeId as initialAccountId");
                        assert.deepStrictEqual(restoreCalls[0], {
                            ids: ["acc_b", "default", "acc_a"],
                            opts: { activeId: "acc_a" },
                        }, "all_open boot must filter deleted accounts, dedupe while keeping order, and restore all open tabs");
                        assert.strictEqual(openAccCalls.length, 0, "all_open restore should handle tabs via restoreAccountTabs");

                        // Empty session fallback shows Picker (initialAccountId === null)
                        accountsStore.readTabSessionState = () => ({ openIds: [], activeId: "", viewMode: "picker" });
                        await appLifecycleMod.bootTabbedApplication({
                            app: { getName: () => "Antigravity", isPackaged: false, focus: noop, quit: noop },
                            Menu: null,
                            constants: { WINDOW_ORIGIN: "https://127.0.0.1", RC_BROWSER_STREAM_FLAG: "k1", CUSTOM_FLAG_OVERRIDES_STORAGE_KEY: "k2" },
                            lsLogPath: "",
                            electronLogFile: "",
                            wslOptions: null,
                            hostBridgeServer: { url: "", token: "" },
                            storageManager: { onDidChange: () => ({ dispose: noop }), getItemsSync: () => ({}) },
                            computerUseOn: false,
                            mendelFlagSyncMod: { evaluateRemoteControlBrowserStreamEnabled: () => false },
                            browserViewerHandlerMod: { unregisterBrowserViewer: async () => {}, syncBrowserViewerHostPresence: noop },
                            captureWindowMod: { disposeCaptureWindow: noop },
                            menuMod: { setupApplicationMenu: noop, wslConnectMenuTemplate: async () => null },
                            trayMod: { createTray: noop, insertTrayMenuItem: noop },
                            updaterMod: { initAutoUpdater: noop },
                            openStartupSshWindows: noop,
                            cliProfile: "",
                            pendingDeepLink: null,
                            plugins: [],
                            hostDeps: { languageServer: { setupLocalCertTrust: noop, configureLanguageServerPool: noop } },
                            isQuitting: () => false,
                            getBrowserViewerRegistered: () => false,
                            setBrowserViewerRegistered: noop,
                            getBrowserViewerStorageSub: () => null,
                            setBrowserViewerStorageSub: noop,
                            getMendelFlagSync: () => null,
                            setMendelFlagSync: noop,
                            setHasStarted: noop,
                        });
                        assert.strictEqual(createWinCalls[1]?.initialAccountId, null, "Empty saved session under all_open must open Picker");
                        assert.strictEqual(restoreCalls.length, 1, "Empty session must not call restoreAccountTabs");
                    } finally {
                        mediaScanner.readAppearanceConfig = origReadCfg;
                        accountsStore.loadAccounts = origLoadAcc;
                        accountsStore.readTabSessionState = origReadSess;
                        tabManagerMod.createMainTabWindow = origCreateWin;
                        tabManagerMod.restoreAccountTabs = origRestoreTabs;
                        tabManagerMod.openOrActivateAccount = origOpenAcc;
                        tabManagerMod.ensureProxyAuthHandler = origEnsureProxy;
                        tabManagerMod.syncGlobalShortcuts = origSyncGs;
                        tabManagerMod.setActiveLsChangedCallback = origSetActiveCb;
                        pluginHost.initEnabledPlugins = origInitPlugins;
                        pluginHost.isPluginEnabled = origIsPlugEn;
                        bootstrap.ensureLocalServer = origEnsureSrv;
                    }
                }

                // 9. Audit regressions: tabManager permanentFailure error state (no stuck "starting"), Picker Vault Hub live editing & SSE vaultHubState.open fix
                {
                    const tmReg = require(path.join(ROOT, "customization/agy/services/tabManager.js"));
                    const accStoreReg = require(path.join(ROOT, "customization/agy/services/accountsStore.js"));
                    const patches = [];
                    const origUpdateRt = accStoreReg.updateRuntimeState;
                    accStoreReg.updateRuntimeState = (id, p) => { patches.push({ id, ...p }); };
                    try {
                        // Missing tab -> stopped; check lsPool/tabManager source handles permanentFailure
                        tmReg.handleInstanceExited("acc_missing", { code: 1, permanentFailure: true });
                        assert.strictEqual(patches[0].status, "stopped");
                    } finally {
                        accStoreReg.updateRuntimeState = origUpdateRt;
                    }
                    const lsPoolSrc = fs.readFileSync(path.join(ROOT, "customization/agy/host/lsPool.js"), "utf8");
                    const tmSrc = fs.readFileSync(path.join(ROOT, "customization/agy/services/tabManager.js"), "utf8");
                    assert(lsPoolSrc.includes("permanentFailure: true"), "lsPool must notify permanentFailure when MAX_RESTARTS reached");
                    assert(lsPoolSrc.includes("_profileSwitchTarget === targetKey"), "switchActiveProfileInPlace must distinguish different concurrent targetProfileId values");
                    assert(tmSrc.includes("if (exitInfo && exitInfo.permanentFailure)"), "tabManager.handleInstanceExited must transition to error on permanentFailure");

                    // Picker Vault Hub runtime: SSE "accounts" with vaultHubState.open & active rule editing preservation
                    const pickerHtml46 = shell.renderPickerHtml(43211, "tok_vh_46");
                    const pickerScript46 = pickerHtml46.match(/<script>([\s\S]*?)<\/script>/)[1];
                    const vhEvents46 = new Map();
                    let ruleEdValue46 = "# Unsaved Rule Edit";
                    let ruleTextareaDom = null;
                    let vaultTreeFetches46 = 0;
                    let mockConfig46 = {};
                    let mockAccounts46 = [{ id: "default", displayName: "One" }];
                    let mockVaultFileHandler46 = () => Promise.resolve({ json: () => Promise.resolve({ ok: true, content: "# Server Rule\n" }) });
                    let mockStatsHandler46 = () => Promise.resolve({ json: () => Promise.resolve({ ok: true, daily: [], totals: {} }) });
                    const mkShEl = (tag, opts = {}) => {
                        const ch = [];
                        let _html = "";
                        const el = {
                            nodeType: 1,
                            tagName: String(tag || "div").toUpperCase(),
                            id: opts.id || "",
                            value: opts.value || "",
                            hidden: false,
                            placeholder: "",
                            textContent: "",
                            children: ch,
                            childNodes: ch,
                            dataset: {},
                            style: { setProperty() {}, getPropertyValue: () => "", removeProperty() {}, opacity: "", display: "" },
                            classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
                            setAttribute() {}, getAttribute: () => null, removeAttribute() {},
                            appendChild(c) { ch.push(c); return c; },
                            prepend(c) { ch.unshift(c); },
                            append(...ns) { ch.push(...ns); },
                            contains(target) { return target === el || ch.some((c) => c === target || c.contains?.(target)); },
                            addEventListener() {},
                            querySelector: () => null,
                            querySelectorAll: () => [],
                            getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 24, bottom: 24, right: 100 }),
                            get innerHTML() { return _html; },
                            set innerHTML(v) {
                                _html = String(v || "");
                                if (el.id === "vault-hub-card" && _html.includes('id="vh-rule-text"')) {
                                    ruleTextareaDom = mkShEl("textarea", { id: "vh-rule-text", value: ruleEdValue46 });
                                    el.children.length = 0;
                                    el.children.push(ruleTextareaDom);
                                } else if (el.id === "vault-hub-card") {
                                    ruleTextareaDom = null;
                                }
                            },
                        };
                        return el;
                    };
                    const vhDocEl = mkShEl("html");
                    const vhBody = mkShEl("body");
                    const vhCard = mkShEl("div", { id: "vault-hub-card" });
                    const vhModal = mkShEl("div", { id: "vault-hub-modal" });
                    const vhStatsBody46 = mkShEl("div", { id: "stats-body" });
                    vhModal.appendChild(vhCard);
                    const vhEls = new Map([
                        ["vault-hub-card", vhCard],
                        ["vault-hub-modal", vhModal],
                        ["bg-video", mkShEl("video", { id: "bg-video" })],
                        ["bg-img", mkShEl("img", { id: "bg-img" })],
                        ["banner", mkShEl("div", { id: "banner" })],
                        ["banner-text", mkShEl("span", { id: "banner-text" })],
                        ["grid", mkShEl("div", { id: "grid" })],
                        ["hdr-title", mkShEl("h1", { id: "hdr-title" })],
                        ["hdr-sub", mkShEl("p", { id: "hdr-sub" })],
                        ["stats-body", vhStatsBody46],
                        ["stats-drawer", mkShEl("div", { id: "stats-drawer" })],
                        ["new-label", mkShEl("input", { id: "new-label" })],
                        ["lbl-add", mkShEl("span", { id: "lbl-add" })],
                        ["btn-lang", mkShEl("button", { id: "btn-lang" })],
                        ["add-form", mkShEl("form", { id: "add-form" })],
                    ]);
                    const pickerVisListeners46 = [];
                    const vhDoc = {
                        documentElement: vhDocEl,
                        head: mkShEl("head"),
                        body: vhBody,
                        hidden: false,
                        get activeElement() { return ruleTextareaDom; },
                        createElement: (t) => mkShEl(t),
                        getElementById: (id) => (id === "vh-rule-text" ? ruleTextareaDom : (vhEls.get(id) || null)),
                        querySelector: () => null,
                        querySelectorAll: () => [],
                        addEventListener(ev, fn) { if (ev === "visibilitychange") pickerVisListeners46.push(fn); },
                    };
                    const vhSandbox = {
                        window: {
                            innerWidth: 1280, innerHeight: 800,
                            matchMedia: () => ({ matches: true, addEventListener() {} }),
                            addEventListener() {},
                            CustomEvent: MockCustomEvent,
                        },
                        document: vhDoc,
                        EventSource: class {
                            addEventListener(ev, fn) { vhEvents46.set(ev, fn); }
                            close() {}
                        },
                        fetch: (url) => {
                            const u = String(url);
                            if (u.includes("/vault/tree")) { vaultTreeFetches46++; return Promise.resolve({ json: () => Promise.resolve({ ok: true, shared: {}, profiles: { acc_priv: { override: true, skills: [], plugins: [], rules: [] } } }) }); }
                            if (u.includes("/vault/projects")) return Promise.resolve({ json: () => Promise.resolve({ projects: [] }) });
                            if (u.includes("/vault/file")) return mockVaultFileHandler46(u);
                            if (u.includes("/vault/history")) return Promise.resolve({ json: () => Promise.resolve({ ok: true, versions: [] }) });
                            if (u.includes("/stats/summary")) return mockStatsHandler46(u);
                            if (u.includes("/accounts/list")) return Promise.resolve({ json: () => Promise.resolve({ accounts: mockAccounts46 }) });
                            if (u.includes("/config")) return Promise.resolve({ json: () => Promise.resolve(mockConfig46) });
                            return Promise.resolve({ json: () => Promise.resolve({ videos: [], fonts: [] }) });
                        },
                        setTimeout: () => 1, clearTimeout() {}, setInterval: () => 1,
                        console,
                        Math, Date, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, Promise, parseInt, parseFloat, isFinite, isNaN, encodeURIComponent,
                    };
                    vhSandbox.window.window = vhSandbox.window;
                    vhSandbox.window.document = vhDoc;
                    vhSandbox.globalThis = vhSandbox;
                    vm.runInNewContext(pickerScript46, vhSandbox);
                    await new Promise((r) => setImmediate(r));
                    await new Promise((r) => setImmediate(r));

                    // Open Vault Hub on "rules" via SSE, verify rule textarea mounts & isn't wiped on SSE "accounts" render
                    const openHubHandler46 = vhEvents46.get("vault-open-hub");
                    assert(typeof openHubHandler46 === "function", "SSE vault-open-hub handler must register");
                    openHubHandler46({ data: JSON.stringify({ tab: "rules" }) });
                    await new Promise((r) => setImmediate(r));
                    await new Promise((r) => setImmediate(r));
                    const prevTextareaRef = ruleTextareaDom;
                    assert(prevTextareaRef, "Rules tab must mount #vh-rule-text");

                    const accHandler46 = vhEvents46.get("accounts");
                    assert(typeof accHandler46 === "function");
                    // Emit SSE while rules editor is focused -> must NOT throw & must NOT recreate #vh-rule-text DOM node
                    accHandler46({ data: JSON.stringify({ accounts: [{ id: "default", displayName: "Two" }] }) });
                    await new Promise((r) => setImmediate(r));
                    assert.strictEqual(ruleTextareaDom, prevTextareaRef, "Background SSE render must NOT destroy active #vh-rule-text node");

                    // Switch to "skills", emit SSE accounts -> vaultHubState.open triggers background /vault/tree reload cleanly (no ReferenceError)
                    openHubHandler46({ data: JSON.stringify({ tab: "skills" }) });
                    await new Promise((r) => setImmediate(r));
                    await new Promise((r) => setImmediate(r));
                    assert.strictEqual(ruleTextareaDom, null, "Switching to skills tab should unmount #vh-rule-text");
                    const fetchesBeforeSkillsSse = vaultTreeFetches46;
                    accHandler46({ data: JSON.stringify({ accounts: [{ id: "default", displayName: "Three" }] }) });
                    await new Promise((r) => setImmediate(r));
                    assert(vaultTreeFetches46 > fetchesBeforeSkillsSse, "accounts SSE with vaultHubState.open on skills tab must trigger /vault/tree refresh cleanly");

                    // P1-03: Picker Vault Hub privacy blur/mask for email, winUser, dropdown labels, copy targets & hardcodedUserPaths
                    mockAccounts46 = [
                        { id: "acc_priv", email: "secret.user@example.com", winUser: "AgyAcc_Secret1", isolated: true, isolationReady: true },
                    ];
                    const cfgHandler46 = vhEvents46.get("config");
                    assert(typeof cfgHandler46 === "function");
                    cfgHandler46({ data: JSON.stringify({ privacyMode: true, privacyHideStyle: "blur", privacyHidePaths: true }) });
                    const samplePrivPath46 = ["C:", "Users", "SecretAlice", "proj"].join("\\");
                    mockVaultFileHandler46 = () => Promise.resolve({
                        json: () => Promise.resolve({
                            ok: true,
                            content: "# Rule",
                            hardcodedUserPaths: [samplePrivPath46],
                        }),
                    });
                    accHandler46({ data: JSON.stringify({ accounts: mockAccounts46 }) });
                    await new Promise((r) => setImmediate(r));
                    await new Promise((r) => setImmediate(r));

                    // Render skills list view -> email + winUser must only appear inside .vault-priv
                    openHubHandler46({ data: JSON.stringify({ tab: "skills" }) });
                    await new Promise((r) => setImmediate(r));
                    await new Promise((r) => setImmediate(r));
                    const strippedBlurSkills = vhCard.innerHTML.replace(/<span class="vault-priv">[\s\S]*?<\/span>/g, "");
                    assert(vhCard.innerHTML.includes('<span class="vault-priv">secret.user@example.com</span>'), "P1-03: Email in Picker Vault skills tab must be blurred");
                    assert(vhCard.innerHTML.includes('<span class="vault-priv">AgyAcc_Secret1</span>'), "P1-03: winUser in Picker Vault skills tab must be blurred");
                    assert(!strippedBlurSkills.includes("secret.user@example.com") && !strippedBlurSkills.includes("AgyAcc_Secret1"), "P1-03: Raw email/winUser must NOT leak outside .vault-priv");

                    // Render rules tab -> dropdown options + fileNotice hardcodedUserPaths must be wrapped
                    openHubHandler46({ data: JSON.stringify({ tab: "rules" }) });
                    await new Promise((r) => setImmediate(r));
                    await new Promise((r) => setImmediate(r));
                    const strippedBlurRules = vhCard.innerHTML.replace(/<span class="vault-priv">[\s\S]*?<\/span>/g, "");
                    assert(!strippedBlurRules.includes("secret.user@example.com"), "P1-03: Rule dropdown must not leak raw email");
                    assert(!strippedBlurRules.includes("SecretAlice"), "P1-03: Rule fileNotice must not leak raw hardcodedUserPaths");

                    // Mask mode -> winUser becomes AgyAcc_***
                    cfgHandler46({ data: JSON.stringify({ privacyMode: true, privacyHideStyle: "mask", privacyHidePaths: true }) });
                    openHubHandler46({ data: JSON.stringify({ tab: "skills" }) });
                    await new Promise((r) => setImmediate(r));
                    await new Promise((r) => setImmediate(r));
                    assert(!vhCard.innerHTML.includes("AgyAcc_Secret1"), "P1-03: Mask mode must not contain raw winUser");
                    assert(vhCard.innerHTML.includes("AgyAcc_***"), "P1-03: Mask mode must render AgyAcc_***");

                    // P1-19: Stale loadVaultRuleFile & loadUsageStats resolution order guards
                    const pickerApi46 = vhSandbox.window.__agyPickerApi;
                    assert(pickerApi46 && typeof pickerApi46.loadVaultRuleFile === "function", "Picker must expose __agyPickerApi");
                    let resSlowRule, resFastRule;
                    mockVaultFileHandler46 = (u) => {
                        if (u.includes("SLOW.md")) return new Promise((r) => { resSlowRule = (body) => r({ json: () => Promise.resolve(body) }); });
                        return new Promise((r) => { resFastRule = (body) => r({ json: () => Promise.resolve(body) }); });
                    };
                    const pSlow = pickerApi46.loadVaultRuleFile("shared", "default", "rules/SLOW.md");
                    const pFast = pickerApi46.loadVaultRuleFile("shared", "default", "rules/FAST.md");
                    resFastRule({ ok: true, content: "# Fast Fresh Content" });
                    await pFast;
                    resSlowRule({ ok: true, content: "# Stale Old Content" });
                    await pSlow;
                    assert.strictEqual(pickerApi46.getVaultHubState().ruleContent, "# Fast Fresh Content", "P1-19: Slow stale rule fetch must NOT overwrite newer fast response");

                    let resSlowStats, resFastStats;
                    mockStatsHandler46 = (u) => {
                        if (u.includes("days=7")) return new Promise((r) => { resSlowStats = (body) => r({ json: () => Promise.resolve(body) }); });
                        return new Promise((r) => { resFastStats = (body) => r({ json: () => Promise.resolve(body) }); });
                    };
                    pickerApi46.setStatsDays(7);
                    const stSlow = pickerApi46.loadUsageStats();
                    pickerApi46.setStatsDays(30);
                    const stFast = pickerApi46.loadUsageStats();
                    resFastStats({ ok: true, days: 30, totals: { prompts: 99 } });
                    await stFast;
                    resSlowStats({ ok: true, days: 7, totals: { prompts: 1 } });
                    await stSlow;
                    assert.strictEqual(pickerApi46.getStatsSummary()?.days, 30, "P1-19: Slow stale stats fetch must NOT overwrite newer stats summary");

                    // Audit regression: sharedTheme visibilitychange clears agyModHeld even after __agyHostModSync
                    const visListeners46 = [];
                    const origVhDocAdd = vhDoc.addEventListener;
                    vhDoc.addEventListener = (ev, fn) => { if (ev === "visibilitychange") visListeners46.push(fn); };
                    const stModWinListeners = new Map();
                    const sbShared = {
                        window: {
                            addEventListener(ev, fn) { stModWinListeners.set(ev, fn); },
                            matchMedia: () => ({ matches: true, addEventListener() {} }),
                            CustomEvent: MockCustomEvent,
                        },
                        document: {
                            documentElement: mkShEl("html"),
                            hidden: false,
                            addEventListener(ev, fn) { if (ev === "visibilitychange") visListeners46.push(fn); },
                        },
                        console, Math, Date, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, Promise,
                    };
                    sbShared.window.window = sbShared.window;
                    sbShared.globalThis = sbShared;
                    const sharedSrc = fs.readFileSync(path.join(ROOT, "customization/agy/core/colorContrast.js"), "utf8")
                        + "\n" + fs.readFileSync(path.join(ROOT, "customization/agy/shell/sharedTheme.js"), "utf8");
                    vm.runInNewContext(sharedSrc, sbShared);
                    stModWinListeners.get("agy-mod-held")?.({ detail: { held: true, source: "host" } });
                    sbShared.document.hidden = true;
                    visListeners46.forEach((fn) => fn());
                    assert.strictEqual(sbShared.document.documentElement.dataset.agyModHeld, "0", "visibilitychange hidden must clear agyModHeld even with __agyHostModSync");
                    vhDoc.addEventListener = origVhDocAdd;

                    // Audit regression: handleOpenWorkspaceGrant awaits ACL grant before returning picked path
                    const schemeIpcPathReg = require.resolve(path.join(ROOT, "customization/agy/host/schemeAndIpc.js"));
                    delete require.cache[schemeIpcPathReg];
                    const schemeIpcReg = require(schemeIpcPathReg);
                    const accStoreForGrant = require(path.join(ROOT, "customization/agy/services/accountsStore.js"));
                    const origGrantFn = accStoreForGrant.grantFolderAccessForAccount;
                    const origTmSvc = bootstrap.getService("tabManager");
                    let grantCompleted = false;
                    accStoreForGrant.grantFolderAccessForAccount = async () => {
                        await new Promise((r) => setTimeout(r, 30));
                        grantCompleted = true;
                    };
                    bootstrap.registerService("tabManager", { getAccountIdForWebContents: () => "acc_grant_test" });
                    try {
                        const pickedOut = await schemeIpcReg.handleOpenWorkspaceGrant({}, "C:\\Work\\Proj", "");
                        assert.strictEqual(pickedOut, "C:\\Work\\Proj");
                        assert.strictEqual(grantCompleted, true, "handleOpenWorkspaceGrant must await grantFolderAccessForAccount");
                    } finally {
                        accStoreForGrant.grantFolderAccessForAccount = origGrantFn;
                        bootstrap.registerService("tabManager", origTmSvc);
                        delete require.cache[schemeIpcPathReg];
                    }

                    // Audit regression: picker bgVideo pauses on document.hidden visibilitychange
                    const bgVidMock46 = vhEls.get("bg-video");
                    let bgVidPaused46 = 0;
                    bgVidMock46.pause = () => { bgVidPaused46++; };
                    bgVidMock46.play = async () => {};
                    bgVidMock46.style.display = "block";
                    vhDoc.hidden = true;
                    pickerVisListeners46.forEach((fn) => fn());
                    assert(bgVidPaused46 >= 1, "Picker bg-video must pause when document becomes hidden");

                    // Audit regression: appLifecycle multi-deep-link FIFO per account + cold-start when accounts plugin disabled
                    const appLifePathDl = require.resolve(path.join(ROOT, "customization/agy/host/appLifecycle.js"));
                    const tmPathDl = require.resolve(path.join(ROOT, "customization/agy/services/tabManager.js"));
                    const phDl = require(path.join(ROOT, "customization/agy/core/pluginHost.js"));
                    const origIsEnabledDl = phDl.isPluginEnabled;
                    delete require.cache[appLifePathDl];
                    const appLifeDl = require(appLifePathDl);
                    const tmDl = require(tmPathDl);
                    const prevHasWinDl = tmDl.hasMainWindow;
                    const prevGetMwDl = tmDl.getMainWindow;
                    const prevGetWcDl = tmDl.getTabWebContents;
                    const prevOpenAccDl = tmDl.openOrActivateAccount;
                    const prevGetAccIdWcDl = tmDl.getAccountIdForWebContents;
                    const prevCreateWinDl = tmDl.createMainTabWindow;
                    const dlCreatedWins = [];
                    let pendingFallbackDl = null;
                    tmDl.hasMainWindow = () => false;
                    tmDl.getMainWindow = () => null;
                    tmDl.getTabWebContents = () => null;
                    tmDl.openOrActivateAccount = async () => ({ ok: true });
                    tmDl.getAccountIdForWebContents = () => "acc_fifo";
                    tmDl.createMainTabWindow = async (sm, opts) => { dlCreatedWins.push({ sm, opts }); };
                    appLifeDl._setActiveStorageManagerForTest({ id: "sm_dl" });
                    phDl.isPluginEnabled = (id) => id === "accounts";
                    try {
                        tmDl.recordOAuthInitiator("acc_fifo", "https://accounts.google.com/o/oauth2/v2/auth?state=s1", Date.now());
                        tmDl.recordOAuthInitiator("acc_fifo", "https://accounts.google.com/o/oauth2/v2/auth?state=s2", Date.now());
                        appLifeDl.handleSecondInstanceDeepLink("antigravity://oauth?state=s1", {
                            app: { focus() {} }, protocol: "antigravity", isOAuthSuccessLink: () => true,
                            setPendingDeepLink: (v) => { pendingFallbackDl = v; },
                        });
                        appLifeDl.handleSecondInstanceDeepLink("antigravity://oauth?state=s2", {
                            app: { focus() {} }, protocol: "antigravity", isOAuthSuccessLink: () => true,
                            setPendingDeepLink: (v) => { pendingFallbackDl = v; },
                        });
                        const evFifo = { sender: { id: 901 } };
                        const firstDl = appLifeDl.resolveDeepLinkGetStored(evFifo, {
                            getPendingDeepLink: () => pendingFallbackDl,
                            setPendingDeepLink: (v) => { pendingFallbackDl = v; },
                            isRemoteContents: () => false,
                            isAuthorizedHubMainFrameEvent: () => true,
                        });
                        const secondDl = appLifeDl.resolveDeepLinkGetStored(evFifo, {
                            getPendingDeepLink: () => pendingFallbackDl,
                            setPendingDeepLink: (v) => { pendingFallbackDl = v; },
                            isRemoteContents: () => false,
                            isAuthorizedHubMainFrameEvent: () => true,
                        });
                        assert.strictEqual(firstDl, "antigravity://oauth?state=s1", "First queued deep-link must resolve first");
                        assert.strictEqual(secondDl, "antigravity://oauth?state=s2", "Second queued deep-link must NOT be clobbered by first");

                        // Accounts plugin disabled -> resolveDeepLinkGetStored still delivers single-window fallback deep-link
                        phDl.isPluginEnabled = () => false;
                        tmDl.getAccountIdForWebContents = () => "";
                        let singleWinPending = { url: "antigravity://oauth?state=single", accountId: "default", oauthTokenId: "" };
                        const singleRes = appLifeDl.resolveDeepLinkGetStored({ sender: { id: 902 } }, {
                            getPendingDeepLink: () => singleWinPending,
                            setPendingDeepLink: (v) => { singleWinPending = v; },
                            isRemoteContents: () => false,
                            isAuthorizedHubMainFrameEvent: () => true,
                        });
                        assert.strictEqual(singleRes, "antigravity://oauth?state=single", "Disabled accounts plugin must still allow single-window deep-link consumption");
                    } finally {
                        tmDl.hasMainWindow = prevHasWinDl;
                        tmDl.getMainWindow = prevGetMwDl;
                        tmDl.getTabWebContents = prevGetWcDl;
                        tmDl.openOrActivateAccount = prevOpenAccDl;
                        tmDl.getAccountIdForWebContents = prevGetAccIdWcDl;
                        tmDl.createMainTabWindow = prevCreateWinDl;
                        phDl.isPluginEnabled = origIsEnabledDl;
                        appLifeDl._setActiveStorageManagerForTest(null);
                        delete require.cache[appLifePathDl];
                    }
                }
            } finally {
                bootstrap.stopLocalServer();
            }

            // [24/24] Picker hidden-tab render skip + visible flush & Tabbar play icon diffing
            {
                console.log("[24/24] Testing Picker background-tab render skip & Tabbar player icon diffing...");
                const pickerHtml24 = shell.renderPickerHtml(40124, "tok_sh_24");
                const pickerScriptMatch24 = /<script>([\s\S]*)<\/script>/.exec(pickerHtml24);
                assert(pickerScriptMatch24, "Picker HTML must include inline script");
                let pickerGridClearCount24 = 0;
                const pWinListeners24 = new Map();
                const pSse24 = new Map();
                const pTimers24 = [];
                const pIntervals24 = [];
                const mkShEl24 = (tag, id = "") => {
                    const attrs = new Map();
                    const ch = [];
                    const cls = new Set();
                    const el = {
                        nodeType: 1, tagName: String(tag).toUpperCase(), id, children: ch, dataset: {},
                        isConnected: true, hidden: false, value: "", placeholder: "", textContent: "",
                        style: { display: "", visibility: "", opacity: "", left: "", top: "", background: "", filter: "", objectFit: "", setProperty() {}, removeProperty() {} },
                        classList: {
                            add(...c) { c.forEach((x) => cls.add(x)); },
                            remove(...c) { c.forEach((x) => cls.delete(x)); },
                            toggle(c, f) { const on = f !== undefined ? !!f : !cls.has(c); if (on) cls.add(c); else cls.delete(c); return on; },
                            contains: (c) => cls.has(c),
                        },
                        get innerHTML() { return ""; },
                        set innerHTML(v) { if (id === "grid" && v === "") pickerGridClearCount24++; },
                        setAttribute(k, v) { attrs.set(k, String(v)); },
                        getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
                        removeAttribute(k) { attrs.delete(k); },
                        appendChild(c) { ch.push(c); return c; },
                        append(...ns) { ns.forEach((c) => ch.push(c)); },
                        getBoundingClientRect: () => ({ left: 10, top: 10, width: 100, height: 30, right: 110, bottom: 40 }),
                        addEventListener() {}, removeEventListener() {},
                        querySelectorAll: () => [], querySelector: () => null,
                        contains: () => false, closest: () => null, matches: () => false,
                        focus() {}, blur() {}, reset() {}, pause() {}, play: () => Promise.resolve(), load() {},
                    };
                    return el;
                };
                const pElMap24 = new Map();
                const pDoc24 = {
                    documentElement: mkShEl24("html"), body: mkShEl24("body"), hidden: false,
                    createElement: (t) => mkShEl24(t),
                    getElementById: (id) => {
                        if (!pElMap24.has(id)) pElMap24.set(id, mkShEl24("div", id));
                        return pElMap24.get(id);
                    },
                    querySelector: () => null, querySelectorAll: () => [],
                    addEventListener() {}, removeEventListener() {},
                };
                const sbP24 = {
                    window: {
                        document: pDoc24, innerWidth: 1280, innerHeight: 800,
                        addEventListener(ev, fn) { if (!pWinListeners24.has(ev)) pWinListeners24.set(ev, []); pWinListeners24.get(ev).push(fn); },
                        removeEventListener() {},
                        dispatchEvent() {},
                    },
                    document: pDoc24,
                    EventSource: class { addEventListener(ev, fn) { pSse24.set(ev, fn); } close() {} },
                    fetch: () => Promise.resolve({ json: () => Promise.resolve({ videos: [], fonts: [], accounts: [{ id: "default", displayName: "One" }] }) }),
                    setTimeout: (fn, ms) => { const h = setTimeout(fn, ms); pTimers24.push(h); return h; }, clearTimeout,
                    setInterval: (fn, ms) => { const h = setInterval(fn, ms); pIntervals24.push(h); return h; }, clearInterval,
                    requestAnimationFrame: () => 1, cancelAnimationFrame() {},
                    localStorage: { getItem: () => null, setItem() {} },
                    CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
                    URL, Date, Math, Number, String, Boolean, Array, Object, Set, Map, JSON, Promise, RegExp, encodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
                };
                sbP24.window.window = sbP24.window;
                vm.runInNewContext(pickerScriptMatch24[1], sbP24, { filename: "picker.perf24.test.js" });
                // Hide picker (simulating switching into an IDE account tab)
                for (const fn of pWinListeners24.get("agy-tab-visibility") || []) fn({ detail: { visible: false } });
                pickerGridClearCount24 = 0;
                pSse24.get("accounts")?.({ data: JSON.stringify({ activeId: "a2", viewMode: "tab", accounts: [{ id: "default", displayName: "One", tabOpen: true }, { id: "a2", displayName: "Two" }] }) });
                pSse24.get("config")?.({ data: JSON.stringify({ lang: "en" }) });
                assert.strictEqual(pickerGridClearCount24, 0, "Picker must NOT rebuild #grid while hidden in background");
                for (const fn of pWinListeners24.get("agy-tab-visibility") || []) fn({ detail: { visible: true } });
                assert.strictEqual(pickerGridClearCount24, 1, "Picker must flush deferred render() ONCE when becoming visible again");
                pTimers24.forEach((h) => clearTimeout(h));
                pIntervals24.forEach((h) => clearInterval(h));

                // Tabbar play button icon diffing on repeated media SSE
                const tbHtml24 = shell.renderTabBarHtml(40124, "tok_sh_24");
                const tbScriptMatch24 = /<script>([\s\S]*)<\/script>/.exec(tbHtml24);
                assert(tbScriptMatch24, "Tabbar HTML must include inline script");
                let playHtmlWrites24 = 0;
                const tbSse24 = new Map();
                const tbTimers24 = [];
                const tbIntervals24 = [];
                const tbMap24 = new Map();
                const mkTbEl24 = (tag, id = "") => {
                    const attrs = new Map();
                    const cls = new Set();
                    let _html = "";
                    return {
                        nodeType: 1, tagName: String(tag).toUpperCase(), id, children: [], dataset: {},
                        style: { display: "", background: "", setProperty() {} },
                        get className() { return Array.from(cls).join(" "); },
                        set className(v) { cls.clear(); String(v || "").split(/\s+/).filter(Boolean).forEach((x) => cls.add(x)); },
                        classList: {
                            add(...c) { c.forEach((x) => cls.add(x)); },
                            remove(...c) { c.forEach((x) => cls.delete(x)); },
                            toggle(c, f) { const on = f !== undefined ? !!f : !cls.has(c); if (on) cls.add(c); else cls.delete(c); return on; },
                            contains: (c) => cls.has(c),
                        },
                        get innerHTML() { return _html; },
                        set innerHTML(v) { if (id === "tb-pl-play") playHtmlWrites24++; _html = String(v); },
                        setAttribute(k, v) { attrs.set(k, String(v)); },
                        getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
                        removeAttribute(k) { attrs.delete(k); },
                        appendChild(c) { this.children.push(c); return c; },
                        append(...ns) { ns.forEach((c) => this.appendChild(c)); },
                        addEventListener() {}, removeEventListener() {},
                        getBoundingClientRect: () => ({ left: 10, top: 10, width: 100, height: 24, right: 110, bottom: 34 }),
                        querySelectorAll: () => [], querySelector: () => null,
                        contains: () => false, closest: () => null,
                    };
                };
                const tbDoc24 = {
                    documentElement: mkTbEl24("html"), body: mkTbEl24("body"), hidden: false,
                    createElement: (t) => mkTbEl24(t),
                    getElementById: (id) => {
                        if (!tbMap24.has(id)) tbMap24.set(id, mkTbEl24("div", id));
                        return tbMap24.get(id);
                    },
                    querySelector: (s) => (s === ".bar" ? tbDoc30.getElementById("bar") : null), querySelectorAll: () => [], addEventListener() {}, removeEventListener() {},
                };
                const sbTb24 = {
                    window: { document: tbDoc24, innerWidth: 1280, addEventListener() {}, removeEventListener() {}, dispatchEvent() {} },
                    document: tbDoc24,
                    EventSource: class { addEventListener(ev, fn) { tbSse24.set(ev, fn); } close() {} },
                    fetch: () => Promise.resolve({ json: () => Promise.resolve({}) }),
                    requestAnimationFrame: () => 1, cancelAnimationFrame() {},
                    setTimeout: (fn, ms) => { const h = setTimeout(fn, ms); tbTimers24.push(h); return h; }, clearTimeout,
                    setInterval: (fn, ms) => { const h = setInterval(fn, ms); tbIntervals24.push(h); return h; }, clearInterval,
                    Date, Math, Number, String, Boolean, Array, Object, Set, Map, JSON, Promise, RegExp, encodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
                };
                sbTb24.window.window = sbTb24.window;
                vm.runInNewContext(tbScriptMatch24[1], sbTb24, { filename: "tabbar.perf24.test.js" });
                tbSse24.get("media")?.({ data: JSON.stringify({ title: "Song A", artist: "Artist", status: "Playing", pos: 10, dur: 120 }) });
                const writesAfterPlayStart = playHtmlWrites24;
                assert(writesAfterPlayStart >= 1, "Initial playing status must render pause icon");
                tbSse24.get("media")?.({ data: JSON.stringify({ title: "Song A", artist: "Artist", status: "Playing", pos: 12, dur: 120 }) });
                tbSse24.get("media")?.({ data: JSON.stringify({ title: "Song A", artist: "Artist", status: "Playing", pos: 15, dur: 120 }) });
                assert.strictEqual(playHtmlWrites24, writesAfterPlayStart, "Repeated Playing media progress updates must NOT rewrite #tb-pl-play innerHTML");
                tbTimers24.forEach((h) => clearTimeout(h));
                tbIntervals24.forEach((h) => clearInterval(h));
            }

            // [25/25] Tabbar active-tab fast highlight (zero innerHTML rebuild on tab switch) & Picker openShellCselectMenu read-before-write
            {
                console.log("[25/25] Testing Tabbar active-tab zero-rebuild switching & Picker cselect read-before-write...");
                const tbHtml25 = shell.renderTabBarHtml(40125, "tok_sh_25");
                const tbScriptMatch25 = /<script>([\s\S]*)<\/script>/.exec(tbHtml25);
                assert(tbScriptMatch25, "Tabbar HTML must include inline script");
                let tabsInnerClears25 = 0;
                const tbSse25 = new Map();
                const tbTimers25 = [];
                const tbIntervals25 = [];
                const tbMap25 = new Map();
                const mkTbEl25 = (tag, id = "") => {
                    const attrs = new Map();
                    const cls = new Set();
                    let _html = "";
                    const el = {
                        nodeType: 1, tagName: String(tag).toUpperCase(), id, children: [], dataset: {},
                        style: { display: "", background: "", setProperty() {} },
                        get className() { return Array.from(cls).join(" "); },
                        set className(v) { cls.clear(); String(v || "").split(/\s+/).filter(Boolean).forEach((x) => cls.add(x)); },
                        classList: {
                            add(...c) { c.forEach((x) => cls.add(x)); },
                            remove(...c) { c.forEach((x) => cls.delete(x)); },
                            toggle(c, f) { const on = f !== undefined ? !!f : !cls.has(c); if (on) cls.add(c); else cls.delete(c); return on; },
                            contains: (c) => cls.has(c),
                        },
                        get innerHTML() { return _html; },
                        set innerHTML(v) { if (id === "tabs" && v === "") tabsInnerClears25++; if (v === "") this.children.length = 0; _html = String(v); },
                        setAttribute(k, v) { attrs.set(k, String(v)); },
                        getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
                        removeAttribute(k) { attrs.delete(k); },
                        appendChild(c) { this.children.push(c); return c; },
                        append(...ns) { ns.forEach((c) => this.appendChild(c)); },
                        addEventListener() {}, removeEventListener() {},
                        getBoundingClientRect: () => ({ left: 10, top: 10, width: 100, height: 24, right: 110, bottom: 34 }),
                        querySelectorAll: () => [], querySelector: () => null,
                        contains: () => false, closest: () => null,
                    };
                    return el;
                };
                const tbDoc25 = {
                    documentElement: mkTbEl25("html"), body: mkTbEl25("body"), hidden: false,
                    createElement: (t) => mkTbEl25(t),
                    getElementById: (id) => {
                        if (!tbMap25.has(id)) tbMap25.set(id, mkTbEl25("div", id));
                        return tbMap25.get(id);
                    },
                    querySelector: (s) => (s === ".bar" ? tbDoc30.getElementById("bar") : null), querySelectorAll: () => [], addEventListener() {}, removeEventListener() {},
                };
                const sbTb25 = {
                    window: { document: tbDoc25, innerWidth: 1280, addEventListener() {}, removeEventListener() {}, dispatchEvent() {} },
                    document: tbDoc25,
                    EventSource: class { addEventListener(ev, fn) { tbSse25.set(ev, fn); } close() {} },
                    fetch: () => Promise.resolve({ json: () => Promise.resolve({}) }),
                    requestAnimationFrame: () => 1, cancelAnimationFrame() {},
                    setTimeout: (fn, ms) => { const h = setTimeout(fn, ms); tbTimers25.push(h); return h; }, clearTimeout,
                    setInterval: (fn, ms) => { const h = setInterval(fn, ms); tbIntervals25.push(h); return h; }, clearInterval,
                    Date, Math, Number, String, Boolean, Array, Object, Set, Map, JSON, Promise, RegExp, encodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
                };
                sbTb25.window.window = sbTb25.window;
                vm.runInNewContext(tbScriptMatch25[1], sbTb25, { filename: "tabbar.perf25.test.js" });
                tbSse25.get("accounts")?.({
                    data: JSON.stringify({
                        activeId: "a1", viewMode: "tab", openTabOrder: ["a1", "a2"],
                        accounts: [{ id: "a1", displayName: "One" }, { id: "a2", displayName: "Two" }],
                    }),
                });
                const tabsEl25 = tbMap25.get("tabs");
                const clearsAfterMount = tabsInnerClears25;
                assert(tabsEl25.children.length >= 2, "Initial tab list mount renders #tabs");
                const firstTabRef = tabsEl25.children[0];
                const secondTabRef = tabsEl25.children[1];
                assert(firstTabRef.classList.contains("active") && !secondTabRef.classList.contains("active"));

                // Switch active tab a1 -> a2 via SSE: must toggle .active WITHOUT clearing/recreating #tabs!
                tbSse25.get("accounts")?.({
                    data: JSON.stringify({
                        activeId: "a2", viewMode: "tab", openTabOrder: ["a1", "a2"],
                        accounts: [{ id: "a1", displayName: "One" }, { id: "a2", displayName: "Two" }],
                    }),
                });
                assert.strictEqual(tabsInnerClears25, clearsAfterMount, "Switching active tab must NOT rebuild #tabs innerHTML");
                assert.strictEqual(tabsEl25.children[0], firstTabRef, "Keyed TabBar reconciler must preserve #tabs[0] DOM identity");
                assert.strictEqual(tabsEl25.children[1], secondTabRef, "Keyed TabBar reconciler must preserve #tabs[1] DOM identity");
                assert(!firstTabRef.classList.contains("active") && secondTabRef.classList.contains("active"), "Active tab switch must update .active class in-place");
                tbTimers25.forEach((h) => clearTimeout(h));
                tbIntervals25.forEach((h) => clearInterval(h));

                // Picker openShellCselectMenu must read getBoundingClientRect BEFORE closing open menus
                const pickerSrc25 = fs.readFileSync(path.join(ROOT, "customization/agy/shell/picker.js"), "utf8");
                const fnMatch25 = /function openShellCselectMenu\([\s\S]*?\n\}/.exec(pickerSrc25);
                assert(fnMatch25, "openShellCselectMenu must exist in picker.js");
                const fnBody25 = fnMatch25[0].replace(/\/\/[^\n]*/g, "");
                const bcrPos = fnBody25.indexOf("getBoundingClientRect");
                const closePos = fnBody25.indexOf("closeShellCselectMenus(");
                assert(bcrPos > 0 && closePos > bcrPos, "picker.js openShellCselectMenu must batch getBoundingClientRect reads BEFORE closeShellCselectMenus()");
            }
            {
                console.log("[26/26] Testing Picker initialVisible=false deferred video & hidden decoder detach...");
                const shRenderer26 = require(path.join(ROOT, "customization/agy/shell/shellRenderer.js"));
                const pickerHtml26 = shRenderer26.renderPickerHtml(40126, "tok_sh_26", {
                    getAccountsSnapshot: () => ({ activeId: "a1", viewMode: "tab", openTabOrder: ["a1"], accounts: [{ id: "a1", displayName: "One" }], platform: process.platform }),
                });
                assert(pickerHtml26.includes('"initialVisible":false'), "shellRenderer must emit initialVisible:false for Picker when viewMode is 'tab'");
                const pickerScriptMatch26 = /<script>([\s\S]*)<\/script>/.exec(pickerHtml26);
                assert(pickerScriptMatch26, "Picker HTML must include inline script");
                const pWinListeners26 = new Map();
                const pTimers26 = [];
                const pIntervals26 = [];
                const pickerVidOps26 = [];
                const pElMap26 = new Map();
                let pBgVideo26 = null;
                const mkShEl26 = (tag, id = "") => {
                    const attrs = new Map();
                    const cls = new Set();
                    let _src = "";
                    const el = {
                        nodeType: 1, tagName: String(tag).toUpperCase(), id, children: [], dataset: {},
                        videoWidth: 1280, videoHeight: 720, duration: 10, currentTime: 1.5, paused: true, poster: "",
                        style: { display: "", opacity: "", filter: "", objectFit: "", setProperty() {}, getPropertyValue: () => "" },
                        get src() { return _src; },
                        set src(v) { _src = String(v || ""); if (el === pBgVideo26) pickerVidOps26.push("setSrc:" + _src); },
                        classList: {
                            add(...c) { c.forEach((x) => cls.add(x)); },
                            remove(...c) { c.forEach((x) => cls.delete(x)); },
                            toggle(c, f) { const on = f !== undefined ? !!f : !cls.has(c); if (on) cls.add(c); else cls.delete(c); return on; },
                            contains: (c) => cls.has(c),
                        },
                        innerHTML: "", textContent: "",
                        setAttribute(k, v) { if (k === "src") _src = String(v || ""); attrs.set(k, String(v)); },
                        getAttribute(k) { return k === "src" ? (_src || null) : (attrs.has(k) ? attrs.get(k) : null); },
                        removeAttribute(k) { if (k === "src") { _src = ""; if (el === pBgVideo26) pickerVidOps26.push("removeSrc"); } attrs.delete(k); },
                        hasAttribute: (k) => (k === "src" ? Boolean(_src) : attrs.has(k)),
                        appendChild(c) { el.children.push(c); return c; },
                        append(...ns) { ns.forEach((c) => el.appendChild(c)); },
                        getBoundingClientRect: () => ({ left: 10, top: 10, width: 100, height: 30, right: 110, bottom: 40 }),
                        addEventListener() {}, removeEventListener() {},
                        querySelectorAll: () => [], querySelector: () => null,
                        contains: () => false, closest: () => null, matches: () => false,
                        focus() {}, blur() {}, reset() {},
                        pause() { el.paused = true; if (el === pBgVideo26) pickerVidOps26.push("pause"); },
                        play() { el.paused = false; if (el === pBgVideo26) pickerVidOps26.push("play"); return Promise.resolve(); },
                        load() { if (el === pBgVideo26) pickerVidOps26.push("load"); },
                        getContext: () => ({ drawImage() {} }), toDataURL: () => "data:image/jpeg;base64,AA==",
                    };
                    if (id === "bg-video") pBgVideo26 = el;
                    return el;
                };
                const html26 = mkShEl26("html");
                const pDoc26 = {
                    documentElement: html26, body: mkShEl26("body"), hidden: false,
                    createElement: (t) => mkShEl26(t),
                    getElementById: (id) => {
                        if (!pElMap26.has(id)) pElMap26.set(id, mkShEl26(id === "bg-video" ? "video" : "div", id));
                        return pElMap26.get(id);
                    },
                    querySelector: (s) => (s === ".bar" ? tbDoc30.getElementById("bar") : null), querySelectorAll: () => [], addEventListener() {}, removeEventListener() {},
                };
                const pSse26 = new Map();
                const sbP26 = {
                    window: {
                        document: pDoc26, innerWidth: 1280, innerHeight: 800,
                        addEventListener(ev, fn) { if (!pWinListeners26.has(ev)) pWinListeners26.set(ev, []); pWinListeners26.get(ev).push(fn); },
                        removeEventListener() {}, dispatchEvent() {},
                    },
                    document: pDoc26,
                    EventSource: class { addEventListener(ev, fn) { pSse26.set(ev, fn); } close() {} },
                    fetch: (url) => Promise.resolve({
                        json: () => Promise.resolve(
                            String(url).includes("/list")
                                ? { videos: [{ index: 0, id: "v0", name: "vid0", kind: "video" }] }
                                : { videos: [], fonts: [], accounts: [{ id: "a1", displayName: "One" }] }
                        ),
                    }),
                    setTimeout: (fn, ms) => {
                        const entry = { fn, ms, cleared: false };
                        pTimers26.push(entry);
                        return entry;
                    },
                    clearTimeout: (entry) => { if (entry && typeof entry === "object") entry.cleared = true; },
                    setInterval: (fn, ms) => { const h = setInterval(fn, ms); pIntervals26.push(h); return h; }, clearInterval,
                    requestAnimationFrame: (fn) => { fn(); return 1; }, cancelAnimationFrame() {},
                    localStorage: { getItem: () => null, setItem() {} },
                    CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
                    URL, Date, Math, Number, String, Boolean, Array, Object, Set, Map, JSON, Promise, RegExp, encodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
                };
                sbP26.window.window = sbP26.window;
                vm.runInNewContext(pickerScriptMatch26[1], sbP26, { filename: "picker.perf26.test.js" });
                await new Promise((r) => setTimeout(r, 20));
                assert.strictEqual(html26.getAttribute("data-agy-tab-hidden"), "1", "Picker booted with initialVisible:false must set data-agy-tab-hidden='1'");
                assert.strictEqual(pBgVideo26.src, "", "Hidden Picker must NOT attach bg-video.src in background");
                assert(!pickerVidOps26.includes("play"), "Hidden Picker must NOT start bg-video.play()");

                for (const fn of pWinListeners26.get("agy-tab-visibility") || []) fn({ detail: { visible: true } });
                assert.strictEqual(html26.getAttribute("data-agy-tab-hidden"), null, "Showing Picker must clear data-agy-tab-hidden");
                assert(pBgVideo26.src.includes("/stream/0"), "Showing Picker must attach bg-video.src");
                assert(pickerVidOps26.includes("play"), "Showing Picker must start playback");

                pickerVidOps26.length = 0;
                for (const fn of pWinListeners26.get("agy-tab-visibility") || []) fn({ detail: { visible: false } });
                assert(pickerVidOps26.includes("pause"), "Hiding Picker must pause video immediately");
                for (const t of pTimers26) {
                    if (!t.cleared && t.ms === 350) t.fn();
                }
                assert(!pickerVidOps26.includes("removeSrc") && !pickerVidOps26.includes("load"), "Hiding Picker must keep lossless video src intact when paused instead of downgrading to a JPEG poster");
                assert.strictEqual(pBgVideo26.poster, "", "Hiding Picker must NEVER set a compressed JPEG poster");
                pIntervals26.forEach((h) => clearInterval(h));
            }

            {
                // Update check UI & host menu/tray integration
                const lifecycleSrc = fs.readFileSync(path.join(__dirname, "..", "..", "customization", "agy", "host", "appLifecycle.js"), "utf8");
                assert(lifecycleSrc.includes('id: "check-for-updates"'), "appLifecycle.js must register check-for-updates in Help menu & tray");
                assert(lifecycleSrc.includes("updaterMod?.checkForUpdates?.(true)"), "appLifecycle.js check-for-updates must invoke updaterMod.checkForUpdates(true)");

                const modalHtml = fs.readFileSync(path.join(__dirname, "..", "..", "customization", "agy", "renderer", "views", "settingsModal.html"), "utf8");
                assert(modalHtml.includes('id="btn-check-updates"'), "settingsModal.html must include #btn-check-updates button");
                assert(modalHtml.includes('id="t-check-updates"'), "settingsModal.html must include #t-check-updates label");

                const modalJs = fs.readFileSync(path.join(__dirname, "..", "..", "customization", "agy", "renderer", "scripts", "settingsModal.js"), "utf8");
                assert(modalJs.includes("function syncUpdateButtonUi()"), "settingsModal.js must define syncUpdateButtonUi()");
                assert(modalJs.includes("window.electronUpdater"), "settingsModal.js must wire window.electronUpdater");

                const ctxJs = fs.readFileSync(path.join(__dirname, "..", "..", "customization", "agy", "renderer", "scripts", "contextAndSidebar.js"), "utf8");
                assert(!ctxJs.includes("agy-header-update-btn"), "contextAndSidebar.js must not inject #agy-header-update-btn");

                const tmSrc = fs.readFileSync(path.join(__dirname, "..", "..", "customization", "agy", "services", "tabManager.js"), "utf8");
                assert(tmSrc.includes("--agy-custom-window-controls=1"), "tabManager.js must pass --agy-custom-window-controls=1 unconditionally on Windows/Linux unless overridden");
                assert(tmSrc.includes("window:maximized-changed"), "tabManager.js must forward window:maximized-changed to tabs");
                assert(tmSrc.includes("function resolvePreloadPath()") && tmSrc.includes('path.join(__dirname, "..", "..", "preload.js")'), "tabManager.js must resolve dist/preload.js from dist/agy/services/");
                assert(tmSrc.includes("preload: resolvePreloadPath()"), "tabManager.js must pass resolvePreloadPath() to WebContentsView");

                // Behavioral updater multi-tab fan-out, rejected promise recovery & Help/Tray menu dispatch
                const appLifeUpdPath = require.resolve(path.join(ROOT, "customization/agy/host/appLifecycle.js"));
                const winRegUpdPath = require.resolve(path.join(ROOT, "customization/agy/host/windowRegistry.js"));
                const tmUpdPath = require.resolve(path.join(ROOT, "customization/agy/services/tabManager.js"));
                const phUpd = require(path.join(ROOT, "customization/agy/core/pluginHost.js"));
                delete require.cache[appLifeUpdPath];
                const appLifeUpd = require(appLifeUpdPath);
                const winRegUpd = require(winRegUpdPath);
                const tmUpd = require(tmUpdPath);
                const { EventEmitter: UpdEmitter } = require("events");

                const mockBaseWinUpd = { id: 777 };
                const activeMsgs = [];
                const tab2Msgs = [];
                const tab3Msgs = [];
                const wcActiveUpd = { id: 101, isDestroyed: () => false, send: (ch, d) => activeMsgs.push({ ch, d }), once() {} };
                const wcTab2Upd = { id: 102, isDestroyed: () => false, send: (ch, d) => tab2Msgs.push({ ch, d }), once() {} };
                const wcTab3Upd = { id: 103, isDestroyed: () => false, send: (ch, d) => tab3Msgs.push({ ch, d }), once() {} };
                winRegUpd.bindUtilsState({ getHubWebContents: () => wcActiveUpd });
                winRegUpd.registerAccountTabWebContents(mockBaseWinUpd, wcActiveUpd);
                winRegUpd.registerAccountTabWebContents(mockBaseWinUpd, wcTab2Upd);
                winRegUpd.registerAccountTabWebContents(mockBaseWinUpd, wcTab3Upd);

                const mockAutoUpd = new UpdEmitter();
                let rejectMode = "no-event";
                mockAutoUpd.checkForUpdates = async () => {
                    if (rejectMode === "with-error-event") {
                        mockUpdaterMod.setState({ type: "error", message: "boom" });
                        mockAutoUpd.emit("error", new Error("boom"));
                    }
                    throw new Error("check failed");
                };
                const helpCheckItem = { id: "check-for-updates", label: "Checking for Updates", enabled: false };
                const mockMenuUpd = {
                    getApplicationMenu: () => ({ getMenuItemById: (id) => (id === "check-for-updates" ? helpCheckItem : null) }),
                };
                const broadcastLog = [];
                let mockUpdState = { type: "idle" };
                const mockUpdaterMod = {
                    MenuUpdateStep: { CheckForUpdates: "Check for Updates", CheckingForUpdates: "Checking for Updates", RestartToUpdate: "Restart to Update" },
                    setState(st) { mockUpdState = st; },
                    getLastState: () => mockUpdState,
                    broadcastState(st) { mockUpdState = st; broadcastLog.push(st); },
                    checkCalls: [],
                    quitCalls: 0,
                    checkForUpdates(manual) { this.checkCalls.push(manual); },
                    quitAndInstall() { this.quitCalls += 1; },
                    initAutoUpdater() {},
                };

                appLifeUpd.wireUpdaterMultiTabAndMenuSync({
                    updaterMod: mockUpdaterMod,
                    hostDeps: { utils: { getHubWindows: () => [mockBaseWinUpd], getHubWebContents: () => wcActiveUpd } },
                    Menu: mockMenuUpd,
                    autoUpdater: mockAutoUpd,
                });

                mockUpdaterMod.setState({ type: "downloading", progress: { percent: 42 } });
                mockAutoUpd.emit("download-progress", { percent: 42 });
                await new Promise((r) => setImmediate(r));
                assert.strictEqual(activeMsgs.length, 0, "Fan-out must not double-send to active tab");
                assert.strictEqual(tab2Msgs.length, 1);
                assert.strictEqual(tab3Msgs.length, 1);
                assert.strictEqual(tab2Msgs[0].d.type, "downloading");

                mockUpdaterMod.setState({ type: "checking-for-updates" });
                let rejectedSeen = false;
                try {
                    await mockAutoUpd.checkForUpdates();
                } catch {
                    rejectedSeen = true;
                }
                assert.strictEqual(rejectedSeen, true);
                assert.strictEqual(mockUpdaterMod.getLastState().type, "idle", "Rejected checkForUpdates without outcome event must reset state to idle");
                assert.strictEqual(helpCheckItem.enabled, true, "Rejected checkForUpdates must re-enable Help menu check-for-updates item");
                assert.strictEqual(helpCheckItem.label, "Check for Updates");
                assert.strictEqual(tab2Msgs[tab2Msgs.length - 1].d.type, "idle", "Inactive tabs must also receive idle recovery");

                broadcastLog.length = 0;
                rejectMode = "with-error-event";
                mockUpdaterMod.setState({ type: "checking-for-updates" });
                try { await mockAutoUpd.checkForUpdates(); } catch {}
                assert.strictEqual(broadcastLog.length, 0, "Rejected checkForUpdates AFTER error event must not clobber error state with idle");

                // Real Help menu + Tray check-for-updates dispatch via bootTabbedApplication
                const origIsEnabledUpd = phUpd.isPluginEnabled;
                const origInitPluginsUpd = appLifeUpd.initPluginsAndServices;
                const origEnsureProxy = tmUpd.ensureProxyAuthHandler;
                const origSyncSc = tmUpd.syncGlobalShortcuts;
                const origCreateMainWin = tmUpd.createMainTabWindow;
                const origSetLsCb = tmUpd.setActiveLsChangedCallback;
                let capturedTrayTemplate = null;
                const helpSubItems = [];
                class MockMenuItemUpd { constructor(opts) { Object.assign(this, opts); } }
                const mockHelpMenu = {
                    items: [{ label: "Help", submenu: { insert(idx, it) { helpSubItems.splice(idx, 0, it); } } }],
                    getMenuItemById: () => null,
                };
                const mockBootMenu = {
                    getApplicationMenu: () => mockHelpMenu,
                    setApplicationMenu() {},
                    buildFromTemplate: () => ({}),
                };
                const origElectronModLoad = Module._load;
                Module._load = function (request, parent, isMain) {
                    if (request === "electron") {
                        return { Menu: mockBootMenu, MenuItem: MockMenuItemUpd, BaseWindow: { getAllWindows: () => [] }, BrowserWindow: { getAllWindows: () => [] } };
                    }
                    return origElectronModLoad.call(this, request, parent, isMain);
                };
                phUpd.isPluginEnabled = (id) => id === "accounts";
                tmUpd.ensureProxyAuthHandler = () => {};
                tmUpd.syncGlobalShortcuts = () => {};
                tmUpd.createMainTabWindow = async () => mockBaseWinUpd;
                tmUpd.setActiveLsChangedCallback = () => {};
                try {
                    const bootMockAutoUpd = new UpdEmitter();
                    bootMockAutoUpd.checkForUpdates = async () => {};
                    const bootedOk = await appLifeUpd.bootTabbedApplication({
                        app: { getName: () => "Antigravity", isPackaged: false, on() {}, once() {}, quit() {}, focus() {} },
                        Menu: mockBootMenu,
                        constants: { WINDOW_ORIGIN: "http://127.0.0.1", RC_BROWSER_STREAM_FLAG: "rc", CUSTOM_FLAG_OVERRIDES_STORAGE_KEY: "cf" },
                        lsLogPath: "ls.log",
                        electronLogFile: "el.log",
                        wslOptions: {},
                        hostBridgeServer: null,
                        storageManager: { onDidChange: () => ({ dispose() {} }), getItemsSync: () => ({}) },
                        computerUseOn: false,
                        mendelFlagSyncMod: { evaluateRemoteControlBrowserStreamEnabled: () => false },
                        browserViewerHandlerMod: {},
                        captureWindowMod: {},
                        menuMod: { setupApplicationMenu() {}, wslConnectMenuTemplate: async () => null },
                        trayMod: { createTray(tpl) { capturedTrayTemplate = tpl; }, insertTrayMenuItem() {} },
                        updaterMod: mockUpdaterMod,
                        plugins: [],
                        hostDeps: { languageServer: {}, utils: { getHubWindows: () => [mockBaseWinUpd], getHubWebContents: () => wcActiveUpd } },
                        isQuitting: () => false,
                        getBrowserViewerRegistered: () => false,
                        setBrowserViewerRegistered() {},
                        getBrowserViewerStorageSub: () => null,
                        setBrowserViewerStorageSub() {},
                        getMendelFlagSync: () => null,
                        setMendelFlagSync() {},
                        setHasStarted() {},
                        autoUpdater: bootMockAutoUpd,
                    });
                    assert.strictEqual(bootedOk, true);
                    const helpUpdBtn = helpSubItems.find((x) => x.id === "check-for-updates");
                    const trayUpdBtn = (capturedTrayTemplate || []).find((x) => x.id === "check-for-updates");
                    assert(helpUpdBtn && typeof helpUpdBtn.click === "function", "Help menu check-for-updates must register");
                    assert(trayUpdBtn && typeof trayUpdBtn.click === "function", "Tray check-for-updates must register");

                    mockUpdaterMod.checkCalls.length = 0;
                    mockUpdaterMod.quitCalls = 0;
                    mockUpdaterMod.setState({ type: "idle" });
                    helpUpdBtn.click();
                    trayUpdBtn.click();
                    assert.strictEqual(mockUpdaterMod.checkCalls.length, 2, "Both Help and Tray click must call checkForUpdates(true) in idle state");

                    mockUpdaterMod.setState({ type: "downloading" });
                    helpUpdBtn.click();
                    trayUpdBtn.click();
                    assert.strictEqual(mockUpdaterMod.checkCalls.length, 2, "Busy downloading state must ignore duplicate check clicks");

                    mockUpdaterMod.setState({ type: "ready" });
                    helpUpdBtn.click();
                    trayUpdBtn.click();
                    assert.strictEqual(mockUpdaterMod.quitCalls, 2, "Ready state must call quitAndInstall() from both Help menu and Tray");
                } finally {
                    Module._load = origElectronModLoad;
                    phUpd.isPluginEnabled = origIsEnabledUpd;
                    appLifeUpd.initPluginsAndServices = origInitPluginsUpd;
                    tmUpd.ensureProxyAuthHandler = origEnsureProxy;
                    tmUpd.syncGlobalShortcuts = origSyncSc;
                    tmUpd.createMainTabWindow = origCreateMainWin;
                    tmUpd.setActiveLsChangedCallback = origSetLsCb;
                    appLifeUpd._setActiveStorageManagerForTest(null);
                    winRegUpd.bindUtilsState(null);
                    delete require.cache[appLifeUpdPath];
                }

                // Behavioral settingsModal.js #btn-check-updates state machine test in VM
                const wpUpdPlugin = require(path.join(ROOT, "customization/agy/plugins/wallpaperPlugin.js"));
                const updBundle = wpUpdPlugin.buildInjectedJs("default", wpUpdPlugin.BASE_THEME, 0, "tok_upd_vm");
                const mkUpdNode = (tag = "div", opts = {}) => {
                    const attrs = new Map(Object.entries(opts.attrs || {}));
                    const styleMap = new Map();
                    const cls = new Set(opts.classes || []);
                    const evMap = new Map();
                    const ch = [];
                    const n = {
                        tagName: tag.toUpperCase(), nodeType: 1, id: opts.id || "", _txt: opts.text || "",
                        disabled: false, hidden: false, value: "", parentElement: null, parentNode: null, children: ch, dataset: {},
                        classList: {
                            add(...a) { a.forEach((x) => cls.add(x)); },
                            remove(...a) { a.forEach((x) => cls.delete(x)); },
                            toggle(x, f) { const on = f === undefined ? !cls.has(x) : !!f; if (on) cls.add(x); else cls.delete(x); return on; },
                            contains: (x) => cls.has(x),
                        },
                        style: { colorScheme: "", setProperty: (k, v) => styleMap.set(k, String(v)), getPropertyValue: (k) => styleMap.get(k) || "", removeProperty: (k) => styleMap.delete(k) },
                        get textContent() { return ch.length === 0 ? n._txt : n._txt + ch.map((c) => c.textContent).join(" "); },
                        set textContent(v) { n._txt = String(v ?? ""); ch.length = 0; },
                        setAttribute(k, v) { attrs.set(k, String(v)); if (k === "id") n.id = String(v); },
                        getAttribute(k) { return k === "id" ? (n.id || null) : (attrs.has(k) ? attrs.get(k) : null); },
                        removeAttribute(k) { attrs.delete(k); },
                        hasAttribute(k) { return n.getAttribute(k) !== null; },
                        addEventListener(t, fn) { if (!evMap.has(t)) evMap.set(t, []); evMap.get(t).push(fn); },
                        removeEventListener() {},
                        dispatchEvent(ev) { for (const fn of [...(evMap.get(ev.type) || [])]) fn(ev); },
                        appendChild(c) { if (c && typeof c === "object") { c.parentElement = n; c.parentNode = n; ch.push(c); } return c; },
                        append(...xs) { xs.forEach((c) => n.appendChild(c)); },
                        remove() {},
                        getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 30, bottom: 30 }),
                        matches(sel) {
                            return String(sel).split(",").some((p) => {
                                const s = p.trim();
                                if (!s) return false;
                                if (s.startsWith("#")) return n.id === s.slice(1);
                                if (s.startsWith(".")) return cls.has(s.slice(1));
                                return n.tagName.toLowerCase() === s.toLowerCase();
                            });
                        },
                        querySelectorAll(sel) { const o = []; const w = (x) => { for (const c of x.children) { if (c.matches(sel)) o.push(c); w(c); } }; w(n); return o; },
                        querySelector(sel) { return n.querySelectorAll(sel)[0] || null; },
                        contains: () => false, closest: () => null, play: () => Promise.resolve(), pause() {}, load() {},
                        attachShadow() {
                            const sr = mkUpdNode("shadow-root");
                            const btnCheck = mkUpdNode("button", { id: "btn-check-updates" });
                            const lblCheck = mkUpdNode("span", { id: "t-check-updates", text: "Проверить обновления" });
                            const backdropEl = mkUpdNode("div", { id: "backdrop" });
                            btnCheck.appendChild(lblCheck);
                            sr.append(backdropEl, btnCheck);
                            const dummies = new Map();
                            const getD = (s) => { if (!dummies.has(s)) { const d = mkUpdNode("div", { id: String(s).replace(/^#/, "") }); d.querySelectorAll = () => []; d.querySelector = getD; dummies.set(s, d); } return dummies.get(s); };
                            sr.getElementById = (id) => sr.querySelector("#" + id);
                            sr.querySelector = (s) => mkUpdNode("div").querySelector.call(sr, s) || getD(s);
                            n.shadowRoot = sr;
                            return sr;
                        },
                    };
                    return n;
                };
                const uDocEl = mkUpdNode("html");
                const uHead = mkUpdNode("head");
                const uBody = mkUpdNode("body");
                uDocEl.append(uHead, uBody);
                const updTimers = [];
                let updNextId = 1;
                let hostUpdState = { type: "idle" };
                let onStateCb = null;
                let uiCheckCalls = 0;
                let uiQuitCalls = 0;
                const uWinListeners = new Map();
                const CustomEventMockUpd = class { constructor(t, o) { this.type = t; this.detail = o?.detail; } };
                const updSb = {
                    window: {
                        innerWidth: 1280, innerHeight: 800,
                        matchMedia: () => ({ matches: false, addEventListener() {} }),
                        addEventListener(t, fn) { if (!uWinListeners.has(t)) uWinListeners.set(t, []); uWinListeners.get(t).push(fn); },
                        removeEventListener() {},
                        dispatchEvent(ev) { for (const fn of [...(uWinListeners.get(ev.type) || [])]) fn(ev); },
                        CustomEvent: CustomEventMockUpd,
                        electronUpdater: {
                            getState: () => Promise.resolve(hostUpdState),
                            checkForUpdates: () => { uiCheckCalls++; return Promise.resolve(); },
                            quitAndInstall: () => { uiQuitCalls++; return Promise.resolve(); },
                            onStateChanged: (cb) => { onStateCb = cb; return () => {}; },
                        },
                    },
                    CustomEvent: CustomEventMockUpd,
                    document: { documentElement: uDocEl, head: uHead, body: uBody, hidden: false, visibilityState: "visible", createElement: (t) => mkUpdNode(t), getElementById: (id) => uDocEl.querySelector("#" + id), querySelector: (s) => uDocEl.querySelector(s), querySelectorAll: (s) => uDocEl.querySelectorAll(s), addEventListener() {}, removeEventListener() {} },
                    localStorage: { getItem: () => null, setItem() {} },
                    MutationObserver: class { observe() {} disconnect() {} },
                    EventSource: class { addEventListener() {} close() {} },
                    fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({ videos: [], fonts: [] }) }),
                    requestAnimationFrame: (fn) => { fn(); return 1; },
                    setTimeout: (fn, ms) => { const entry = { id: updNextId++, fn, ms, cleared: false }; updTimers.push(entry); return entry.id; },
                    clearTimeout: (id) => { const e = updTimers.find((t) => t.id === id); if (e) e.cleared = true; },
                    setInterval: () => 1, clearInterval() {},
                    console, Math, Date, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, Promise, parseInt, parseFloat, isFinite, isNaN, encodeURIComponent,
                };
                updSb.window.window = updSb.window;
                updSb.window.document = updSb.document;
                updSb.globalThis = updSb;
                vm.runInNewContext(updBundle, updSb, { filename: "settingsModal.updater.test.js" });
                await new Promise((r) => setImmediate(r));
                updSb.window.__agyEnsureModalUiBuilt?.();
                const uShadow = uDocEl.querySelector("#agy-wp-shadow-host").shadowRoot;
                const uBtn = uShadow.querySelector("#btn-check-updates");
                const uLbl = uShadow.querySelector("#t-check-updates");

                // 1. Click in idle -> disabled "Проверка обновлений...", then host broadcasts idle -> "Уже последняя версия"
                uBtn.dispatchEvent({ type: "click" });
                assert.strictEqual(uiCheckCalls, 1);
                assert.strictEqual(uBtn.disabled, true);
                assert.strictEqual(uLbl.textContent, "Проверка обновлений...");
                onStateCb({ type: "idle" });
                assert.strictEqual(uBtn.disabled, false);
                assert.strictEqual(uLbl.textContent, "Уже последняя версия");
                assert.strictEqual(uBtn.getAttribute("data-update-status"), "up-to-date");
                const clearNoticeTimer = updTimers.find((t) => !t.cleared && t.ms === 3500);
                assert(clearNoticeTimer, "Must schedule 3500ms timer to clear up-to-date notice");

                // 2. Host throttled/unacked check -> 1200ms probe sees host state=idle -> unlocks without false up-to-date notice
                hostUpdState = { type: "idle" };
                uBtn.dispatchEvent({ type: "click" });
                assert.strictEqual(uBtn.disabled, true);
                const probeT = updTimers.find((t) => !t.cleared && t.ms === 1200);
                assert(probeT, "Must schedule 1200ms unacked check probe");
                probeT.fn();
                await new Promise((r) => setImmediate(r));
                assert.strictEqual(uBtn.disabled, false, "1200ms probe must unlock stuck button when host stays idle");
                assert.strictEqual(uBtn.getAttribute("data-update-status"), null, "Unacked probe reset must NOT show up-to-date notice");

                // 3. Hung check (host stays checking-for-updates) -> 20000ms safety timeout recovers to idle
                hostUpdState = { type: "checking-for-updates" };
                uBtn.dispatchEvent({ type: "click" });
                assert.strictEqual(uBtn.disabled, true);
                const safetyT = updTimers.find((t) => !t.cleared && t.ms === 20000);
                assert(safetyT, "Must schedule 20000ms safety reset timer");
                safetyT.fn();
                assert.strictEqual(uBtn.disabled, false, "20000ms safety timeout must unlock hung check");

                // 4. Downloading -> Ready -> Quit & install + openModal live re-sync
                onStateCb({ type: "downloading", update: { version: "2.38.0" } });
                assert.strictEqual(uBtn.disabled, true);
                assert.strictEqual(uLbl.textContent, "Скачивание v2.38.0...");
                hostUpdState = { type: "ready", update: { version: "2.38.0" } };
                updSb.window.dispatchEvent(new CustomEventMockUpd("agy-open-settings", { detail: { tab: "theme" } }));
                await new Promise((r) => setImmediate(r));
                assert.strictEqual(uBtn.disabled, false);
                assert.strictEqual(uLbl.textContent, "Обновить v2.38.0");
                assert.strictEqual(uBtn.getAttribute("data-update-ready"), "1");
                uBtn.dispatchEvent({ type: "click" });
                assert.strictEqual(uiQuitCalls, 1, "Clicking ready update button must invoke quitAndInstall()");
                updSb.window.dispatchEvent({ type: "pagehide" });
            }
        }

        console.log("[24/23] Testing compact host-hooks exports, storage onDidChange fan-out & schemeAndIpc grant helpers...");
        {
            const windowRegistry = require(path.join(ROOT, "customization/agy/host/windowRegistry.js"));
            const schemeAndIpc = require(path.join(ROOT, "customization/agy/host/schemeAndIpc.js"));
            const lsPool = require(path.join(ROOT, "customization/agy/host/lsPool.js"));

            for (const fnName of ["getActiveProfileName", "getGeminiDirForProfile", "isDefaultProfileIsolated", "resetPathsStateForTest"]) {
                assert.strictEqual(typeof schemeAndIpc.pathsExports[fnName], "function", `pathsExports must expose ${fnName}`);
            }
            for (const fnName of ["isTabHostWindow", "registerTabHostWindow", "setActiveHubViewForWindow", "getAllHubWebContents"]) {
                assert.strictEqual(typeof windowRegistry.utilsExports[fnName], "function", `utilsExports must expose ${fnName}`);
            }
            for (const fnName of ["ensureProfileServer", "startAndMonitorLanguageServer", "switchActiveProfileInPlace", "killLanguageServer"]) {
                assert.strictEqual(typeof lsPool.lsExports[fnName], "function", `lsExports must expose ${fnName}`);
            }

            const csExports = schemeAndIpc.createCustomSchemeSessionExports({
                defaultAuthoritiesMap: new Map(),
                redirects: {},
                faviconScheme: "agy-favicon",
                handleFaviconProtocolRequest: () => new Response(null, { status: 404 }),
            });
            assert.strictEqual(typeof csExports.isAllowedSidecarAuthorityUrl, "function");
            assert.strictEqual(typeof csExports.registerCustomSchemeHandlersForSession, "function");

            // Grant folder helpers return picked paths safely even with missing/mocked tabManager
            assert.strictEqual(await schemeAndIpc.handleOpenWorkspaceGrant(null, "D:\\proj", ""), "D:\\proj");
            assert.deepStrictEqual(await schemeAndIpc.handleOpenWorkspacesGrant(null, ["D:\\p1", "D:\\p2"], ""), ["D:\\p1", "D:\\p2"]);

            // Inactive-tab storage:changed fan-out via storageManager.onDidChange
            const appLifecycleSrc = fs.readFileSync(path.join(ROOT, "customization/agy/host/appLifecycle.js"), "utf8");
            assert(appLifecycleSrc.includes("_storageSyncSub = storageManager.onDidChange"), "appLifecycle.js must subscribe to storageManager.onDidChange for inactive tabs");
            assert(!fs.readFileSync(path.join(ROOT, "customization/hooks/host-hooks.json"), "utf8").includes("dist/storage.js"), "host-hooks.json must not patch dist/storage.js");
        }

        console.log("[25/25] Testing Picker delayed hidden video decoder detach, 10px glass blur budget & zero static will-change locks...");
        {
            const shellCss25 = fs.readFileSync(path.join(ROOT, "customization/agy/shell/shell.css"), "utf8");
            assert(!/\.bg-layer video,\s*\.bg-layer img,\s*\.bg-layer #bg-shader\s*\{[^}]*will-change:\s*transform/.test(shellCss25), "Picker .bg-layer media must NOT lock permanent will-change: transform");
            assert(!/\.tb-pl-eq\s+span\s*\{[^}]*will-change:\s*transform/.test(shellCss25), "TabBar .tb-pl-eq span must NOT lock permanent will-change: transform");
            assert(shellCss25.includes("blur(min(var(--agy-panel-blur, 20px), 10px))"), "shell.css must cap Picker panel blur at 10px over live backgrounds");

            const pickerHtml25 = shell.renderPickerHtml(43219, "tok_p25");
            const pickerScript25 = pickerHtml25.match(/<script>([\s\S]*?)<\/script>/)[1];
            const pTimers25 = [];
            let pTid25 = 1;
            const pWinEvs25 = new Map();
            let pRemovedSrc25 = 0;
            let pLoadCalls25 = 0;
            const mkPNode25 = (id = "") => {
                const attrs = new Map();
                const node = {
                    id, tagName: "DIV", dataset: {}, children: [], innerHTML: "", textContent: "", value: "",
                    src: "", paused: true, currentTime: 4.5, duration: 20,
                    style: { display: "", filter: "", objectFit: "", setProperty() {}, getPropertyValue: () => "" },
                    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
                    setAttribute(k, v) { attrs.set(k, String(v)); },
                    getAttribute(k) { return k === "src" ? (node.src || null) : (attrs.has(k) ? attrs.get(k) : null); },
                    removeAttribute(k) { attrs.delete(k); if (k === "src") { node.src = ""; pRemovedSrc25++; } },
                    appendChild(c) { node.children.push(c); return c; },
                    append(...cs) { node.children.push(...cs); },
                    addEventListener() {}, removeEventListener() {},
                    querySelector: () => mkPNode25(), querySelectorAll: () => [],
                    pause() { node.paused = true; },
                    play() { node.paused = false; return Promise.resolve(); },
                    load() { pLoadCalls25++; },
                    getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 24, right: 100, bottom: 24 }),
                };
                return node;
            };
            const pEls25 = new Map();
            const getP25 = (id) => { if (!pEls25.has(id)) pEls25.set(id, mkPNode25(id)); return pEls25.get(id); };
            const pDocEl25 = mkPNode25("html");
            const pDoc25 = {
                documentElement: pDocEl25, head: mkPNode25("head"), body: mkPNode25("body"), hidden: false,
                getElementById: getP25, createElement: () => mkPNode25(), querySelector: () => mkPNode25(), querySelectorAll: () => [],
                addEventListener() {}, removeEventListener() {},
            };
            const pWin25 = {
                document: pDoc25, innerWidth: 1920, innerHeight: 1080,
                matchMedia: () => ({ matches: true, addEventListener() {} }),
                addEventListener(ev, fn) { if (!pWinEvs25.has(ev)) pWinEvs25.set(ev, []); pWinEvs25.get(ev).push(fn); },
                removeEventListener() {},
                CustomEvent: MockCustomEvent,
            };
            pWin25.window = pWin25;
            const pSb25 = vm.createContext({
                window: pWin25, globalThis: pWin25, document: pDoc25, console,
                CustomEvent: MockCustomEvent,
                EventSource: class { addEventListener() {} close() {} },
                fetch: (u) => {
                    const s = String(u || "");
                    if (s.includes("/list")) return Promise.resolve({ json: () => Promise.resolve({ videos: [{ id: "vid1", index: 0, kind: "video" }] }) });
                    if (s.includes("/config") && !s.includes("/extras/")) return Promise.resolve({ json: () => Promise.resolve({ bgMode: "wallpaper", currentId: "vid1", wallpaperEnabled: true }) });
                    return Promise.resolve({ json: () => Promise.resolve({ accounts: [], fonts: [] }) });
                },
                setTimeout: (fn, ms) => { const item = { id: pTid25++, fn, ms: Number(ms) || 0, cleared: false }; pTimers25.push(item); return item.id; },
                clearTimeout: (id) => { for (const t of pTimers25) if (t.id === id) t.cleared = true; },
                setInterval: () => 1, clearInterval() {},
                requestAnimationFrame: (fn) => { fn(); return 1; },
                Math, Date, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, Promise, parseInt, parseFloat, isFinite, isNaN, encodeURIComponent,
            });
            vm.runInContext(pickerScript25, pSb25, { filename: "picker.vram25.test.js" });
            for (let m = 0; m < 8; m++) await Promise.resolve();

            const bgVid25 = getP25("bg-video");
            assert(bgVid25.src.includes("/stream/0"), "Visible Picker must mount active wallpaper video stream");
            pTimers25.length = 0;
            for (const fn of pWinEvs25.get("agy-tab-visibility") || []) fn({ detail: { visible: false } });
            const detTimer25 = pTimers25.find((t) => !t.cleared && t.ms === 3500);
            assert(detTimer25, "Hiding Picker must schedule 3500ms video decoder detach timer");
            detTimer25.fn();
            assert.strictEqual(bgVid25.src, "", "Hidden Picker video detach must clear src to release VRAM decoder");
            assert(pRemovedSrc25 >= 1 && pLoadCalls25 >= 1, "Hidden Picker video detach must call removeAttribute('src') + load()");

            for (const fn of pWinEvs25.get("agy-tab-visibility") || []) fn({ detail: { visible: true } });
            assert(bgVid25.src.includes("/stream/0"), "Returning to Picker must restore detached video stream");

            // Also verify hidden Picker defers & detaches static image wallpaper (bg-img)
            const pTimersImg25 = [];
            let pImgTid25 = 1;
            const pImgWinEvs25 = new Map();
            let pImgRemovedSrc25 = 0;
            const pImgEls25 = new Map();
            const getPImg25 = (id) => {
                if (!pImgEls25.has(id)) {
                    const n = mkPNode25(id);
                    n.removeAttribute = (k) => { if (k === "src") { n.src = ""; pImgRemovedSrc25++; } };
                    pImgEls25.set(id, n);
                }
                return pImgEls25.get(id);
            };
            const pImgDoc25 = {
                documentElement: mkPNode25("html"), head: mkPNode25("head"), body: mkPNode25("body"), hidden: true,
                getElementById: getPImg25, createElement: () => mkPNode25(), querySelector: () => mkPNode25(), querySelectorAll: () => [],
                addEventListener() {}, removeEventListener() {},
            };
            const pImgWin25 = {
                document: pImgDoc25, innerWidth: 1920, innerHeight: 1080,
                matchMedia: () => ({ matches: true, addEventListener() {} }),
                addEventListener(ev, fn) { if (!pImgWinEvs25.has(ev)) pImgWinEvs25.set(ev, []); pImgWinEvs25.get(ev).push(fn); },
                removeEventListener() {},
                CustomEvent: MockCustomEvent,
            };
            pImgWin25.window = pImgWin25;
            const pImgSb25 = vm.createContext({
                window: pImgWin25, globalThis: pImgWin25, document: pImgDoc25, console,
                CustomEvent: MockCustomEvent,
                EventSource: class { addEventListener() {} close() {} },
                fetch: (u) => {
                    const s = String(u || "");
                    if (s.includes("/list")) return Promise.resolve({ json: () => Promise.resolve({ videos: [{ id: "tex1", index: 0, kind: "scene" }] }) });
                    if (s.includes("/config") && !s.includes("/extras/")) return Promise.resolve({ json: () => Promise.resolve({ bgMode: "wallpaper", currentId: "tex1", wallpaperEnabled: true }) });
                    return Promise.resolve({ json: () => Promise.resolve({ accounts: [], fonts: [] }) });
                },
                setTimeout: (fn, ms) => { const item = { id: pImgTid25++, fn, ms: Number(ms) || 0, cleared: false }; pTimersImg25.push(item); return item.id; },
                clearTimeout: (id) => { for (const t of pTimersImg25) if (t.id === id) t.cleared = true; },
                setInterval: () => 1, clearInterval() {},
                requestAnimationFrame: (fn) => { fn(); return 1; },
                Math, Date, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, Promise, parseInt, parseFloat, isFinite, isNaN, encodeURIComponent,
            });
            vm.runInContext(pickerScript25, pImgSb25, { filename: "picker.imgvram25.test.js" });
            for (let m = 0; m < 8; m++) await Promise.resolve();
            const bgImg25 = getPImg25("bg-img");
            assert(bgImg25.src.includes("/stream/0"), "Hidden Picker must pre-load static wallpaper bg-img.src on boot (eliminates black screen on first open)");
            pImgDoc25.hidden = false;
            for (const fn of pImgWinEvs25.get("agy-tab-visibility") || []) fn({ detail: { visible: true } });
            assert(bgImg25.src.includes("/stream/0"), "Showing Picker must keep static wallpaper bg-img stream ready");
            pTimersImg25.length = 0;
            pImgRemovedSrc25 = 0;
            for (const fn of pImgWinEvs25.get("agy-tab-visibility") || []) fn({ detail: { visible: false } });
            const detImgTimer25 = pTimersImg25.find((t) => !t.cleared && t.ms === 3500);
            if (detImgTimer25) detImgTimer25.fn();
            assert(bgImg25.src.includes("/stream/0"), "Hidden Picker must keep static bg-img attached (0% GPU when hidden, zero black flash on return)");
            assert.strictEqual(pImgRemovedSrc25, 0, "Hidden Picker must not clear static bg-img src");
            await pImgWin25.__agyPreSyncFrame({ parallax: { nx: 0.4, ny: -0.3 }, videoEpochMs: 1700000000000 });
            assert(typeof pImgWin25.__agyPreSyncFrame === "function", "Picker must expose __agyPreSyncFrame for zero-twitch pre-show parallax sync");
            for (const fn of pImgWinEvs25.get("agy-tab-visibility") || []) fn({ detail: { visible: true } });
            assert(bgImg25.src.includes("/stream/0"), "Returning to Picker must immediately display attached static bg-img");

            // Early Chromium VRAM/MSAA performance switches in appLifecycle.js
            const appLife25 = require(path.join(ROOT, "customization/agy/host/appLifecycle.js"));
            const swMap25 = new Map();
            const mockApp25 = {
                commandLine: {
                    hasSwitch: (k) => swMap25.has(k),
                    appendSwitch: (k, v) => swMap25.set(k, v === undefined ? true : String(v)),
                },
            };
            const applied25 = appLife25.applyEarlyChromiumPerfSwitches(mockApp25);
            assert.strictEqual(swMap25.get("gpu-rasterization-msaa-sample-count"), "0", "Must disable 4x MSAA tile bloat on 2-CU iGPU");
            assert.strictEqual(swMap25.get("num-raster-threads"), "2", "Must cap renderer raster threads to 2");
            assert.strictEqual(swMap25.get("force-gpu-mem-available-mb"), "128", "Must cap Chromium GPU tile/transfer VRAM pool to 128 MB");
            assert.strictEqual(swMap25.get("enable-gpu-memory-buffer-video-frames"), true, "Must enable zero-copy GPU memory buffer video frames");
            assert.strictEqual(swMap25.has("enable-zero-copy"), false, "Must NOT force enable-zero-copy (saves ~56 MB Dedicated VRAM on 485 MB iGPU)");
            assert.strictEqual(swMap25.get("max-active-webgl-contexts"), "2", "Must cap active WebGL contexts");
            assert.strictEqual(applied25.length, 5);
            // Respects user override & skips headless
            const swHeadless25 = new Map([["headless", true]]);
            assert.deepStrictEqual(appLife25.applyEarlyChromiumPerfSwitches({
                commandLine: { hasSwitch: (k) => swHeadless25.has(k), appendSwitch: (k, v) => swHeadless25.set(k, v) },
            }), [], "Must skip GPU switches in headless mode");
        }

        // === [26/26] Shell Picker & TabBar Synchronous Bootstrap Hydration, Paint Gate & reduceMotion ===
        {
            console.log("[26/26] Testing Shell HTML data-agy-boot, Picker initialVideos paint gate, TabBar initialMedia hydration & reduceMotion...");
            const shellRenderer26 = require(path.join(ROOT, "customization/agy/shell/shellRenderer.js"));
            const deps26 = {
                readAppearanceConfig: () => ({
                    themeMode: "dark",
                    bgMode: "wallpaper",
                    wallpaperEnabled: true,
                    currentId: "img26",
                    reduceMotion: false,
                    parallaxEnabled: true,
                }),
                readExtrasConfigSync: () => ({ showPlayer: true, playerPosition: "tabbar" }),
                getAccountsSnapshot: () => ({ activeId: "default", viewMode: "picker", openTabOrder: ["default"], accounts: [{ id: "default", label: "Main", email: "main@test.local" }] }),
                getMediaEnabled: () => true,
                scanWallpapers: () => [{ id: "img26", index: 0, kind: "scene", name: "hero.png", isMature: false, isLowRes: false }],
                scanCustomFonts: () => [{ id: "f26", name: "Inter Custom", cssFamily: "'Inter Custom', sans-serif", url: "/fonts/file/f26" }],
                getMediaStatus: () => ({ status: "playing", title: "Midnight City", artist: "M83", playing: true, volume: 70, muted: false }),
            };
            const pickerHtml26 = shellRenderer26.renderPickerHtml(12326, "tok_26", { ...deps26, initialVisible: true });
            const tabbarHtml26 = shellRenderer26.renderTabBarHtml(12326, "tok_26", deps26);
            assert(pickerHtml26.includes('data-agy-boot="pending"'), "Picker HTML must start with data-agy-boot='pending'");
            assert(tabbarHtml26.includes('data-agy-boot="pending"'), "TabBar HTML must start with data-agy-boot='pending'");
            assert(pickerHtml26.includes('"initialVideos":[{"id":"img26"'), "Picker HTML must embed initialVideos synchronously for zero-delay wallpaper mount");
            assert(tabbarHtml26.includes('"initialMedia":{"status":"playing","title":"Midnight City"'), "TabBar HTML must embed cached initialMedia synchronously");

            const reducedDeps26 = { ...deps26, initialVisible: true, readAppearanceConfig: () => ({ themeMode: "dark", bgMode: "solid", wallpaperEnabled: false, reduceMotion: true }) };
            const pickerRedHtml26 = shellRenderer26.renderPickerHtml(12326, "tok_26", reducedDeps26);
            assert(pickerRedHtml26.includes('data-agy-reduce-motion="1"'), "Shell HTML must pre-apply data-agy-reduce-motion='1' when reduceMotion is enabled");

            const runShellScript26 = (htmlStr, filename) => {
                const scriptMatch = htmlStr.match(/<script>([\s\S]*?)<\/script>/);
                assert(scriptMatch, `${filename}: inline script must exist`);
                const docAttrs = new Map([["data-agy-boot", "pending"]]);
                if (htmlStr.includes('data-agy-reduce-motion="1"')) docAttrs.set("data-agy-reduce-motion", "1");
                const els = new Map();
                const getEl = (id) => {
                    if (!els.has(id)) {
                        const evs = new Map();
                        const el = {
                            id,
                            innerHTML: "",
                            textContent: "",
                            value: "",
                            src: "",
                            complete: false,
                            naturalWidth: 0,
                            readyState: 0,
                            paused: true,
                            hidden: false,
                            disabled: false,
                            style: {
                                display: "",
                                setProperty(k, v) { this[k] = String(v); },
                                getPropertyValue(k) { return this[k] || ""; },
                            },
                            dataset: {},
                            classList: { _s: new Set(), add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); }, toggle(c, f) { const on = f === undefined ? !this._s.has(c) : Boolean(f); if (on) this._s.add(c); else this._s.delete(c); }, contains(c) { return this._s.has(c); } },
                            children: [],
                            appendChild(c) { this.children.push(c); return c; },
                            append(...args) { this.children.push(...args); },
                            replaceChildren(...args) { this.children = [...args]; },
                            setAttribute(k, v) { if (k === "src") this.src = String(v); this._a = this._a || new Map(); this._a.set(k, String(v)); },
                            getAttribute(k) { if (k === "src") return this.src; return this._a?.get(k) ?? null; },
                            removeAttribute(k) { if (k === "src") this.src = ""; this._a?.delete(k); },
                            addEventListener(ev, fn) { if (!evs.has(ev)) evs.set(ev, []); evs.get(ev).push(fn); },
                            removeEventListener() {},
                            dispatchEvent(ev) { const t = typeof ev === "string" ? ev : ev?.type; for (const fn of (evs.get(t) || []).slice()) fn(ev); },
                            play: () => Promise.resolve(),
                            pause() { this.paused = true; },
                            load() {},
                            getBoundingClientRect: () => ({ left: 0, top: 0, width: 120, height: 32, right: 120, bottom: 32 }),
                            querySelector: () => null,
                            querySelectorAll: () => [],
                        };
                        els.set(id, el);
                    }
                    return els.get(id);
                };
                const timers = [];
                let tid = 1;
                const readyPosts = [];
                const docEl = {
                    dataset: new Proxy({}, {
                        get(_, prop) {
                            const attr = "data-" + String(prop).replace(/[A-Z]/g, (m) => "-" + m.toLowerCase());
                            return docAttrs.get(attr);
                        },
                        set(_, prop, val) {
                            const attr = "data-" + String(prop).replace(/[A-Z]/g, (m) => "-" + m.toLowerCase());
                            docAttrs.set(attr, String(val));
                            return true;
                        },
                    }),
                    style: { _m: new Map(), setProperty(k, v) { this._m.set(k, String(v)); }, getPropertyValue(k) { return this._m.get(k) || ""; } },
                    getAttribute: (k) => (docAttrs.has(k) ? docAttrs.get(k) : null),
                    setAttribute: (k, v) => docAttrs.set(k, String(v)),
                    removeAttribute: (k) => docAttrs.delete(k),
                };
                const doc = {
                    documentElement: docEl,
                    body: getEl("body"),
                    head: getEl("head"),
                    hidden: false,
                    getElementById: getEl,
                    createElement: (tag) => {
                        const tmp = getEl("__el_" + Math.random());
                        tmp.tagName = String(tag || "DIV").toUpperCase();
                        return tmp;
                    },
                    querySelector: () => null,
                    querySelectorAll: () => [],
                    addEventListener() {},
                    removeEventListener() {},
                };
                const winEvs = new Map();
                const win = {
                    innerWidth: 1280,
                    innerHeight: 800,
                    document: doc,
                    matchMedia: () => ({ matches: false }),
                    addEventListener: (ev, fn) => { if (!winEvs.has(ev)) winEvs.set(ev, []); winEvs.get(ev).push(fn); },
                    removeEventListener() {},
                    dispatchEvent: (ev) => { for (const fn of (winEvs.get(ev?.type) || []).slice()) fn(ev); },
                };
                const ctx = vm.createContext({
                    window: win,
                    document: doc,
                    navigator: {},
                    performance: { now: () => Date.now() },
                    CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
                    EventSource: class { addEventListener() {} close() {} },
                    fetch: (u, o) => {
                        const s = String(u || "");
                        if (s.includes("/ui/ready")) {
                            readyPosts.push(JSON.parse(String(o?.body || "{}")));
                            return Promise.resolve({ json: async () => ({ ok: true }) });
                        }
                        // Intentionally never resolves /list to prove synchronous bootstrap hydration!
                        if (s.includes("/list")) return new Promise(() => {});
                        return Promise.resolve({ json: async () => ({}) });
                    },
                    setTimeout: (fn, ms) => { const item = { id: tid++, fn, ms: Number(ms) || 0, cleared: false }; timers.push(item); return item.id; },
                    clearTimeout: (id) => { for (const t of timers) if (t.id === id) t.cleared = true; },
                    setInterval: () => 1,
                    clearInterval() {},
                    requestAnimationFrame: (fn) => { fn(); return 1; },
                    Math, Date, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, Promise, parseInt, parseFloat, isFinite, isNaN, encodeURIComponent,
                });
                ctx.globalThis = ctx;
                vm.runInContext(scriptMatch[1], ctx, { filename });
                return { win, docEl, docAttrs, getEl, timers, readyPosts };
            };

            // 1) Picker mounts wallpaper synchronously from initialVideos, waits for image load -> sends /ui/ready while HOLDING pending -> agy-reveal -> revealing -> ready
            const pk26 = runShellScript26(pickerHtml26, "picker26.test.js");
            const bgImg26 = pk26.getEl("bg-img");
            assert(bgImg26.src.includes("/stream/0"), "Picker must mount initial wallpaper synchronously from __boot.initialVideos before /list resolves");
            assert.strictEqual(pk26.docAttrs.get("data-agy-boot"), "pending", "Picker must hold paint gate in 'pending' until initial wallpaper image loads");
            assert.strictEqual(pk26.readyPosts.length, 0);
            bgImg26.complete = true;
            bgImg26.naturalWidth = 1920;
            bgImg26.dispatchEvent("load");
            assert.strictEqual(pk26.readyPosts.length, 1, "Picker must POST /ui/ready once initial wallpaper image loads");
            assert.strictEqual(pk26.readyPosts[0].view, "picker");
            assert.strictEqual(pk26.docAttrs.get("data-agy-boot"), "pending", "Picker must hold 'pending' until BaseWindow.show() dispatches agy-reveal (no off-screen animation)");
            pk26.win.dispatchEvent({ type: "agy-reveal", detail: { cold: true, view: "picker", reason: "ready" } });
            assert.strictEqual(pk26.docAttrs.get("data-agy-boot"), "revealing", "Picker must enter 'revealing' once host dispatches agy-reveal");
            const firstCard26 = pk26.getEl("grid").children[0];
            assert(firstCard26 && firstCard26.style["--agy-stagger"] === "0", "Picker cards must carry --agy-stagger index for cascading reveal");
            for (const t of pk26.timers.slice()) if (!t.cleared && t.ms === 680) t.fn();
            assert.strictEqual(pk26.docAttrs.get("data-agy-boot"), "ready", "Picker reveal must finish cleanly into 'ready'");

            // 2) Picker with reduceMotion=true transitions directly to 'ready' (0ms)
            const pkRed26 = runShellScript26(pickerRedHtml26, "pickerRed26.test.js");
            assert.strictEqual(pkRed26.docAttrs.get("data-agy-boot"), "ready", "Picker with reduceMotion=true must jump straight to 'ready' (0ms)");
            assert.strictEqual(pkRed26.readyPosts.length, 1);

            // 3) TabBar hydrates initialMedia synchronously on frame 0, holds pending until agy-reveal, staggers tabs & finishes cleanly into 'ready'
            const tb26 = runShellScript26(tabbarHtml26, "tabbar26.test.js");
            assert.strictEqual(tb26.readyPosts.length, 1);
            assert.strictEqual(tb26.readyPosts[0].view, "tabbar");
            assert.strictEqual(tb26.docAttrs.get("data-agy-boot"), "pending", "TabBar must hold 'pending' until BaseWindow.show() dispatches agy-reveal");
            assert(tb26.win.__agyTabbarApi.getState().desiredTextW >= 104, "TabBar must compute track text width synchronously from initialMedia on frame 0");
            const firstTab26 = tb26.getEl("tabs").children.find((c) => String(c.className || "").includes("tab"));
            assert(firstTab26 && firstTab26.style["--agy-stagger"] === "0", "TabBar tabs must carry --agy-stagger index for cascading reveal");
            tb26.win.dispatchEvent({ type: "agy-reveal", detail: { cold: true, view: "tabbar", reason: "ready" } });
            assert.strictEqual(tb26.docAttrs.get("data-agy-boot"), "revealing", "TabBar must enter 'revealing' on host agy-reveal");
            for (const t of tb26.timers.slice()) if (!t.cleared && t.ms === 620) t.fn();
            assert.strictEqual(tb26.docAttrs.get("data-agy-boot"), "ready", "TabBar reveal must finish cleanly into 'ready'");

            // 4) extrasPlugin embeds initialAccounts & initialMedia synchronously into __AGY_EXTRAS_BOOT__ (zero stale placeholder wakeup)
            const extrasPlugin26 = require(path.join(ROOT, "customization/agy/plugins/extrasPlugin.js"));
            const bootstrap26 = require(path.join(ROOT, "customization/agy/core/bootstrap.js"));
            const prevAccSvc26 = bootstrap26.getService("accountsStore");
            const prevMpSvc26 = bootstrap26.getService("mediaPlugin");
            bootstrap26.registerService("accountsStore", {
                getAccountsSnapshot: () => ({ accounts: [{ id: "default", customLabel: "Work", displayName: "Alice", email: "alice@test.local", status: "ready" }] }),
            });
            bootstrap26.registerService("mediaPlugin", {
                getLastStatus: () => ({ status: "Playing", title: "Nightcall", artist: "Kavinsky", volume: 65, muted: false }),
            });
            try {
                const exBundle26 = extrasPlugin26.buildExtrasClientJs("default", 12326, "tok_26", {
                    includeWallpaper: true, includeMedia: true, includeContext: true, includeAccounts: true, includePrivacy: true,
                });
                assert(exBundle26.includes('"initialAccounts":[{"id":"default","customLabel":"Work"'), "extrasPlugin must embed initialAccounts synchronously so sidebar account button renders real identity on frame 0");
                assert(exBundle26.includes('"initialMedia":{"status":"Playing","title":"Nightcall"'), "extrasPlugin must embed initialMedia synchronously so sidebar player renders real track/volume on frame 0");
            } finally {
                if (prevAccSvc26) bootstrap26.registerService("accountsStore", prevAccSvc26);
                if (prevMpSvc26) bootstrap26.registerService("mediaPlugin", prevMpSvc26);
            }
        }

        // [27/27] Picker GPU budget flags (data-agy-live-video / data-agy-parallax) & isolated .bg-layer parallax vars (zero root style recalc)
        {
            console.log("[27/27] Testing Picker GPU blur flags & isolated .bg-layer parallax vars...");
            const pickerSrc27 = fs.readFileSync(path.join(ROOT, "customization/agy/shell/picker.js"), "utf8");
            assert(
                pickerSrc27.includes("function syncPickerGpuBudgetFlags()") &&
                pickerSrc27.includes("docEl.dataset.agyLiveVideo") &&
                pickerSrc27.includes("docEl.dataset.agyParallax"),
                "picker.js must sync data-agy-live-video and data-agy-parallax flags for 2-CU iGPU blur budgeting"
            );
            assert(
                pickerSrc27.includes('pickerBgLayerEl = document.querySelector(".bg-layer")') &&
                pickerSrc27.includes("targetStyle.setProperty(\"--agy-parallax-x\""),
                "picker.js must isolate parallax CSS variables onto .bg-layer instead of mutating documentElement.style on every pointermove"
            );

            // Runtime check: execute picker.js with a .bg-layer mock and verify pointermove updates .bg-layer.style, NOT documentElement.style
            const bgLayerStyleProps = new Map();
            const docElStyleProps = new Map();
            const docElDataset = {};
            const bgLayerEl = {
                style: {
                    setProperty(k, v) { bgLayerStyleProps.set(k, String(v)); },
                    getPropertyValue(k) { return bgLayerStyleProps.get(k) || ""; },
                },
            };
            const makePickerEl27 = (id = "") => ({
                id,
                style: { display: "", opacity: "", filter: "", objectFit: "", setProperty() {}, removeProperty() {} },
                dataset: {},
                classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
                setAttribute() {},
                getAttribute: () => null,
                removeAttribute() {},
                addEventListener() {},
                removeEventListener() {},
                append() {},
                appendChild() {},
                prepend() {},
                replaceChildren() {},
                querySelector: () => null,
                querySelectorAll: () => [],
                play: async () => {},
                pause() {},
                load() {},
            });
            const els27 = new Map([
                ["bg-video", makePickerEl27("bg-video")],
                ["bg-img", makePickerEl27("bg-img")],
                ["bg-shader", makePickerEl27("bg-shader")],
                ["grid", makePickerEl27("grid")],
                ["banner", makePickerEl27("banner")],
                ["banner-text", makePickerEl27("banner-text")],
            ]);
            const winListeners27 = new Map();
            const doc27 = {
                documentElement: {
                    dataset: docElDataset,
                    style: {
                        setProperty(k, v) { docElStyleProps.set(k, String(v)); },
                        getPropertyValue(k) { return docElStyleProps.get(k) || ""; },
                        removeProperty(k) { docElStyleProps.delete(k); },
                    },
                    setAttribute(k, v) { if (k.startsWith("data-")) docElDataset[k] = String(v); },
                    removeAttribute(k) { delete docElDataset[k]; },
                    getAttribute(k) { return docElDataset[k] ?? null; },
                },
                body: makePickerEl27("body"),
                head: makePickerEl27("head"),
                hidden: false,
                visibilityState: "visible",
                getElementById: (id) => els27.get(id) || makePickerEl27(id),
                querySelector: (sel) => (sel === ".bg-layer" ? bgLayerEl : null),
                querySelectorAll: () => [],
                createElement: (t) => makePickerEl27(t),
                addEventListener() {},
                removeEventListener() {},
            };
            const win27 = {
                document: doc27,
                innerWidth: 1440,
                innerHeight: 900,
                __AGY_SHELL_BOOT__: {
                    port: 0,
                    token: "",
                    initialVisible: true,
                    initialConfig: {
                        bgMode: "wallpaper",
                        wallpaperEnabled: true,
                        parallaxEnabled: true,
                        reduceMotion: false,
                        staticWallpaperMode: false,
                    },
                    initialVideos: [{ id: "v0", index: 0, kind: "video", title: "LiveClip" }],
                    initialFonts: [],
                    initialAccounts: { accounts: [{ id: "default", status: "ready" }] },
                },
                addEventListener(t, fn) {
                    if (!winListeners27.has(t)) winListeners27.set(t, []);
                    winListeners27.get(t).push(fn);
                },
                removeEventListener() {},
                dispatchEvent() {},
                matchMedia: () => ({ matches: true, addEventListener() {} }),
                __AgyContrast: require(path.join(ROOT, "customization/agy/core/colorContrast.js")),
            };
            const sb27 = {
                window: win27,
                document: doc27,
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
                RegExp,
                JSON,
                Promise,
                encodeURIComponent,
                setTimeout: () => 1,
                clearTimeout() {},
                setInterval: () => 1,
                clearInterval() {},
                requestAnimationFrame: (fn) => { fn(); return 1; },
                cancelAnimationFrame() {},
                fetch: async () => ({ ok: false, json: async () => ({}) }),
            };
            sb27.globalThis = sb27;
            const sharedSrc27 = fs.readFileSync(path.join(ROOT, "customization/agy/shell/sharedTheme.js"), "utf8");
            vm.runInNewContext(sharedSrc27 + "\n" + pickerSrc27, sb27);

            assert.strictEqual(docElDataset.agyLiveVideo, "1", "Picker with active video wallpaper must set data-agy-live-video='1'");
            assert.strictEqual(docElDataset.agyParallax, "1", "Picker with parallax enabled must set data-agy-parallax='1'");
            docElStyleProps.clear();
            bgLayerStyleProps.clear();
            for (const fn of (winListeners27.get("pointermove") || [])) {
                fn({ clientX: 1100, clientY: 300 });
            }
            assert(bgLayerStyleProps.has("--agy-parallax-x"), "Picker pointermove must write --agy-parallax-x directly to .bg-layer.style");
            assert(!docElStyleProps.has("--agy-parallax-x"), "Picker pointermove must NOT mutate documentElement.style (avoids full-DOM style recalc)");
        }

        // [28/28] Pure-CSS renderSplashHtml (0 JS, poster/fallback, reduceMotion) & Picker FX Continuity Bus parity
        {
            console.log("[28/28] Testing pure-CSS renderSplashHtml (0 JS) & Picker FX continuity/parity (parallax, baked filter, lumaBoost, poster detach)...");
            const shellMod28 = require(path.join(ROOT, "customization/agy/shell/shellRenderer.js"));
            let posterBuildTriggered28 = 0;

            // 1) Pure-CSS splash with static image wallpaper: 0 <script> tags, /poster/0 bg, compositor rotate3d spinner
            const splashImgHtml = shellMod28.renderSplashHtml(45678, "stok28", {
                readAppearanceConfig: () => ({ bgMode: "wallpaper", wallpaperEnabled: true, themeMode: "dark", dim: 0.4, reduceMotion: false, currentId: "img0" }),
                scanWallpapers: () => [{ id: "img0", index: 0, kind: "image" }],
                getCachedWallpaperMetrics: () => ({ id: "img0", adaptiveRgb: "120, 200, 255", lumaBoost: 0.15 }),
            });
            assert(!/<script\b/i.test(splashImgHtml), "renderSplashHtml must contain ZERO <script> tags (javascript: false)");
            assert(splashImgHtml.includes("http://127.0.0.1:45678/poster/0?t=stok28"), "Static image splash must use /poster/:index background");
            assert(splashImgHtml.includes("@keyframes agySplashSpin") && splashImgHtml.includes("rotate3d(0,0,1,360deg)") && splashImgHtml.includes("will-change:transform"), "Splash spinner must use compositor-only rotate3d + will-change: transform");
            assert(splashImgHtml.includes('html[data-agy-reduce-motion="1"] .splash-spinner{animation:none;'), "Splash spinner must disable animation under data-agy-reduce-motion='1'");
            const cc28 = require(path.join(ROOT, "customization/agy/core/colorContrast.js"));
            const splashBaseDark = cc28.buildUiDesignTokens({ themeMode: "dark", effectiveMode: "dark", tintRgb: "12, 14, 20", accentRgb: "120, 200, 255", panelAlpha: 0.72, reduceBackdropBlur: true, panelBlurPx: 20, dim: 0.4, lumaBoost: 0.15 }).layers.baseAlpha;
            const expectedSplashImgOp = Math.min(0.94, 1 - (1 - 0.55) * (1 - splashBaseDark)).toFixed(3);
            assert(splashImgHtml.includes(`opacity:${expectedSplashImgOp}`), `Splash scrim must combine dim+lumaBoost with baseAlpha (expected opacity:${expectedSplashImgOp})`);
            assert(/scale\(1\.0[5-9]\d{2}\)/.test(splashImgHtml), "Splash background must apply matching parallax overscanScale when parallax is enabled");

            // 1b) Splash honors autoContrast=false (0 boost) and computes light-mode boost from (255 - darkLuma) instead of stale dark lumaBoost
            const splashNoAutoContrast = shellMod28.renderSplashHtml(45678, "stok28", {
                readAppearanceConfig: () => ({ bgMode: "wallpaper", wallpaperEnabled: true, themeMode: "dark", dim: 0.4, autoContrast: false, currentId: "img0" }),
                scanWallpapers: () => [{ id: "img0", index: 0, kind: "image" }],
                getCachedWallpaperMetrics: () => ({ id: "img0", adaptiveRgb: "120, 200, 255", brightLuma: 220, darkLuma: 30, lumaBoost: 0.25 }),
            });
            const expectedNoAutoOp = Math.min(0.94, 1 - (1 - 0.4) * (1 - splashBaseDark)).toFixed(3);
            assert(splashNoAutoContrast.includes(`opacity:${expectedNoAutoOp}`), `Splash scrim must NOT add lumaBoost when autoContrast=false (expected opacity:${expectedNoAutoOp})`);
            const splashLightMode = shellMod28.renderSplashHtml(45678, "stok28", {
                readAppearanceConfig: () => ({ bgMode: "wallpaper", wallpaperEnabled: true, themeMode: "light", dim: 0.36, autoContrast: true, currentId: "img0" }),
                scanWallpapers: () => [{ id: "img0", index: 0, kind: "image" }],
                getCachedWallpaperMetrics: () => ({ id: "img0", adaptiveRgb: "120, 200, 255", brightLuma: 10, darkLuma: 20, lumaBoost: 0 }),
            });
            const lightBoost28 = cc28.getContrastBoost(255 - 20, 0.36);
            const splashBaseLight = cc28.buildUiDesignTokens({ themeMode: "light", effectiveMode: "light", tintRgb: "250, 251, 254", accentRgb: "120, 200, 255", panelAlpha: 0.72, reduceBackdropBlur: true, panelBlurPx: 20, dim: 0.36, lumaBoost: lightBoost28 }).layers.baseAlpha;
            const expectedLightSplashOp = Math.min(0.94, 1 - (1 - Math.min(0.92, 0.36 + lightBoost28)) * (1 - splashBaseLight)).toFixed(3);
            assert(splashLightMode.includes(`opacity:${expectedLightSplashOp}`), `Light-mode splash must compute lumaBoost from (255 - darkLuma) blended with baseAlpha (expected opacity:${expectedLightSplashOp})`);

            // 2) Video wallpaper WITHOUT cached poster falls back cleanly to gradient (no broken background-image) and triggers async poster build
            const splashVidNoPoster = shellMod28.renderSplashHtml(45678, "stok28", {
                readAppearanceConfig: () => ({ bgMode: "wallpaper", wallpaperEnabled: true, themeMode: "dark", reduceMotion: true, currentId: "vid0" }),
                scanWallpapers: () => [{ id: "vid0", index: 0, kind: "video" }],
                getExistingVideoPosterPath: () => "",
                ensureVideoPosterBuild: () => { posterBuildTriggered28++; },
            });
            assert(!splashVidNoPoster.includes('class="splash-bg"'), "Video without cached poster must fall back cleanly to theme gradient without broken image");
            assert.strictEqual(posterBuildTriggered28, 1, "Video without cached poster must trigger background ensureVideoPosterBuild");
            assert(splashVidNoPoster.includes('data-agy-reduce-motion="1"'), "Splash HTML must mirror reduceMotion=true onto <html>");

            // 3) Video wallpaper WITH cached poster renders /poster/0
            const splashVidCached = shellMod28.renderSplashHtml(45678, "stok28", {
                readAppearanceConfig: () => ({ bgMode: "wallpaper", wallpaperEnabled: true, themeMode: "dark", currentId: "vid0" }),
                scanWallpapers: () => [{ id: "vid0", index: 0, kind: "video" }],
                getExistingVideoPosterPath: () => "/tmp/poster_abc.jpg",
            });
            assert(splashVidCached.includes("http://127.0.0.1:45678/poster/0?t=stok28"), "Video with cached poster must render /poster/:index on splash");

            // 4) shell.css parity: no diverging rotateX/rotateY, no transition: transform on .bg-layer media, no agyShellBgSettle scale jump
            const shellCss28 = fs.readFileSync(path.join(ROOT, "customization/agy/shell/shell.css"), "utf8");
            assert(!shellCss28.includes("rotateX(var(--agy-parallax-rx"), "shell.css must not diverge from themeRuntime with rotateX/rotateY");
            assert(!shellCss28.includes("transition: transform 0.14s ease-out"), "shell.css .bg-layer media must not lag behind host continuity snap with CSS transition");
            assert(!shellCss28.includes("@keyframes agyShellBgSettle"), "shell.css must not run 1.02->1 scale jump on .bg-layer reveal");

            // 5) Picker runtime FX continuity: agy-tab-visibility snaps parallax without reset on blur/applyWallpaper, applies proxyBakedFilter + lumaBoost + poster before 3.5s detach
            const pickerSrc28 = fs.readFileSync(path.join(ROOT, "customization/agy/shell/picker.js"), "utf8");
            const sharedSrc28 = fs.readFileSync(path.join(ROOT, "customization/agy/shell/sharedTheme.js"), "utf8");
            const contrast28 = require(path.join(ROOT, "customization/agy/core/colorContrast.js"));
            const winEvs28 = new Map();
            const sseEvs28 = new Map();
            const timers28 = [];
            let tid28 = 1;
            const bgLayerProps28 = new Map();
            const docElProps28 = new Map();
            const mkNode28 = (id = "") => {
                const attrs = new Map();
                const evs = new Map();
                const el = {
                    id, tagName: "DIV", children: [], dataset: {}, className: "", textContent: "", innerHTML: "",
                    src: "", currentTime: 5.5, duration: 60, videoWidth: 1280, videoHeight: 720, readyState: 4, paused: true, muted: true, playbackRate: 1,
                    style: {
                        display: "", filter: "", objectFit: "",
                        setProperty(k, v) { if (id === "bg-layer") bgLayerProps28.set(k, String(v)); else if (id === "html") docElProps28.set(k, String(v)); },
                        getPropertyValue(k) { return (id === "bg-layer" ? bgLayerProps28.get(k) : docElProps28.get(k)) || ""; },
                    },
                    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
                    setAttribute(k, v) { attrs.set(k, String(v)); if (k === "src") el.src = String(v); },
                    getAttribute(k) { return k === "src" ? (el.src || null) : (attrs.has(k) ? attrs.get(k) : null); },
                    removeAttribute(k) { attrs.delete(k); if (k === "src") el.src = ""; },
                    appendChild(c) { this.children.push(c); return c; },
                    append(...args) { for (const c of args) this.children.push(c); },
                    replaceChildren(...args) { this.children = [...args]; },
                    remove() {},
                    addEventListener(ev, fn) { if (!evs.has(ev)) evs.set(ev, []); evs.get(ev).push(fn); },
                    removeEventListener() {},
                    querySelector: () => null, querySelectorAll: () => [],
                    getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 30, right: 100, bottom: 30 }),
                    play: () => { el.paused = false; return Promise.resolve(); },
                    pause: () => { el.paused = true; },
                    load() {},
                    getContext: () => ({ drawImage() {} }),
                    toDataURL: () => "data:image/jpeg;base64,MOCKPOSTER28",
                };
                return el;
            };
            const bgLayer28 = mkNode28("bg-layer");
            const bgVid28 = mkNode28("bg-video");
            const bgImg28 = mkNode28("bg-img");
            const docEl28 = mkNode28("html");
            const els28 = new Map([["bg-video", bgVid28], ["bg-img", bgImg28], ["bg-shader", mkNode28("bg-shader")], ["grid", mkNode28("grid")], ["banner", mkNode28("banner")], ["banner-text", mkNode28("banner-text")]]);
            const doc28 = {
                documentElement: docEl28, body: mkNode28("body"), head: mkNode28("head"), hidden: false,
                getElementById: (id) => els28.get(id) || mkNode28(id),
                querySelector: (sel) => (sel === ".bg-layer" ? bgLayer28 : null),
                querySelectorAll: () => [],
                createElement: (t) => mkNode28(t),
                addEventListener() {}, removeEventListener() {},
            };
            const win28 = {
                document: doc28, innerWidth: 1280, innerHeight: 800,
                __agyHostFocusSync: true, __agyHostWindowFocused: true,
                matchMedia: () => ({ matches: true, addEventListener() {} }),
                addEventListener(ev, fn) { if (!winEvs28.has(ev)) winEvs28.set(ev, []); winEvs28.get(ev).push(fn); },
                removeEventListener() {},
                dispatchEvent(ev) { for (const fn of (winEvs28.get(ev.type) || []).slice()) fn(ev); },
                CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
            };
            win28.window = win28;
            const sb28 = {
                window: win28, document: doc28, console, Math, Date, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, Promise, encodeURIComponent,
                __AgyContrast: contrast28,
                __AGY_SHELL_BOOT__: {
                    baseUrl: "http://127.0.0.1:45678", apiToken: "tok28", initialVisible: true,
                    videoEpochMs: Date.now() - 12000,
                    initialWallpaperMetrics: { id: "v28", adaptiveRgb: "100, 180, 255", lumaBoost: 0.22 },
                    initialConfig: { bgMode: "wallpaper", wallpaperEnabled: true, parallaxEnabled: true, parallaxStrength: 1.0, videoSat: 1.4, videoContrast: 1.1, dim: 0.36, currentId: "v28" },
                    initialAccounts: { accounts: [{ id: "default", displayName: "Primary" }], openTabOrder: [] },
                    initialVideos: [{ id: "v28", index: 0, kind: "video", proxyBakedFilter: { sat: 1.4, con: 1.1 } }],
                },
                CustomEvent: win28.CustomEvent,
                requestAnimationFrame: (fn) => { fn(); return 1; }, cancelAnimationFrame() {},
                setTimeout: (fn, ms) => { const item = { id: tid28++, fn, ms: Number(ms) || 0, cleared: false }; timers28.push(item); return item.id; },
                clearTimeout: (id) => { const it = timers28.find((t) => t.id === id); if (it) it.cleared = true; },
                setInterval: () => 1, clearInterval() {},
                EventSource: class { addEventListener(ev, fn) { sseEvs28.set(ev, fn); } close() {} },
                fetch: async () => ({ ok: false, json: async () => ({}) }),
            };
            sb28.globalThis = sb28;
            vm.runInNewContext(sharedSrc28 + "\n" + pickerSrc28, sb28);

            // Baked filter parity & initial lumaBoost parity
            assert.strictEqual(bgVid28.style.filter, "none", "Picker must clear CSS filter when active video proxyBakedFilter matches sat/con");
            assert(parseFloat(docElProps28.get("--agy-scrim-opacity")) >= 0.55, `Picker must include host-cached lumaBoost in --agy-scrim-opacity (got ${docElProps28.get("--agy-scrim-opacity")})`);

            // Host Continuity Bus parallax snap matches themeRuntime formula (28 * 1.0 * 1.0 = 28px -> nx=0.5 => -14.0px, ny=-0.5 => 10.9px)
            win28.dispatchEvent(new win28.CustomEvent("agy-tab-visibility", { detail: { visible: true, parallax: { nx: 0.5, ny: -0.5 }, videoEpochMs: Date.now() - 15000 } }));
            assert.strictEqual(bgLayerProps28.get("--agy-parallax-x"), "-14.0px", "Picker parallax X must match themeRuntime math exactly");
            assert.strictEqual(bgLayerProps28.get("--agy-parallax-y"), "10.9px", "Picker parallax Y must match themeRuntime math exactly");

            // Window blur under __agyHostFocusSync must NOT reset Picker parallax back to 0px
            win28.dispatchEvent({ type: "blur" });
            assert.strictEqual(bgLayerProps28.get("--agy-parallax-x"), "-14.0px", "Window blur must preserve Picker parallax X (no snap to 0)");

            // Hiding Picker schedules 3500ms detach which captures poster BEFORE clearing src
            timers28.length = 0;
            win28.dispatchEvent(new win28.CustomEvent("agy-tab-visibility", { detail: { visible: false } }));
            const detach28 = timers28.find((t) => !t.cleared && t.ms === 3500);
            assert(detach28, "Hiding Picker must schedule 3500ms video detach");
            detach28.fn();
            assert.strictEqual(bgVid28.src, "", "Detaching hidden Picker video must clear src");
            assert.strictEqual(bgVid28.getAttribute("poster"), "data:image/jpeg;base64,MOCKPOSTER28", "Detaching hidden Picker video must set captured poster frame to avoid black flash on return");

            // Regression (Bug #4): Picker disables lumaBoost when autoContrast=false and resets stale lumaBoost when wallpaper ID changes via SSE
            const cfgSse28 = sseEvs28.get("config");
            assert(typeof cfgSse28 === "function", "Picker must register SSE config handler");
            cfgSse28({ data: JSON.stringify({ bgMode: "wallpaper", wallpaperEnabled: true, autoContrast: false, dim: 0.36, currentId: "v28" }) });
            assert(Math.abs(parseFloat(docElProps28.get("--agy-scrim-opacity")) - 0.36) < 0.01, `Picker must zero lumaBoost when autoContrast=false (got ${docElProps28.get("--agy-scrim-opacity")})`);
            cfgSse28({ data: JSON.stringify({ bgMode: "wallpaper", wallpaperEnabled: true, autoContrast: true, dim: 0.36, currentId: "v28_other" }) });
            assert(Math.abs(parseFloat(docElProps28.get("--agy-scrim-opacity")) - 0.36) < 0.01, `Picker must reset stale lumaBoost when switching to another wallpaper ID (got ${docElProps28.get("--agy-scrim-opacity")})`);
        }

        // 29) TabBar active tab must NOT render bottom accent underline strip (.tab::after) while preserving active fill & border
        {
            console.log("[29/29] Testing removal of TabBar active-tab bottom accent strip (.tab::after)...");
            const shellRenderer29 = require(path.join(ROOT, "customization/agy/shell/shellRenderer.js"));
            const tabbarHtml29 = shellRenderer29.renderTabBarHtml(12345, "tok_29");
            assert(!tabbarHtml29.includes(".tab::after"), "Rendered TabBar HTML must not contain .tab::after bottom strip rules");
            assert(!tabbarHtml29.includes(".tab.active::after"), "Rendered TabBar HTML must not contain .tab.active::after bottom strip rule");
            const activeRule29 = /\.tab\.active\s*\{([^}]*)\}/.exec(tabbarHtml29);
            assert(activeRule29 && activeRule29[1].includes("background:") && activeRule29[1].includes("border-color:"), "TabBar .tab.active must retain its accent background and border styling");
        }

        // 30) 60 FPS Motion Architecture: TabBar/Picker Keyed Reconciliation, Strict Stagger Order, Scale Progress Bars & Safe Exit Timers
        {
            console.log("[30/30] Testing TabBar/Picker keyed reconciliation, strict stagger order, GPU scale fills & safe exit choreography...");
            const shRenderer30 = require(path.join(ROOT, "customization/agy/shell/shellRenderer.js"));
            const shellCss30 = fs.readFileSync(path.join(ROOT, "customization/agy/shell/shell.css"), "utf8");
            assert(!/\.bar\.boot-anim\s*\{[^}]*translate3d\(\s*0\s*,\s*-?\d+px/i.test(shellCss30) && !/@keyframes\s+agyShellBarEnter\s*\{[^}]*translate3d\(\s*0\s*,\s*-?[1-9]/i.test(shellCss30), "TabBar bar enter must preserve 0px vertical join");

            // A) TabBar Keyed Reconciliation VM Test: empty hint -> async accounts -> add 4th tab -> close tab -> swap -> reduceMotion
            const tbHtml30 = shRenderer30.renderTabBarHtml(40130, "tok_sh_30", {
                getAccountsSnapshot: () => ({ activeId: "a1", viewMode: "tab", openTabOrder: [], accounts: [], platform: process.platform }),
            });
            const tbScript30 = /<script>([\s\S]*)<\/script>/.exec(tbHtml30)[1];
            const tbSse30 = new Map();
            const tbTimers30 = [];
            const tbEls30 = new Map();
            const mkTb30 = (tag, id = "") => {
                const cls = new Set();
                const attrs = new Map();
                let childrenArr = [];
                const styleMap = new Map();
                const styleObj = {
                    display: "", background: "", color: "", transform: "", opacity: "",
                    setProperty: (k, v) => styleMap.set(k, String(v)),
                    getPropertyValue: (k) => styleMap.get(k) || "",
                    removeProperty: (k) => styleMap.delete(k),
                };
                const el = {
                    nodeType: 1, tagName: String(tag).toUpperCase(), id, dataset: {}, style: styleObj,
                    get children() { return childrenArr; },
                    set children(v) { childrenArr = Array.isArray(v) ? v : []; },
                    get firstElementChild() { return childrenArr[0] || null; },
                    get nextElementSibling() { return this._next || null; },
                    get className() { return Array.from(cls).join(" "); },
                    set className(v) { cls.clear(); String(v || "").split(/\s+/).filter(Boolean).forEach((x) => cls.add(x)); },
                    classList: {
                        add: (...a) => a.forEach((x) => cls.add(x)),
                        remove: (...a) => a.forEach((x) => cls.delete(x)),
                        toggle: (c, f) => { const on = f === undefined ? !cls.has(c) : Boolean(f); if (on) cls.add(c); else cls.delete(c); return on; },
                        contains: (c) => cls.has(c),
                    },
                    innerHTML: "", textContent: "",
                    setAttribute: (k, v) => attrs.set(k, String(v)),
                    getAttribute: (k) => attrs.get(k) ?? null,
                    hasAttribute: (k) => attrs.has(k),
                    removeAttribute: (k) => attrs.delete(k),
                    insertBefore(node, ref) {
                        const prevIdx = childrenArr.indexOf(node);
                        if (prevIdx >= 0) childrenArr.splice(prevIdx, 1);
                        const idx = ref ? childrenArr.indexOf(ref) : -1;
                        if (idx >= 0) childrenArr.splice(idx, 0, node);
                        else childrenArr.push(node);
                        node.parentElement = el;
                        node.parentNode = el;
                        for (let i = 0; i < childrenArr.length; i++) childrenArr[i]._next = childrenArr[i + 1] || null;
                        return node;
                    },
                    appendChild(c) { return this.insertBefore(c, null); },
                    append(...ns) { ns.forEach((n) => this.appendChild(n)); },
                    replaceChildren(...ns) { childrenArr = ns.slice(); for (let i = 0; i < childrenArr.length; i++) { childrenArr[i].parentElement = el; childrenArr[i].parentNode = el; childrenArr[i]._next = childrenArr[i + 1] || null; } },
                    removeChild(c) { const idx = childrenArr.indexOf(c); if (idx >= 0) { childrenArr.splice(idx, 1); c.parentElement = null; c.parentNode = null; } return c; },
                    remove() { if (el.parentNode && typeof el.parentNode.removeChild === "function") el.parentNode.removeChild(el); },
                    addEventListener() {}, removeEventListener() {},
                    getBoundingClientRect: () => ({ left: 10 + childrenArr.indexOf(el) * 90, top: 2, width: 88, height: 28, right: 98, bottom: 30 }),
                    querySelector: () => null, querySelectorAll: () => [], contains: () => false, closest: () => null,
                };
                return el;
            };
            const tbDoc30 = {
                documentElement: mkTb30("html"), body: mkTb30("body"), hidden: false,
                createElement: (t) => mkTb30(t),
                getElementById: (id) => { if (!tbEls30.has(id)) tbEls30.set(id, mkTb30("div", id)); return tbEls30.get(id); },
                querySelector: (s) => (s === ".bar" ? tbDoc30.getElementById("bar") : null), querySelectorAll: () => [], addEventListener() {}, removeEventListener() {},
            };
            const tbWin30 = {
                document: tbDoc30, innerWidth: 1280,
                matchMedia: () => ({ matches: false, addEventListener() {} }),
                addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
            };
            const sbTb30 = {
                window: tbWin30, document: tbDoc30,
                EventSource: class { addEventListener(ev, fn) { tbSse30.set(ev, fn); } close() {} },
                fetch: () => Promise.resolve({ json: () => Promise.resolve({}) }),
                requestAnimationFrame: (fn) => { fn(); return 1; }, cancelAnimationFrame() {},
                setTimeout: (fn, ms) => { const e = { fn, ms, cleared: false }; tbTimers30.push(e); return e; },
                clearTimeout: (e) => { if (e) e.cleared = true; },
                setInterval: () => 1, clearInterval() {},
                Date, Math, Number, String, Boolean, Array, Object, Set, Map, WeakMap, JSON, Promise, RegExp, encodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
            };
            sbTb30.window.window = sbTb30.window;
            vm.runInNewContext(tbScript30, sbTb30, { filename: "tabbar30.motion.test.js" });

            // First async account delivery mounts tabs keyed cleanly with stagger indexes
            tbSse30.get("accounts")({
                data: JSON.stringify({
                    activeId: "a1", viewMode: "tab", openTabOrder: ["a1", "a2", "a3"],
                    accounts: [{ id: "a1", displayName: "One" }, { id: "a2", displayName: "Two" }, { id: "a3", displayName: "Three" }],
                }),
            });
            const tabsContainer30 = tbEls30.get("tabs");
            const tabNodes30 = tabsContainer30.children.filter((n) => n.classList.contains("tab"));
            assert.strictEqual(tabNodes30.length, 3, "Keyed reconciler must mount 3 account tabs");
            assert.strictEqual(tabNodes30[0].style.getPropertyValue("--agy-stagger"), "0");
            assert.strictEqual(tabNodes30[2].style.getPropertyValue("--agy-stagger"), "2");
            assert.strictEqual(tbEls30.get("bar")?.style.getPropertyValue("--agy-tab-count"), "3", ".bar must receive --agy-tab-count for strict reveal order");
            assert.strictEqual(tabsContainer30.style.getPropertyValue("--agy-tab-count"), "3", "#tabs must receive --agy-tab-count");
            tbDoc30.documentElement.dataset.agyBoot = "ready";

            // Add a4 and switch active tab -> existing nodes keep exact identity, only a4 gets .agy-tab-enter
            tbSse30.get("accounts")({
                data: JSON.stringify({
                    activeId: "a2", viewMode: "tab", openTabOrder: ["a1", "a2", "a3", "a4"],
                    accounts: [{ id: "a1", displayName: "One" }, { id: "a2", displayName: "Two" }, { id: "a3", displayName: "Three" }, { id: "a4", displayName: "Four" }],
                }),
            });
            const tabsAfterAdd = tabsContainer30.children.filter((n) => n.classList.contains("tab"));
            assert.strictEqual(tabsAfterAdd[0], tabNodes30[0], "Adding tab must preserve existing a1 DOM node");
            assert.strictEqual(tabsAfterAdd[1], tabNodes30[1], "Adding tab must preserve existing a2 DOM node");
            assert(tabsAfterAdd[3].classList.contains("agy-tab-enter"), "Newly opened tab a4 must get .agy-tab-enter");
            assert(!tabsAfterAdd[0].classList.contains("agy-tab-enter"), "Existing tab a1 must NOT re-play .agy-tab-enter");

            // Close a3 -> node stays briefly with .agy-tab-exit then detaches after timer
            tbSse30.get("accounts")({
                data: JSON.stringify({
                    activeId: "a2", viewMode: "tab", openTabOrder: ["a1", "a2", "a4"],
                    accounts: [{ id: "a1", displayName: "One" }, { id: "a2", displayName: "Two" }, { id: "a4", displayName: "Four" }],
                }),
            });
            assert(tabNodes30[2].classList.contains("agy-tab-exit"), "Closed tab a3 must transition smoothly via .agy-tab-exit before removal");
            for (const t of tbTimers30) if (!t.cleared) t.fn();
            assert(!tabsContainer30.children.includes(tabNodes30[2]), "Closed tab a3 must detach cleanly after exit timer completes");

            // B) Picker Keyed Reconciler + GPU Scale Quota Bars + Closing Modals
            const pkHtml30 = shRenderer30.renderPickerHtml(40131, "tok_pk_30", {
                getAccountsSnapshot: () => ({
                    activeId: "a1", viewMode: "picker", openTabOrder: ["a1"],
                    accounts: [{ id: "a1", displayName: "Alpha", quotas: [{ label: "Claude Models", remainingFraction: 0.8 }] }],
                    platform: process.platform,
                }),
            });
            const pkScript30 = /<script>([\s\S]*)<\/script>/.exec(pkHtml30)[1];
            const pkSse30 = new Map();
            const pkTimers30 = [];
            const pkEls30 = new Map();
            const mkPk30 = (tag, id = "") => mkTb30(tag, id);
            const pkDoc30 = {
                documentElement: mkPk30("html"), body: mkPk30("body"), hidden: false,
                activeElement: null,
                createElement: (t) => mkPk30(t),
                getElementById: (id) => { if (!pkEls30.has(id)) pkEls30.set(id, mkPk30("div", id)); return pkEls30.get(id); },
                querySelector: (s) => (s === ".bar" ? tbDoc30.getElementById("bar") : null), querySelectorAll: () => [], addEventListener() {}, removeEventListener() {},
            };
            const pkWin30 = {
                document: pkDoc30, innerWidth: 1280, innerHeight: 800,
                matchMedia: () => ({ matches: false, addEventListener() {} }),
                addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
            };
            const sbPk30 = {
                window: pkWin30, document: pkDoc30,
                EventSource: class { addEventListener(ev, fn) { pkSse30.set(ev, fn); } close() {} },
                fetch: () => Promise.resolve({ json: () => Promise.resolve({}) }),
                requestAnimationFrame: (fn) => { fn(); return 1; }, cancelAnimationFrame() {},
                setTimeout: (fn, ms) => { const e = { fn, ms, cleared: false }; pkTimers30.push(e); return e; },
                clearTimeout: (e) => { if (e) e.cleared = true; },
                setInterval: () => 1, clearInterval() {},
                Date, Math, Number, String, Boolean, Array, Object, Set, Map, WeakMap, JSON, Promise, RegExp, encodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
            };
            sbPk30.window.window = sbPk30.window;
            vm.runInNewContext(pkScript30, sbPk30, { filename: "picker30.motion.test.js" });
            const pkGrid30 = pkEls30.get("grid");
            const firstCard30 = pkGrid30.children[0];
            const collectHtml30 = (el) => (!el ? "" : (el.innerHTML || "") + (el.children || []).map(collectHtml30).join(""));
            const cardHtml30 = collectHtml30(firstCard30);
            assert(firstCard30 && cardHtml30.includes("transform:scaleX(") && !/q-fill"[^>]*width:\s*80%/.test(cardHtml30), "Picker card quota bar must render via GPU scaleX() transform rather than layout width%");
            pkDoc30.documentElement.dataset.agyBoot = "ready";
            pkSse30.get("accounts")({
                data: JSON.stringify({
                    activeId: "a1", viewMode: "picker", openTabOrder: ["a1", "a2"],
                    accounts: [
                        { id: "a1", displayName: "Alpha", quotas: [{ label: "Claude Models", remainingFraction: 0.6 }] },
                        { id: "a2", displayName: "Beta", quotas: [{ label: "Claude Models", remainingFraction: 0.9 }] },
                    ],
                }),
            });
            assert.strictEqual(pkGrid30.children[0], firstCard30, "Keyed Picker reconciler must reuse existing a1 card node");
            assert(pkGrid30.children[1].classList.contains("agy-card-enter"), "Newly added account card a2 must receive .agy-card-enter");
            pkSse30.get("accounts")({
                data: JSON.stringify({
                    activeId: "a1", viewMode: "picker", openTabOrder: ["a1"],
                    accounts: [{ id: "a1", displayName: "Alpha" }],
                }),
            });
            assert(pkGrid30.children.some((c) => c.classList.contains("agy-card-exit")), "Removed account card a2 must exit smoothly via .agy-card-exit");
            for (const t of pkTimers30) if (!t.cleared) t.fn();
            assert.strictEqual(pkGrid30.children.length, 1, "Removed account card a2 must be detached after exit timer");
        }

        // [31/31] Picker pre-sync replay guard (0ms bright flash & 0ms header blank) + deferred accounts flush + TabBar parallax bridge
        {
            console.log("[31/31] Testing Picker preSync everVisiblyRevealed guard, deferred render flush & /tabs/parallax route...");
            const shRenderer31 = require(path.join(ROOT, "customization/agy/shell/shellRenderer.js"));
            const pkHtml31 = shRenderer31.renderPickerHtml(40132, "tok_pk_31", {
                initialVisible: false,
                getAccountsSnapshot: () => ({
                    activeId: "a1", viewMode: "tab", openTabOrder: ["a1"],
                    accounts: [{ id: "a1", displayName: "Alpha" }],
                    platform: process.platform,
                }),
            });
            const pkScript31 = /<script>([\s\S]*)<\/script>/.exec(pkHtml31)[1];
            const pkSse31 = new Map();
            const pkEls31 = new Map();
            const pkWinEvs31 = new Map();
            const mkPk31 = (tag, id = "") => {
                const a = new Map();
                const ch = [];
                const e = {
                    nodeType: 1, tagName: String(tag).toUpperCase(), id, className: "", dataset: {}, hidden: false,
                    children: ch, childNodes: ch, style: { display: "", opacity: "", transform: "", filter: "", setProperty() {}, getPropertyValue: () => "", removeProperty() {} },
                    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
                    setAttribute(k, v) { a.set(k, String(v)); if (k.startsWith("data-")) e.dataset[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = String(v); },
                    getAttribute: (k) => a.get(k) ?? null,
                    removeAttribute(k) { a.delete(k); if (k.startsWith("data-")) delete e.dataset[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())]; },
                    appendChild(c) { ch.push(c); return c; }, append(...ns) { ns.forEach((c) => ch.push(c)); },
                    replaceChildren(...ns) { ch.length = 0; ch.push(...ns); },
                    addEventListener() {}, removeEventListener() {},
                };
                return e;
            };
            const pkDoc31 = {
                documentElement: mkPk31("html"), body: mkPk31("body"), hidden: true,
                createElement: (t) => mkPk31(t),
                getElementById: (id) => { if (!pkEls31.has(id)) pkEls31.set(id, mkPk31("div", id)); return pkEls31.get(id); },
                querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, removeEventListener() {},
            };
            const CE31 = class { constructor(t, o) { this.type = t; this.detail = o?.detail; } };
            const pkWin31 = {
                document: pkDoc31, innerWidth: 1920, innerHeight: 1080, CustomEvent: CE31,
                matchMedia: () => ({ matches: false, addEventListener() {} }),
                addEventListener(ev, fn) { if (!pkWinEvs31.has(ev)) pkWinEvs31.set(ev, []); pkWinEvs31.get(ev).push(fn); },
                removeEventListener() {},
                dispatchEvent(ev) { for (const fn of (pkWinEvs31.get(ev.type) || []).slice()) fn(ev); },
            };
            const sbPk31 = {
                window: pkWin31, document: pkDoc31, CustomEvent: CE31,
                EventSource: class { addEventListener(ev, fn) { pkSse31.set(ev, fn); } close() {} },
                fetch: () => Promise.resolve({ ok: true, json: async () => ({}) }),
                requestAnimationFrame: (fn) => { fn(); return 1; }, cancelAnimationFrame() {},
                setTimeout: () => 1, clearTimeout() {}, setInterval: () => 1, clearInterval() {},
                Date, Math, Number, String, Boolean, Array, Object, Set, Map, WeakMap, JSON, Promise, RegExp, encodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
            };
            sbPk31.window.window = sbPk31.window;
            vm.runInNewContext(pkScript31, sbPk31, { filename: "picker31.presync.test.js" });

            const pkGrid31 = pkEls31.get("grid");
            assert.strictEqual(pkGrid31.children.length, 1);
            // Simulate hidden SSE update queued while Picker is invisible
            pkSse31.get("accounts")({
                data: JSON.stringify({
                    activeId: "a1", viewMode: "tab", openTabOrder: ["a1", "a2"],
                    accounts: [{ id: "a1", displayName: "Alpha" }, { id: "a2", displayName: "Beta" }],
                }),
            });
            assert.strictEqual(pkGrid31.children.length, 1, "Hidden Picker must defer SSE re-render until preSync/show");
            // Open Picker from active tab -> __agyPreSyncFrame must flush deferred render & mark ready WITHOUT triggering later cold replay flash
            pkDoc31.hidden = false;
            await pkWin31.__agyPreSyncFrame({ fromTabSwitch: true, parallax: { nx: 0.25, ny: -0.5 } });
            assert.strictEqual(pkGrid31.children.length, 2, "__agyPreSyncFrame must flush deferred accounts render BEFORE raising Picker above tab");
            assert.strictEqual(pkDoc31.documentElement.getAttribute("data-agy-boot"), "ready");
            // Even if host sends a late cold reveal event, already pre-synced Picker must NEVER revert data-agy-boot back to 'pending' (bright flash / blank header!)
            pkWin31.dispatchEvent(new CE31("agy-reveal", { detail: { cold: true, firstReveal: true, view: "picker", fromTabSwitch: true } }));
            assert.strictEqual(pkDoc31.documentElement.getAttribute("data-agy-boot"), "ready", "Pre-synced Picker must NEVER reset data-agy-boot back to 'pending' on agy-reveal");

            // Check /tabs/parallax route & tabbar pointermove bridge wiring
            const accPluginSrc31 = fs.readFileSync(path.join(ROOT, "customization/agy/plugins/accountsPlugin.js"), "utf8");
            const tbJsSrc31 = fs.readFileSync(path.join(ROOT, "customization/agy/shell/tabbar.js"), "utf8");
            assert(accPluginSrc31.includes('"/tabs/parallax"') && tbJsSrc31.includes('"/tabs/parallax"'), "accountsPlugin.js and tabbar.js must wire /tabs/parallax cursor continuity bridge");
        }

        // Antigravity 2.39.0 parity: windowState transientBounds guard, dynamic RUN_IN_BACKGROUND tray,
        // CUA sub-flags refresh, exitComputerFgStage ordering before flushTrackedWindowState, and RU i18n
        {
            const hooks239 = JSON.parse(fs.readFileSync(path.join(ROOT, "customization/hooks/host-hooks.json"), "utf8"));
            const wsEntry = hooks239.files.find((f) => f.target === "dist/windowState.js");
            assert(wsEntry && wsEntry.hooks[0].code.includes("transientBoundsWindows.delete(win);"),
                "2.39.0 window-state-safe-dispose hook must preserve transientBoundsWindows.delete(win)");

            const appLifecycle239 = require(path.join(ROOT, "customization/agy/host/appLifecycle.js"));
            const tabManager239 = require(path.join(ROOT, "customization/agy/services/tabManager.js"));
            const pluginHost239 = require(path.join(ROOT, "customization/agy/core/pluginHost.js"));
            const origIsEnabled = pluginHost239.isPluginEnabled;
            const origCreateWin = tabManager239.createMainTabWindow;
            const origOpenAcc = tabManager239.openOrActivateAccount;
            const origSetActiveCb = tabManager239.setActiveLsChangedCallback;
            const origSyncShortcuts = tabManager239.syncGlobalShortcuts;
            const origProxyAuth = tabManager239.ensureProxyAuthHandler;
            const origCloseQuit = tabManager239.closeAllViewsForQuit;
            const origUnregSc = tabManager239.unregisterAllGlobalShortcuts;

            const events239 = [];
            let storageCb239 = null;
            let runInBgCb239 = null;
            let trayCreateCount = 0;
            let trayDestroyCount = 0;
            let appLocksRefreshCount = 0;
            let subFlagsRefreshCount = 0;

            pluginHost239.isPluginEnabled = (n) => n === "accounts";
            tabManager239.createMainTabWindow = async () => {};
            tabManager239.openOrActivateAccount = async () => {};
            tabManager239.setActiveLsChangedCallback = () => {};
            tabManager239.syncGlobalShortcuts = () => {};
            tabManager239.ensureProxyAuthHandler = () => {};
            tabManager239.closeAllViewsForQuit = async () => {};
            tabManager239.unregisterAllGlobalShortcuts = () => {};

            try {
                const booted = await appLifecycle239.bootTabbedApplication({
                    app: { getName: () => "Antigravity", isPackaged: true, focus() {}, quit() {} },
                    Menu: { getApplicationMenu: () => null },
                    constants: {
                        WINDOW_ORIGIN: "https://127.0.0.1",
                        RC_BROWSER_STREAM_FLAG: "rc_bs",
                        CUSTOM_FLAG_OVERRIDES_STORAGE_KEY: "custom_flags",
                        CUA_FG_STAGE_MODE_FLAG: "cua_stage",
                        CUA_TRAY_FLAG: "cua_tray",
                    },
                    lsLogPath: "",
                    electronLogFile: "",
                    wslOptions: {},
                    hostBridgeServer: { close: async () => {} },
                    storageManager: {
                        getItemsSync: () => ({}),
                        onDidChange: (cb) => {
                            if (!storageCb239) storageCb239 = cb;
                            return { dispose() {} };
                        },
                    },
                    computerUseOn: false,
                    registerComputerUse: () => {},
                    computerMod: {
                        refreshComputerAppLocks: () => { appLocksRefreshCount++; },
                        refreshComputerSubFlags: () => { subFlagsRefreshCount++; },
                        exitComputerFgStage: () => { events239.push("exitComputerFgStage"); },
                    },
                    mendelFlagSyncMod: {
                        evaluateRemoteControlBrowserStreamEnabled: () => false,
                        startMendelFlagSync: () => ({ dispose() {} }),
                    },
                    browserViewerHandlerMod: {
                        registerBrowserViewer() {},
                        unregisterBrowserViewer: async () => {},
                        syncBrowserViewerHostPresence() {},
                    },
                    captureWindowMod: { disposeCaptureWindow() {} },
                    menuMod: {
                        setupApplicationMenu() {},
                        wslConnectMenuTemplate: async () => null,
                        wslReopenLocallyTemplate: () => null,
                    },
                    trayMod: {
                        createTray: () => { trayCreateCount++; },
                        destroyTray: () => { trayDestroyCount++; },
                        insertTrayMenuItem() {},
                    },
                    updaterMod: { initAutoUpdater() {}, getLastState: () => ({ type: "idle" }) },
                    openStartupSshWindows: () => {},
                    cliProfile: "",
                    pendingDeepLink: null,
                    plugins: [],
                    hostDeps: {
                        languageServer: { setupLocalCertTrust() {}, configureLanguageServerPool() {}, killLanguageServer: async () => {} },
                        utils: { getHubWindows: () => [], getFocusedHubWindow: () => null },
                    },
                    settingsService: {
                        onSettingChanged: (_k, cb) => { runInBgCb239 = cb; return { dispose() {} }; },
                        getSetting: async () => false,
                    },
                    settingsServiceMod: { SettingKey: { RUN_IN_BACKGROUND: "runInBackground" } },
                    isQuitting: () => false,
                    getBrowserViewerRegistered: () => false,
                    setBrowserViewerRegistered() {},
                    getBrowserViewerStorageSub: () => null,
                    setBrowserViewerStorageSub() {},
                    getMendelFlagSync: () => null,
                    setMendelFlagSync() {},
                    setHasStarted() {},
                });
                assert.strictEqual(booted, true);
                assert.strictEqual(trayCreateCount, 0, "2.39.0: Tray must NOT be created when RUN_IN_BACKGROUND is false");
                assert(typeof runInBgCb239 === "function", "2.39.0: Must subscribe to RUN_IN_BACKGROUND setting");
                runInBgCb239(true);
                assert.strictEqual(trayCreateCount, 1, "2.39.0: Enabling RUN_IN_BACKGROUND must create tray");
                runInBgCb239(false);
                assert.strictEqual(trayDestroyCount, 1, "2.39.0: Disabling RUN_IN_BACKGROUND must destroy tray");
                runInBgCb239(true);
                assert.strictEqual(trayCreateCount, 2);

                // CUA 2.39.0 flags refresh
                assert(typeof storageCb239 === "function");
                storageCb239({ cua_stage: true });
                assert.strictEqual(appLocksRefreshCount, 1, "2.39.0: CUA_FG_STAGE_MODE_FLAG change must trigger refreshComputerAppLocks");
                storageCb239({ cua_tray: true });
                assert.strictEqual(subFlagsRefreshCount, 1, "2.39.0: CUA_TRAY_FLAG change must trigger refreshComputerSubFlags");

                // before-quit must exit Stage Mode BEFORE flushing window bounds and destroy tray
                await appLifecycle239.handleBeforeQuitCleanup({
                    electron: { BrowserWindow: { getAllWindows: () => [] } },
                    utils: { getHubWindows: () => [], getFocusedHubWindow: () => null },
                    windowState: { flushTrackedWindowState: () => { events239.push("flushTrackedWindowState"); } },
                    captureWindow: { disposeCaptureWindow() {} },
                    computerMod: { exitComputerFgStage: () => { events239.push("exitComputerFgStage"); } },
                    trayMod: { destroyTray: () => { trayDestroyCount++; } },
                    lsPoolMod: { killLanguageServer: async () => {} },
                });
                assert.deepStrictEqual(events239, ["exitComputerFgStage", "flushTrackedWindowState"],
                    "2.39.0: exitComputerFgStage must run BEFORE flushTrackedWindowState on quit");
                assert.strictEqual(trayDestroyCount, 2, "2.39.0: Quit cleanup must destroy active tray");
            } finally {
                pluginHost239.isPluginEnabled = origIsEnabled;
                tabManager239.createMainTabWindow = origCreateWin;
                tabManager239.openOrActivateAccount = origOpenAcc;
                tabManager239.setActiveLsChangedCallback = origSetActiveCb;
                tabManager239.syncGlobalShortcuts = origSyncShortcuts;
                tabManager239.ensureProxyAuthHandler = origProxyAuth;
                tabManager239.closeAllViewsForQuit = origCloseQuit;
                tabManager239.unregisterAllGlobalShortcuts = origUnregSc;
            }

            // 2.39.0 RU i18n coverage (sidebar display/filter menu, API Keys, Conversation Forking, Save Image)
            const i18nPlugin239 = require(path.join(ROOT, "customization/agy/plugins/i18nPlugin.js"));
            const sbI18n239 = vm.createContext({
                window: {},
                localStorage: { getItem: () => JSON.stringify({ lang: "en" }) },
                document: { querySelectorAll: () => [], documentElement: { nodeType: 1 }, createTreeWalker: () => ({ nextNode: () => null }) },
                MutationObserver: function () { return { observe() {}, disconnect() {} }; },
            });
            vm.runInContext(i18nPlugin239.buildI18nClientJs(), sbI18n239);
            const tr239 = sbI18n239.window.__agyI18n;
            assert.strictEqual(tr239._translateTextForTest("Sort By"), "Сортировка");
            assert.strictEqual(tr239._translateTextForTest("Manual Order"), "Вручную");
            assert.strictEqual(tr239._translateTextForTest("Filters"), "Фильтры");
            assert.strictEqual(tr239._translateTextForTest("Last Activity"), "Последняя активность");
            assert.strictEqual(tr239._translateTextForTest("Any time"), "За всё время");
            assert.strictEqual(tr239._translateTextForTest("14 days"), "14 дней");
            assert.strictEqual(tr239._translateTextForTest("Show Automations"), "Показывать автоматизации");
            assert.strictEqual(tr239._translateTextForTest("Show Plugins"), "Показывать плагины");
            assert.strictEqual(tr239._translateTextForTest("Subtitle"), "Подзаголовок");
            assert.strictEqual(tr239._translateTextForTest("Decorations"), "Значки");
            assert.strictEqual(tr239._translateTextForTest("API Keys"), "API-ключи");
            assert.strictEqual(tr239._translateTextForTest("Gemini API Key"), "API-ключ Gemini");
            assert.strictEqual(tr239._translateTextForTest("Fork Conversation"), "Создать ветку диалога");
            assert.strictEqual(tr239._translateTextForTest("Fork in New Git Worktree"), "Ветка в новом Git Worktree");
            assert.strictEqual(tr239._translateTextForTest("Forked from Main Chat"), "Ответвлено от Main Chat");
            assert.strictEqual(tr239._translateTextForTest("Save Image"), "Сохранить изображение");
            assert.strictEqual(tr239._translateTextForTest("Relaunch"), "Перезапустить");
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
