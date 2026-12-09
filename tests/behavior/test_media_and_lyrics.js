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
        console.log("=== Suite: Media Daemon, MPRIS & Karaoke Lyrics ===");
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
        const mediaMod = require(path.join(ROOT, "customization/agy/services/mediaDaemon.js"));
        const wallpaperPlugin = require(path.join(ROOT, "customization/agy/plugins/wallpaperPlugin.js"));
        const extrasMod = require(path.join(ROOT, "customization/agy/plugins/extrasPlugin.js"));
        const accountsPlugin = require(path.join(ROOT, "customization/agy/plugins/accountsPlugin.js"));
        const mediaPlugin = require(path.join(ROOT, "customization/agy/plugins/mediaPlugin.js"));
        const i18nPlugin = require(path.join(ROOT, "customization/agy/plugins/i18nPlugin.js"));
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
        const wp = { ...mediaScanner, ...netSecurity, ...bootstrap, ...wallpaperPlugin };
        const wpCode = [
            "customization/agy/core/bootstrap.js",
            "customization/agy/services/mediaScanner.js",
            "customization/agy/plugins/wallpaperPlugin.js",
        ].map((rel) => fs.readFileSync(path.join(ROOT, rel), "utf8")).join("\n");
        const { buildExtrasClientJs } = extrasMod;
        const handleExtrasRequest = (reqUrl, req, res, _serverPort, _broadcast, ctx = {}) =>
            bootstrap.dispatchHttpRoute(reqUrl, req, res, ctx);
        const extrasBundle = buildExtrasClientJs("default", 12345);
        const tok = wp.getLocalServerToken();
        const shell = require(path.join(ROOT, "customization/agy/shell/shellRenderer.js"));
        const { mediaDaemon: realMediaDaemon, _test: mediaTest } = mediaMod;
        console.log("[4/23] Testing real agyExtras redesigned player card/hover/volume/karaoke client wiring...");
        (() => {
            assert(extrasBundle.includes("resolveEffectivePlayerPlacement"), "Client bundle must include tabbar/sidebar placement resolver");
            assert(extrasBundle.includes("cardHoverOpen"), "Client bundle must track hover-opened card state");
            assert(extrasBundle.includes("hoverOpenPlayer"), "Client bundle must support hoverOpenPlayer toggle");
            assert(extrasBundle.includes("card-lyrics-preview"), "Client bundle must include inline 2-line karaoke preview");
            assert(extrasBundle.includes("fs-tune-bar"), "Client bundle must include fullscreen quick-tune bar");
            assert(extrasBundle.includes("shouldSnapProgressAnchor"), "Client bundle must include progress anti-jitter guard");
            assert(!extrasBundle.includes("alignTopPlayerBar"), "Legacy top center overlay alignTopPlayerBar must be removed");
        })();

        console.log("[5/5] Testing Linux MPRIS2 / audio helpers in mediaDaemon.js...");
        const gdbusSample = `({'PlaybackStatus': <'Playing'>, 'Position': <int64 42500000>, 'CanSeek': <true>, 'CanGoNext': <true>, 'CanGoPrevious': <true>, 'Metadata': <{'mpris:trackid': <objectpath '/org/mpris/MediaPlayer2/track/1'>, 'mpris:length': <uint64 210000000>, 'mpris:artUrl': <'file:///tmp/cover.jpg'>, 'xesam:title': <'Midnight City'>, 'xesam:album': <'Hurry Up'>, 'xesam:artist': <['M83', 'Guest']>}>},)`;
        const parsedMpris = mediaMod._test.parseGdbusPlayerProps(gdbusSample);
        assert.strictEqual(parsedMpris.status, "Playing");
        assert.strictEqual(parsedMpris.title, "Midnight City");
        assert.strictEqual(parsedMpris.artist, "M83, Guest");
        assert.strictEqual(parsedMpris.album, "Hurry Up");
        assert.strictEqual(parsedMpris.artUrl, "file:///tmp/cover.jpg");
        assert.strictEqual(parsedMpris.posSec, 42.5);
        assert.strictEqual(parsedMpris.durSec, 210);
        assert.strictEqual(mediaMod._test.getLinuxAppDisplayName("org.mpris.MediaPlayer2.spotify"), "Spotify");
        assert.strictEqual(mediaMod._test.getLinuxAppDisplayName("org.mpris.MediaPlayer2.yandex-music"), "Яндекс Музыка");
        assert.strictEqual(mediaMod._test.matchesLinuxAudioApp("org.mpris.MediaPlayer2.spotify", 'application.name = "Spotify"'), true);
        assert.ok(
            mediaMod._test.scoreLinuxSession("spotify", "Song", "Playing", 180, "") >
            mediaMod._test.scoreLinuxSession("firefox", "Video", "Paused", 180, "")
        );

        {
        const invokeRoute = (method, urlPath, bodyObj = null) => new Promise((resolve) => {
            const req = new EventEmitter();
            req.method = method;
            req.headers = { host: "127.0.0.1:12345", "content-type": "application/json", "x-agy-token": tok };
            req.destroy = () => {};
            const res = {
                status: 0,
                headers: {},
                headersSent: false,
                writableEnded: false,
                destroyed: false,
                body: "",
                writeHead(code, h) { this.status = code; this.headers = h || {}; this.headersSent = true; },
                end(chunk = "") { this.body += String(chunk); this.writableEnded = true; resolve(this); },
            };
            const handled = handleExtrasRequest(new URL(`http://127.0.0.1:12345${urlPath}`), req, res, 12345);
            assert.strictEqual(handled, true, `Route ${urlPath} must be handled`);
            if (bodyObj !== null) {
                req.emit("data", Buffer.from(typeof bodyObj === "string" ? bodyObj : JSON.stringify(bodyObj)));
                req.emit("end");
            }
        });

        for (const mediaPath of ["/media/playpause", "/media/next", "/media/prev"]) {
            const getResp = await invokeRoute("GET", mediaPath);
            assert.strictEqual(getResp.status, 405, `GET ${mediaPath} must return 405 Method Not Allowed`);
        }
        const badSeek = await invokeRoute("POST", "/media/seek", { sec: -5 });
        assert.strictEqual(badSeek.status, 400, "Negative seek must return 400");
        const badJson = await invokeRoute("POST", "/media/seek", "{broken_json");
        assert.strictEqual(badJson.status, 400, "Malformed JSON on /media/seek must return 400");
            // P0-10 rejected async /media/rich
            const origGetStatus = realMediaDaemon.getStatus;
            realMediaDaemon.getStatus = async () => { throw new Error("simulated_daemon_crash"); };
            try {
                const errResp = await invokeRoute("GET", "/media/rich");
                assert.strictEqual(errResp.status, 500, "Rejected async route must respond with 500");
                assert(errResp.body.includes("simulated_daemon_crash"), "500 body must report caught error safely");
            } finally {
                realMediaDaemon.getStatus = origGetStatus;
            }
        }

        console.log("[16/16] Testing P0-5 agyMediaDaemon LFI/SSRF/magic-bytes hardening...");
        // Magic bytes detection
        assert.strictEqual(mediaTest.strictDetectImageMime(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0])), "image/png");
        assert.strictEqual(mediaTest.strictDetectImageMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])), "image/jpeg");
        assert.strictEqual(mediaTest.strictDetectImageMime(Buffer.from("RIFF0000WEBP12345678", "ascii")), "image/webp");
        assert.strictEqual(mediaTest.strictDetectImageMime(Buffer.from("GIF89a01234567890123", "ascii")), "image/gif");
        assert.strictEqual(mediaTest.strictDetectImageMime(Buffer.from("-----BEGIN OPENSSH " + "PRIVATE KEY-----\nsecret", "utf8")), null, "Non-image file must be rejected");
        assert.strictEqual(mediaTest.strictDetectImageMime(Buffer.from("RIFF0000WAVE12345678", "ascii")), null, "WAV RIFF must not be accepted as WEBP");

        // Private/Reserved IP blocking
        for (const badIp of ["127.0.0.1", "10.0.0.1", "169.254.169.254", "172.16.5.1", "192.168.1.10", "100.64.0.1", "0.0.0.0", "::1", "::ffff:127.0.0.1", "fc00::1", "fe80::1"]) {
            assert.strictEqual(mediaTest.isPrivateOrReservedIp(badIp), true, `Expected ${badIp} to be blocked as private/reserved`);
        }
        for (const goodIp of ["8.8.8.8", "1.1.1.1", "151.101.1.69", "2606:4700:4700::1111"]) {
            assert.strictEqual(mediaTest.isPrivateOrReservedIp(goodIp), false, `Expected public IP ${goodIp} to be allowed`);
        }

        // URL SSRF guard
        for (const badUrl of [
            "http://127.0.0.1:8080/secret",
            "http://localhost:3000/a.png",
            "http://169.254.169.254/latest/meta-data/",
            "http://[::1]:8080/a.png",
            "file:///etc/passwd",
            "javascript:alert(1)",
        ]) {
            assert.strictEqual(mediaTest.isSafePublicArtUrl(badUrl), false, `SSRF/unsafe URL must be rejected: ${badUrl}`);
        }
        assert.strictEqual(mediaTest.isSafePublicArtUrl("https://e-cdns-images.dzcdn.net/images/cover/abc/500x500.jpg"), true);
        const blockedFetch = await mediaTest.httpOrHttpsGetBuffer("http://127.0.0.1:9999/secret", 500);
        assert.strictEqual(blockedFetch, null, "httpOrHttpsGetBuffer must immediately reject loopback URLs");

        console.log("[20/20] Testing P1-10 agyMediaDaemon & P1-11/P1-12 wallpaperEngine resilience...");
        const mediaCode = [
            "customization/agy/services/mediaDaemon.js",
            "customization/agy/plugins/mediaPlugin.js",
        ].map((rel) => fs.readFileSync(path.join(ROOT, rel), "utf8")).join("\n");
        assert(mediaCode.includes('app.on("will-quit"') && mediaCode.includes("bindMediaLifecycle(electronApp)"), "agyMediaDaemon must dispose on will-quit via bindMediaLifecycle");
        assert(mediaCode.includes('child.stdin?.on?.("error"'), "agyMediaDaemon must handle child.stdin EPIPE errors");
        assert(mediaCode.includes("rl.close()"), "agyMediaDaemon must close readline interface on cleanup");
        assert(mediaCode.includes("this._statusInFlight"), "agyMediaDaemon must coalesce concurrent getStatus calls");

        {
    console.log("[25/25] Testing P2-4 & P2-5 hardening (MPRIS arg validation, LRU lyricsCache TTL, phantom account block, openPath & ACL cleanup)...");
        // P2-4: MPRIS target & D-Bus object path validation
        assert.strictEqual(mediaTest.isValidMprisTarget("spotify"), true);
        assert.strictEqual(mediaTest.isValidMprisTarget("org.mpris.MediaPlayer2.vlc"), true);
        assert.strictEqual(mediaTest.isValidMprisTarget("--player=evil"), false, "Leading '-' flag injection must be rejected");
        assert.strictEqual(mediaTest.isValidMprisTarget("-f"), false, "Short flag injection must be rejected");
        assert.strictEqual(mediaTest.isValidMprisTarget("foo;rm -rf /"), false, "Shell metacharacters must be rejected");
        assert.strictEqual(mediaTest.isValidDbusObjectPath("/org/mpris/MediaPlayer2/track/1"), true);
        assert.strictEqual(mediaTest.isValidDbusObjectPath("--dest=evil"), false, "Invalid D-Bus path must be rejected");
        assert(mediaCode.includes('"--", trackId, String(usec)'), "gdbus seek must pass '--' before positional arguments");

        // P2-4: Bounded LRU lyricsCache + 30s TTL for negative misses
        mediaTest.lyricsCache.clear();
        const baseNow = 1_000_000;
        mediaTest.setLyricsCached("miss||track", { synced: "", plain: "", found: false }, baseNow);
        assert.strictEqual(mediaTest.getLyricsCached("miss||track", baseNow + 5000)?.found, false, "Recent miss should be cached within TTL");
        assert.strictEqual(mediaTest.getLyricsCached("miss||track", baseNow + mediaTest.LYRICS_MISS_TTL_MS + 1), null, "Negative miss must expire after 30s TTL");
        for (let i = 0; i < mediaTest.MAX_LYRICS_CACHE + 25; i++) {
            mediaTest.setLyricsCached(`k_${i}`, { synced: "[00:01.00]hi", plain: "hi", found: true }, baseNow + i);
        }
        assert.strictEqual(mediaTest.lyricsCache.size, mediaTest.MAX_LYRICS_CACHE, "lyricsCache must be bounded to MAX_LYRICS_CACHE (100)");
        assert.strictEqual(mediaTest.getLyricsCached("k_0", baseNow + 999), null, "Oldest LRU entry must be evicted");
        assert.strictEqual(mediaTest.getLyricsCached(`k_${mediaTest.MAX_LYRICS_CACHE + 24}`, baseNow + 999)?.found, true, "Newest entry must remain cached");
        }

        // 2. agyMediaDaemon: hex IPv4-mapped IPv6 SSRF + dispose unblocks ensureStarted + lyricsInFlight export
        const { _test: mdTest } = require(path.join(ROOT, "customization/agy/services/mediaDaemon.js"));
        for (const badV6 of ["::ffff:7f00:1", "0:0:0:0:0:ffff:a9fe:a9fe", "::ffff:c0a8:101", "64:ff9b::127.0.0.1"]) {
            assert.strictEqual(mdTest.isPrivateOrReservedIp(badV6), true, `Must block hex/NAT64 IPv6 SSRF vector: ${badV6}`);
        }
        assert.strictEqual(mdTest.isPrivateOrReservedIp("::ffff:0808:0808"), false, "Public IPv4-mapped hex IPv6 must remain allowed");
        assert(mdTest.lyricsInFlight instanceof Map, "fetchLyrics must track in-flight requests");

        {
        const sanEx = extrasMod.sanitizeExtrasConfig({
            playerOpenMode: "hover",
            playerPosition: "sidebar",
            tabbarPriority: "tabs",
            hidePlayerWhenIdle: true,
            lyricsBarMode: "composer",
            composerEqSize: "large",
            composerLyricsPlacement: "above",
            composerLyricsFontSize: 17,
            composerLyricsFont: "'Inter', sans-serif",
            lyricsOffsetSec: 5,
        });
        assert.strictEqual(sanEx.playerOpenMode, "hover");
        assert.strictEqual(sanEx.hoverOpenPlayer, true, "playerOpenMode='hover' must mirror hoverOpenPlayer=true");
        assert.strictEqual(sanEx.playerPosition, "sidebar", "playerPosition='sidebar' must be preserved");
        assert.strictEqual(sanEx.tabbarPriority, "tabs", "tabbarPriority='tabs' must be preserved");
        assert.strictEqual(sanEx.hidePlayerWhenIdle, true, "hidePlayerWhenIdle must be preserved");
        assert.strictEqual(sanEx.lyricsBarMode, "composer", "lyricsBarMode='composer' must be preserved");
        assert.strictEqual(sanEx.composerEqSize, "large", "composerEqSize='large' must be preserved");
        assert.strictEqual(sanEx.composerLyricsPlacement, "above", "composerLyricsPlacement='above' must be preserved");
        assert.strictEqual(sanEx.composerLyricsFontSize, 17, "composerLyricsFontSize must be preserved in [11, 20]");
        assert.strictEqual(sanEx.composerLyricsFont, "'Inter', sans-serif", "Safe composerLyricsFont must be preserved");
        assert.strictEqual(sanEx.showLyricsInBar, true, "lyricsBarMode!='off' must mirror showLyricsInBar=true");
        assert.strictEqual(sanEx.lyricsOffsetSec, 5, "lyricsOffsetSec must support full [-5, 5] range");
        const sanExLegacy = extrasMod.sanitizeExtrasConfig({
            hoverOpenPlayer: false,
            showLyricsInBar: false,
            playerPosition: "bogus",
            tabbarPriority: "invalid",
            composerEqSize: "huge",
            composerLyricsPlacement: "bottom",
            composerLyricsFontSize: 99,
            composerLyricsFont: "Arial; } body { display:none }",
        });
        assert.strictEqual(sanExLegacy.playerOpenMode, "click", "Legacy hoverOpenPlayer=false must migrate to 'click'");
        assert.strictEqual(sanExLegacy.lyricsBarMode, "off", "Legacy showLyricsInBar=false must migrate to lyricsBarMode='off'");
        assert.strictEqual(sanExLegacy.playerPosition, undefined, "Invalid playerPosition must be dropped");
        assert.strictEqual(sanExLegacy.tabbarPriority, undefined, "Invalid tabbarPriority must be dropped");
        assert.strictEqual(sanExLegacy.composerEqSize, undefined, "Invalid composerEqSize must be dropped");
        assert.strictEqual(sanExLegacy.composerLyricsPlacement, undefined, "Invalid composerLyricsPlacement must be dropped");
        assert.strictEqual(sanExLegacy.composerLyricsFontSize, 20, "Out-of-range composerLyricsFontSize must clamp to 20");
        assert.strictEqual(sanExLegacy.composerLyricsFont, undefined, "Unsafe CSS injection in composerLyricsFont must be rejected");

        // 3. Monaco CSS & adaptCodeSyntax never double-invert Monaco editors
        const wpCss = wp.buildInjectedCss(wp.BASE_THEME);
        assert(!wpCss.includes(".monaco-editor:is(.vs-dark, .hc-black) :is(.view-lines, .margin-view-overlays"), "Monaco inversion CSS must NOT invert .margin-view-overlays diff gutters");
        assert(!wpCss.includes('html[data-agy-theme-mode="light"] {\n    --agy-tint-rgb'), "Conflicting unconditional data-agy-theme-mode='light' --agy-tint-rgb override must be removed");

        // 4. Live VM test for agyExtras strict hover vs click player open mode + recording privacy (mask & mixed parents)
        const timers = [];
        let nextTimerId = 1;
        const fakeMkEl = (tag, id = "") => {
            const attrs = new Map();
            const classes = new Set();
            const listeners = new Map();
            const styleMap = new Map();
            if (id) attrs.set("id", id);
            const node = {
                nodeType: 1,
                tagName: tag.toUpperCase(),
                id,
                children: [],
                childNodes: [],
                dataset: {},
                className: "",
                textContent: "",
                value: "",
                disabled: false,
                isConnected: true,
                parentElement: null,
                parentNode: null,
                classList: {
                    add: (...c) => c.forEach((x) => classes.add(x)),
                    remove: (...c) => c.forEach((x) => classes.delete(x)),
                    toggle: (c, force) => {
                        const on = force === undefined ? !classes.has(c) : Boolean(force);
                        if (on) classes.add(c);
                        else classes.delete(c);
                        return on;
                    },
                    contains: (c) => classes.has(c),
                },
                style: {
                    setProperty: (k, v) => styleMap.set(k, String(v)),
                    getPropertyValue: (k) => styleMap.get(k) || "",
                    cssText: "",
                },
                setAttribute: (k, v) => attrs.set(k, String(v)),
                getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
                hasAttribute: (k) => attrs.has(k),
                removeAttribute: (k) => attrs.delete(k),
                addEventListener: (ev, fn) => {
                    if (!listeners.has(ev)) listeners.set(ev, []);
                    listeners.get(ev).push(fn);
                },
                removeEventListener: () => {},
                dispatchEvent: (ev) => {
                    for (const fn of listeners.get(ev.type) || []) fn(ev);
                },
                trigger(evName, evObj = {}) {
                    const event = Object.assign({ type: evName, stopPropagation() {}, preventDefault() {}, composedPath: () => [node] }, evObj);
                    for (const fn of listeners.get(evName) || []) fn(event);
                },
                click() {
                    this.trigger("click");
                },
                append(...kids) {
                    for (const k of kids) this.appendChild(k);
                },
                appendChild(k) {
                    k.parentElement = this;
                    k.parentNode = this;
                    if (k.nodeType === 1) this.children.push(k);
                    this.childNodes.push(k);
                    return k;
                },
                replaceChild(n, o) {
                    const idx = this.childNodes.indexOf(o);
                    if (idx >= 0) {
                        this.childNodes[idx] = n;
                        n.parentElement = this;
                        n.parentNode = this;
                        const cIdx = this.children.indexOf(o);
                        if (n.nodeType === 1) {
                            if (cIdx >= 0) this.children[cIdx] = n;
                            else this.children.push(n);
                        }
                    }
                    return o;
                },
                insertBefore(newNode, refNode) {
                    newNode.parentElement = this;
                    newNode.parentNode = this;
                    const cIdx = this.childNodes.indexOf(newNode);
                    if (cIdx >= 0) this.childNodes.splice(cIdx, 1);
                    const chIdx = this.children.indexOf(newNode);
                    if (chIdx >= 0) this.children.splice(chIdx, 1);
                    const refIdx = refNode ? this.childNodes.indexOf(refNode) : -1;
                    if (refIdx >= 0) this.childNodes.splice(refIdx, 0, newNode);
                    else this.childNodes.push(newNode);
                    if (newNode.nodeType === 1) {
                        const chRefIdx = refNode ? this.children.indexOf(refNode) : -1;
                        if (chRefIdx >= 0) this.children.splice(chRefIdx, 0, newNode);
                        else this.children.push(newNode);
                    }
                    for (let i = 0; i < this.children.length; i++) {
                        this.children[i].previousElementSibling = this.children[i - 1] || null;
                        this.children[i].nextElementSibling = this.children[i + 1] || null;
                    }
                    return newNode;
                },
                prepend(k) { return this.appendChild(k); },
                matches: () => false,
                closest: () => null,
                contains: (other) => {
                    let cur = other;
                    while (cur) {
                        if (cur === node) return true;
                        cur = cur.parentElement || cur.parentNode;
                    }
                    return false;
                },
                getBoundingClientRect: () => ({ top: 10, left: 10, right: 200, bottom: 50, width: 190, height: 40 }),
                querySelectorAll: () => [],
                querySelector: () => null,
            };
            Object.defineProperty(node, "innerHTML", {
                get() { return node._innerHtml || ""; },
                set(v) { node._innerHtml = String(v); },
            });
            return node;
        };

        const shadowWidgets = new Map();
        for (const id of [
            "player-card", "c-cover-box", "c-cover", "c-title", "c-artist",
            "c-expand", "c-lyrics-preview", "c-ly-cur", "c-ly-next",
            "c-seek-wrap", "c-prog-bar", "c-prog", "c-prog-thumb-wrap", "c-seek-tip", "c-pos", "c-dur",
            "c-vol-anchor", "c-vol-btn", "c-vol-pop", "c-vol-track", "c-vol-fill",
            "tb-vol-pop", "tb-vol-track", "tb-vol-fill",
            "p-prev", "p-play", "p-next",
            "fs-modal", "fs-bg", "fs-cover", "fs-title", "fs-artist", "fs-app",
            "fs-seek-wrap", "fs-prog-bar", "fs-prog", "fs-prog-thumb-wrap", "fs-seek-tip", "fs-pos", "fs-dur",
            "fs-vol-anchor", "fs-vol-btn", "fs-vol-pop", "fs-vol-track", "fs-vol-fill",
            "fs-lyrics", "fs-close", "fs-close-lbl", "fs-prev", "fs-play", "fs-next",
            "fs-tune-bar", "fs-off-dec", "fs-off-val", "fs-off-inc",
            "fs-size-dec", "fs-size-val", "fs-size-inc", "fs-align-toggle",
            "switch-overlay", "switch-overlay-text",
        ]) {
            const el = fakeMkEl("div", id);
            shadowWidgets.set("#" + id, el);
        }

        const shadowListeners = new Map();
        const shadowAppended = [];
        const createdShadowHost = fakeMkEl("div", "agy-extras-shadow-host");
        createdShadowHost.attachShadow = () => ({
            querySelector: (sel) => shadowWidgets.get(sel) || null,
            querySelectorAll: () => [],
            getElementById: (id) => shadowWidgets.get("#" + id) || null,
            addEventListener: (ev, fn) => {
                if (!shadowListeners.has(ev)) shadowListeners.set(ev, []);
                shadowListeners.get(ev).push(fn);
            },
            removeEventListener: () => {},
            append: (...xs) => shadowAppended.push(...xs),
            appendChild: (x) => { shadowAppended.push(x); return x; },
            prepend: (x) => { shadowAppended.unshift(x); return x; },
        });

        const privEmailNode = { nodeType: 3, nodeValue: "stream.secret@example.com", parentElement: null, parentNode: null };
        const privEmailSpan = fakeMkEl("span");
        privEmailSpan.appendChild(privEmailNode);
        const mixedRow = fakeMkEl("div");
        const mixedLabel = fakeMkEl("span");
        const mixedText = { nodeType: 3, nodeValue: " mixed@example.com", parentElement: mixedRow, parentNode: mixedRow };
        mixedRow.appendChild(mixedLabel);
        mixedRow.appendChild(mixedText);
        const fakeSecretHomePath = "/" + "home/" + "demo/secret";
        const privTipBtn = fakeMkEl("button");
        privTipBtn.setAttribute("title", "Account stream.secret@example.com in " + fakeSecretHomePath);

        const privTextNodes = [privEmailNode, mixedText];
        const allDomEls = [privEmailSpan, mixedRow, mixedLabel, privTipBtn];
        const sharedQueryAll = (sel) => {
            if (sel === '[data-agy-spoiler="1"]') return allDomEls.filter((n) => n.getAttribute("data-agy-spoiler") === "1");
            if (sel === '[data-agy-spoiler-wrap="1"]') return allDomEls.filter((n) => n.getAttribute("data-agy-spoiler-wrap") === "1");
            if (sel === "[title], [aria-label], [data-agy-tip]") return allDomEls.filter((n) => n.hasAttribute("title") || n.hasAttribute("aria-label") || n.hasAttribute("data-agy-tip"));
            if (sel === "[data-agy-priv-attr]") return allDomEls.filter((n) => n.hasAttribute("data-agy-priv-attr"));
            if (sel === "[data-agy-privacy-masked]") return allDomEls.filter((n) => n.hasAttribute("data-agy-privacy-masked"));
            return [];
        };
        const docElMock = fakeMkEl("html");
        docElMock.querySelectorAll = sharedQueryAll;
        docElMock.dataset = {
            agyPrivacy: "1",
            agyPrivacyReveal: "never",
            agyPrivacyStyle: "mask",
            agyPrivacyPaths: "1",
        };
        const bodyMock = fakeMkEl("body");
        bodyMock.querySelectorAll = sharedQueryAll;
        const winListeners = new Map();
        const docListeners = new Map();
        const composerParent = fakeMkEl("div");
        const composerMock = fakeMkEl("div");
        composerMock.className = "surface-composer";
        composerParent.appendChild(composerMock);
        composerParent.insertBefore = (newNode, refNode) => {
            newNode.parentElement = composerParent;
            newNode.parentNode = composerParent;
            if (!composerParent.children.includes(newNode)) {
                const idx = composerParent.children.indexOf(refNode);
                if (idx >= 0) composerParent.children.splice(idx, 0, newNode);
                else composerParent.children.push(newNode);
            }
            for (let i = 0; i < composerParent.children.length; i++) {
                composerParent.children[i].previousElementSibling = composerParent.children[i - 1] || null;
                composerParent.children[i].nextElementSibling = composerParent.children[i + 1] || null;
            }
            return newNode;
        };
        const flushPendingTimers = () => {
            while (timers.length > 0) {
                const t = timers.shift();
                if (!t.cleared) t.fn();
            }
        };

        const exSandbox = {
            window: {
                innerWidth: 1280,
                innerHeight: 800,
                addEventListener: (ev, fn) => {
                    if (!winListeners.has(ev)) winListeners.set(ev, []);
                    winListeners.get(ev).push(fn);
                },
                removeEventListener: () => {},
                dispatchEvent: (ev) => {
                    for (const fn of winListeners.get(ev.type) || []) fn(ev);
                },
                CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
            },
            document: {
                documentElement: docElMock,
                body: bodyMock,
                readyState: "complete",
                visibilityState: "visible",
                createElement: (tag) => {
                    if (tag === "div" && !docElMock._hostCreated) {
                        docElMock._hostCreated = true;
                        return createdShadowHost;
                    }
                    const created = fakeMkEl(tag);
                    allDomEls.push(created);
                    return created;
                },
                createTextNode: (txt) => ({ nodeType: 3, nodeValue: txt, parentElement: null, parentNode: null }),
                createTreeWalker: () => {
                    let i = 0;
                    return { nextNode: () => (i < privTextNodes.length ? privTextNodes[i++] : null) };
                },
                getElementById: (id) => {
                    if (id === "agy-extras-shadow-host") return createdShadowHost;
                    return allDomEls.find((x) => x.id === id) || null;
                },
                querySelector: (sel) => (sel === ".surface-composer" ? composerMock : null),
                querySelectorAll: sharedQueryAll,
                addEventListener: (ev, fn) => {
                    if (!docListeners.has(ev)) docListeners.set(ev, []);
                    docListeners.get(ev).push(fn);
                },
                removeEventListener: () => {},
            },
            NodeFilter: { SHOW_TEXT: 4 },
            WeakMap,
            Set,
            localStorage: { getItem: () => null, setItem() {} },
            getComputedStyle: () => ({ getPropertyValue: () => "" }),
            MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } },
            fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) }),
            performance: { now: () => 0 },
            requestAnimationFrame: (fn) => { fn(); return 1; },
            cancelAnimationFrame() {},
            setTimeout: (fn) => { const entry = { id: nextTimerId++, fn, cleared: false }; timers.push(entry); return entry.id; },
            clearTimeout: (id) => { const f = timers.find((x) => x.id === id); if (f) f.cleared = true; },
            setInterval: () => 1,
            clearInterval() {},
            console,
            Math, Date, Number, String, Boolean, Array, Object, Map, JSON, RegExp, Error, Promise, parseInt, parseFloat, isFinite, encodeURIComponent,
        };
        exSandbox.window.window = exSandbox.window;
        exSandbox.window.document = exSandbox.document;
        exSandbox.globalThis = exSandbox;

        const exClientCode = extrasMod.buildExtrasClientJs("default", 19000, "tok_28");
        vm.runInNewContext(exClientCode, exSandbox, { filename: "agyExtras.statePrivacy.test.js" });

        // Privacy assertions (mask mode & WeakMap restore with zero DOM attribute leaks)
        assert(!privEmailNode.nodeValue.includes("stream.secret@example.com"), "Mask mode must scrub email from textNode.nodeValue");
        assert(!privTipBtn.getAttribute("title").includes("stream.secret@example.com"), "Privacy must scrub email from title attribute");
        assert(!privTipBtn.getAttribute("title").includes(fakeSecretHomePath), "Privacy with hidePaths must mask home path in title");
        assert(!privTipBtn.hasAttribute("data-agy-orig-title"), "Privacy must store originals in WeakMap rather than leaking in data-agy-orig-title attribute");

        // Switch to blur mode -> mixed container wraps email text node cleanly rather than blurring whole parent container
        docElMock.dataset.agyPrivacyStyle = "blur";
        exSandbox.window.dispatchEvent(new exSandbox.window.CustomEvent("agy-privacy-sync", { detail: { privacyMode: true } }));
        assert.strictEqual(privEmailNode.nodeValue, "stream.secret@example.com", "Switching back to blur restores original text node");
        assert.strictEqual(privEmailSpan.getAttribute("data-agy-spoiler"), "1", "Leaf email span must get spoiler attribute in blur mode");
        assert.strictEqual(mixedRow.getAttribute("data-agy-spoiler"), null, "Mixed container with sibling child elements must NOT have entire parent blurred");

        // Player hover vs click strict exclusion via SSE media-ui + anti-jitter + placement fallback + karaoke
        const pCard = shadowWidgets.get("#player-card");
        const pApi = exSandbox.window.__agyPlayerApi;
        assert(pApi && typeof pApi.onMediaUiSseEvent === "function", "window.__agyPlayerApi must be exposed");

        exSandbox.window.dispatchEvent(new exSandbox.window.CustomEvent("agy-extras-pref", { detail: { playerOpenMode: "hover" } }));
        pApi.onMediaUiSseEvent({ action: "hover-enter", source: "tabbar", anchorRightPx: 148 });
        flushPendingTimers();
        assert(pCard.classList.contains("open"), "In hover mode, hover-enter must open player-card");
        pApi.onMediaUiSseEvent({ action: "toggle-card", source: "tabbar", anchorRightPx: 148 });
        assert(pCard.classList.contains("open"), "toggle-card in hover mode stays benign and must NOT pin card");
        pApi.onMediaUiSseEvent({ action: "hover-leave", source: "tabbar" });
        flushPendingTimers();
        assert(!pCard.classList.contains("open"), "CRITICAL: hover-leave must still close card in hover mode");

        exSandbox.window.dispatchEvent(new exSandbox.window.CustomEvent("agy-extras-pref", { detail: { playerOpenMode: "click" } }));
        pApi.onMediaUiSseEvent({ action: "hover-enter", source: "tabbar", anchorRightPx: 148 });
        flushPendingTimers();
        assert(!pCard.classList.contains("open"), "In click mode, hover-enter MUST NOT open player-card");
        pApi.onMediaUiSseEvent({ action: "toggle-card", source: "tabbar", anchorRightPx: 148 });
        assert(pCard.classList.contains("open"), "In click mode, toggle-card must open player-card");
        pApi.onMediaUiSseEvent({ action: "hover-leave", source: "tabbar" });
        flushPendingTimers();
        assert(pCard.classList.contains("open"), "In click mode, hover-leave must NOT close pinned player-card");
        pApi.onMediaUiSseEvent({ action: "toggle-card", source: "tabbar", anchorRightPx: 148 });
        assert(!pCard.classList.contains("open"), "Second toggle-card in click mode must close player-card");

        // Anti-jitter progress anchor guard
        assert.strictEqual(pApi.shouldSnapProgressAnchor(10.5, 10.0, true, false), false, "Drift < 1.2s in same playing track must NOT jitter anchor");
        assert.strictEqual(pApi.shouldSnapProgressAnchor(12.0, 10.0, true, false), true, "Drift >= 1.2s in same playing track must resync anchor");
        assert.strictEqual(pApi.shouldSnapProgressAnchor(25.0, 10.0, true, true), false, "Seek lock must suppress stale incoming position");
        assert.strictEqual(pApi.shouldSnapProgressAnchor(10.1, 10.0, false, false), true, "Track/status change must snap immediately");

        // Instrumental break markers (>= 6s intro or inter-line gap)
        const parsedLrc = pApi.parseLrc("[00:08.00]First line\n[00:10.00]Second line\n[00:18.00]After solo");
        const dispList = pApi.buildLyricsDisplayList(parsedLrc);
        assert.strictEqual(dispList.length, 5, "Intro >=6s and gap >=6s must each insert an instrumental break");
        assert.strictEqual(dispList[0].type, "break");
        assert.strictEqual(dispList[0].txt, "• • •");
        assert.strictEqual(dispList[3].type, "break");

        // Placement & auto-fallback (tabbar -> sidebar when topbar hidden)
        exSandbox.window.__agyShowTopTabBar = true;
        exSandbox.window.dispatchEvent(new exSandbox.window.CustomEvent("agy-extras-pref", { detail: { playerPosition: "tabbar", showPlayer: true } }));
        assert.strictEqual(pApi.resolveEffectivePlayerPlacement(), "tabbar", "Default placement must be tabbar when topbar is visible");
        exSandbox.window.__agyShowTopTabBar = false;
        assert.strictEqual(pApi.resolveEffectivePlayerPlacement(), "sidebar", "Must auto-fallback to sidebar when top tab bar is hidden");
        exSandbox.window.__agyShowTopTabBar = true;
        exSandbox.window.dispatchEvent(new exSandbox.window.CustomEvent("agy-extras-pref", { detail: { playerPosition: "sidebar" } }));
        assert.strictEqual(pApi.resolveEffectivePlayerPlacement(), "sidebar", "Explicit sidebar setting must resolve to sidebar");

        // Fullscreen quick-tune buttons synchronize offset/size/align into exState
        shadowWidgets.get("#fs-off-inc").trigger("click");
        assert.strictEqual(exSandbox.window.__agyGetExtrasState().lyricsOffsetSec, 0.25, "#fs-off-inc must add +0.25s");
        shadowWidgets.get("#fs-off-val").trigger("click");
        assert.strictEqual(exSandbox.window.__agyGetExtrasState().lyricsOffsetSec, 0, "#fs-off-val click must reset offset to 0");
        shadowWidgets.get("#fs-size-inc").trigger("click");
        assert.strictEqual(exSandbox.window.__agyGetExtrasState().lyricsFontSize, 28, "#fs-size-inc must increase font size");
        shadowWidgets.get("#fs-align-toggle").trigger("click");
        assert.strictEqual(exSandbox.window.__agyGetExtrasState().lyricsAlign, "left", "#fs-align-toggle must flip alignment");

        const extrasSrc30 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/playerWidget.js"), "utf8");
        assert(!extrasSrc30.includes("alignTopPlayerBar"), "Redesigned playerWidget must not use legacy top center bar");
        assert(extrasSrc30.includes("#agy-sidebar-player") && extrasSrc30.includes("#agy-composer-lyrics"), "Redesigned playerWidget must provide sidebar player and composer subtitle strip");
        assert(!extrasSrc30.includes('id="c-app"') && !extrasSrc30.includes('id="c-sessions"'), "#player-card must remove #c-app badge and #c-sessions chips");
        assert(extrasSrc30.includes('id="c-vol-btn"') && extrasSrc30.includes('id="c-vol-pop"'), "#player-card must expose Yandex-style hidden volume popover #c-vol-btn / #c-vol-pop");
        assert(extrasSrc30.includes('id="fs-vol-btn"') && extrasSrc30.includes('id="fs-vol-pop"') && !extrasSrc30.includes('id="fs-vol-wrap"'), "#fs-modal must move volume button onto controls-row and remove always-visible #fs-vol-wrap");
        assert(extrasSrc30.includes('id="tb-vol-pop"') && extrasSrc30.includes("vol-vtrack"), "playerWidget must provide vertical pill #tb-vol-pop for tabbar");
        assert(extrasSrc30.includes(".controls-main") && extrasSrc30.includes("grid-template-columns: 1fr auto 1fr") && extrasSrc30.includes("justify-self: end"), ".controls-row must center playback controls and align volume button to right edge");
        assert(extrasSrc30.includes("border-radius: calc(var(--rad, 10px) * 1.8)") && extrasSrc30.includes("border-radius: calc(var(--rad-sm, 7px) * 0.6)"), "Volume popover and rail must obey theme rounding tokens");
        assert(extrasSrc30.includes('id="agy-side-pl-prev"'), "Sidebar mini-player must include previous-track button #agy-side-pl-prev");
        const shellCssVol = fs.readFileSync(path.join(ROOT, "customization/agy/shell/shell.css"), "utf8");
        assert(shellCssVol.includes("border-radius: calc(var(--agy-radius, 10px) * 1.8)") && shellCssVol.includes("border-radius: calc(var(--agy-radius-sm, 7px) * 0.6)"), "Tabbar/Picker volume popover in shell.css must obey --agy-radius tokens");

        // Regression: Yandex-Music vertical pill volume popovers (Card hover/click/Escape/close, Fullscreen, Tabbar cross-view)
        {
            exSandbox.window.dispatchEvent(new exSandbox.window.CustomEvent("agy-extras-pref", { detail: { playerOpenMode: "click", playerPosition: "tabbar", showPlayer: true } }));
            const vAnchor = shadowWidgets.get("#c-vol-anchor");
            const vBtn = shadowWidgets.get("#c-vol-btn");
            const vPop = shadowWidgets.get("#c-vol-pop");
            const vTrack = shadowWidgets.get("#c-vol-track");
            const vFill = shadowWidgets.get("#c-vol-fill");
            pApi.onMediaUiSseEvent({ action: "toggle-card", source: "tabbar", anchorRightPx: 148 });
            assert(pCard.classList.contains("open"), "Card must open in click mode");
            assert(!vPop.classList.contains("open"), "Volume popover must start closed");
            vBtn.click();
            assert(vPop.classList.contains("open"), "Clicking #c-vol-btn when closed must open volume popover");
            for (const fn of winListeners.get("keydown") || []) fn({ key: "Escape" });
            assert(!vPop.classList.contains("open"), "Escape must close open volume popover");
            vAnchor.trigger("mouseenter");
            assert(vPop.classList.contains("open"), "Hovering #c-vol-anchor must open vertical volume popover");
            vBtn.click();
            assert.strictEqual(pApi.getState().muted, true, "Clicking #c-vol-btn while open must toggle mute");
            assert.strictEqual(vFill.style.height, "100%", "Vertical volume bar must keep fixed 100% height for GPU scaling");
            assert.strictEqual(vFill.style.transform, "scaleY(0)", "Muted vertical volume bar must scaleY(0)");
            vBtn.click();
            assert.strictEqual(pApi.getState().muted, false, "Re-clicking #c-vol-btn while open must unmute");
            vTrack.getBoundingClientRect = () => ({ top: 10, bottom: 110, height: 100 });
            vTrack.trigger("mousedown", { clientY: 40 });
            for (const fn of winListeners.get("mouseup") || []) fn({});
            assert.strictEqual(pApi.getState().volume, 70, "Vertical track drag/click at 70% from bottom must set volume=70");
            assert.strictEqual(vFill.style.height, "100%", "Vertical volume bar height must remain fixed at 100%");
            assert.strictEqual(vFill.style.transform, "scaleY(0.7)", "Vertical volume fill must scaleY(0.7)");
            vAnchor.trigger("mouseleave");
            flushPendingTimers();
            assert(!vPop.classList.contains("open"), "Mouseleave on #c-vol-anchor must close vertical volume popover");
            vAnchor.trigger("mouseenter");
            assert(vPop.classList.contains("open"), "Re-hovering #c-vol-anchor must re-open volume popover");
            pApi.onMediaUiSseEvent({ action: "close-card", source: "tabbar" });
            assert(!vPop.classList.contains("open"), "Closing player-card must close volume popover");

            // Fullscreen modal inline volume button hover & Escape close
            const fsAnchor = shadowWidgets.get("#fs-vol-anchor");
            const fsPop = shadowWidgets.get("#fs-vol-pop");
            const fsModal = shadowWidgets.get("#fs-modal");
            fsModal.classList.add("open");
            fsAnchor.trigger("mouseenter");
            assert(fsPop.classList.contains("open"), "Hovering #fs-vol-anchor must open fullscreen vertical volume popover");
            for (const fn of winListeners.get("keydown") || []) fn({ key: "Escape" });
            assert(!fsPop.classList.contains("open") && fsModal.classList.contains("open"), "First Escape must close #fs-vol-pop before closing #fs-modal");
            for (const fn of winListeners.get("keydown") || []) fn({ key: "Escape" });
            assert(!fsModal.classList.contains("open"), "Second Escape must close #fs-modal");

            // Tabbar cross-view vertical volume popover
            const tbPop = shadowWidgets.get("#tb-vol-pop");
            exSandbox.window.__agyShowTopTabBar = true;
            pApi.onMediaUiSseEvent({ action: "vol-hover-enter", source: "tabbar", anchorCenterX: 1050, viewportWidth: 1280 });
            assert(tbPop.classList.contains("open"), "vol-hover-enter SSE from tabbar must open #tb-vol-pop");
            assert.strictEqual(tbPop.style.left, "1033px", "#tb-vol-pop must horizontally center on anchorCenterX");
            pApi.onMediaUiSseEvent({ action: "vol-hover-leave", source: "tabbar" });
            flushPendingTimers();
            assert(!tbPop.classList.contains("open"), "vol-hover-leave SSE must close #tb-vol-pop after grace timer");
            pApi.onMediaUiSseEvent({ action: "vol-hover-enter", source: "tabbar", anchorCenterX: 1050, viewportWidth: 1280 });
            for (const fn of winListeners.get("keydown") || []) fn({ key: "Escape" });
            assert(!tbPop.classList.contains("open"), "Escape must close #tb-vol-pop");

            // Tooltip layer handles #agy-sidebar-player child buttons, #agy-composer-lyrics, and cross-view __agyHandleTabTooltip
            // Meanwhile compact sidebar player trigger (#agy-side-pl-info) must NOT carry redundant track/player tooltip
            const tipElMock = shadowAppended.find((n) => n && n.getAttribute && n.getAttribute("role") === "tooltip");
            assert(tipElMock, "playerWidget must mount role=tooltip element in shadowRoot");
            exSandbox.window.dispatchEvent(new exSandbox.window.CustomEvent("agy-extras-pref", {
                detail: { playerPosition: "sidebar", playerOpenMode: "hover" },
            }));
            pApi.applyIncomingMediaStatus({ title: "Track", artist: "Artist", status: "Playing", pos: 1, dur: 60 });
            const mountedSidePl = allDomEls.find((x) => x.id === "agy-sidebar-player");
            const mountedSideInfo = allDomEls.find((x) => x.id === "agy-side-pl-info");
            if (mountedSideInfo) {
                assert(!mountedSideInfo.hasAttribute("data-agy-tip") && !mountedSideInfo.hasAttribute("title"),
                    "Sidebar player trigger #agy-side-pl-info must not set redundant tooltip");
            }
            const sidePlRoot = mountedSidePl || fakeMkEl("div", "agy-sidebar-player");
            const sidePlBtn = fakeMkEl("button", "agy-side-pl-play");
            sidePlBtn.setAttribute("data-agy-tip", "Pause track");
            sidePlRoot.appendChild(sidePlBtn);
            for (const fn of docListeners.get("pointerover") || []) fn({ target: sidePlBtn });
            flushPendingTimers();
            assert.strictEqual(tipElMock.textContent, "Pause track", "Document tooltip listener must handle #agy-sidebar-player child buttons");
            assert.strictEqual(tipElMock.style.opacity, "1");
            for (const fn of docListeners.get("pointerout") || []) fn({ target: sidePlBtn, relatedTarget: null });
            assert.strictEqual(tipElMock.style.opacity, "0");
            exSandbox.window.dispatchEvent(new exSandbox.window.CustomEvent("agy-extras-pref", {
                detail: { playerPosition: "tabbar", playerOpenMode: "click" },
            }));

            exSandbox.window.__agyHandleTabTooltip({ show: true, text: "Work Account — Working", anchorCenterX: 320 });
            assert.strictEqual(tipElMock.textContent, "Work Account — Working");
            assert.strictEqual(tipElMock.style.opacity, "1");
            exSandbox.window.__agyHandleTabTooltip({ show: false });
            assert.strictEqual(tipElMock.style.opacity, "0");

            // Composer EQ dense wave + unified #agy-composer-media-stage overlay/above + font customization
            composerMock.getBoundingClientRect = () => ({ top: 600, left: 300, right: 1000, bottom: 720, width: 700, height: 120 });
            exSandbox.window.dispatchEvent(new exSandbox.window.CustomEvent("agy-extras-pref", {
                detail: {
                    lyricsBarMode: "composer",
                    eqPosition: "composer",
                    composerEqSize: "large",
                    composerLyricsFontSize: 18,
                    composerLyricsFont: "'JetBrains Mono', monospace",
                },
            }));
            pApi.applyIncomingMediaStatus({ title: "Track", artist: "Artist", status: "Playing", pos: 1, dur: 60 });
            const compStage = allDomEls.find((x) => x.id === "agy-composer-media-stage");
            const compEq = allDomEls.find((x) => x.id === "agy-composer-eq");
            const compLy = allDomEls.find((x) => x.id === "agy-composer-lyrics");
            assert(compStage, "#agy-composer-media-stage wrapper must mount above .surface-composer");
            assert.strictEqual(compStage.getAttribute("data-ly-pos"), "overlay", "Default composerLyricsPlacement must overlay lyrics directly on beat wave");
            assert(compEq && compEq.parentElement === compStage, "Composer EQ must mount inside #agy-composer-media-stage");
            assert.strictEqual(compEq.getAttribute("data-size"), "large", "composerEqSize='large' must set data-size='large'");
            assert(compEq.children.length >= 100, `Dense adaptive composer EQ at ~680px must render >=100 bars without wide sparse gaps, got ${compEq.children.length}`);
            assert(compLy && compLy.parentElement === compStage, "Composer lyrics must mount inside unified #agy-composer-media-stage");
            assert(compLy.classList.contains("with-eq"), "Composer lyrics must apply unified .with-eq class");
            assert.strictEqual(compLy.style.fontSize, "18px", "composerLyricsFontSize must style #agy-composer-lyrics");
            assert.strictEqual(compLy.style.fontFamily, "'JetBrains Mono', monospace", "composerLyricsFont must style #agy-composer-lyrics");
            assert(!compLy.hasAttribute("title") && compLy.getAttribute("data-agy-tip"), "#agy-composer-lyrics must use data-agy-tip instead of title");

            exSandbox.window.dispatchEvent(new exSandbox.window.CustomEvent("agy-extras-pref", {
                detail: { composerLyricsPlacement: "above" },
            }));
            assert.strictEqual(compStage.getAttribute("data-ly-pos"), "above", "composerLyricsPlacement='above' must switch stage layout above beat wave");

            // Motion & GPU compositor regression: progress scaleX + thumb translate3d + .closing exits + rapid track swap reset
            exSandbox.window.dispatchEvent(new exSandbox.window.CustomEvent("agy-extras-pref", {
                detail: { playerOpenMode: "click", playerPosition: "tabbar", showPlayer: true, lyricsBarMode: "composer" },
            }));
            const cProgEl = shadowWidgets.get("#c-prog");
            const cThumbEl = shadowWidgets.get("#c-prog-thumb-wrap");
            const cTitleEl = shadowWidgets.get("#c-title");
            const fsProgEl = shadowWidgets.get("#fs-prog");
            const fsModal30 = shadowWidgets.get("#fs-modal");
            const cVolPop30 = shadowWidgets.get("#c-vol-pop");
            pApi.applyIncomingMediaStatus({ status: "Paused", title: "Track One", artist: "Artist A", dur: 100, pos: 25, canSeek: true });
            pApi.onMediaUiSseEvent({ action: "toggle-card", source: "tabbar", anchorRightPx: 148 });
            assert.strictEqual(cProgEl.style.transform, "scaleX(0.25)", "Card progress fill must use GPU scaleX transform");
            assert.strictEqual(cThumbEl.style.transform, "translate3d(25.00%, 0, 0)", "Card progress thumb track must move via translate3d");
            assert.strictEqual(cProgEl.style.width || "", "", "Progress fill must NOT mutate layout width");

            // Rapid Next track swap must mark .agy-media-swap without leaving stale width mutations
            pApi.applyIncomingMediaStatus({ status: "Paused", title: "Track Two", artist: "Artist B", dur: 200, pos: 50, canSeek: true });
            pApi.applyIncomingMediaStatus({ status: "Paused", title: "Track Three", artist: "Artist C", dur: 200, pos: 100, canSeek: true });
            pApi.updateProgressUi("card");
            assert(cTitleEl.classList.contains("agy-media-swap"), "Track metadata swap must trigger .agy-media-swap compositor transition");
            assert.strictEqual(cProgEl.style.transform, "scaleX(0.5)", "Updated progress must update scaleX directly");

            // Closing player-card & fs-modal must remove .open synchronously while keeping .closing until timer fires
            const vBtn30 = shadowWidgets.get("#c-vol-btn");
            vBtn30.click();
            assert(cVolPop30.classList.contains("open"), "Volume popover opens");
            pApi.setVolPopOpen(false);
            assert(!cVolPop30.classList.contains("open") && cVolPop30.classList.contains("closing"), "Closing volume popover must hold .closing synchronously");
            pApi.onMediaUiSseEvent({ action: "close-card", source: "tabbar" });
            assert(!pCard.classList.contains("open") && pCard.classList.contains("closing"), "Closing player-card must remove .open synchronously and hold .closing during exit fade");
            pApi.onMediaUiSseEvent({ action: "open-fullscreen" });
            assert(fsModal30.classList.contains("open") && !fsModal30.classList.contains("closing"), "Opening fullscreen karaoke opens cleanly");
            for (const fn of winListeners.get("keydown") || []) fn({ key: "Escape" });
            assert(!fsModal30.classList.contains("open") && fsModal30.classList.contains("closing"), "Closing fullscreen modal must clear .open synchronously and transition .closing");
            flushPendingTimers();
            assert(!cVolPop30.classList.contains("closing") && !pCard.classList.contains("closing") && !fsModal30.classList.contains("closing"), "Exit timers must clear all .closing classes");

            // Reduce-motion bypass: closing must NOT hold .closing class when data-agy-reduce-motion='1'
            docElMock.setAttribute("data-agy-reduce-motion", "1");
            pApi.onMediaUiSseEvent({ action: "open-card", source: "tabbar" });
            pApi.onMediaUiSseEvent({ action: "close-card", source: "tabbar" });
            assert(!pCard.classList.contains("open") && !pCard.classList.contains("closing"), "data-agy-reduce-motion='1' must bypass .closing exit timer synchronously");
            docElMock.setAttribute("data-agy-reduce-motion", "0");
            assert(fsProgEl, "#fs-prog present");
        }
        }

        // Redesigned Widgets settings HTML & TabBar integration assertions
        {
            const modalHtml = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/views/settingsModal.html"), "utf8");
            assert(!modalHtml.includes('id="r-w-vol"'), "Duplicate player volume slider #r-w-vol must be removed from Widgets tab");
            assert(modalHtml.includes('id="seg-w-ppos"') && modalHtml.includes('id="sw-w-hide-idle"') && modalHtml.includes('id="seg-w-lyricsmode"'), "Widgets tab must expose position, hide-when-idle, and 3-mode lyrics controls");
            const tabbarEnabledHtml = shell.renderTabBarHtml(12345, "t_on", {
                readAppearanceConfig: mediaScanner.readAppearanceConfig,
                readExtrasConfigSync: extrasMod.readExtrasConfigSync,
                getAccountsSnapshot: accountsStore.getAccountsSnapshot,
                isMediaEnabled: () => true,
            });
            const tabbarDisabledHtml = shell.renderTabBarHtml(12345, "t_off", {
                readAppearanceConfig: mediaScanner.readAppearanceConfig,
                readExtrasConfigSync: extrasMod.readExtrasConfigSync,
                getAccountsSnapshot: accountsStore.getAccountsSnapshot,
                isMediaEnabled: () => false,
            });
            assert(tabbarEnabledHtml.includes('"mediaEnabled":true') && tabbarEnabledHtml.includes('id="tb-player"'), "TabBar must embed mediaEnabled=true and #tb-player slot when media plugin is enabled");
            assert(tabbarDisabledHtml.includes('"mediaEnabled":false'), "TabBar must embed mediaEnabled=false when media plugin is disabled");
        }

        // Disk cover_cache/ (magic bytes, hi-res upgrade, TTL expiration, pruning)
        {
            const tmpCoverDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-cover-cache-test-"));
            try {
                mediaTest.setCoverCacheDirForTest(tmpCoverDir);
                mediaTest.coverCache.clear();
                const fakePng = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(128, 0x41)]);
                const fakeJpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(160, 0x42)]);
                const hash = mediaTest.makeCoverHash("Artist", "Track");
                assert.strictEqual(mediaTest.writeDiskCover(hash, Buffer.from("not-an-image-payload-01234567890123456789012345678901234567890123456789"), "image/png", true), false, "Non-image buffer must be rejected by cover_cache");
                assert.strictEqual(mediaTest.writeDiskCover(hash, fakePng, "image/png", false), true, "Valid lo-res PNG must write to cover_cache");
                assert.strictEqual(mediaTest.readDiskCover(hash)?.hires, false);
                assert.strictEqual(mediaTest.writeDiskCover(hash, fakeJpg, "image/jpeg", true), true, "Hi-res upgrade must replace lo-res variant on disk");
                const loaded = mediaMod.getCoverByHash(hash);
                assert(loaded && loaded.hires === true && loaded.mime === "image/jpeg", "getCoverByHash must hydrate RAM from disk cover_cache");
                assert.strictEqual(mediaTest.readDiskCover(hash, Date.now() + mediaTest.COVER_CACHE_TTL_MS + 1000), null, "Expired cover must be evicted by TTL");
            } finally {
                mediaTest.setCoverCacheDirForTest("");
                mediaTest.coverCache.clear();
                fs.rmSync(tmpCoverDir, { recursive: true, force: true });
            }
        }

        // MediaDaemon backoff & setVolume coalescing + mediaPlugin POST /media/ui & adaptive poller
        {
            const dInst = new mediaTest.MediaDaemon();
            const d1 = dInst._scheduleRestartBackoff(1000);
            const d2 = dInst._scheduleRestartBackoff(2000);
            const d3 = dInst._scheduleRestartBackoff(4000);
            const d4 = dInst._scheduleRestartBackoff(9000);
            assert.deepStrictEqual([d1, d2, d3, d4], mediaTest.DAEMON_RESTART_BACKOFF_MS, "MediaDaemon restart backoff must follow 1s -> 2s -> 5s -> 15s progression");

            const sentVols = [];
            let releaseFirst;
            const firstGate = new Promise((res) => { releaseFirst = res; });
            dInst._sendVolumeNow = async (opts) => {
                sentVols.push(opts.volume);
                if (sentVols.length === 1) await firstGate;
                return { ok: true, volume: opts.volume, muted: false, volumeScope: "app" };
            };
            const p1 = dInst.setVolume({ volume: 20 });
            const p2 = dInst.setVolume({ volume: 40 });
            const p3 = dInst.setVolume({ volume: 65 });
            const p4 = dInst.setVolume({ volume: 80 });
            releaseFirst();
            const [r1, r2, r3, r4] = await Promise.all([p1, p2, p3, p4]);
            assert.deepStrictEqual(sentVols, [20, 80], "setVolume must coalesce intermediate drag updates and send only the latest value");
            assert.strictEqual(r1.volume, 80, "Settled batch returns latest volume so callers never broadcast stale volume");
            assert.strictEqual(r2.volume, 80);
            assert.strictEqual(r3.volume, 80);
            assert.strictEqual(r4.volume, 80);

            // POST /media/ui route validation & SSE broadcast
            const uiBroadcasts = [];
            const invokeMediaUi = (method, bodyObj = null) => new Promise((resolve) => {
                const req = new EventEmitter();
                req.method = method;
                req.headers = { host: "127.0.0.1:12345", "content-type": "application/json", "x-agy-token": tok };
                req.destroy = () => {};
                const res = {
                    status: 0, headersSent: false, writableEnded: false, destroyed: false, body: "",
                    writeHead(code) { this.status = code; this.headersSent = true; },
                    end(chunk = "") { this.body += String(chunk); this.writableEnded = true; resolve(this); },
                };
                mediaPlugin.handleMediaRequest({
                    reqUrl: new URL("http://127.0.0.1:12345/media/ui"),
                    req,
                    res,
                    broadcastSseEvent: (evName, payload) => uiBroadcasts.push({ evName, payload }),
                });
                if (bodyObj !== null) {
                    req.emit("data", Buffer.from(JSON.stringify(bodyObj)));
                    req.emit("end");
                }
            });
            assert.strictEqual((await invokeMediaUi("GET")).status, 405, "GET /media/ui must return 405");
            assert.strictEqual((await invokeMediaUi("POST", { action: "evil_cmd" })).status, 400, "Unknown action on /media/ui must return 400");
            const okUi = await invokeMediaUi("POST", { action: "toggle-card", source: "tabbar", anchorRightPx: 152 });
            assert.strictEqual(okUi.status, 200);
            assert.strictEqual(uiBroadcasts.length, 1);
            assert.strictEqual(uiBroadcasts[0].evName, "media-ui");
            assert.strictEqual(uiBroadcasts[0].payload.anchorRightPx, 152);
            const okVolUi = await invokeMediaUi("POST", { action: "vol-hover-enter", source: "tabbar", anchorCenterX: 1080, viewportWidth: 1280 });
            assert.strictEqual(okVolUi.status, 200);
            assert.strictEqual(uiBroadcasts[1].payload.action, "vol-hover-enter");
            assert.strictEqual(uiBroadcasts[1].payload.anchorCenterX, 1080);
            assert.strictEqual(uiBroadcasts[1].payload.viewportWidth, 1280);
            const tabbarSrcVol = fs.readFileSync(path.join(ROOT, "customization/agy/shell/tabbar.js"), "utf8");
            const pickerSrcVol = fs.readFileSync(path.join(ROOT, "customization/agy/shell/picker.js"), "utf8");
            assert(tabbarSrcVol.includes("sendTbVolUi") && tabbarSrcVol.includes("vol-hover-enter") && tabbarSrcVol.includes("setTbTip(volBtn, \"\")"), "tabbar.js must trigger cross-view volume popover on hover without colliding tooltip");
            assert(pickerSrcVol.includes("picker-tb-vol-pop") && pickerSrcVol.includes("vol-hover-enter"), "picker.js must render vertical #picker-tb-vol-pop when tabbar volume is hovered");

            // Adaptive poll intervals
            assert.strictEqual(mediaPlugin._test.getNextPollDelayMs({ title: "A", status: "Playing" }), mediaPlugin._test.POLL_INTERVAL_PLAYING_MS);
            assert.strictEqual(mediaPlugin._test.getNextPollDelayMs({ title: "A", status: "Paused" }), mediaPlugin._test.POLL_INTERVAL_PAUSED_MS);
            assert.strictEqual(mediaPlugin._test.getNextPollDelayMs({}), mediaPlugin._test.POLL_INTERVAL_IDLE_MS);
            assert.strictEqual(mediaPlugin._test.shouldRunMediaPoller(), false, "Poller must stay idle when 0 SSE clients are connected");
        }

        // Cover art parallel Deezer+iTunes fallback + cooldown + instant media:cover-upgraded SSE push
        {
            const tmpCoverUpdDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-cover-upgrade-test-"));
            try {
                mediaTest.setCoverCacheDirForTest(tmpCoverUpdDir);
                mediaTest.coverCache.clear();
                mediaTest.coverRetryAfter.clear();
                const hash = mediaTest.makeCoverHash("Indie Artist", "HiRes Song");
                const loPng = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 0x11)]);
                const hrJpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(6000, 0x22)]);
                assert.strictEqual(mediaTest.writeDiskCover(hash, loPng, "image/png", false), true);

                let itunesCalled = false;
                let downloadedUrl = "";
                let upgradedEventCount = 0;
                const unsubUpd = bootstrap.on("media:cover-upgraded", (ev) => {
                    if (ev?.coverHash === hash) upgradedEventCount++;
                });
                try {
                    const ok = await mediaTest.fetchHiResCoverAsync(hash, "Indie Artist", "HiRes Song", {
                        ignoreCooldown: true,
                        getJson: async (url) => {
                            if (url.includes("api.deezer.com")) return null; // Simulate Deezer timeout / proxy failure
                            if (url.includes("itunes.apple.com")) {
                                itunesCalled = true;
                                return { results: [{ trackName: "HiRes Song", artistName: "Indie Artist", artworkUrl100: "https://is1-ssl.mzstatic.com/image/thumb/x/100x100bb.jpg" }] };
                            }
                            return null;
                        },
                        getBuffer: async (url) => {
                            downloadedUrl = url;
                            return { buf: hrJpg, mime: "image/jpeg" };
                        },
                    });
                    assert.strictEqual(ok, true, "fetchHiResCoverAsync must upgrade via iTunes even when Deezer fails");
                    assert.strictEqual(itunesCalled, true, "Deezer failure must NOT skip iTunes fallback");
                    assert(downloadedUrl.includes("1000x1000bb"), "iTunes artwork must upgrade URL to 1000x1000bb");
                    assert.strictEqual(upgradedEventCount, 1, "Successful upgrade must emit media:cover-upgraded");
                    const onDisk = mediaTest.readDiskCover(hash);
                    assert(onDisk && onDisk.hires === true, "Disk cover_cache must replace .lo.* with .hr.*");
                } finally {
                    unsubUpd();
                }

                // Cooldown prevents hammering on immediate retry after total failure
                const missHash = mediaTest.makeCoverHash("Unknown", "Offline Track");
                const failOk = await mediaTest.fetchHiResCoverAsync(missHash, "Unknown", "Offline Track", {
                    getJson: async () => null,
                    getBuffer: async () => null,
                });
                assert.strictEqual(failOk, false);
                assert(mediaTest.coverRetryAfter.get(missHash) > Date.now(), "Failed upgrade must record retry cooldown");
                let secondCallCount = 0;
                const throttledOk = await mediaTest.fetchHiResCoverAsync(missHash, "Unknown", "Offline Track", {
                    getJson: async () => { secondCallCount++; return null; },
                    getBuffer: async () => null,
                });
                assert.strictEqual(throttledOk, false);
                assert.strictEqual(secondCallCount, 0, "Immediate repeat inside cooldown window must skip external API calls");

                // mediaPlugin.handleCoverUpgraded must reset lastStatus.ts and push SSE media with coverRev='hr'
                const broadcasts = [];
                const origBroadcast = bootstrap.broadcastSseEvent;
                bootstrap.broadcastSseEvent = (ev, data) => broadcasts.push({ ev, data });
                try {
                    const fakeDaemon = { lastStatus: { ts: Date.now(), data: { title: "HiRes Song", artist: "Indie Artist", status: "Playing", coverKey: hash, coverRev: "lo", pos: 12 } } };
                    mediaPlugin._test.setLastStatusDataForTest(fakeDaemon.lastStatus.data);
                    mediaPlugin._test.handleCoverUpgraded(hash, { daemon: fakeDaemon, skipRefresh: true });
                    assert.strictEqual(fakeDaemon.lastStatus.ts, 0, "handleCoverUpgraded must invalidate daemon lastStatus.ts");
                    const mediaEv = broadcasts.find((b) => b.ev === "media");
                    assert(mediaEv, "handleCoverUpgraded must immediately broadcast SSE event: media");
                    assert.strictEqual(mediaEv.data.coverKey, hash);
                    assert.strictEqual(mediaEv.data.coverRev, "hr", "SSE push after cover upgrade must carry coverRev='hr'");
                } finally {
                    bootstrap.broadcastSseEvent = origBroadcast;
                }
            } finally {
                mediaTest.setCoverCacheDirForTest("");
                mediaTest.coverCache.clear();
                mediaTest.coverRetryAfter.clear();
                fs.rmSync(tmpCoverUpdDir, { recursive: true, force: true });
            }
        }

        // Agent Pulse + EQ coordination check in contextAndSidebar.js
        {
            const ctxSrc = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/contextAndSidebar.js"), "utf8");
            assert(ctxSrc.includes("#agy-composer-eq.active.agent-busy"), "EQ must dim gracefully when Agent Pulse is active");
            assert(ctxSrc.includes('eqEl.classList.toggle("agent-busy", eqBusy)'), "applyAgentPulseAttributes must sync agent-busy class on #agy-composer-eq");
        }

        // 5. PowerShell daemon WinRT/Add-Type resilience, HTTP CONNECT proxy routing, and offline fast bail
        assert(mdTest.PS_DAEMON_SCRIPT.includes("$agyWinRtOk") && mdTest.PS_DAEMON_SCRIPT.includes("$agyMediaKeysOk") && mdTest.PS_DAEMON_SCRIPT.includes("$agyAudioVolOk"), "PS daemon must guard WinRT/Add-Type behind availability flags");
        assert(mdTest.PS_DAEMON_SCRIPT.includes("PSTypeName]'AgyAudioVol'"), "PS daemon must verify compiled C# types via PSTypeName");

        {
            const net = require("net");
            const bootstrapMod = require(path.join(ROOT, "customization/agy/core/bootstrap.js"));
            const prevPfSvc = bootstrapMod.getService("proxyForwarding");
            const connectRequests = [];
            const mockProxyServer = net.createServer((sock) => {
                sock.once("data", (buf) => {
                    connectRequests.push(buf.toString("utf8"));
                    sock.end("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n");
                });
            });
            await new Promise((res) => mockProxyServer.listen(0, "127.0.0.1", res));
            try {
                const addr = mockProxyServer.address();
                bootstrapMod.registerService("proxyForwarding", {
                    resolveExternalProxy: async () => ({
                        protocol: "http",
                        host: "127.0.0.1",
                        port: addr.port,
                        username: "user",
                        password: "pass",
                    }),
                });
                const proxiedJson = await mdTest.httpsGetJson("https://api.deezer.com/search?q=test", 1500);
                assert.strictEqual(proxiedJson, null);
                assert.strictEqual(connectRequests.length, 1, "mediaDaemon HTTPS helper must route via configured HTTP CONNECT proxy");
                assert(connectRequests[0].includes("CONNECT api.deezer.com:443"), "CONNECT request must target public upstream host");
                assert(connectRequests[0].includes("Proxy-Authorization: Basic dXNlcjpwYXNz"), "CONNECT request must send Basic Proxy-Authorization header");
            } finally {
                await new Promise((res) => mockProxyServer.close(res));
                bootstrapMod.registerService("proxyForwarding", prevPfSvc || null);
            }
        }

        const offlineStart = Date.now();
        const offlineRes = await mdTest.httpsGetJson("https://nonexistent.invalid/api", 1000);
        assert.strictEqual(offlineRes, null);
        assert(Date.now() - offlineStart < 4000, "Unreachable/offline DNS must fail cleanly without hanging");

        // 6. Wave 1.2: Audio-Reactive Glass (loopback session guard, PCM16 Linux spectrum, FFT scaling, <= 0.45 alpha cap, 2s silence auto-pause)
        console.log("[6/6] Testing Audio-Reactive Glass loopback guard, Linux PCM spectrum & client FFT...");
        {
            const tmPath6 = path.join(ROOT, "customization/agy/services/tabManager.js");
            const tmMod6 = require(tmPath6);
            let displayHandler6 = null;
            const fakeSession6 = {
                setDisplayMediaRequestHandler(fn) {
                    displayHandler6 = fn;
                },
            };
            assert.strictEqual(tmMod6.attachDisplayMediaLoopbackHandler(fakeSession6), true);
            assert.strictEqual(typeof displayHandler6, "function");

            let deniedGuest = false;
            displayHandler6(
                { webContents: { isDestroyed: () => false, hostWebContents: { id: 1 }, getURL: () => "https://youtube.com" }, videoRequested: false },
                (res) => { deniedGuest = res && Object.keys(res).length === 0; }
            );
            assert.strictEqual(deniedGuest, true, "Display media loopback must deny guest/external webContents");
            const tmSrc6 = fs.readFileSync(tmPath6, "utf8");
            const wrSrc6 = fs.readFileSync(path.join(ROOT, "customization/agy/host/windowRegistry.js"), "utf8");
            assert(tmSrc6.includes("https?:\\/\\/127\\.0\\.0\\.1"), "isTrustedAudioCaptureWebContents must accept https://127.0.0.1 account tab URLs");
            assert(tmSrc6.includes("webContents.fromFrame"), "tabManager loopback handler must resolve WebContents via webContents.fromFrame(request.frame)");
            assert(wrSrc6.includes("attachSingleWindowLoopbackHandler") && wrSrc6.includes("fromFrame"), "windowRegistry must attach loopback handler with webContents.fromFrame for single-window mode");

            // Regression: real Electron request only has request.frame (no request.webContents), resolved via webContents.fromFrame()
            {
                const fakeScreenSrc = { id: "screen:0:0", name: "Entire Screen" };
                const fakeTrustedWc = { isDestroyed: () => false, hostWebContents: null, getURL: () => "https://127.0.0.1:54321/" };
                const fakeUntrustedWc = { isDestroyed: () => false, hostWebContents: { id: 1 }, getURL: () => "https://127.0.0.1:54321/" };
                const fakeFrameTrusted = { url: "https://127.0.0.1:54321/" };
                const fakeFrameUntrusted = { url: "https://youtube.com/" };
                let pickerHandler = null;
                const fakePickerSes = { setDisplayMediaRequestHandler(fn) { pickerHandler = fn; } };
                const prevTmElectron = tmMod6.setHostDeps;
                const fakePickerWc = { isDestroyed: () => false, hostWebContents: null, getURL: () => "http://127.0.0.1:12345/shell/picker" };
                // Test attachDisplayMediaLoopbackHandler via setHostDeps with fake webContents.fromFrame & desktopCapturer
                prevTmElectron({
                    electron: {
                        desktopCapturer: { getSources: async () => [fakeScreenSrc] },
                        webContents: { fromFrame: (f) => (f === fakeFrameTrusted ? fakeTrustedWc : (f === fakeFrameUntrusted ? fakeUntrustedWc : null)) },
                    },
                    utils: { isSingleHubWebContents: (w) => w === fakeTrustedWc },
                });
                try {
                    assert.strictEqual(tmMod6.attachDisplayMediaLoopbackHandler(fakePickerSes), true);
                    let trustedRes = null;
                    await new Promise((res) => {
                        pickerHandler({ frame: fakeFrameTrusted, videoRequested: true }, (out) => { trustedRes = out; res(); });
                    });
                    assert.deepStrictEqual(trustedRes, { video: fakeScreenSrc, audio: "loopback" }, "Trusted https://127.0.0.1 frame resolved via webContents.fromFrame must receive screen + loopback audio");
                    let untrustedRes = null;
                    await new Promise((res) => {
                        pickerHandler({ frame: fakeFrameUntrusted, videoRequested: true }, (out) => { untrustedRes = out; res(); });
                    });
                    assert.deepStrictEqual(untrustedRes, {}, "Untrusted frame resolved via webContents.fromFrame must be denied");
                    // Also check trusted https://127.0.0.1 check directly via isTrustedAudioCaptureWebContents + fromFrame wiring
                    assert.strictEqual(tmMod6.isTrustedAudioCaptureWebContents(fakeUntrustedWc), false);
                    assert.strictEqual(tmMod6.isTrustedAudioCaptureWebContents(fakePickerWc), false);
                } finally {
                    prevTmElectron({
                        electron: {
                            desktopCapturer: null,
                            webContents: null,
                        },
                    });
                }
            }

            // PCM16 Linux spectrum helper test: 120Hz sine vs zero buffer
            const pcmSignal = Buffer.alloc(1024);
            for (let i = 0; i < 512; i++) {
                const sample = Math.round(Math.sin((2 * Math.PI * 120 * i) / 16000) * 20000);
                pcmSignal.writeInt16LE(sample, i * 2);
            }
            const specSig = mdTest.computeSpectrumFromPcm16(pcmSignal, 16, 16000);
            assert.strictEqual(specSig.isSilent, false);
            assert(specSig.bass > 0.1 && specSig.energy > 0.1, "120Hz tone must trigger bass & energy bands");
            const specZero = mdTest.computeSpectrumFromPcm16(Buffer.alloc(1024), 16, 16000);
            assert.strictEqual(specZero.isSilent, true);
            assert.strictEqual(specZero.bass, 0);

            // HTTP /media/spectrum route test
            const bootstrap6 = require(path.join(ROOT, "customization/agy/core/bootstrap.js"));
            const specRes6 = await new Promise((resolve) => {
                const req = { method: "GET", headers: { host: "127.0.0.1:43210" } };
                const res = {
                    status: 0, body: "",
                    writeHead(c) { this.status = c; },
                    end(s = "") { this.body += String(s); resolve(this); },
                };
                const ok = bootstrap6.dispatchHttpRoute(new URL("http://127.0.0.1:43210/media/spectrum"), req, res, { authRole: "tab", authProfile: "default" });
                assert.strictEqual(ok, true);
            });
            assert.strictEqual(specRes6.status, 200);
            assert.strictEqual(JSON.parse(specRes6.body).ok, true);

            // extrasPlugin sanitization for audioSpectrumEnabled, audioBorderPulseEnabled, audioSensitivity
            const exMod6 = require(path.join(ROOT, "customization/agy/plugins/extrasPlugin.js"));
            const exSan6 = exMod6.sanitizeExtrasConfig({
                audioSpectrumEnabled: true,
                audioBorderPulseEnabled: false,
                audioSensitivity: 9.9,
            });
            assert.strictEqual(exSan6.audioSpectrumEnabled, true);
            assert.strictEqual(exSan6.audioBorderPulseEnabled, false);
            assert.strictEqual(exSan6.audioSensitivity, 2.5, "audioSensitivity must clamp <= 2.5");

            // Client VM test: FFT scaleY transforms, alpha cap <= 0.45, silence > 2s auto-pause & owner switching
            const mkCssEl = (id) => {
                const classes = new Set();
                const attrs = {};
                const styleMap = {};
                let srRef = null;
                const node = {
                    id,
                    style: {
                        setProperty: (k, v) => { styleMap[k] = String(v); },
                        getPropertyValue: (k) => styleMap[k] || "",
                        transform: "",
                    },
                    children: [0, 1, 2, 3].map(() => ({ style: { transform: "" } })),
                    classList: {
                        add: (c) => classes.add(c),
                        remove: (c) => classes.delete(c),
                        toggle: (c, f) => (f ? classes.add(c) : classes.delete(c)),
                        contains: (c) => classes.has(c),
                    },
                    getAttribute: (k) => (k in attrs ? attrs[k] : null),
                    setAttribute: (k, v) => { attrs[k] = String(v); },
                    removeAttribute: (k) => { delete attrs[k]; },
                    appendChild() {},
                    append() {},
                    prepend() {},
                    remove() {},
                    insertBefore() {},
                    parentElement: null,
                    nextElementSibling: null,
                    getBoundingClientRect: () => ({ left: 0, top: 0, width: 640, height: 24 }),
                    addEventListener() {},
                    removeEventListener() {},
                    closest: () => null,
                    matches: () => false,
                    querySelectorAll: () => [],
                    querySelector: (s) => (s && srRef && s.startsWith("#") ? srRef.querySelector(s) : null),
                    attachShadow() {
                        srRef = {
                            append() {},
                            appendChild() {},
                            addEventListener() {},
                            removeEventListener() {},
                            querySelectorAll: () => [],
                            querySelector: () => mkCssEl("sh-child"),
                            getElementById: () => mkCssEl("sh-id"),
                        };
                        return srRef;
                    },
                };
                return node;
            };
            const eqMock6 = mkCssEl("agy-composer-eq");
            const compMock6 = mkCssEl("composer-root");
            const sidePlayerMock6 = mkCssEl("agy-sidebar-player");
            const winEvs6 = new Map();
            const docEvs6 = new Map();
            const docRoot6 = {
                getAttribute: () => null,
                setAttribute() {},
                addEventListener() {},
                removeEventListener() {},
                dataset: {},
                style: { setProperty() {}, getPropertyValue: () => "" },
                appendChild() {},
            };
            const doc6 = {
                documentElement: docRoot6,
                head: mkCssEl("head"),
                body: mkCssEl("body"),
                hidden: false,
                visibilityState: "visible",
                getElementById: (id) => (id === "agy-composer-eq" ? eqMock6 : (id === "agy-sidebar-player" ? sidePlayerMock6 : null)),
                querySelectorAll: (s) => (String(s).includes(".surface-composer") ? [compMock6] : []),
                querySelector: () => null,
                createElement: () => mkCssEl("tmp"),
                addEventListener(ev, fn) {
                    if (!docEvs6.has(ev)) docEvs6.set(ev, []);
                    docEvs6.get(ev).push(fn);
                },
                removeEventListener(ev, fn) {
                    const arr = docEvs6.get(ev);
                    if (arr) docEvs6.set(ev, arr.filter((x) => x !== fn));
                },
                dispatchEvent(ev) {
                    for (const fn of [...(docEvs6.get(ev?.type) || [])]) fn(ev);
                },
            };
            let perfNow6 = 1000;
            const win6 = {
                document: doc6,
                AudioContext: class {
                    constructor() { this.state = "running"; }
                    createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
                    createAnalyser() {
                        return {
                            fftSize: 256,
                            frequencyBinCount: 128,
                            getByteFrequencyData(buf) {
                                buf.fill(win6._mockFftVal ?? 200);
                            },
                        };
                    }
                    close() {}
                },
                addEventListener: (t, fn) => {
                    if (!winEvs6.has(t)) winEvs6.set(t, []);
                    winEvs6.get(t).push(fn);
                },
                dispatchEvent: (ev) => {
                    for (const fn of winEvs6.get(ev?.type) || []) fn(ev);
                },
                CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
                innerWidth: 1280, innerHeight: 800,
                __AGY_EXTRAS_BOOT__: { profile: "default", port: 0, apiToken: "", mediaEnabled: true, contextEnabled: true, accountsEnabled: true },
            };
            win6.window = win6;
            const ctxScript6 = exMod6.buildExtrasClientJs("default", 0, "");
            const sb6 = vm.createContext({
                window: win6,
                document: doc6,
                getComputedStyle: () => ({ getPropertyValue: () => "" }),
                performance: { now: () => perfNow6 },
                localStorage: { getItem: () => null, setItem() {} },
                fetch: () => Promise.resolve({ json: () => Promise.resolve({}) }),
                EventSource: function () { return { addEventListener() {}, close() {} }; },
                MutationObserver: function () { return { observe() {}, disconnect() {} }; },
                CustomEvent: win6.CustomEvent,
                setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
                requestAnimationFrame: () => 1, cancelAnimationFrame() {},
                navigator: {
                    mediaDevices: {
                        getDisplayMedia: async () => ({
                            getVideoTracks: () => [],
                            getAudioTracks: () => [{ stop() {} }],
                            getTracks: () => [{ stop() {} }],
                        }),
                    },
                },
                Uint8Array, Float32Array, Math, Number, String, Boolean, Array, Object, Set, Map, JSON, Promise, RegExp, Date, encodeURIComponent,
            });
            sb6.self = win6;
            vm.runInContext(ctxScript6, sb6);
            win6.__agyPlayerApi.applyIncomingMediaStatus({ title: "Track", artist: "Artist", status: "Playing", dur: 120, pos: 5 });

            // Feed loud frequency bytes -> must cap border alpha <= 0.45 and apply live scaleY
            const loudBytes6 = new Uint8Array(128).fill(255);
            const resLoud6 = win6.__agyExtrasApi.processAudioFrameForTest(loudBytes6, { sensitivity: 2.5 });
            assert(resLoud6.borderAlpha <= 0.45, `Audio border alpha (${resLoud6.borderAlpha}) must never exceed 0.45`);
            assert.strictEqual(compMock6.getAttribute("data-agy-audio-pulse"), "1", "Audio pulse attribute must activate during loud playback");
            assert.strictEqual(sidePlayerMock6.getAttribute("data-agy-audio-pulse"), "1", "P1-21: Sidebar player #agy-sidebar-player must also receive data-agy-audio-pulse");
            assert(eqMock6.classList.contains("fft-live"), "#agy-composer-eq must switch to fft-live on FFT data");
            assert(eqMock6.children[0].style.transform.includes("scaleY("), "FFT bars must update compositor scaleY transform");

            // Feed silence > 2000ms -> must auto-pause cleanly
            const silentBytes6 = new Uint8Array(128).fill(0);
            const resSil6 = win6.__agyExtrasApi.processAudioFrameForTest(silentBytes6, { fakeElapsedSilenceMs: 2500 });
            assert.strictEqual(resSil6.autoPaused, true, "Silence > 2s must auto-pause audio capture");
            assert.strictEqual(win6.__agyExtrasApi.getAudioStatus().status, "idle");
            assert.strictEqual(compMock6.getAttribute("data-agy-audio-pulse"), null, "Silence auto-pause must clear border pulse");
            assert.strictEqual(eqMock6.classList.contains("fft-live"), false, "Silence auto-pause must clear fft-live class");
            assert.strictEqual(eqMock6.classList.contains("css-fallback"), false, "Silence auto-pause must NOT fall back to fake CSS wave");

            // Losing capture ownership pauses audio capture cleanly
            win6.dispatchEvent(new win6.CustomEvent("agy-audio-capture-owner", { detail: { allowed: false, owner: "acc_2" } }));
            assert.strictEqual(win6.__agyExtrasApi.getAudioStatus().captureOwnerAllowed, false);
            assert.strictEqual(win6.__agyExtrasApi.getAudioStatus().status, "paused_hidden");

            // mediaPlugin.syncLinuxSpectrumState must not throw ReferenceError under process.platform === "linux"
            const platDesc = Object.getOwnPropertyDescriptor(process, "platform");
            try {
                Object.defineProperty(process, "platform", { value: "linux", configurable: true });
                assert.doesNotThrow(() => {
                    mediaPlugin._test.syncLinuxSpectrumState({ status: "Paused" });
                }, "syncLinuxSpectrumState must use imported readExtrasConfigSync without ReferenceError");
            } finally {
                if (platDesc) Object.defineProperty(process, "platform", platDesc);
            }

            // P1-21: monotonic perf clock silence threshold & document visibilitychange pause/resume
            await new Promise((r) => setTimeout(r, 10));
            win6.__agyPlayerApi.applyIncomingMediaStatus({ title: "Track", artist: "Artist", status: "Playing", dur: 120, pos: 5 });
            perfNow6 = 5000;
            win6._mockFftVal = 200;
            win6.dispatchEvent(new win6.CustomEvent("agy-audio-capture-owner", { detail: { allowed: true } }));
            await new Promise((r) => setTimeout(r, 20));
            assert.strictEqual(win6.__agyExtrasApi.getAudioStatus().status, "loopback_active", "P1-21: Audio loopback capture should become active");
            win6.__agyExtrasApi.runAudioAnalysisTick(5050);
            assert.strictEqual(sidePlayerMock6.getAttribute("data-agy-audio-pulse"), "1", "P1-21: Active audio tick must pulse sidebar player");

            win6._mockFftVal = 0;
            win6.__agyExtrasApi.runAudioAnalysisTick(6500); // 1450ms silent < 2000ms
            assert.strictEqual(win6.__agyExtrasApi.getAudioStatus().status, "loopback_active", "P1-21: Silence < 2000ms must keep capture running");
            win6.__agyExtrasApi.runAudioAnalysisTick(7600); // 2550ms silent > 2000ms
            assert.strictEqual(win6.__agyExtrasApi.getAudioStatus().status, "idle", "P1-21: Silence > 2000ms on monotonic clock must pause to idle");

            win6._mockFftVal = 200;
            win6.__agyExtrasApi.syncAudioReactiveState();
            await new Promise((r) => setTimeout(r, 20));
            assert.strictEqual(win6.__agyExtrasApi.getAudioStatus().status, "loopback_active");
            doc6.hidden = true;
            doc6.visibilityState = "hidden";
            doc6.dispatchEvent({ type: "visibilitychange" });
            assert.strictEqual(win6.__agyExtrasApi.getAudioStatus().status, "paused_hidden", "P1-21: visibilitychange hidden must pause audio capture");
            doc6.hidden = false;
            doc6.visibilityState = "visible";
            doc6.dispatchEvent({ type: "visibilitychange" });
            await new Promise((r) => setTimeout(r, 20));
            assert.strictEqual(win6.__agyExtrasApi.getAudioStatus().status, "loopback_active", "P1-21: visibilitychange visible must auto-resume audio capture");

            // [7/7] Audit regressions: concurrent startSpectrumMonitor mutex + computeSpectrumFromPcm16 cached basis parity
            {
                const mediaDaemonMod = require(path.join(ROOT, "customization/agy/services/mediaDaemon.js"));
                const platDesc7 = Object.getOwnPropertyDescriptor(process, "platform");
                const prevLoad7 = Module._load;
                let specSpawnCount = 0;
                const spawnedProcs = [];
                const spawnedCmds7 = [];
                Module._load = function (req, parent, isMain) {
                    if (req === "child_process") {
                        const realCp = prevLoad7.apply(this, arguments);
                        return {
                            ...realCp,
                            spawn: (cmd, args) => {
                                specSpawnCount++;
                                spawnedCmds7.push({ cmd, args });
                                const proc = new EventEmitter();
                                proc.stdout = new EventEmitter();
                                proc.kill = () => { proc.killed = true; };
                                spawnedProcs.push(proc);
                                return proc;
                            },
                        };
                    }
                    return prevLoad7.apply(this, arguments);
                };
                delete require.cache[require.resolve(path.join(ROOT, "customization/agy/services/mediaDaemon.js"))];
                const { _test: { LinuxMediaDaemon: FreshLinuxMediaDaemon, computeSpectrumFromPcm16: freshSpectrumFn } } = require(path.join(ROOT, "customization/agy/services/mediaDaemon.js"));
                try {
                    Object.defineProperty(process, "platform", { value: "linux", configurable: true });
                    const d = new FreshLinuxMediaDaemon();
                    d._detectSpectrumTool = async () => {
                        await new Promise((r) => setTimeout(r, 15));
                        return "pw-cat";
                    };
                    const [r1, r2] = await Promise.all([d.startSpectrumMonitor(), d.startSpectrumMonitor()]);
                    assert.strictEqual(r1, true);
                    assert.strictEqual(r2, true);
                    assert.strictEqual(specSpawnCount, 1, "Concurrent startSpectrumMonitor calls must spawn ONLY 1 capture process");
                    assert.strictEqual(spawnedCmds7[0]?.cmd, "pw-cat", "P1-01: Linux spectrum monitor must spawn pw-cat");
                    assert(
                        Array.isArray(spawnedCmds7[0]?.args)
                        && spawnedCmds7[0].args.includes("--record")
                        && spawnedCmds7[0].args.includes("--raw")
                        && spawnedCmds7[0].args.includes("-P")
                        && spawnedCmds7[0].args.includes("stream.capture.sink=true")
                        && spawnedCmds7[0].args.includes("--format=s16"),
                        `P1-01: pw-cat args must capture monitor sink in raw s16 PCM (${JSON.stringify(spawnedCmds7[0]?.args)})`
                    );
                    d.stopSpectrumMonitor();
                    assert.strictEqual(spawnedProcs[0].killed, true, "stopSpectrumMonitor must kill active capture process");

                    // Stop while _detectSpectrumTool is still awaiting -> must cancel before spawning
                    const pCancel = d.startSpectrumMonitor();
                    d.stopSpectrumMonitor();
                    const resCancel = await pCancel;
                    assert.strictEqual(resCancel, false, "Cancelled startSpectrumMonitor must return false");
                    assert.strictEqual(specSpawnCount, 1, "Cancelled startSpectrumMonitor must NOT spawn orphan process");

                    // Basis table caching preserves exact numerical DFT spectrum output
                    const pcm = Buffer.alloc(512);
                    for (let i = 0; i < 256; i++) {
                        const s = Math.round(Math.sin((2 * Math.PI * 440 * i) / 16000) * 16000);
                        pcm.writeInt16LE(s, i * 2);
                    }
                    const coldSpec = freshSpectrumFn(pcm, 16, 16000);
                    const warmSpec = freshSpectrumFn(pcm, 16, 16000);
                    assert.deepStrictEqual(warmSpec, coldSpec, "Cached trig basis must produce identical spectrum output");
                    assert(!coldSpec.isSilent && coldSpec.energy > 0);

                    // P1-06: credentialed artUrl, proxy DNS rebinding, https->http downgrade redirect, and file:// system/symlink rejection
                    assert.strictEqual(mediaDaemonMod._test.isSafePublicArtUrl("https://user:pass@e-cdns-images.dzcdn.net/cover.jpg"), false, "P1-06: artUrl with embedded credentials must be rejected");

                    const bs06 = require(path.join(ROOT, "customization/agy/core/bootstrap.js"));
                    const netSec06 = require(path.join(ROOT, "customization/agy/core/netSecurity.js"));
                    const origPf06 = bs06.getService("proxyForwarding");
                    const origResolvePub06 = netSec06.resolvePublicHost;
                    const origTunnel06 = netSec06.requestHttpsBufferViaHttpProxy;
                    const mdPath06 = path.join(ROOT, "customization/agy/services/mediaDaemon.js");
                    let tunnelCalls06 = 0;
                    bs06.registerService("proxyForwarding", {
                        resolveExternalProxy: async () => ({ protocol: "http", host: "127.0.0.1", port: 8888 }),
                    });
                    netSec06.resolvePublicHost = async () => null;
                    netSec06.requestHttpsBufferViaHttpProxy = async () => {
                        tunnelCalls06++;
                        return Buffer.from("89504e470d0a1a0a", "hex");
                    };
                    delete require.cache[mdPath06];
                    try {
                        const mdRebind = require(mdPath06);
                        const blockedArt = await mdRebind._test.httpOrHttpsGetBuffer("https://rebinding.example/cover.png", 1000);
                        assert.strictEqual(blockedArt, null, "P1-06: httpOrHttpsGetBuffer must block private/unresolvable DNS BEFORE proxy tunnel");
                        assert.strictEqual(tunnelCalls06, 0, "P1-06: Proxy tunnel must NOT be invoked when resolvePublicHost returns null");

                        // Test HTTPS -> HTTP redirect downgrade block in proxy AND direct branches
                        let tunnelDowngradeCalls06 = 0;
                        netSec06.resolvePublicHost = async () => ({ address: "93.184.216.34", family: 4 });
                        netSec06.requestHttpsBufferViaHttpProxy = async () => {
                            tunnelDowngradeCalls06++;
                            return { ok: false, redirect: "http://example.com/downgraded.jpg", status: 302 };
                        };
                        const proxyDownBuf = await mdRebind._test.httpOrHttpsGetBuffer("https://example.com/cover.jpg", 1000);
                        assert.strictEqual(proxyDownBuf, null, "P1-06: HTTPS -> HTTP redirect downgrade via proxy must be blocked");
                        assert.strictEqual(tunnelDowngradeCalls06, 1, "P1-06: Proxy redirect downgrade must abort after 1 request");

                        bs06.registerService("proxyForwarding", {
                            resolveExternalProxy: async () => null,
                        });
                        let reqCalls06 = 0;
                        delete require.cache[mdPath06];
                        const origHttps06 = require("https");
                        const origHttpsGet06 = origHttps06.get;
                        origHttps06.get = (_urlOrOpts, _optsOrCb, maybeCb) => {
                            const cb = typeof _optsOrCb === "function" ? _optsOrCb : maybeCb;
                            reqCalls06++;
                            const res = new EventEmitter();
                            res.statusCode = 302;
                            res.headers = { location: "http://example.com/downgraded.jpg" };
                            res.resume = () => {};
                            queueMicrotask(() => { cb(res); res.emit("end"); });
                            return { on() {}, end() {}, destroy() {} };
                        };
                        try {
                            const mdRedir = require(mdPath06);
                            const redirBuf = await mdRedir._test.httpOrHttpsGetBuffer("https://example.com/cover.jpg", 1000);
                            assert.strictEqual(redirBuf, null, "P1-06: HTTPS -> HTTP redirect downgrade must be blocked");
                            assert.strictEqual(reqCalls06, 1, "Redirect downgrade must abort without following HTTP location");
                        } finally {
                            origHttps06.get = origHttpsGet06;
                        }

                        // Test file:// /etc/passwd and symlink rejection
                        const dArt06 = new mdRebind._test.LinuxMediaDaemon();
                        dArt06._loadArtUrlAsync("h_etc_p106", "file:///etc/passwd");
                        assert.strictEqual(mdRebind.getCoverByHash("h_etc_p106"), null, "P1-06: file:///etc/passwd must be rejected");
                        const tmpArt06 = fs.mkdtempSync(path.join(os.tmpdir(), "agy-p106-art-"));
                        try {
                            const targetImg06 = path.join(tmpArt06, "real.png");
                            fs.writeFileSync(targetImg06, Buffer.from("89504e470d0a1a0a", "hex"));
                            const symImg06 = path.join(tmpArt06, "sym.png");
                            let madeSym06 = false;
                            try { fs.symlinkSync(targetImg06, symImg06); madeSym06 = true; } catch {}
                            if (madeSym06) {
                                const fileUrl06 = "file:///" + symImg06.replace(/\\/g, "/");
                                dArt06._loadArtUrlAsync("h_sym_p106", fileUrl06);
                                assert.strictEqual(mdRebind.getCoverByHash("h_sym_p106"), null, "P1-06: symlinked file:// artUrl must be rejected");
                            }
                        } finally {
                            fs.rmSync(tmpArt06, { recursive: true, force: true });
                        }
                    } finally {
                        bs06.registerService("proxyForwarding", origPf06 || null);
                        netSec06.resolvePublicHost = origResolvePub06;
                        netSec06.requestHttpsBufferViaHttpProxy = origTunnel06;
                        delete require.cache[mdPath06];
                    }
                } finally {
                    Module._load = prevLoad7;
                    delete require.cache[require.resolve(path.join(ROOT, "customization/agy/services/mediaDaemon.js"))];
                    if (platDesc7) Object.defineProperty(process, "platform", platDesc7);
                }

                // Audit regression: bindMediaLifecycle deduplicates will-quit & mediaPlugin dispose stops poll broadcast,
                // and playerWidget window blur clears seek drag state
                const mdPathClean = require.resolve(path.join(ROOT, "customization/agy/services/mediaDaemon.js"));
                delete require.cache[mdPathClean];
                const mdClean = require(mdPathClean);
                const mockAppQuit = new EventEmitter();
                mdClean.bindMediaLifecycle(mockAppQuit);
                mdClean.bindMediaLifecycle(mockAppQuit);
                assert.strictEqual(mockAppQuit.listenerCount("will-quit"), 1, "bindMediaLifecycle must bind will-quit only once per app");

                let resolveSlowStatus = null;
                const origGetStDis = realMediaDaemon.getStatus;
                const origBcastDis = bootstrap.broadcastSseEvent;
                const origSseCntDis = bootstrap.getSseClientCount;
                let bcastAfterDispose = 0;
                bootstrap.getSseClientCount = () => 1;
                bootstrap.broadcastSseEvent = (ev) => { if (ev === "media") bcastAfterDispose++; };
                realMediaDaemon.getStatus = () => new Promise((r) => { resolveSlowStatus = () => r({ title: "Race Track", artist: "Artist", status: "Playing", pos: 1, dur: 100 }); });
                try {
                    mediaPlugin._test.syncMediaPoller(true);
                    await new Promise((r) => setTimeout(r, 10));
                    mediaPlugin.dispose();
                    if (resolveSlowStatus) resolveSlowStatus();
                    await new Promise((r) => setTimeout(r, 15));
                    assert.strictEqual(bcastAfterDispose, 0, "mediaPlugin.dispose() during in-flight getStatus must abort SSE media broadcast");
                } finally {
                    realMediaDaemon.getStatus = origGetStDis;
                    bootstrap.broadcastSseEvent = origBcastDis;
                    bootstrap.getSseClientCount = origSseCntDis;
                    pluginHost.initEnabledPlugins(bootstrap);
                    delete require.cache[mdPathClean];
                }

                // playerWidget bindSeekBar window blur cleanup
                const seekWinListeners = new Map();
                const seekWrapCls = new Set();
                const seekTipEl = { id: "c-seek-tip", style: { display: "none", left: "0%" }, textContent: "", classList: { add() {}, remove() {} }, getBoundingClientRect: () => ({ left: 0, width: 100 }), setAttribute() {}, addEventListener() {} };
                const seekWrapHandlers = {};
                const seekWrapEl = {
                    id: "c-seek-wrap", style: {},
                    classList: { add: (c) => seekWrapCls.add(c), remove: (c) => seekWrapCls.delete(c), contains: (c) => seekWrapCls.has(c) },
                    getBoundingClientRect: () => ({ left: 0, width: 100 }),
                    addEventListener: (ev, fn) => { seekWrapHandlers[ev] = fn; },
                };
                const seekCardEl = { matches: () => true, classList: { add() {}, remove() {} } };
                const seekBarEl = { style: {}, getBoundingClientRect: () => ({ left: 0, width: 100 }), classList: { add() {}, remove() {} }, addEventListener() {} };
                const seekMap = new Map([["#c-seek-wrap", seekWrapEl], ["#c-prog-bar", seekBarEl], ["#c-seek-tip", seekTipEl], ["#player-card", seekCardEl]]);
                const seekSh = { querySelector: (s) => seekMap.get(s) || { style: {}, classList: { add() {}, remove() {} }, addEventListener() {}, setAttribute() {} }, getElementById: (id) => seekMap.get("#" + id) || { style: {}, classList: { add() {}, remove() {} }, addEventListener() {} } };
                const seekSandbox = {
                    window: {
                        addEventListener(ev, fn) { if (!seekWinListeners.has(ev)) seekWinListeners.set(ev, []); seekWinListeners.get(ev).push(fn); },
                        removeEventListener(ev, fn) { const a = seekWinListeners.get(ev); if (a) { const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); } },
                    },
                    document: { documentElement: { dataset: {} }, createElement: () => ({ style: {}, classList: { add() {}, remove() {} }, addEventListener() {} }), addEventListener() {} },
                    sh: seekSh,
                    $s: (s) => seekMap.get(s) || seekSh.querySelector(s),
                    isHoverOpenMode: () => false,
                    scheduleCardHoverClose() {},
                    updateProgressUi() {},
                    seekTo() {},
                    fmt: (n) => String(Math.round(n)),
                    mediaState: { data: { dur: 100, pos: 10, canSeek: true }, dragSec: 0, draggingSeek: false },
                    Math,
                };
                const bindSeekSnippet = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/playerWidget.js"), "utf8")
                    .match(/function bindSeekBar\([\s\S]*?\nbindSeekBar\("#c-seek-wrap", "#c-prog-bar", "#c-seek-tip"\);/)[0];
                vm.runInNewContext(bindSeekSnippet, seekSandbox);
                seekWrapHandlers.mousedown({ clientX: 50, preventDefault() {}, stopPropagation() {} });
                assert.strictEqual(seekSandbox.mediaState.draggingSeek, true, "mousedown on seek bar must enter draggingSeek");
                assert.strictEqual(seekTipEl.style.display, "block");
                for (const fn of [...(seekWinListeners.get("blur") || [])]) fn();
                assert.strictEqual(seekSandbox.mediaState.draggingSeek, false, "window blur must cancel active seek drag");
                assert.strictEqual(seekTipEl.style.display, "none", "window blur must hide seek tooltip");
                assert.strictEqual(seekWrapCls.has("dragging"), false);
            }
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
