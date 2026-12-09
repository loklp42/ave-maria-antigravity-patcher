"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const zlib = require("zlib");
const {
    resolveBaseAppConfigDir,
    resolveSharedConfigDir,
    getPatcherRootDir,
    getDevDumpsDir,
    isWritableDirSync,
    statSignatureSync,
    invalidatePathsCaches,
} = require("../core/paths");
const { atomicWriteFileSync } = require("../core/storage");
const { fetchSafePublicHttpsJson } = require("../core/netSecurity");
const { MAX_SHADER_CODE_BYTES, SHADER_PRESET_IDS } = require("../core/colorContrast");
const bootstrap = require("../core/bootstrap");
const proxyForwarding = require("./proxyForwarding");

let electronApp = null;
let electronNativeImage = null;
try {
    const el = require("electron");
    electronApp = el?.app || null;
    electronNativeImage = el?.nativeImage || null;
} catch {}
let _nativeImageProvider = null;
let _nativeImageIsBgra = null;

function setNativeImageProvider(provider) {
    _nativeImageProvider = provider || null;
    _nativeImageIsBgra = null;
}

function getNativeImageApi() {
    return _nativeImageProvider || electronNativeImage || null;
}

let _pathsProvider = null;
const _ensuredConfigDirs = new Set();
let _appearanceConfigCache = { path: "", sig: "", value: null };
let _appearanceConfigGeneration = 0;
let _wallpaperCfgCache = { key: "", sig: "", dir: "", parsed: null };
let _customFontsCache = { dir: "", sig: "", list: null };
const _presetRecordCache = new Map(); // filePath -> { sig, record }
let _presetsListCache = { dir: "", dirSig: "", list: null };

function invalidateAppearanceConfigCache() {
    _appearanceConfigCache = { path: "", sig: "", value: null };
    _appearanceConfigGeneration += 1;
    _wallpaperCfgCache = { key: "", sig: "", dir: "", parsed: null };
    _presetsListCache = { dir: "", dirSig: "", list: null };
    _presetRecordCache.clear();
    _customFontsCache = { dir: "", sig: "", list: null };
}

function getAppearanceConfigGeneration() {
    return _appearanceConfigGeneration;
}

function setPathsProvider(fnOrObj) {
    _pathsProvider = fnOrObj || null;
    _ensuredConfigDirs.clear();
    invalidatePathsCaches();
    invalidateAppearanceConfigCache();
}

function getPathsMod() {
    return _pathsProvider || bootstrap.getService("paths") || null;
}

function getFallbackUserDataDir() {
    try { return require("electron")?.app?.getPath?.("userData") || ""; } catch { return ""; }
}

const DEFAULT_WALLPAPER_DIR = "C:\\Program Files (x86)\\Steam\\steamapps\\workshop\\content\\431960";
const VIDEO_EXTS = new Set([".mp4", ".webm", ".m4v", ".mov"]);
const IMAGE_EXTS = new Set([".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp"]);
const FONT_EXTS = new Set([".ttf", ".otf", ".woff", ".woff2"]);
const MAX_VIDEO_DURATION_SEC = Infinity;
const MAX_VIDEO_SIZE_BYTES = Infinity;
const MAX_FONT_SIZE_BYTES = 25 * 1024 * 1024;
const MAX_PKG_TOC_BYTES = 16 * 1024 * 1024;
const MAX_TEX_DECODE_BYTES = 256 * 1024 * 1024;
const TEX_CACHE_MAX_FILES = 64;
const WE_TEX_SKIP_PATH_RE = /(^|\/)(masks?|effects?|particles?|util|shaders?)(\/|$)/i;
const PREVIEW_FILE_RE = /^preview\./i;
const NSFW_REGEX = /\b(18\+|nsfw|hentai|r-?18|ecchi|lewd|nude|naked|x-?ray|uncensored|erotic|porn|sex|boobs|ahegao|oppai|milf)\b/i;

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const FTYP_MAGIC = Buffer.from("ftyp");

const MIME_TYPES = {
    ".mp4": "video/mp4",
    ".m4v": "video/mp4",
    ".webm": "video/webm",
    ".mov": "video/quicktime",
    ".gif": "image/gif",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".bmp": "image/bmp",
};

const FONT_MIME_TYPES = {
    ".ttf": "font/ttf",
    ".otf": "font/otf",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
};

const FONT_FORMAT_HINTS = {
    ".ttf": "truetype",
    ".otf": "opentype",
    ".woff": "woff",
    ".woff2": "woff2",
};

const LIGHT_DEFAULT_TINT_RGB = "250, 251, 254";
const LIGHT_DEFAULT_BG_HEX = "#fafbfe";
const DARK_DEFAULT_BG_HEX = "#0c0e14";
const LIGHT_DEFAULT_TEXT_HEX = "#111827";
const DARK_DEFAULT_TEXT_HEX = "#f8fafc";
const LIGHT_DEFAULT_ACCENT_HEX = "#2563eb";
const DARK_DEFAULT_ACCENT_HEX = "#60a5fa";

const BASE_THEME = {
    label: "Antigravity",
    accentRgb: "96, 165, 250",
    tintRgb: "12, 14, 20",
    uiFont: "'Segoe UI Variable', 'Segoe UI', 'Ubuntu', 'Cantarell', 'Noto Sans', system-ui, sans-serif",
    monoFont: "'Cascadia Code', 'JetBrains Mono', 'Fira Code', Consolas, 'DejaVu Sans Mono', monospace",
    fontSize: "14px",
};

let cachedWallpapers = null;

function getActiveProfile() {
    const pm = getPathsMod();
    if (pm && typeof pm.getActiveProfileName === "function") {
        return pm.getActiveProfileName() || "default";
    }
    return "default";
}

const SETTINGS_BUNDLE_SCHEMA = "ave-maria-agy-settings-v1";
const THEME_BUNDLE_SCHEMA = "ave-maria-agy-theme-v1";
const VALID_BG_MODES = new Set(["wallpaper", "shader", "solid"]);
const VALID_SHADER_PRESET_ID_SET = new Set([...SHADER_PRESET_IDS, "custom"]);
const THEME_APPEARANCE_KEYS = new Set([
    "themeMode", "uiContrast", "autoContrast", "adaptiveAccent",
    "panelAlpha", "panelBlurPx", "lumaBoost", "reduceBackdropBlur", "reduceMotion",
    "bgMode", "wallpaperEnabled", "shaderPresetId", "shaderCustomCode", "shaderSpeed", "shaderScale", "shaderReactivity",
    "staticWallpaperMode", "videoFit", "playbackRate", "dim", "videoBlur", "videoSat", "videoContrast",
    "fontSizePx", "radiusPx", "uiFontChoice",
    "parallaxEnabled", "parallaxStrength",
    "weatherMode", "weatherIntensity", "weatherSoundEnabled", "weatherVolume", "weatherCity",
    "useCustomBg", "useCustomText", "darkUseCustomBg", "darkUseCustomText", "lightUseCustomBg", "lightUseCustomText",
    "customAccentHex", "customBgHex", "customTextHex",
    "darkCustomAccentHex", "darkCustomBgHex", "darkCustomTextHex",
    "lightCustomAccentHex", "lightCustomBgHex", "lightCustomTextHex",
    "accentRgb", "tintRgb",
]);

function getUserConfigDirNoCreate() {
    return resolveSharedConfigDir(getPathsMod(), getFallbackUserDataDir());
}

function ensureDirOnce(dir) {
    if (!dir) return;
    if (_ensuredConfigDirs.has(dir)) {
        try {
            if (fs.statSync(dir).isDirectory()) return;
        } catch {}
        _ensuredConfigDirs.delete(dir);
    }
    try {
        fs.mkdirSync(dir, { recursive: true });
        _ensuredConfigDirs.add(dir);
    } catch {}
}

function getUserConfigDir() {
    const dir = getUserConfigDirNoCreate();
    ensureDirOnce(dir);
    return dir;
}

function getPresetsDir() {
    const dir = path.join(getUserConfigDir(), "presets");
    ensureDirOnce(dir);
    return dir;
}

function getAppearanceConfigPath() {
    return path.join(getUserConfigDirNoCreate(), "agy_appearance.json");
}

function readAppearanceConfig() {
    try {
        const cfgPath = getAppearanceConfigPath();
        const sig = statSignatureSync(cfgPath);
        if (!sig) {
            if (_appearanceConfigCache.path || _appearanceConfigCache.sig) {
                invalidateAppearanceConfigCache();
            }
            return {};
        }
        if (
            _appearanceConfigCache.path === cfgPath &&
            _appearanceConfigCache.sig === sig &&
            _appearanceConfigCache.value
        ) {
            return { ..._appearanceConfigCache.value };
        }
        const parsed = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
        const value = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
        _appearanceConfigCache = { path: cfgPath, sig, value };
        _appearanceConfigGeneration += 1;
        return { ...value };
    } catch {
        return {};
    }
}

function writeAppearanceConfig(cfg) {
    const cfgPath = getAppearanceConfigPath();
    ensureDirOnce(path.dirname(cfgPath));
    atomicWriteFileSync(cfgPath, JSON.stringify(cfg, null, 2), { encoding: "utf8", mode: 0o600, ensureDir: false });
    const sig = statSignatureSync(cfgPath);
    if (sig && cfg && typeof cfg === "object" && !Array.isArray(cfg)) {
        _appearanceConfigCache = { path: cfgPath, sig, value: { ...cfg } };
        _appearanceConfigGeneration += 1;
    } else {
        invalidateAppearanceConfigCache();
    }
}

function parseLibraryFoldersVdf(vdfPath, isWindows = process.platform === "win32") {
    const out = [];
    try {
        if (!vdfPath || !fs.existsSync(vdfPath)) return out;
        const content = fs.readFileSync(vdfPath, "utf8");
        const re = /"path"\s+"([^"]+)"/gi;
        let m;
        while ((m = re.exec(content)) !== null) {
            const rawLib = m[1].replace(/\\\\/g, isWindows ? "\\" : "/");
            const lib = isWindows ? rawLib : rawLib.replace(/\\/g, "/");
            if (lib && fs.existsSync(lib) && !out.includes(lib)) {
                out.push(lib);
            }
        }
    } catch {}
    return out;
}

function findSteamWorkshopDirsFromRoots(steamRoots, isWindows = process.platform === "win32") {
    const libraries = [];
    for (const root of steamRoots) {
        if (!root || !fs.existsSync(root)) continue;
        if (!libraries.includes(root)) libraries.push(root);
        const vdfPath = path.join(root, "steamapps", "libraryfolders.vdf");
        for (const lib of parseLibraryFoldersVdf(vdfPath, isWindows)) {
            if (!libraries.includes(lib)) libraries.push(lib);
        }
    }
    const workshops = [];
    for (const lib of libraries) {
        const ws = path.join(lib, "steamapps", "workshop", "content", "431960");
        if (fs.existsSync(ws) && !workshops.includes(ws)) {
            workshops.push(ws);
        }
    }
    return workshops;
}

function findLinuxSteamWorkshopDir() {
    const home = os.homedir();
    const steamRoots = [
        path.join(home, ".local", "share", "Steam"),
        path.join(home, ".steam", "steam"),
        path.join(home, ".steam", "root"),
        path.join(home, ".var", "app", "com.valvesoftware.Steam", ".local", "share", "Steam"),
        path.join(home, ".var", "app", "com.valvesoftware.Steam", ".steam", "steam"),
        path.join(home, "snap", "steam", "common", ".local", "share", "Steam"),
    ];
    return findSteamWorkshopDirsFromRoots(steamRoots, false)[0] || "";
}

function findWindowsSteamWorkshopDirs() {
    const steamRoots = [
        "C:\\Program Files (x86)\\Steam",
        "C:\\Steam",
        "D:\\Steam",
    ];
    const dirs = findSteamWorkshopDirsFromRoots(steamRoots, true);
    if (dirs.length === 0 && DEFAULT_WALLPAPER_DIR && fs.existsSync(DEFAULT_WALLPAPER_DIR)) {
        dirs.push(DEFAULT_WALLPAPER_DIR);
    }
    return dirs;
}

function readWallpaperConfigFile() {
    const candidates = [
        resolveSharedConfigDir(getPathsMod(), getFallbackUserDataDir()),
        resolveBaseAppConfigDir(getPathsMod(), getFallbackUserDataDir()),
    ];
    const cacheKey = candidates.filter(Boolean).join("|");
    if (_wallpaperCfgCache.key === cacheKey && _wallpaperCfgCache.sig) {
        const curSig = candidates.map((d) => (d ? (statSignatureSync(path.join(d, "wallpaper_config.json")) || "-") : "")).join("|");
        if (curSig === _wallpaperCfgCache.sig) {
            return {
                dir: _wallpaperCfgCache.dir,
                parsed: _wallpaperCfgCache.parsed ? { ..._wallpaperCfgCache.parsed } : null,
            };
        }
    }
    const seen = new Set();
    const sigParts = [];
    for (const dir of candidates) {
        if (!dir || seen.has(dir)) { sigParts.push(""); continue; }
        seen.add(dir);
        try {
            const cfgPath = path.join(dir, "wallpaper_config.json");
            const sig = statSignatureSync(cfgPath);
            sigParts.push(sig || "-");
            if (sig) {
                const parsed = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
                if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
                    _wallpaperCfgCache = { key: cacheKey, sig: sigParts.join("|"), dir, parsed };
                    return { dir, parsed: { ...parsed } };
                }
            }
        } catch {}
    }
    _wallpaperCfgCache = { key: cacheKey, sig: sigParts.join("|"), dir: candidates[0] || "", parsed: null };
    return { dir: candidates[0] || "", parsed: null };
}

