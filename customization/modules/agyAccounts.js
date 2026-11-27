"use strict";
const fs = require("fs");
const path = require("path");
const os = require("os");
const crypto = require("crypto");
const http = require("http");
const https = require("https");
const tls = require("tls");
const dns = require("dns");
const net = require("net");
const { spawn } = require("child_process");

let electronApp = null;
let pathsMod = null;
let winIsolation = null;
try { electronApp = require("electron").app; } catch {}
try { pathsMod = require("./paths"); } catch {}
try { winIsolation = require("./agyWinUserIsolation"); } catch {}

const AVATAR_CACHE_MAX_BYTES = 512 * 1024;
const AVATAR_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const AVATAR_FETCH_TIMEOUT_MS = 8000;
const AVATAR_MAX_REDIRECTS = 3;

const BLOCKED_PROFILE_CLONE_FILES = new Set([
    "installation_id",
    "installation_uuid",
    "antigravity_state.pbtxt",
    "conversation_summaries.db",
    "agy_accounts.json",
    "agy_active_profile.json",
]);

const BLOCKED_PROFILE_CLONE_DIRS = new Set([
    "partitions",
    "plugin_data",
    "conversations",
    "brain",
    "agy_winuser_creds",
    "avatar_cache",
]);

const BLOCKED_PROFILE_CLONE_KEYS = new Set([
    "installation_id",
    "installationid",
    "installation_uuid",
    "installationuuid",
    "remotecontrolhostname",
    "remote_control_hostname",
    "machineid",
    "machine_id",
    "deviceid",
    "device_id",
    "telemetrymachineid",
]);

const _avatarInFlight = new Map();

function getLsMod() {
    try { return require("./languageServer"); } catch { return null; }
}

function getTabManager() {
    try { return require("./agyTabManager"); } catch { return null; }
}

function getAppDataRoot() {
    if (electronApp && typeof electronApp.getPath === "function") {
        try { return electronApp.getPath("appData"); } catch {}
    }
    if (process.platform === "win32") {
        return process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
    }
    if (process.platform === "darwin") {
        return path.join(os.homedir(), "Library", "Application Support");
    }
    return process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
}

function getAccountsFile() {
    return path.join(getAppDataRoot(), "agy_accounts.json");
}

function sanitizeId(raw) {
    const s = String(raw || "").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
    return s || "default";
}

function normalizeRequestedId(raw) {
    if (typeof raw !== "string") return null;
    const id = raw.trim().toLowerCase();
    return id && /^[a-z0-9_-]+$/.test(id) ? id : null;
}

function classifyTierType(tier) {
    if (!tier) return "trial";
    const s = [
        typeof tier === "string" ? tier : "",
        tier.id,
        tier.name,
        tier.planName,
        tier.teamsTier,
    ].filter(Boolean).join(" ").toLowerCase();
    if (!s) return "trial";
    if (s.includes("ultra")) return "ultra";
    if (s.includes("pro") || s.includes("plus") || s.includes("paid") || s.includes("business") || s.includes("team") || s.includes("standard")) return "pro";
    return "trial";
}

function cleanModelLabel(label) {
    if (!label || typeof label !== "string") return "";
    let s = label.trim();

    if (/^(?:orchestrator|оркестратор)(?:\s|$|\(|\:|\-)/i.test(s)) {
        s = s.replace(/\s*\((?:neon|неон)\)/gi, "")
             .replace(/\s*-\s*(?:neon|неон)/gi, "")
             .replace(/\s*:\s*(?:neon|неон)/gi, "")
             .replace(/\b(?:gemini\s+4\s+neon|neon|неон)\b/gi, "")
             .trim();
    }

    s = s.replace(/\s*\((?:extra\s+high|ultra\s+high|high|medium|low|максимальный|высокий|средний|низкий)\)/gi, "")
         .replace(/\s*-\s*(?:extra\s+high|ultra\s+high|high|medium|low|максимальный|высокий|средний|низкий)$/gi, "")
         .replace(/\s*:\s*(?:extra\s+high|ultra\s+high|high|medium|low|максимальный|высокий|средний|низкий)$/gi, "")
         .replace(/\s+(?:extra\s+high|ultra\s+high|high|medium|low|максимальный|высокий|средний|низкий)$/gi, "")
         .trim();

    return s.replace(/\s+/g, " ");
}

function classifyFamily(lbl) {
    const s = String(lbl || "").toLowerCase();
    if (s.includes("claude") || s.includes("sonnet") || s.includes("opus") || s.includes("haiku") || s.includes("gpt") || /\bo[134]\b/.test(s)) {
        return "claude_gpt";
    }
    if (
        s.includes("gemini") ||
        s.includes("argon") ||
        s.includes("carbon") ||
        s.includes("hydrogen") ||
        s.includes("neon") ||
        s.includes("orchestrator") ||
        s.includes("оркестратор")
    ) {
        return "gemini";
    }
    return "other:" + s;
}

function normalizeQuotasForTier(quotas, tier) {
    if (!Array.isArray(quotas) || quotas.length === 0) return [];
    const hasTierInfo = Boolean(
        tier &&
        (typeof tier === "string"
            ? tier.trim()
            : [tier.id, tier.name, tier.planName, tier.teamsTier].some((v) => typeof v === "string" && v.trim()))
    );
    const tierType = hasTierInfo ? classifyTierType(tier) : "unknown";
    const out = [];
    const seen = new Set();
    let geminiGroup = null;
    let claudeGroup = null;

    const mergeIntoGroup = (group, q, defaultLabel) => {
        if (!group) return { ...q, label: defaultLabel };
        if (q.remainingFraction >= 0) {
            group.remainingFraction = group.remainingFraction < 0
                ? q.remainingFraction
                : Math.min(group.remainingFraction, q.remainingFraction);
        }
        if (!group.resetTime && q.resetTime) group.resetTime = q.resetTime;
        return group;
    };

    for (const q of quotas) {
        if (!q || typeof q !== "object") continue;
        const lbl = cleanModelLabel(String(q.label || q.modelId || ""));
        if (!lbl) continue;

        // Automatically hide locked/unavailable models (0% with no active resetTime, or 0% on Trial)
        if (q.remainingFraction === 0 && (!q.resetTime || tierType === "trial")) continue;

        const fam = classifyFamily(lbl);
        if (fam === "gemini") {
            geminiGroup = mergeIntoGroup(geminiGroup, q, "Gemini Models");
            continue;
        }
        if (fam === "claude_gpt") {
            claudeGroup = mergeIntoGroup(claudeGroup, q, "Claude & GPT");
            continue;
        }

        const normKey = lbl.toLowerCase();
        if (seen.has(normKey)) {
            const existing = out.find((item) => item.label.toLowerCase() === normKey);
            if (existing && q.remainingFraction >= 0) {
                existing.remainingFraction = existing.remainingFraction < 0
                    ? q.remainingFraction
                    : Math.min(existing.remainingFraction, q.remainingFraction);
            }
            continue;
        }
        seen.add(normKey);
        out.push({ ...q, label: lbl });
    }

    if (claudeGroup) out.push(claudeGroup);
    if (geminiGroup) out.unshift(geminiGroup);
    return out;
}

function sanitizeQuotaList(raw, tier) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const item of raw) {
        if (!item || typeof item !== "object") continue;
        const label = cleanModelLabel(String(item.label || item.modelId || "").trim().slice(0, 80));
        if (!label) continue;
        const modelId = String(item.modelId || label).trim().slice(0, 120);
        const rawFrac = item.remainingFraction;
        let remainingFraction = (rawFrac === null || rawFrac === undefined || rawFrac === "") ? NaN : Number(rawFrac);
        if (!Number.isFinite(remainingFraction)) remainingFraction = -1;
        else remainingFraction = Math.max(0, Math.min(1, remainingFraction));
        const resetTime = typeof item.resetTime === "string" ? item.resetTime.trim().slice(0, 64) : "";
        out.push({ modelId, label, remainingFraction, resetTime });
        if (out.length >= 24) break;
    }
    return normalizeQuotasForTier(out, tier);
}

function sanitizeTier(raw) {
    if (!raw || typeof raw !== "object") return null;
    const name = String(raw.name || raw.planName || "").trim().slice(0, 80);
    const id = String(raw.id || "").trim().slice(0, 80);
    const planName = String(raw.planName || raw.name || "").trim().slice(0, 80);
    if (!name && !id && !planName) return null;
    const num = (v) => {
        const n = Number(v);
        return Number.isFinite(n) && n >= 0 ? n : null;
    };
    return {
        id,
        name: name || planName,
        planName: planName || name,
        promptCreditsUsed: num(raw.promptCreditsUsed),
        promptCreditsAvail: num(raw.promptCreditsAvail),
        flowCreditsUsed: num(raw.flowCreditsUsed),
        flowCreditsAvail: num(raw.flowCreditsAvail),
    };
}

function sanitizeAvatarUrl(raw) {
    const rawAvatar = typeof raw === "string" ? raw.trim() : "";
    if (!rawAvatar || rawAvatar.length > 65536) return "";
    if (/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/i.test(rawAvatar)) {
        return rawAvatar;
    }
    if (rawAvatar.length <= 1024) {
        try {
            const u = new URL(rawAvatar);
            if (u.protocol === "https:") return u.toString();
        } catch {}
    }
    return "";
}

function isAccountIsolated(account) {
    if (!account || typeof account !== "object") return false;
    const id = sanitizeId(account.id);
    if (id !== "default") return true;
    const rawMode = typeof account.isolationMode === "string" ? account.isolationMode.trim().toLowerCase() : "";
    if (rawMode === "winuser" || rawMode === "profile" || rawMode === "legacy") return true;
    if (rawMode === "native") return false;
    return Boolean(typeof account.winUser === "string" && account.winUser.trim());
}

