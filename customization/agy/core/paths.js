"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");

const WRITABLE_PROBE_TTL_MS = 60 * 1000;
const _writableDirCache = new Map(); // resolvedDir -> expiresAt (positive results only)
const _pointerCfgCache = new Map(); // filePath -> { sig, value }

/**
 * Check synchronously if a directory can be created and written to.
 * Positive results are cached (TTL + existence re-check) so hot paths never re-create probe files.
 */
function isWritableDirSync(dirPath) {
    if (!dirPath || typeof dirPath !== "string") return false;
    const key = path.resolve(dirPath);
    const cachedUntil = _writableDirCache.get(key);
    if (cachedUntil && cachedUntil > Date.now()) {
        try {
            if (fs.statSync(key).isDirectory()) return true;
        } catch {}
        _writableDirCache.delete(key);
    }
    try {
        fs.mkdirSync(key, { recursive: true });
        const probe = path.join(key, `.agy_probe_${process.pid}_${Math.random().toString(16).slice(2, 8)}`);
        fs.writeFileSync(probe, "1", "utf8");
        fs.unlinkSync(probe);
        _writableDirCache.set(key, Date.now() + WRITABLE_PROBE_TTL_MS);
        return true;
    } catch {
        _writableDirCache.delete(key);
        return false;
    }
}

function statSignatureSync(fp) {
    try {
        const st = fs.statSync(fp);
        if (!st.isFile()) return "";
        return `${st.size}:${st.mtimeMs}:${st.ctimeMs}:${st.ino}`;
    } catch {
        return "";
    }
}

function invalidatePathsCaches() {
    _writableDirCache.clear();
    _pointerCfgCache.clear();
}

/**
 * Platform-native AppData / XDG config root without requiring Electron app initialization.
 */
function getFallbackAppDataDir() {
    if (process.platform === "win32") {
        return process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
    }
    if (process.platform === "darwin") {
        return path.join(os.homedir(), "Library", "Application Support");
    }
    return process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
}

/**
 * Canonical AppData root directory, preferring Electron's `app.getPath("appData")` when available.
 */
function getAppDataRoot() {
    try {
        const appRef = require("electron")?.app;
        if (appRef && typeof appRef.getPath === "function") {
            const p = appRef.getPath("appData");
            if (p) return p;
        }
    } catch {}
    return getFallbackAppDataDir();
}

/**
 * Shared Antigravity config root directory (`<AppData>/Antigravity`).
 */
function getSharedAppDir() {
    return path.join(getAppDataRoot(), "Antigravity");
}

function resolveBaseAppConfigDir(pathsMod = null, fallbackUserData = "") {
    if (pathsMod && typeof pathsMod.getSharedConfigDir === "function") {
        try {
            const shared = pathsMod.getSharedConfigDir();
            if (shared) return shared;
        } catch {}
    }
    if (fallbackUserData) return fallbackUserData;
    try {
        const appRef = require("electron")?.app;
        if (appRef && typeof appRef.getPath === "function") {
            const ud = appRef.getPath("userData");
            if (ud) return ud;
        }
    } catch {}
    return getSharedAppDir();
}

function readPointerWallpaperConfigSync(dirPath) {
    if (!dirPath) return null;
    const fp = path.join(dirPath, "wallpaper_config.json");
    const sig = statSignatureSync(fp);
    if (!sig) {
        _pointerCfgCache.delete(fp);
        return null;
    }
    const cached = _pointerCfgCache.get(fp);
    if (cached && cached.sig === sig) return cached.value;
    let value = null;
    try {
        const parsed = JSON.parse(fs.readFileSync(fp, "utf8"));
        value = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
    } catch {
        value = null;
    }
    _pointerCfgCache.set(fp, { sig, value });
    return value;
}

/**
 * Resolve shared config directory, prioritizing `AGY_CONFIG_DIR` or portable patcher `user_config/` pointer in `wallpaper_config.json`.
 */
