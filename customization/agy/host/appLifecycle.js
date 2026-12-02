"use strict";

const fs = require("fs");
const path = require("path");
const bootstrap = require("../core/bootstrap");
const pluginHost = require("../core/pluginHost");
const accountsStore = require("../services/accountsStore");
const tabManager = require("../services/tabManager");
const mediaScanner = require("../services/mediaScanner");
const schemeAndIpc = require("./schemeAndIpc");
const windowRegistry = require("./windowRegistry");
const lsPool = require("./lsPool");

function applyEarlyCliProfileIsolation(app, pathsMod) {
    const cliProfile = (app?.commandLine?.getSwitchValue?.("agy-profile") || "")
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]/g, "");
    const isIsoFn = pathsMod?.isDefaultProfileIsolated || schemeAndIpc.isDefaultProfileIsolated;
    if (cliProfile && (cliProfile !== "default" || isIsoFn())) {
        const profUserData = path.join(app.getPath("appData"), "Antigravity-Profiles", cliProfile);
        try { fs.mkdirSync(profUserData, { recursive: true }); } catch {}
        app.setPath("userData", profUserData);
    }
    return cliProfile;
}

let _activeStorageManager = null;
const _pendingDeepLinksByAccount = new Map();

function enqueuePendingDeepLink(accountId, entry) {
    const key = String(accountId || "default").trim() || "default";
    let q = _pendingDeepLinksByAccount.get(key);
    if (!q) {
        q = [];
        _pendingDeepLinksByAccount.set(key, q);
    }
    q.push(entry);
    if (q.length > 20) q.shift();
}

function dequeuePendingDeepLink(accountId) {
    const key = String(accountId || "").trim();
    if (!key) return null;
    const q = _pendingDeepLinksByAccount.get(key);
    if (!q || q.length === 0) return null;
    const item = q.shift();
    if (q.length === 0) _pendingDeepLinksByAccount.delete(key);
    return item;
}

function handleSecondInstanceFocus() {
    if (tabManager.hasMainWindow()) {
        const mw = tabManager.getMainWindow();
        if (mw.isMinimized?.()) mw.restore?.();
        mw.show?.();
        mw.focus?.();
        return true;
    }
    if (_activeStorageManager && pluginHost.isPluginEnabled("accounts")) {
        void tabManager.createMainTabWindow(_activeStorageManager).then(() => tabManager.showPicker?.()).catch(() => {});
        return true;
    }
    return false;
}

function handleSecondInstanceDeepLink(url, { app, protocol, isOAuthSuccessLink, setPendingDeepLink }) {
    const isOAuth = isOAuthSuccessLink(url, protocol);
    const oauthMatch = isOAuth
        ? (tabManager.peekOAuthInitiator?.(5 * 60 * 1000, Date.now(), url) || null)
        : null;
    const consumeMatchedOAuth = () => {
        if (oauthMatch?.tokenId) {
            tabManager.consumeOAuthInitiator?.(5 * 60 * 1000, Date.now(), url, oauthMatch.tokenId);
        }
    };
    if (!tabManager.hasMainWindow()) {
        if (!pluginHost.isPluginEnabled("accounts") || !_activeStorageManager) {
            return false;
        }
        const targetId = oauthMatch?.accountId
            || tabManager.getActiveAccountId()
            || resolveColdStartDeepLinkAccountId({})
            || "default";
        consumeMatchedOAuth();
        const pendingEntry = {
            url,
            accountId: targetId,
            oauthTokenId: oauthMatch?.tokenId || "",
        };
        enqueuePendingDeepLink(targetId, pendingEntry);
        setPendingDeepLink?.(pendingEntry);
        app?.focus?.({ steal: true });
        void tabManager.createMainTabWindow(_activeStorageManager, { initialAccountId: targetId })
            .then(() => tabManager.openOrActivateAccount(targetId))
            .catch(() => {});
        return true;
    }
    const mw = tabManager.getMainWindow();
    if (mw.isMinimized?.()) mw.restore?.();
    mw.show?.();
    mw.focus?.();
    app?.focus?.({ steal: true });
    const targetId = oauthMatch?.accountId || tabManager.getActiveAccountId() || "default";
    const activeWc = targetId ? tabManager.getTabWebContents(targetId) : null;
    if (activeWc && !activeWc.isDestroyed?.() && activeWc.getURL?.() && !activeWc.isLoadingMainFrame?.()) {
        if (targetId && targetId !== tabManager.getActiveAccountId()) {
            tabManager.activateTabView(targetId);
        }
        activeWc.send("deep-link", url);
        consumeMatchedOAuth();
    } else {
        consumeMatchedOAuth();
        const pendingEntry = {
            url,
            accountId: targetId || "default",
            oauthTokenId: oauthMatch?.tokenId || "",
        };
        enqueuePendingDeepLink(pendingEntry.accountId, pendingEntry);
        setPendingDeepLink?.(pendingEntry);
        void tabManager.openOrActivateAccount(targetId || "default");
    }
    return true;
}