function serializeAccount(account) {
    const id = sanitizeId(account.id);
    const isDefault = id === "default";
    const rawMode = typeof account.isolationMode === "string" ? account.isolationMode.trim().toLowerCase() : "";
    const rawWinUser = typeof account.winUser === "string" ? account.winUser.trim() : "";

    let isolationMode;
    if (isDefault) {
        if (rawMode === "native" || (!rawMode && !rawWinUser)) {
            isolationMode = "native";
        } else if (process.platform === "win32") {
            isolationMode = rawMode === "legacy" ? "legacy" : "winuser";
        } else {
            isolationMode = "profile";
        }
    } else {
        isolationMode = process.platform === "win32"
            ? (rawMode === "winuser" || rawWinUser
                ? "winuser"
                : (rawMode === "legacy" ? "legacy" : "winuser"))
            : "profile";
    }

    const isolated = !isDefault || isolationMode !== "native";
    const winUser = (!isolated || (process.platform === "win32" && isolationMode === "legacy")) ? "" : rawWinUser;
    const geminiDir = !isolated
        ? ""
        : (typeof account.geminiDir === "string" && account.geminiDir.trim()
            ? account.geminiDir.trim()
            : (winUser && winIsolation ? winIsolation.getIsolatedGeminiDir(id) : ""));

    const sanitizedTier = sanitizeTier(account.tier);
    const rawProxyMode = typeof account.proxyMode === "string" ? account.proxyMode.trim().toLowerCase() : "inherit";
    const proxyMode = rawProxyMode === "direct" || rawProxyMode === "custom" ? rawProxyMode : "inherit";
    const rawProxyUrl = typeof account.proxyUrl === "string" ? account.proxyUrl.trim().slice(0, 512) : "";
    const parsedProxy = rawProxyUrl && winIsolation && typeof winIsolation.parseProxyUrl === "function"
        ? winIsolation.parseProxyUrl(rawProxyUrl, "account")
        : null;
    const proxyUrl = parsedProxy ? parsedProxy.url : "";
    return {
        id,
        customLabel: typeof account.customLabel === "string" ? account.customLabel.trim().slice(0, 48) : "",
        displayName: typeof account.displayName === "string" ? account.displayName.trim().slice(0, 80) : "",
        email: typeof account.email === "string" ? account.email.trim().slice(0, 120) : "",
        avatar: sanitizeAvatarUrl(account.avatar),
        isolationMode,
        winUser,
        geminiDir,
        proxyMode: proxyMode === "custom" && !proxyUrl ? "inherit" : proxyMode,
        proxyUrl,
        tier: sanitizedTier,
        quotas: sanitizeQuotaList(account.quotas, sanitizedTier),
        quotaUpdatedAt: Number(account.quotaUpdatedAt) || 0,
        createdAt: Number(account.createdAt) || Date.now(),
        lastUsedAt: Number(account.lastUsedAt) || Date.now(),
    };
}

// In-memory live runtime state per account (never written stale to disk)
const _runtimeByAccount = new Map();
const _changeListeners = new Set();

function onAccountsChanged(listener) {
    if (typeof listener !== "function") return () => {};
    _changeListeners.add(listener);
    return () => _changeListeners.delete(listener);
}

function emitAccountsChanged(reason = "update") {
    const payload = getAccountsSnapshot();
    for (const fn of [..._changeListeners]) {
        try { fn(payload, reason); } catch {}
    }
}

function getRuntimeState(accountId) {
    const id = sanitizeId(accountId);
    let rt = _runtimeByAccount.get(id);
    if (!rt) {
        rt = {
            tabOpen: false,
            status: "stopped", // stopped | starting | ready | working | waiting | error
            activeAgentCount: 0,
            waitingForUser: false,
            isLiveQuota: false,
            lastError: "",
            updatedAt: 0,
        };
        _runtimeByAccount.set(id, rt);
    }
    return rt;
}

function updateRuntimeState(accountId, patch = {}, shouldEmit = true) {
    const id = sanitizeId(accountId);
    const rt = getRuntimeState(id);
    let changed = false;

    if (typeof patch.tabOpen === "boolean" && rt.tabOpen !== patch.tabOpen) {
        rt.tabOpen = patch.tabOpen;
        changed = true;
    }
    if (typeof patch.activeAgentCount === "number" && Number.isFinite(patch.activeAgentCount)) {
        const nextCount = Math.max(0, Math.round(patch.activeAgentCount));
        if (rt.activeAgentCount !== nextCount) {
            rt.activeAgentCount = nextCount;
            changed = true;
        }
    }
    if (typeof patch.waitingForUser === "boolean" && rt.waitingForUser !== patch.waitingForUser) {
        rt.waitingForUser = patch.waitingForUser;
        changed = true;
    }
    if (typeof patch.isLiveQuota === "boolean" && rt.isLiveQuota !== patch.isLiveQuota) {
        rt.isLiveQuota = patch.isLiveQuota;
        changed = true;
    }
    if (typeof patch.lastError === "string" && rt.lastError !== patch.lastError) {
        rt.lastError = patch.lastError;
        changed = true;
    }
    if (typeof patch.status === "string" && rt.status !== patch.status) {
        rt.status = patch.status;
        changed = true;
    }

    // Derive coherent live status if tab or background server is running and not starting/error
    const isLive = rt.tabOpen || getRunningProfileSet().has(id);
    if (isLive && rt.status !== "starting" && rt.status !== "error") {
        const derived = rt.waitingForUser
            ? "waiting"
            : (rt.activeAgentCount > 0 ? "working" : "ready");
        if (rt.status !== derived) {
            rt.status = derived;
            changed = true;
        }
    } else if (!isLive && rt.status !== "starting") {
        if (rt.status !== "stopped" || rt.activeAgentCount !== 0 || rt.waitingForUser || rt.isLiveQuota) {
            rt.status = "stopped";
            rt.activeAgentCount = 0;
            rt.waitingForUser = false;
            rt.isLiveQuota = false;
            changed = true;
        }
    }

    rt.updatedAt = Date.now();
    if (changed && shouldEmit) {
        emitAccountsChanged("runtime");
    }
    return rt;
}

function getActiveProfileId() {
    const tm = getTabManager();
    if (tm && typeof tm.getActiveAccountId === "function") {
        const active = tm.getActiveAccountId();
        if (active) return active;
    }
    if (pathsMod && typeof pathsMod.getActiveProfileName === "function") {
        return pathsMod.getActiveProfileName() || "default";
    }
    return "default";
}

function getRunningProfileSet() {
    const lsMod = getLsMod();
    if (lsMod && typeof lsMod.getRunningProfiles === "function") {
        try {
            return new Set(lsMod.getRunningProfiles());
        } catch {}
    }
    return new Set();
}

function getOpenTabsSet() {
    const tm = getTabManager();
    if (tm && typeof tm.getOpenAccountIds === "function") {
        try {
            return new Set(tm.getOpenAccountIds());
        } catch {}
    }
    return new Set();
}

function decorateAccounts(list) {
    const runningSet = getRunningProfileSet();
    const openTabsSet = getOpenTabsSet();
    return list.map((account) => {
        const rt = getRuntimeState(account.id);
        const lsRunning = runningSet.has(account.id);
        const tabOpen = openTabsSet.has(account.id) || rt.tabOpen;
        const isolated = isAccountIsolated(account);
        const isDefaultNative = account.id === "default" && !isolated;
        const needsWinUser = process.platform === "win32" && account.isolationMode === "winuser";
        const isolationReady = isDefaultNative
            ? true
            : (needsWinUser
                ? Boolean(
                    account.winUser &&
                    winIsolation &&
                    winIsolation.isIsolatedAccountProvisionedSync(account.id, account.winUser)
                )
                : true);
        let status = rt.status;
        if (status !== "starting" && status !== "error") {
            if (!lsRunning && !tabOpen) status = "stopped";
            else if (rt.waitingForUser) status = "waiting";
            else if (rt.activeAgentCount > 0) status = "working";
            else status = "ready";
        }
        const parsedProxy = account.proxyUrl && winIsolation && typeof winIsolation.parseProxyUrl === "function"
            ? winIsolation.parseProxyUrl(account.proxyUrl, "account")
            : null;
        const proxyRedactedUrl = account.proxyUrl && winIsolation && typeof winIsolation.redactProxyUrl === "function"
            ? winIsolation.redactProxyUrl(account.proxyUrl)
            : "";
        const hasProxyAuth = Boolean(parsedProxy && (parsedProxy.username || parsedProxy.password));
        const hasProxyUrl = Boolean(account.proxyUrl);
        const lastRoute = winIsolation && typeof winIsolation.getAccountLastRoute === "function"
            ? winIsolation.getAccountLastRoute(account.id)
            : null;
        const { proxyUrl: _strippedProxyUrl, ...safeAccount } = account;
        return {
            ...safeAccount,
            proxyRedactedUrl,
            hasProxyUrl,
            hasProxyAuth,
            lastRouteLabel: lastRoute ? lastRoute.label : "",
            isolated,
            avatarKey: account.avatar
                ? crypto.createHash("sha1").update(account.avatar).digest("hex").slice(0, 10)
                : "",
            switchable: true,
            running: lsRunning,
            lsRunning,
            tabOpen,
            isolationReady,
            status,
            activeAgentCount: lsRunning || tabOpen ? rt.activeAgentCount : 0,
            waitingForUser: lsRunning || tabOpen ? rt.waitingForUser : false,
            isLiveQuota: Boolean((lsRunning || tabOpen) && rt.isLiveQuota),
            lastError: rt.lastError || "",
        };
    });
}

let _accountsCache = { file: "", mtimeMs: -1, size: -1, list: null };

function readAccountsListFromDisk(filePath) {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    if (!Array.isArray(parsed)) return null;
    return parsed
        .filter((a) => a && typeof a === "object" && a.id)
        .map((a) => serializeAccount(a));
}

