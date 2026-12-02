"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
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
try { electronApp = require("electron").app; } catch {}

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
const MAX_VIDEO_DURATION_SEC = 240;
const MAX_VIDEO_SIZE_BYTES = 1200 * 1024 * 1024;
const MAX_FONT_SIZE_BYTES = 25 * 1024 * 1024;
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
    const libraries = [];
    for (const root of steamRoots) {
        if (!fs.existsSync(root)) continue;
        if (!libraries.includes(root)) libraries.push(root);
        try {
            const vdfPath = path.join(root, "steamapps", "libraryfolders.vdf");
            if (fs.existsSync(vdfPath)) {
                const content = fs.readFileSync(vdfPath, "utf8");
                const re = /"path"\s+"([^"]+)"/gi;
                let m;
                while ((m = re.exec(content)) !== null) {
                    const lib = m[1].replace(/\\\\/g, "/");
                    if (lib && fs.existsSync(lib) && !libraries.includes(lib)) {
                        libraries.push(lib);
                    }
                }
            }
        } catch {}
    }
    for (const lib of libraries) {
        const ws = path.join(lib, "steamapps", "workshop", "content", "431960");
        if (fs.existsSync(ws)) return ws;
    }
    return "";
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

function getWallpaperDir() {
    try {
        const { parsed } = readWallpaperConfigFile();
        if (parsed && parsed.wallpaperDir && fs.existsSync(parsed.wallpaperDir)) {
            return parsed.wallpaperDir;
        }
    } catch {}
    if (process.platform === "win32" && DEFAULT_WALLPAPER_DIR && fs.existsSync(DEFAULT_WALLPAPER_DIR)) {
        return DEFAULT_WALLPAPER_DIR;
    }
    if (process.platform === "linux") {
        const linuxWs = findLinuxSteamWorkshopDir();
        if (linuxWs) return linuxWs;
    }
    return "";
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
            } else if (VIDEO_EXTS.has(ext) && size <= MAX_VIDEO_SIZE_BYTES) {
                const meta = parseMp4Metadata(fullPath, 0, size);
                if (meta.duration > MAX_VIDEO_DURATION_SEC) continue;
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

function scanWallpapers(force = false) {
    if (cachedWallpapers && !force) return cachedWallpapers;
    const results = [];
    // 1. Scan custom user wallpapers (photos & videos)
    scanCustomWallpapers(getCustomWallpaperDir(), results);

    // 2. Scan Steam Wallpaper Engine Workshop folder
    const rootDir = getWallpaperDir();
    if (!fs.existsSync(rootDir)) { cachedWallpapers = results; return results; }

    let workshopDirs = [];
    try { workshopDirs = fs.readdirSync(rootDir); } catch { cachedWallpapers = results; return results; }

    for (const d of workshopDirs) {
        const fullDir = path.join(rootDir, d);
        let st;
        try { st = fs.lstatSync(fullDir); } catch { continue; }
        if (!st.isDirectory() || st.isSymbolicLink()) continue;

        let title = "";
        let contentRating = "Everyone";
        let tags = [];
        const pjPath = path.join(fullDir, "project.json");
        try {
            const pjSt = fs.lstatSync(pjPath);
            if (pjSt.isFile() && !pjSt.isSymbolicLink() && pjSt.size > 0 && pjSt.size <= 1024 * 1024) {
                const pj = JSON.parse(fs.readFileSync(pjPath, "utf8"));
                if (pj.title && typeof pj.title === "string") title = pj.title.trim();
                if (pj.contentrating && typeof pj.contentrating === "string") contentRating = pj.contentrating.trim();
                if (Array.isArray(pj.tags)) tags = pj.tags.map((t) => String(t));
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
                if (vSize <= 0 || vSize > MAX_VIDEO_SIZE_BYTES) continue;
                const ext = path.extname(vPath).toLowerCase();
                const meta = parseMp4Metadata(vPath, 0, vSize);
                if (meta.duration > MAX_VIDEO_DURATION_SEC) continue;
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
                const hdr = Buffer.alloc(65536);
                const bytesRead = fs.readSync(fd, hdr, 0, 65536, 0);
                let pos = 0;
                const verLen = hdr.readUInt32LE(pos);
                pos += 4 + verLen;
                const count = hdr.readUInt32LE(pos);
                pos += 4;
                const items = [];
                for (let i = 0; i < count; i++) {
                    if (pos + 4 > bytesRead) break;
                    const nLen = hdr.readUInt32LE(pos);
                    pos += 4;
                    if (pos + nLen + 8 > bytesRead) break;
                    const name = hdr.toString("utf8", pos, pos + nLen);
                    pos += nLen;
                    const off = hdr.readUInt32LE(pos);
                    pos += 4;
                    const len = hdr.readUInt32LE(pos);
                    pos += 4;
                    items.push({ name, off, len });
                }
                const dataStart = pos;
                const mp4Texs = [];
                items.sort((a, b) => b.len - a.len);
                for (const it of items) {
                    if (!it.name.endsWith(".tex") || it.len < 800000) continue;
                    const absOff = dataStart + it.off;
                    const sample = Buffer.alloc(256);
                    fs.readSync(fd, sample, 0, 256, absOff);
                    const ftypIdx = sample.indexOf(FTYP_MAGIC);
                    if (ftypIdx >= 4) {
                        mp4Texs.push({ it, offset: absOff + ftypIdx - 4, size: it.len - (ftypIdx - 4) });
                    }
                }
                for (const m of mp4Texs) {
                    if (!Number.isFinite(m.size) || m.size <= 0) continue;
                    const meta = parseMp4Metadata(pkgPath, m.offset, m.size);
                    if (meta.duration > MAX_VIDEO_DURATION_SEC) continue;
                    const tag = mp4Texs.length > 1 ? " - " + path.basename(m.it.name, ".tex") : "";
                    const { resLabel, isLowRes } = classifyResolution(meta.width, meta.height);
                    results.push({
                        index: results.length,
                        id: d + "_" + path.basename(m.it.name),
                        name: (title || d) + tag,
                        folder: d,
                        kind: "video",
                        duration: meta.duration > 0 ? meta.duration : null,
                        width: meta.width,
                        height: meta.height,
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
            } catch {} finally {
                if (fd !== undefined) { try { fs.closeSync(fd); } catch {} }
            }
        }

        if (!addedFromPkg) {
            for (const fb of ["wallpaper.png", "wallpaper.jpg"]) {
                const fbPath = path.join(fullDir, fb);
                let fbSt;
                try { fbSt = fs.lstatSync(fbPath); } catch { continue; }
                if (!fbSt.isFile() || fbSt.isSymbolicLink() || fbSt.size <= 0) continue;
                const fbSize = fbSt.size;
                const dims = parseImageDimensions(fbPath, 0, fbSize);
                const { resLabel, isLowRes } = classifyResolution(dims.width, dims.height);
                const ext = path.extname(fb).toLowerCase();
                results.push({
                    index: results.length,
                    id: d + "_" + fb,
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

    cachedWallpapers = results;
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
    getCustomWallpaperDir,
    getCustomFontsDir,
    findLinuxSteamWorkshopDir,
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