function resolveColdStartDeepLinkAccountId({ headless, devUrl, cliProfile }) {
    if (headless || devUrl) return "";
    if (cliProfile) return cliProfile;
    try {
        const wpCfg = mediaScanner.readAppearanceConfig();
        const startupMode = wpCfg.accountStartupMode || "picker";
        const accounts = accountsStore.loadAccounts();
        if (startupMode === "primary") {
            const primaryId = String(wpCfg.primaryAccountId || "default").trim().toLowerCase();
            const target = accounts.find((a) => a.id === primaryId) || accounts.find((a) => a.id === "default") || accounts[0];
            if (target?.id) return target.id;
        } else if (startupMode === "last" && accounts.length > 0) {
            const sorted = [...accounts].sort((a, b) => (b.lastUsedAt || 0) - (a.lastUsedAt || 0));
            if (sorted[0]?.id) return sorted[0].id;
        } else if (startupMode === "all_open" && accounts.length > 0) {
            const sess = accountsStore.readTabSessionState?.();
            const validIds = new Set(accounts.map((a) => a.id));
            if (sess?.activeId && validIds.has(sess.activeId)) return sess.activeId;
            const firstValid = (Array.isArray(sess?.openIds) ? sess.openIds : []).find((id) => validIds.has(id));
            if (firstValid) return firstValid;
        }
    } catch {}
    return "default";
}

function resolveDeepLinkGetStored(event, { getPendingDeepLink, setPendingDeepLink, isRemoteContents, isAuthorizedHubMainFrameEvent }) {
    if (isRemoteContents?.(event?.sender)) return null;
    if (typeof isAuthorizedHubMainFrameEvent === "function" && !isAuthorizedHubMainFrameEvent(event)) return null;
    const senderAccId = tabManager.getAccountIdForWebContents(event?.sender) || "";
    if (senderAccId) {
        const queued = dequeuePendingDeepLink(senderAccId);
        if (queued && queued.url) {
            const curPending = getPendingDeepLink();
            if (curPending && typeof curPending === "object" && curPending.url === queued.url && curPending.accountId === queued.accountId) {
                setPendingDeepLink(null);
            }
            if (queued.oauthTokenId) {
                tabManager.consumeOAuthInitiator?.(5 * 60 * 1000, Date.now(), queued.url, queued.oauthTokenId);
            }
            return queued.url;
        }
    }
    const pending = getPendingDeepLink();
    if (!pending) return null;
    if (typeof pending === "object" && pending.url) {
        const singleWindowDefault = !pluginHost.isPluginEnabled("accounts") && (!pending.accountId || pending.accountId === "default");
        if (!singleWindowDefault && pending.accountId && (!senderAccId || senderAccId !== pending.accountId)) {
            return null;
        }
        const link = pending.url;
        const oauthTokenId = pending.oauthTokenId;
        setPendingDeepLink(null);
        if (oauthTokenId) {
            tabManager.consumeOAuthInitiator?.(5 * 60 * 1000, Date.now(), link, oauthTokenId);
        }
        return link;
    }
    const link = pending;
    setPendingDeepLink(null);
    return link;
}

function wireAppFocusAndPrivacyEvents(app) {
    app?.on?.("browser-window-blur", () => {
        try { tabManager.resetPrivacyModHeld?.(); } catch {}
    });
    app?.on?.("web-contents-created", (_event, contents) => {
        try { tabManager.attachPrivacyInputSync?.(contents); } catch {}
    });
    app?.once?.("will-quit", () => {
        try { tabManager.unregisterAllGlobalShortcuts?.(); } catch {}
    });
}