function loadRawAccounts(forceFresh = false) {
    const file = getAccountsFile();
    if (!forceFresh && _accountsCache.file === file && Array.isArray(_accountsCache.list)) {
        try {
            const st = fs.statSync(file);
            if (st.mtimeMs === _accountsCache.mtimeMs && st.size === _accountsCache.size) {
                return _accountsCache.list.map((a) => serializeAccount(a));
            }
        } catch {}
    }

    let list = null;
    try {
        if (fs.existsSync(file)) {
            list = readAccountsListFromDisk(file);
        }
    } catch {
        list = null;
    }

    // Fallback to .bak if primary agy_accounts.json was corrupted mid-write
    if (!list) {
        const bakFile = `${file}.bak`;
        try {
            if (fs.existsSync(bakFile)) {
                list = readAccountsListFromDisk(bakFile);
            }
        } catch {
            list = null;
        }
    }

    if (!Array.isArray(list)) list = [];

    if (!list.some((a) => a.id === "default")) {
        list.unshift(serializeAccount({
            id: "default",
            customLabel: "",
            displayName: "",
            email: "",
            avatar: "",
            isolationMode: "native",
            createdAt: Date.now(),
            lastUsedAt: Date.now(),
        }));
    }

    try {
        if (fs.existsSync(file)) {
            const st = fs.statSync(file);
            _accountsCache = { file, mtimeMs: st.mtimeMs, size: st.size, list: list.map((a) => serializeAccount(a)) };
        } else {
            _accountsCache = { file: "", mtimeMs: -1, size: -1, list: null };
        }
    } catch {
        _accountsCache = { file: "", mtimeMs: -1, size: -1, list: null };
    }
    return list;
}

function loadAccounts() {
    return decorateAccounts(loadRawAccounts());
}

function getAccountById(profileId) {
    const id = sanitizeId(profileId);
    return loadAccounts().find((a) => a.id === id) || null;
}

function getAccountProxyConfig(profileId) {
    const id = sanitizeId(profileId);
    const raw = loadRawAccounts().find((a) => a.id === id);
    if (!raw) return null;
    return {
        id: raw.id,
        proxyMode: raw.proxyMode || "inherit",
        proxyUrl: raw.proxyUrl || "",
    };
}

function getAccountsSnapshot() {
    const tm = getTabManager();
    const viewMode = tm && typeof tm.getViewMode === "function" ? tm.getViewMode() : "tab";
    const activeTabId = tm && typeof tm.getActiveAccountId === "function" ? tm.getActiveAccountId() : getActiveProfileId();
    const openTabOrder = tm && typeof tm.getOpenAccountIds === "function" ? tm.getOpenAccountIds() : [];
    return {
        activeId: activeTabId || "",
        viewMode, // "picker" | "tab"
        openTabOrder,
        accounts: loadAccounts(),
        platform: process.platform,
    };
}

let _saveTmpSeq = 0;

function sleepSyncMs(ms) {
    if (!(ms > 0)) return;
    try {
        if (typeof SharedArrayBuffer === "function" && typeof Atomics === "object" && typeof Atomics.wait === "function") {
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
            return;
        }
    } catch {}
    const end = Date.now() + ms;
    while (Date.now() < end) { /* fallback */ }
}

function renameOverWithRetrySync(src, dst) {
    const delays = [25, 50, 100, 150, 200];
    for (let i = 0; i <= delays.length; i++) {
        try {
            fs.renameSync(src, dst);
            return;
        } catch (err) {
            const code = err && err.code;
            const retryable = code === "EPERM" || code === "EBUSY" || code === "EACCES";
            if (!retryable || i === delays.length) throw err;
            sleepSyncMs(delays[i]);
        }
    }
}

function saveAccounts(list) {
    const file = getAccountsFile();
    const tmp = `${file}.${process.pid}.${Date.now()}.${++_saveTmpSeq}.tmp`;
    try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const serialized = list.map(serializeAccount);
        const payload = JSON.stringify(serialized, null, 2);
        fs.writeFileSync(tmp, payload, { encoding: "utf8", mode: 0o600 });
        try {
            if (fs.existsSync(file)) fs.copyFileSync(file, `${file}.bak`);
        } catch {}
        renameOverWithRetrySync(tmp, file);
        try {
            const st = fs.statSync(file);
            _accountsCache = { file, mtimeMs: st.mtimeMs, size: st.size, list: serialized };
        } catch {
            _accountsCache = { file: "", mtimeMs: -1, size: -1, list: null };
        }
        try {
            if (pathsMod && typeof pathsMod.invalidateDefaultIsolationCache === "function") {
                pathsMod.invalidateDefaultIsolationCache();
            }
        } catch {}
        return true;
    } catch {
        try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch {}
        _accountsCache = { file: "", mtimeMs: -1, size: -1, list: null };
        return false;
    }
}

function mutateAccounts(mutator) {
    const fresh = loadRawAccounts(true);
    const next = mutator(fresh) || fresh;
    if (!saveAccounts(next)) {
        throw new Error("Failed to save accounts storage");
    }
    return next;
}

function syncCurrentAccount(profileId, info) {
    const id = sanitizeId(profileId || getActiveProfileId());
    const initialList = loadRawAccounts(true);
    if (!initialList.some((a) => a.id === id) && id !== "default") {
        return { ok: false, error: "unknown_account", accounts: decorateAccounts(initialList) };
    }

    const displayName = String(info?.displayName || "").trim();
    const email = String(info?.email || "").trim();
    const avatar = String(info?.avatar || "").trim();
    const nextTier = sanitizeTier(info?.tier);
    const hasFile = fs.existsSync(getAccountsFile());

    let diskChanged = false;
    let nextQuotasForRuntime = [];
    let finalList = initialList;

    const applySync = (list) => {
        let item = list.find((a) => a.id === id);
        if (!item) {
            if (id !== "default") return list;
            item = serializeAccount({ id, createdAt: Date.now(), lastUsedAt: Date.now() });
            list.push(item);
            diskChanged = true;
        }
        const emailOwnedByOther = email && list.some((a) => a.id !== id && a.email && a.email.toLowerCase() === email.toLowerCase());
        if (!emailOwnedByOther || !item.email) {
            if (displayName && item.displayName !== displayName) { item.displayName = displayName; diskChanged = true; }
            if (email && item.email !== email) { item.email = email; diskChanged = true; }
            if (avatar && item.avatar !== avatar) { item.avatar = avatar; diskChanged = true; }
        }
        if (nextTier && JSON.stringify(nextTier) !== JSON.stringify(item.tier)) {
            item.tier = nextTier;
            diskChanged = true;
        }
        const nextQuotas = sanitizeQuotaList(info?.quotas, nextTier || item.tier);
        nextQuotasForRuntime = nextQuotas;
        if (nextQuotas.length > 0) {
            const prevJson = JSON.stringify(item.quotas || []);
            const nextJson = JSON.stringify(nextQuotas);
            if (prevJson !== nextJson || !item.quotaUpdatedAt) {
                item.quotas = nextQuotas;
                item.quotaUpdatedAt = Date.now();
                diskChanged = true;
            } else if (Date.now() - (item.quotaUpdatedAt || 0) > 60000) {
                item.quotaUpdatedAt = Date.now();
                diskChanged = true;
            }
        }
        item.lastUsedAt = Date.now();
        return list;
    };

    try {
        finalList = mutateAccounts(applySync);
    } catch {
        // Fallback when disk write fails, keep in-memory state consistent without false disk claim
        if (!hasFile) diskChanged = false;
    }

    // Update live runtime fields (status / agent count / live quota flag)
    const runtimePatch = {};
    if (nextQuotasForRuntime.length > 0 || nextTier) runtimePatch.isLiveQuota = true;
    if (typeof info?.waitingForUser === "boolean") runtimePatch.waitingForUser = info.waitingForUser;
    if (typeof info?.activeAgentCount === "number" && Number.isFinite(info.activeAgentCount)) {
        runtimePatch.activeAgentCount = info.activeAgentCount;
    }
    if (Object.keys(runtimePatch).length > 0) {
        updateRuntimeState(id, runtimePatch, false);
    }

    const cleanSyncedAvatar = sanitizeAvatarUrl(avatar);
    if (cleanSyncedAvatar) {
        void ensureAvatarCached(id, cleanSyncedAvatar).catch(() => {});
    }

    if (diskChanged || Object.keys(runtimePatch).length > 0) {
        emitAccountsChanged("sync");
    }
    return decorateAccounts(finalList);
}

function spawnProfileWindow(profileId) {
    const id = sanitizeId(profileId);
    const acc = id === "default" ? loadRawAccounts().find((a) => a.id === "default") : null;
    const isolatedDefault = id === "default" && isAccountIsolated(acc);
    const args = (id === "default" && !isolatedDefault) ? [] : ["--agy-profile=" + id];
    const env = Object.assign({}, process.env);
    if (id === "default" && !isolatedDefault) delete env.AGY_PROFILE;
    else env.AGY_PROFILE = id;
    const child = spawn(process.execPath, args, {
        detached: true,
        stdio: "ignore",
        env,
    });
    child.unref();
    return true;
}