function getWallpaperDirs() {
    const dirs = [];
    const addDir = (d) => {
        if (typeof d === "string" && d && fs.existsSync(d) && !dirs.includes(d)) {
            dirs.push(d);
        }
    };
    try {
        const { parsed } = readWallpaperConfigFile();
        if (parsed && parsed.wallpaperDir && fs.existsSync(parsed.wallpaperDir)) {
            addDir(parsed.wallpaperDir);
            // If configured path is a Steam 431960 workshop folder, also include sibling Steam libraries
            if (path.basename(parsed.wallpaperDir) === "431960") {
                const steamAppsDir = path.resolve(parsed.wallpaperDir, "..", "..", "..");
                const vdfPath = path.join(steamAppsDir, "libraryfolders.vdf");
                for (const lib of parseLibraryFoldersVdf(vdfPath, process.platform === "win32")) {
                    addDir(path.join(lib, "steamapps", "workshop", "content", "431960"));
                }
            }
            return dirs;
        }
    } catch {}
    if (process.platform === "win32") {
        for (const d of findWindowsSteamWorkshopDirs()) addDir(d);
        return dirs;
    }
    if (process.platform === "linux") {
        const linuxWs = findLinuxSteamWorkshopDir();
        if (linuxWs) addDir(linuxWs);
    }
    return dirs;
}

function getWallpaperDir() {
    return getWallpaperDirs()[0] || "";
}

function parseMp4Metadata(filePath, baseOffset = 0, byteLen = 0) {
    let fd;
    let duration = -1;
    let width = 0;
    let height = 0;
    try {
        fd = fs.openSync(filePath, "r");
        const statSize = byteLen || fs.fstatSync(fd).size;
        for (const chunkStart of [0, Math.max(0, statSize - 524288)]) {
            const readLen = Math.min(524288, statSize - chunkStart);
            if (readLen <= 32) continue;
            const buf = Buffer.alloc(readLen);
            fs.readSync(fd, buf, 0, readLen, baseOffset + chunkStart);

            if (duration < 0) {
                let idx = 0;
                while ((idx = buf.indexOf("mvhd", idx)) !== -1) {
                    if (idx >= 4 && idx + 28 <= buf.length) {
                        const version = buf[idx + 4];
                        if (version === 0) {
                            const ts = buf.readUInt32BE(idx + 16);
                            const dur = buf.readUInt32BE(idx + 20);
                            if (ts > 0 && dur > 0 && dur / ts < 86400) { duration = Math.round(dur / ts); break; }
                        } else if (version === 1 && idx + 36 <= buf.length) {
                            const ts = buf.readUInt32BE(idx + 24);
                            const dur = Number(buf.readBigUInt64BE(idx + 28));
                            if (ts > 0 && dur > 0 && dur / ts < 86400) { duration = Math.round(dur / ts); break; }
                        }
                    }
                    idx += 4;
                }
            }

            if (width === 0 || height === 0) {
                let idx = 0;
                while ((idx = buf.indexOf("tkhd", idx)) !== -1) {
                    if (idx >= 4 && idx + 88 <= buf.length) {
                        const version = buf[idx + 4];
                        const wOff = version === 1 ? idx + 92 : idx + 80;
                        const hOff = version === 1 ? idx + 96 : idx + 84;
                        if (hOff + 4 <= buf.length) {
                            const w = Math.round(buf.readUInt32BE(wOff) / 65536);
                            const h = Math.round(buf.readUInt32BE(hOff) / 65536);
                            if (w >= 160 && w <= 16384 && h >= 120 && h <= 16384) { width = w; height = h; break; }
                        }
                    }
                    idx += 4;
                }
            }
            if (duration >= 0 && width > 0 && height > 0) break;
        }
    } catch {} finally {
        if (fd !== undefined) { try { fs.closeSync(fd); } catch {} }
    }
    return { duration, width, height };
}

function parseImageDimensions(filePath, baseOffset = 0, byteLen = 0) {
    let fd;
    try {
        fd = fs.openSync(filePath, "r");
        const readLen = Math.min(65536, byteLen || fs.fstatSync(fd).size);
        if (readLen < 24) return { width: 0, height: 0 };
        const buf = Buffer.alloc(readLen);
        fs.readSync(fd, buf, 0, readLen, baseOffset);
        if (buf.subarray(0, 8).equals(PNG_MAGIC)) {
            return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
        }
        if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) {
            return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
        }
        if (readLen >= 30 && buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") {
            const chunk = buf.subarray(12, 16).toString("ascii");
            if (chunk === "VP8 " && readLen >= 30) {
                return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
            }
            if (chunk === "VP8L" && readLen >= 25) {
                const bits = buf.readUInt32LE(21);
                return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
            }
            if (chunk === "VP8X" && readLen >= 30) {
                return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
            }
        }
        if (buf[0] === 0xff && buf[1] === 0xd8) {
            let pos = 2;
            while (pos + 9 < buf.length) {
                if (buf[pos] !== 0xff) { pos++; continue; }
                const marker = buf[pos + 1];
                if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
                    return { width: buf.readUInt16BE(pos + 7), height: buf.readUInt16BE(pos + 5) };
                }
                if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) pos += 2;
                else {
                    const segLen = buf.readUInt16BE(pos + 2);
                    if (segLen < 2) break;
                    pos += 2 + segLen;
                }
            }
        }
    } catch {} finally {
        if (fd !== undefined) { try { fs.closeSync(fd); } catch {} }
    }
    return { width: 0, height: 0 };
}

function classifyResolution(width, height) {
    if (!width || !height) return { resLabel: "", isLowRes: false };
    const isPortrait = height > width * 1.15;
    const isLowRes = width < 1280 || height < 720 || isPortrait;
    let resLabel = "";
    if (width >= 3800 || height >= 2100) resLabel = "4K";
    else if (width >= 2500 || height >= 1400) resLabel = "2K";
    else if (width >= 1900 || height >= 1050) resLabel = "1080p";
    else if (width >= 1260 || height >= 700) resLabel = "720p";
    else resLabel = Math.min(width, height) + "p";
    return { resLabel, isLowRes };
}

function getCustomWallpaperDir() {
    try {
        const { dir: sharedDir, parsed } = readWallpaperConfigFile();
        if (parsed && typeof parsed.customWallpaperDir === "string" && parsed.customWallpaperDir.trim()) {
            const customDir = parsed.customWallpaperDir.trim();
            try { fs.mkdirSync(customDir, { recursive: true }); } catch {}
            return customDir;
        }
        const rootDir = getPatcherRootDir(getPathsMod(), getFallbackUserDataDir());
        if (rootDir) {
            const sibling = path.join(rootDir, "custom_wallpapers");
            if (isWritableDirSync(sibling)) return sibling;
        }
        const fallback = path.join(sharedDir || getUserConfigDir(), "custom_wallpapers");
        try { fs.mkdirSync(fallback, { recursive: true }); } catch {}
        return fallback;
    } catch {}
    return "";
}

function getCustomFontsDir() {
    try {
        const customWpDir = getCustomWallpaperDir();
        if (customWpDir && path.basename(customWpDir).toLowerCase() === "custom_wallpapers") {
            const sibling = path.join(path.dirname(customWpDir), "custom_fonts");
            if (isWritableDirSync(sibling)) {
                return sibling;
            }
        }
        const sharedDir = getUserConfigDir();
        const fallback = path.join(sharedDir, "custom_fonts");
        try { fs.mkdirSync(fallback, { recursive: true }); } catch {}
        return fallback;
    } catch {}
    return "";
}
function sanitizeFontFileName(rawName) {
    if (typeof rawName !== "string") return "";
    const trimmed = rawName.trim();
    if (!trimmed || trimmed.includes("\0")) return "";
    const base = path.basename(trimmed);
    if (!base || base === "." || base === ".." || base.includes("/") || base.includes("\\")) return "";
    const ext = path.extname(base).toLowerCase();
    if (!FONT_EXTS.has(ext)) return "";
    const rawStem = base.slice(0, base.length - ext.length);
    let stem = rawStem
        .replace(/[^\p{L}\p{N} _.-]/gu, "_")
        .replace(/^\.+/, "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 80);
    if (!stem) {
        stem = "font_" + crypto.createHash("sha256").update(base).digest("hex").slice(0, 8);
    }
    return stem + ext;
}

function deriveFontFamilyName(fileName) {
    const ext = path.extname(String(fileName || "")).toLowerCase();
    const stem = path.basename(String(fileName || ""), ext);
    let clean = stem
        .replace(/_/g, " ")
        .replace(/[^\p{L}\p{N} .-]/gu, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 60);
    if (!clean) {
        clean = "CustomFont " + crypto.createHash("sha256").update(String(fileName || "")).digest("hex").slice(0, 6);
    }
    return clean;
}

function scanCustomFonts(fontsDir = getCustomFontsDir()) {
    if (!fontsDir || !fs.existsSync(fontsDir)) return [];
    const dirSig = statSignatureSync(fontsDir);
    if (dirSig && _customFontsCache.dir === fontsDir && _customFontsCache.sig === dirSig && Array.isArray(_customFontsCache.list)) {
        return _customFontsCache.list.map((f) => ({ ...f }));
    }
    let entries = [];
    try { entries = fs.readdirSync(fontsDir, { withFileTypes: true }); } catch { return []; }
    const results = [];
    const usedFamilies = new Set();
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
        if (e.isSymbolicLink && e.isSymbolicLink()) continue;
        if (!e.isFile()) continue;
        const ext = path.extname(e.name).toLowerCase();
        if (!FONT_EXTS.has(ext)) continue;
        const fullPath = path.join(fontsDir, e.name);
        let size = 0;
        try {
            const st = fs.lstatSync(fullPath);
            if (!st.isFile() || st.isSymbolicLink()) continue;
            size = st.size;
        } catch { continue; }
        if (size <= 0 || size > MAX_FONT_SIZE_BYTES) continue;

        const baseFamily = deriveFontFamilyName(e.name);
        let family = baseFamily;
        let suffix = 2;
        while (usedFamilies.has(family.toLowerCase())) {
            family = `${baseFamily} ${suffix++}`;
        }
        usedFamilies.add(family.toLowerCase());

        results.push({
            id: "font_" + e.name,
            fileName: e.name,
            name: path.basename(e.name, ext),
            family,
            cssValue: `'${family}', 'Segoe UI', system-ui, sans-serif`,
            ext,
            format: FONT_FORMAT_HINTS[ext] || "truetype",
            mime: FONT_MIME_TYPES[ext] || "application/octet-stream",
            urlPath: "/fonts/" + encodeURIComponent(e.name),
            size,
        });
    }
    if (dirSig) {
        _customFontsCache = { dir: fontsDir, sig: dirSig, list: results.map((f) => ({ ...f })) };
    }
    return results;
}

function resolveCustomFontFile(rawFileName, fontsDir = getCustomFontsDir()) {
    if (!fontsDir || typeof rawFileName !== "string") return null;
    let decoded = "";
    try { decoded = decodeURIComponent(rawFileName); } catch { return null; }
    if (!decoded || decoded.includes("\0") || decoded.includes("/") || decoded.includes("\\") || decoded === "." || decoded === "..") {
        return null;
    }
    const ext = path.extname(decoded).toLowerCase();
    if (!FONT_EXTS.has(ext)) return null;
    const rootResolved = path.resolve(fontsDir);
    const fullPath = path.resolve(rootResolved, decoded);
    const rel = path.relative(rootResolved, fullPath);
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel) || rel.includes(path.sep)) return null;
    try {
        const st = fs.lstatSync(fullPath);
        if (!st.isFile() || st.isSymbolicLink()) return null;
        if (st.size <= 0 || st.size > MAX_FONT_SIZE_BYTES) return null;
        return {
            filePath: fullPath,
            fileName: decoded,
            ext,
            mime: FONT_MIME_TYPES[ext] || "application/octet-stream",
            size: st.size,
        };
    } catch {
        return null;
    }
}

function isValidFontMagicBytes(buf, ext) {
    if (!Buffer.isBuffer(buf) || buf.length < 4) return false;
    const e = String(ext || "").toLowerCase();
    const b0 = buf[0], b1 = buf[1], b2 = buf[2], b3 = buf[3];
    if (e === ".ttf") {
        return (
            (b0 === 0x00 && b1 === 0x01 && b2 === 0x00 && b3 === 0x00) ||
            (b0 === 0x74 && b1 === 0x72 && b2 === 0x75 && b3 === 0x65) || // "true"
            (b0 === 0x74 && b1 === 0x79 && b2 === 0x70 && b3 === 0x31) || // "typ1"
            (b0 === 0x74 && b1 === 0x74 && b2 === 0x63 && b3 === 0x66)    // "ttcf"
        );
    }
    if (e === ".otf") {
        return (
            (b0 === 0x4f && b1 === 0x54 && b2 === 0x54 && b3 === 0x4f) || // "OTTO"
            (b0 === 0x00 && b1 === 0x01 && b2 === 0x00 && b3 === 0x00)
        );
    }
    if (e === ".woff") {
        return b0 === 0x77 && b1 === 0x4f && b2 === 0x46 && b3 === 0x46; // "wOFF"
    }
    if (e === ".woff2") {
        return b0 === 0x77 && b1 === 0x4f && b2 === 0x46 && b3 === 0x32; // "wOF2"
    }
    return false;
}

function saveCustomFontBuffer(rawFileName, buf, fontsDir = getCustomFontsDir()) {
    if (!fontsDir || !Buffer.isBuffer(buf) || buf.length <= 0 || buf.length > MAX_FONT_SIZE_BYTES) {
        return null;
    }
    const cleanName = sanitizeFontFileName(rawFileName);
    if (!cleanName) return null;
    const ext = path.extname(cleanName).toLowerCase();
    if (!isValidFontMagicBytes(buf, ext)) return null;
    try { fs.mkdirSync(fontsDir, { recursive: true }); } catch {}
    const rootResolved = path.resolve(fontsDir);
    const dstPath = path.resolve(rootResolved, cleanName);
    const rel = path.relative(rootResolved, dstPath);
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel) || rel.includes(path.sep)) return null;
    atomicWriteFileSync(dstPath, buf, { ensureDir: false });
    _customFontsCache = { dir: "", sig: "", list: null };
    const fonts = scanCustomFonts(fontsDir);
    return fonts.find((f) => f.fileName === cleanName) || null;
}