function initPluginsAndServices({ plugins = [], hostDeps = {} }) {
    if (hostDeps.paths) {
        mediaScanner.setPathsProvider(hostDeps.paths);
        bootstrap.registerService("paths", hostDeps.paths);
    }
    if (hostDeps.authBootstrap) {
        bootstrap.registerService("authBootstrap", hostDeps.authBootstrap);
    }
    tabManager.setHostDeps(hostDeps);
    accountsStore.setDeps({
        paths: hostDeps.paths || schemeAndIpc,
        languageServer: hostDeps.languageServer || lsPool,
        lsPool,
        tabManager,
    });
    for (const p of plugins) {
        if (p && p.name && typeof p.init === "function") {
            pluginHost.registerPlugin(p);
        }
    }
    const initRes = pluginHost.initEnabledPlugins(bootstrap);
    if (initRes.initialized.length > 0) {
        bootstrap.ensureLocalServer();
    }
    return initRes;
}

const _wiredAutoUpdaters = new WeakSet();

function wireUpdaterMultiTabAndMenuSync({ updaterMod, hostDeps, Menu, autoUpdater: explicitAutoUpdater } = {}) {
    let electronRef = hostDeps?.electron || null;
    if (!electronRef) {
        try { electronRef = require("electron"); } catch {}
    }
    let autoUpdater = explicitAutoUpdater || null;
    if (!autoUpdater) {
        try { autoUpdater = require("electron-updater")?.autoUpdater || null; } catch {}
    }
    const collectWindows = () => {
        const wins = new Set();
        try { for (const w of (hostDeps?.utils?.getHubWindows?.() || [])) { if (w) wins.add(w); } } catch {}
        try { for (const w of (electronRef?.BaseWindow?.getAllWindows?.() || [])) { if (w) wins.add(w); } } catch {}
        try { for (const w of (electronRef?.BrowserWindow?.getAllWindows?.() || [])) { if (w) wins.add(w); } } catch {}
        try { const mw = tabManager.getMainWindow?.(); if (mw) wins.add(mw); } catch {}
        return wins;
    };
    const fanOutUpdaterState = (includeActive = false, explicitState = undefined) => {
        const st = explicitState !== undefined ? explicitState : updaterMod?.getLastState?.();
        if (!st || typeof st !== "object") return;
        for (const win of collectWindows()) {
            const activeWc = hostDeps?.utils?.getHubWebContents?.(win) || null;
            for (const wc of windowRegistry.getAllHubWebContents(win)) {
                if (!includeActive && wc === activeWc) continue;
                if (wc && !wc.isDestroyed?.()) {
                    try { wc.send?.("updater:state-changed", st); } catch {}
                }
            }
        }
    };
    const resetHelpMenuUpdateItem = () => {
        try {
            const appMenu = Menu?.getApplicationMenu?.() || electronRef?.Menu?.getApplicationMenu?.();
            const item = appMenu?.getMenuItemById?.("check-for-updates");
            if (item) {
                item.label = updaterMod?.MenuUpdateStep?.CheckForUpdates || "Check for Updates";
                item.enabled = true;
            }
        } catch {}
    };
    if (!autoUpdater || _wiredAutoUpdaters.has(autoUpdater)) return false;
    _wiredAutoUpdaters.add(autoUpdater);

    let checkGen = 0;
    let outcomeGen = 0;
    const onStateEvent = (isOutcome) => {
        if (isOutcome) outcomeGen = checkGen;
        queueMicrotask(() => fanOutUpdaterState(false));
    };
    if (typeof autoUpdater.on === "function") {
        autoUpdater.on("checking-for-updates", () => onStateEvent(false));
        autoUpdater.on("update-available", () => onStateEvent(true));
        autoUpdater.on("update-not-available", () => onStateEvent(true));
        autoUpdater.on("download-progress", () => onStateEvent(false));
        autoUpdater.on("update-downloaded", () => onStateEvent(true));
        autoUpdater.on("error", () => onStateEvent(true));
    }
    if (typeof autoUpdater.checkForUpdates === "function") {
        const origCheckForUpdates = autoUpdater.checkForUpdates;
        autoUpdater.checkForUpdates = async function agyWrappedCheckForUpdates(...args) {
            const gen = ++checkGen;
            queueMicrotask(() => fanOutUpdaterState(false));
            try {
                return await origCheckForUpdates.apply(this, args);
            } catch (err) {
                if (outcomeGen < gen && updaterMod?.getLastState?.()?.type === "checking-for-updates") {
                    const idleState = { type: "idle" };
                    if (typeof updaterMod?.broadcastState === "function") {
                        try { updaterMod.broadcastState(idleState); } catch {}
                        fanOutUpdaterState(false, idleState);
                    } else {
                        fanOutUpdaterState(true, idleState);
                    }
                    resetHelpMenuUpdateItem();
                }
                throw err;
            }
        };
    }
    return true;
}