async function addAccount(customLabel = "", openInNewWindow = false, opts = {}) {
    const list = loadRawAccounts();
    const id = "acc_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6);
    const cleanLabel = String(customLabel || "").trim().slice(0, 48);

    let winUser = "";
    let geminiDir = pathsMod && typeof pathsMod.getGeminiDirForProfile === "function"
        ? pathsMod.getGeminiDirForProfile(id)
        : path.join(os.homedir(), ".gemini-profiles", id);

    // On Windows, provision a real isolated local Windows user (one-time UAC)
    const shouldProvisionWinUser = process.platform === "win32" && winIsolation && opts.skipWinProvision !== true;
    if (shouldProvisionWinUser) {
        const prov = await winIsolation.provisionIsolatedAccount(id);
        if (!prov.ok) {
            return {
                ok: false,
                error: prov.error || "winuser_provision_failed",
                message: prov.message || "Could not create isolated Windows user",
                list: decorateAccounts(list),
            };
        }
        winUser = prov.winUser;
        geminiDir = prov.geminiDir;
    } else {
        try { fs.mkdirSync(geminiDir, { recursive: true }); } catch {}
    }

    if (opts && typeof opts.presetFromProfileId === "string" && opts.presetFromProfileId.trim()) {
        const srcAcc = getAccountById(opts.presetFromProfileId);
        const srcDir = srcAcc?.geminiDir || (pathsMod && typeof pathsMod.getGeminiDirForProfile === "function"
            ? pathsMod.getGeminiDirForProfile(srcAcc?.id || opts.presetFromProfileId)
            : "");
        if (srcDir && geminiDir && fs.existsSync(srcDir)) {
            try {
                copyProfilePresetFiles(srcDir, geminiDir, { allowList: opts.presetAllowList });
            } catch {}
        }
    }

    const newItem = serializeAccount({
        id,
        customLabel: cleanLabel,
        displayName: "",
        email: "",
        avatar: "",
        isolationMode: winUser ? "winuser" : (process.platform === "win32" ? "legacy" : "profile"),
        winUser,
        geminiDir,
        createdAt: Date.now(),
        lastUsedAt: Date.now(),
    });

    try {
        mutateAccounts((fresh) => {
            if (!fresh.some((a) => a.id === id)) fresh.push(newItem);
        });
    } catch (err) {
        if (winUser && winIsolation) {
            try { await winIsolation.removeIsolatedAccount(id, winUser); } catch {}
        } else {
            try { await fs.promises.rm(geminiDir, { recursive: true, force: true }); } catch {}
        }
        return { ok: false, error: "save_failed", message: String(err?.message || err), list: loadAccounts() };
    }
    emitAccountsChanged("add");

    if (openInNewWindow) {
        try {
            spawnProfileWindow(id);
            return { ok: true, id, target: id, mode: "window", list: loadAccounts() };
        } catch (err) {
            const rolled = mutateAccounts((fresh) => fresh.filter((a) => a.id !== id));
            return { ok: false, error: "window_start_failed", message: String(err?.message || err), list: decorateAccounts(rolled) };
        }
    }

    // Prefer opening as a tab in the single BaseWindow when TabManager is active
    const tm = getTabManager();
    if (tm && typeof tm.hasMainWindow === "function" && tm.hasMainWindow()) {
        if (opts.autoOpen === false) {
            return { ok: true, id, target: id, mode: "created", list: loadAccounts() };
        }
        const openRes = await tm.openOrActivateAccount(id);
        return { ...openRes, id, target: id, mode: "tab", list: loadAccounts() };
    }

    const lsMod = getLsMod();
    if (lsMod && typeof lsMod.switchActiveProfileInPlace === "function") {
        try {
            await lsMod.switchActiveProfileInPlace(id);
            return { ok: true, id, target: id, mode: "in-place", list: loadAccounts() };
        } catch (err) {
            const rolled = mutateAccounts((fresh) => fresh.filter((a) => a.id !== id));
            if (winUser && winIsolation) {
                try { await winIsolation.removeIsolatedAccount(id, winUser); } catch {}
            } else {
                try { await fs.promises.rm(geminiDir, { recursive: true, force: true }); } catch {}
            }
            return { ok: false, error: "profile_start_failed", message: String(err?.message || err), list: decorateAccounts(rolled) };
        }
    }

    try {
        spawnProfileWindow(id);
        return { ok: true, id, target: id, mode: "window", list: loadAccounts() };
    } catch (err) {
        const rolled = mutateAccounts((fresh) => fresh.filter((a) => a.id !== id));
        return { ok: false, error: "window_start_failed", message: String(err?.message || err), list: decorateAccounts(rolled) };
    }
}

async function purgeProfileStorageAndDirs(profileId) {
    const id = sanitizeId(profileId);
    deleteCachedAvatar(id);
    try {
        const { session } = require("electron");
        const ses = session?.fromPartition?.(`persist:agy_${id}`);
        if (ses) {
            if (typeof ses.clearStorageData === "function") {
                await Promise.resolve(ses.clearStorageData()).catch(() => {});
            }
            if (typeof ses.clearCache === "function") {
                await Promise.resolve(ses.clearCache()).catch(() => {});
            }
        }
    } catch {}
    const userDataDir = path.join(getAppDataRoot(), "Antigravity-Profiles", id);
    const legacyGeminiDir = path.join(os.homedir(), ".gemini-profiles", id);
    let partDir = "";
    try {
        const baseUserData = electronApp?.getPath?.("userData");
        if (baseUserData) partDir = path.join(baseUserData, "Partitions", `agy_${id}`);
    } catch {}
    for (const dir of [userDataDir, legacyGeminiDir, partDir].filter(Boolean)) {
        try {
            await fs.promises.rm(dir, { recursive: true, force: true });
        } catch {}
    }
}

async function stopProfileTabAndServer(profileId) {
    const id = sanitizeId(profileId);
    const tm = getTabManager();
    if (tm && typeof tm.closeAccountTab === "function" && tm.hasMainWindow?.()) {
        await tm.closeAccountTab(id, { stopServer: true });
    }
    const lsMod = getLsMod();
    if (lsMod && typeof lsMod.stopProfileServer === "function") {
        try { await lsMod.stopProfileServer(id, { allowActive: true }); } catch {}
    }
    if (winIsolation && typeof winIsolation.closeAccountNetworkBridge === "function") {
        try { await winIsolation.closeAccountNetworkBridge(id); } catch {}
    }
}

async function repairAccountIsolation(profileId) {
    const id = normalizeRequestedId(profileId);
    if (!id) {
        return { ok: false, error: "invalid_account_id", list: loadAccounts() };
    }
    if (process.platform !== "win32" || !winIsolation) {
        return { ok: false, error: "unsupported_platform", list: loadAccounts() };
    }
    const existing = loadRawAccounts().find((a) => a.id === id);
    if (!existing) return { ok: false, error: "not_found", list: loadAccounts() };
    if (id === "default" && !isAccountIsolated(existing)) {
        return { ok: false, error: "default_not_isolated", list: loadAccounts() };
    }

    const prov = await winIsolation.provisionIsolatedAccount(id, existing.winUser || "");
    if (!prov.ok) {
        return { ok: false, error: prov.error, message: prov.message, list: loadAccounts() };
    }
    try {
        mutateAccounts((fresh) => {
            const target = fresh.find((a) => a.id === id);
            if (target) {
                target.winUser = prov.winUser;
                target.geminiDir = prov.geminiDir;
                target.isolationMode = "winuser";
            }
        });
    } catch (err) {
        return { ok: false, error: "save_failed", message: String(err?.message || err), list: loadAccounts() };
    }
    emitAccountsChanged("repair");
    return { ok: true, id, winUser: prov.winUser, list: loadAccounts() };
}

let _defaultIsolationInFlight = false;

/**
 * Enables or disables isolated execution mode for the primary `default` profile.
 * When enabled: creates an isolated partition (`persist:agy_default`) and on Windows
 * provisions a dedicated `AgyAcc_*` local user without `%USERPROFILE%` access.
 * When disabled: removes the isolated profile/partition and reverts `default` to native mode.
 */
async function setDefaultAccountIsolation(enabled, opts = {}) {
    if (_defaultIsolationInFlight) {
        return {
            ok: false,
            error: "busy",
            message: "Default profile isolation change already in progress",
            list: loadAccounts(),
        };
    }
    _defaultIsolationInFlight = true;
    try {
        return await setDefaultAccountIsolationImpl(enabled, opts);
    } finally {
        _defaultIsolationInFlight = false;
    }
}

async function setDefaultAccountIsolationImpl(enabled, opts = {}) {
    const wantIsolated = Boolean(enabled);
    const existing = loadRawAccounts(true).find((a) => a.id === "default");
    const currentlyIsolated = isAccountIsolated(existing);

    if (wantIsolated) {
        await stopProfileTabAndServer("default");

        const shouldProvisionWinUser = process.platform === "win32" && winIsolation && opts.skipWinProvision !== true;
        let winUser = "";
        let geminiDir = path.join(os.homedir(), ".gemini-profiles", "default");
        let nextMode = process.platform === "win32" ? "legacy" : "profile";

        if (shouldProvisionWinUser) {
            const prov = await winIsolation.provisionIsolatedAccount("default", existing?.winUser || "");
            if (!prov.ok) {
                return {
                    ok: false,
                    error: prov.error || "winuser_provision_failed",
                    message: prov.message || "Could not create isolated Windows user",
                    list: loadAccounts(),
                };
            }
            winUser = prov.winUser;
            geminiDir = prov.geminiDir;
            nextMode = "winuser";
        } else {
            try { fs.mkdirSync(geminiDir, { recursive: true, mode: 0o700 }); } catch {}
        }

        if (opts && typeof opts.presetFromProfileId === "string" && opts.presetFromProfileId.trim()) {
            const srcAcc = getAccountById(opts.presetFromProfileId);
            const srcDir = srcAcc?.geminiDir || (pathsMod && typeof pathsMod.getGeminiDirForProfile === "function"
                ? pathsMod.getGeminiDirForProfile(srcAcc?.id || opts.presetFromProfileId)
                : "");
            if (srcDir && geminiDir && fs.existsSync(srcDir)) {
                try {
                    copyProfilePresetFiles(srcDir, geminiDir, { allowList: opts.presetAllowList });
                } catch {}
            }
        }

        try {
            mutateAccounts((fresh) => {
                let target = fresh.find((a) => a.id === "default");
                if (!target) {
                    target = serializeAccount({ id: "default" });
                    fresh.unshift(target);
                }
                const modeChanged = !currentlyIsolated || target.isolationMode !== nextMode;
                target.isolationMode = nextMode;
                target.winUser = winUser;
                target.geminiDir = geminiDir;
                if (modeChanged) {
                    target.displayName = "";
                    target.email = "";
                    target.avatar = "";
                    target.tier = null;
                    target.quotas = [];
                    target.quotaUpdatedAt = 0;
                    deleteCachedAvatar("default");
                }
            });
        } catch (err) {
            if (!currentlyIsolated) {
                if (winUser && winIsolation) {
                    try { await winIsolation.removeIsolatedAccount("default", winUser); } catch {}
                } else {
                    try { await fs.promises.rm(geminiDir, { recursive: true, force: true }); } catch {}
                }
            }
            return { ok: false, error: "save_failed", message: String(err?.message || err), list: loadAccounts() };
        }

        updateRuntimeState("default", {
            tabOpen: false,
            status: "stopped",
            activeAgentCount: 0,
            waitingForUser: false,
            isLiveQuota: false,
            lastError: "",
        }, false);
        emitAccountsChanged("isolation-changed");

        if (opts.reopenTab === true) {
            const tm = getTabManager();
            if (tm && typeof tm.hasMainWindow === "function" && tm.hasMainWindow()) {
                await tm.openOrActivateAccount("default");
            }
        }
        return { ok: true, isolated: true, isolationMode: nextMode, winUser, geminiDir, list: loadAccounts() };
    }

    if (!currentlyIsolated) {
        return { ok: true, isolated: false, alreadyNative: true, list: loadAccounts() };
    }

    await stopProfileTabAndServer("default");

    const purgeData = opts.purgeData !== false;
    if (purgeData && winIsolation) {
        try {
            const rem = await winIsolation.removeIsolatedAccount("default", existing?.winUser || "");
            if (existing?.winUser && !rem.ok && (rem.error === "uac_cancelled" || rem.error === "uac_failed" || rem.error === "uac_action_failed")) {
                return { ok: false, error: rem.error, message: rem.message, list: loadAccounts() };
            }
        } catch {}
        if (process.platform === "win32" && typeof winIsolation.getIsolatedAccountRoot === "function") {
            try {
                await fs.promises.rm(winIsolation.getIsolatedAccountRoot("default"), { recursive: true, force: true });
            } catch {}
        }
    }

    try {
        mutateAccounts((fresh) => {
            const target = fresh.find((a) => a.id === "default");
            if (target) {
                target.isolationMode = "native";
                target.winUser = "";
                target.geminiDir = "";
                target.displayName = "";
                target.email = "";
                target.avatar = "";
                target.tier = null;
                target.quotas = [];
                target.quotaUpdatedAt = 0;
            }
        });
    } catch (err) {
        return { ok: false, error: "save_failed", message: String(err?.message || err), list: loadAccounts() };
    }

    if (purgeData) {
        await purgeProfileStorageAndDirs("default");
    } else {
        deleteCachedAvatar("default");
    }

    updateRuntimeState("default", {
        tabOpen: false,
        status: "stopped",
        activeAgentCount: 0,
        waitingForUser: false,
        isLiveQuota: false,
        lastError: "",
    }, false);
    emitAccountsChanged("isolation-changed");
    return { ok: true, isolated: false, isolationMode: "native", list: loadAccounts() };
}

