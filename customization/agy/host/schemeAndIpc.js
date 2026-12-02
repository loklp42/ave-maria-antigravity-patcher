"use strict";

const fs = require("fs");
const path = require("path");
const os = require("os");
const bootstrap = require("../core/bootstrap");
const { getFallbackAppDataDir, getAccountsDataRoot } = require("../core/paths");
const accountsStore = require("../services/accountsStore");
const windowRegistry = require("./windowRegistry");

let electronApp = null;
let electronSession = null;
try {
    const el = require("electron");
    electronApp = el.app || null;
    electronSession = el.session || null;
} catch {}

let _runtimeProfileOverride = null;
let _defaultIsolatedOverride = null;
let _defaultIsoCache = { file: "", mtimeMs: -1, size: -1, isolated: false, mode: "native" };
const _pathsHost = {
    app: null,
    constants: null,
    getAppDataDirName: null,
};

function bindPathsHost(opts = {}) {
    if (opts.app) _pathsHost.app = opts.app;
    if (opts.constants) _pathsHost.constants = opts.constants;
    if (typeof opts.getAppDataDirName === "function") _pathsHost.getAppDataDirName = opts.getAppDataDirName;
}

function getAppRef() {
    return _pathsHost.app || electronApp;
}

function getSharedAccountsFilePath() {
    try {
        const appData = getAppRef()?.getPath?.("appData") || getFallbackAppDataDir();
        return path.join(appData, "agy_accounts.json");
    } catch {
        return "";
    }
}

function parseDefaultIsolationFromList(list) {
    if (!Array.isArray(list)) return { isolated: false, mode: "native" };
    const def = list.find((a) => a && typeof a === "object" && String(a.id || "").trim().toLowerCase() === "default");
    if (!def) return { isolated: false, mode: "native" };
    const rawMode = typeof def.isolationMode === "string" ? def.isolationMode.trim().toLowerCase() : "";
    const hasWinUser = typeof def.winUser === "string" && def.winUser.trim().length > 0;
    if (rawMode === "winuser" || rawMode === "profile" || rawMode === "legacy") {
        return { isolated: true, mode: rawMode };
    }
    if (rawMode === "native") {
        return { isolated: false, mode: "native" };
    }
    if (hasWinUser) {
        return { isolated: true, mode: process.platform === "win32" ? "winuser" : "profile" };
    }
    return { isolated: false, mode: "native" };
}

function readDefaultProfileIsolationState() {
    const file = getSharedAccountsFilePath();
    if (!file) return { isolated: false, mode: "native" };
    try {
        if (!fs.existsSync(file)) {
            const bakFile = `${file}.bak`;
            if (fs.existsSync(bakFile)) {
                const stBak = fs.statSync(bakFile);
                if (_defaultIsoCache.file === bakFile && _defaultIsoCache.mtimeMs === stBak.mtimeMs && _defaultIsoCache.size === stBak.size) {
                    return { isolated: _defaultIsoCache.isolated, mode: _defaultIsoCache.mode };
                }
                const parsedBak = parseDefaultIsolationFromList(JSON.parse(fs.readFileSync(bakFile, "utf8")));
                _defaultIsoCache = { file: bakFile, mtimeMs: stBak.mtimeMs, size: stBak.size, ...parsedBak };
                return parsedBak;
            }
            _defaultIsoCache = { file: "", mtimeMs: -1, size: -1, isolated: false, mode: "native" };
            return { isolated: false, mode: "native" };
        }
        const st = fs.statSync(file);
        if (_defaultIsoCache.file === file && _defaultIsoCache.mtimeMs === st.mtimeMs && _defaultIsoCache.size === st.size) {
            return { isolated: _defaultIsoCache.isolated, mode: _defaultIsoCache.mode };
        }
        let list = null;
        try {
            list = JSON.parse(fs.readFileSync(file, "utf8"));
        } catch {
            const bakFile = `${file}.bak`;
            if (fs.existsSync(bakFile)) {
                list = JSON.parse(fs.readFileSync(bakFile, "utf8"));
            }
        }
        const parsed = parseDefaultIsolationFromList(list);
        _defaultIsoCache = { file, mtimeMs: st.mtimeMs, size: st.size, ...parsed };
        return parsed;
    } catch {
        return { isolated: false, mode: "native" };
    }
}

function invalidateDefaultIsolationCache() {
    _defaultIsoCache = { file: "", mtimeMs: -1, size: -1, isolated: false, mode: "native" };
}

function setDefaultProfileIsolated(isolated) {
    invalidateDefaultIsolationCache();
    _defaultIsolatedOverride = (isolated === null || isolated === undefined) ? null : Boolean(isolated);
    return isDefaultProfileIsolated();
}