async function bootTabbedApplication(ctx) {
    const {
        app,
        Menu,
        constants,
        lsLogPath,
        electronLogFile,
        wslOptions,
        hostBridgeServer,
        storageManager,
        computerUseOn,
        registerComputerUse,
        mendelFlagSyncMod,
        browserViewerHandlerMod,
        captureWindowMod,
        menuMod,
        trayMod,
        updaterMod,
        openStartupSshWindows,
        cliProfile,
        pendingDeepLink,
        plugins,
        hostDeps,
        isQuitting,
        getBrowserViewerRegistered,
        setBrowserViewerRegistered,
        getBrowserViewerStorageSub,
        setBrowserViewerStorageSub,
        getMendelFlagSync,
        setMendelFlagSync,
        setHasStarted,
    } = ctx;

    initPluginsAndServices({ plugins, hostDeps });
    tabManager.ensureProxyAuthHandler?.(app);
    try { tabManager.syncGlobalShortcuts?.(); } catch {}

    if (isQuitting()) return false;
    if (!pluginHost.isPluginEnabled("accounts")) {
        _activeStorageManager = null;
        return false;
    }
    _activeStorageManager = storageManager || null;

    const syncBrowserViewerRegistration = (syncPresence = false) => {
        if (isQuitting()) return;
        const items = typeof storageManager?.getItemsSync === "function" ? storageManager.getItemsSync() : undefined;
        const enabled = mendelFlagSyncMod.evaluateRemoteControlBrowserStreamEnabled(items, process.env, Boolean(app.isPackaged));
        if (enabled && !getBrowserViewerRegistered()) {
            setBrowserViewerRegistered(true);
            browserViewerHandlerMod.registerBrowserViewer();
            if (syncPresence) browserViewerHandlerMod.syncBrowserViewerHostPresence();
        } else if (!enabled && getBrowserViewerRegistered()) {
            setBrowserViewerRegistered(false);
            void browserViewerHandlerMod.unregisterBrowserViewer().catch(() => undefined);
            captureWindowMod.disposeCaptureWindow();
        }
    };

    getBrowserViewerStorageSub?.()?.dispose?.();
    setBrowserViewerStorageSub(storageManager.onDidChange?.((changes) => {
        if (constants.RC_BROWSER_STREAM_FLAG in changes || constants.CUSTOM_FLAG_OVERRIDES_STORAGE_KEY in changes) {
            syncBrowserViewerRegistration(true);
        }
    }));

    if (computerUseOn) registerComputerUse?.();
    syncBrowserViewerRegistration(false);

    const lsTarget = hostDeps.languageServer || lsPool;
    lsTarget.setupLocalCertTrust?.();
    lsTarget.configureLanguageServerPool?.({
        headless: false,
        wsl: wslOptions,
        hostBridgeUrl: hostBridgeServer?.url,
        hostBridgeToken: hostBridgeServer?.token,
        onInstancePortChanged: (profileKey, newPort, newCsrf) => {
            tabManager.handleInstancePortChanged(profileKey, newPort, newCsrf);
        },
        onInstanceExited: (profileKey, exitInfo) => {
            tabManager.handleInstanceExited(profileKey, exitInfo);
        },
    });
    tabManager.setActiveLsChangedCallback((_accId, port, activeCsrf) => {
        getMendelFlagSync()?.dispose?.();
        const nextSync = port > 0 && activeCsrf
            ? mendelFlagSyncMod.startMendelFlagSync({ port, csrfToken: activeCsrf, storageManager })
            : null;
        setMendelFlagSync(nextSync);
        if (getBrowserViewerRegistered()) browserViewerHandlerMod.syncBrowserViewerHostPresence();
    });

    console.log("\n" + "=".repeat(60));
    console.log("  Mode:          Multi-Account Tabbed Window (Account Picker)");
    console.log(`  LS Logs:       ${lsLogPath}`);
    console.log(`  Electron Logs: ${electronLogFile}`);
    console.log("=".repeat(60) + "\n");

    const triggerUpdateMenuAction = () => {
        const curType = updaterMod?.getLastState?.()?.type;
        if (curType === "ready") {
            updaterMod?.quitAndInstall?.();
            return;
        }
        if (curType === "checking-for-updates" || curType === "available-for-download" || curType === "downloading") {
            return;
        }
        updaterMod?.checkForUpdates?.(true);
    };

    menuMod.setupApplicationMenu(`${constants.WINDOW_ORIGIN}:0/`);
    try {
        const electronMod = require("electron");
        const appMenu = Menu?.getApplicationMenu?.() || electronMod?.Menu?.getApplicationMenu?.();
        const MenuItemCtor = electronMod?.MenuItem;
        if (appMenu && !appMenu.getMenuItemById?.("check-for-updates") && typeof MenuItemCtor === "function") {
            const helpItem = appMenu.items?.find((item) => item?.label === "Help");
            if (helpItem?.submenu?.insert) {
                helpItem.submenu.insert(0, new MenuItemCtor({
                    id: "check-for-updates",
                    label: updaterMod?.MenuUpdateStep?.CheckForUpdates || "Check for Updates",
                    click: triggerUpdateMenuAction,
                }));
                (Menu?.setApplicationMenu || electronMod?.Menu?.setApplicationMenu)?.(appMenu);
            }
        }
    } catch {}
    let initialAccountId = null;
    let restoreSessionPlan = null;
    if (cliProfile) {
        initialAccountId = cliProfile;
    } else if (pendingDeepLink) {
        initialAccountId = (typeof pendingDeepLink === "object" && pendingDeepLink.accountId) ? pendingDeepLink.accountId : "default";
    } else {
        try {
            const wpCfg = mediaScanner.readAppearanceConfig();
            const startupMode = wpCfg.accountStartupMode || "picker";
            const accounts = accountsStore.loadAccounts();
            if (startupMode === "primary") {
                const primaryId = String(wpCfg.primaryAccountId || "default").trim().toLowerCase();
                const target = accounts.find((a) => a.id === primaryId) || accounts.find((a) => a.id === "default") || accounts[0];
                if (target) initialAccountId = target.id;
            } else if (startupMode === "last" && accounts.length > 0) {
                const sorted = [...accounts].sort((a, b) => (b.lastUsedAt || 0) - (a.lastUsedAt || 0));
                if (sorted[0]?.id) initialAccountId = sorted[0].id;
            } else if (startupMode === "all_open" && accounts.length > 0) {
                const sess = accountsStore.readTabSessionState?.();
                const validIds = new Set(accounts.map((a) => a.id));
                const seen = new Set();
                const restoreIds = [];
                for (const rawId of (Array.isArray(sess?.openIds) ? sess.openIds : [])) {
                    const normId = String(rawId || "").trim().toLowerCase();
                    if (normId && validIds.has(normId) && !seen.has(normId)) {
                        seen.add(normId);
                        restoreIds.push(normId);
                    }
                }
                if (restoreIds.length > 0) {
                    const activeNorm = String(sess?.activeId || "").trim().toLowerCase();
                    const targetActive = (activeNorm && restoreIds.includes(activeNorm)) ? activeNorm : restoreIds[0];
                    initialAccountId = targetActive;
                    restoreSessionPlan = { openIds: restoreIds, activeId: targetActive };
                }
            }
        } catch {}
    }

    await tabManager.createMainTabWindow(storageManager, { initialAccountId });
    if (restoreSessionPlan && typeof tabManager.restoreAccountTabs === "function") {
        void tabManager.restoreAccountTabs(restoreSessionPlan.openIds, { activeId: restoreSessionPlan.activeId });
    } else if (initialAccountId) {
        void tabManager.openOrActivateAccount(initialAccountId);
    }

    if (app.dock && Menu) {
        const dockMenu = Menu.buildFromTemplate([{
            label: "Accounts",
            click: () => void tabManager.createMainTabWindow(storageManager).then(() => tabManager.showPicker()),
        }]);
        app.dock.setMenu(dockMenu);
    }

    const focusMainTabbedWindow = () => {
        if (!handleSecondInstanceFocus()) {
            void tabManager.createMainTabWindow(storageManager);
        }
    };

    trayMod.createTray([
        { id: "running-agents", label: "No agents running", enabled: false },
        { type: "separator" },
        { label: `Open ${app.getName()}`, click: () => focusMainTabbedWindow() },
        {
            label: "Account Picker",
            click: () => {
                focusMainTabbedWindow();
                tabManager.showPicker();
            },
        },
        {
            id: "check-for-updates",
            label: "Check for Updates",
            click: triggerUpdateMenuAction,
        },
        { label: "Quit", click: () => app.quit() },
    ], () => {
        focusMainTabbedWindow();
        app.focus({ steal: true });
    });

    void menuMod.wslConnectMenuTemplate().then((wslItem) => {
        if (wslItem) {
            trayMod.insertTrayMenuItem(2, wslItem);
            const reopen = menuMod.wslReopenLocallyTemplate();
            if (reopen) trayMod.insertTrayMenuItem(3, reopen);
        }
    });

    openStartupSshWindows?.();
    wireUpdaterMultiTabAndMenuSync({ updaterMod, hostDeps, Menu, autoUpdater: ctx.autoUpdater });
    updaterMod.initAutoUpdater(false, ctx.settingsService);
    setHasStarted(true);
    return true;
}