function renameAccount(profileId, newLabel) {
    const id = sanitizeId(profileId);
    let found = false;
    try {
        mutateAccounts((fresh) => {
            const item = fresh.find((a) => a.id === id);
            if (!item) return fresh;
            found = true;
            item.customLabel = String(newLabel || "").trim().slice(0, 48);
            return fresh;
        });
    } catch (err) {
        return { ok: false, error: "save_failed", message: String(err?.message || err), list: loadAccounts() };
    }
    if (!found) return { ok: false, error: "not_found", list: loadAccounts() };
    emitAccountsChanged("rename");
    return { ok: true, list: loadAccounts() };
}

async function setAccountProxy(profileId, opts = {}) {
    const id = normalizeRequestedId(profileId);
    if (!id) return { ok: false, error: "invalid_account_id", list: loadAccounts() };
    const rawMode = String(opts.proxyMode || "inherit").trim().toLowerCase();
    if (rawMode !== "inherit" && rawMode !== "direct" && rawMode !== "custom") {
        return { ok: false, error: "invalid_proxy_mode", list: loadAccounts() };
    }
    const existingRaw = loadRawAccounts().find((a) => a.id === id) || null;
    if (!existingRaw) return { ok: false, error: "not_found", list: loadAccounts() };

    let cleanUrl = "";
    if (rawMode === "custom") {
        const rawUrl = String(opts.proxyUrl || "").trim();
        if (!rawUrl && opts.keepExistingUrl === true && existingRaw.proxyUrl) {
            const parsedExisting = winIsolation && typeof winIsolation.parseProxyUrl === "function"
                ? winIsolation.parseProxyUrl(existingRaw.proxyUrl, "account")
                : null;
            if (!parsedExisting) {
                return { ok: false, error: "invalid_proxy_url", list: loadAccounts() };
            }
            cleanUrl = parsedExisting.url;
        } else {
            const parsed = winIsolation && typeof winIsolation.parseProxyUrl === "function"
                ? winIsolation.parseProxyUrl(rawUrl, "account")
                : null;
            if (!parsed) {
                return { ok: false, error: "invalid_proxy_url", list: loadAccounts() };
            }
            cleanUrl = parsed.url;
        }
    } else if (typeof opts.proxyUrl === "string" && opts.proxyUrl.trim()) {
        const parsed = winIsolation && typeof winIsolation.parseProxyUrl === "function"
            ? winIsolation.parseProxyUrl(opts.proxyUrl.trim(), "account")
            : null;
        cleanUrl = parsed ? parsed.url : "";
    }

    let found = false;
    try {
        mutateAccounts((fresh) => {
            const item = fresh.find((a) => a.id === id);
            if (!item) return fresh;
            found = true;
            item.proxyMode = rawMode;
            if (rawMode === "custom" || (opts.proxyUrl !== undefined && opts.keepExistingUrl !== true)) {
                item.proxyUrl = cleanUrl;
            }
            return fresh;
        });
    } catch (err) {
        return { ok: false, error: "save_failed", message: String(err?.message || err), list: loadAccounts() };
    }
    if (!found) return { ok: false, error: "not_found", list: loadAccounts() };

    const tm = getTabManager();
    if (tm && typeof tm.refreshAccountSessionProxy === "function") {
        try { await tm.refreshAccountSessionProxy(id); } catch {}
    }
    emitAccountsChanged("proxy");
    return { ok: true, list: loadAccounts() };
}

async function stopAccountServer(profileId, allowActive = true) {
    const id = normalizeRequestedId(profileId);
    if (!id) return { ok: false, error: "invalid_account_id", list: loadAccounts() };
    const tm = getTabManager();
    if (tm && typeof tm.closeAccountTab === "function" && tm.hasMainWindow?.()) {
        await tm.closeAccountTab(id, { stopServer: true });
        return { ok: true, stopped: true, list: loadAccounts() };
    }
    const lsMod = getLsMod();
    if (lsMod && typeof lsMod.stopProfileServer === "function") {
        const res = await lsMod.stopProfileServer(id, { allowActive });
        updateRuntimeState(id, { tabOpen: false, status: "stopped", activeAgentCount: 0, waitingForUser: false, isLiveQuota: false });
        return { ...res, list: loadAccounts() };
    }
    return { ok: false, error: "unsupported", list: loadAccounts() };
}

async function deleteAccount(profileId, activeProfileId, purgeData = true) {
    const id = sanitizeId(profileId);
    if (id === "default") return { ok: false, error: "cannot_delete_default" };

    const tm = getTabManager();
    const hasTabs = Boolean(tm && typeof tm.hasMainWindow === "function" && tm.hasMainWindow());
    if (!hasTabs) {
        const active = sanitizeId(activeProfileId || getActiveProfileId());
        if (id === active) return { ok: false, error: "cannot_delete_active" };
    } else if (typeof tm.closeAccountTab === "function") {
        await tm.closeAccountTab(id, { stopServer: true });
    }

    const list = loadRawAccounts();
    const targetItem = list.find((a) => a.id === id);

    const lsMod = getLsMod();
    if (lsMod && typeof lsMod.stopProfileServer === "function") {
        try { await lsMod.stopProfileServer(id, { allowActive: true }); } catch {}
    }
    if (winIsolation && typeof winIsolation.closeAccountNetworkBridge === "function") {
        try { await winIsolation.closeAccountNetworkBridge(id); } catch {}
    }

    if (purgeData && targetItem?.winUser && winIsolation) {
        try {
            const rem = await winIsolation.removeIsolatedAccount(id, targetItem.winUser);
            if (!rem.ok && (rem.error === "uac_cancelled" || rem.error === "uac_failed" || rem.error === "uac_action_failed")) {
                return { ok: false, error: rem.error, message: rem.message, list: loadAccounts() };
            }
        } catch {}
    }

    try {
        mutateAccounts((fresh) => fresh.filter((a) => a.id !== id));
    } catch (err) {
        return { ok: false, error: "save_failed", message: String(err?.message || err), list: loadAccounts() };
    }
    _runtimeByAccount.delete(id);

    if (purgeData && id.startsWith("acc_")) {
        await purgeProfileStorageAndDirs(id);
    }
    emitAccountsChanged("delete");
    return { ok: true, list: loadAccounts() };
}

async function switchAccount(targetProfileId, activeProfileId, openInNewWindow = false) {
    const target = normalizeRequestedId(targetProfileId);
    if (!target) return { ok: false, error: "invalid_account_id" };

    const existing = loadRawAccounts().find((a) => a.id === target);
    if (!existing) return { ok: false, error: "not_found", target };

    const touchLastUsed = () => {
        try {
            mutateAccounts((fresh) => {
                const it = fresh.find((a) => a.id === target);
                if (it) it.lastUsedAt = Date.now();
            });
        } catch {}
    };

    if (openInNewWindow) {
        try {
            spawnProfileWindow(target);
        } catch {
            return { ok: false, error: "window_start_failed", target };
        }
        touchLastUsed();
        emitAccountsChanged("switch");
        return { ok: true, target, mode: "window", list: loadAccounts() };
    }

    // Prefer seamless BaseWindow + WebContentsView tab switching
    const tm = getTabManager();
    if (tm && typeof tm.hasMainWindow === "function" && tm.hasMainWindow()) {
        touchLastUsed();
        const res = await tm.openOrActivateAccount(target);
        return { ...res, target, mode: "tab", list: loadAccounts() };
    }

    const active = normalizeRequestedId(activeProfileId || getActiveProfileId()) || "default";
    if (target === active) return { ok: true, same: true, target };

    const lsMod = getLsMod();
    if (lsMod && typeof lsMod.switchActiveProfileInPlace === "function") {
        try {
            const sw = await lsMod.switchActiveProfileInPlace(target);
            touchLastUsed();
            emitAccountsChanged("switch");
            return { ok: true, target, mode: "in-place", reused: !!sw?.reused, list: loadAccounts() };
        } catch (err) {
            return { ok: false, error: "switch_failed", message: String(err?.message || err), target };
        }
    }

    try {
        spawnProfileWindow(target);
    } catch {
        return { ok: false, error: "window_start_failed", target };
    }
    touchLastUsed();
    return { ok: true, target, mode: "window", list: loadAccounts() };
}