function isDefaultProfileIsolated() {
    if (_defaultIsolatedOverride !== null) return _defaultIsolatedOverride;
    return readDefaultProfileIsolationState().isolated;
}

function getDefaultProfileIsolationMode() {
    if (_defaultIsolatedOverride === false) return "native";
    const disk = readDefaultProfileIsolationState();
    if (_defaultIsolatedOverride === true && !disk.isolated) {
        return process.platform === "win32" ? "winuser" : "profile";
    }
    return disk.mode;
}

function getActiveProfileFilePath() {
    try {
        const appData = getAppRef()?.getPath?.("appData") || getFallbackAppDataDir();
        return path.join(appData, "agy_active_profile.json");
    } catch {
        return "";
    }
}

function sanitizeProfileId(raw) {
    const clean = String(raw || "").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
    return clean && clean !== "default" ? clean : "";
}

function setActiveProfileName(profileId, persist = true) {
    const clean = sanitizeProfileId(profileId);
    _runtimeProfileOverride = clean;
    if (persist) {
        try {
            const fp = getActiveProfileFilePath();
            if (fp) {
                fs.writeFileSync(fp, JSON.stringify({ activeProfile: clean || "default" }, null, 2), { encoding: "utf8", mode: 0o600 });
            }
        } catch {}
    }
    return clean;
}

function getActiveProfileName() {
    if (_runtimeProfileOverride !== null) return _runtimeProfileOverride;
    try {
        const sw = getAppRef()?.commandLine?.getSwitchValue?.("agy-profile");
        if (sw && sw.trim()) {
            const clean = sanitizeProfileId(sw);
            _runtimeProfileOverride = clean;
            return clean;
        }
    } catch {}
    if (process.env.AGY_PROFILE && process.env.AGY_PROFILE.trim()) {
        const clean = sanitizeProfileId(process.env.AGY_PROFILE);
        _runtimeProfileOverride = clean;
        return clean;
    }
    try {
        const fp = getActiveProfileFilePath();
        if (fp && fs.existsSync(fp)) {
            const parsed = JSON.parse(fs.readFileSync(fp, "utf8"));
            const clean = sanitizeProfileId(parsed?.activeProfile);
            _runtimeProfileOverride = clean;
            return clean;
        }
    } catch {}
    _runtimeProfileOverride = "";
    return "";
}

function getOverrideIdeName() {
    return "antigravity";
}

function normalizeProfilePathId(raw) {
    const requested = String(raw ?? "").trim().toLowerCase();
    if (!requested || requested === "default") return "";
    return /^[a-z0-9_-]+$/.test(requested) ? requested : null;
}

function getSharedConfigDir() {
    try {
        const appData = getAppRef()?.getPath?.("appData") || getFallbackAppDataDir();
        return path.join(appData, "Antigravity");
    } catch {
        return getAppRef()?.getPath?.("userData") || path.join(getFallbackAppDataDir(), "Antigravity");
    }
}

