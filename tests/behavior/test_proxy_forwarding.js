"use strict";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const ROOT = path.resolve(__dirname, "../..");

async function run() {
    console.log("=== Suite: Port & Proxy Forwarding (No Bypass) ===");

    const pf = require(path.join(ROOT, "customization/agy/services/proxyForwarding.js"));
    const winIso = require(path.join(ROOT, "customization/agy/services/winIsolation.js"));
    const accStore = require(path.join(ROOT, "customization/agy/services/accountsStore.js"));

    console.log("[1/4] Testing proxy URL parsing, WinINET & Electron resolveProxy parsers...");
    {
        const s5 = pf.parseProxyUrl("socks5://user%40name:s3cr3t@127.0.0.1:10808", "env");
        assert(s5, "Must parse authenticated SOCKS5 URL");
        assert.strictEqual(s5.protocol, "socks5");
        assert.strictEqual(s5.hostPort, "127.0.0.1:10808");
        assert.strictEqual(s5.username, "user@name");
        assert.strictEqual(s5.password, "s3cr3t");
        assert.strictEqual(s5.redactedUrl, "socks5://***@127.0.0.1:10808");
        assert.strictEqual(s5.isLoopback, true);

        const bare = pf.parseProxyUrl("127.0.0.1:7890", "env");
        assert(bare && bare.protocol === "http" && bare.url === "http://127.0.0.1:7890");

        assert.strictEqual(pf.parseProxyUrl("http://127.0.0.1:7890/badpath"), null);
        assert.strictEqual(pf.parseProxyUrl("http://127.0.0.1:7890\r\ninject"), null);
        assert.strictEqual(pf.parseProxyUrl("ftp://127.0.0.1:21"), null);

        const regOut = [
            "HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings",
            "    ProxyEnable    REG_DWORD    0x1",
            "    ProxyServer    REG_SZ    http=127.0.0.1:10809;https=127.0.0.1:53129;socks=127.0.0.1:10808",
        ].join("\r\n");
        const regParsed = pf.parseInternetSettingsRegOutput(regOut);
        assert.strictEqual(regParsed.enabled, true);
        const winInet = pf.parseWinInetProxyServer(regParsed.server);
        assert.strictEqual(winInet.hostPort, "127.0.0.1:53129", "WinINET parser must prefer https= over http=");

        const pacHops = pf.parseElectronResolveProxy("PROXY 127.0.0.1:7897; SOCKS5 127.0.0.1:10808; DIRECT");
        assert.strictEqual(pacHops.length, 3);
        assert.strictEqual(pacHops[0].proxy.url, "http://127.0.0.1:7897");
        assert.strictEqual(pacHops[1].proxy.url, "socks5://127.0.0.1:10808");
        assert.strictEqual(pacHops[2].kind, "direct");
    }

    console.log("[2/4] Testing external proxy discovery, AGUnlocker port file & isolated child env/registry...");
    {
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-pf-"));
        try {
            fs.mkdirSync(path.join(tmpDir, "AGUnlocker"), { recursive: true });
            fs.writeFileSync(path.join(tmpDir, "AGUnlocker", "proxy_port"), "53129\n", "utf8");
            const pfPort = pf.readAgUnlockerPortFile({ programData: tmpDir });
            assert.strictEqual(pfPort.hostPort, "127.0.0.1:53129");
            assert.strictEqual(pfPort.source, "agunlocker-port-file");

            pf.resetProxyCache();
            const envResolved = await pf.resolveExternalProxy({
                force: true,
                env: { AG_LS_PROXY: "http://127.0.0.1:41234" },
                probe: async () => true,
                readAgLsProxy: async () => null,
                readSettings: async () => null,
                resolveSystemProxy: async () => [],
            });
            assert.strictEqual(envResolved.url, "http://127.0.0.1:41234");

            pf.resetProxyCache();
            const deadLoopback = await pf.resolveExternalProxy({
                force: true,
                env: { HTTPS_PROXY: "http://127.0.0.1:41235" },
                probe: async () => false,
                readAgLsProxy: async () => null,
                readSettings: async () => ({ enabled: false, server: "" }),
                resolveSystemProxy: async () => [],
            });
            assert.strictEqual(deadLoopback, null, "Dead loopback env proxy must be skipped cleanly");

            pf.resetProxyCache();
            const pacFallback = await pf.resolveExternalProxy({
                force: true,
                env: {},
                readSettings: async () => ({ enabled: false, server: "" }),
                resolveSystemProxy: async () => [{ kind: "proxy", proxy: pf.parseProxyUrl("socks5://127.0.0.1:7890", "system") }],
            });
            assert.strictEqual(pacFallback.url, "socks5://127.0.0.1:7890");

            const childEnv = winIso.buildIsolatedChildEnv({
                env: {},
                proxy: pfPort,
                rawPath: "",
                homeDir: tmpDir,
                sharedBin: "",
            });
            assert.strictEqual(childEnv.HTTP_PROXY, "http://127.0.0.1:53129");
            assert.strictEqual(childEnv.HTTPS_PROXY, "http://127.0.0.1:53129");
            assert.strictEqual(childEnv.ALL_PROXY, "http://127.0.0.1:53129");
            assert(childEnv.NO_PROXY.includes("127.0.0.1") && childEnv.NO_PROXY.includes("localhost"));

            const marker = path.join(tmpDir, ".agy_proxy_registry");
            const regOn = winIso.planIsolatedProxyRegistry(marker, pfPort);
            assert.deepStrictEqual(regOn, {
                enable: true,
                server: "127.0.0.1:53129",
                override: "localhost;127.0.0.1;::1;[::1];<local>",
            });
            const regOff = winIso.planIsolatedProxyRegistry(marker, null);
            assert.deepStrictEqual(regOff, { enable: false });
        } finally {
            pf.resetProxyCache();
            fs.rmSync(tmpDir, { recursive: true, force: true });
        }
    }

    console.log("[3/4] Testing avatar fetch proxy resolution without bypass dependencies...");
    {
        const envKey = "HTTPS_PROXY";
        const prevVal = process.env[envKey];
        try {
            process.env[envKey] = "http://127.0.0.1:53129";
            const avProxy = await accStore.resolveAvatarFetchProxy({});
            assert.strictEqual(avProxy.proxy.url, "http://127.0.0.1:53129");
            assert.strictEqual(avProxy.allowDirectFallback, true);
        } finally {
            if (prevVal === undefined) delete process.env[envKey];
            else process.env[envKey] = prevVal;
        }
    }

    console.log("[4/4] Verifying zero unlocker/bypass modules or UI remain...");
    {
        const forbiddenFiles = [
            "patcher/src/NetworkTab.tsx",
            "patcher/src/AccountsTab.tsx",
            "patcher/src-tauri/src/binary_patch.rs",
            "patcher/src-tauri/src/accounts_net.rs",
            "patcher/src-tauri/src/ls_log.rs",
            "customization/agy/plugins/networkPlugin.js",
            "customization/agy/services/dnsBypass.js",
            "customization/agy/services/networkEngine.js",
            "customization/agy/shell/pickerNetwork.js",
        ];
        for (const rel of forbiddenFiles) {
            assert.strictEqual(fs.existsSync(path.join(ROOT, rel)), false, `Removed bypass file must stay deleted: ${rel}`);
        }

        const pickerHtml = fs.readFileSync(path.join(ROOT, "customization/agy/shell/picker.html"), "utf8");
        const pickerJs = fs.readFileSync(path.join(ROOT, "customization/agy/shell/picker.js"), "utf8");
        const rustPatcher = fs.readFileSync(path.join(ROOT, "patcher/src-tauri/src/patcher.rs"), "utf8");
        const rustLib = fs.readFileSync(path.join(ROOT, "patcher/src-tauri/src/lib.rs"), "utf8");
        const pyEngine = fs.readFileSync(path.join(ROOT, "patcher_core/engine.py"), "utf8");
        const appTsx = fs.readFileSync(path.join(ROOT, "patcher/src/App.tsx"), "utf8");

        assert(!pickerHtml.includes("net-panel") && !pickerHtml.includes("btn-net"));
        assert(!pickerJs.includes("/network/") && !pickerJs.includes("/accounts/proxy"));
        const rustPatcherProd = rustPatcher.split("#[cfg(test)]")[0];
        assert(!rustPatcherProd.includes("agy_network.json") && !rustPatcherProd.includes("binary_patch") && !rustPatcherProd.includes("bypass400"));
        assert(!rustLib.includes("auto_patch") && !rustLib.includes("accounts_net") && !rustLib.includes("binary_patch"));
        assert(!pyEngine.includes("agy_network.json") && !pyEngine.includes("smartNetwork"));
        assert(!appTsx.includes("NetworkTab") && !appTsx.includes("AccountsTab") && !appTsx.includes("autoPatch"));
    }

    console.log("[5/5] Testing tabManager icon resolution & proxy 407 login handler...");
    {
        const Module = require("module");
        const bootstrap = require(path.join(ROOT, "customization/agy/core/bootstrap.js"));
        const tmPath = path.join(ROOT, "customization/agy/services/tabManager.js");
        const origLoad = Module._load;
        const defaultSes = {};
        const loginListeners = [];
        const mockElectron = {
            app: {
                on(ev, fn) { if (ev === "login") loginListeners.push(fn); },
                getPath: () => os.tmpdir(),
                isReady: () => true,
                whenReady: () => Promise.resolve(),
            },
            BaseWindow: class {},
            WebContentsView: class {},
            session: { defaultSession: defaultSes },
            ipcMain: { handle() {}, on() {} },
            dialog: {},
            shell: {},
            Menu: { buildFromTemplate: () => ({}) },
        };
        Module._load = function (request, parent, isMain) {
            if (request === "electron") return mockElectron;
            return origLoad.call(this, request, parent, isMain);
        };
        delete require.cache[tmPath];
        try {
            const tm = require(tmPath);
            const iconPath = tm.resolveAppIconPath();
            assert.strictEqual(iconPath, path.join(ROOT, "icon.png"), "resolveAppIconPath must traverse 3 levels from dist/agy/services to app root icon.png (not dist/agy/icon.png)");

            tm.ensureProxyAuthHandler(mockElectron.app);
            tm.ensureProxyAuthHandler(mockElectron.app);
            assert.strictEqual(loginListeners.length, 1, "ensureProxyAuthHandler must attach at most one login listener per app");

            const proxyCalls = [];
            const isoSession = {
                setProxy: async (opts) => { proxyCalls.push(opts); },
            };
            tm.setHostDeps({
                proxyForwarding: {
                    resolveExternalProxy: async () => ({
                        url: "http://alice:s3cr3t@127.0.0.1:8888",
                        protocol: "http",
                        host: "127.0.0.1",
                        port: 8888,
                        hostPort: "127.0.0.1:8888",
                        username: "alice",
                        password: "s3cr3t",
                    }),
                },
                accounts: {
                    getAccountById: () => ({ id: "acc_proxy", isolationReady: true }),
                    getAllAccounts: () => [],
                },
            });
            await tm.applyAccountSessionProxy(isoSession, "acc_proxy");
            assert.strictEqual(proxyCalls.length, 1);
            assert.strictEqual(proxyCalls[0].proxyRules, "http://127.0.0.1:8888");

            const supplied = [];
            let preventCount = 0;
            const fakeEvent = { preventDefault() { preventCount++; } };
            const wc = { session: isoSession };

            // Ignore non-proxy auth or wrong proxy host
            assert.strictEqual(tm.handleSessionProxyLogin(fakeEvent, wc, {}, { isProxy: false, host: "127.0.0.1", port: 8888 }, (u, p) => supplied.push([u, p])), false);
            assert.strictEqual(tm.handleSessionProxyLogin(fakeEvent, wc, {}, { isProxy: true, host: "9.9.9.9", port: 8888 }, (u, p) => supplied.push([u, p])), false);

            // Supply credentials up to 2 attempts, then stop loop
            assert.strictEqual(tm.handleSessionProxyLogin(fakeEvent, wc, {}, { isProxy: true, host: "127.0.0.1", port: 8888 }, (u, p) => supplied.push([u, p])), true);
            assert.strictEqual(tm.handleSessionProxyLogin(fakeEvent, wc, {}, { isProxy: true, host: "127.0.0.1", port: 8888 }, (u, p) => supplied.push([u, p])), true);
            assert.strictEqual(tm.handleSessionProxyLogin(fakeEvent, wc, {}, { isProxy: true, host: "127.0.0.1", port: 8888 }, (u, p) => supplied.push([u, p])), false);
            assert.strictEqual(preventCount, 2);
            assert.deepStrictEqual(supplied, [["alice", "s3cr3t"], ["alice", "s3cr3t"]]);

            // P1-13: parseProxyUrl HTTP default port 80, PAC timeout & leading DIRECT handling
            const httpDef = pf.parseProxyUrl("http://127.0.0.1", "env");
            assert(httpDef && httpDef.port === 80 && httpDef.hostPort === "127.0.0.1:80", "P1-13: HTTP proxy URL without port must default to port 80");

            const origSetTimeout13 = global.setTimeout;
            global.setTimeout = (fn, ms, ...rest) => origSetTimeout13(fn, Math.min(Number(ms) || 0, 20), ...rest);
            try {
                const hungHops = await pf.resolveSystemProxyViaElectron("https://example.com", {
                    session: { resolveProxy: () => new Promise(() => {}) },
                    timeoutMs: 2500,
                });
                assert.deepStrictEqual(hungHops, [], "P1-13: hanging resolveProxy must time out and resolve []");
            } finally {
                global.setTimeout = origSetTimeout13;
            }

            pf.resetProxyCache();
            const directPacRes = await pf.resolveExternalProxy({
                force: true,
                readSettings: () => ({}),
                readAgLsProxy: async () => null,
                resolveSystemProxy: async () => pf.parseElectronResolveProxy("DIRECT; PROXY 127.0.0.1:8080"),
                probe: async () => true,
            });
            assert.strictEqual(directPacRes, null, "P1-13: PAC result starting with DIRECT must not bypass to trailing PROXY");

            // P1-07: readAgUnlockerPortFile rejects untrusted ACLs and symlinks/junctions
            const tmpAcl = fs.mkdtempSync(path.join(os.tmpdir(), "agy-p107-acl-"));
            try {
                const unlockerDir = path.join(tmpAcl, "AGUnlocker");
                fs.mkdirSync(unlockerDir, { recursive: true });
                const portFile = path.join(unlockerDir, "proxy_port");
                fs.writeFileSync(portFile, "18080", "utf8");

                const origPlatDescAcl = Object.getOwnPropertyDescriptor(process, "platform");
                try {
                    Object.defineProperty(process, "platform", { value: "win32", configurable: true });
                    const worldWritableRes = pf.readAgUnlockerPortFile({
                        programData: tmpAcl,
                        verifyWindowsAcl: true,
                        getWinAcl: () => ({
                            owner: "S-1-5-32-544",
                            currentUser: "PC\\Admin",
                            writeIdentities: ["S-1-1-0", "EVERYONE"],
                        }),
                    });
                    assert.strictEqual(worldWritableRes, null, "P1-07: readAgUnlockerPortFile must reject world-writable Everyone ACL");

                    const safeAdminRes = pf.readAgUnlockerPortFile({
                        programData: tmpAcl,
                        verifyWindowsAcl: true,
                        getWinAcl: () => ({
                            owner: "BUILTIN\\Administrators",
                            currentUser: "PC\\Admin",
                            writeIdentities: ["NT AUTHORITY\\SYSTEM", "BUILTIN\\Administrators"],
                        }),
                    });
                    assert.strictEqual(safeAdminRes?.url, "http://127.0.0.1:18080", "P1-07: readAgUnlockerPortFile must accept admin/system ACLs");
                } finally {
                    if (origPlatDescAcl) Object.defineProperty(process, "platform", origPlatDescAcl);
                }

                // Test symlinked proxy_port rejection (skip if OS privilege forbids symlinks)
                const outsidePort = path.join(tmpAcl, "outside_port");
                fs.writeFileSync(outsidePort, "19090", "utf8");
                fs.unlinkSync(portFile);
                let symCreated = false;
                try {
                    fs.symlinkSync(outsidePort, portFile);
                    symCreated = true;
                } catch {}
                if (symCreated) {
                    const symRes = pf.readAgUnlockerPortFile({ programData: tmpAcl });
                    assert.strictEqual(symRes, null, "P1-07: readAgUnlockerPortFile must reject symlinked proxy_port");
                }
            } finally {
                fs.rmSync(tmpAcl, { recursive: true, force: true });
            }

            // Audit regression: syncAllTabProxies(true) with multiple isolated tabs resolves external proxy once
            let resolveExternalCalls = 0;
            const origResExt = pf.resolveExternalProxy;
            pf.resolveExternalProxy = async () => {
                resolveExternalCalls++;
                return { protocol: "http", host: "127.0.0.1", port: 18080, hostPort: "127.0.0.1:18080", url: "http://127.0.0.1:18080", isLoopback: true };
            };
            const proxySyncCalls = [];
            const sesByPart = new Map();
            const getSesForPart = (part) => {
                const key = String(part || "default");
                if (!sesByPart.has(key)) {
                    sesByPart.set(key, {
                        closeAllConnections: async () => {},
                        setProxy: async (cfg) => { proxySyncCalls.push({ part: key, cfg }); },
                    });
                }
                return sesByPart.get(key);
            };
            const prevLoadSync = Module._load;
            Module._load = function (request, parent, isMain) {
                if (request === "electron") {
                    return {
                        app: { on() {}, getPath: () => os.tmpdir(), isReady: () => true, whenReady: () => Promise.resolve(), getName: () => "Antigravity", getVersion: () => "2.35.0", quit() {} },
                        BaseWindow: class {
                            constructor() { this._h = {}; this.contentView = { addChildView() {}, removeChildView() {}, on() {}, off() {} }; }
                            on(ev, fn) { this._h[ev] = fn; }
                            once() {}
                            off() {}
                            isDestroyed() { return false; }
                            isMinimized() { return false; }
                            isVisible() { return true; }
                            isFocused() { return true; }
                            restore() {}
                            show() {}
                            focus() {}
                            getBounds() { return { x: 0, y: 0, width: 1200, height: 800 }; }
                            getContentBounds() { return { x: 0, y: 0, width: 1200, height: 800 }; }
                            setBackgroundColor() {}
                            setMenuBarVisibility() {}
                            setMenu() {}
                            setTitle() {}
                            destroy() {}
                        },
                        WebContentsView: class {
                            constructor(opts) {
                                const part = opts?.webPreferences?.partition || "default";
                                const ses = getSesForPart(part);
                                this.webContents = {
                                    id: Math.floor(Math.random() * 100000),
                                    session: ses,
                                    isDestroyed: () => false,
                                    on() {}, once() {}, off() {}, removeListener() {}, removeAllListeners() {}, send() {},
                                    setWindowOpenHandler() {}, focus() {}, close() {}, destroy() {},
                                    loadURL: async () => {},
                                    executeJavaScript: async () => {},
                                    getURL: () => "https://127.0.0.1:1/",
                                };
                            }
                            setVisible() {}
                            setBounds() {}
                            setBackgroundColor() {}
                        },
                        View: class {},
                        session: {
                            defaultSession: getSesForPart("default"),
                            fromPartition: (part) => getSesForPart(part),
                        },
                        ipcMain: { handle() {}, on() {} },
                        dialog: {}, shell: {}, Menu: { buildFromTemplate: () => ({}) },
                    };
                }
                if (request === "./constants") return { WINDOW_ORIGIN: "https://127.0.0.1" };
                if (request === "./windowState") return { MIN_WINDOW_WIDTH: 800, MIN_WINDOW_HEIGHT: 600, resolveInitialWindowState: () => ({ width: 1200, height: 800 }), trackWindowState() {} };
                if (request === "./utils") return { getHubCurtainColor: () => "#0a0b0f", buildHubCurtainDataUrl: () => "data:text/html,", isMacOS: () => false, registerTabHostWindow() {}, registerWindowWebContents() {}, registerAccountTabWebContents() {}, setActiveHubViewForWindow() {}, setTabBarHeightForWindow() {}, setShowQuitConfirmation() {} };
                if (request === "./authBootstrap") return { mintBootstrapTokenForInstance: async () => "btok", withBootstrapTokenFragment: (u) => u, redactUrlTokens: (u) => u, buildBootstrapEntryUrl: (u) => u, buildAuthenticatedWindowUrl: (u) => u, buildLsRestartWindowUrl: (u) => u };
                if (request === "./customScheme") return { registerCustomSchemeHandlersForSession() {} };
                if (request === "./externalUrl") return { isSameOrigin: () => true, openExternalSafely: async () => {} };
                if (request === "./debugConsole") return { isDebugConsoleEnabled: () => false };
                if (request === "./keybindings") return { registerKeybindings() {} };
                if (request === "./computer/previewViewers") return { registerPreviewViewer() {} };
                if (request === "./wsl") return { getActiveWslDistro: () => "" };
                if (request === "./actuator/mainClient") return { startMainActuatorClient() {}, stopMainActuatorClient() {} };
                if (request === "./wallpaperEngine") return { readAppearanceConfig: () => ({}), ensureLocalServer() {}, getLocalServerPort: () => 12345, getLocalServerToken: () => "tok_mock", attachWallpaperCspToSession() {}, injectWallpaperUi() {} };
                if (request === "./languageServer") {
                    return {
                        setupLocalCertTrustForSession() {},
                        setActiveProfileServer() {},
                        ensureProfileServer: async () => ({ port: 55188, csrf: "csrf_sync" }),
                        stopProfileServer: async () => ({ ok: true }),
                    };
                }
                if (request === "./proxyForwarding") return pf;
                return origLoad.call(this, request, parent, isMain);
            };
            try {
                delete require.cache[tmPath];
                const tmDedup = require(tmPath);
                tmDedup.setHostDeps({
                    accounts: {
                        getAccountById: (id) => ({ id, isolationReady: true, isolated: true, isolationMode: "profile" }),
                        loadAccounts: () => [],
                        updateRuntimeState() {},
                        emitAccountsChanged() {},
                    },
                    constants: { WINDOW_ORIGIN: "https://127.0.0.1" },
                    windowState: { MIN_WINDOW_WIDTH: 800, MIN_WINDOW_HEIGHT: 600, resolveInitialWindowState: () => ({ width: 1200, height: 800 }), trackWindowState() {} },
                    utils: { getHubCurtainColor: () => "#0a0b0f", buildHubCurtainDataUrl: () => "data:text/html,", isMacOS: () => false, registerTabHostWindow() {}, registerWindowWebContents() {}, registerAccountTabWebContents() {}, setActiveHubViewForWindow() {}, setTabBarHeightForWindow() {}, setShowQuitConfirmation() {} },
                    authBootstrap: { mintBootstrapTokenForInstance: async () => "btok", withBootstrapTokenFragment: (u) => u, redactUrlTokens: (u) => u, buildBootstrapEntryUrl: (u) => u, buildAuthenticatedWindowUrl: (u) => u, buildLsRestartWindowUrl: (u) => u },
                    customScheme: { registerCustomSchemeHandlersForSession() {} },
                    externalUrl: { isSameOrigin: () => true, openExternalSafely: async () => {} },
                    debugConsole: { isDebugConsoleEnabled: () => false },
                    keybindings: { registerKeybindings() {} },
                    previewViewers: { registerPreviewViewer() {} },
                    wsl: { getActiveWslDistro: () => "" },
                    mainClient: { startMainActuatorClient() {}, stopMainActuatorClient() {} },
                    wallpaperEngine: { readAppearanceConfig: () => ({}), ensureLocalServer() {}, getLocalServerPort: () => 12345, getLocalServerToken: () => "tok_mock", attachWallpaperCspToSession() {}, injectWallpaperUi() {} },
                    languageServer: { setupLocalCertTrustForSession() {}, setActiveProfileServer() {}, ensureProfileServer: async () => ({ port: 55188, csrf: "csrf_sync" }), stopProfileServer: async () => ({ ok: true }) },
                    proxyForwarding: pf,
                });
                await tmDedup.createMainTabWindow(null);
                await tmDedup.openOrActivateAccount("acc1");
                await tmDedup.openOrActivateAccount("acc2");
                proxySyncCalls.length = 0;
                resolveExternalCalls = 0;
                await tmDedup.syncAllTabProxies(true);
                assert.strictEqual(resolveExternalCalls, 1, "syncAllTabProxies(true) with multiple isolated tabs must call resolveExternalProxy once");
                assert.strictEqual(proxySyncCalls.length, 2, "syncAllTabProxies(true) must configure both open isolated tab sessions");
            } finally {
                Module._load = prevLoadSync;
                pf.resolveExternalProxy = origResExt;
            }
        } finally {
            delete require.cache[tmPath];
            Module._load = origLoad;
            try { bootstrap.registerService?.("tabManager", null); } catch {}
        }
    }

    console.log("[6/6] Testing single-process Windows ACL check, ETIMEDOUT non-caching & short 2s null-proxy negative TTL...");
    {
        const Module = require("module");
        const cp = require("child_process");
        const pfPath = path.join(ROOT, "customization/agy/services/proxyForwarding.js");
        const origLoad = Module._load;
        const origPlatformDesc = Object.getOwnPropertyDescriptor(process, "platform");
        let spawnMode = "timeout";
        let psCalls = 0;
        let lastAclEnv = "";
        Module._load = function (request, parent, isMain) {
            if (request === "child_process") {
                return {
                    ...cp,
                    execFile(file, args, opts, cb) {
                        const callback = typeof opts === "function" ? opts : cb;
                        if (String(file).toLowerCase().includes("powershell")) {
                            psCalls += 1;
                            lastAclEnv = String(opts?.env?.AGY_ACL_CHECK_PATHS || "");
                            if (spawnMode === "timeout") {
                                const err = Object.assign(new Error("timed out"), { killed: true, code: "ETIMEDOUT" });
                                process.nextTick(() => callback(err, ""));
                                return {};
                            }
                            const out = JSON.stringify([
                                { owner: "NT AUTHORITY\\SYSTEM", currentUser: "PC\\User", writeIdentities: ["S-1-5-18"] },
                                { owner: "NT AUTHORITY\\SYSTEM", currentUser: "PC\\User", writeIdentities: ["S-1-5-18"] },
                            ]);
                            process.nextTick(() => callback(null, out));
                            return {};
                        }
                        return cp.execFile.apply(this, arguments);
                    },
                };
            }
            return origLoad.apply(this, arguments);
        };
        if (process.platform !== "win32") {
            Object.defineProperty(process, "platform", { value: "win32", configurable: true });
        }
        delete require.cache[pfPath];
        let pfFresh = null;
        const origDateNow = Date.now;
        try {
            pfFresh = require(pfPath);
            pfFresh._clearWinAclCacheForTest();
            const testPaths = ["C:\\ProgramData\\AGUnlocker", "C:\\ProgramData\\AGUnlocker\\proxy_port"];

            // 1) Timeout must fail safe WITHOUT caching failure for 15s
            const r1 = await pfFresh.checkWindowsPathsTrustedAsync(testPaths);
            assert.strictEqual(r1, false, "Timed-out ACL check must fail closed (false)");
            assert.strictEqual(psCalls, 1, "checkWindowsPathsTrustedAsync must spawn PowerShell once");
            assert(lastAclEnv.includes("AGUnlocker") && lastAclEnv.includes("proxy_port"), "Batched PowerShell ACL check must validate both dir & file in 1 spawn");

            // 2) Immediate retry succeeds in ONE spawn and populates positive cache
            spawnMode = "ok";
            const r2 = await pfFresh.checkWindowsPathsTrustedAsync(testPaths);
            assert.strictEqual(r2, true, "Retry right after ETIMEDOUT must NOT read a negative cached failure");
            assert.strictEqual(psCalls, 2, "Batched check must execute exactly 1 PowerShell spawn for both paths");

            // 3) Third call hits ACL cache -> 0 new PowerShell spawns
            const r3 = await pfFresh.checkWindowsPathsTrustedAsync(testPaths);
            assert.strictEqual(r3, true);
            assert.strictEqual(psCalls, 2, "Warm ACL cache must skip extra PowerShell spawns for both dir & file");

            // 4) Negative proxy lookup cache TTL is short (2000ms), allowing fast recovery if proxy starts right after boot
            assert.strictEqual(pfFresh.PROXY_NULL_CACHE_TTL_MS, 2000, "PROXY_NULL_CACHE_TTL_MS must be 2000ms (never 15s negative lockout)");
            pfFresh.resetProxyCache();
            let simNow = 1_000_000;
            const prevProxyEnvVars7 = {};
        for (const k of ["AG_LS_PROXY", "ag_ls_proxy", "HTTP_PROXY", "http_proxy", "HTTPS_PROXY", "https_proxy", "ALL_PROXY", "all_proxy"]) {
            prevProxyEnvVars7[k] = process.env[k];
            delete process.env[k];
        }

        Date.now = () => simNow;
            let regReadCount = 0;
            let regHasProxy = false;
            const probeDeps = {
                env: {},
                readSettings: async () => {
                    regReadCount++;
                    return regHasProxy ? { enabled: true, server: "127.0.0.1:10809" } : { enabled: false, server: "" };
                },
                readAgLsProxy: async () => null,
                resolveSystemProxy: async () => [],
                probe: async () => false,
            };
            const firstNull = await pfFresh.resolveExternalProxy(probeDeps);
            assert.strictEqual(firstNull, null);
            regHasProxy = true;
            simNow += 2100; // > PROXY_NULL_CACHE_TTL_MS (2000ms), well below PROXY_CACHE_TTL_MS (15000ms)
            const recovered = await pfFresh.resolveExternalProxy({ ...probeDeps, env: { HTTPS_PROXY: "http://127.0.0.1:10809" }, probe: async () => true });
            assert.strictEqual(recovered && recovered.url, "http://127.0.0.1:10809", "Expired 2s null-proxy cache must re-discover proxy without waiting 15s");
        } finally {
            Date.now = origDateNow;
            try { pfFresh?._clearWinAclCacheForTest(); pfFresh?.resetProxyCache(); } catch {}
            delete require.cache[pfPath];
            Module._load = origLoad;
            if (origPlatformDesc) Object.defineProperty(process, "platform", origPlatformDesc);
        }
    }

    console.log("[7/7] Testing reg/HKCU 2s null-proxy expiry & lsPool cold-start proxy recovery...");
    {
        const EventEmitter = require("events");
        const Module = require("module");
        const cp = require("child_process");
        const bootstrap = require(path.join(ROOT, "customization/agy/core/bootstrap.js"));
        const pfPath = path.join(ROOT, "customization/agy/services/proxyForwarding.js");
        const lsPath = path.join(ROOT, "customization/agy/host/lsPool.js");
        const accPath = path.join(ROOT, "customization/agy/services/accountsStore.js");
        const origLoad = Module._load;
        const origDateNow = Date.now;
        const origPlatformDesc = Object.getOwnPropertyDescriptor(process, "platform");
        const prevLsSvc = bootstrap.getService("lsPool");

        let simNow = 2_000_000;
        let regEnabled = false;
        let hkcuVal = "";
        let spawnCount = 0;
        const spawnEnvs = [];
        const portChangedEvents = [];
        const accState = { id: "default", activeAgentCount: 0, isLiveQuota: false };

        const prevProxyEnvVars7 = {};
        for (const k of ["AG_LS_PROXY", "ag_ls_proxy", "HTTP_PROXY", "http_proxy", "HTTPS_PROXY", "https_proxy", "ALL_PROXY", "all_proxy"]) {
            prevProxyEnvVars7[k] = process.env[k];
            delete process.env[k];
        }

        Date.now = () => simNow;
        if (process.platform !== "win32") {
            Object.defineProperty(process, "platform", { value: "win32", configurable: true });
        }

        Module._load = function (request, parent, isMain) {
            if (request === "child_process") {
                return {
                    ...cp,
                    execFile(file, args, opts, cb) {
                        const callback = typeof opts === "function" ? opts : cb;
                        const fn = String(file).toLowerCase();
                        if (fn.includes("reg")) {
                            const joined = Array.isArray(args) ? args.join(" ") : "";
                            if (joined.includes("AG_LS_PROXY")) {
                                const out = hkcuVal ? `    AG_LS_PROXY    REG_SZ    ${hkcuVal}\r\n` : "";
                                process.nextTick(() => callback(null, out));
                                return {};
                            }
                            const out = regEnabled
                                ? "    ProxyEnable    REG_DWORD    0x1\r\n    ProxyServer    REG_SZ    127.0.0.1:20809\r\n"
                                : "    ProxyEnable    REG_DWORD    0x0\r\n";
                            process.nextTick(() => callback(null, out));
                            return {};
                        }
                        if (fn.includes("powershell")) {
                            process.nextTick(() => callback(new Error("no unlocker"), ""));
                            return {};
                        }
                        return cp.execFile.apply(this, arguments);
                    },
                    spawn(_cmd, _args, opts) {
                        spawnCount += 1;
                        spawnEnvs.push({ ...(opts?.env || {}) });
                        const port = 56100 + spawnCount;
                        const proc = new EventEmitter();
                        proc.pid = 70000 + spawnCount;
                        proc.exitCode = null;
                        proc.signalCode = null;
                        proc.killed = false;
                        proc.stdin = Object.assign(new EventEmitter(), { write() {}, end() {} });
                        const { PassThrough } = require("stream");
                        proc.stdout = new PassThrough();
                        proc.stderr = new PassThrough();
                        proc.kill = () => {
                            proc.killed = true;
                            proc.exitCode = 0;
                            proc.emit("exit", 0, null);
                        };
                        setImmediate(() => {
                            proc.stderr.write(`Listening on random port at ${port} for HTTPS\n`);
                        });
                        return proc;
                    },
                };
            }
            if (request === "electron") {
                return {
                    app: { getPath: () => os.tmpdir(), getVersion: () => "2.38.0", getName: () => "Antigravity", commandLine: { hasSwitch: () => false } },
                    session: { defaultSession: { resolveProxy: async () => "DIRECT", setCertificateVerifyProc() {} } },
                };
            }
            if (request.endsWith("accountsStore") || request.endsWith("accountsStore.js")) {
                return {
                    getAccountById: () => ({ ...accState }),
                    getRawAccountById: () => ({ ...accState }),
                };
            }
            return origLoad.apply(this, arguments);
        };

        delete require.cache[pfPath];
        delete require.cache[lsPath];
        let pf7 = null;
        let ls7 = null;
        try {
            pf7 = require(pfPath);
            pf7.resetProxyCache();

            // 1) Null reg + HKCU caches must expire after 2000ms (not stay locked 15000ms)
            const firstMiss = await pf7.resolveExternalProxy({
                env: {},
                resolveSystemProxy: async () => [],
                probe: async () => false,
            });
            assert.strictEqual(firstMiss, null, "Initial unproxied probe must resolve null");

            regEnabled = true;
            simNow += 2100; // > PROXY_NULL_CACHE_TTL_MS (2000), < PROXY_CACHE_TTL_MS (15000)
            const recoveredReg = await pf7.resolveExternalProxy({
                env: {},
                resolveSystemProxy: async () => [],
                probe: async () => false,
            });
            assert.strictEqual(
                recoveredReg && recoveredReg.url,
                "http://127.0.0.1:20809",
                "readPrimaryProxySettings disabled cache must expire after 2000ms"
            );

            // 2) lsPool.syncProfileProxyIfNeeded safely restarts only idle unauthenticated proxyless LS
            regEnabled = false;
            pf7.resetProxyCache();
            ls7 = require(lsPath);
            ls7.bindLsHostDeps({
                lsBinary: __filename,
                lsDefaults: { baseLsArgs: () => ["--standalone"] },
                paths: {
                    getActiveProfileName: () => "",
                    getAppDataDirName: () => "antigravity",
                    getOverrideIdeName: () => "antigravity",
                    getLsLogPath: () => path.join(os.tmpdir(), "agy_test_ls7.log"),
                    isDefaultProfileIsolated: () => false,
                },
                authBootstrap: { setActiveLanguageServerAuth() {}, redactSensitiveArgsForLog: (a) => a },
            });
            ls7.configureLanguageServerPool({
                onInstancePortChanged: (k, p) => portChangedEvents.push({ k, p }),
            });

            const firstInfo = await ls7.ensureProfileServer("default", { skipColdProxyRetry: true, resolvedProxy: null });
            assert.strictEqual(spawnCount, 1);
            assert.strictEqual(spawnEnvs[0].HTTPS_PROXY, undefined, "Initial launch without proxy has no HTTPS_PROXY");

            const activeProxy = { protocol: "http", host: "127.0.0.1", port: 20809, hostPort: "127.0.0.1:20809", url: "http://127.0.0.1:20809", isLoopback: true };

            accState.activeAgentCount = 1;
            const busyRes = await ls7.syncProfileProxyIfNeeded("default", activeProxy);
            assert.strictEqual(busyRes.reason, "agent_busy", "Must never restart LS while an agent is active");
            assert.strictEqual(spawnCount, 1);

            accState.activeAgentCount = 0;
            accState.isLiveQuota = true;
            const liveRes = await ls7.syncProfileProxyIfNeeded("default", activeProxy);
            assert.strictEqual(liveRes.reason, "already_live", "Must never restart an already-authenticated live LS by default");
            assert.strictEqual(spawnCount, 1);

            accState.isLiveQuota = false;
            const recRes = await ls7.syncProfileProxyIfNeeded("default", activeProxy);
            assert.strictEqual(recRes.ok, true);
            assert.strictEqual(recRes.restarted, true, "Proxyless unauthenticated idle LS must restart once proxy recovers");
            assert.strictEqual(spawnCount, 2);
            assert.strictEqual(spawnEnvs[1].HTTPS_PROXY, "http://127.0.0.1:20809");
            assert(portChangedEvents.some((e) => e.k === "default" && e.p === 56102 && e.p !== firstInfo.port), "Recovery must emit new LS port to reload tab");

            const repeatRes = await ls7.syncProfileProxyIfNeeded("default", activeProxy);
            assert.strictEqual(repeatRes.unchanged, true, "Matching launchProxySig must be idempotent");
            assert.strictEqual(spawnCount, 2);

            // Advance clock beyond 180s and upgrade proxy again while still unauthenticated (isLiveQuota=false)
            simNow += 240_000;
            const secondProxy = { protocol: "http", host: "127.0.0.1", port: 20810, hostPort: "127.0.0.1:20810", url: "http://127.0.0.1:20810", isLoopback: true };
            const lateUpgradeRes = await ls7.syncProfileProxyIfNeeded("default", secondProxy, { forceOnChange: true });
            assert.strictEqual(lateUpgradeRes.ok, true);
            assert.strictEqual(lateUpgradeRes.restarted, true, "Unauthenticated session must allow proxy recovery/port upgrade even after >180s & prior recovery");
            assert.strictEqual(spawnCount, 3);
            assert.strictEqual(spawnEnvs[2].HTTPS_PROXY, "http://127.0.0.1:20810");

            accState.isLiveQuota = true;
            const thirdProxy = { protocol: "http", host: "127.0.0.1", port: 20811, hostPort: "127.0.0.1:20811", url: "http://127.0.0.1:20811", isLoopback: true };
            const blockedLiveUpgrade = await ls7.syncProfileProxyIfNeeded("default", thirdProxy, { forceOnChange: true });
            assert.strictEqual(blockedLiveUpgrade.reason, "already_live", "Once live quota succeeds, proxy change must NOT kill active authenticated session");
            assert.strictEqual(spawnCount, 3);

            await ls7.killLanguageServer();
        } finally {
            Date.now = origDateNow;
            for (const [k, v] of Object.entries(prevProxyEnvVars7)) {
                if (v === undefined) delete process.env[k];
                else process.env[k] = v;
            }
            try { pf7?.resetProxyCache(); } catch {}
            delete require.cache[pfPath];
            delete require.cache[lsPath];
            delete require.cache[accPath];
            Module._load = origLoad;
            if (origPlatformDesc) Object.defineProperty(process, "platform", origPlatformDesc);
            try { bootstrap.registerService?.("lsPool", prevLsSvc || null); } catch {}
        }
    }

    // ---- [8/8] Recording audit #4: ACL in-flight coalescing & winIsolation runner flush grace ----
    {
        console.log("[8/8] Testing concurrent Windows ACL coalescing, proxy probe timeout & winIsolation runner flush grace...");
        const Module = require("module");
        const origLoad8 = Module._load;
        const prevPlatform8 = Object.getOwnPropertyDescriptor(process, "platform");
        Object.defineProperty(process, "platform", { value: "win32", configurable: true });
        let psAclExecCount8 = 0;
        Module._load = function (request, parent, isMain) {
            if (request === "electron") {
                return { app: { isPackaged: false, getPath: () => os.tmpdir() }, session: { defaultSession: { resolveProxy: async () => "DIRECT" } } };
            }
            if (request === "child_process") {
                return {
                    execFile(_bin, _args, _opts, cb) {
                        psAclExecCount8++;
                        setTimeout(() => {
                            cb(null, JSON.stringify([
                                { path: "C:\\ProgramData\\AGUnlocker", owner: "NT AUTHORITY\\SYSTEM", currentUser: "PC\\User", writeIdentities: ["S-1-5-18"] },
                                { path: "C:\\ProgramData\\AGUnlocker\\proxy_port", owner: "NT AUTHORITY\\SYSTEM", currentUser: "PC\\User", writeIdentities: ["S-1-5-18"] },
                            ]));
                        }, 15);
                    },
                    execFileSync() { return ""; },
                };
            }
            return origLoad8.call(this, request, parent, isMain);
        };
        const pfPath8 = path.join(ROOT, "customization/agy/services/proxyForwarding.js");
        const wiPath8 = path.join(ROOT, "customization/agy/services/winIsolation.js");
        delete require.cache[pfPath8];
        try {
            const pf8 = require(pfPath8);
            const pA = "C:\\ProgramData\\AGUnlocker";
            const pB = "C:\\ProgramData\\AGUnlocker\\proxy_port";
            const [r1, r2] = await Promise.all([
                pf8.checkWindowsPathsTrustedAsync([pA, pB]),
                pf8.checkWindowsPathsTrustedAsync([pB, pA]),
            ]);
            assert.strictEqual(r1, true);
            assert.strictEqual(r2, true);
            assert.strictEqual(psAclExecCount8, 1, "Concurrent Windows ACL checks for identical paths must coalesce into 1 powershell.exe call");

            const wiSrc8 = fs.readFileSync(wiPath8, "utf8");
            assert(/if \(\$null -ne \$spec\.proxyRegistry\)\s*\{\s*Start-Sleep -Milliseconds 120\s*\}/.test(wiSrc8), "winIsolation agy-ls-runner.ps1 must wait 120ms for HKCU hive flush when proxyRegistry is synced");
            const pfSrc8 = fs.readFileSync(pfPath8, "utf8");
            assert(/const PROXY_PROBE_TIMEOUT_MS = 1200;/.test(pfSrc8), "proxyForwarding must allow 1200ms loopback proxy probe timeout under cold CPU contention");
        } finally {
            delete require.cache[pfPath8];
            Module._load = origLoad8;
            if (prevPlatform8) Object.defineProperty(process, "platform", prevPlatform8);
        }
    }
}

module.exports = { run };