async function grantFolderAccessForAccount(profileId, folderPath) {
    const acc = getAccountById(profileId);
    if (!acc) return { ok: false, error: "not_found" };
    if (!acc.winUser || !winIsolation || (acc.id === "default" && !isAccountIsolated(acc))) {
        return { ok: true, skipped: true };
    }
    return winIsolation.grantWorkspaceAccess(acc.winUser, folderPath);
}

// ===== Profile Identity Clone Protection (P1 Sec S) =====

function isBlockedProfileClonePath(relPath) {
    if (typeof relPath !== "string") return true;
    const norm = relPath.trim().replace(/\\/g, "/").replace(/^\.\/+/, "").replace(/^\/+/, "");
    if (!norm) return true;
    if (/^[a-zA-Z]:/.test(norm)) return true;
    const segments = norm.split("/").filter(Boolean);
    if (segments.length === 0) return true;
    for (let i = 0; i < segments.length; i++) {
        const seg = segments[i];
        const lower = seg.toLowerCase();
        if (seg === "." || seg === "..") return true;
        if (BLOCKED_PROFILE_CLONE_DIRS.has(lower)) return true;
        if (i === segments.length - 1) {
            if (lower.endsWith(".dpapi")) return true;
            if (BLOCKED_PROFILE_CLONE_FILES.has(lower)) return true;
            const stem = lower.replace(/\.[^.]+$/, "");
            if (BLOCKED_PROFILE_CLONE_FILES.has(stem)) return true;
            if (lower.includes("installation_id") || lower.includes("installation_uuid")) return true;
        }
    }
    return false;
}

function stripProfileIdentityFields(value, seen = new WeakSet(), strippedKeys = null) {
    if (value === null || typeof value !== "object") return value;
    if (seen.has(value)) return Array.isArray(value) ? [] : {};
    seen.add(value);
    if (Array.isArray(value)) {
        return value.map((item) => stripProfileIdentityFields(item, seen, strippedKeys));
    }
    const out = {};
    for (const [k, v] of Object.entries(value)) {
        if (BLOCKED_PROFILE_CLONE_KEYS.has(String(k).toLowerCase())) {
            if (strippedKeys) strippedKeys.add(k);
            continue;
        }
        out[k] = stripProfileIdentityFields(v, seen, strippedKeys);
    }
    return out;
}

function copyProfilePresetFiles(sourceGeminiDir, targetGeminiDir, opts = {}) {
    const copied = [];
    const skipped = [];
    const strippedKeysSet = new Set();
    if (!sourceGeminiDir || !targetGeminiDir) {
        return { ok: false, error: "invalid_dirs", copied, skipped, strippedKeys: [] };
    }
    const srcRoot = path.resolve(sourceGeminiDir);
    const dstRoot = path.resolve(targetGeminiDir);
    const normSrc = process.platform === "win32" ? srcRoot.toLowerCase() : srcRoot;
    const normDst = process.platform === "win32" ? dstRoot.toLowerCase() : dstRoot;
    if (normSrc === normDst || normDst.startsWith(normSrc + path.sep) || normSrc.startsWith(normDst + path.sep)) {
        return { ok: false, error: "overlapping_dirs", copied, skipped, strippedKeys: [] };
    }
    if (!fs.existsSync(srcRoot)) {
        return { ok: false, error: "source_not_found", copied, skipped, strippedKeys: [] };
    }
    const maxDepth = Number.isFinite(Number(opts.maxDepth)) ? Math.max(1, Number(opts.maxDepth)) : 8;
    const maxFiles = Number.isFinite(Number(opts.maxFiles)) ? Math.max(1, Number(opts.maxFiles)) : 500;
    const allowList = Array.isArray(opts.allowList) && opts.allowList.length > 0
        ? opts.allowList.map((p) => String(p || "").trim().replace(/\\/g, "/").replace(/^\/+/, "").toLowerCase()).filter(Boolean)
        : null;

    const matchesAllowList = (relSlash, isDir) => {
        if (!allowList) return true;
        const low = relSlash.toLowerCase();
        return allowList.some((entry) => {
            if (low === entry || low.startsWith(entry + "/")) return true;
            if (isDir && entry.startsWith(low + "/")) return true;
            return false;
        });
    };

    try { fs.mkdirSync(dstRoot, { recursive: true, mode: 0o700 }); } catch {}

    const walk = (curSrc, relPrefix, depth) => {
        if (depth > maxDepth || copied.length >= maxFiles) return;
        let entries;
        try { entries = fs.readdirSync(curSrc); } catch { return; }
        for (const name of entries) {
            if (copied.length >= maxFiles) break;
            const relSlash = relPrefix ? `${relPrefix}/${name}` : name;
            const fullSrc = path.join(curSrc, name);
            let lst;
            try { lst = fs.lstatSync(fullSrc); } catch { skipped.push(relSlash); continue; }
            if (lst.isSymbolicLink()) {
                skipped.push(relSlash);
                continue;
            }
            if (isBlockedProfileClonePath(relSlash)) {
                skipped.push(relSlash);
                continue;
            }
            if (lst.isDirectory()) {
                if (!matchesAllowList(relSlash, true)) continue;
                walk(fullSrc, relSlash, depth + 1);
                continue;
            }
            if (!lst.isFile()) {
                skipped.push(relSlash);
                continue;
            }
            if (!matchesAllowList(relSlash, false)) continue;

            const fullDst = path.join(dstRoot, ...relSlash.split("/"));
            try { fs.mkdirSync(path.dirname(fullDst), { recursive: true, mode: 0o700 }); } catch {}

            if (name.toLowerCase().endsWith(".json")) {
                try {
                    const raw = fs.readFileSync(fullSrc, "utf8");
                    const parsed = JSON.parse(raw);
                    const cleaned = stripProfileIdentityFields(parsed, new WeakSet(), strippedKeysSet);
                    const tmp = `${fullDst}.${process.pid}.${Date.now()}.tmp`;
                    fs.writeFileSync(tmp, JSON.stringify(cleaned, null, 2), { encoding: "utf8", mode: 0o600 });
                    fs.renameSync(tmp, fullDst);
                    copied.push(relSlash);
                } catch {
                    skipped.push(relSlash);
                }
            } else {
                try {
                    const buf = fs.readFileSync(fullSrc);
                    const tmp = `${fullDst}.${process.pid}.${Date.now()}.tmp`;
                    fs.writeFileSync(tmp, buf, { mode: 0o600 });
                    fs.renameSync(tmp, fullDst);
                    copied.push(relSlash);
                } catch {
                    skipped.push(relSlash);
                }
            }
        }
    };

    walk(srcRoot, "", 0);
    return { ok: true, copied, skipped, strippedKeys: [...strippedKeysSet] };
}

// ===== Local Disk Avatar Cache (P1 Perf M: SSRF + magic-bytes + 512KB + TTL 7d) =====

function getAvatarCacheDir() {
    const base = pathsMod && typeof pathsMod.getSharedConfigDir === "function"
        ? pathsMod.getSharedConfigDir()
        : path.join(getAppDataRoot(), "Antigravity");
    return path.join(base, "avatar_cache");
}

function detectAvatarImageMime(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 4) return "";
    if (
        buf.length >= 8 &&
        buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
        buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
    ) {
        return "image/png";
    }
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
        return "image/jpeg";
    }
    if (
        buf.length >= 12 &&
        buf.slice(0, 4).toString("ascii") === "RIFF" &&
        buf.slice(8, 12).toString("ascii") === "WEBP"
    ) {
        return "image/webp";
    }
    if (buf.length >= 6) {
        const hdr = buf.slice(0, 6).toString("ascii");
        if (hdr === "GIF87a" || hdr === "GIF89a") return "image/gif";
    }
    return "";
}

function isAvatarIpBlocked(rawIp) {
    try {
        const md = require("./agyMediaDaemon");
        if (md && typeof md.isPrivateOrReservedIp === "function") {
            return md.isPrivateOrReservedIp(rawIp);
        }
    } catch {}
    const ip = String(rawIp || "").trim().toLowerCase().replace(/^\[|\]$/g, "");
    if (!ip) return true;
    if (ip === "::1" || ip === "::" || ip.startsWith("fe80:") || ip.startsWith("fc") || ip.startsWith("fd")) return true;
    if (ip.startsWith("::ffff:")) return isAvatarIpBlocked(ip.slice(7));
    if (net.isIPv4(ip)) {
        const p = ip.split(".").map(Number);
        if (p[0] === 0 || p[0] === 10 || p[0] === 127) return true;
        if (p[0] === 169 && p[1] === 254) return true;
        if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true;
        if (p[0] === 192 && p[1] === 168) return true;
        if (p[0] === 100 && p[1] >= 64 && p[1] <= 127) return true;
        if (p[0] >= 224) return true;
        return false;
    }
    return true;
}