function isSubpathWithin(parentDir, candidatePath) {
    const resolvedParent = path.resolve(parentDir);
    const resolvedCandidate = path.resolve(candidatePath);
    const normParent = process.platform === "win32" ? resolvedParent.toLowerCase() : resolvedParent;
    const normCandidate = process.platform === "win32" ? resolvedCandidate.toLowerCase() : resolvedCandidate;
    const rel = path.relative(normParent, normCandidate);
    return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function getGeminiDirForProfile(profileId, explicitDir) {
    const profile = normalizeProfilePathId(profileId);
    if (profile === null) return "";
    const defaultIsolated = !profile && isDefaultProfileIsolated();
    if (!profile && !defaultIsolated) return path.join(os.homedir(), ".gemini");
    const effectiveProfile = profile || "default";
    if (typeof explicitDir === "string" && explicitDir.trim()) {
        const candidate = path.resolve(explicitDir.trim());
        const accountsRoot = getAccountsDataRoot();
        const allowedRoots = [path.join(os.homedir(), ".gemini-profiles", effectiveProfile)];
        if (process.platform === "win32") {
            allowedRoots.push(path.join(accountsRoot, effectiveProfile));
        }
        if (allowedRoots.some((root) => isSubpathWithin(root, candidate))) {
            return candidate;
        }
    }
    if (process.platform === "win32") {
        const isolated = path.join(getAccountsDataRoot(), effectiveProfile, ".gemini");
        if (fs.existsSync(isolated) || (defaultIsolated && getDefaultProfileIsolationMode() === "winuser")) {
            return isolated;
        }
    }
    return path.join(os.homedir(), ".gemini-profiles", effectiveProfile);
}

function resolveAppDataDirName() {
    if (typeof _pathsHost.getAppDataDirName === "function") {
        return _pathsHost.getAppDataDirName();
    }
    const appRef = getAppRef();
    if (!appRef || !appRef.isPackaged) return "antigravity-dev";
    return appRef.getName().toLowerCase().replace(/\s+/g, "");
}

function getAppDataDirForProfile(profileId, explicitGeminiDir) {
    const gDir = getGeminiDirForProfile(profileId, explicitGeminiDir) || path.join(os.homedir(), ".gemini");
    return path.join(gDir, resolveAppDataDirName());
}

function isGeminiProfileReady(profileId) {
    const profile = normalizeProfilePathId(profileId);
    if (profile === null) return false;
    const defaultIsolated = !profile && isDefaultProfileIsolated();
    if (!profile && !defaultIsolated) return true;
    const profileDir = getGeminiDirForProfile(profile || "default");
    try {
        return fs.statSync(profileDir).isDirectory() && fs.readdirSync(profileDir).length > 0;
    } catch {
        return false;
    }
}

function getGeminiDir() {
    const profile = getActiveProfileName();
    return getGeminiDirForProfile(profile) || path.join(os.homedir(), ".gemini");
}

function getLsLogPath(profileId) {
    const prof = profileId !== undefined ? sanitizeProfileId(profileId) : getActiveProfileName();
    const effectiveProf = prof || (isDefaultProfileIsolated() ? "default" : "");
    const baseName = _pathsHost.constants?.LS_LOG_FILE_NAME || "language_server.log";
    const fileName = effectiveProf
        ? baseName.replace(/(\.[^.]+)?$/, `_${effectiveProf}$1`)
        : baseName;
    return path.join(getAppRef().getPath("logs"), fileName);
}

function resetPathsStateForTest() {
    _runtimeProfileOverride = null;
    _defaultIsolatedOverride = null;
    invalidateDefaultIsolationCache();
}

// ===== Sidecar Extension Authorities per Session (P1 Cross-Profile Isolation) =====
const sessionExtensionAuthorities = new WeakMap();
const registeredSchemeSessions = new WeakSet();

function isAllowedSidecarAuthorityUrl(rawUrl) {
    if (typeof rawUrl !== "string" || !rawUrl.trim()) return false;
    try {
        const u = new URL(rawUrl.trim());
        if (u.protocol !== "http:" && u.protocol !== "https:") return false;
        const host = u.hostname.toLowerCase();
        return host === "127.0.0.1" || host === "localhost" || host === "[::1]";
    } catch {
        return false;
    }
}

function getDefaultSessionRef() {
    try { return require("electron")?.session?.defaultSession || electronSession?.defaultSession || null; } catch { return electronSession?.defaultSession || null; }
}

function getExtensionAuthoritiesForSession(targetSession, defaultAuthoritiesMap) {
    const defaultSes = getDefaultSessionRef();
    if (!targetSession || (defaultSes && targetSession === defaultSes)) {
        return defaultAuthoritiesMap;
    }
    let map = sessionExtensionAuthorities.get(targetSession);
    if (!map) {
        map = new Map();
        sessionExtensionAuthorities.set(targetSession, map);
    }
    return map;
}

function setExtensionAuthoritiesForSession(targetSession, authorities, defaultAuthoritiesMap) {
    const map = getExtensionAuthoritiesForSession(targetSession, defaultAuthoritiesMap);
    if (!map) return;
    map.clear();
    if (!authorities || typeof authorities !== "object") return;
    for (const [key, value] of Object.entries(authorities)) {
        if (typeof key === "string" && key && isAllowedSidecarAuthorityUrl(value)) {
            map.set(key, String(value).trim());
        }
    }
}

async function handlePluginProtocolRequestForSession(targetSession, request, { defaultAuthoritiesMap, redirects }) {
    let url;
    try {
        url = new URL(request.url);
    } catch {
        return new Response(null, { status: 400 });
    }
    const authority = url.hostname;
    const originalHost = getExtensionAuthoritiesForSession(targetSession, defaultAuthoritiesMap)?.get(authority);
    if (!originalHost || !isAllowedSidecarAuthorityUrl(originalHost)) {
        return new Response(null, { status: 404 });
    }
    let sidecar;
    let targetUrl;
    try {
        sidecar = new URL(originalHost);
        targetUrl = new URL(`${sidecar.origin}${url.pathname}${url.search}`);
    } catch {
        return new Response(null, { status: 400 });
    }
    if (targetUrl.host !== sidecar.host) {
        return new Response(null, { status: 404 });
    }
    try {
        const response = await redirects.fetchWithoutFollowing(targetUrl.href, request);
        return redirects.pluginResponse(response, targetUrl, url);
    } catch (err) {
        console.error(`Failed to proxy request to ${targetUrl}:`, err);
        return new Response(null, { status: 500 });
    }
}

function registerCustomSchemeHandlersForSession(targetSession, { defaultAuthoritiesMap, redirects, faviconScheme, handleFaviconProtocolRequest }) {
    if (!targetSession || registeredSchemeSessions.has(targetSession)) return;
    registeredSchemeSessions.add(targetSession);
    try {
        if (!targetSession.protocol.isProtocolHandled("plugin")) {
            targetSession.protocol.handle("plugin", (request) =>
                handlePluginProtocolRequestForSession(targetSession, request, { defaultAuthoritiesMap, redirects })
            );
        }
    } catch {}
    try {
        if (faviconScheme && !targetSession.protocol.isProtocolHandled(faviconScheme)) {
            targetSession.protocol.handle(faviconScheme, handleFaviconProtocolRequest);
        }
    } catch {}
}

function registerWallpaperScheme() {}

function registerWallpaperProtocol() {
    bootstrap.registerWallpaperProtocol();
}

// ===== Authorized IPC Helpers (dialog grants, tray/notifications, uploads scope) =====
async function handleOpenWorkspaceGrant(sender, picked, activeWslDistro) {
    const tm = bootstrap.getService("tabManager");
    const accId = tm?.getAccountIdForWebContents?.(sender);
    if (picked && accId && !activeWslDistro) {
        try {
            await Promise.race([
                accountsStore.grantFolderAccessForAccount(accId, picked),
                new Promise((r) => setTimeout(r, 3000)),
            ]);
        } catch {}
    }
    return picked;
}

async function handleOpenWorkspacesGrant(sender, pickedList, activeWslDistro) {
    const tm = bootstrap.getService("tabManager");
    const accId = tm?.getAccountIdForWebContents?.(sender);
    if (accId && !activeWslDistro && Array.isArray(pickedList) && pickedList.length > 0) {
        try {
            await Promise.race([
                Promise.all(pickedList.map((dir) => accountsStore.grantFolderAccessForAccount(accId, dir).catch(() => {}))),
                new Promise((r) => setTimeout(r, 3000)),
            ]);
        } catch {}
    }
    return pickedList;
}

function handleNotificationFocus(sender, payload, remote) {
    const tm = bootstrap.getService("tabManager");
    if (!remote && tm?.hasMainWindow?.()) {
        tm.focusAccountTabForNotification?.(sender, payload);
        return true;
    }
    return false;
}

function handleAgentCountUpdate(sender, count, updateTrayAgentCount) {
    const tm = bootstrap.getService("tabManager");
    const accId = tm?.getAccountIdForWebContents?.(sender);
    if (accId) {
        accountsStore.updateRuntimeState(accId, { activeAgentCount: Number(count) || 0 });
        updateTrayAgentCount?.(tm?.getTotalActiveAgentCount?.() || 0);
        return true;
    }
    return false;
}

function handleTitleBarOverlayUpdate(win, options) {
    if (win && windowRegistry.isTabHostWindow(win)) {
        const tm = bootstrap.getService("tabManager");
        tm?.updateTitleBarOverlay?.(options?.symbolColor || "#f1f5f9");
        return true;
    }
    return false;
}

function resolveProfileUploadsAppDataDir(sender, fallbackGetAppDataDir) {
    const tm = bootstrap.getService("tabManager");
    const accId = tm?.getAccountIdForWebContents?.(sender);
    const acc = accId ? (accountsStore.getRawAccountById?.(accId) ?? accountsStore.getAccountById(accId)) : null;
    return accId ? getAppDataDirForProfile(accId, acc?.geminiDir) : fallbackGetAppDataDir();
}

const schemeAndIpcApi = {
    bindPathsHost,
    resetPathsStateForTest,
    getActiveProfileName,
    setActiveProfileName,
    invalidateDefaultIsolationCache,
    isDefaultProfileIsolated,
    setDefaultProfileIsolated,
    getDefaultProfileIsolationMode,
    getGeminiDirForProfile,
    getAppDataDirForProfile,
    getSharedConfigDir,
    isGeminiProfileReady,
    getOverrideIdeName,
    getGeminiDir,
    getLsLogPath,
    isAllowedSidecarAuthorityUrl,
    getExtensionAuthoritiesForSession,
    setExtensionAuthoritiesForSession,
    handlePluginProtocolRequestForSession,
    registerCustomSchemeHandlersForSession,
    registerWallpaperScheme,
    registerWallpaperProtocol,
    handleOpenWorkspaceGrant,
    handleOpenWorkspacesGrant,
    handleNotificationFocus,
    handleAgentCountUpdate,
    handleTitleBarOverlayUpdate,
    resolveProfileUploadsAppDataDir,
};

bootstrap.registerService("schemeAndIpc", schemeAndIpcApi);
bootstrap.registerService("getActiveProfileName", getActiveProfileName);

module.exports = schemeAndIpcApi;