async function handleBeforeQuitCleanup({
    electron,
    utils,
    windowState,
    captureWindow,
    sshWindows,
    remoteManager,
    mainClient,
    lsPoolMod,
    session,
    hostBridgeServer,
    browserViewerHandler,
    browserViewerRegistered,
}) {
    captureWindow?.disposeCaptureWindow?.();
    try { windowState?.flushTrackedWindowState?.(utils?.getFocusedHubWindow?.()); } catch {}
    sshWindows?.freeze?.();
    const sshClosed = remoteManager?.disposeAll?.().catch((err) => {
        console.error("Failed to close SSH connections:", err);
    }) ?? Promise.resolve();

    let closeViewsPromise = Promise.resolve();
    try {
        closeViewsPromise = Promise.resolve(tabManager.closeAllViewsForQuit?.()).catch(() => {});
    } catch {}

    const windows = [
        ...new Set([
            ...(utils?.getHubWindows?.() || []),
            ...(typeof electron?.BaseWindow?.getAllWindows === "function" ? electron.BaseWindow.getAllWindows() : []),
            ...(electron?.BrowserWindow?.getAllWindows?.() || []),
        ]),
    ];
    for (const win of windows) {
        try {
            if (win && !win.isDestroyed?.()) win.destroy();
        } catch {}
    }

    try { mainClient?.stopMainActuatorClient?.(); } catch {}
    if (browserViewerRegistered) {
        await browserViewerHandler?.unregisterBrowserViewer?.().catch(() => {});
    }
    await sshClosed;
    await Promise.all([
        Promise.race([closeViewsPromise, new Promise((resolve) => setTimeout(resolve, 1500))]),
        session?.defaultSession?.closeAllConnections?.().catch(() => {}),
        (lsPoolMod || lsPool).killLanguageServer().catch(() => {}),
        hostBridgeServer?.close?.().catch(() => {}),
    ]);
    pluginHost.disposeAllPlugins(bootstrap);
    try { tabManager.unregisterAllGlobalShortcuts?.(); } catch {}
    bootstrap.stopLocalServer();
}

const appLifecycleApi = {
    applyEarlyCliProfileIsolation,
    handleSecondInstanceFocus,
    handleSecondInstanceDeepLink,
    resolveColdStartDeepLinkAccountId,
    resolveDeepLinkGetStored,
    wireAppFocusAndPrivacyEvents,
    initPluginsAndServices,
    wireUpdaterMultiTabAndMenuSync,
    bootTabbedApplication,
    handleBeforeQuitCleanup,
    _setActiveStorageManagerForTest: (sm) => { _activeStorageManager = sm || null; },
};

bootstrap.registerService("appLifecycle", appLifecycleApi);

module.exports = appLifecycleApi;