async function validateSafeAvatarUrl(rawUrl, opts = {}) {
    let parsed;
    try {
        parsed = new URL(String(rawUrl || "").trim());
    } catch {
        return { ok: false, error: "invalid_url" };
    }
    if (parsed.protocol !== "https:") {
        return { ok: false, error: "https_required" };
    }
    if (parsed.username || parsed.password) {
        return { ok: false, error: "credentials_disallowed" };
    }
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
        return { ok: false, error: "ssrf_blocked_host" };
    }
    const ipKind = net.isIP(host);
    if (ipKind) {
        if (isAvatarIpBlocked(host)) return { ok: false, error: "ssrf_blocked_ip" };
        return { ok: true, url: parsed, address: host, family: ipKind };
    }
    const lookupFn = typeof opts.lookup === "function"
        ? opts.lookup
        : (h) => dns.promises.lookup(h, { all: true });
    let addrs;
    try {
        addrs = await lookupFn(host, { all: true });
    } catch {
        if (opts.allowUnresolvedDnsForProxy) {
            return { ok: true, url: parsed, address: null, family: 0, dnsDeferredToProxy: true };
        }
        return { ok: false, error: "dns_lookup_failed" };
    }
    const list = Array.isArray(addrs) ? addrs : (addrs && addrs.address ? [addrs] : []);
    if (list.length === 0) {
        if (opts.allowUnresolvedDnsForProxy) {
            return { ok: true, url: parsed, address: null, family: 0, dnsDeferredToProxy: true };
        }
        return { ok: false, error: "dns_empty" };
    }
    for (const a of list) {
        if (!a || !a.address || isAvatarIpBlocked(a.address)) {
            return { ok: false, error: "ssrf_blocked_ip" };
        }
    }
    return {
        ok: true,
        url: parsed,
        address: list[0].address,
        family: list[0].family || net.isIP(list[0].address) || 4,
    };
}

function requestHttpsBufferPinned(urlObj, pinnedAddress, pinnedFamily, opts = {}) {
    const maxBytes = Number.isFinite(Number(opts.maxBytes)) ? Number(opts.maxBytes) : AVATAR_CACHE_MAX_BYTES;
    const timeoutMs = Number.isFinite(Number(opts.timeoutMs)) ? Number(opts.timeoutMs) : AVATAR_FETCH_TIMEOUT_MS;
    return new Promise((resolve) => {
        let settled = false;
        const done = (val) => {
            if (settled) return;
            settled = true;
            resolve(val);
        };
        const req = https.request({
            protocol: "https:",
            hostname: urlObj.hostname,
            port: urlObj.port || 443,
            path: urlObj.pathname + urlObj.search,
            method: "GET",
            servername: urlObj.hostname,
            headers: {
                "User-Agent": "Antigravity-AvatarCache/1.0",
                "Accept": "image/avif,image/webp,image/png,image/jpeg,image/gif,*/*;q=0.5",
            },
            lookup: (_h, _o, cb) => cb(null, pinnedAddress, pinnedFamily),
            timeout: timeoutMs,
        }, (res) => {
            const status = res.statusCode || 0;
            if (status >= 300 && status < 400 && res.headers?.location) {
                res.resume();
                done({ ok: false, redirect: res.headers.location, status });
                return;
            }
            if (status < 200 || status >= 300) {
                res.resume();
                done({ ok: false, error: `http_${status}`, status });
                return;
            }
            const cl = Number(res.headers?.["content-length"] || 0);
            if (Number.isFinite(cl) && cl > maxBytes) {
                res.destroy();
                done({ ok: false, error: "avatar_too_large" });
                return;
            }
            const chunks = [];
            let total = 0;
            res.on("data", (chunk) => {
                if (settled) return;
                const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
                total += b.length;
                if (total > maxBytes) {
                    req.destroy();
                    res.destroy();
                    done({ ok: false, error: "avatar_too_large" });
                    return;
                }
                chunks.push(b);
            });
            res.on("end", () => {
                done({ ok: true, buf: Buffer.concat(chunks) });
            });
            res.on("error", () => done({ ok: false, error: "response_error" }));
        });
        req.on("timeout", () => {
            req.destroy();
            done({ ok: false, error: "timeout" });
        });
        req.on("error", () => done({ ok: false, error: "network_error" }));
        req.end();
    });
}

async function resolveAvatarFetchProxy(opts = {}) {
    if (opts.proxy !== undefined) {
        if (!opts.proxy) return { proxy: null, allowDirectFallback: true };
        const explicitAllow = opts.allowDirectFallback !== undefined
            ? Boolean(opts.allowDirectFallback)
            : (opts.proxy.allowFailover !== undefined ? Boolean(opts.proxy.allowFailover) : false);
        return { proxy: opts.proxy, allowDirectFallback: explicitAllow };
    }
    try {
        if (winIsolation && typeof winIsolation.resolveRouteCandidates === "function") {
            const routeOpts = {};
            if (opts.networkConfig !== undefined) routeOpts.networkConfig = opts.networkConfig;
            if (opts.accountProxy !== undefined) routeOpts.accountProxy = opts.accountProxy;
            const cands = await winIsolation.resolveRouteCandidates(opts.accountId || "default", "lh3.googleusercontent.com", 443, routeOpts);
            const firstProxy = cands.find((c) => c.kind === "proxy" && c.proxy);
            if (firstProxy) {
                return { proxy: firstProxy.proxy, allowDirectFallback: Boolean(firstProxy.allowFailover) };
            }
            return { proxy: null, allowDirectFallback: true };
        }
    } catch {}
    try {
        const envProxy = process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy || "";
        if (envProxy && winIsolation && typeof winIsolation.parseProxyUrl === "function") {
            const parsed = winIsolation.parseProxyUrl(envProxy, "env");
            if (parsed) return { proxy: parsed, allowDirectFallback: Boolean(parsed.isLoopback) };
        }
    } catch {}
    try {
        if (winIsolation && typeof winIsolation.resolveUnlockerProxy === "function") {
            const p = await winIsolation.resolveUnlockerProxy();
            if (p && p.host && p.port) return { proxy: p, allowDirectFallback: Boolean(p.isLoopback) };
        }
    } catch {}
    return { proxy: null, allowDirectFallback: true };
}

function requestHttpsViaHttpProxy(urlObj, proxy, opts = {}) {
    const maxBytes = Number.isFinite(Number(opts.maxBytes)) ? Number(opts.maxBytes) : AVATAR_CACHE_MAX_BYTES;
    const timeoutMs = Number.isFinite(Number(opts.timeoutMs)) ? Number(opts.timeoutMs) : AVATAR_FETCH_TIMEOUT_MS;
    const targetPort = Number(urlObj.port || 443);
    const targetHost = urlObj.hostname;
    return new Promise((resolve) => {
        let settled = false;
        let tlsSocket = null;
        let rawSocket = null;
        const done = (val) => {
            if (settled) return;
            settled = true;
            try { tlsSocket?.destroy?.(); } catch {}
            try { rawSocket?.destroy?.(); } catch {}
            resolve(val);
        };
        const dialPromise = winIsolation && typeof winIsolation.dialUpstreamProxy === "function"
            ? winIsolation.dialUpstreamProxy(proxy, targetHost, targetPort, { timeoutMs })
            : new Promise((resDial, rejDial) => {
                const connectReq = http.request({
                    host: proxy.host,
                    port: Number(proxy.port),
                    method: "CONNECT",
                    path: `${targetHost}:${targetPort}`,
                    timeout: timeoutMs,
                });
                connectReq.on("connect", (proxyRes, socket) => {
                    if (!proxyRes || proxyRes.statusCode !== 200) {
                        try { socket?.destroy?.(); } catch {}
                        rejDial(new Error("proxy_connect_failed"));
                        return;
                    }
                    resDial(socket);
                });
                connectReq.on("timeout", () => { connectReq.destroy(); rejDial(new Error("timeout")); });
                connectReq.on("error", rejDial);
                connectReq.end();
            });
        dialPromise.then((socket) => {
            if (settled) { try { socket?.destroy?.(); } catch {} return; }
            rawSocket = socket;
            const cleanTargetHost = String(targetHost || "").replace(/^\[|\]$/g, "");
            tlsSocket = tls.connect({
                socket,
                servername: net.isIP(cleanTargetHost) ? undefined : cleanTargetHost,
                rejectUnauthorized: true,
            });
            const req = https.request({
                protocol: "https:",
                hostname: targetHost,
                port: targetPort,
                path: urlObj.pathname + urlObj.search,
                method: "GET",
                createConnection: () => tlsSocket,
                headers: {
                    "Host": urlObj.host,
                    "User-Agent": "Antigravity-AvatarCache/1.0",
                    "Accept": "image/avif,image/webp,image/png,image/jpeg,image/gif,*/*;q=0.5",
                },
                timeout: timeoutMs,
            }, (res) => {
                const status = res.statusCode || 0;
                if (status >= 300 && status < 400 && res.headers?.location) {
                    res.resume();
                    done({ ok: false, redirect: res.headers.location, status });
                    return;
                }
                if (status < 200 || status >= 300) {
                    res.resume();
                    done({ ok: false, error: `http_${status}`, status });
                    return;
                }
                const cl = Number(res.headers?.["content-length"] || 0);
                if (Number.isFinite(cl) && cl > maxBytes) {
                    res.destroy();
                    done({ ok: false, error: "avatar_too_large" });
                    return;
                }
                const chunks = [];
                let total = 0;
                res.on("data", (chunk) => {
                    if (settled) return;
                    const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
                    total += b.length;
                    if (total > maxBytes) {
                        req.destroy();
                        res.destroy();
                        done({ ok: false, error: "avatar_too_large" });
                        return;
                    }
                    chunks.push(b);
                });
                res.on("end", () => done({ ok: true, buf: Buffer.concat(chunks) }));
                res.on("error", () => done({ ok: false, error: "response_error" }));
            });
            req.on("timeout", () => { req.destroy(); done({ ok: false, error: "timeout" }); });
            req.on("error", () => done({ ok: false, error: "network_error" }));
            req.end();
        }).catch(() => done({ ok: false, error: "proxy_error" }));
    });
}

