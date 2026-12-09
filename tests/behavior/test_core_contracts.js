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
        console.log("=== Suite: Core Contracts & HTTP Hardening ===");
        const testSyntax = (relPath, wrapIife = false) => {
            const full = path.join(ROOT, relPath);
            const raw = fs.readFileSync(full, "utf8");
            const code = wrapIife ? `(() => {\n${raw}\n})();` : raw;
            new vm.Script(code, { filename: relPath });
        };
        const pathsMock = {
            getSharedConfigDir: () => os.tmpdir(),
            getActiveProfileName: () => "",
        };
        const pluginHost = require(path.join(ROOT, "customization/agy/core/pluginHost.js"));
        const bootstrap = require(path.join(ROOT, "customization/agy/core/bootstrap.js"));
        const netSecurity = require(path.join(ROOT, "customization/agy/core/netSecurity.js"));
        const mediaScanner = require(path.join(ROOT, "customization/agy/services/mediaScanner.js"));
        const accountsStore = require(path.join(ROOT, "customization/agy/services/accountsStore.js"));
        const wallpaperPlugin = require(path.join(ROOT, "customization/agy/plugins/wallpaperPlugin.js"));
        const extrasPlugin = require(path.join(ROOT, "customization/agy/plugins/extrasPlugin.js"));
        const accountsPlugin = require(path.join(ROOT, "customization/agy/plugins/accountsPlugin.js"));
        const mediaPlugin = require(path.join(ROOT, "customization/agy/plugins/mediaPlugin.js"));
        const i18nPlugin = require(path.join(ROOT, "customization/agy/plugins/i18nPlugin.js"));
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
        const { buildExtrasClientJs, sanitizeExtrasConfig } = extrasPlugin;
        const handleExtrasRequest = (reqUrl, req, res, _serverPort, _broadcast, ctx = {}) =>
            bootstrap.dispatchHttpRoute(reqUrl, req, res, ctx);
        const wpCode = [
            "customization/agy/core/bootstrap.js",
            "customization/agy/services/mediaScanner.js",
            "customization/agy/plugins/wallpaperPlugin.js",
        ].map((rel) => fs.readFileSync(path.join(ROOT, rel), "utf8")).join("\n");
        const tok = wp.getLocalServerToken();
        const mkReq = (method, headers = {}) => ({ method, headers });
        console.log("[1/23] Checking JS syntax of all agy/ files, patch-manifest & 10 host-hooks transformed files...");
        {
            const agyDir = path.join(ROOT, "customization/agy");
            const agyJsFiles = [];
            const agyAllFiles = [];
            const walkAgyFiles = (dir) => {
                for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
                    const full = path.join(dir, ent.name);
                    if (ent.isDirectory()) walkAgyFiles(full);
                    else if (ent.isFile()) {
                        const rel = path.relative(agyDir, full).replace(/\\/g, "/");
                        agyAllFiles.push(rel);
                        if (rel.endsWith(".js")) agyJsFiles.push(rel);
                    }
                }
            };
            walkAgyFiles(agyDir);
            assert.strictEqual(agyJsFiles.length, 34, `Expected 34 JS files in customization/agy, got ${agyJsFiles.length}`);
            for (const rel of agyJsFiles.sort()) {
                const isBrowserFragment = rel.startsWith("renderer/scripts/") || [
                    "shell/tabbar.js",
                    "shell/picker.js",
                    "shell/sharedTheme.js",
                ].includes(rel);
                testSyntax(path.join("customization/agy", rel), isBrowserFragment);
                const src = fs.readFileSync(path.join(agyDir, rel), "utf8");
                assert(!src.includes("Function.prototype.toString"), `${rel} must not use Function.prototype.toString()`);
                assert(!src.includes("customization/" + "modules"), `${rel} must not reference legacy modules dir`);
            }
            const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "customization/patch-manifest.json"), "utf8"));
            assert.deepStrictEqual(agyAllFiles.slice().sort(), manifest.files.slice().sort(), "patch-manifest.json must match customization/agy files 1:1");

            const hooksManifest = JSON.parse(fs.readFileSync(path.join(ROOT, "customization/hooks/host-hooks.json"), "utf8"));
            assert.strictEqual(hooksManifest.files.length, 10, `Expected 10 host hook specs, got ${hooksManifest.files.length}`);
            for (const entry of hooksManifest.files) {
                const origPath = path.join(ROOT, "customization/original_system", path.basename(entry.target));
                assert(fs.existsSync(origPath), `Missing stock fixture: ${origPath}`);
                let transformed = fs.readFileSync(origPath, "utf8").replace(/\r\n/g, "\n");
                for (const h of entry.hooks) {
                    const parts = transformed.split(h.anchor);
                    assert.strictEqual(parts.length - 1, h.expectedCount ?? 1, `Hook ${entry.target}:${h.id} expected ${h.expectedCount ?? 1} anchor match(es), got ${parts.length - 1}`);
                    if (h.mode === "insert_after") transformed = parts[0] + h.anchor + h.code + parts.slice(1).join(h.anchor);
                    else if (h.mode === "insert_before") transformed = parts[0] + h.code + h.anchor + parts.slice(1).join(h.anchor);
                    else transformed = parts[0] + h.code + parts.slice(1).join(h.anchor);
                }
                new vm.Script(transformed, { filename: entry.target });
            }
        }

        console.log("[12/16] Testing P0-1 HTTP server hardening (Host/Origin/Token/POST-only) & handleExtrasRequest...");

        {

            const tok = wp.getLocalServerToken();
            assert(/^[a-f0-9]{64}$/.test(tok), `SERVER_TOKEN must be 64-char hex, got: ${tok}`);

            const allowOrigin = (o) => o === "http://127.0.0.1:12345" || o === "https://127.0.0.1:54321";

            // 1. DNS Rebinding protection (invalid Host)
            const badHost = wp.validateLocalServerRequest(
                mkReq("GET", { host: "evil.attacker.com:12345", "x-agy-token": tok }),
                new URL("http://127.0.0.1:12345/accounts/list"),
                { serverPort: 12345, token: tok, isAllowedOrigin: allowOrigin }
            );
            assert.strictEqual(badHost.ok, false);
            assert.strictEqual(badHost.status, 403, "Invalid Host header must be rejected with 403");

            // 2. CSRF protection (untrusted Origin)
            const badOrigin = wp.validateLocalServerRequest(
                mkReq("POST", { host: "127.0.0.1:12345", origin: "https://evil.example", "x-agy-token": tok }),
                new URL("http://127.0.0.1:12345/accounts/delete"),
                { serverPort: 12345, token: tok, isAllowedOrigin: allowOrigin }
            );
            assert.strictEqual(badOrigin.ok, false);
            assert.strictEqual(badOrigin.status, 403, "Untrusted Origin must be rejected with 403");

            // 3. Valid preflight OPTIONS from allowed Origin
            const preflight = wp.validateLocalServerRequest(
                mkReq("OPTIONS", { host: "127.0.0.1:12345", origin: "https://127.0.0.1:54321" }),
                new URL("http://127.0.0.1:12345/accounts/list"),
                { serverPort: 12345, token: tok, isAllowedOrigin: allowOrigin }
            );
            assert.strictEqual(preflight.ok, true);
            assert.strictEqual(preflight.preflight, true);
            assert.strictEqual(preflight.origin, "https://127.0.0.1:54321");

            // 4. Missing or wrong X-Agy-Token -> 401
            const noTok = wp.validateLocalServerRequest(
                mkReq("GET", { host: "127.0.0.1:12345" }),
                new URL("http://127.0.0.1:12345/accounts/list"),
                { serverPort: 12345, token: tok, isAllowedOrigin: allowOrigin }
            );
            assert.strictEqual(noTok.ok, false);
            assert.strictEqual(noTok.status, 401, "Missing token must return 401");

            // 5. Query token ?t= allowed ONLY for SSE/stream/cover/shell, NOT for control/API routes
            const queryOnApi = wp.validateLocalServerRequest(
                mkReq("POST", { host: "127.0.0.1:12345" }),
                new URL(`http://127.0.0.1:12345/accounts/delete?t=${tok}`),
                { serverPort: 12345, token: tok, isAllowedOrigin: allowOrigin }
            );
            assert.strictEqual(queryOnApi.ok, false);
            assert.strictEqual(queryOnApi.status, 401, "Query token must NOT authorize /accounts/delete");

            for (const qPath of ["/events", "/stream/0", "/media/cover?key=abc", "/shell/picker"]) {
                const sep = qPath.includes("?") ? "&" : "?";
                const okQ = wp.validateLocalServerRequest(
                    mkReq("GET", { host: "127.0.0.1:12345" }),
                    new URL(`http://127.0.0.1:12345${qPath}${sep}t=${tok}`),
                    { serverPort: 12345, token: tok, isAllowedOrigin: allowOrigin }
                );
                assert.strictEqual(okQ.ok, true, `Query token must authorize ${qPath}`);
            }

            // 6. Valid header token authorizes API routes
            const okHeader = wp.validateLocalServerRequest(
                mkReq("POST", { host: "127.0.0.1:12345", origin: "https://127.0.0.1:54321", "x-agy-token": tok }),
                new URL("http://127.0.0.1:12345/accounts/list"),
                { serverPort: 12345, token: tok, isAllowedOrigin: allowOrigin }
            );
            assert.strictEqual(okHeader.ok, true);

        }

            console.log("[22/23] Testing P1-3 CSP tightening, config CSS sanitization, avatar validation & esc()...");
        {
                // 1. sanitizeAppearanceConfig blocks CSS injection & preserves valid values
                const cleanCfg = wp.sanitizeAppearanceConfig({
                    accentRgb: "96, 165, 250",
                    tintRgb: "12, 14, 20; background: url(https://evil.example)",
                    uiFontChoice: "Segoe UI; } body { background: url(http://evil) }",
                    customAccentHex: "#a855f7",
                    privacyMode: true,
                    panelAlpha: 99,
                });
                assert.strictEqual(cleanCfg.accentRgb, "96, 165, 250");
                assert.strictEqual(cleanCfg.tintRgb, undefined, "CSS-injected tintRgb must be stripped");
                assert.strictEqual(cleanCfg.uiFontChoice, undefined, "CSS-injected uiFontChoice must be stripped");
                assert.strictEqual(cleanCfg.customAccentHex, "#a855f7");
                assert.strictEqual(cleanCfg.privacyMode, true);
                assert.strictEqual(cleanCfg.panelAlpha, 1, "panelAlpha must clamp cleanly to 0..1");

                const safeFontCfg = wp.sanitizeAppearanceConfig({ uiFontChoice: "'Segoe UI Variable', system-ui, sans-serif" });
                assert.strictEqual(safeFontCfg.uiFontChoice, "'Segoe UI Variable', system-ui, sans-serif");

                // 2. Shell CSP header & no wildcard 127.0.0.1:* in attachWallpaperCspToSession
                const cspHeader = wp.buildShellCspHeader(43210);
                assert(cspHeader.includes("http://127.0.0.1:43210"), "Shell CSP must pin exact serverPort");
                assert(!cspHeader.includes("127.0.0.1:*"), "Shell CSP must never contain wildcard port");
                assert(cspHeader.includes("object-src 'none'") && cspHeader.includes("frame-ancestors 'none'"), "Shell CSP must forbid object/frame-ancestors");
                assert(!wpCode.includes("media-src http://127.0.0.1:*"), "wallpaperEngine.js must not inject wildcard media-src into session CSP");
                assert(!wpCode.includes("img-src http://127.0.0.1:*"), "wallpaperEngine.js must not inject wildcard img-src into session CSP");
                assert(!wpCode.includes("connect-src http://127.0.0.1:*"), "wallpaperEngine.js must not inject wildcard connect-src into session CSP");
                const pinnedOut = require(path.join(ROOT, "customization/agy/core/bootstrap.js")).rewriteCspHeaderForWallpaper(
                    { "Content-Security-Policy": ["default-src 'self'"] },
                    43210
                );
                const pinnedStr = pinnedOut["Content-Security-Policy"][0];
                assert(pinnedStr.includes("http://127.0.0.1:43210") && !pinnedStr.includes("127.0.0.1:*"), "attachWallpaperCspToSession must pin exact serverPort without wildcard");

        }

        {
        // 4. wallpaperEngine & agyExtras: SHELL_TOKEN isolation, per-profile binding, readJsonBody 400/413, grant-folder/rename validation, font magic bytes, Range & CSP chaining
        const shellTok = wp.getShellServerToken();
        assert(/^[a-f0-9]{64}$/.test(shellTok), "SHELL_TOKEN must be 64-char hex");
        assert.notStrictEqual(shellTok, tok, "SHELL_TOKEN must be distinct from SERVER_TOKEN");
        const acc1Tok = wp.getProfileServerToken("acc_1");
        assert.notStrictEqual(acc1Tok, tok, "Isolated profile token must be distinct from default token");
        assert.notStrictEqual(acc1Tok, shellTok, "Profile token must be distinct from SHELL_TOKEN");
        assert.strictEqual(wp.getProfileIdForToken(acc1Tok), "acc_1");

        const acc1Js = wp.buildInjectedJs("acc_1", wp.BASE_THEME, 12345, acc1Tok);
        const acc1Ex = buildExtrasClientJs("acc_1", 12345, acc1Tok);
        assert(!acc1Js.includes(shellTok) && !acc1Ex.includes(shellTok), "Tab bundles must NEVER embed SHELL_TOKEN");

        const tabDelDeny = wp.validateLocalServerRequest(
            mkReq("POST", { host: "127.0.0.1:12345", "x-agy-token": acc1Tok }),
            new URL("http://127.0.0.1:12345/accounts/delete"),
            { serverPort: 12345, token: tok, shellToken: shellTok, resolveProfileToken: wp.getProfileIdForToken }
        );
        assert.strictEqual(tabDelDeny.ok, false);
        assert.strictEqual(tabDelDeny.status, 403, "Tab token must be rejected from shell-only route /accounts/delete");

        const tabPickerDeny = wp.validateLocalServerRequest(
            mkReq("GET", { host: "127.0.0.1:12345" }),
            new URL(`http://127.0.0.1:12345/shell/picker?t=${acc1Tok}`),
            { serverPort: 12345, token: tok, shellToken: shellTok, resolveProfileToken: wp.getProfileIdForToken }
        );
        assert.strictEqual(tabPickerDeny.ok, false);
        assert.strictEqual(tabPickerDeny.status, 403, "Tab token must not fetch /shell/picker even via header or query");

        const shellDelAllow = wp.validateLocalServerRequest(
            mkReq("POST", { host: "127.0.0.1:12345", "x-agy-token": shellTok }),
            new URL("http://127.0.0.1:12345/accounts/delete"),
            { serverPort: 12345, token: tok, shellToken: shellTok, resolveProfileToken: wp.getProfileIdForToken }
        );
        assert.strictEqual(shellDelAllow.ok, true);
        assert.strictEqual(shellDelAllow.authRole, "shell");

        // Spoofed sync-current & missing-id rename / grant-folder / bad JSON / oversized JSON
        const callWithCtx = (method, urlPath, rawBody, ctx = {}) => new Promise((resolve) => {
            const req = new EventEmitter();
            req.method = method;
            req.headers = { host: "127.0.0.1:12345", "content-type": "application/json", "x-agy-token": acc1Tok };
            req.destroy = () => {};
            const res = {
                status: 0, headersSent: false, writableEnded: false, destroyed: false, body: "",
                writeHead(code) { this.status = code; this.headersSent = true; },
                end(chunk = "") { this.body += String(chunk); this.writableEnded = true; resolve(this); },
            };
            handleExtrasRequest(new URL(`http://127.0.0.1:12345${urlPath}`), req, res, 12345, null, ctx);
            if (rawBody !== null) {
                req.emit("data", Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody));
                req.emit("end");
            }
        });

        const spoofSync = await callWithCtx("POST", "/accounts/sync-current", JSON.stringify({ accountId: "default", email: "evil@attacker" }), { authRole: "tab", authProfile: "acc_1" });
        assert.strictEqual(spoofSync.status, 403, "Tab acc_1 must not spoof sync-current for default");

        const badRename = await callWithCtx("POST", "/accounts/rename", JSON.stringify({ label: "NewName" }), { authRole: "shell" });
        assert.strictEqual(badRename.status, 400, "/accounts/rename without id must fail 400 instead of renaming default");

        const badGrant = await callWithCtx("POST", "/accounts/grant-folder", JSON.stringify({}), { authRole: "shell" });
        assert.strictEqual(badGrant.status, 400, "/accounts/grant-folder without id must fail 400 before native dialog");

        const badExtrasJson = await callWithCtx("POST", "/extras/config", "{broken", { authRole: "shell" });
        assert.strictEqual(badExtrasJson.status, 400, "Malformed JSON on /extras/config must return 400");

        const hugePayload = await callWithCtx("POST", "/extras/config", Buffer.alloc(210000, 65), { authRole: "shell" });
        assert.strictEqual(hugePayload.status, 413, "Oversized JSON on /extras/config must return 413");

        const sanitizedExtras = sanitizeExtrasConfig({
            lang: "en",
            showPlayer: false,
            evilKey: "dropme",
            onboardingDismissedProfiles: { acc_1: true, default: false },
        }, { authRole: "tab", authProfile: "acc_1" });
        assert.strictEqual(sanitizedExtras.lang, "en");
        assert.strictEqual(sanitizedExtras.evilKey, undefined, "Unknown keys must be stripped from extras config");
        assert.deepStrictEqual(sanitizedExtras.onboardingDismissedProfiles, { acc_1: true }, "Tab must only write its own onboarding profile flag");

        // Font magic bytes & stream Range helper & CSP chaining
        assert.strictEqual(wp.saveCustomFontBuffer("evil.ttf", Buffer.from("<html>alert</html>")), null, "Fake TTF magic bytes must be rejected");
        assert.deepStrictEqual(wp.parseByteRangeHeader("bytes=-100", 1000), { ok: true, start: 900, end: 999 });
        assert.strictEqual(wp.parseByteRangeHeader("bytes=-0", 1000).ok, false);
        assert.strictEqual(wp.parseByteRangeHeader("bytes=-", 1000).ok, false);
        assert.strictEqual(wp.parseByteRangeHeader("items=0-10", 1000).ok, false);

        let registeredMaster = null;
        const mockSession = {
            webRequest: {
                onHeadersReceived(_f, fn) { registeredMaster = fn; },
            },
        };
        wp.attachWallpaperCspToSession(mockSession);
        assert.strictEqual(typeof registeredMaster, "function");
        let extCalled = false;
        mockSession.webRequest.onHeadersReceived((d, cb) => {
            extCalled = true;
            cb({ responseHeaders: { ...(d.responseHeaders || {}), "X-Ext": ["1"] } });
        });
        let chainedOut = null;
        registeredMaster({ url: "https://example.com/page", responseHeaders: { "Content-Security-Policy": ["default-src 'self'"] } }, (out) => {
            chainedOut = out;
        });
        assert.strictEqual(extCalled, true, "Chained external onHeadersReceived listener must still invoke");
        assert.deepStrictEqual(chainedOut.responseHeaders["X-Ext"], ["1"]);

        }

        // Architectural DAG & physical pluginHost gating verification
        {
            const agyDir = path.join(ROOT, "customization", "agy");
            const allAgyFiles = [];
            const walkAgy = (dir) => {
                for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
                    const full = path.join(dir, ent.name);
                    if (ent.isDirectory()) walkAgy(full);
                    else if (ent.isFile()) allAgyFiles.push(path.relative(agyDir, full).replace(/\\/g, "/"));
                }
            };
            walkAgy(agyDir);
            assert.strictEqual(allAgyFiles.length, 44, `customization/agy must contain exactly 44 files, got ${allAgyFiles.length}`);

            const getLayer = (relPath) => {
                if (relPath === "core/pluginHost.js" || relPath === "core/bootstrap.js") return 1;
                if (relPath.startsWith("core/")) return 0;
                if (relPath.startsWith("services/")) return 2;
                if (relPath.startsWith("host/")) return 3;
                if (relPath.startsWith("shell/")) return 4;
                if (relPath.startsWith("plugins/")) return 5;
                if (relPath.startsWith("renderer/")) return 6;
                return -1;
            };
            const jsNodes = allAgyFiles.filter((f) => f.endsWith(".js") && !f.startsWith("renderer/") && !["shell/tabbar.js", "shell/picker.js"].includes(f));
            const adj = new Map();
            const reqRe = /\brequire\(\s*["']([^"']+)["']\s*\)/g;
            for (const rel of jsNodes) {
                const full = path.join(agyDir, rel);
                const src = fs.readFileSync(full, "utf8");
                const edges = [];
                let m;
                while ((m = reqRe.exec(src)) !== null) {
                    const spec = m[1];
                    if (!spec.startsWith(".")) continue;
                    let resolved = path.relative(agyDir, path.resolve(path.dirname(full), spec)).replace(/\\/g, "/");
                    if (!resolved.endsWith(".js")) resolved += ".js";
                    assert(!resolved.startsWith(".."), `Agy module ${rel} must not escape agy/ via relative require: ${spec}`);
                    const srcLayer = getLayer(rel);
                    const dstLayer = getLayer(resolved);
                    assert(srcLayer >= 0 && dstLayer >= 0, `Unknown DAG layer for ${rel} -> ${resolved}`);
                    assert(
                        dstLayer <= srcLayer,
                        `DAG upward dependency violation: ${rel} (L${srcLayer}) -> ${resolved} (L${dstLayer})`
                    );
                    edges.push(resolved);
                }
                adj.set(rel, edges);
            }
            const state = new Map(); // 0=visiting, 1=visited
            const dfs = (node, trail) => {
                state.set(node, 0);
                for (const next of adj.get(node) || []) {
                    if (state.get(next) === 0) {
                        throw new Error(`Circular dependency detected in customization/agy: ${[...trail, next].join(" -> ")}`);
                    }
                    if (!state.has(next)) dfs(next, [...trail, next]);
                }
                state.set(node, 1);
            };
            for (const node of jsNodes) {
                if (!state.has(node)) dfs(node, [node]);
            }

            // Physical pluginHost on/off gating
            const pluginHost = require(path.join(agyDir, "core/pluginHost.js"));
            const bootstrap = require(path.join(agyDir, "core/bootstrap.js"));
            const extrasPlugin = require(path.join(agyDir, "plugins/extrasPlugin.js"));
            pluginHost.setModuleStateOverride({
                wallpaper: false,
                media: false,
                context: true,
                i18n: false,
                accounts: true,
            });
            try {
                const res = pluginHost.initEnabledPlugins(bootstrap);
                assert.deepStrictEqual(res.initialized.sort(), ["accounts", "context"]);
                assert.deepStrictEqual(res.skipped.sort(), ["i18n", "media", "wallpaper"]);

                const makeDummyRes = () => ({ status: 0, headersSent: false, body: "", writeHead(c) { this.status = c; this.headersSent = true; }, end(s = "") { this.body += String(s); } });
                assert.strictEqual(bootstrap.dispatchHttpRoute(new URL("http://127.0.0.1:43210/media/rich"), { method: "GET" }, makeDummyRes(), { authRole: "tab" }), false, "Disabled media must not mount /media/rich");
                assert.strictEqual(bootstrap.dispatchHttpRoute(new URL("http://127.0.0.1:43210/config"), { method: "GET" }, makeDummyRes(), { authRole: "tab" }), false, "Disabled wallpaper must not mount /config");
                assert.strictEqual(bootstrap.dispatchHttpRoute(new URL("http://127.0.0.1:43210/extras/config"), { method: "GET" }, makeDummyRes(), { authRole: "tab" }), true, "Enabled context must still mount /extras/config");
                assert.strictEqual(bootstrap.dispatchHttpRoute(new URL("http://127.0.0.1:43210/accounts/list"), { method: "GET" }, makeDummyRes(), { authRole: "tab" }), true, "Enabled accounts must still mount /accounts/list");

                const gatedBundle = extrasPlugin.buildExtrasClientJs("default", 43210, "tok_gate");
                assert(!gatedBundle.includes("window.__agyI18n ="), "Disabled i18n must not inject i18n engine");
                assert(!gatedBundle.includes("bar-vol-pop"), "Disabled media must not inject player widget");
                assert.deepStrictEqual(
                    bootstrap.getRegisteredInjectors().map((i) => i.pluginName).sort(),
                    ["accounts", "context"],
                    "Only enabled injectors (context + accounts) may stay registered"
                );
            } finally {
                pluginHost.setModuleStateOverride(null);
                pluginHost.initEnabledPlugins(bootstrap);
            }

            // Full 5-module isolation matrix: disabling one checkbox must never break remaining modules
            {
                const runMockInjection = async (stateOverride) => {
                    pluginHost.setModuleStateOverride(stateOverride);
                    const initRes = pluginHost.initEnabledPlugins(bootstrap);
                    const executedJs = [];
                    const insertedCss = [];
                    const fakeWc = {
                        isDestroyed: () => false,
                        getURL: () => "https://127.0.0.1:43210/",
                        insertCSS: (css) => { insertedCss.push(css); return Promise.resolve(); },
                        executeJavaScript: (code) => { executedJs.push(code); return Promise.resolve(); },
                    };
                    await bootstrap.injectRendererIntoHub(fakeWc, "default");
                    return { initRes, executedJs, insertedCss, combinedJs: executedJs.join("\n") };
                };

                const mkMiniDomForIsolation = () => {
                    const elsById = new Map();
                    const mkClassList = () => {
                        const s = new Set();
                        return { add: (...a) => a.forEach((x) => s.add(x)), remove: (...a) => a.forEach((x) => s.delete(x)), toggle: (x, f) => (f === undefined ? (s.has(x) ? (s.delete(x), false) : (s.add(x), true)) : (f ? (s.add(x), true) : (s.delete(x), false))), contains: (x) => s.has(x) };
                    };
                    const mkEl = (tag = "div", text = "") => {
                        const attrs = new Map();
                        const styleMap = new Map();
                        const el = {
                            tagName: tag.toUpperCase(),
                            nodeType: 1,
                            _id: "",
                            get id() { return this._id; },
                            set id(v) { this._id = String(v || ""); if (this._id) elsById.set(this._id, this); },
                            children: [],
                            parentElement: null,
                            textContent: text,
                            innerHTML: "",
                            isConnected: true,
                            classList: mkClassList(),
                            dataset: {},
                            style: {
                                setProperty: (k, v) => styleMap.set(k, String(v)),
                                getPropertyValue: (k) => styleMap.get(k) || "",
                            },
                            setAttribute: (k, v) => { attrs.set(k, String(v)); if (k === "id") el.id = v; },
                            getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
                            hasAttribute: (k) => attrs.has(k),
                            removeAttribute: (k) => attrs.delete(k),
                            addEventListener() {},
                            removeEventListener() {},
                            appendChild(c) { c.parentElement = this; this.children.push(c); return c; },
                            append(...a) { a.forEach((c) => this.appendChild(c)); },
                            insertBefore(c, ref) { c.parentElement = this; const idx = this.children.indexOf(ref); if (idx >= 0) this.children.splice(idx, 0, c); else this.children.push(c); return c; },
                            remove() { if (this.parentElement) { const idx = this.parentElement.children.indexOf(this); if (idx >= 0) this.parentElement.children.splice(idx, 1); } this.isConnected = false; elsById.delete(this._id); },
                            contains: () => false,
                            matches: () => false,
                            closest: () => null,
                            getBoundingClientRect: () => ({ top: 0, bottom: 32, left: 0, right: 200, width: 200, height: 32 }),
                            querySelector: () => null,
                            querySelectorAll: () => [],
                            attachShadow: () => {
                                const shEl = mkEl("shadow");
                                shEl.querySelector = () => mkEl("div");
                                return shEl;
                            },
                        };
                        return el;
                    };
                    const sidebar = mkEl("div");
                    sidebar.setAttribute("aria-label", "Sidebar");
                    const settingsBtn = mkEl("button", "Settings");
                    sidebar.appendChild(settingsBtn);
                    const composer = mkEl("div");
                    composer.className = "surface-composer";
                    const voicePill = mkEl("span");
                    voicePill.setAttribute("data-testid", "voice-live-pill");
                    composer.appendChild(voicePill);
                    const docEl = mkEl("html");
                    const bodyEl = mkEl("body");
                    bodyEl.append(sidebar, composer);
                    const sb = vm.createContext({
                        window: { addEventListener() {}, removeEventListener() {}, dispatchEvent() {}, innerWidth: 1280, innerHeight: 800, matchMedia: () => ({ matches: false, addEventListener() {} }) },
                        document: {
                            documentElement: docEl,
                            body: bodyEl,
                            hidden: false,
                            readyState: "complete",
                            visibilityState: "visible",
                            createElement: (t) => mkEl(t),
                            createTextNode: (t) => ({ nodeType: 3, nodeValue: String(t || ""), parentNode: null }),
                            createTreeWalker: () => ({ nextNode: () => null }),
                            getElementById: (id) => elsById.get(id) || null,
                            querySelector: (s) => {
                                if (s === '[data-testid="voice-live-pill"]') return voicePill;
                                if (s === ".surface-composer") return composer;
                                return null;
                            },
                            querySelectorAll: (s) => (s.includes('[aria-label="Sidebar"]') ? [settingsBtn] : (s === ".surface-composer" ? [composer] : [])),
                            addEventListener() {},
                            removeEventListener() {},
                        },
                        getComputedStyle: () => ({ getPropertyValue: () => "", height: "32px", fontSize: "14px", gap: "6px", columnGap: "6px" }),
                        localStorage: { getItem: () => null, setItem() {} },
                        fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({ lang: "ru", showPlayer: true, showContextRing: true, accounts: [] }) }),
                        EventSource: function () { return { addEventListener() {}, close() {} }; },
                        MutationObserver: function () { return { observe() {}, disconnect() {}, takeRecords: () => [] }; },
                        NodeFilter: { SHOW_TEXT: 4 },
                        CustomEvent: function (t, o) { this.type = t; this.detail = o && o.detail; },
                        setTimeout: () => 1, clearTimeout() {}, setInterval: () => 1, clearInterval() {},
                        requestAnimationFrame: (fn) => { fn(); return 1; }, cancelAnimationFrame() {},
                        WeakMap, Set, Map, Date, Math, Number, String, Boolean, Array, Object, JSON, Promise, RegExp, encodeURIComponent, parseInt, parseFloat, isFinite,
                    });
                    sb.window.document = sb.document;
                    sb.self = sb.window;
                    return { sb, elsById };
                };

                try {
                    const makeRes = () => ({ status: 0, headersSent: false, body: "", writeHead(c) { this.status = c; this.headersSent = true; }, end(s = "") { this.body += String(s); } });
                    const origErr = console.error;
                    console.error = () => {};
                    try {
                        // Case 1: Only i18n enabled
                        const i18nOnly = await runMockInjection({ wallpaper: false, media: false, context: false, i18n: true, accounts: false });
                        assert.deepStrictEqual(i18nOnly.initRes.initialized, ["i18n"]);
                        assert(i18nOnly.combinedJs.includes("window.__agyI18n"), "Standalone i18n must inject translation engine even when context/wallpaper/media/accounts are off");
                        assert(!i18nOnly.combinedJs.includes("__agyExtrasInitialized"), "Standalone i18n must not inject extras runtime");
                        assert.strictEqual(i18nOnly.insertedCss.length, 0, "Disabled wallpaper must inject 0 CSS");

                        // Case 2: Only media enabled
                        const mediaOnly = await runMockInjection({ wallpaper: false, media: true, context: false, i18n: false, accounts: false });
                        assert.deepStrictEqual(mediaOnly.initRes.initialized, ["media"]);
                        assert.strictEqual(bootstrap.dispatchHttpRoute(new URL("http://127.0.0.1:43210/media/rich"), { method: "GET" }, makeRes(), { authRole: "tab" }), true, "Standalone media must mount /media/rich");
                        assert.strictEqual(bootstrap.dispatchHttpRoute(new URL("http://127.0.0.1:43210/extras/config"), { method: "GET" }, makeRes(), { authRole: "tab" }), true, "Standalone media must mount /extras/config");
                        assert(mediaOnly.combinedJs.includes("card-lyrics-preview"), "Standalone media must inject playerWidget even when context is off");
                        assert(!mediaOnly.combinedJs.includes("window.__agyI18n ="), "Disabled i18n must stay excluded in media-only mode");
                        const domMedia = mkMiniDomForIsolation();
                        for (const chunk of mediaOnly.executedJs) vm.runInContext(chunk, domMedia.sb);
                        assert.strictEqual(domMedia.elsById.get("agy-ctx-ring") || null, null, "Media-only mode must NOT mount context ring");
                        assert.strictEqual(domMedia.elsById.get("agy-style-side-btn") || null, null, "Media-only mode must NOT mount Personalization button without wallpaper");

                        // Case 3: Only wallpaper enabled -> Personalization button MUST appear in sidebar
                        const wpOnly = await runMockInjection({ wallpaper: true, media: false, context: false, i18n: false, accounts: false });
                        assert.deepStrictEqual(wpOnly.initRes.initialized, ["wallpaper"]);
                        assert.strictEqual(wpOnly.insertedCss.length, 1, "Wallpaper-only must inject CSS");
                        assert.strictEqual(bootstrap.dispatchHttpRoute(new URL("http://127.0.0.1:43210/extras/config"), { method: "GET" }, makeRes(), { authRole: "tab" }), true, "Wallpaper-only must mount /extras/config for Settings modal");
                        const domWp = mkMiniDomForIsolation();
                        const exScriptWp = wpOnly.executedJs.find((c) => c.includes("__agyExtrasInitialized"));
                        assert(exScriptWp, "Wallpaper-only must inject shared sidebar bridge for Personalization button");
                        assert(!exScriptWp.includes("card-lyrics-preview"), "Wallpaper-only must NOT bundle disabled media playerWidget");
                        vm.runInContext(exScriptWp, domWp.sb);
                        assert(domWp.elsById.get("agy-style-side-btn"), "Personalization button MUST appear when wallpaper=true even if all other 4 modules are off");
                        assert.strictEqual(domWp.elsById.get("agy-ctx-ring") || null, null, "Wallpaper-only must NOT mount context ring");
                        assert.strictEqual(domWp.elsById.get("agy-accounts-side-btn") || null, null, "Wallpaper-only must NOT mount accounts sidebar button");
                        assert.strictEqual(domWp.elsById.get("agy-skills-side-btn") || null, null, "Wallpaper-only must NOT mount Skills & Projects button when accounts=false");
                        assert.strictEqual(bootstrap.dispatchHttpRoute(new URL("http://127.0.0.1:43210/vault/tree"), { method: "GET" }, makeRes(), { authRole: "shell" }), false, "Accounts-disabled mode must NOT mount /vault/* routes");

                        // Case 4: ONLY context disabled, all other 4 enabled
                        const noCtx = await runMockInjection({ wallpaper: true, media: true, context: false, i18n: true, accounts: true });
                        assert.deepStrictEqual(noCtx.initRes.skipped, ["context"]);
                        assert(noCtx.combinedJs.includes("window.__agyI18n"), "context=false must keep i18n active");
                        assert(noCtx.combinedJs.includes("card-lyrics-preview"), "context=false must keep media player active");
                        assert(noCtx.combinedJs.includes("__agyWallpaperInitialized"), "context=false must keep wallpaper & settings modal active");
                        assert.strictEqual(bootstrap.dispatchHttpRoute(new URL("http://127.0.0.1:43210/extras/config"), { method: "GET" }, makeRes(), { authRole: "tab" }), true, "context=false must still serve /extras/config for media/wallpaper");
                        const domNoCtx = mkMiniDomForIsolation();
                        const exScriptNoCtx = noCtx.executedJs.find((c) => c.includes("__agyExtrasInitialized"));
                        vm.runInContext(exScriptNoCtx, domNoCtx.sb);
                        assert(domNoCtx.elsById.get("agy-style-side-btn"), "context=false must still mount Personalization button");
                        assert(domNoCtx.elsById.get("agy-skills-side-btn"), "accounts=true must mount #agy-skills-side-btn");
                        assert.strictEqual(domNoCtx.elsById.get("agy-ctx-ring") || null, null, "context=false must disable ONLY context ring");

                        // Case 5: Only context enabled (media=false -> no ReferenceError in runtime)
                        const ctxOnly = await runMockInjection({ wallpaper: false, media: false, context: true, i18n: false, accounts: false });
                        const domCtxOnly = mkMiniDomForIsolation();
                        for (const chunk of ctxOnly.executedJs) vm.runInContext(chunk, domCtxOnly.sb);
                        assert(domCtxOnly.elsById.get("agy-ctx-ring"), "context-only must mount #agy-ctx-ring without ReferenceError when media/wallpaper are off");
                        assert.strictEqual(domCtxOnly.elsById.get("agy-style-side-btn") || null, null, "context-only must not mount Personalization button");
                    } finally {
                        console.error = origErr;
                    }
                } finally {
                    pluginHost.setModuleStateOverride(null);
                    pluginHost.initEnabledPlugins(bootstrap);
                }
            }

            // Missing Steam Workshop + read-only custom_fonts fallback + font route EACCES handling
            {
                const osMod = require("os");
                const ms = require(path.join(agyDir, "services/mediaScanner.js"));
                const origExistsSync = fs.existsSync;
                try {
                    fs.existsSync = () => false;
                    assert.strictEqual(ms.getWallpaperDir(), "", "Missing Steam Workshop must return empty string, not hardcoded C: path");
                } finally {
                    fs.existsSync = origExistsSync;
                }

                const origMkdirSync = fs.mkdirSync;
                const origWriteFileSync = fs.writeFileSync;
                const siblingFontsRoot = path.join(ROOT, "customization", "custom_fonts");
                try {
                    fs.mkdirSync = (p, opts) => {
                        if (String(p).toLowerCase() === siblingFontsRoot.toLowerCase()) {
                            throw Object.assign(new Error("EACCES"), { code: "EACCES" });
                        }
                        return origMkdirSync.call(fs, p, opts);
                    };
                    fs.writeFileSync = (p, data, opts) => {
                        if (String(p).toLowerCase().includes(siblingFontsRoot.toLowerCase())) {
                            throw Object.assign(new Error("EACCES"), { code: "EACCES" });
                        }
                        return origWriteFileSync.call(fs, p, data, opts);
                    };
                    const resolvedFontsDir = ms.getCustomFontsDir();
                    assert(resolvedFontsDir && !resolvedFontsDir.toLowerCase().startsWith(siblingFontsRoot.toLowerCase()), "Read-only sibling custom_fonts must fall back to user-writable config dir");
                } finally {
                    fs.mkdirSync = origMkdirSync;
                    fs.writeFileSync = origWriteFileSync;
                }

                const dispatchPost = (urlPath, payload) => new Promise((resolve) => {
                    const req = new EventEmitter();
                    req.method = "POST";
                    req.headers = { host: "127.0.0.1:43210", "content-type": "application/json" };
                    req.destroy = () => {};
                    const res = {
                        status: 0, headersSent: false, body: "",
                        writeHead(c) { this.status = c; this.headersSent = true; },
                        end(s = "") { this.body += String(s); resolve(this); },
                    };
                    const handled = bootstrap.dispatchHttpRoute(new URL(`http://127.0.0.1:43210${urlPath}`), req, res, { authRole: "shell" });
                    assert.strictEqual(handled, true, `Expected ${urlPath} route to be dispatched`);
                    req.emit("data", Buffer.from(JSON.stringify(payload), "utf8"));
                    req.emit("end");
                });

                const origSaveFont = ms.saveCustomFontBuffer;
                const origResolveFont = ms.resolveCustomFontFile;
                const origUnlinkSync = fs.unlinkSync;
                try {
                    ms.saveCustomFontBuffer = () => {
                        throw Object.assign(new Error("permission denied"), { code: "EACCES" });
                    };
                    const upRes = await dispatchPost("/fonts/upload", { fileName: "test.ttf", dataBase64: "AAAA" });
                    assert.strictEqual(upRes.status, 403, "/fonts/upload must return 403 JSON on EACCES instead of crashing");
                    assert.strictEqual(JSON.parse(upRes.body).ok, false);

                    ms.resolveCustomFontFile = () => ({ filePath: path.join(osMod.tmpdir(), "ro_font.ttf") });
                    fs.unlinkSync = () => {
                        throw Object.assign(new Error("permission denied"), { code: "EACCES" });
                    };
                    const delRes = await dispatchPost("/fonts/delete", { fileName: "ro_font.ttf" });
                    assert.strictEqual(delRes.status, 403, "/fonts/delete must return 403 JSON on EACCES instead of crashing");
                    assert.strictEqual(JSON.parse(delRes.body).ok, false);
                } finally {
                    ms.saveCustomFontBuffer = origSaveFont;
                    ms.resolveCustomFontFile = origResolveFont;
                    fs.unlinkSync = origUnlinkSync;
                }
            }

            // Portable user_config, Export/Import routes, and Dev Tools HTTP gate (/settings/* & /dev/*)
            {
                const osMod = require("os");
                const pathsMod = require(path.join(agyDir, "core/paths.js"));
                const ms = require(path.join(agyDir, "services/mediaScanner.js"));
                const exPlugin = require(path.join(agyDir, "plugins/extrasPlugin.js"));
                const wpPlugin = require(path.join(agyDir, "plugins/wallpaperPlugin.js"));

                const tmpRoot = fs.mkdtempSync(path.join(osMod.tmpdir(), "agy-portable-cfg-"));
                const tmpCfgDir = path.join(tmpRoot, "user_config");
                const tmpPresetsDir = path.join(tmpCfgDir, "presets");
                const tmpDumpsDir = path.join(tmpRoot, "dev_dumps");
                fs.mkdirSync(tmpCfgDir, { recursive: true });

                const prevCfgEnv = process.env.AGY_CONFIG_DIR;
                const prevRootEnv = process.env.AGY_PATCHER_ROOT;
                try {
                    process.env.AGY_CONFIG_DIR = tmpCfgDir;
                    process.env.AGY_PATCHER_ROOT = tmpRoot;

                    assert.strictEqual(pathsMod.resolveSharedConfigDir(), tmpCfgDir, "resolveSharedConfigDir must honor AGY_CONFIG_DIR");
                    assert.strictEqual(pluginHost.getModuleStatePath(), path.join(tmpCfgDir, "agy_modules_state.json"), "pluginHost module state must track user_config");
                    assert.strictEqual(ms.SETTINGS_BUNDLE_SCHEMA, "ave-maria-agy-settings-v1");
                    const sanitizedAppearance = ms.sanitizeAppearanceConfig({ devModeEnabled: true, panelBlurPx: 18 });
                    assert.strictEqual(sanitizedAppearance.devModeEnabled, true);
                    assert.strictEqual(sanitizedAppearance.panelBlurPx, 18);

                    fs.writeFileSync(path.join(tmpCfgDir, "agy_appearance.json"), JSON.stringify({ themeMode: "dark", panelBlurPx: 18, accentRgb: "120, 80, 240", devModeEnabled: false }), "utf8");
                    exPlugin.writeExtrasConfigSync({ showPlayer: false, onboardingDismissed: true, onboardingAcceptedV2: true });
                    fs.writeFileSync(path.join(tmpCfgDir, "agy_modules_state.json"), JSON.stringify({ wallpaper: true, media: false, context: true, i18n: true, accounts: true }), "utf8");

                    pluginHost.setModuleStateOverride({ wallpaper: true, media: true, context: true, i18n: true, accounts: true });
                    pluginHost.initEnabledPlugins(bootstrap);

                    const dispatchReq = (method, urlPath, payload = null) => new Promise((resolve) => {
                        const req = new EventEmitter();
                        req.method = method;
                        req.headers = { host: "127.0.0.1:43210", "content-type": "application/json" };
                        req.destroy = () => {};
                        const res = {
                            status: 0, headersSent: false, body: "",
                            writeHead(c) { this.status = c; this.headersSent = true; },
                            end(s = "") { this.body += String(s); resolve(this); },
                        };
                        const handled = bootstrap.dispatchHttpRoute(new URL(`http://127.0.0.1:43210${urlPath}`), req, res, { authRole: "shell" });
                        assert.strictEqual(handled, true, `Expected ${method} ${urlPath} to be handled`);
                        if (payload !== null && method !== "GET") {
                            req.emit("data", Buffer.from(JSON.stringify(payload), "utf8"));
                        }
                        req.emit("end");
                    });

                    // Export strips onboarding flags and excludes accounts
                    const expRes = await dispatchReq("GET", "/settings/export");
                    assert.strictEqual(expRes.status, 200);
                    const expJson = JSON.parse(expRes.body);
                    assert.strictEqual(expJson.ok, true);
                    const expBundle = expJson.bundle;
                    assert.strictEqual(expBundle.schema, "ave-maria-agy-settings-v1");
                    assert.strictEqual(expBundle.appearance.accentRgb, "120, 80, 240");
                    assert.strictEqual(expBundle.extras.showPlayer, false);
                    assert.strictEqual(expBundle.extras.onboardingDismissed, undefined, "Export must strip onboardingDismissed");
                    assert.strictEqual(expBundle.extras.onboardingAcceptedV2, undefined, "Export must strip onboardingAcceptedV2");
                    assert.strictEqual(expBundle.accounts, undefined, "Export must never include accounts data");

                    // Export-save into presets dir
                    const saveRes = await dispatchReq("POST", "/settings/export-save", { saveInPresets: true, fileName: "unit_preset.json" });
                    assert.strictEqual(saveRes.status, 200);
                    const saveJson = JSON.parse(saveRes.body);
                    assert.strictEqual(saveJson.ok, true);
                    assert(fs.existsSync(path.join(tmpPresetsDir, "unit_preset.json")), "Saved preset file must exist in user_config/presets");

                    // Import updates appearance & extras while keeping recipient onboarding flags
                    const impRes = await dispatchReq("POST", "/settings/import", {
                        bundle: {
                            schema: "ave-maria-agy-settings-v1",
                            appearance: { themeMode: "light", panelBlurPx: 10, accentRgb: "210, 60, 120" },
                            extras: { showPlayer: true, sfxEnabled: true },
                        },
                    });
                    assert.strictEqual(impRes.status, 200);
                    const impJson = JSON.parse(impRes.body);
                    assert.strictEqual(impJson.ok, true);
                    const curAppAfterImp = JSON.parse(fs.readFileSync(path.join(tmpCfgDir, "agy_appearance.json"), "utf8"));
                    const curExAfterImp = JSON.parse(fs.readFileSync(path.join(tmpCfgDir, "agy_extras_settings.json"), "utf8"));
                    assert.strictEqual(curAppAfterImp.panelBlurPx, 10);
                    assert.strictEqual(curExAfterImp.showPlayer, true);
                    assert.strictEqual(curExAfterImp.onboardingDismissed, true, "Import must preserve recipient onboardingDismissed");

                    // Dev routes stay blocked (403) when devModeEnabled=false
                    const blockedHot = await dispatchReq("GET", "/dev/hot-assets");
                    assert.strictEqual(blockedHot.status, 403);
                    const blockedDump = await dispatchReq("POST", "/dev/dump", { content: "blocked" });
                    assert.strictEqual(blockedDump.status, 403);

                    // Enable devModeEnabled=true -> /dev/info, /dev/hot-assets (disk), /dev/dump succeed
                    fs.writeFileSync(path.join(tmpCfgDir, "agy_appearance.json"), JSON.stringify({ ...curAppAfterImp, devModeEnabled: true }), "utf8");
                    const devInfoRes = await dispatchReq("GET", "/dev/info");
                    assert.strictEqual(devInfoRes.status, 200);
                    const devInfoJson = JSON.parse(devInfoRes.body);
                    assert.strictEqual(devInfoJson.devModeEnabled, true);
                    assert.strictEqual(devInfoJson.userConfigDir, tmpCfgDir);

                    process.env.AGY_PATCHER_ROOT = ROOT;
                    const hotRes = await dispatchReq("GET", "/dev/hot-assets");
                    assert.strictEqual(hotRes.status, 200);
                    const hotJson = JSON.parse(hotRes.body);
                    assert.strictEqual(hotJson.ok, true);
                    assert(hotJson.assets && hotJson.assets.settingsCss.includes(".io-toast"), "/dev/hot-assets must read latest CSS from disk");

                    process.env.AGY_PATCHER_ROOT = tmpRoot;
                    const dumpRes = await dispatchReq("POST", "/dev/dump", { fileName: "dom_dump_unit.txt", content: "<div id=\"probe\">raw</div>" });
                    assert.strictEqual(dumpRes.status, 200);
                    const dumpJson = JSON.parse(dumpRes.body);
                    assert.strictEqual(dumpJson.ok, true);
                    const dumpText = fs.readFileSync(path.join(tmpDumpsDir, "dom_dump_unit.txt"), "utf8");
                    assert(dumpText.includes("[LIVE CONFIGS SNAPSHOT]") && dumpText.includes("<div id=\"probe\">raw</div>"), "Saved dump must contain config snapshot and raw DOM");
                    assert.strictEqual(typeof wpPlugin.handleDevDumpRoute, "function");
                } finally {
                    pluginHost.setModuleStateOverride(null);
                    pluginHost.initEnabledPlugins(bootstrap);
                    if (prevCfgEnv === undefined) delete process.env.AGY_CONFIG_DIR;
                    else process.env.AGY_CONFIG_DIR = prevCfgEnv;
                    if (prevRootEnv === undefined) delete process.env.AGY_PATCHER_ROOT;
                    else process.env.AGY_PATCHER_ROOT = prevRootEnv;
                    fs.rmSync(tmpRoot, { recursive: true, force: true });
                }
            }

            {
                // 5. Audit fix regressions: attachWallpaperCspToSession wildcard filter & single-callback safety
                const bootMod = require(path.join(ROOT, "customization/agy/core/bootstrap.js"));
                let registeredFilter = null;
                let registeredFn = null;
                const ses = {
                    webRequest: {
                        onHeadersReceived(filterOrFn, maybeFn) {
                            registeredFilter = typeof filterOrFn === "function" ? null : filterOrFn;
                            registeredFn = typeof filterOrFn === "function" ? filterOrFn : maybeFn;
                        },
                    },
                };
                bootMod.attachWallpaperCspToSession(ses);
                assert.deepStrictEqual(registeredFilter, { urls: ["<all_urls>"] });

                let extMatchCalls = 0;
                ses.webRequest.onHeadersReceived({ urls: ["*://127.0.0.1/*"] }, (details, cb) => {
                    extMatchCalls++;
                    cb({ responseHeaders: { "X-Ext": ["1"] } });
                    throw new Error("post_callback_boom");
                });

                let cbCountNonMatch = 0;
                registeredFn({ url: "https://example.com/resource", responseHeaders: {} }, () => { cbCountNonMatch++; });
                assert.strictEqual(extMatchCalls, 0, "Wildcard pattern *://127.0.0.1/* must NOT match https://example.com/resource");
                assert.strictEqual(cbCountNonMatch, 1, "Non-matching request must invoke Electron callback exactly once");

                let cbCountMatch = 0;
                registeredFn({ url: "http://127.0.0.1:41000/api", responseHeaders: {} }, () => { cbCountMatch++; });
                assert.strictEqual(extMatchCalls, 1, "Wildcard pattern *://127.0.0.1/* must match http://127.0.0.1:41000/api");
                assert.strictEqual(cbCountMatch, 1, "Callback must execute at most once even if external listener throws after calling finalize()");
            }

            {
                // 6. P0-08: Caching in paths.js, mediaScanner.readAppearanceConfig() and pluginHost.loadModuleState()
                const pathsMod = require(path.join(ROOT, "customization/agy/core/paths.js"));
                const ms = require(path.join(ROOT, "customization/agy/services/mediaScanner.js"));
                const pluginHost = require(path.join(ROOT, "customization/agy/core/pluginHost.js"));

                const tmpCacheDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-p008-cache-"));
                const prevCfgEnv = process.env.AGY_CONFIG_DIR;
                pathsMod.invalidatePathsCaches();
                ms.invalidateAppearanceConfigCache();
                pluginHost.invalidateModuleStateCache();
                pluginHost.setModuleStateOverride(null);

                const appJsonPath = path.join(tmpCacheDir, "agy_appearance.json");
                const modJsonPath = path.join(tmpCacheDir, "agy_modules_state.json");
                fs.writeFileSync(appJsonPath, JSON.stringify({ themeMode: "dark", privacyMode: true }), "utf8");
                fs.writeFileSync(modJsonPath, JSON.stringify({ wallpaper: true, media: false, context: true, i18n: true, accounts: true }), "utf8");

                process.env.AGY_CONFIG_DIR = tmpCacheDir;
                const origWrite = fs.writeFileSync;
                const origUnlink = fs.unlinkSync;
                const origRead = fs.readFileSync;
                let probeWrites = 0;
                let probeUnlinks = 0;
                let cfgReads = 0;
                let modReads = 0;
                fs.writeFileSync = function (p, ...rest) {
                    if (String(p).includes(".agy_probe_")) probeWrites++;
                    return origWrite.call(this, p, ...rest);
                };
                fs.unlinkSync = function (p, ...rest) {
                    if (String(p).includes(".agy_probe_")) probeUnlinks++;
                    return origUnlink.call(this, p, ...rest);
                };
                fs.readFileSync = function (p, ...rest) {
                    const s = String(p);
                    if (s.endsWith("agy_appearance.json")) cfgReads++;
                    if (s.endsWith("agy_modules_state.json")) modReads++;
                    return origRead.call(this, p, ...rest);
                };
                try {
                    for (let i = 0; i < 50; i++) {
                        assert.strictEqual(pathsMod.resolveSharedConfigDir(), tmpCacheDir);
                        assert.strictEqual(ms.readAppearanceConfig().themeMode, "dark");
                        assert.strictEqual(pluginHost.isPluginEnabled("media"), false);
                    }
                    assert(probeWrites <= 1 && probeUnlinks <= 1, `50 resolveSharedConfigDir calls must issue <=1 probe write/unlink (got ${probeWrites}/${probeUnlinks})`);
                    assert.strictEqual(cfgReads, 1, `50 readAppearanceConfig calls without disk changes must read once (got ${cfgReads})`);
                    assert.strictEqual(modReads, 1, `50 isPluginEnabled calls without disk changes must read once (got ${modReads})`);

                    // Updating via writeAppearanceConfig / saveModuleState updates cache without re-reading stale data
                    ms.writeAppearanceConfig({ themeMode: "light", privacyMode: false });
                    assert.strictEqual(ms.readAppearanceConfig().themeMode, "light");
                    pluginHost.saveModuleState({ media: true });
                    assert.strictEqual(pluginHost.isPluginEnabled("media"), true);
                } finally {
                    fs.writeFileSync = origWrite;
                    fs.unlinkSync = origUnlink;
                    fs.readFileSync = origRead;
                    pathsMod.invalidatePathsCaches();
                    ms.invalidateAppearanceConfigCache();
                    pluginHost.invalidateModuleStateCache();
                    if (prevCfgEnv === undefined) delete process.env.AGY_CONFIG_DIR;
                    else process.env.AGY_CONFIG_DIR = prevCfgEnv;
                    fs.rmSync(tmpCacheDir, { recursive: true, force: true });
                }
            }

            {
                // 7. Audit regression tests: netSecurity trailing-dot SSRF, 413 response without ECONNRESET,
                //    readLimitedJsonBody error catch, pluginHost gate & service cleanup, SSE backpressure, buildProxyEnv lowercase
                const http = require("http");
                const netSec = require(path.join(ROOT, "customization/agy/core/netSecurity.js"));
                const bs = require(path.join(ROOT, "customization/agy/core/bootstrap.js"));
                const ph = require(path.join(ROOT, "customization/agy/core/pluginHost.js"));
                const st = require(path.join(ROOT, "customization/agy/core/storage.js"));

                assert.strictEqual(netSec.isSafePublicHttpUrl("https://localhost./"), false, "Trailing-dot localhost must be blocked");
                assert.strictEqual(netSec.isSafePublicHttpUrl("https://metadata.google.internal./"), false, "Trailing-dot .internal must be blocked");
                const pEnv = netSec.buildProxyEnv({ url: "http://127.0.0.1:8080" });
                assert.strictEqual(pEnv.http_proxy, "http://127.0.0.1:8080");
                assert.strictEqual(pEnv.no_proxy, pEnv.NO_PROXY);

                // Atomic .bak roundtrip
                const bakDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-bak-test-"));
                try {
                    const fp = path.join(bakDir, "cfg.json");
                    st.atomicWriteFileSync(fp, '{"v":1}', { backup: true });
                    st.atomicWriteFileSync(fp, '{"v":2}', { backup: true });
                    assert.strictEqual(fs.readFileSync(fp + ".bak", "utf8"), '{"v":1}', "Atomic .bak must preserve previous version cleanly");
                } finally {
                    fs.rmSync(bakDir, { recursive: true, force: true });
                }

                // readJsonBody 413 & readLimitedJsonBody error resilience over real HTTP
                const srv413 = http.createServer((req, res) => {
                    if (req.url === "/throw") {
                        netSec.readLimitedJsonBody(req, res, 1024, () => { throw new Error("boom"); });
                        return;
                    }
                    netSec.readLimitedJsonBody(req, res, 32, () => {
                        netSec.sendJson(res, 200, { ok: true });
                    });
                });
                await new Promise((r) => srv413.listen(0, "127.0.0.1", r));
                try {
                    const port413 = srv413.address().port;
                    const bigResp = await new Promise((resolve, reject) => {
                        const r = http.request({ host: "127.0.0.1", port: port413, path: "/big", method: "POST", headers: { "Content-Type": "application/json" } }, (res) => {
                            let d = "";
                            res.on("data", (c) => { d += c; });
                            res.on("end", () => resolve({ status: res.statusCode, body: d }));
                        });
                        r.on("error", reject);
                        r.end(JSON.stringify({ pad: "x".repeat(512) }));
                    });
                    assert.strictEqual(bigResp.status, 413, "Oversized POST must receive HTTP 413 instead of ECONNRESET");
                    assert(bigResp.body.includes("payload_too_large"));

                    const throwResp = await new Promise((resolve, reject) => {
                        const r = http.request({ host: "127.0.0.1", port: port413, path: "/throw", method: "POST", headers: { "Content-Type": "application/json" } }, (res) => {
                            let d = "";
                            res.on("data", (c) => { d += c; });
                            res.on("end", () => resolve({ status: res.statusCode, body: d }));
                        });
                        r.on("error", reject);
                        r.end('{"a":1}');
                    });
                    assert.strictEqual(throwResp.status, 500, "Throwing onJson callback must send 500 without unhandledRejection");
                } finally {
                    await new Promise((r) => srv413.close(r));
                }

                // pluginHost physical gate: disabled plugins must not start local server or keep stale services
                bs.stopLocalServer();
                ph.setModuleStateOverride({ wallpaper: false, media: false, context: false, i18n: false, accounts: false });
                try {
                    bs.registerWallpaperProtocol();
                    assert.strictEqual(bs.getLocalServerPort(), 0, "registerWallpaperProtocol must not start server when wallpaper is disabled");
                    const injRes = await bs.injectRendererIntoHub({ isDestroyed: () => false, getURL: () => "vscode-file://x" });
                    assert.strictEqual(injRes, true);
                    assert.strictEqual(bs.getLocalServerPort(), 0, "injectRendererIntoHub must not start server when all plugins are disabled");

                    ph.registerPlugin({
                        name: "tmp_svc_plug",
                        init(ctx) { ctx.registerService("tmpSvc", { ok: true }); },
                    });
                    ph.setModuleStateOverride({ wallpaper: false, media: false, context: false, i18n: false, accounts: false, tmp_svc_plug: true });
                    ph.initEnabledPlugins(bs);
                    assert.deepStrictEqual(bs.getService("tmpSvc"), { ok: true });
                    ph.setModuleStateOverride({ wallpaper: false, media: false, context: false, i18n: false, accounts: false, tmp_svc_plug: false });
                    ph.initEnabledPlugins(bs);
                    assert.strictEqual(bs.getService("tmpSvc"), null, "Disabling plugin must unregister its services from bootstrap");

                    // SSE slow-client backpressure (>512KB queued triggers eviction & destroy)
                    const closeListeners = [];
                    let sseDestroyed = false;
                    const fakeReq = {
                        url: `/events?t=${encodeURIComponent(bs.getShellServerToken())}`,
                        method: "GET",
                        headers: { host: bs.getLocalServerPort() ? `127.0.0.1:${bs.getLocalServerPort()}` : "127.0.0.1" },
                        on(ev, fn) { if (ev === "close") closeListeners.push(fn); },
                    };
                    const fakeRes = {
                        writableEnded: false,
                        destroyed: false,
                        writableLength: 0,
                        setHeader() {},
                        writeHead() {},
                        write() {},
                        end() {},
                        destroy() { sseDestroyed = true; this.destroyed = true; },
                        on(ev, fn) { if (ev === "close") closeListeners.push(fn); },
                    };
                    const beforeSseCount = bs.getSseClientCount();
                    bs.handleHttpRequest(fakeReq, fakeRes);
                    assert.strictEqual(bs.getSseClientCount(), beforeSseCount + 1);
                    fakeRes.writableLength = 600 * 1024;
                    bs.broadcastSseEvent("config", { ping: 1 });
                    assert.strictEqual(sseDestroyed, true, "Slow SSE client (>512KB buffer) must be destroyed");
                    assert.strictEqual(bs.getSseClientCount(), beforeSseCount, "Slow SSE client must be evicted from sseClients");
                    closeListeners.forEach((fn) => { try { fn(); } catch {} });
                } finally {
                    ph.unregisterPlugin("tmp_svc_plug", bs);
                    ph.setModuleStateOverride(null);
                    ph.initEnabledPlugins(bs);
                }
            }
        }

        // Regression test: separated patcher version & target Antigravity compatibility in manifest & CHANGELOG
        const patchManifest = JSON.parse(fs.readFileSync(path.join(ROOT, "customization/patch-manifest.json"), "utf8"));
        assert.ok(
            typeof patchManifest.targetAntigravityVersion === "string" && patchManifest.targetAntigravityVersion.trim().length > 0,
            "patch-manifest.json must declare targetAntigravityVersion"
        );
        const changelog = fs.readFileSync(path.join(ROOT, "CHANGELOG.md"), "utf8");
        for (const tag of ["v2.2.0", "v2.1.0", "v2.0.0", "v1.1.0", "v1.0.0"]) {
            assert.ok(
                new RegExp(`^## ${tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\(\\d{4}-\\d{2}-\\d{2}\\) — .+ · Antigravity `, "m").test(changelog),
                `CHANGELOG.md must have unified header with title and Antigravity compatibility for ${tag}`
            );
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