function scanCustomWallpapers(customDir, results) {
    if (!customDir || !fs.existsSync(customDir)) return;
    const collect = (dir, depth) => {
        let entries = [];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const e of entries) {
            if (e.isSymbolicLink && e.isSymbolicLink()) continue;
            const fullPath = path.join(dir, e.name);
            if (e.isDirectory() && depth < 1) {
                collect(fullPath, depth + 1);
                continue;
            }
            if (!e.isFile()) continue;
            const ext = path.extname(e.name).toLowerCase();
            let size = 0;
            try { size = fs.statSync(fullPath).size; } catch { continue; }
            if (size <= 0) continue;

            if (IMAGE_EXTS.has(ext)) {
                results.push({
                    index: results.length,
                    id: "custom_" + e.name,
                    name: path.basename(e.name, ext),
                    folder: "custom",
                    source: "custom",
                    kind: "image",
                    duration: null,
                    width: 0,
                    height: 0,
                    resLabel: ext === ".gif" ? "GIF" : "IMG",
                    isLowRes: false,
                    isMature: NSFW_REGEX.test(e.name),
                    mime: MIME_TYPES[ext] || "image/jpeg",
                    filePath: fullPath,
                    offset: 0,
                    size,
                });
            } else if (VIDEO_EXTS.has(ext)) {
                const meta = parseMp4Metadata(fullPath, 0, size);
                const { resLabel, isLowRes } = classifyResolution(meta.width, meta.height);
                results.push({
                    index: results.length,
                    id: "custom_" + e.name,
                    name: path.basename(e.name, ext),
                    folder: "custom",
                    source: "custom",
                    kind: "video",
                    duration: meta.duration > 0 ? meta.duration : null,
                    width: meta.width,
                    height: meta.height,
                    resLabel: resLabel || "VIDEO",
                    isLowRes,
                    isMature: NSFW_REGEX.test(e.name),
                    mime: MIME_TYPES[ext] || "video/mp4",
                    filePath: fullPath,
                    offset: 0,
                    size,
                });
            }
        }
    };
    collect(customDir, 0);
}

function isHighQualitySceneMedia(width, height) {
    if (!width || !height) return false;
    return (width >= 960 && height >= 540) || (width >= 540 && height >= 960) || (width >= 720 && height >= 720);
}

function readPkgEntries(fd, pkgSize) {
    if (!Number.isFinite(pkgSize) || pkgSize < 12) return { dataStart: 0, items: [] };
    let bufLen = Math.min(pkgSize, 65536);
    let hdr = Buffer.alloc(bufLen);
    let br = fs.readSync(fd, hdr, 0, bufLen, 0);
    if (br < 8) return { dataStart: 0, items: [] };
    let pos = 0;
    const verLen = hdr.readUInt32LE(pos);
    if (verLen > 1024 || 4 + verLen + 4 > pkgSize) return { dataStart: 0, items: [] };
    pos += 4 + verLen;
    if (pos + 4 > br) {
        const nextLen = Math.min(pkgSize, Math.min(MAX_PKG_TOC_BYTES, pos + 65536));
        if (nextLen <= br) return { dataStart: 0, items: [] };
        const bigger = Buffer.alloc(nextLen);
        hdr.copy(bigger, 0, 0, br);
        br += fs.readSync(fd, bigger, br, nextLen - br, br);
        hdr = bigger;
        bufLen = br;
    }
    const count = hdr.readUInt32LE(pos);
    pos += 4;
    if (count > 200000) return { dataStart: 0, items: [] };
    const items = [];
    for (let i = 0; i < count; i++) {
        if (pos + 4 > br || (pos + 4 <= br && pos + 4 + hdr.readUInt32LE(pos) + 8 > br)) {
            const needMin = pos + 4 <= br ? pos + 4 + Math.min(4096, hdr.readUInt32LE(pos)) + 8 : pos + 4096;
            const maxAllow = Math.min(pkgSize, MAX_PKG_TOC_BYTES);
            const nextLen = Math.min(maxAllow, Math.max(br * 2, needMin));
            if (nextLen <= br) break;
            const bigger = Buffer.alloc(nextLen);
            hdr.copy(bigger, 0, 0, br);
            const extra = fs.readSync(fd, bigger, br, nextLen - br, br);
            if (extra <= 0) break;
            hdr = bigger;
            br += extra;
        }
        if (pos + 4 > br) break;
        const nLen = hdr.readUInt32LE(pos);
        pos += 4;
        if (nLen > 4096 || pos + nLen + 8 > br) break;
        const name = hdr.toString("utf8", pos, pos + nLen);
        pos += nLen;
        const off = hdr.readUInt32LE(pos);
        pos += 4;
        const len = hdr.readUInt32LE(pos);
        pos += 4;
        items.push({ name, off, len });
    }
    const dataStart = pos;
    const valid = [];
    for (const it of items) {
        if (it.len > 0 && dataStart + it.off + it.len <= pkgSize) {
            valid.push(it);
        }
    }
    return { dataStart, items: valid };
}

function inspectWeTexEntry(fd, absOff, entryLen) {
    if (!Number.isFinite(entryLen) || entryLen < 48) return null;
    const readLen = Math.min(256, entryLen);
    const buf = Buffer.alloc(readLen);
    const br = fs.readSync(fd, buf, 0, readLen, absOff);
    if (br < 48) return null;

    const ftypIdx = buf.indexOf(FTYP_MAGIC);
    if (ftypIdx >= 4 && buf.subarray(0, 4).toString("ascii") !== "TEXV") {
        return { isMp4: true, mp4Off: absOff + ftypIdx - 4, mp4Size: entryLen - (ftypIdx - 4), imgW: 0, imgH: 0 };
    }
    if (buf.subarray(0, 4).toString("ascii") !== "TEXV") return null;
    const verEnd = buf.indexOf(0, 0);
    if (verEnd < 4 || verEnd > 16) return null;
    let p = verEnd + 1;
    if (p + 4 > br || buf.subarray(p, p + 4).toString("ascii") !== "TEXI") return null;
    const texiEnd = buf.indexOf(0, p);
    if (texiEnd < p + 4 || texiEnd + 29 > br) return null;
    p = texiEnd + 1;
    const fmt = buf.readUInt32LE(p);
    const texW = buf.readUInt32LE(p + 8);
    const texH = buf.readUInt32LE(p + 12);
    const imgW = buf.readUInt32LE(p + 16);
    const imgH = buf.readUInt32LE(p + 20);
    p += 28;
    if (p + 8 > br) return null;
    const texb = buf.subarray(p, p + 8).toString("ascii");
    if (!texb.startsWith("TEXB")) return null;
    const texbEnd = buf.indexOf(0, p);
    if (texbEnd < p + 4) return null;
    p = texbEnd + 1;
    if (p + 4 > br) return null;
    p += 4; // imageCount
    if (texb >= "TEXB0003") {
        if (p + 4 > br) return null;
        p += 4; // mipFormat
    }
    if (texb >= "TEXB0004") {
        if (p + 4 > br) return null;
        p += 4; // isVideoMp4
    }
    if (p + 4 > br) return null;
    p += 4; // mipCount

    let mipW = texW;
    let mipH = texH;
    let isLz4 = 0;
    let decompSize = 0;
    let mipLen = 0;
    let mipOff = 0;
    if (texb >= "TEXB0002") {
        if (p + 20 > br) return null;
        mipW = buf.readUInt32LE(p);
        mipH = buf.readUInt32LE(p + 4);
        isLz4 = buf.readUInt32LE(p + 8);
        decompSize = buf.readUInt32LE(p + 12);
        mipLen = buf.readUInt32LE(p + 16);
        mipOff = p + 20;
    } else {
        if (p + 12 > br) return null;
        mipW = buf.readUInt32LE(p);
        mipH = buf.readUInt32LE(p + 4);
        mipLen = buf.readUInt32LE(p + 8);
        mipOff = p + 12;
    }

    if (ftypIdx >= 4) {
        return {
            isMp4: true,
            mp4Off: absOff + ftypIdx - 4,
            mp4Size: entryLen - (ftypIdx - 4),
            imgW,
            imgH,
        };
    }
    if (mipOff <= 0 || mipLen <= 0 || mipOff + mipLen > entryLen) return null;

    const sig = buf.subarray(mipOff, Math.min(br, mipOff + 12));
    let rawMime = "";
    if (sig.length >= 8 && sig.subarray(0, 8).equals(PNG_MAGIC)) rawMime = "image/png";
    else if (sig.length >= 3 && sig[0] === 0xff && sig[1] === 0xd8 && sig[2] === 0xff) rawMime = "image/jpeg";
    else if (sig.length >= 12 && sig.subarray(0, 4).toString("ascii") === "RIFF" && sig.subarray(8, 12).toString("ascii") === "WEBP") rawMime = "image/webp";
    else if (sig.length >= 4 && sig.subarray(0, 3).toString("ascii") === "GIF") rawMime = "image/gif";

    return {
        isMp4: false,
        fmt,
        texW: mipW || texW,
        texH: mipH || texH,
        imgW,
        imgH,
        isLz4,
        decompSize,
        mipLen,
        mipOff,
        absOff: absOff + mipOff,
        rawMime,
    };
}

function parseSceneVec(rawStr, fallback) {
    if (typeof rawStr !== "string") return fallback;
    const parts = rawStr.trim().split(/\s+/).map(Number);
    if (parts.length < 2 || !parts.every((n) => Number.isFinite(n))) return fallback;
    return parts;
}

function parseSceneJsonLayers(fd, dataStart, itemsByLowerName, texInfoByLower) {
    let orthoW = 0;
    let orthoH = 0;
    let clearColor = [12, 14, 20];
    let hasLargeAnimatedPuppet = false;
    const layers = [];
    const sj = itemsByLowerName.get("scene.json");
    if (!sj || sj.len <= 0 || sj.len > 8 * 1024 * 1024) {
        return { orthoW, orthoH, clearColor, layers, hasLargeAnimatedPuppet };
    }
    try {
        const sb = Buffer.alloc(sj.len);
        fs.readSync(fd, sb, 0, sj.len, dataStart + sj.off);
        const scene = JSON.parse(sb.toString("utf8"));
        orthoW = Number(scene?.general?.orthogonalprojection?.width) || 0;
        orthoH = Number(scene?.general?.orthogonalprojection?.height) || 0;
        if (typeof scene?.general?.clearcolor === "string") {
            const cc = parseSceneVec(scene.general.clearcolor, null);
            if (cc && cc.length >= 3) {
                clearColor = [
                    Math.max(0, Math.min(255, Math.round(cc[0] * 255))),
                    Math.max(0, Math.min(255, Math.round(cc[1] * 255))),
                    Math.max(0, Math.min(255, Math.round(cc[2] * 255))),
                ];
            }
        }
        const cw = orthoW > 0 ? orthoW : 1920;
        const ch = orthoH > 0 ? orthoH : 1080;
        const canvasScale = Math.min(1, 3840 / cw, 2160 / ch);

        for (const o of (Array.isArray(scene?.objects) ? scene.objects : [])) {
            if (!o || typeof o.image !== "string" || !o.image) continue;
            if (o.visible === false || o.visible?.value === false) continue;
            const rawAlpha = o.alpha && typeof o.alpha === "object" ? o.alpha.value : o.alpha;
            const alpha = rawAlpha === undefined ? 1 : Number(rawAlpha);
            if (!Number.isFinite(alpha) || alpha <= 0.01) continue;
            const imgRel = o.image.replace(/\\/g, "/").toLowerCase();
            if (imgRel.startsWith("models/util/")) continue;

            const modIt = itemsByLowerName.get(imgRel);
            if (!modIt || modIt.len <= 0 || modIt.len > 512 * 1024) continue;
            try {
                const mb = Buffer.alloc(modIt.len);
                fs.readSync(fd, mb, 0, modIt.len, dataStart + modIt.off);
                const mod = JSON.parse(mb.toString("utf8"));
                if (!mod || typeof mod.material !== "string" || !mod.material) continue;
                const matIt = itemsByLowerName.get(mod.material.replace(/\\/g, "/").toLowerCase());
                if (!matIt || matIt.len <= 0 || matIt.len > 512 * 1024) continue;
                const mtb = Buffer.alloc(matIt.len);
                fs.readSync(fd, mtb, 0, matIt.len, dataStart + matIt.off);
                const mat = JSON.parse(mtb.toString("utf8"));
                const tRel = mat?.passes?.[0]?.textures?.[0];
                if (typeof tRel !== "string" || !tRel) continue;
                const normRel = tRel.replace(/\\/g, "/").replace(/^\/+/, "");
                const withExt = normRel.toLowerCase().endsWith(".tex") ? normRel : (normRel + ".tex");
                const tKey = (withExt.toLowerCase().startsWith("materials/") ? withExt : ("materials/" + withExt)).toLowerCase();
                const texEntry = texInfoByLower.get(tKey);
                if (!texEntry) continue;
                const ti = texEntry.info;

                const szVec = parseSceneVec(o.size, [ti.imgW, ti.imgH]);
                const scVec = parseSceneVec(o.scale, [1, 1, 1]);
                const orgVec = parseSceneVec(o.origin, [cw / 2, ch / 2, 0]);
                const angVec = parseSceneVec(o.angles, [0, 0, 0]);
                if (Math.abs(angVec[2] || 0) > 15) continue;

                const drawW = Math.max(1, Math.round(szVec[0] * Math.abs(scVec[0]) * canvasScale));
                const drawH = Math.max(1, Math.round(szVec[1] * Math.abs(scVec[1]) * canvasScale));
                const cx = orgVec[0] * canvasScale;
                const cy = (ch - orgVec[1]) * canvasScale;
                const dstX = Math.round(cx - drawW / 2);
                const dstY = Math.round(cy - drawH / 2);
                const outW = Math.max(1, Math.round(cw * canvasScale));
                const outH = Math.max(1, Math.round(ch * canvasScale));

                if (dstX >= outW || dstY >= outH || dstX + drawW <= 0 || dstY + drawH <= 0) continue;

                const isAnimPuppet = Boolean(mod.puppet) && Array.isArray(o.animationlayers) && o.animationlayers.length > 0;
                if (isAnimPuppet && ti.rawMime !== "image/jpeg" && (drawW * drawH) >= (outW * outH * 0.20)) {
                    hasLargeAnimatedPuppet = true;
                }

                let colorMul = null;
                const rawColor = o.color && typeof o.color === "object" ? o.color.value : o.color;
                if (typeof rawColor === "string") {
                    const cv = parseSceneVec(rawColor, null);
                    if (cv && cv.length >= 3 && (Math.abs(cv[0] - 1) > 0.02 || Math.abs(cv[1] - 1) > 0.02 || Math.abs(cv[2] - 1) > 0.02)) {
                        colorMul = [
                            Math.max(0, Math.min(2, cv[0])),
                            Math.max(0, Math.min(2, cv[1])),
                            Math.max(0, Math.min(2, cv[2])),
                        ];
                    }
                }

                const blending = String(mat?.passes?.[0]?.blending || "translucent").toLowerCase();
                layers.push({
                    texKey: tKey,
                    texName: texEntry.it.name,
                    info: ti,
                    dstX,
                    dstY,
                    dstW: drawW,
                    dstH: drawH,
                    flipX: scVec[0] < 0,
                    flipY: scVec[1] < 0,
                    alpha: Math.max(0, Math.min(1, alpha)),
                    colorMul,
                    blending,
                });
            } catch {}
        }
    } catch {}
    return { orthoW, orthoH, clearColor, layers, hasLargeAnimatedPuppet };
}