async function fetchSafeAvatarBytes(rawUrl, opts = {}) {
    const clean = sanitizeAvatarUrl(rawUrl);
    if (!clean) return { ok: false, error: "invalid_avatar_url" };
    const maxBytes = Number.isFinite(Number(opts.maxBytes)) ? Number(opts.maxBytes) : AVATAR_CACHE_MAX_BYTES;

    if (clean.startsWith("data:image/")) {
        const commaIdx = clean.indexOf(",");
        if (commaIdx < 0) return { ok: false, error: "invalid_data_url" };
        let buf;
        try {
            buf = Buffer.from(clean.slice(commaIdx + 1), "base64");
        } catch {
            return { ok: false, error: "invalid_data_url" };
        }
        if (!buf.length || buf.length > maxBytes) {
            return { ok: false, error: buf.length ? "avatar_too_large" : "empty_avatar" };
        }
        const mime = detectAvatarImageMime(buf);
        if (!mime) return { ok: false, error: "invalid_magic_bytes" };
        return { ok: true, buf, mime };
    }

    let currentUrl = clean;
    const maxRedirects = Number.isFinite(Number(opts.maxRedirects)) ? Number(opts.maxRedirects) : AVATAR_MAX_REDIRECTS;
    const proxyInfo = typeof opts.fetchImpl === "function"
        ? { proxy: null, allowDirectFallback: true }
        : await resolveAvatarFetchProxy(opts);
    const proxy = proxyInfo && proxyInfo.proxy ? proxyInfo.proxy : null;
    const allowDirectFallback = Boolean(proxyInfo && proxyInfo.allowDirectFallback);
    for (let hop = 0; hop <= maxRedirects; hop++) {
        const check = await validateSafeAvatarUrl(currentUrl, {
            ...opts,
            allowUnresolvedDnsForProxy: Boolean(proxy),
        });
        if (!check.ok) return check;
        let resp;
        if (typeof opts.fetchImpl === "function") {
            resp = await opts.fetchImpl(check.url, check.address, check.family, { maxBytes });
        } else if (proxy) {
            const proxyFetch = typeof opts.proxyFetchImpl === "function"
                ? opts.proxyFetchImpl
                : requestHttpsViaHttpProxy;
            resp = await proxyFetch(check.url, proxy, {
                maxBytes,
                timeoutMs: opts.timeoutMs,
            });
            if (
                allowDirectFallback &&
                check.address &&
                (!resp || (!resp.ok && !resp.redirect && resp.error !== "avatar_too_large"))
            ) {
                const directFetch = typeof opts.directFetchImpl === "function"
                    ? opts.directFetchImpl
                    : requestHttpsBufferPinned;
                resp = await directFetch(check.url, check.address, check.family, {
                    maxBytes,
                    timeoutMs: opts.timeoutMs,
                });
            }
        } else {
            const directFetch = typeof opts.directFetchImpl === "function"
                ? opts.directFetchImpl
                : requestHttpsBufferPinned;
            resp = await directFetch(check.url, check.address, check.family, {
                maxBytes,
                timeoutMs: opts.timeoutMs,
            });
        }
        if (resp && resp.redirect) {
            if (hop >= maxRedirects) return { ok: false, error: "too_many_redirects" };
            try {
                currentUrl = new URL(resp.redirect, check.url).toString();
            } catch {
                return { ok: false, error: "invalid_redirect" };
            }
            continue;
        }
        if (!resp || !resp.ok || !Buffer.isBuffer(resp.buf)) {
            return { ok: false, error: resp?.error || "fetch_failed" };
        }
        if (resp.buf.length === 0) return { ok: false, error: "empty_avatar" };
        if (resp.buf.length > maxBytes) return { ok: false, error: "avatar_too_large" };
        const mime = detectAvatarImageMime(resp.buf);
        if (!mime) return { ok: false, error: "invalid_magic_bytes" };
        return { ok: true, buf: resp.buf, mime };
    }
    return { ok: false, error: "too_many_redirects" };
}

function getAvatarCachePaths(accountId, opts = {}) {
    const id = normalizeRequestedId(accountId);
    if (!id) return null;
    const dir = opts.cacheDir ? path.resolve(opts.cacheDir) : getAvatarCacheDir();
    return {
        id,
        dir,
        binPath: path.join(dir, `${id}.bin`),
        metaPath: path.join(dir, `${id}.meta.json`),
    };
}

function getCachedAvatar(accountId, opts = {}) {
    const pathsObj = getAvatarCachePaths(accountId, opts);
    if (!pathsObj) return null;
    try {
        if (!fs.existsSync(pathsObj.binPath) || !fs.existsSync(pathsObj.metaPath)) return null;
        const meta = JSON.parse(fs.readFileSync(pathsObj.metaPath, "utf8"));
        if (!meta || typeof meta !== "object") return null;
        const st = fs.statSync(pathsObj.binPath);
        if (!st.isFile() || st.size <= 0 || st.size > AVATAR_CACHE_MAX_BYTES) return null;
        const buf = fs.readFileSync(pathsObj.binPath);
        const mime = detectAvatarImageMime(buf);
        if (!mime) return null;
        const now = Number.isFinite(Number(opts.now)) ? Number(opts.now) : Date.now();
        const ttlMs = Number.isFinite(Number(opts.ttlMs)) ? Number(opts.ttlMs) : AVATAR_CACHE_TTL_MS;
        const fetchedAt = Number(meta.fetchedAt) || 0;
        const urlMatches = !opts.expectedUrl || meta.url === opts.expectedUrl;
        const fresh = Boolean(fetchedAt > 0 && (now - fetchedAt) < ttlMs && urlMatches);
        return {
            buf,
            mime,
            url: String(meta.url || ""),
            fetchedAt,
            size: buf.length,
            fresh,
        };
    } catch {
        return null;
    }
}

function writeCachedAvatarSync(accountId, entry, opts = {}) {
    const pathsObj = getAvatarCachePaths(accountId, opts);
    if (!pathsObj || !entry || !Buffer.isBuffer(entry.buf)) return false;
    try {
        fs.mkdirSync(pathsObj.dir, { recursive: true, mode: 0o700 });
        const suffix = `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`;
        const binTmp = `${pathsObj.binPath}.${suffix}`;
        const metaTmp = `${pathsObj.metaPath}.${suffix}`;
        const metaPayload = JSON.stringify({
            url: String(entry.url || ""),
            mime: String(entry.mime || ""),
            fetchedAt: Number(entry.fetchedAt) || Date.now(),
            size: entry.buf.length,
        }, null, 2);
        fs.writeFileSync(binTmp, entry.buf, { mode: 0o600 });
        fs.renameSync(binTmp, pathsObj.binPath);
        fs.writeFileSync(metaTmp, metaPayload, { encoding: "utf8", mode: 0o600 });
        fs.renameSync(metaTmp, pathsObj.metaPath);
        return true;
    } catch {
        return false;
    }
}

function deleteCachedAvatar(accountId, opts = {}) {
    const pathsObj = getAvatarCachePaths(accountId, opts);
    if (!pathsObj) return false;
    let removed = false;
    for (const fp of [pathsObj.binPath, pathsObj.metaPath]) {
        try {
            if (fs.existsSync(fp)) {
                fs.unlinkSync(fp);
                removed = true;
            }
        } catch {}
    }
    return removed;
}

async function ensureAvatarCached(accountId, avatarUrl, opts = {}) {
    const id = normalizeRequestedId(accountId);
    if (!id) return { ok: false, error: "invalid_account_id" };
    const cleanUrl = sanitizeAvatarUrl(avatarUrl);
    const existing = getCachedAvatar(id, { ...opts, expectedUrl: cleanUrl || undefined });
    if (existing && existing.fresh && !opts.force) {
        return { ok: true, buf: existing.buf, mime: existing.mime, fromCache: true, stale: false };
    }
    if (!cleanUrl) {
        if (existing) return { ok: true, buf: existing.buf, mime: existing.mime, fromCache: true, stale: true };
        return { ok: false, error: "no_avatar_url" };
    }
    const flightKey = `${opts.cacheDir || ""}|${id}|${cleanUrl}`;
    if (_avatarInFlight.has(flightKey)) {
        return _avatarInFlight.get(flightKey);
    }
    const p = (async () => {
        const fetched = await fetchSafeAvatarBytes(cleanUrl, { ...opts, accountId: opts.accountId || id });
        if (fetched && fetched.ok) {
            const fetchedAt = Number.isFinite(Number(opts.now)) ? Number(opts.now) : Date.now();
            writeCachedAvatarSync(id, {
                url: cleanUrl,
                mime: fetched.mime,
                buf: fetched.buf,
                fetchedAt,
            }, opts);
            return { ok: true, buf: fetched.buf, mime: fetched.mime, fromCache: false, stale: false };
        }
        if (existing) {
            return { ok: true, buf: existing.buf, mime: existing.mime, fromCache: true, stale: true };
        }
        return { ok: false, error: fetched?.error || "fetch_failed" };
    })();
    _avatarInFlight.set(flightKey, p);
    try {
        return await p;
    } finally {
        if (_avatarInFlight.get(flightKey) === p) _avatarInFlight.delete(flightKey);
    }
}

module.exports = {
    getActiveProfileId,
    loadAccounts,
    getAccountById,
    getAccountProxyConfig,
    getAccountsSnapshot,
    saveAccounts,
    mutateAccounts,
    syncCurrentAccount,
    updateRuntimeState,
    getRuntimeState,
    onAccountsChanged,
    emitAccountsChanged,
    addAccount,
    isAccountIsolated,
    setDefaultAccountIsolation,
    repairAccountIsolation,
    renameAccount,
    setAccountProxy,
    stopAccountServer,
    deleteAccount,
    switchAccount,
    grantFolderAccessForAccount,
    classifyTierType,
    cleanModelLabel,
    classifyFamily,
    normalizeQuotasForTier,
    sanitizeQuotaList,
    sanitizeTier,
    sanitizeAvatarUrl,
    serializeAccount,
    normalizeRequestedId,
    BLOCKED_PROFILE_CLONE_FILES,
    BLOCKED_PROFILE_CLONE_DIRS,
    BLOCKED_PROFILE_CLONE_KEYS,
    isBlockedProfileClonePath,
    stripProfileIdentityFields,
    copyProfilePresetFiles,
    AVATAR_CACHE_MAX_BYTES,
    AVATAR_CACHE_TTL_MS,
    getAvatarCacheDir,
    detectAvatarImageMime,
    validateSafeAvatarUrl,
    fetchSafeAvatarBytes,
    getCachedAvatar,
    writeCachedAvatarSync,
    deleteCachedAvatar,
    ensureAvatarCached,
};