function resolveSharedConfigDir(pathsMod = null, fallbackUserData = "") {
    const envOverride = String(process.env.AGY_CONFIG_DIR || "").trim();
    if (envOverride && path.isAbsolute(envOverride)) {
        const resolvedEnv = path.resolve(envOverride);
        if (isWritableDirSync(resolvedEnv) || fs.existsSync(resolvedEnv)) {
            return resolvedEnv;
        }
    }
    const baseDir = resolveBaseAppConfigDir(pathsMod, fallbackUserData);
    const pointer = readPointerWallpaperConfigSync(baseDir);
    if (pointer && typeof pointer.userConfigDir === "string" && pointer.userConfigDir.trim()) {
        const candidate = path.resolve(pointer.userConfigDir.trim());
        if (path.isAbsolute(candidate) && fs.existsSync(candidate) && isWritableDirSync(candidate)) {
            return candidate;
        }
    }
    return baseDir;
}

function getPatcherRootDir(pathsMod = null, fallbackUserData = "") {
    const envRoot = String(process.env.AGY_PATCHER_ROOT || "").trim();
    if (envRoot && path.isAbsolute(envRoot) && fs.existsSync(envRoot)) {
        return path.resolve(envRoot);
    }
    const baseDir = resolveBaseAppConfigDir(pathsMod, fallbackUserData);
    const cfgDir = resolveSharedConfigDir(pathsMod, fallbackUserData);
    for (const d of [cfgDir, baseDir]) {
        const ptr = readPointerWallpaperConfigSync(d);
        if (ptr && typeof ptr.patcherRootDir === "string" && ptr.patcherRootDir.trim()) {
            const p = path.resolve(ptr.patcherRootDir.trim());
            if (path.isAbsolute(p) && fs.existsSync(p)) return p;
        }
    }
    if (cfgDir && path.basename(cfgDir).toLowerCase() === "user_config") {
        const parent = path.dirname(cfgDir);
        if (fs.existsSync(parent)) return parent;
    }
    return "";
}

function getDevDumpsDir(pathsMod = null, fallbackUserData = "") {
    const rootDir = getPatcherRootDir(pathsMod, fallbackUserData);
    if (rootDir) {
        const candidate = path.join(rootDir, "dev_dumps");
        if (isWritableDirSync(candidate)) return candidate;
    }
    const cfgDir = resolveSharedConfigDir(pathsMod, fallbackUserData);
    const fallback = path.join(cfgDir, "dev_dumps");
    try { fs.mkdirSync(fallback, { recursive: true }); } catch {}
    return fallback;
}

/**
 * Normalize account/profile identifiers to lowercase `[a-z0-9_-]`.
 */
function sanitizeId(raw, defaultId = "default") {
    const s = String(raw || "").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
    return s || defaultId;
}

function getSystemDriveRoot() {
    const raw = String(process.env.SystemDrive || process.env.SYSTEMDRIVE || "C:").trim().replace(/[\\/]+$/, "");
    return raw || "C:";
}

/**
 * Root directory for Windows isolated account sandboxes (`%PROGRAMDATA%\AntigravityAccounts`).
 */
function getAccountsDataRoot() {
    const progData = String(
        process.env.PROGRAMDATA ||
        process.env.ProgramData ||
        `${getSystemDriveRoot()}\\ProgramData`
    ).trim();
    return path.join(progData || "C:\\ProgramData", "AntigravityAccounts");
}

module.exports = {
    isWritableDirSync,
    statSignatureSync,
    invalidatePathsCaches,
    getFallbackAppDataDir,
    getAppDataRoot,
    getSharedAppDir,
    resolveBaseAppConfigDir,
    resolveSharedConfigDir,
    getPatcherRootDir,
    getDevDumpsDir,
    sanitizeId,
    getSystemDriveRoot,
    getAccountsDataRoot,
};