let _crc32Table = null;
function crc32Buf(buf) {
    if (!_crc32Table) {
        _crc32Table = new Uint32Array(256);
        for (let n = 0; n < 256; n++) {
            let c = n;
            for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
            _crc32Table[n] = c >>> 0;
        }
    }
    let crc = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
        crc = _crc32Table[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
}

function makePngChunk(type, data) {
    const len = data ? data.length : 0;
    const out = Buffer.allocUnsafe(12 + len);
    out.writeUInt32BE(len, 0);
    out.write(type, 4, 4, "ascii");
    if (len > 0) data.copy(out, 8);
    const crc = crc32Buf(out.subarray(4, 8 + len));
    out.writeUInt32BE(crc, 8 + len);
    return out;
}

function encodePngRgba(rgba, width, height) {
    const stride = width * 4;
    const raw = Buffer.allocUnsafe((stride + 1) * height);
    for (let y = 0; y < height; y++) {
        const dstOff = y * (stride + 1);
        raw[dstOff] = 0;
        rgba.copy(raw, dstOff + 1, y * stride, (y + 1) * stride);
    }
    const ihdr = Buffer.allocUnsafe(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8;
    ihdr[9] = 6;
    ihdr[10] = 0;
    ihdr[11] = 0;
    ihdr[12] = 0;
    const idat = zlib.deflateSync(raw, { level: 1 });
    return Buffer.concat([
        PNG_MAGIC,
        makePngChunk("IHDR", ihdr),
        makePngChunk("IDAT", idat),
        makePngChunk("IEND", null),
    ]);
}

function lz4DecompressBlock(src, expectedSize) {
    if (!Buffer.isBuffer(src) || expectedSize <= 0 || expectedSize > MAX_TEX_DECODE_BYTES) return null;
    const dst = Buffer.allocUnsafe(expectedSize);
    let sp = 0;
    let dp = 0;
    const sLen = src.length;
    while (sp < sLen && dp < expectedSize) {
        const token = src[sp++];
        let litLen = token >> 4;
        if (litLen === 15) {
            while (sp < sLen) {
                const b = src[sp++];
                litLen += b;
                if (b !== 255) break;
            }
        }
        if (litLen > 0) {
            if (sp + litLen > sLen || dp + litLen > expectedSize) return null;
            src.copy(dst, dp, sp, sp + litLen);
            sp += litLen;
            dp += litLen;
        }
        if (sp >= sLen || dp >= expectedSize) break;
        if (sp + 2 > sLen) return null;
        const offset = src[sp] | (src[sp + 1] << 8);
        sp += 2;
        if (offset <= 0 || offset > dp) return null;
        let matchLen = (token & 0x0f) + 4;
        if ((token & 0x0f) === 15) {
            while (sp < sLen) {
                const b = src[sp++];
                matchLen += b;
                if (b !== 255) break;
            }
        }
        if (dp + matchLen > expectedSize) return null;
        let mp = dp - offset;
        for (let i = 0; i < matchLen; i++) {
            dst[dp++] = dst[mp++];
        }
    }
    return dp === expectedSize ? dst : dst.subarray(0, dp);
}

function decodeDxtToRgba(src, texW, texH, imgW, imgH, fmt) {
    const out = Buffer.allocUnsafe(imgW * imgH * 4);
    if (fmt === 0) {
        const srcStride = texW * 4;
        const dstStride = imgW * 4;
        for (let y = 0; y < imgH; y++) {
            const sOff = y * srcStride;
            if (sOff + dstStride > src.length) break;
            src.copy(out, y * dstStride, sOff, sOff + dstStride);
        }
        return out;
    }
    const blockBytes = fmt === 7 ? 8 : 16;
    const bw = Math.ceil(texW / 4);
    const bh = Math.ceil(texH / 4);
    const rgb = new Uint8Array(12);
    const alphas = new Uint8Array(8);
    for (let by = 0; by < bh; by++) {
        const py0 = by * 4;
        if (py0 >= imgH) break;
        for (let bx = 0; bx < bw; bx++) {
            const px0 = bx * 4;
            if (px0 >= imgW) continue;
            const off = (by * bw + bx) * blockBytes;
            if (off + blockBytes > src.length) continue;

            let cOff = off;
            let aBitsLo = 0;
            let aBitsHi = 0;
            if (fmt === 4) {
                const a0 = src[off];
                const a1 = src[off + 1];
                alphas[0] = a0;
                alphas[1] = a1;
                if (a0 > a1) {
                    alphas[2] = ((6 * a0 + a1) / 7) | 0;
                    alphas[3] = ((5 * a0 + 2 * a1) / 7) | 0;
                    alphas[4] = ((4 * a0 + 3 * a1) / 7) | 0;
                    alphas[5] = ((3 * a0 + 4 * a1) / 7) | 0;
                    alphas[6] = ((2 * a0 + 5 * a1) / 7) | 0;
                    alphas[7] = ((a0 + 6 * a1) / 7) | 0;
                } else {
                    alphas[2] = ((4 * a0 + a1) / 5) | 0;
                    alphas[3] = ((3 * a0 + 2 * a1) / 5) | 0;
                    alphas[4] = ((2 * a0 + 3 * a1) / 5) | 0;
                    alphas[5] = ((a0 + 4 * a1) / 5) | 0;
                    alphas[6] = 0;
                    alphas[7] = 255;
                }
                aBitsLo = src[off + 2] | (src[off + 3] << 8) | (src[off + 4] << 16);
                aBitsHi = src[off + 5] | (src[off + 6] << 8) | (src[off + 7] << 16);
                cOff = off + 8;
            } else if (fmt === 6) {
                cOff = off + 8;
            }

            const c0 = src[cOff] | (src[cOff + 1] << 8);
            const c1 = src[cOff + 2] | (src[cOff + 3] << 8);
            const r0 = (((c0 >> 11) & 31) * 255 / 31) | 0;
            const g0 = (((c0 >> 5) & 63) * 255 / 63) | 0;
            const b0 = ((c0 & 31) * 255 / 31) | 0;
            const r1 = (((c1 >> 11) & 31) * 255 / 31) | 0;
            const g1 = (((c1 >> 5) & 63) * 255 / 63) | 0;
            const b1 = ((c1 & 31) * 255 / 31) | 0;
            rgb[0] = r0; rgb[1] = g0; rgb[2] = b0;
            rgb[3] = r1; rgb[4] = g1; rgb[5] = b1;
            let dxt1Transparent = false;
            if (fmt === 7 && c0 <= c1) {
                rgb[6] = (r0 + r1) >> 1;
                rgb[7] = (g0 + g1) >> 1;
                rgb[8] = (b0 + b1) >> 1;
                rgb[9] = 0; rgb[10] = 0; rgb[11] = 0;
                dxt1Transparent = true;
            } else {
                rgb[6] = ((2 * r0 + r1) / 3) | 0;
                rgb[7] = ((2 * g0 + g1) / 3) | 0;
                rgb[8] = ((2 * b0 + b1) / 3) | 0;
                rgb[9] = ((r0 + 2 * r1) / 3) | 0;
                rgb[10] = ((g0 + 2 * g1) / 3) | 0;
                rgb[11] = ((b0 + 2 * b1) / 3) | 0;
            }
            const code = src.readUInt32LE(cOff + 4);
            for (let py = 0; py < 4; py++) {
                const y = py0 + py;
                if (y >= imgH) break;
                const rowOff = y * imgW * 4;
                for (let px = 0; px < 4; px++) {
                    const x = px0 + px;
                    if (x >= imgW) break;
                    const idx = py * 4 + px;
                    const cSel = (code >>> (idx * 2)) & 3;
                    const ci = cSel * 3;
                    let a = 255;
                    if (fmt === 4) {
                        const ai = idx < 8 ? ((aBitsLo >>> (idx * 3)) & 7) : ((aBitsHi >>> ((idx - 8) * 3)) & 7);
                        a = alphas[ai];
                    } else if (fmt === 6) {
                        const nib = (src[off + (idx >> 1)] >> ((idx & 1) * 4)) & 0x0f;
                        a = (nib << 4) | nib;
                    } else if (dxt1Transparent && cSel === 3) {
                        a = 0;
                    }
                    const p = rowOff + x * 4;
                    out[p] = rgb[ci];
                    out[p + 1] = rgb[ci + 1];
                    out[p + 2] = rgb[ci + 2];
                    out[p + 3] = a;
                }
            }
        }
    }
    return out;
}

function decodeNativeImageToRgba(buf) {
    const ni = getNativeImageApi();
    if (!ni || typeof ni.createFromBuffer !== "function" || !Buffer.isBuffer(buf) || buf.length === 0) {
        return null;
    }
    try {
        if (_nativeImageIsBgra === null) {
            const probeRgba = Buffer.from([255, 0, 0, 255]);
            const probePng = encodePngRgba(probeRgba, 1, 1);
            const probeImg = ni.createFromBuffer(probePng);
            const probeBmp = probeImg && typeof probeImg.toBitmap === "function" ? probeImg.toBitmap() : null;
            if (probeBmp && probeBmp.length >= 4) {
                _nativeImageIsBgra = probeBmp[0] === 0 && probeBmp[2] === 255;
            } else {
                _nativeImageIsBgra = process.platform === "win32" || process.platform === "linux";
            }
        }
        const img = ni.createFromBuffer(buf);
        if (!img || (typeof img.isEmpty === "function" && img.isEmpty())) return null;
        const sz = typeof img.getSize === "function" ? img.getSize() : null;
        const bmp = typeof img.toBitmap === "function" ? img.toBitmap() : null;
        const w = Number(sz?.width) || 0;
        const h = Number(sz?.height) || 0;
        if (!w || !h || !bmp || bmp.length < w * h * 4) return null;
        if (_nativeImageIsBgra) {
            const out = Buffer.allocUnsafe(w * h * 4);
            for (let i = 0; i < w * h * 4; i += 4) {
                out[i] = bmp[i + 2];
                out[i + 1] = bmp[i + 1];
                out[i + 2] = bmp[i];
                out[i + 3] = bmp[i + 3];
            }
            return { width: w, height: h, rgba: out };
        }
        return { width: w, height: h, rgba: Buffer.from(bmp.subarray(0, w * h * 4)) };
    } catch {
        return null;
    }
}

function decodePngToRgba(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 33 || !buf.subarray(0, 8).equals(PNG_MAGIC)) return null;
    let pos = 8;
    let w = 0;
    let h = 0;
    let bitDepth = 0;
    let colorType = 0;
    let interlace = 0;
    let palette = null;
    let trns = null;
    const idatChunks = [];
    while (pos + 12 <= buf.length) {
        const len = buf.readUInt32BE(pos);
        const type = buf.toString("ascii", pos + 4, pos + 8);
        const dataStart = pos + 8;
        const dataEnd = dataStart + len;
        if (dataEnd + 4 > buf.length) break;
        if (type === "IHDR" && len >= 13) {
            w = buf.readUInt32BE(dataStart);
            h = buf.readUInt32BE(dataStart + 4);
            bitDepth = buf[dataStart + 8];
            colorType = buf[dataStart + 9];
            interlace = buf[dataStart + 12];
        } else if (type === "PLTE") {
            palette = buf.subarray(dataStart, dataEnd);
        } else if (type === "tRNS") {
            trns = buf.subarray(dataStart, dataEnd);
        } else if (type === "IDAT") {
            idatChunks.push(buf.subarray(dataStart, dataEnd));
        } else if (type === "IEND") {
            break;
        }
        pos = dataEnd + 4;
    }
    if (!w || !h || w > 16384 || h > 16384 || idatChunks.length === 0) return null;
    if (interlace !== 0 || (bitDepth !== 8 && bitDepth !== 16)) {
        return decodeNativeImageToRgba(buf);
    }
    const chMap = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
    const ch = chMap[colorType];
    if (!ch) return decodeNativeImageToRgba(buf);
    const bpp = ch * (bitDepth === 16 ? 2 : 1);
    const stride = w * bpp;
    let inflated;
    try {
        inflated = zlib.inflateSync(Buffer.concat(idatChunks));
    } catch {
        return decodeNativeImageToRgba(buf);
    }
    if (inflated.length < h * (stride + 1)) return null;
    const raw = Buffer.allocUnsafe(h * stride);
    for (let y = 0; y < h; y++) {
        const inOff = y * (stride + 1);
        const filter = inflated[inOff];
        const outOff = y * stride;
        const prevOff = (y - 1) * stride;
        if (filter === 0) {
            inflated.copy(raw, outOff, inOff + 1, inOff + 1 + stride);
        } else if (filter === 1) {
            for (let i = 0; i < stride; i++) {
                const left = i >= bpp ? raw[outOff + i - bpp] : 0;
                raw[outOff + i] = (inflated[inOff + 1 + i] + left) & 0xff;
            }
        } else if (filter === 2) {
            for (let i = 0; i < stride; i++) {
                const up = y > 0 ? raw[prevOff + i] : 0;
                raw[outOff + i] = (inflated[inOff + 1 + i] + up) & 0xff;
            }
        } else if (filter === 3) {
            for (let i = 0; i < stride; i++) {
                const left = i >= bpp ? raw[outOff + i - bpp] : 0;
                const up = y > 0 ? raw[prevOff + i] : 0;
                raw[outOff + i] = (inflated[inOff + 1 + i] + ((left + up) >> 1)) & 0xff;
            }
        } else if (filter === 4) {
            for (let i = 0; i < stride; i++) {
                const a = i >= bpp ? raw[outOff + i - bpp] : 0;
                const b = y > 0 ? raw[prevOff + i] : 0;
                const c = (y > 0 && i >= bpp) ? raw[prevOff + i - bpp] : 0;
                const p = a + b - c;
                const pa = Math.abs(p - a);
                const pb = Math.abs(p - b);
                const pc = Math.abs(p - c);
                const pr = (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
                raw[outOff + i] = (inflated[inOff + 1 + i] + pr) & 0xff;
            }
        } else {
            return decodeNativeImageToRgba(buf);
        }
    }
    const rgba = Buffer.allocUnsafe(w * h * 4);
    if (colorType === 6 && bitDepth === 8) {
        raw.copy(rgba);
    } else if (colorType === 2 && bitDepth === 8) {
        for (let i = 0, j = 0; i < raw.length; i += 3, j += 4) {
            rgba[j] = raw[i]; rgba[j + 1] = raw[i + 1]; rgba[j + 2] = raw[i + 2]; rgba[j + 3] = 255;
        }
    } else if (colorType === 4 && bitDepth === 8) {
        for (let i = 0, j = 0; i < raw.length; i += 2, j += 4) {
            const v = raw[i]; rgba[j] = v; rgba[j + 1] = v; rgba[j + 2] = v; rgba[j + 3] = raw[i + 1];
        }
    } else if (colorType === 0 && bitDepth === 8) {
        for (let i = 0, j = 0; i < raw.length; i++, j += 4) {
            const v = raw[i]; rgba[j] = v; rgba[j + 1] = v; rgba[j + 2] = v; rgba[j + 3] = 255;
        }
    } else if (colorType === 3 && bitDepth === 8 && palette) {
        for (let i = 0, j = 0; i < raw.length; i++, j += 4) {
            const idx = raw[i] * 3;
            rgba[j] = palette[idx] || 0;
            rgba[j + 1] = palette[idx + 1] || 0;
            rgba[j + 2] = palette[idx + 2] || 0;
            rgba[j + 3] = trns && raw[i] < trns.length ? trns[raw[i]] : 255;
        }
    } else if (bitDepth === 16) {
        const pxCount = w * h;
        for (let p = 0; p < pxCount; p++) {
            const s = p * ch * 2;
            const d = p * 4;
            if (colorType === 6) {
                rgba[d] = raw[s]; rgba[d + 1] = raw[s + 2]; rgba[d + 2] = raw[s + 4]; rgba[d + 3] = raw[s + 6];
            } else if (colorType === 2) {
                rgba[d] = raw[s]; rgba[d + 1] = raw[s + 2]; rgba[d + 2] = raw[s + 4]; rgba[d + 3] = 255;
            } else if (colorType === 4) {
                rgba[d] = raw[s]; rgba[d + 1] = raw[s]; rgba[d + 2] = raw[s]; rgba[d + 3] = raw[s + 2];
            } else if (colorType === 0) {
                rgba[d] = raw[s]; rgba[d + 1] = raw[s]; rgba[d + 2] = raw[s]; rgba[d + 3] = 255;
            }
        }
    } else {
        return decodeNativeImageToRgba(buf);
    }
    return { width: w, height: h, rgba };
}

function decodeLayerToRgba(fd, fileSize, layer) {
    if (!layer || layer.mipLen <= 0 || layer.mipLen > MAX_TEX_DECODE_BYTES || layer.absOff + layer.mipLen > fileSize) {
        return null;
    }
    const rawPayload = Buffer.allocUnsafe(layer.mipLen);
    const br = fs.readSync(fd, rawPayload, 0, layer.mipLen, layer.absOff);
    if (br !== layer.mipLen) return null;
    if (layer.rawMime && layer.isLz4 === 0) {
        if (layer.rawMime === "image/png") return decodePngToRgba(rawPayload);
        return decodeNativeImageToRgba(rawPayload);
    }
    const decodedBuf = layer.isLz4 ? lz4DecompressBlock(rawPayload, layer.decompSize) : rawPayload;
    if (!decodedBuf) return null;
    const rgba = decodeDxtToRgba(decodedBuf, layer.texW || layer.imgW, layer.texH || layer.imgH, layer.imgW, layer.imgH, layer.fmt);
    return rgba ? { width: layer.imgW, height: layer.imgH, rgba } : null;
}

function blitRgbaLayer(canvas, canvasW, canvasH, srcRgba, srcW, srcH, opts) {
    const { dstX, dstY, dstW, dstH, flipX, flipY, alpha, colorMul, blending } = opts;
    if (!srcW || !srcH || !dstW || !dstH) return;
    const xStart = Math.max(0, dstX);
    const yStart = Math.max(0, dstY);
    const xEnd = Math.min(canvasW, dstX + dstW);
    const yEnd = Math.min(canvasH, dstY + dstH);
    if (xStart >= xEnd || yStart >= yEnd) return;

    const isAdditive = blending === "additive";
    const alphaMul = Number.isFinite(alpha) ? Math.max(0, Math.min(1, alpha)) : 1;
    const cr = colorMul ? colorMul[0] : 1;
    const cg = colorMul ? colorMul[1] : 1;
    const cb = colorMul ? colorMul[2] : 1;
    const hasColor = Boolean(colorMul);

    if (dstW === srcW && dstH === srcH && !flipX && !flipY) {
        for (let y = yStart; y < yEnd; y++) {
            const sy = y - dstY;
            let dIdx = (y * canvasW + xStart) * 4;
            let sIdx = (sy * srcW + (xStart - dstX)) * 4;
            for (let x = xStart; x < xEnd; x++, dIdx += 4, sIdx += 4) {
                const rawA = srcRgba[sIdx + 3];
                if (rawA === 0) continue;
                const sr = hasColor ? Math.min(255, (srcRgba[sIdx] * cr) | 0) : srcRgba[sIdx];
                const sg = hasColor ? Math.min(255, (srcRgba[sIdx + 1] * cg) | 0) : srcRgba[sIdx + 1];
                const sb = hasColor ? Math.min(255, (srcRgba[sIdx + 2] * cb) | 0) : srcRgba[sIdx + 2];
                const sa = alphaMul < 1 ? ((rawA * alphaMul) | 0) : rawA;
                if (sa === 0) continue;
                if (isAdditive) {
                    canvas[dIdx] = Math.min(255, canvas[dIdx] + ((sr * sa + 127) / 255 | 0));
                    canvas[dIdx + 1] = Math.min(255, canvas[dIdx + 1] + ((sg * sa + 127) / 255 | 0));
                    canvas[dIdx + 2] = Math.min(255, canvas[dIdx + 2] + ((sb * sa + 127) / 255 | 0));
                } else if (sa === 255) {
                    canvas[dIdx] = sr;
                    canvas[dIdx + 1] = sg;
                    canvas[dIdx + 2] = sb;
                    canvas[dIdx + 3] = 255;
                } else {
                    const invA = 255 - sa;
                    canvas[dIdx] = ((sr * sa + canvas[dIdx] * invA + 127) / 255) | 0;
                    canvas[dIdx + 1] = ((sg * sa + canvas[dIdx + 1] * invA + 127) / 255) | 0;
                    canvas[dIdx + 2] = ((sb * sa + canvas[dIdx + 2] * invA + 127) / 255) | 0;
                    canvas[dIdx + 3] = 255;
                }
            }
        }
        return;
    }

    const scaleX = srcW / dstW;
    const scaleY = srcH / dstH;
    for (let y = yStart; y < yEnd; y++) {
        let fy = (y - dstY + 0.5) * scaleY - 0.5;
        if (flipY) fy = srcH - 1 - fy;
        const y0 = Math.max(0, Math.min(srcH - 1, Math.floor(fy)));
        const y1 = Math.min(srcH - 1, y0 + 1);
        const wy = Math.max(0, Math.min(1, fy - y0));
        const iwy = 1 - wy;
        const row0 = y0 * srcW * 4;
        const row1 = y1 * srcW * 4;
        let dIdx = (y * canvasW + xStart) * 4;
        for (let x = xStart; x < xEnd; x++, dIdx += 4) {
            let fx = (x - dstX + 0.5) * scaleX - 0.5;
            if (flipX) fx = srcW - 1 - fx;
            const x0 = Math.max(0, Math.min(srcW - 1, Math.floor(fx)));
            const x1 = Math.min(srcW - 1, x0 + 1);
            const wx = Math.max(0, Math.min(1, fx - x0));
            const iwx = 1 - wx;
            const p00 = row0 + x0 * 4;
            const p10 = row0 + x1 * 4;
            const p01 = row1 + x0 * 4;
            const p11 = row1 + x1 * 4;
            const w00 = iwx * iwy;
            const w10 = wx * iwy;
            const w01 = iwx * wy;
            const w11 = wx * wy;
            const rawA = Math.round(srcRgba[p00 + 3] * w00 + srcRgba[p10 + 3] * w10 + srcRgba[p01 + 3] * w01 + srcRgba[p11 + 3] * w11);
            if (rawA === 0) continue;
            const sa = alphaMul < 1 ? ((rawA * alphaMul) | 0) : rawA;
            if (sa === 0) continue;
            let sr = Math.round(srcRgba[p00] * w00 + srcRgba[p10] * w10 + srcRgba[p01] * w01 + srcRgba[p11] * w11);
            let sg = Math.round(srcRgba[p00 + 1] * w00 + srcRgba[p10 + 1] * w10 + srcRgba[p01 + 1] * w01 + srcRgba[p11 + 1] * w11);
            let sb = Math.round(srcRgba[p00 + 2] * w00 + srcRgba[p10 + 2] * w10 + srcRgba[p01 + 2] * w01 + srcRgba[p11 + 2] * w11);
            if (hasColor) {
                sr = Math.min(255, (sr * cr) | 0);
                sg = Math.min(255, (sg * cg) | 0);
                sb = Math.min(255, (sb * cb) | 0);
            }
            if (isAdditive) {
                canvas[dIdx] = Math.min(255, canvas[dIdx] + ((sr * sa + 127) / 255 | 0));
                canvas[dIdx + 1] = Math.min(255, canvas[dIdx + 1] + ((sg * sa + 127) / 255 | 0));
                canvas[dIdx + 2] = Math.min(255, canvas[dIdx + 2] + ((sb * sa + 127) / 255 | 0));
            } else if (sa === 255) {
                canvas[dIdx] = sr;
                canvas[dIdx + 1] = sg;
                canvas[dIdx + 2] = sb;
                canvas[dIdx + 3] = 255;
            } else {
                const invA = 255 - sa;
                canvas[dIdx] = ((sr * sa + canvas[dIdx] * invA + 127) / 255) | 0;
                canvas[dIdx + 1] = ((sg * sa + canvas[dIdx + 1] * invA + 127) / 255) | 0;
                canvas[dIdx + 2] = ((sb * sa + canvas[dIdx + 2] * invA + 127) / 255) | 0;
                canvas[dIdx + 3] = 255;
            }
        }
    }
}

function getTexCacheDir() {
    try {
        const baseDir = getUserConfigDir();
        return baseDir ? path.join(baseDir, "tex_cache") : "";
    } catch {
        return "";
    }
}

function pruneTexCache(dir) {
    if (!dir) return;
    try {
        const entries = [];
        for (const name of fs.readdirSync(dir)) {
            if (!name.endsWith(".png") || name.includes(".tmp.")) continue;
            const full = path.join(dir, name);
            try {
                const st = fs.statSync(full);
                entries.push({ full, mtimeMs: st.mtimeMs || 0 });
            } catch {}
        }
        entries.sort((a, b) => b.mtimeMs - a.mtimeMs);
        for (let i = TEX_CACHE_MAX_FILES; i < entries.length; i++) {
            try { fs.unlinkSync(entries[i].full); } catch {}
        }
    } catch {}
}

function resolveWeTexImageSource(item) {
    const td = item && item.texDecode;
    if (!td || !item.filePath) return null;
    const isComposite = Boolean(td.sceneComposite);
    const outW = isComposite ? td.sceneComposite.canvasW : td.imgW;
    const outH = isComposite ? td.sceneComposite.canvasH : td.imgH;
    if (!outW || !outH || outW > 16384 || outH > 16384) return null;
    let st;
    try {
        st = fs.statSync(item.filePath);
        if (!st.isFile()) return null;
    } catch {
        return null;
    }
    const cacheDir = getTexCacheDir();
    let cachePath = "";
    if (cacheDir) {
        const keySeed = isComposite
            ? `comp|${td.sceneComposite.layers.length}|${td.sceneComposite.layers[0]?.absOff || 0}`
            : String(td.absOff);
        const sig = `${item.filePath}|${st.size}|${Math.floor((st.mtimeMs || 0) / 1000)}|${keySeed}|${outW}x${outH}|v2`;
        const hash = crypto.createHash("sha256").update(sig).digest("hex").slice(0, 20);
        cachePath = path.join(cacheDir, `tex_${hash}.png`);
        try {
            const cst = fs.statSync(cachePath);
            if (cst && cst.isFile() && cst.size > 32) {
                return { filePath: cachePath, offset: 0, size: cst.size, mime: "image/png", isCachedTex: true };
            }
        } catch {}
    }

    let pngBuf = null;
    let fd;
    try {
        fd = fs.openSync(item.filePath, "r");
        if (isComposite) {
            const comp = td.sceneComposite;
            const canvas = Buffer.allocUnsafe(outW * outH * 4);
            const cc = Array.isArray(comp.clearColor) ? comp.clearColor : [12, 14, 20];
            for (let i = 0; i < canvas.length; i += 4) {
                canvas[i] = cc[0];
                canvas[i + 1] = cc[1];
                canvas[i + 2] = cc[2];
                canvas[i + 3] = 255;
            }
            const layerCache = new Map();
            let renderedLayers = 0;
            for (const layer of comp.layers) {
                let img = layerCache.get(layer.absOff);
                if (img === undefined) {
                    img = decodeLayerToRgba(fd, st.size, layer);
                    layerCache.set(layer.absOff, img);
                }
                if (!img) continue;
                blitRgbaLayer(canvas, outW, outH, img.rgba, img.width, img.height, layer);
                renderedLayers++;
            }
            if (renderedLayers === 0) return null;
            pngBuf = encodePngRgba(canvas, outW, outH);
        } else {
            const img = decodeLayerToRgba(fd, st.size, td);
            if (!img) return null;
            pngBuf = encodePngRgba(img.rgba, img.width, img.height);
        }
    } catch {
        return null;
    } finally {
        if (fd !== undefined) { try { fs.closeSync(fd); } catch {} }
    }
    if (!pngBuf) return null;

    if (cachePath) {
        try {
            ensureDirOnce(cacheDir);
            atomicWriteFileSync(cachePath, pngBuf, { ensureDir: false });
            pruneTexCache(cacheDir);
            return { filePath: cachePath, offset: 0, size: pngBuf.length, mime: "image/png", isCachedTex: true };
        } catch {}
    }
    return { buffer: pngBuf, size: pngBuf.length, mime: "image/png" };
}

const WALLPAPER_SCAN_CACHE_SCHEMA = 1;
const MAX_WALLPAPER_SCAN_CACHE_BYTES = 4 * 1024 * 1024;

function getWallpapersScanCachePath() {
    const dir = getUserConfigDirNoCreate();
    return dir ? path.join(dir, "agy_wallpapers_cache.json") : "";
}

function computeWallpaperRootsSignature(customDir, workshopRoots) {
    const parts = [`s:${WALLPAPER_SCAN_CACHE_SCHEMA}`];
    const allRoots = [customDir, ...(Array.isArray(workshopRoots) ? workshopRoots : [])];
    for (const dir of allRoots) {
        if (!dir) { parts.push("-"); continue; }
        try {
            const st = fs.statSync(dir);
            if (!st.isDirectory()) { parts.push(`${dir}:nd`); continue; }
            const entries = fs.readdirSync(dir);
            parts.push(`${dir}:${Math.round(st.mtimeMs || 0)}:${entries.length}`);
        } catch {
            parts.push(`${dir}:missing`);
        }
    }
    return parts.join("|");
}

function readWallpapersDiskCache(rootsSig) {
    if (!rootsSig) return null;
    try {
        const fp = getWallpapersScanCachePath();
        if (!fp) return null;
        const st = fs.lstatSync(fp);
        if (!st.isFile() || st.isSymbolicLink() || st.size <= 0 || st.size > MAX_WALLPAPER_SCAN_CACHE_BYTES) {
            return null;
        }
        const parsed = JSON.parse(fs.readFileSync(fp, "utf8"));
        if (!parsed || parsed.schema !== WALLPAPER_SCAN_CACHE_SCHEMA || parsed.rootsSig !== rootsSig || !Array.isArray(parsed.items)) {
            return null;
        }
        if (parsed.items.length > 0) {
            const firstPath = parsed.items[0]?.filePath;
            if (!firstPath || !fs.existsSync(firstPath)) return null;
        }
        return parsed.items;
    } catch {
        return null;
    }
}

function writeWallpapersDiskCache(rootsSig, items) {
    if (!rootsSig || !Array.isArray(items)) return;
    try {
        const fp = getWallpapersScanCachePath();
        if (!fp) return;
        ensureDirOnce(path.dirname(fp));
        atomicWriteFileSync(fp, JSON.stringify({
            schema: WALLPAPER_SCAN_CACHE_SCHEMA,
            rootsSig,
            items,
        }), { encoding: "utf8", mode: 0o600, ensureDir: false });
    } catch {}
}

function scanWallpapers(force = false) {
    if (cachedWallpapers && !force) return cachedWallpapers;
    const customDir = getCustomWallpaperDir();
    const workshopRoots = getWallpaperDirs();
    const rootsSig = computeWallpaperRootsSignature(customDir, workshopRoots);
    if (!force) {
        const diskItems = readWallpapersDiskCache(rootsSig);
        if (diskItems) {
            cachedWallpapers = diskItems;
            return diskItems;
        }
    }
    const results = [];
    // 1. Scan custom user wallpapers (photos & videos)
    scanCustomWallpapers(customDir, results);

    // 2. Scan Steam Wallpaper Engine Workshop folders
    const seenFolders = new Set();

    for (const rootDir of workshopRoots) {
        if (!rootDir || !fs.existsSync(rootDir)) continue;
        let workshopDirs = [];
        try { workshopDirs = fs.readdirSync(rootDir); } catch { continue; }

        for (const d of workshopDirs) {
            if (seenFolders.has(d)) continue;
            const fullDir = path.join(rootDir, d);
            let st;
            try { st = fs.lstatSync(fullDir); } catch { continue; }
            if (!st.isDirectory() || st.isSymbolicLink()) continue;
            seenFolders.add(d);

            let title = "";
            let contentRating = "Everyone";
            let tags = [];
            let pjFile = "";
            const pjPath = path.join(fullDir, "project.json");
            try {
                const pjSt = fs.lstatSync(pjPath);
                if (pjSt.isFile() && !pjSt.isSymbolicLink() && pjSt.size > 0 && pjSt.size <= 1024 * 1024) {
                    const pj = JSON.parse(fs.readFileSync(pjPath, "utf8"));
                    if (pj.title && typeof pj.title === "string") title = pj.title.trim();
                    if (pj.contentrating && typeof pj.contentrating === "string") contentRating = pj.contentrating.trim();
                    if (Array.isArray(pj.tags)) tags = pj.tags.map((t) => String(t));
                    if (pj.file && typeof pj.file === "string") pjFile = pj.file.trim();
                }
            } catch {}

            const ratingLower = contentRating.toLowerCase();
            const isMature = ratingLower === "mature" || NSFW_REGEX.test(title) || tags.some((t) => NSFW_REGEX.test(t));

            const findDirectVideos = (dir, depth = 0) => {
                const out = [];
                if (depth > 4) return out;
                let entries = [];
                try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
                for (const e of entries) {
                    if (e.isSymbolicLink && e.isSymbolicLink()) continue;
                    const p = path.join(dir, e.name);
                    if (e.isDirectory() && depth < 4) out.push(...findDirectVideos(p, depth + 1));
                    else if (e.isFile() && VIDEO_EXTS.has(path.extname(e.name).toLowerCase())) out.push(p);
                }
                return out;
            };

            const directVids = findDirectVideos(fullDir);
            if (directVids.length > 0) {
                for (const vPath of directVids) {
                    let vSize = 0;
                    try {
                        const vSt = fs.lstatSync(vPath);
                        if (!vSt.isFile() || vSt.isSymbolicLink()) continue;
                        vSize = vSt.size;
                    } catch { continue; }
                    if (vSize <= 0) continue;
                    const ext = path.extname(vPath).toLowerCase();
                    const meta = parseMp4Metadata(vPath, 0, vSize);
                    const displayName = title || path.basename(vPath, ext);
                    const { resLabel, isLowRes } = classifyResolution(meta.width, meta.height);
                    results.push({
                        index: results.length,
                        id: d + "_" + path.basename(vPath),
                        name: displayName,
                        folder: d,
                        kind: "video",
                        duration: meta.duration > 0 ? meta.duration : null,
                        width: meta.width,
                        height: meta.height,
                        resLabel,
                        isLowRes,
                        isMature: isMature || NSFW_REGEX.test(displayName),
                        mime: MIME_TYPES[ext] || "video/mp4",
                        filePath: vPath,
                        offset: 0,
                        size: vSize,
                    });
                }
                continue;
            }

            let addedFromPkg = false;
            for (const pkgName of ["scene.pkg", "gifscene.pkg"]) {
                const pkgPath = path.join(fullDir, pkgName);
                let pkgSt;
                try { pkgSt = fs.lstatSync(pkgPath); } catch { continue; }
                if (!pkgSt.isFile() || pkgSt.isSymbolicLink() || pkgSt.size <= 0) continue;
                let fd;
                try {
                    fd = fs.openSync(pkgPath, "r");
                    const { dataStart, items } = readPkgEntries(fd, pkgSt.size);
                    if (items.length === 0) continue;

                    const itemsByLower = new Map();
                    for (const it of items) {
                        const key = it.name.replace(/\\/g, "/").toLowerCase();
                        if (!itemsByLower.has(key)) itemsByLower.set(key, it);
                    }

                    const mp4Texs = [];
                    const imgTexCandidates = [];
                    const texInfoByLower = new Map();
                    for (const it of items) {
                        const normName = it.name.replace(/\\/g, "/");
                        if (!normName.toLowerCase().endsWith(".tex")) continue;
                        if (WE_TEX_SKIP_PATH_RE.test(normName)) continue;
                        const absOff = dataStart + it.off;
                        const info = inspectWeTexEntry(fd, absOff, it.len);
                        if (!info) continue;
                        if (info.isMp4) {
                            if (info.mp4Size <= 0) continue;
                            mp4Texs.push({ it, offset: info.mp4Off, size: info.mp4Size, texW: info.imgW, texH: info.imgH });
                        } else {
                            let resolvedInfo = info;
                            if (info.rawMime && info.isLz4 === 0) {
                                let w = info.imgW;
                                let h = info.imgH;
                                if (!w || !h) {
                                    const d2 = parseImageDimensions(pkgPath, info.absOff, info.mipLen);
                                    w = d2.width;
                                    h = d2.height;
                                }
                                if (w >= 32 && h >= 32) {
                                    resolvedInfo = { ...info, imgW: w, imgH: h };
                                    texInfoByLower.set(normName.toLowerCase(), { it, normName, info: resolvedInfo });
                                    if (isHighQualitySceneMedia(w, h)) {
                                        imgTexCandidates.push({ it, normName, info: resolvedInfo });
                                    }
                                }
                            } else if (info.fmt === 0 || info.fmt === 4 || info.fmt === 6 || info.fmt === 7) {
                                if (info.imgW >= 32 && info.imgH >= 32 && (!info.isLz4 || (info.decompSize > 0 && info.decompSize <= MAX_TEX_DECODE_BYTES))) {
                                    texInfoByLower.set(normName.toLowerCase(), { it, normName, info: resolvedInfo });
                                    if (isHighQualitySceneMedia(info.imgW, info.imgH)) {
                                        imgTexCandidates.push({ it, normName, info: resolvedInfo });
                                    }
                                }
                            }
                        }
                    }

                    if (mp4Texs.length > 0) {
                        mp4Texs.sort((a, b) => b.size - a.size);
                        const addedMp4s = [];
                        for (const m of mp4Texs) {
                            const meta = parseMp4Metadata(pkgPath, m.offset, m.size);
                            const w = meta.width || m.texW || 0;
                            const h = meta.height || m.texH || 0;
                            if (w > 0 && h > 0 && !isHighQualitySceneMedia(w, h)) continue;
                            if (w === 0 && m.size < 200 * 1024) continue;
                            addedMp4s.push({ m, meta, w, h });
                        }
                        for (const entry of addedMp4s) {
                            const { m, meta, w, h } = entry;
                            const tag = addedMp4s.length > 1 ? " - " + path.basename(m.it.name, ".tex") : "";
                            const { resLabel, isLowRes } = classifyResolution(w, h);
                            results.push({
                                index: results.length,
                                id: d + "_" + path.basename(m.it.name),
                                name: (title || d) + tag,
                                folder: d,
                                kind: "video",
                                duration: meta.duration > 0 ? meta.duration : null,
                                width: w,
                                height: h,
                                resLabel,
                                isLowRes,
                                isMature,
                                mime: "video/mp4",
                                filePath: pkgPath,
                                offset: m.offset,
                                size: m.size,
                            });
                            addedFromPkg = true;
                        }
                    }

                    if (!addedFromPkg && imgTexCandidates.length > 0) {
                        const { orthoW, orthoH, clearColor, layers, hasLargeAnimatedPuppet } = parseSceneJsonLayers(fd, dataStart, itemsByLower, texInfoByLower);
                        if (hasLargeAnimatedPuppet) {
                            addedFromPkg = true; // Skip skeletal sprite-sheet puppet scenes (cannot render without MDLA pose)
                            continue;
                        }
                        const hasMultipleLayers = layers.length > 1;
                        const singleLayer = layers.length === 1 ? layers[0] : null;
                        const singleIsNativeDirect = Boolean(
                            singleLayer &&
                            singleLayer.info.rawMime &&
                            singleLayer.info.isLz4 === 0 &&
                            singleLayer.alpha >= 0.99 &&
                            !singleLayer.colorMul &&
                            !singleLayer.flipX &&
                            !singleLayer.flipY &&
                            (orthoW <= 0 || (singleLayer.info.imgW >= orthoW * 0.9 && singleLayer.info.imgH >= orthoH * 0.9))
                        );

                        if (hasMultipleLayers || (singleLayer && !singleIsNativeDirect)) {
                            const cw = orthoW > 0 ? orthoW : layers[0].info.imgW;
                            const ch = orthoH > 0 ? orthoH : layers[0].info.imgH;
                            const cScale = Math.min(1, 3840 / cw, 2160 / ch);
                            const outW = Math.max(1, Math.round(cw * cScale));
                            const outH = Math.max(1, Math.round(ch * cScale));
                            if (isHighQualitySceneMedia(cw, ch)) {
                                const cappedLayers = layers.slice(0, 24).map((l) => ({
                                    absOff: l.info.absOff,
                                    mipLen: l.info.mipLen,
                                    fmt: l.info.fmt,
                                    texW: l.info.texW,
                                    texH: l.info.texH,
                                    imgW: l.info.imgW,
                                    imgH: l.info.imgH,
                                    isLz4: l.info.isLz4,
                                    decompSize: l.info.decompSize,
                                    rawMime: l.info.rawMime,
                                    dstX: l.dstX,
                                    dstY: l.dstY,
                                    dstW: l.dstW,
                                    dstH: l.dstH,
                                    flipX: l.flipX,
                                    flipY: l.flipY,
                                    alpha: l.alpha,
                                    colorMul: l.colorMul,
                                    blending: l.blending,
                                }));
                                const totalBytes = cappedLayers.reduce((acc, l) => acc + (l.mipLen || 0), 0);
                                const { resLabel, isLowRes } = classifyResolution(outW, outH);
                                results.push({
                                    index: results.length,
                                    id: d + "_" + path.basename(layers[0].texName),
                                    name: title || d,
                                    folder: d,
                                    kind: "scene",
                                    duration: null,
                                    width: outW,
                                    height: outH,
                                    resLabel,
                                    isLowRes,
                                    isMature,
                                    mime: "image/png",
                                    filePath: pkgPath,
                                    offset: 0,
                                    size: totalBytes,
                                    texDecode: {
                                        sceneComposite: {
                                            canvasW: outW,
                                            canvasH: outH,
                                            clearColor,
                                            layers: cappedLayers,
                                        },
                                    },
                                });
                                addedFromPkg = true;
                            }
                        }

                        if (!addedFromPkg) {
                            let pick = singleLayer ? { it: { name: singleLayer.texName }, info: singleLayer.info } : null;
                            if (!pick) {
                                const pool = [...imgTexCandidates].sort((a, b) => {
                                    const ra = a.info.rawMime ? 1 : 0;
                                    const rb = b.info.rawMime ? 1 : 0;
                                    if (ra !== rb) return rb - ra;
                                    return (b.info.imgW * b.info.imgH) - (a.info.imgW * a.info.imgH);
                                });
                                pick = pool[0];
                            }
                            if (pick) {
                                const { info } = pick;
                                const { resLabel, isLowRes } = classifyResolution(info.imgW, info.imgH);
                                if (info.rawMime && info.isLz4 === 0) {
                                    results.push({
                                        index: results.length,
                                        id: d + "_" + path.basename(pick.it.name),
                                        name: title || d,
                                        folder: d,
                                        kind: "scene",
                                        duration: null,
                                        width: info.imgW,
                                        height: info.imgH,
                                        resLabel,
                                        isLowRes,
                                        isMature,
                                        mime: info.rawMime,
                                        filePath: pkgPath,
                                        offset: info.absOff,
                                        size: info.mipLen,
                                    });
                                } else {
                                    results.push({
                                        index: results.length,
                                        id: d + "_" + path.basename(pick.it.name),
                                        name: title || d,
                                        folder: d,
                                        kind: "scene",
                                        duration: null,
                                        width: info.imgW,
                                        height: info.imgH,
                                        resLabel,
                                        isLowRes,
                                        isMature,
                                        mime: "image/png",
                                        filePath: pkgPath,
                                        offset: 0,
                                        size: info.mipLen,
                                        texDecode: {
                                            absOff: info.absOff,
                                            mipLen: info.mipLen,
                                            fmt: info.fmt,
                                            texW: info.texW,
                                            texH: info.texH,
                                            imgW: info.imgW,
                                            imgH: info.imgH,
                                            isLz4: info.isLz4,
                                            decompSize: info.decompSize,
                                        },
                                    });
                                }
                                addedFromPkg = true;
                            }
                        }
                    }
                } catch {} finally {
                    if (fd !== undefined) { try { fs.closeSync(fd); } catch {} }
                }
                if (addedFromPkg) break;
            }

            if (!addedFromPkg) {
                const imgCandidates = [];
                if (pjFile && !PREVIEW_FILE_RE.test(path.basename(pjFile))) {
                    const resolvedPjFile = path.resolve(fullDir, pjFile);
                    const relPj = path.relative(path.resolve(fullDir), resolvedPjFile);
                    if (relPj && !relPj.startsWith("..") && !path.isAbsolute(relPj)) {
                        const pjExt = path.extname(resolvedPjFile).toLowerCase();
                        if (IMAGE_EXTS.has(pjExt)) imgCandidates.push(resolvedPjFile);
                    }
                }
                for (const fb of ["wallpaper.png", "wallpaper.jpg", "wallpaper.jpeg", "wallpaper.webp", "wallpaper.bmp"]) {
                    const fbPath = path.join(fullDir, fb);
                    if (!imgCandidates.includes(fbPath)) imgCandidates.push(fbPath);
                }
                for (const fbPath of imgCandidates) {
                    let fbSt;
                    try { fbSt = fs.lstatSync(fbPath); } catch { continue; }
                    if (!fbSt.isFile() || fbSt.isSymbolicLink() || fbSt.size <= 0) continue;
                    const fbSize = fbSt.size;
                    const dims = parseImageDimensions(fbPath, 0, fbSize);
                    if (dims.width > 0 && dims.height > 0 && !isHighQualitySceneMedia(dims.width, dims.height)) continue;
                    const { resLabel, isLowRes } = classifyResolution(dims.width, dims.height);
                    const ext = path.extname(fbPath).toLowerCase();
                    results.push({
                        index: results.length,
                        id: d + "_" + path.basename(fbPath),
                        name: title || d,
                        folder: d,
                        kind: "scene",
                        duration: null,
                        width: dims.width,
                        height: dims.height,
                        resLabel,
                        isLowRes,
                        isMature,
                        mime: MIME_TYPES[ext] || "image/png",
                        filePath: fbPath,
                        offset: 0,
                        size: fbSize,
                    });
                    break;
                }
            }
        }
    }

    cachedWallpapers = results;
    writeWallpapersDiskCache(rootsSig, results);
    return results;
}

function sanitizeCssRgbTriplet(val) {
    if (typeof val !== "string") return undefined;
    const m = /^\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*$/.exec(val);
    if (!m) return undefined;
    const r = Number(m[1]), g = Number(m[2]), b = Number(m[3]);
    if (r > 255 || g > 255 || b > 255) return undefined;
    return `${r}, ${g}, ${b}`;
}

function sanitizeUiFontChoice(val) {
    if (typeof val !== "string") return undefined;
    const s = val.trim();
    if (!s || s.length > 140) return undefined;
    // Block CSS injection tokens (semicolons, braces, parens, url(), expression(), colons, backslashes)
    if (/[;{}():\\<>@!]|url\s*\(|expression\s*\(/i.test(s)) return undefined;
    if (!/^[\p{L}\p{N} _.,'"-]+$/u.test(s)) return undefined;
    return s;
}

const WEATHER_ALLOWED_HOSTS = ["geocoding-api.open-meteo.com", "api.open-meteo.com"];
const WEATHER_CACHE_TTL_MS = 30 * 60 * 1000;
const WEATHER_MAX_CACHE = 32;
const _weatherCache = new Map(); // normCity -> { ts, payload }
const _weatherInFlight = new Map();

function sanitizeWeatherCity(val) {
    if (typeof val !== "string") return undefined;
    const cleaned = val.replace(/[\r\n\0<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, 100);
    return cleaned;
}

function mapWmoToWeatherEffect(wmoCode, windSpeedKmh = 0) {
    const code = Number(wmoCode);
    const wind = Number(windSpeedKmh);
    if (Number.isFinite(code)) {
        if (code >= 95 && code <= 99) return "storm";
        if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "snow";
        if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return "rain";
        if (code === 45 || code === 48) return "fog";
    }
    if (Number.isFinite(wind) && wind >= 32) return "wind";
    return "clear";
}

function clearWeatherCache() {
    _weatherCache.clear();
    _weatherInFlight.clear();
}

async function fetchLiveWeatherForCity(rawCity, opts = {}) {
    const city = sanitizeWeatherCity(rawCity);
    if (!city) {
        return { ok: false, error: "city_required", effect: "clear" };
    }
    const cacheKey = city.toLowerCase();
    const now = Number.isFinite(Number(opts.now)) ? Number(opts.now) : Date.now();
    const cached = _weatherCache.get(cacheKey);
    if (!opts.force && cached && (now - cached.ts) < WEATHER_CACHE_TTL_MS) {
        return { ...cached.payload, cached: true };
    }
    if (!opts.force && _weatherInFlight.has(cacheKey)) {
        return _weatherInFlight.get(cacheKey);
    }

    const task = (async () => {
        let proxy = null;
        if (!opts.fetchImpl) {
            try { proxy = await proxyForwarding.resolveExternalProxy(); } catch {}
        }
        const netOpts = {
            allowedHosts: WEATHER_ALLOWED_HOSTS,
            timeoutMs: 6000,
            maxBytes: 512 * 1024,
            userAgent: "Antigravity-Weather/1.0",
            proxy,
            ...(typeof opts.fetchImpl === "function" ? { fetchImpl: opts.fetchImpl } : {}),
            ...(typeof opts.lookupFn === "function" ? { lookupFn: opts.lookupFn } : {}),
        };
        const geoUrl = "https://geocoding-api.open-meteo.com/v1/search?name=" + encodeURIComponent(city) + "&count=1&language=ru&format=json";
        const geoRes = await fetchSafePublicHttpsJson(geoUrl, netOpts);
        if (!geoRes || !geoRes.ok) {
            if (cached) return { ...cached.payload, cached: true, stale: true };
            return { ok: false, error: geoRes?.error || "network_error", effect: "clear", city };
        }
        const first = Array.isArray(geoRes.data?.results) ? geoRes.data.results[0] : null;
        const lat = Number(first?.latitude);
        const lon = Number(first?.longitude);
        if (!first || !Number.isFinite(lat) || !Number.isFinite(lon)) {
            return { ok: false, error: "city_not_found", effect: "clear", city };
        }
        const fcUrl = "https://api.open-meteo.com/v1/forecast?latitude=" + encodeURIComponent(lat) +
            "&longitude=" + encodeURIComponent(lon) +
            "&current=temperature_2m,weather_code,wind_speed_10m&wind_speed_unit=kmh&timezone=auto";
        const fcRes = await fetchSafePublicHttpsJson(fcUrl, netOpts);
        if (!fcRes || !fcRes.ok || !fcRes.data?.current) {
            if (cached) return { ...cached.payload, cached: true, stale: true };
            return { ok: false, error: fcRes?.error || "forecast_error", effect: "clear", city };
        }
        const cur = fcRes.data.current;
        const wmoCode = Number(cur.weather_code ?? 0);
        const tempC = Number.isFinite(Number(cur.temperature_2m)) ? Math.round(Number(cur.temperature_2m) * 10) / 10 : null;
        const windKmh = Number.isFinite(Number(cur.wind_speed_10m)) ? Math.round(Number(cur.wind_speed_10m) * 10) / 10 : 0;
        const effect = mapWmoToWeatherEffect(wmoCode, windKmh);
        const resolvedName = String(first.name || city).trim();
        const country = String(first.country_code || first.country || "").trim();
        const payload = {
            ok: true,
            city: resolvedName,
            country,
            tempC,
            wmoCode,
            windKmh,
            effect,
            fetchedAt: now,
            cached: false,
        };
        if (_weatherCache.size >= WEATHER_MAX_CACHE) {
            const oldestKey = _weatherCache.keys().next().value;
            if (oldestKey !== undefined) _weatherCache.delete(oldestKey);
        }
        _weatherCache.set(cacheKey, { ts: now, payload });
        return payload;
    })().finally(() => {
        _weatherInFlight.delete(cacheKey);
    });

    _weatherInFlight.set(cacheKey, task);
    return task;
}

function sanitizeAppearanceConfig(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    const out = {};
    const numKeys = {
        timerMinutes: [1, 1440],
        dim: [0, 0.95],
        videoBlur: [0, 30],
        panelAlpha: [0, 1],
        panelBlurPx: [0, 32],
        lumaBoost: [0, 0.92],
        playbackRate: [0.25, 2.5],
        videoSat: [0.2, 2.5],
        videoContrast: [0.5, 2.0],
        fontSizePx: [11, 18],
        radiusPx: [0, 24],
        wallpaperVolume: [0, 1],
        parallaxStrength: [0.2, 2.0],
        weatherIntensity: [0.2, 1.0],
        weatherVolume: [0, 1],
        shaderSpeed: [0.1, 3.0],
        shaderScale: [0.3, 3.0],
        shaderReactivity: [0, 1],
        currentIndex: [-1, 100000],
    };
    for (const [k, [min, max]] of Object.entries(numKeys)) {
        if (typeof raw[k] === "number" && Number.isFinite(raw[k])) {
            out[k] = Math.max(min, Math.min(max, raw[k]));
        }
    }
    const boolKeys = [
        "paused", "muted", "autoContrast", "adaptiveAccent", "privacyMode", "privacyHidePaths",
        "hideMature", "hideLowRes", "reduceBackdropBlur", "pauseVideoInModal",
        "pauseVideoOnBlur", "reduceMotion", "staticWallpaperMode", "wallpaperEnabled",
        "parallaxEnabled", "weatherSoundEnabled",
        "globalShortcutsEnabled", "globalShortcutTabs", "globalShortcutPrivacy", "globalShortcutSummon",
        "stopServerOnTabClose", "showTopTabBar", "useCustomBg", "useCustomText",
        "darkUseCustomBg", "darkUseCustomText", "lightUseCustomBg", "lightUseCustomText",
        "devModeEnabled",
    ];
    for (const k of boolKeys) {
        if (typeof raw[k] === "boolean") out[k] = raw[k];
    }
    if (raw.themeMode === "dark" || raw.themeMode === "light" || raw.themeMode === "system") out.themeMode = raw.themeMode;
    if (raw.uiContrast === "default" || raw.uiContrast === "high") out.uiContrast = raw.uiContrast;
    if (raw.privacyRevealMode === "never" || raw.privacyRevealMode === "modifier" || raw.privacyRevealMode === "hover") {
        out.privacyRevealMode = raw.privacyRevealMode;
    }
    if (raw.privacyHideStyle === "blur" || raw.privacyHideStyle === "mask") {
        out.privacyHideStyle = raw.privacyHideStyle;
    }
    if (raw.playMode === "lock" || raw.playMode === "seq" || raw.playMode === "random") out.playMode = raw.playMode;
    if (raw.videoFit === "cover" || raw.videoFit === "contain") out.videoFit = raw.videoFit;
    if (raw.mediaFilter === "all" || raw.mediaFilter === "video" || raw.mediaFilter === "image") out.mediaFilter = raw.mediaFilter;
    if (raw.weatherMode === "off" || raw.weatherMode === "rain" || raw.weatherMode === "storm" || raw.weatherMode === "snow" || raw.weatherMode === "wind" || raw.weatherMode === "fog" || raw.weatherMode === "auto") {
        out.weatherMode = raw.weatherMode;
    }
    const cleanCity = sanitizeWeatherCity(raw.weatherCity);
    if (cleanCity !== undefined) out.weatherCity = cleanCity;
    if (raw.accountStartupMode === "picker" || raw.accountStartupMode === "primary" || raw.accountStartupMode === "last" || raw.accountStartupMode === "all_open") {
        out.accountStartupMode = raw.accountStartupMode;
    }
    if (typeof raw.primaryAccountId === "string" && /^[a-z0-9_-]{1,64}$/i.test(raw.primaryAccountId.trim())) {
        out.primaryAccountId = raw.primaryAccountId.trim().toLowerCase();
    }
    if (raw.lang === "ru" || raw.lang === "en") out.lang = raw.lang;
    if (typeof raw.currentId === "string" && raw.currentId.length <= 256 && !/[\r\n\0]/.test(raw.currentId)) {
        out.currentId = raw.currentId;
    }
    if (Array.isArray(raw.hiddenIds)) {
        out.hiddenIds = raw.hiddenIds
            .filter((x) => typeof x === "string" && x.length <= 256 && !/[\r\n\0]/.test(x))
            .slice(0, 2000);
    }
    for (const hexKey of [
        "customAccentHex", "customBgHex", "customTextHex",
        "darkCustomAccentHex", "darkCustomBgHex", "darkCustomTextHex",
        "lightCustomAccentHex", "lightCustomBgHex", "lightCustomTextHex",
    ]) {
        if (typeof raw[hexKey] === "string" && /^#[0-9a-fA-F]{6}$/.test(raw[hexKey].trim())) {
            out[hexKey] = raw[hexKey].trim().toLowerCase();
        }
    }
    const cleanAccent = sanitizeCssRgbTriplet(raw.accentRgb);
    if (cleanAccent) out.accentRgb = cleanAccent;
    const cleanTint = sanitizeCssRgbTriplet(raw.tintRgb);
    if (cleanTint) out.tintRgb = cleanTint;
    const cleanFont = sanitizeUiFontChoice(raw.uiFontChoice);
    if (cleanFont) out.uiFontChoice = cleanFont;

    if (typeof raw.bgMode === "string" && VALID_BG_MODES.has(raw.bgMode.trim())) {
        out.bgMode = raw.bgMode.trim();
        out.wallpaperEnabled = out.bgMode !== "solid";
    } else if (typeof out.wallpaperEnabled === "boolean") {
        out.bgMode = out.wallpaperEnabled ? "wallpaper" : "solid";
    }
    if (typeof raw.shaderPresetId === "string" && VALID_SHADER_PRESET_ID_SET.has(raw.shaderPresetId.trim())) {
        out.shaderPresetId = raw.shaderPresetId.trim();
    }
    if (typeof raw.shaderCustomCode === "string" && !raw.shaderCustomCode.includes("\0")) {
        if (Buffer.byteLength(raw.shaderCustomCode, "utf8") <= MAX_SHADER_CODE_BYTES) {
            out.shaderCustomCode = raw.shaderCustomCode;
        }
    }
    return out;
}

function sanitizeThemeAppearanceConfig(raw) {
    const clean = sanitizeAppearanceConfig(raw);
    const out = {};
    for (const [k, v] of Object.entries(clean)) {
        if (THEME_APPEARANCE_KEYS.has(k)) {
            out[k] = v;
        }
    }
    return out;
}

function resolveBgModeFromConfig(cfg) {
    const c = cfg && typeof cfg === "object" ? cfg : {};
    if (typeof c.bgMode === "string" && VALID_BG_MODES.has(c.bgMode)) return c.bgMode;
    return c.wallpaperEnabled === false ? "solid" : "wallpaper";
}

function sanitizePresetId(rawId, fallbackName = "") {
    let base = String(rawId || "").trim().replace(/\.json$/i, "");
    if (!base && fallbackName) {
        const cyrMap = {
            а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "yo", ж: "zh", з: "z", и: "i", й: "y",
            к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f",
            х: "kh", ц: "ts", ч: "ch", ш: "sh", щ: "shch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
        };
        const tr = String(fallbackName).trim().toLowerCase().split("").map((ch) => (ch in cyrMap ? cyrMap[ch] : ch)).join("");
        base = tr.replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
        if (!base) {
            base = "preset-" + crypto.createHash("sha256").update(String(fallbackName), "utf8").digest("hex").slice(0, 10);
        }
    }
    if (!/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(base) || base === "." || base === ".." || base.includes("..")) {
        return "";
    }
    return base;
}

function resolvePresetFilePath(id) {
    const cleanId = sanitizePresetId(id);
    if (!cleanId) return null;
    const baseDir = path.resolve(getPresetsDir());
    const dst = path.resolve(baseDir, `${cleanId}.json`);
    const rel = path.relative(baseDir, dst);
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return null;
    return { id: cleanId, fileName: `${cleanId}.json`, filePath: dst };
}

function readPresetRecordSync(filePath, fallbackId) {
    const st = fs.lstatSync(filePath);
    if (!st.isFile() || st.isSymbolicLink() || st.size <= 2 || st.size > 512 * 1024) return null;
    const sig = `${Math.trunc(Number(st.mtimeMs) || 0)}:${Number(st.size) || 0}`;
    const cached = _presetRecordCache.get(filePath);
    if (cached && cached.sig === sig && cached.id === fallbackId) {
        return cached.record;
    }
    const raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const schema = raw.schema === THEME_BUNDLE_SCHEMA || raw.schema === SETTINGS_BUNDLE_SCHEMA ? raw.schema : "";
    if (!schema) return null;
    const isThemeOnly = schema === THEME_BUNDLE_SCHEMA;
    const appRaw = raw.appearance && typeof raw.appearance === "object" ? raw.appearance : {};
    const appearance = isThemeOnly ? sanitizeThemeAppearanceConfig(appRaw) : sanitizeAppearanceConfig(appRaw);
    const metaName = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 80) : fallbackId;
    const record = {
        id: fallbackId,
        fileName: path.basename(filePath),
        name: metaName,
        schema,
        isThemeOnly,
        exportedAt: typeof raw.exportedAt === "string" ? raw.exportedAt : new Date(st.mtimeMs || Date.now()).toISOString(),
        bundle: raw,
        meta: {
            themeMode: appearance.themeMode || "dark",
            bgMode: resolveBgModeFromConfig(appearance),
            shaderPresetId: appearance.shaderPresetId || "liquid-chrome",
            accentRgb: appearance.accentRgb || BASE_THEME.accentRgb,
            customAccentHex: appearance.customAccentHex || "",
        },
    };
    if (_presetRecordCache.size > 200) _presetRecordCache.clear();
    _presetRecordCache.set(filePath, { sig, id: fallbackId, record });
    return record;
}

function listAppearancePresets() {
    const dir = getPresetsDir();
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
    const out = [];
    for (const ent of entries) {
        if (out.length >= 100) break;
        if (!ent.isFile() || ent.isSymbolicLink() || !ent.name.toLowerCase().endsWith(".json")) continue;
        const id = sanitizePresetId(ent.name);
        if (!id) continue;
        const info = resolvePresetFilePath(id);
        if (!info) continue;
        try {
            const rec = readPresetRecordSync(info.filePath, info.id);
            if (!rec) continue;
            out.push({
                id: rec.id,
                fileName: rec.fileName,
                name: rec.name,
                schema: rec.schema,
                isThemeOnly: rec.isThemeOnly,
                exportedAt: rec.exportedAt,
                meta: rec.meta,
            });
        } catch {}
    }
    out.sort((a, b) => String(b.exportedAt || "").localeCompare(String(a.exportedAt || "")));
    return out;
}

function readAppearancePreset(id) {
    const info = resolvePresetFilePath(id);
    if (!info) return null;
    try {
        return readPresetRecordSync(info.filePath, info.id);
    } catch {
        return null;
    }
}

function saveAppearancePreset({ id, name, bundle }) {
    if (!bundle || typeof bundle !== "object" || Array.isArray(bundle)) {
        return { ok: false, error: "Invalid preset bundle" };
    }
    const cleanName = typeof name === "string" ? name.trim().slice(0, 80) : "";
    const cleanId = sanitizePresetId(id, cleanName || `preset-${Date.now()}`);
    if (!cleanId) return { ok: false, error: "Invalid preset id/name" };
    const info = resolvePresetFilePath(cleanId);
    if (!info) return { ok: false, error: "Unsafe preset path" };
    const payload = {
        ...bundle,
        schema: bundle.schema === THEME_BUNDLE_SCHEMA ? THEME_BUNDLE_SCHEMA : SETTINGS_BUNDLE_SCHEMA,
        name: cleanName || cleanId,
        exportedAt: new Date().toISOString(),
    };
    atomicWriteFileSync(info.filePath, JSON.stringify(payload, null, 2), { encoding: "utf8", mode: 0o600, ensureDir: false });
    _presetRecordCache.delete(info.filePath);
    return { ok: true, id: info.id, fileName: info.fileName, path: info.filePath, name: payload.name };
}

function deleteAppearancePreset(id) {
    const info = resolvePresetFilePath(id);
    if (!info) return { ok: false, error: "Invalid preset id" };
    try {
        const st = fs.lstatSync(info.filePath);
        if (!st.isFile() || st.isSymbolicLink()) return { ok: false, error: "Unsafe preset target" };
        fs.unlinkSync(info.filePath);
        _presetRecordCache.delete(info.filePath);
        return { ok: true, id: info.id };
    } catch (e) {
        return { ok: false, error: e && e.code === "ENOENT" ? "Not found" : (e?.message || "Delete failed") };
    }
}


function isSafeOpenDirectory(dir) {
    if (typeof dir !== "string" || !dir.trim()) return false;
    const s = dir.trim();
    if (!path.isAbsolute(s) || /^[\\/]{2}/.test(s)) return false;
    try {
        return fs.statSync(s).isDirectory();
    } catch {
        return false;
    }
}

function clearWallpaperCache() {
    cachedWallpapers = null;
    _wallpaperCfgCache = { key: "", sig: "", dir: "", parsed: null };
    _customFontsCache = { dir: "", sig: "", list: null };
    _presetRecordCache.clear();
    try {
        const fp = getWallpapersScanCachePath();
        if (fp && fs.existsSync(fp)) fs.unlinkSync(fp);
    } catch {}
}

module.exports = {
    SETTINGS_BUNDLE_SCHEMA,
    THEME_BUNDLE_SCHEMA,
    VALID_BG_MODES,
    THEME_APPEARANCE_KEYS,
    DEFAULT_WALLPAPER_DIR,
    VIDEO_EXTS,
    IMAGE_EXTS,
    FONT_EXTS,
    MAX_VIDEO_DURATION_SEC,
    MAX_VIDEO_SIZE_BYTES,
    MAX_FONT_SIZE_BYTES,
    BASE_THEME,
    LIGHT_DEFAULT_TINT_RGB,
    LIGHT_DEFAULT_BG_HEX,
    DARK_DEFAULT_BG_HEX,
    LIGHT_DEFAULT_TEXT_HEX,
    DARK_DEFAULT_TEXT_HEX,
    LIGHT_DEFAULT_ACCENT_HEX,
    DARK_DEFAULT_ACCENT_HEX,
    MIME_TYPES,
    FONT_MIME_TYPES,
    FONT_FORMAT_HINTS,
    setPathsProvider,
    setNativeImageProvider,
    getActiveProfile,
    getUserConfigDir,
    getPresetsDir,
    getPointerConfigDir: () => resolveBaseAppConfigDir(getPathsMod(), getFallbackUserDataDir()),
    getPatcherRootDir: () => getPatcherRootDir(getPathsMod(), getFallbackUserDataDir()),
    getDevDumpsDir: () => getDevDumpsDir(getPathsMod(), getFallbackUserDataDir()),
    getAppearanceConfigPath,
    readAppearanceConfig,
    writeAppearanceConfig,
    invalidateAppearanceConfigCache,
    getAppearanceConfigGeneration,
    getWallpaperDir,
    getWallpaperDirs,
    getCustomWallpaperDir,
    getCustomFontsDir,
    findLinuxSteamWorkshopDir,
    isHighQualitySceneMedia,
    resolveWeTexImageSource,
    parseMp4Metadata,
    parseImageDimensions,
    classifyResolution,
    sanitizeFontFileName,
    deriveFontFamilyName,
    scanCustomFonts,
    resolveCustomFontFile,
    isValidFontMagicBytes,
    saveCustomFontBuffer,
    scanCustomWallpapers,
    scanWallpapers,
    clearWallpaperCache,
    sanitizeCssRgbTriplet,
    sanitizeUiFontChoice,
    sanitizeWeatherCity,
    mapWmoToWeatherEffect,
    clearWeatherCache,
    fetchLiveWeatherForCity,
    sanitizeAppearanceConfig,
    sanitizeThemeAppearanceConfig,
    resolveBgModeFromConfig,
    sanitizePresetId,
    listAppearancePresets,
    readAppearancePreset,
    saveAppearancePreset,
    deleteAppearancePreset,
    isSafeOpenDirectory,
};
