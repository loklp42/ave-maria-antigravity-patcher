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
const { getAppDataRoot, sanitizeId, statSignatureSync } = require("../core/paths");
const { atomicWriteFileSync, atomicWriteJsonSync, readJsonSafeSync } = require("../core/storage");
const { strictDetectImageMime, isPrivateOrReservedIp, requestHttpsBufferViaHttpProxy } = require("../core/netSecurity");
const bootstrap = require("../core/bootstrap");
const proxyForwarding = require("./proxyForwarding");

let electronApp = null;
try { electronApp = require("electron").app; } catch {}

const _deps = {
    paths: null,
    winIsolation: null,
    proxyForwarding: null,
    tabManager: null,
    lsPool: null,
    languageServer: null,
    vaultDir: null,
};

function setDeps(next = {}) {
    if (!next || typeof next !== "object") return;
    const descs = {};
    for (const k of Object.keys(_deps)) {
        if (k in next) {
            descs[k] = Object.getOwnPropertyDescriptor(next, k);
        }
    }
    if (Object.keys(descs).length > 0) {
        Object.defineProperties(_deps, descs);
    }
    _projectAclCache.clear();
}

function getPathsMod() {
    return _deps.paths || bootstrap.getService("paths") || null;
}

function getWinIso() {
    return _deps.winIsolation || bootstrap.getService("winIsolation") || null;
}

function getProxyForwarding() {
    return _deps.proxyForwarding || bootstrap.getService("proxyForwarding") || proxyForwarding;
}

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
    "agy_open_tabs.json",
    "agy_open_tabs.json.bak",
    "oauth_creds.json",
    "google_accounts.json",
    "credentials.json",
    ".env",
]);

const BLOCKED_PROFILE_CLONE_DIRS = new Set([
    "partitions",
    "plugin_data",
    "conversations",
    "brain",
    "agy_winuser_creds",
    "avatar_cache",
    ".xdg",
    "tmp",
    "cache",
    "caches",
    "logs",
    "crashpad",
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
    return _deps.languageServer || _deps.lsPool || bootstrap.getService("lsPool") || bootstrap.getService("languageServer") || null;
}

function getTabManager() {
    return _deps.tabManager || bootstrap.getService("tabManager") || null;
}

function getAccountsFile() {
    return path.join(getAppDataRoot(), "agy_accounts.json");
}

function getAccountsMetaFile() {
    return path.join(getAppDataRoot(), "agy_accounts_meta.json");
}

function getUsageStatsFile() {
    return path.join(getAppDataRoot(), "agy_usage_stats.json");
}

let _accountsMetaCache = { file: "", sig: "", value: null };
let _usageStatsCache = { file: "", sig: "", dayKey: "", value: null };
let _vaultManifestCache = { file: "", sig: "", value: null };
let _rulesHistoryCache = { file: "", sig: "", value: null };
const _projectJsonCache = new Map(); // fp -> { sig, parsed }
const _projectAclCache = new Map(); // `${winUser}|${folderPath}` -> { ts, res }
const PROJECT_ACL_CACHE_TTL_MS = 15 * 1000;
const _vaultFileAuditCache = new Map(); // `${kind}:${fullPath}` -> { sig, data }

function invalidateProjectAclCache() {
    _projectAclCache.clear();
}

function setCachedVaultFileEntry(cacheKey, sig, data) {
    if (_vaultFileAuditCache.size > 800) _vaultFileAuditCache.clear();
    _vaultFileAuditCache.set(cacheKey, { sig, data });
}

function readAccountsMeta() {
    const file = getAccountsMetaFile();
    try {
        const sig = statSignatureSync(file);
        if (!sig) {
            _accountsMetaCache = { file: "", sig: "", value: null };
            return { isolationDisclaimerAccepted: false, isolationDisclaimerAcceptedAt: 0 };
        }
        if (_accountsMetaCache.file === file && _accountsMetaCache.sig === sig && _accountsMetaCache.value) {
            return { ..._accountsMetaCache.value };
        }
        const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            const val = {
                isolationDisclaimerAccepted: Boolean(parsed.isolationDisclaimerAccepted),
                isolationDisclaimerAcceptedAt: Number(parsed.isolationDisclaimerAcceptedAt) || 0,
            };
            _accountsMetaCache = { file, sig, value: val };
            return { ...val };
        }
    } catch {}
    return { isolationDisclaimerAccepted: false, isolationDisclaimerAcceptedAt: 0 };
}

function setIsolationDisclaimerAccepted(accepted = true) {
    const file = getAccountsMetaFile();
    const cur = readAccountsMeta();
    const next = {
        ...cur,
        isolationDisclaimerAccepted: Boolean(accepted),
        isolationDisclaimerAcceptedAt: accepted ? (cur.isolationDisclaimerAcceptedAt || Date.now()) : 0,
    };
    atomicWriteJsonSync(file, next, { mode: 0o600, backup: true });
    _accountsMetaCache = { file, sig: statSignatureSync(file), value: { ...next } };
    emitAccountsChanged("disclaimer");
    return next;
}

const USAGE_STATS_SCHEMA = "ave-maria-agy-usage-v1";
const USAGE_RETENTION_DAYS = 90;

function formatUtcDayKey(ts = Date.now()) {
    const d = new Date(Number.isFinite(Number(ts)) ? Number(ts) : Date.now());
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, "0");
    const day = String(d.getUTCDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
}

function pruneUsageDaysMap(rawDays, nowMs = Date.now()) {
    const out = {};
    if (!rawDays || typeof rawDays !== "object" || Array.isArray(rawDays)) return out;
    const cutoffKey = formatUtcDayKey(nowMs - (USAGE_RETENTION_DAYS - 1) * 86400000);
    const sortedKeys = Object.keys(rawDays)
        .filter((k) => /^\d{4}-\d{2}-\d{2}$/.test(k) && k >= cutoffKey)
        .sort()
        .slice(-USAGE_RETENTION_DAYS);
    for (const dayKey of sortedKeys) {
        const entry = rawDays[dayKey];
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
        const cleanModels = {};
        if (entry.models && typeof entry.models === "object" && !Array.isArray(entry.models)) {
            for (const [mk, mv] of Object.entries(entry.models).slice(0, 64)) {
                const name = String(mk || "").trim().slice(0, 80);
                const cnt = Math.max(0, Math.round(Number(mv) || 0));
                if (name && cnt > 0) cleanModels[name] = cnt;
            }
        }
        const cleanAccs = {};
        if (entry.accounts && typeof entry.accounts === "object" && !Array.isArray(entry.accounts)) {
            for (const [ak, av] of Object.entries(entry.accounts).slice(0, 64)) {
                const accId = sanitizeId(ak);
                if (!accId || !av || typeof av !== "object") continue;
                const aModels = {};
                if (av.models && typeof av.models === "object") {
                    for (const [mk, mv] of Object.entries(av.models).slice(0, 64)) {
                        const name = String(mk || "").trim().slice(0, 80);
                        const cnt = Math.max(0, Math.round(Number(mv) || 0));
                        if (name && cnt > 0) aModels[name] = cnt;
                    }
                }
                cleanAccs[accId] = {
                    activeMs: Math.max(0, Math.round(Number(av.activeMs) || 0)),
                    prompts: Math.max(0, Math.round(Number(av.prompts) || 0)),
                    models: aModels,
                };
            }
        }
        out[dayKey] = {
            totalActiveMs: Math.max(0, Math.round(Number(entry.totalActiveMs) || 0)),
            promptCount: Math.max(0, Math.round(Number(entry.promptCount) || 0)),
            models: cleanModels,
            accounts: cleanAccs,
        };
    }
    return out;
}

function readUsageStatsSync(nowMs = Date.now()) {
    const file = getUsageStatsFile();
    const sig = statSignatureSync(file);
    const dayKey = formatUtcDayKey(nowMs);
    if (sig && _usageStatsCache.file === file && _usageStatsCache.sig === sig && _usageStatsCache.dayKey === dayKey && _usageStatsCache.value) {
        return JSON.parse(JSON.stringify(_usageStatsCache.value));
    }
    const tryRead = (fp) => {
        if (!fs.existsSync(fp)) return null;
        const parsed = JSON.parse(fs.readFileSync(fp, "utf8"));
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
        return {
            schema: USAGE_STATS_SCHEMA,
            days: pruneUsageDaysMap(parsed.days, nowMs),
        };
    };
    try {
        const primary = tryRead(file);
        if (primary) {
            if (sig) _usageStatsCache = { file, sig, dayKey, value: JSON.parse(JSON.stringify(primary)) };
            return primary;
        }
    } catch {}
    try {
        const bak = tryRead(`${file}.bak`);
        if (bak) return bak;
    } catch {}
    return { schema: USAGE_STATS_SCHEMA, days: {} };
}

function writeUsageStatsSync(statsObj, pruneNowMs = Date.now()) {
    const file = getUsageStatsFile();
    const anchor = Number.isFinite(Number(pruneNowMs)) ? Number(pruneNowMs) : Date.now();
    const payload = {
        schema: USAGE_STATS_SCHEMA,
        updatedAt: Date.now(),
        days: pruneUsageDaysMap(statsObj?.days || {}, anchor),
    };
    atomicWriteJsonSync(file, payload, { mode: 0o600, backup: true });
    _usageStatsCache = { file: "", sig: "", dayKey: "", value: null };
    return payload;
}

function recordUsageEvent({ accountId = "default", activeMs = 0, prompts = 0, model = "", ts = undefined, nowMs = undefined } = {}) {
    const safeAccId = sanitizeId(accountId) || "default";
    const addMs = Math.max(0, Math.min(300000, Math.round(Number(activeMs) || 0)));
    const addPrompts = Math.max(0, Math.min(50, Math.round(Number(prompts) || 0)));
    const cleanModel = cleanModelLabel(String(model || "").trim().slice(0, 80)) || "";
    if (addMs === 0 && addPrompts === 0) {
        return null;
    }
    const eventTs = Number.isFinite(Number(nowMs))
        ? Number(nowMs)
        : (Number.isFinite(Number(ts)) ? Number(ts) : Date.now());
    const dayKey = formatUtcDayKey(eventTs);
    const stats = readUsageStatsSync(eventTs);
    const day = stats.days[dayKey] || { totalActiveMs: 0, promptCount: 0, models: {}, accounts: {} };
    day.totalActiveMs += addMs;
    day.promptCount += addPrompts;
    if (cleanModel && addPrompts > 0) {
        day.models[cleanModel] = (day.models[cleanModel] || 0) + addPrompts;
    }
    const accEntry = day.accounts[safeAccId] || { activeMs: 0, prompts: 0, models: {} };
    accEntry.activeMs += addMs;
    accEntry.prompts += addPrompts;
    if (cleanModel && addPrompts > 0) {
        accEntry.models[cleanModel] = (accEntry.models[cleanModel] || 0) + addPrompts;
    }
    day.accounts[safeAccId] = accEntry;
    stats.days[dayKey] = day;
    const saved = writeUsageStatsSync(stats, eventTs);
    emitAccountsChanged("usage-stats");
    return saved;
}

function resetUsageStats() {
    const saved = writeUsageStatsSync({ schema: USAGE_STATS_SCHEMA, days: {} });
    emitAccountsChanged("usage-stats-reset");
    return saved;
}

function getUsageSummary({ days = 7, nowMs = Date.now() } = {}) {
    const windowDays = Math.max(1, Math.min(USAGE_RETENTION_DAYS, Math.round(Number(days) || 7)));
    const stats = readUsageStatsSync(nowMs);
    const dayList = [];
    for (let offset = windowDays - 1; offset >= 0; offset--) {
        const key = formatUtcDayKey(nowMs - offset * 86400000);
        const rec = stats.days[key];
        dayList.push({
            date: key,
            activeMs: rec ? rec.totalActiveMs : 0,
            prompts: rec ? rec.promptCount : 0,
        });
    }

    let totalActiveMs = 0;
    let totalPrompts = 0;
    let activeDays = 0;
    let peakDay = { date: dayList[0]?.date || formatUtcDayKey(nowMs), activeMs: 0, prompts: 0 };
    const modelCounts = {};
    const accountTotals = {};

    for (const d of dayList) {
        totalActiveMs += d.activeMs;
        totalPrompts += d.prompts;
        if (d.activeMs > 0 || d.prompts > 0) activeDays += 1;
        if (d.activeMs > peakDay.activeMs || (d.activeMs === peakDay.activeMs && d.prompts > peakDay.prompts)) {
            peakDay = { date: d.date, activeMs: d.activeMs, prompts: d.prompts };
        }
        const rec = stats.days[d.date];
        if (!rec) continue;
        for (const [m, c] of Object.entries(rec.models || {})) {
            modelCounts[m] = (modelCounts[m] || 0) + c;
        }
        for (const [accId, av] of Object.entries(rec.accounts || {})) {
            if (!accountTotals[accId]) accountTotals[accId] = { id: accId, activeMs: 0, prompts: 0 };
            accountTotals[accId].activeMs += av.activeMs || 0;
            accountTotals[accId].prompts += av.prompts || 0;
        }
    }

    let streakDays = 0;
    for (let offset = 0; offset < USAGE_RETENTION_DAYS; offset++) {
        const key = formatUtcDayKey(nowMs - offset * 86400000);
        const rec = stats.days[key];
        if (rec && (rec.totalActiveMs > 0 || rec.promptCount > 0)) streakDays += 1;
        else if (offset === 0) continue;
        else break;
    }

    const totalModelPrompts = Object.values(modelCounts).reduce((a, b) => a + b, 0);
    const models = Object.entries(modelCounts)
        .map(([model, count]) => ({
            model,
            count,
            sharePct: totalModelPrompts > 0 ? Math.round((count / totalModelPrompts) * 1000) / 10 : 0,
        }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 8);

    const accById = new Map(loadRawAccounts().map((a) => [a.id, a]));
    const accounts = Object.values(accountTotals)
        .map((a) => {
            const info = accById.get(a.id) || {};
            const baseWeight = totalActiveMs > 0 ? a.activeMs / totalActiveMs : (totalPrompts > 0 ? a.prompts / totalPrompts : 0);
            return {
                id: a.id,
                customLabel: info.customLabel || "",
                displayName: info.displayName || "",
                email: info.email || "",
                activeMs: a.activeMs,
                prompts: a.prompts,
                sharePct: Math.round(baseWeight * 1000) / 10,
            };
        })
        .sort((a, b) => (b.activeMs + b.prompts * 1000) - (a.activeMs + a.prompts * 1000));

    return {
        ok: true,
        schema: USAGE_STATS_SCHEMA,
        windowDays,
        totalActiveMs,
        totalPrompts,
        activeDays,
        streakDays,
        peakDay,
        topModel: models[0] || null,
        topAccount: accounts[0] || null,
        daily: dayList,
        models,
        accounts,
    };
}

function getTabSessionFile() {
    return path.join(getAppDataRoot(), "agy_open_tabs.json");
}

function sanitizeTabSessionState(raw) {
    const obj = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    const seen = new Set();
    const openIds = [];
    if (Array.isArray(obj.openIds)) {
        for (const item of obj.openIds) {
            const norm = normalizeRequestedId(typeof item === "string" ? item : "");
            if (norm && !seen.has(norm)) {
                seen.add(norm);
                openIds.push(norm);
            }
        }
    }
    const rawActive = typeof obj.activeId === "string" ? normalizeRequestedId(obj.activeId) : "";
    const activeId = rawActive && openIds.includes(rawActive) ? rawActive : (openIds[0] || "");
    const viewMode = obj.viewMode === "picker" ? "picker" : (openIds.length > 0 ? "tab" : "picker");
    return {
        openIds: openIds.slice(0, 64),
        activeId,
        viewMode,
        updatedAt: Number(obj.updatedAt) || 0,
    };
}

function readTabSessionState() {
    const raw = readJsonSafeSync(getTabSessionFile(), { fallback: null, useBak: true });
    return sanitizeTabSessionState(raw);
}

function saveTabSessionState(nextState = {}) {
    const clean = sanitizeTabSessionState({
        ...(nextState && typeof nextState === "object" ? nextState : {}),
        updatedAt: Date.now(),
    });
    try {
        atomicWriteJsonSync(getTabSessionFile(), clean, { mode: 0o600, backup: true });
    } catch {}
    return clean;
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
            : (winUser && getWinIso() ? getWinIso().getIsolatedGeminiDir(id) : ""));

    const sanitizedTier = sanitizeTier(account.tier);
    return {
        id,
        customLabel: typeof account.customLabel === "string" ? account.customLabel.trim().slice(0, 48) : "",
        displayName: typeof account.displayName === "string" ? account.displayName.trim().slice(0, 80) : "",
        email: typeof account.email === "string" ? account.email.trim().slice(0, 120) : "",
        avatar: sanitizeAvatarUrl(account.avatar),
        isolationMode,
        winUser,
        geminiDir,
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
    const isUsageOnly = reason === "usage-stats" || reason === "usage-stats-reset";
    const payload = isUsageOnly ? null : getAccountsSnapshot();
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
    if (getPathsMod() && typeof getPathsMod().getActiveProfileName === "function") {
        return getPathsMod().getActiveProfileName() || "default";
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

function decorateAccountItem(account, runningSet, openTabsSet, opts = {}) {
    const rt = getRuntimeState(account.id);
    const lsRunning = runningSet.has(account.id);
    const tabOpen = openTabsSet.has(account.id) || rt.tabOpen;
    const isolated = isAccountIsolated(account);
    const isDefaultNative = account.id === "default" && !isolated;
    const needsWinUser = process.platform === "win32" && account.isolationMode === "winuser";
    let isolationReady = true;
    if (!isDefaultNative && needsWinUser && opts.withProvisionStatus !== false) {
        isolationReady = Boolean(
            account.winUser &&
            typeof getWinIso()?.isIsolatedAccountProvisionedSync === "function" &&
            getWinIso().isIsolatedAccountProvisionedSync(account.id, account.winUser)
        );
    }
    let status = rt.status;
    if (status !== "starting" && status !== "error") {
        if (!lsRunning && !tabOpen) status = "stopped";
        else if (rt.waitingForUser) status = "waiting";
        else if (rt.activeAgentCount > 0) status = "working";
        else status = "ready";
    }
    return {
        ...account,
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
}

function decorateAccounts(list, opts = {}) {
    const runningSet = getRunningProfileSet();
    const openTabsSet = getOpenTabsSet();
    return list.map((account) => decorateAccountItem(account, runningSet, openTabsSet, opts));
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

function getRawAccountById(profileId) {
    const id = sanitizeId(profileId);
    const raw = loadRawAccounts().find((a) => a.id === id) || null;
    return raw ? { ...raw, isolated: isAccountIsolated(raw) } : null;
}

function getAccountById(profileId, opts = {}) {
    const id = sanitizeId(profileId);
    const raw = loadRawAccounts().find((a) => a.id === id) || null;
    if (!raw) return null;
    return decorateAccountItem(raw, getRunningProfileSet(), getOpenTabsSet(), opts);
}

function getAccountsSnapshot(predecoratedAccounts = null) {
    const tm = getTabManager();
    const viewMode = tm && typeof tm.getViewMode === "function" ? tm.getViewMode() : "tab";
    const activeTabId = tm && typeof tm.getActiveAccountId === "function" ? tm.getActiveAccountId() : getActiveProfileId();
    const openTabOrder = tm && typeof tm.getDisplayTabOrder === "function"
        ? tm.getDisplayTabOrder()
        : (tm && typeof tm.getOpenAccountIds === "function" ? tm.getOpenAccountIds() : []);
    const meta = readAccountsMeta();
    return {
        activeId: activeTabId || "",
        viewMode, // "picker" | "tab"
        openTabOrder,
        accounts: Array.isArray(predecoratedAccounts) ? predecoratedAccounts : loadAccounts(),
        platform: process.platform,
        isolationDisclaimerAccepted: meta.isolationDisclaimerAccepted,
        isolationDisclaimerAcceptedAt: meta.isolationDisclaimerAcceptedAt,
    };
}

function saveAccounts(list) {
    const file = getAccountsFile();
    try {
        const serialized = list.map(serializeAccount);
        atomicWriteJsonSync(file, serialized, { mode: 0o600, backup: true });
        try {
            const st = fs.statSync(file);
            _accountsCache = { file, mtimeMs: st.mtimeMs, size: st.size, list: serialized };
        } catch {
            _accountsCache = { file: "", mtimeMs: -1, size: -1, list: null };
        }
        try {
            if ((getPathsMod() && typeof getPathsMod().invalidateDefaultIsolationCache === "function")) {
                getPathsMod().invalidateDefaultIsolationCache();
            }
        } catch {}
        return true;
    } catch {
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

    const nowTs = Date.now();
    const LAST_USED_DISK_PERSIST_MS = 60 * 1000;
    let nextQuotasForRuntime = [];
    const applyAccountFields = (item, list, targetObj) => {
        let changed = false;
        const emailOwnedByOther = email && list.some((a) => a.id !== id && a.email && a.email.toLowerCase() === email.toLowerCase());
        if (!emailOwnedByOther || !item.email) {
            if (displayName && item.displayName !== displayName) { targetObj.displayName = displayName; changed = true; }
            if (email && item.email !== email) { targetObj.email = email; changed = true; }
            if (avatar && item.avatar !== avatar) { targetObj.avatar = avatar; changed = true; }
        }
        if (nextTier && JSON.stringify(nextTier) !== JSON.stringify(item.tier)) {
            targetObj.tier = nextTier;
            changed = true;
        }
        const nextQuotas = sanitizeQuotaList(info?.quotas, nextTier || item.tier);
        nextQuotasForRuntime = nextQuotas;
        if (nextQuotas.length > 0) {
            if (JSON.stringify(item.quotas || []) !== JSON.stringify(nextQuotas) || !item.quotaUpdatedAt) {
                targetObj.quotas = nextQuotas;
                targetObj.quotaUpdatedAt = nowTs;
                changed = true;
            } else if (nowTs - (item.quotaUpdatedAt || 0) > 60000) {
                targetObj.quotaUpdatedAt = nowTs;
                changed = true;
            }
        }
        if (changed || !item.lastUsedAt || (nowTs - Number(item.lastUsedAt || 0)) > LAST_USED_DISK_PERSIST_MS) {
            targetObj.lastUsedAt = nowTs;
            changed = true;
        }
        return changed;
    };

    const preExisting = initialList.find((a) => a.id === id);
    const needsDiskWrite = !preExisting || applyAccountFields(preExisting, initialList, {});

    let diskChanged = false;
    let finalList = initialList;

    const applySync = (list) => {
        let item = list.find((a) => a.id === id);
        if (!item) {
            if (id !== "default") return list;
            item = serializeAccount({ id, createdAt: nowTs, lastUsedAt: nowTs });
            list.push(item);
            diskChanged = true;
        }
        if (applyAccountFields(item, list, item)) {
            diskChanged = true;
        }
        return list;
    };

    if (needsDiskWrite) {
        try {
            finalList = mutateAccounts(applySync);
        } catch {
            if (!hasFile) diskChanged = false;
        }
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
    let geminiDir = getPathsMod() && typeof getPathsMod().getGeminiDirForProfile === "function"
        ? getPathsMod().getGeminiDirForProfile(id)
        : path.join(os.homedir(), ".gemini-profiles", id);

    // On Windows, provision a real isolated local Windows user (one-time UAC)
    const shouldProvisionWinUser = process.platform === "win32" && getWinIso() && opts.skipWinProvision !== true;
    if (shouldProvisionWinUser) {
        const prov = await getWinIso().provisionIsolatedAccount(id, "", cleanLabel);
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
        const srcAcc = getRawAccountById(opts.presetFromProfileId);
        const srcDir = srcAcc?.geminiDir || (getPathsMod() && typeof getPathsMod().getGeminiDirForProfile === "function"
            ? getPathsMod().getGeminiDirForProfile(srcAcc?.id || opts.presetFromProfileId)
            : "");
        if (srcDir && geminiDir && fs.existsSync(srcDir)) {
            try {
                copyProfilePresetFiles(srcDir, geminiDir, { allowList: opts.presetAllowList });
            } catch {}
        }
    }

    if (opts && typeof opts.vaultPresetId === "string" && opts.vaultPresetId.trim()) {
        try {
            applyVaultPresetToDir(opts.vaultPresetId.trim(), geminiDir);
        } catch {}
    } else {
        try {
            if (fs.existsSync(getVaultManifestFile())) {
                const mf = readVaultManifest();
                if (mf && mf.autoApplySharedOnNew) {
                    const sharedRoot = ensureSharedVaultLayout();
                    const shSkills = scanVaultLogicalItems(sharedRoot, "skills", { includeConfigSubdir: false }).map((s) => s.relPath);
                    const shPlugins = scanVaultLogicalItems(sharedRoot, "plugins", { includeConfigSubdir: false }).map((s) => s.relPath);
                    const shHooks = scanVaultLogicalItems(sharedRoot, "hooks", { includeConfigSubdir: false }).map((s) => s.relPath);
                    const shRules = scanVaultCategoryFiles(sharedRoot, "rules").map((s) => s.relPath);
                    const allowList = [...shSkills, ...shPlugins, ...shHooks].filter((r) => r && !isBlockedProfileClonePath(r));
                    if (allowList.length > 0) {
                        copyProfilePresetFiles(sharedRoot, geminiDir, { allowList });
                        copyProfilePresetFiles(sharedRoot, path.join(geminiDir, "config"), { allowList });
                    }
                    try { fs.mkdirSync(path.join(geminiDir, "config"), { recursive: true, mode: 0o700 }); } catch {}
                    for (const rRel of shRules) {
                        if (isBlockedProfileClonePath(rRel)) continue;
                        const src = path.join(sharedRoot, ...String(rRel).replace(/\\/g, "/").split("/"));
                        if (!fs.existsSync(src) || !fs.statSync(src).isFile()) continue;
                        const text = fs.readFileSync(src, "utf8");
                        atomicWriteFileSync(path.join(geminiDir, "config", path.basename(rRel)), text, { encoding: "utf8", mode: 0o600, backup: true });
                    }
                }
            }
        } catch {}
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
        if (winUser && getWinIso()) {
            try { await getWinIso().removeIsolatedAccount(id, winUser); } catch {}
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
            if (winUser && getWinIso()) {
                try { await getWinIso().removeIsolatedAccount(id, winUser); } catch {}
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
        const baseUserData = require("electron")?.app?.getPath?.("userData");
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
}

async function repairAccountIsolation(profileId) {
    const id = normalizeRequestedId(profileId);
    if (!id) {
        return { ok: false, error: "invalid_account_id", list: loadAccounts() };
    }
    if (process.platform !== "win32" || !getWinIso()) {
        return { ok: false, error: "unsupported_platform", list: loadAccounts() };
    }
    const existing = loadRawAccounts().find((a) => a.id === id);
    if (!existing) return { ok: false, error: "not_found", list: loadAccounts() };
    if (id === "default" && !isAccountIsolated(existing)) {
        return { ok: false, error: "default_not_isolated", list: loadAccounts() };
    }

    const prov = await getWinIso().provisionIsolatedAccount(id, existing.winUser || "");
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
    invalidateProjectAclCache();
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

        const shouldProvisionWinUser = process.platform === "win32" && getWinIso() && opts.skipWinProvision !== true;
        let winUser = "";
        let geminiDir = path.join(os.homedir(), ".gemini-profiles", "default");
        let nextMode = process.platform === "win32" ? "legacy" : "profile";

        if (shouldProvisionWinUser) {
            const prov = await getWinIso().provisionIsolatedAccount("default", existing?.winUser || "");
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
            const srcAcc = getRawAccountById(opts.presetFromProfileId);
            const srcDir = srcAcc?.geminiDir || (getPathsMod() && typeof getPathsMod().getGeminiDirForProfile === "function"
                ? getPathsMod().getGeminiDirForProfile(srcAcc?.id || opts.presetFromProfileId)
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
                if (winUser && getWinIso()) {
                    try { await getWinIso().removeIsolatedAccount("default", winUser); } catch {}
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
    if (purgeData && getWinIso()) {
        try {
            const rem = await getWinIso().removeIsolatedAccount("default", existing?.winUser || "");
            if (existing?.winUser && !rem.ok && (rem.error === "uac_cancelled" || rem.error === "uac_failed" || rem.error === "uac_action_failed")) {
                return { ok: false, error: rem.error, message: rem.message, list: loadAccounts() };
            }
        } catch {}
        if (process.platform === "win32" && typeof getWinIso().getIsolatedAccountRoot === "function") {
            try {
                await fs.promises.rm(getWinIso().getIsolatedAccountRoot("default"), { recursive: true, force: true });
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

async function renameAccountWithWinUser(profileId, newLabel, { renameWinUser = false } = {}) {
    const id = sanitizeId(profileId);
    const baseRes = renameAccount(id, newLabel);
    if (!baseRes.ok) return baseRes;
    const acc = getRawAccountById(id);
    const savedLabel = acc?.customLabel || "";
    if (!renameWinUser || process.platform !== "win32" || !acc || !acc.winUser) {
        return { ...baseRes, customLabel: savedLabel, winUser: acc?.winUser || "", winUserRenamed: false };
    }
    const winIso = getWinIso();
    if (!winIso || typeof winIso.renameIsolatedWinUser !== "function") {
        return { ...baseRes, customLabel: savedLabel, winUser: acc.winUser, winUserRenamed: false };
    }
    const wRes = await winIso.renameIsolatedWinUser(id, acc.winUser, newLabel);
    if (!wRes || !wRes.ok || !wRes.winUser) {
        return {
            ...baseRes,
            customLabel: savedLabel,
            winUser: acc.winUser,
            winUserRenamed: false,
            winUserError: wRes?.error || "winuser_rename_failed",
        };
    }
    try {
        mutateAccounts((fresh) => {
            const item = fresh.find((a) => a.id === id);
            if (item) item.winUser = wRes.winUser;
            return fresh;
        });
    } catch {}
    try { getLsMod()?.updateProfileServerWinUser?.(id, wRes.winUser); } catch {}
    invalidateProjectAclCache();
    emitAccountsChanged("rename");
    return { ok: true, customLabel: savedLabel, winUser: wRes.winUser, winUserRenamed: true, list: loadAccounts() };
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

    if (purgeData && targetItem?.winUser && getWinIso()) {
        try {
            const rem = await getWinIso().removeIsolatedAccount(id, targetItem.winUser);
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
    invalidateProjectAclCache();
    try {
        const curSess = readTabSessionState();
        if (curSess.openIds.includes(id) || curSess.activeId === id) {
            const nextOpen = curSess.openIds.filter((x) => x !== id);
            saveTabSessionState({
                openIds: nextOpen,
                activeId: curSess.activeId === id ? (nextOpen[0] || "") : curSess.activeId,
                viewMode: nextOpen.length > 0 ? curSess.viewMode : "picker",
            });
        }
    } catch {}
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
    const acc = getRawAccountById(profileId);
    if (!acc) return { ok: false, error: "not_found" };
    if (!acc.winUser || !getWinIso() || (acc.id === "default" && !isAccountIsolated(acc))) {
        return { ok: true, skipped: true };
    }
    const res = await getWinIso().grantWorkspaceAccess(acc.winUser, folderPath);
    _projectAclCache.delete(`${acc.winUser}|${path.resolve(String(folderPath || ""))}`);
    return res;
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
            if (/\.(?:sqlite\d*(?:-(?:wal|shm|journal))?|db(?:-(?:wal|shm|journal))?|ldb)$/i.test(lower)) return true;
            if (lower === ".env" || lower.startsWith(".env.")) return true;
            if (lower === "cookies" || lower.startsWith("cookies.") || lower.startsWith("cookies-")) return true;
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

    let dstRootReal;
    try {
        try {
            const existingDst = fs.lstatSync(dstRoot);
            if (existingDst.isSymbolicLink()) {
                return { ok: false, error: "symlink_forbidden", copied, skipped, strippedKeys: [] };
            }
        } catch (err) {
            if (!err || err.code !== "ENOENT") {
                return { ok: false, error: "stat_failed", copied, skipped, strippedKeys: [] };
            }
            fs.mkdirSync(dstRoot, { recursive: true, mode: 0o700 });
        }
        if (fs.lstatSync(dstRoot).isSymbolicLink()) {
            return { ok: false, error: "symlink_forbidden", copied, skipped, strippedKeys: [] };
        }
        dstRootReal = fs.realpathSync(dstRoot);
    } catch {
        return { ok: false, error: "destination_unavailable", copied, skipped, strippedKeys: [] };
    }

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
                const dirChk = assertNoSymlinksAlongPath(dstRootReal, relSlash.split("/"));
                if (!dirChk.ok) {
                    skipped.push(relSlash);
                    continue;
                }
                walk(fullSrc, relSlash, depth + 1);
                continue;
            }
            if (!lst.isFile()) {
                skipped.push(relSlash);
                continue;
            }
            if (!matchesAllowList(relSlash, false)) continue;

            const dstChk = assertNoSymlinksAlongPath(dstRootReal, relSlash.split("/"));
            if (!dstChk.ok) {
                skipped.push(relSlash);
                continue;
            }
            const fullDst = dstChk.resolved;
            try { fs.mkdirSync(path.dirname(fullDst), { recursive: true, mode: 0o700 }); } catch {}

            if (name.toLowerCase().endsWith(".json")) {
                try {
                    const raw = fs.readFileSync(fullSrc, "utf8");
                    const parsed = JSON.parse(raw);
                    const cleaned = stripProfileIdentityFields(parsed, new WeakSet(), strippedKeysSet);
                    atomicWriteJsonSync(fullDst, cleaned, { mode: 0o600, ensureDir: false });
                    copied.push(relSlash);
                } catch {
                    skipped.push(relSlash);
                }
            } else {
                try {
                    const buf = fs.readFileSync(fullSrc);
                    atomicWriteFileSync(fullDst, buf, { mode: 0o600, ensureDir: false });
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

// ===== Shared Vault, GEMINI.md Audit, Projects & Presets Hub (Wave 3) =====

const VAULT_MANIFEST_SCHEMA = "ave-maria-agy-vault-v1";
const RULE_HISTORY_SCHEMA = "ave-maria-agy-rule-history-v1";
const RULE_MAX_BYTES = 24000;
const RULE_TOKEN_BUDGET = 20000;
const MAX_VAULT_FILE_BYTES = 512 * 1024;
const MAX_RULE_HISTORY_PER_FILE = 40;
const MAX_RULE_HISTORY_FILES = 150;
const VAULT_SUBDIRS = ["skills", "plugins", "rules", "hooks", "projects", "presets"];
const VAULT_PROFILE_ALLOWED_ROOT_FILES = new Set(["gemini.md", "agents.md", "skills.json", "plugins.json", "mcp_config.json", "hooks.json"]);
const VAULT_PROFILE_ALLOWED_DIRS = new Set(["config", "skills", "plugins", "rules", "hooks"]);
const SECRET_KEY_RE = /(?:key|token|secret|password|passphrase|auth|bearer|credential|api_key|apikey)/i;
const SECRET_VAL_RE = /^(?:AIza[0-9A-Za-z_-]{16,}|sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{16,}|xox[baprs]-[A-Za-z0-9-]{10,}|Bearer\s+\S{8,})/i;
const USER_HOME_WIN_RE = /[A-Za-z]:\\{1,2}Users\\{1,2}([^\\\/\s"']+)/gi;
const USER_HOME_POSIX_RE = /\/(?:home|Users)\/([^\/\s"']+)/g;

function getSharedVaultDir() {
    const depDir = typeof _deps.vaultDir === "string" && _deps.vaultDir.trim() ? _deps.vaultDir.trim() : "";
    if (depDir && path.isAbsolute(depDir)) return path.resolve(depDir);
    const isoMod = getWinIso();
    if (isoMod && typeof isoMod.getSharedVaultDir === "function") {
        try {
            const p = isoMod.getSharedVaultDir();
            if (p) return path.resolve(p);
        } catch {}
    }
    const envOverride = String(process.env.AGY_SHARED_VAULT_DIR || "").trim();
    if (envOverride && path.isAbsolute(envOverride)) return path.resolve(envOverride);
    return path.join(getAppDataRoot(), "AntigravitySharedVault");
}

function ensureSharedVaultLayout() {
    const root = getSharedVaultDir();
    try { fs.mkdirSync(root, { recursive: true, mode: 0o755 }); } catch {}
    for (const sub of VAULT_SUBDIRS) {
        try { fs.mkdirSync(path.join(root, sub), { recursive: true, mode: 0o755 }); } catch {}
    }
    return root;
}

function getVaultManifestFile() {
    return path.join(getSharedVaultDir(), "agy_vault_manifest.json");
}

function resolveProfileGeminiDir(profileId) {
    const id = sanitizeId(profileId);
    const acc = getRawAccountById(id);
    if (acc && typeof acc.geminiDir === "string" && acc.geminiDir.trim()) {
        return path.resolve(acc.geminiDir.trim());
    }
    const pMod = getPathsMod();
    if (pMod && typeof pMod.getGeminiDirForProfile === "function") {
        try {
            const d = pMod.getGeminiDirForProfile(id);
            if (d) return path.resolve(d);
        } catch {}
    }
    if (id === "default") return path.join(os.homedir(), ".gemini");
    return path.join(os.homedir(), ".gemini-profiles", id);
}

function auditRuleContent(rawText) {
    const text = typeof rawText === "string" ? rawText : "";
    const byteLength = Buffer.byteLength(text, "utf8");
    const estTokens = text ? Math.max(1, Math.ceil(text.length / 4)) : 0;
    const overByteLimit = byteLength > RULE_MAX_BYTES;
    const overTokenBudget = estTokens > RULE_TOKEN_BUDGET;
    const warningLevel = (overByteLimit || overTokenBudget)
        ? "over"
        : (byteLength >= Math.round(RULE_MAX_BYTES * 0.85) || estTokens >= Math.round(RULE_TOKEN_BUDGET * 0.85) ? "warn" : "ok");
    return {
        byteLength,
        maxBytes: RULE_MAX_BYTES,
        estTokens,
        tokenBudget: RULE_TOKEN_BUDGET,
        overByteLimit,
        overTokenBudget,
        warningLevel,
    };
}

function findHardcodedUserPaths(str) {
    const text = String(str || "");
    const found = new Set();
    let m;
    const reWin = new RegExp(USER_HOME_WIN_RE.source, "gi");
    while ((m = reWin.exec(text)) !== null) found.add(m[0]);
    const rePosix = new RegExp(USER_HOME_POSIX_RE.source, "g");
    while ((m = rePosix.exec(text)) !== null) found.add(m[0]);
    if (/%USERPROFILE%/i.test(text)) found.add("%USERPROFILE%");
    return [...found].slice(0, 12);
}

function auditAndRedactConfigSecrets(rawText) {
    const text = typeof rawText === "string" ? rawText : JSON.stringify(rawText || {}, null, 2);
    const hardcodedUserPaths = findHardcodedUserPaths(text);
    let secretsRedactedCount = 0;
    let parsed;
    try {
        parsed = JSON.parse(text);
    } catch {
        const fallback = text.replace(
            /("(?:[^"\\]*(?:key|token|secret|password|passphrase|auth|credential)[^"\\]*)"\s*:\s*")([^"]*)(")/gi,
            (_all, pre, val, post) => {
                if (val && val !== "***REDACTED***") {
                    secretsRedactedCount++;
                    return `${pre}***REDACTED***${post}`;
                }
                return `${pre}${val}${post}`;
            }
        );
        return {
            parseOk: false,
            redactedObj: null,
            redactedText: fallback,
            secretsRedactedCount,
            hardcodedUserPaths,
        };
    }
    const scrub = (node, keyName = "") => {
        if (node === null || node === undefined) return node;
        if (Array.isArray(node)) return node.map((v) => scrub(v, keyName));
        if (typeof node === "object") {
            const out = {};
            for (const [k, v] of Object.entries(node)) {
                out[k] = scrub(v, k);
            }
            return out;
        }
        if (typeof node === "string") {
            if ((keyName && SECRET_KEY_RE.test(keyName) && node.trim().length > 0 && node !== "***REDACTED***") || SECRET_VAL_RE.test(node.trim())) {
                secretsRedactedCount++;
                return "***REDACTED***";
            }
        }
        return node;
    };
    const redactedObj = scrub(parsed, "");
    return {
        parseOk: true,
        redactedObj,
        redactedText: JSON.stringify(redactedObj, null, 2),
        secretsRedactedCount,
        hardcodedUserPaths,
    };
}

function sanitizeVaultManifest(raw) {
    const out = {
        schema: VAULT_MANIFEST_SCHEMA,
        updatedAt: Date.now(),
        autoApplySharedOnNew: Boolean(raw && typeof raw === "object" && !Array.isArray(raw) && raw.autoApplySharedOnNew),
        profiles: {},
        presets: {},
    };
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
    if (raw.profiles && typeof raw.profiles === "object" && !Array.isArray(raw.profiles)) {
        for (const [pid, pv] of Object.entries(raw.profiles)) {
            const sid = sanitizeId(pid, "");
            if (!sid || !pv || typeof pv !== "object") continue;
            const normArr = (a) => Array.isArray(a) ? [...new Set(a.map((x) => String(x || "").trim().replace(/\\/g, "/")).filter((x) => x && !isBlockedProfileClonePath(x)))].slice(0, 200) : [];
            out.profiles[sid] = {
                override: Boolean(pv.override),
                enabledSkills: normArr(pv.enabledSkills),
                enabledPlugins: normArr(pv.enabledPlugins),
                enabledRules: normArr(pv.enabledRules),
                enabledHooks: normArr(pv.enabledHooks),
                lastSyncAt: Number.isFinite(Number(pv.lastSyncAt)) ? Math.max(0, Number(pv.lastSyncAt)) : 0,
            };
        }
    }
    if (raw.presets && typeof raw.presets === "object" && !Array.isArray(raw.presets)) {
        for (const [prId, pr] of Object.entries(raw.presets)) {
            const sid = sanitizeId(prId, "");
            if (!sid || !pr || typeof pr !== "object") continue;
            const normArr = (a) => Array.isArray(a) ? [...new Set(a.map((x) => String(x || "").trim().replace(/\\/g, "/")).filter((x) => x && !isBlockedProfileClonePath(x)))].slice(0, 100) : [];
            const projArr = Array.isArray(pr.projects)
                ? [...new Set(pr.projects.map((x) => String(x || "").trim()).filter(Boolean))].slice(0, 40)
                : [];
            out.presets[sid] = {
                id: sid,
                name: String(pr.name || sid).trim().slice(0, 64) || sid,
                description: String(pr.description || "").trim().slice(0, 200),
                skills: normArr(pr.skills),
                plugins: normArr(pr.plugins),
                rules: normArr(pr.rules),
                hooks: normArr(pr.hooks),
                projects: projArr,
                updatedAt: Number.isFinite(Number(pr.updatedAt)) ? Number(pr.updatedAt) : Date.now(),
            };
        }
    }
    return out;
}

function readVaultManifest() {
    ensureSharedVaultLayout();
    const file = getVaultManifestFile();
    const sig = statSignatureSync(file);
    if (sig && _vaultManifestCache.file === file && _vaultManifestCache.sig === sig && _vaultManifestCache.value) {
        return _vaultManifestCache.value;
    }
    const parsed = readJsonSafeSync(file, { fallback: null, useBak: true });
    const clean = sanitizeVaultManifest(parsed);
    if (sig) {
        _vaultManifestCache = { file, sig, value: clean };
    } else {
        _vaultManifestCache = { file: "", sig: "", value: null };
    }
    return clean;
}

function writeVaultManifest(rawObj) {
    ensureSharedVaultLayout();
    const clean = sanitizeVaultManifest(rawObj);
    clean.updatedAt = Date.now();
    const file = getVaultManifestFile();
    atomicWriteJsonSync(file, clean, { mode: 0o600, backup: true });
    _vaultManifestCache = { file, sig: statSignatureSync(file), value: clean };
    return clean;
}

function ensureRealDirectorySafeSync(dirPath, mode = 0o700) {
    if (!dirPath) return null;
    try {
        try {
            const lst = fs.lstatSync(dirPath);
            if (lst.isSymbolicLink() || !lst.isDirectory()) return null;
        } catch (err) {
            if (!err || err.code !== "ENOENT") return null;
            fs.mkdirSync(dirPath, { recursive: true, mode });
        }
        if (fs.lstatSync(dirPath).isSymbolicLink()) return null;
        return fs.realpathSync(dirPath);
    } catch {
        return null;
    }
}

function assertNoSymlinksAlongPath(rootReal, relSegments) {
    const normRoot = process.platform === "win32" ? rootReal.toLowerCase() : rootReal;
    let cur = rootReal;
    for (let i = 0; i < relSegments.length; i++) {
        const seg = relSegments[i];
        if (!seg || seg === "." || seg === "..") {
            return { ok: false, status: 403, error: "path_traversal_forbidden" };
        }
        cur = path.join(cur, seg);
        let lst;
        try {
            lst = fs.lstatSync(cur);
        } catch (err) {
            if (err && err.code === "ENOENT") {
                const rest = relSegments.slice(i + 1);
                if (rest.some((s) => !s || s === "." || s === "..")) {
                    return { ok: false, status: 403, error: "path_traversal_forbidden" };
                }
                return { ok: true, resolved: rest.length ? path.join(cur, ...rest) : cur };
            }
            return { ok: false, status: 403, error: "stat_failed" };
        }
        if (lst.isSymbolicLink()) {
            return { ok: false, status: 403, error: "symlink_forbidden" };
        }
        let curReal;
        try {
            curReal = fs.realpathSync(cur);
        } catch {
            return { ok: false, status: 403, error: "stat_failed" };
        }
        const normCur = process.platform === "win32" ? curReal.toLowerCase() : curReal;
        if (normCur !== normRoot && !normCur.startsWith(normRoot + path.sep)) {
            return { ok: false, status: 403, error: "path_outside_root" };
        }
    }
    return { ok: true, resolved: cur };
}

function isRegisteredProjectRootSync(projReal) {
    if (!projReal) return false;
    const normWanted = process.platform === "win32" ? projReal.toLowerCase() : projReal;
    const rawAccs = loadRawAccounts();
    const accounts = rawAccs.some((a) => a && a.id === "default") ? rawAccs : [{ id: "default" }, ...rawAccs];
    for (const acc of accounts) {
        if (!acc || !acc.id) continue;
        const projDir = path.join(resolveProfileGeminiDir(acc.id), "config", "projects");
        if (!fs.existsSync(projDir)) continue;
        let files;
        try { files = fs.readdirSync(projDir); } catch { continue; }
        for (const f of files) {
            if (!f.toLowerCase().endsWith(".json")) continue;
            const fp = path.join(projDir, f);
            try {
                if (fs.lstatSync(fp).isSymbolicLink()) continue;
                const parsed = JSON.parse(fs.readFileSync(fp, "utf8"));
                const clean = sanitizeProjectMetadataAllowlist(parsed, path.basename(f, ".json"));
                if (!clean || !/^file:\/\//i.test(clean.folderUri)) continue;
                const u = new URL(clean.folderUri);
                let p = decodeURIComponent(u.pathname || "");
                if (process.platform === "win32" && /^\/[A-Za-z]:/.test(p)) p = p.slice(1);
                const resolved = path.resolve(p);
                if (!fs.existsSync(resolved) || fs.lstatSync(resolved).isSymbolicLink()) continue;
                const candidateReal = fs.realpathSync(resolved);
                const normCand = process.platform === "win32" ? candidateReal.toLowerCase() : candidateReal;
                if (normCand === normWanted) return true;
            } catch {}
        }
    }
    return false;
}

function resolveVaultTargetStrict({ scope = "shared", profileId = "default", projectRoot = "", relPath = "", requireRegisteredProject = false } = {}) {
    const cleanScope = String(scope || "shared").trim().toLowerCase();
    const rawRel = String(relPath || "").trim();
    if (!rawRel || rawRel.length > 260) {
        return { ok: false, status: 400, error: "invalid_rel_path" };
    }
    if (/^[\\\/]{2}/.test(rawRel) || /^[a-zA-Z]:/.test(rawRel) || rawRel.includes("\0")) {
        return { ok: false, status: 403, error: "forbidden_path" };
    }
    const normRel = rawRel.replace(/\\/g, "/").replace(/^\/+/, "");
    const segs = normRel.split("/");
    if (!segs.length || segs.some((s) => !s || s === "." || s === "..")) {
        return { ok: false, status: 403, error: "path_traversal_forbidden" };
    }
    if (isBlockedProfileClonePath(normRel)) {
        return { ok: false, status: 403, error: "blocked_identity_path" };
    }

    let rootDir = "";
    if (cleanScope === "shared") {
        rootDir = ensureSharedVaultLayout();
        if (segs.length === 1 && segs[0].toLowerCase() !== "agy_vault_manifest.json") {
            return { ok: false, status: 403, error: "shared_root_subdir_required" };
        }
        if (segs.length > 1 && !VAULT_SUBDIRS.includes(segs[0].toLowerCase())) {
            return { ok: false, status: 403, error: "invalid_shared_subdir" };
        }
    } else if (cleanScope === "profile") {
        const sid = sanitizeId(profileId, "");
        const acc = getRawAccountById(sid);
        if (!acc && sid !== "default") {
            return { ok: false, status: 404, error: "profile_not_found" };
        }
        rootDir = resolveProfileGeminiDir(sid);
        if (!ensureRealDirectorySafeSync(rootDir, 0o700)) {
            return { ok: false, status: 403, error: "symlink_forbidden" };
        }
        const firstLow = segs[0].toLowerCase();
        if (segs.length === 1) {
            if (!VAULT_PROFILE_ALLOWED_ROOT_FILES.has(firstLow)) {
                return { ok: false, status: 403, error: "profile_file_not_allowlisted" };
            }
        } else if (!VAULT_PROFILE_ALLOWED_DIRS.has(firstLow)) {
            return { ok: false, status: 403, error: "profile_dir_not_allowlisted" };
        }
    } else if (cleanScope === "project") {
        const rawProj = String(projectRoot || "").trim();
        if (!rawProj || /^[\\\/]{2}/.test(rawProj)) {
            return { ok: false, status: 403, error: "invalid_project_root" };
        }
        const resolvedProj = path.resolve(rawProj);
        const isoMod = getWinIso();
        if (isoMod?.isBlockedWorkspacePath?.(resolvedProj)) {
            return { ok: false, status: 403, error: "blocked_project_root" };
        }
        if (!fs.existsSync(resolvedProj)) {
            return { ok: false, status: 404, error: "project_not_found" };
        }
        let projReal;
        try {
            if (fs.lstatSync(resolvedProj).isSymbolicLink()) {
                return { ok: false, status: 403, error: "symlink_forbidden" };
            }
            projReal = fs.realpathSync(resolvedProj);
            if (isoMod?.isBlockedWorkspacePath?.(projReal) || !fs.statSync(projReal).isDirectory()) {
                return { ok: false, status: 403, error: "blocked_project_root" };
            }
        } catch {
            return { ok: false, status: 404, error: "project_not_found" };
        }
        if (requireRegisteredProject && !isRegisteredProjectRootSync(projReal)) {
            return { ok: false, status: 403, error: "unregistered_project_root" };
        }
        const lowRel = normRel.toLowerCase();
        if (lowRel === "agents.md" || lowRel === "gemini.md" || lowRel.startsWith(".agents/")) {
            rootDir = projReal;
        } else if (segs.length > 1 && ["rules", "skills", "plugins", "hooks"].includes(segs[0].toLowerCase())) {
            rootDir = path.join(projReal, ".agents");
            if (!ensureRealDirectorySafeSync(rootDir, 0o755)) {
                return { ok: false, status: 403, error: "symlink_forbidden" };
            }
        } else {
            return { ok: false, status: 403, error: "project_file_not_allowlisted" };
        }
    } else {
        return { ok: false, status: 400, error: "invalid_scope" };
    }

    let rootReal;
    try {
        if (fs.lstatSync(rootDir).isSymbolicLink()) {
            return { ok: false, status: 403, error: "symlink_forbidden" };
        }
        rootReal = fs.realpathSync(rootDir);
    } catch {
        return { ok: false, status: 404, error: "root_unavailable" };
    }
    const check = assertNoSymlinksAlongPath(rootReal, segs);
    if (!check.ok) return check;
    return { ok: true, scope: cleanScope, rootReal, targetPath: check.resolved, relPath: normRel };
}

function scanVaultCategoryFiles(baseDir, relDir, limit = 120) {
    const dirPath = path.join(baseDir, relDir);
    if (!fs.existsSync(dirPath)) return [];
    const results = [];
    const walk = (cur, prefix, depth) => {
        if (depth > 4 || results.length >= limit) return;
        let entries;
        try { entries = fs.readdirSync(cur); } catch { return; }
        for (const name of entries) {
            if (results.length >= limit) break;
            const rel = `${prefix}/${name}`;
            if (isBlockedProfileClonePath(rel)) continue;
            const full = path.join(cur, name);
            let lst;
            try { lst = fs.lstatSync(full); } catch { continue; }
            if (lst.isSymbolicLink()) continue;
            if (lst.isDirectory()) {
                walk(full, rel, depth + 1);
            } else if (lst.isFile()) {
                const ext = path.extname(name).toLowerCase();
                const item = { relPath: rel, name, size: lst.size, mtimeMs: lst.mtimeMs };
                if (ext === ".md") {
                    const sig = `${Math.trunc(Number(lst.mtimeMs) || 0)}:${Number(lst.size) || 0}`;
                    const cKey = `rule:${full}`;
                    const cached = _vaultFileAuditCache.get(cKey);
                    if (cached && cached.sig === sig) {
                        item.audit = cached.data;
                    } else {
                        try {
                            const audit = auditRuleContent(fs.readFileSync(full, "utf8"));
                            setCachedVaultFileEntry(cKey, sig, audit);
                            item.audit = audit;
                        } catch {}
                    }
                }
                results.push(item);
            }
        }
    };
    walk(dirPath, relDir, 0);
    return results;
}

function countDirStats(dirPath, depth = 0) {
    let fileCount = 0;
    let totalSize = 0;
    let maxMtime = 0;
    if (depth > 3) return { fileCount, totalSize, maxMtime };
    let entries;
    try { entries = fs.readdirSync(dirPath); } catch { return { fileCount, totalSize, maxMtime }; }
    for (const name of entries) {
        if (isBlockedProfileClonePath(name)) continue;
        const full = path.join(dirPath, name);
        let lst;
        try { lst = fs.lstatSync(full); } catch { continue; }
        if (lst.isSymbolicLink()) continue;
        if (lst.isDirectory()) {
            const sub = countDirStats(full, depth + 1);
            fileCount += sub.fileCount;
            totalSize += sub.totalSize;
            if (sub.maxMtime > maxMtime) maxMtime = sub.maxMtime;
        } else if (lst.isFile()) {
            fileCount++;
            totalSize += lst.size;
            if (lst.mtimeMs > maxMtime) maxMtime = lst.mtimeMs;
        }
    }
    return { fileCount, totalSize, maxMtime };
}

function scanVaultLogicalItems(baseDir, category, opts = {}) {
    const includeConfigSubdir = opts.includeConfigSubdir !== false;
    const roots = includeConfigSubdir ? [`config/${category}`, category] : [category];
    const byKey = new Map();
    for (const relRoot of roots) {
        const dirPath = path.join(baseDir, ...relRoot.split("/"));
        if (!fs.existsSync(dirPath)) continue;
        let entries;
        try { entries = fs.readdirSync(dirPath); } catch { continue; }
        for (const name of entries) {
            if (isBlockedProfileClonePath(`${relRoot}/${name}`)) continue;
            const full = path.join(dirPath, name);
            let lst;
            try { lst = fs.lstatSync(full); } catch { continue; }
            if (lst.isSymbolicLink()) continue;
            const rel = `${relRoot}/${name}`;
            const key = name.toLowerCase();
            if (byKey.has(key)) continue;
            if (lst.isDirectory()) {
                const stats = countDirStats(full, 0);
                let dispName = name;
                let entryRelPath = rel;
                const skillMd = path.join(full, "SKILL.md");
                const pluginJson = path.join(full, "plugin.json");
                if (category === "skills" && fs.existsSync(skillMd)) {
                    entryRelPath = `${rel}/SKILL.md`;
                } else if (category === "plugins" && fs.existsSync(pluginJson)) {
                    entryRelPath = `${rel}/plugin.json`;
                    try {
                        const pjSt = fs.lstatSync(pluginJson);
                        const sig = `${Math.trunc(Number(pjSt.mtimeMs) || 0)}:${Number(pjSt.size) || 0}`;
                        const cKey = `pj:${pluginJson}`;
                        const cached = _vaultFileAuditCache.get(cKey);
                        if (cached && cached.sig === sig) {
                            if (cached.data) dispName = cached.data;
                        } else {
                            const pj = JSON.parse(fs.readFileSync(pluginJson, "utf8"));
                            const nm = (pj && typeof pj.name === "string" && pj.name.trim()) ? pj.name.trim().slice(0, 80) : "";
                            setCachedVaultFileEntry(cKey, sig, nm);
                            if (nm) dispName = nm;
                        }
                    } catch {}
                }
                byKey.set(key, {
                    id: name,
                    name: dispName,
                    kind: "dir",
                    relPath: rel,
                    entryRelPath,
                    fileCount: stats.fileCount,
                    size: stats.totalSize,
                    mtimeMs: stats.maxMtime || lst.mtimeMs,
                });
            } else if (lst.isFile()) {
                const ext = path.extname(name).toLowerCase();
                let dispName = name.replace(/\.[^.]+$/, "") || name;
                if (category === "plugins" && ext === ".json") {
                    try {
                        const sig = `${Math.trunc(Number(lst.mtimeMs) || 0)}:${Number(lst.size) || 0}`;
                        const cKey = `pj:${full}`;
                        const cached = _vaultFileAuditCache.get(cKey);
                        if (cached && cached.sig === sig) {
                            if (cached.data) dispName = cached.data;
                        } else {
                            const pj = JSON.parse(fs.readFileSync(full, "utf8"));
                            const nm = (pj && typeof pj.name === "string" && pj.name.trim()) ? pj.name.trim().slice(0, 80) : "";
                            setCachedVaultFileEntry(cKey, sig, nm);
                            if (nm) dispName = nm;
                        }
                    } catch {}
                }
                const item = {
                    id: name,
                    name: dispName,
                    kind: "file",
                    relPath: rel,
                    entryRelPath: rel,
                    fileCount: 1,
                    size: lst.size,
                    mtimeMs: lst.mtimeMs,
                };
                if (ext === ".md") {
                    const sig = `${Math.trunc(Number(lst.mtimeMs) || 0)}:${Number(lst.size) || 0}`;
                    const cKey = `rule:${full}`;
                    const cached = _vaultFileAuditCache.get(cKey);
                    if (cached && cached.sig === sig) {
                        item.audit = cached.data;
                    } else {
                        try {
                            const audit = auditRuleContent(fs.readFileSync(full, "utf8"));
                            setCachedVaultFileEntry(cKey, sig, audit);
                            item.audit = audit;
                        } catch {}
                    }
                }
                byKey.set(key, item);
            }
        }
    }
    return [...byKey.values()];
}

function getRulesHistoryFile() {
    return path.join(getAppDataRoot(), "Antigravity", "history", "rules_history.json");
}

let _ruleHistoryBatchDepth = 0;
let _ruleHistoryBatchStore = null;
let _ruleHistoryBatchDirty = false;

function beginRuleHistoryBatch() {
    if (_ruleHistoryBatchDepth === 0) {
        _ruleHistoryBatchStore = readRulesHistoryStore();
        _ruleHistoryBatchDirty = false;
    }
    _ruleHistoryBatchDepth++;
}

function flushRuleHistoryBatch() {
    if (_ruleHistoryBatchDepth <= 0) return;
    _ruleHistoryBatchDepth--;
    if (_ruleHistoryBatchDepth === 0) {
        if (_ruleHistoryBatchDirty && _ruleHistoryBatchStore) {
            const fp = getRulesHistoryFile();
            try { fs.mkdirSync(path.dirname(fp), { recursive: true, mode: 0o700 }); } catch {}
            atomicWriteJsonSync(fp, _ruleHistoryBatchStore, { mode: 0o600, backup: true });
            _rulesHistoryCache = { file: fp, sig: statSignatureSync(fp), value: _ruleHistoryBatchStore };
        }
        _ruleHistoryBatchStore = null;
        _ruleHistoryBatchDirty = false;
    }
}

function pruneRulesHistoryStore(store) {
    if (!store || typeof store.files !== "object") return;
    const keys = Object.keys(store.files);
    if (keys.length <= MAX_RULE_HISTORY_FILES) return;
    keys.sort((a, b) => {
        const ta = Array.isArray(store.files[a]) && store.files[a][0] ? Number(store.files[a][0].ts || 0) : 0;
        const tb = Array.isArray(store.files[b]) && store.files[b][0] ? Number(store.files[b][0].ts || 0) : 0;
        return tb - ta;
    });
    for (const dropKey of keys.slice(MAX_RULE_HISTORY_FILES)) {
        delete store.files[dropKey];
    }
}

function buildRuleHistoryKey({ scope = "shared", profileId = "default", projectRoot = "", relPath = "" } = {}) {
    const cleanScope = String(scope || "shared").trim().toLowerCase();
    const normRel = String(relPath || "").trim().replace(/\\/g, "/").replace(/^\/+/, "");
    if (cleanScope === "shared") return `shared::${normRel}`;
    if (cleanScope === "project") {
        let projKey = path.resolve(String(projectRoot || ""));
        if (process.platform === "win32") projKey = projKey.toLowerCase();
        return `project:${projKey}:${normRel}`;
    }
    return `profile:${sanitizeId(profileId, "default")}:${normRel}`;
}

function readRulesHistoryStore() {
    if (_ruleHistoryBatchDepth > 0 && _ruleHistoryBatchStore) {
        return _ruleHistoryBatchStore;
    }
    const file = getRulesHistoryFile();
    const sig = statSignatureSync(file);
    if (sig && _rulesHistoryCache.file === file && _rulesHistoryCache.sig === sig && _rulesHistoryCache.value) {
        return _rulesHistoryCache.value;
    }
    const parsed = readJsonSafeSync(file, { fallback: null, useBak: true });
    const val = (!parsed || typeof parsed !== "object" || !parsed.files || typeof parsed.files !== "object")
        ? { schema: RULE_HISTORY_SCHEMA, files: {} }
        : { schema: RULE_HISTORY_SCHEMA, files: parsed.files };
    if (sig) {
        _rulesHistoryCache = { file, sig, value: val };
    } else {
        _rulesHistoryCache = { file: "", sig: "", value: null };
    }
    return val;
}

function appendRuleHistorySnapshot({ scope = "shared", profileId = "default", projectRoot = "", relPath = "", content = "", reason = "save", sourceLabel = "" } = {}) {
    if (typeof content !== "string") return { added: false, versions: [] };
    const key = buildRuleHistoryKey({ scope, profileId, projectRoot, relPath });
    const sha256 = crypto.createHash("sha256").update(content, "utf8").digest("hex");
    const store = readRulesHistoryStore();
    const list = Array.isArray(store.files[key]) ? store.files[key] : [];
    if (list.length > 0 && list[0].sha256 === sha256) {
        return { added: false, key, versions: list };
    }
    const entry = {
        id: "v_" + Date.now().toString(36) + "_" + crypto.randomBytes(3).toString("hex"),
        ts: Date.now(),
        sha256,
        byteLength: Buffer.byteLength(content, "utf8"),
        reason: String(reason || "save").slice(0, 32),
        sourceLabel: String(sourceLabel || "").slice(0, 80),
        content,
    };
    const nextList = [entry, ...list].slice(0, MAX_RULE_HISTORY_PER_FILE);
    store.files[key] = nextList;
    pruneRulesHistoryStore(store);
    if (_ruleHistoryBatchDepth > 0) {
        _ruleHistoryBatchDirty = true;
    } else {
        const fp = getRulesHistoryFile();
        try { fs.mkdirSync(path.dirname(fp), { recursive: true, mode: 0o700 }); } catch {}
        atomicWriteJsonSync(fp, store, { mode: 0o600, backup: true });
        _rulesHistoryCache = { file: fp, sig: statSignatureSync(fp), value: store };
    }
    return { added: true, key, entry, versions: nextList };
}

function ensureExistingDiskSnapshotBeforeChange({ scope = "shared", profileId = "default", projectRoot = "", relPath = "", targetPath = "", reason = "pre-overwrite", sourceLabel = "" } = {}) {
    if (!targetPath) return;
    try {
        if (!fs.existsSync(targetPath) || !fs.statSync(targetPath).isFile()) return;
        const existing = fs.readFileSync(targetPath, "utf8");
        if (!existing) return;
        appendRuleHistorySnapshot({ scope, profileId, projectRoot, relPath, content: existing, reason, sourceLabel });
    } catch {}
}

function listRuleHistory({ scope = "shared", profileId = "default", projectRoot = "", relPath = "", requireRegisteredProject = false } = {}) {
    const resolved = resolveVaultTargetStrict({ scope, profileId, projectRoot, relPath, requireRegisteredProject });
    if (!resolved.ok) return resolved;
    const key = buildRuleHistoryKey({ scope: resolved.scope, profileId, projectRoot, relPath: resolved.relPath });
    const store = readRulesHistoryStore();
    const versions = Array.isArray(store.files[key]) ? store.files[key] : [];
    return { ok: true, key, versions };
}

function rollbackRuleHistory({ scope = "shared", profileId = "default", projectRoot = "", relPath = "", versionId = "", requireRegisteredProject = false } = {}) {
    const resolved = resolveVaultTargetStrict({ scope, profileId, projectRoot, relPath, requireRegisteredProject });
    if (!resolved.ok) return resolved;
    const key = buildRuleHistoryKey({ scope: resolved.scope, profileId, projectRoot, relPath: resolved.relPath });
    const store = readRulesHistoryStore();
    const versions = Array.isArray(store.files[key]) ? store.files[key] : [];
    const targetVer = versions.find((v) => v && v.id === versionId);
    if (!targetVer || typeof targetVer.content !== "string") {
        return { ok: false, status: 404, error: "version_not_found" };
    }
    ensureExistingDiskSnapshotBeforeChange({
        scope: resolved.scope,
        profileId,
        projectRoot,
        relPath: resolved.relPath,
        targetPath: resolved.targetPath,
        reason: "pre-rollback",
        sourceLabel: targetVer.id,
    });
    try { fs.mkdirSync(path.dirname(resolved.targetPath), { recursive: true, mode: 0o755 }); } catch {}
    atomicWriteFileSync(resolved.targetPath, targetVer.content, { encoding: "utf8", mode: 0o600, backup: true });
    const snap = appendRuleHistorySnapshot({
        scope: resolved.scope,
        profileId,
        projectRoot,
        relPath: resolved.relPath,
        content: targetVer.content,
        reason: "rollback",
        sourceLabel: targetVer.id,
    });
    emitAccountsChanged("vault-rule-rollback");
    return {
        ok: true,
        scope: resolved.scope,
        relPath: resolved.relPath,
        content: targetVer.content,
        audit: resolved.relPath.toLowerCase().endsWith(".md") ? auditRuleContent(targetVer.content) : null,
        versions: snap.versions,
    };
}

function getVaultTree({ profileId = "default", includeAllProfiles = true } = {}) {
    const sharedRoot = ensureSharedVaultLayout();
    const manifest = readVaultManifest();
    const shared = {
        skills: scanVaultLogicalItems(sharedRoot, "skills", { includeConfigSubdir: false }),
        plugins: scanVaultLogicalItems(sharedRoot, "plugins", { includeConfigSubdir: false }),
        rules: scanVaultCategoryFiles(sharedRoot, "rules"),
        hooks: scanVaultCategoryFiles(sharedRoot, "hooks"),
    };
    const accounts = includeAllProfiles ? loadRawAccounts() : [getRawAccountById(sanitizeId(profileId)) || { id: sanitizeId(profileId) }];
    const profileTrees = {};
    for (const acc of accounts) {
        if (!acc || !acc.id) continue;
        const gDir = resolveProfileGeminiDir(acc.id);
        const rulesList = [];
        for (const candidate of ["GEMINI.md", "config/GEMINI.md", "config/AGENTS.md", "AGENTS.md"]) {
            const fp = path.join(gDir, ...candidate.split("/"));
            try {
                const fst = fs.lstatSync(fp);
                if (fst.isFile() && !fst.isSymbolicLink()) {
                    const sig = `${Math.trunc(Number(fst.mtimeMs) || 0)}:${Number(fst.size) || 0}`;
                    const cKey = `rule:${fp}`;
                    const cached = _vaultFileAuditCache.get(cKey);
                    let audit = cached && cached.sig === sig ? cached.data : null;
                    if (!audit) {
                        const content = fs.readFileSync(fp, "utf8");
                        audit = auditRuleContent(content);
                        setCachedVaultFileEntry(cKey, sig, audit);
                    }
                    rulesList.push({ relPath: candidate, name: path.basename(candidate), audit });
                }
            } catch {}
        }
        for (const r of [...scanVaultCategoryFiles(gDir, "config/rules"), ...scanVaultCategoryFiles(gDir, "rules")]) {
            if (!rulesList.some((x) => x.relPath === r.relPath)) rulesList.push(r);
        }
        const configAudits = {};
        const hooksList = [];
        const mcpList = [];
        for (const cfgRel of ["config/mcp_config.json", "mcp_config.json", "config/hooks.json", "hooks.json"]) {
            const fp = path.join(gDir, ...cfgRel.split("/"));
            try {
                const fst = fs.lstatSync(fp);
                if (fst.isFile() && !fst.isSymbolicLink()) {
                    const sig = `${Math.trunc(Number(fst.mtimeMs) || 0)}:${Number(fst.size) || 0}`;
                    const cKey = `cfg:${fp}`;
                    const cached = _vaultFileAuditCache.get(cKey);
                    let auditSummary = cached && cached.sig === sig ? cached.data : null;
                    if (!auditSummary) {
                        const audit = auditAndRedactConfigSecrets(fs.readFileSync(fp, "utf8"));
                        auditSummary = {
                            secretsRedactedCount: audit.secretsRedactedCount,
                            hardcodedUserPaths: audit.hardcodedUserPaths,
                        };
                        setCachedVaultFileEntry(cKey, sig, auditSummary);
                    }
                    configAudits[cfgRel] = auditSummary;
                    if (cfgRel.endsWith("hooks.json")) hooksList.push({ id: cfgRel, name: cfgRel, relPath: cfgRel, kind: "file" });
                    if (cfgRel.endsWith("mcp_config.json")) mcpList.push({ id: cfgRel, name: cfgRel, relPath: cfgRel, kind: "file" });
                }
            } catch {}
        }
        for (const h of scanVaultCategoryFiles(gDir, "hooks")) {
            if (!hooksList.some((x) => x.relPath === h.relPath)) hooksList.push(h);
        }
        profileTrees[acc.id] = {
            id: acc.id,
            override: Boolean(manifest.profiles[acc.id]?.override),
            lastSyncAt: manifest.profiles[acc.id]?.lastSyncAt || 0,
            enabledSkills: manifest.profiles[acc.id]?.enabledSkills || [],
            enabledPlugins: manifest.profiles[acc.id]?.enabledPlugins || [],
            enabledRules: manifest.profiles[acc.id]?.enabledRules || [],
            enabledHooks: manifest.profiles[acc.id]?.enabledHooks || [],
            skills: scanVaultLogicalItems(gDir, "skills"),
            plugins: scanVaultLogicalItems(gDir, "plugins"),
            hooks: hooksList,
            mcp: mcpList,
            rules: rulesList,
            configAudits,
        };
    }
    return {
        ok: true,
        schema: VAULT_MANIFEST_SCHEMA,
        sharedDir: sharedRoot,
        autoApplySharedOnNew: Boolean(manifest.autoApplySharedOnNew),
        limits: { ruleMaxBytes: RULE_MAX_BYTES, ruleTokenBudget: RULE_TOKEN_BUDGET },
        shared,
        profiles: profileTrees,
        presets: Object.values(manifest.presets),
    };
}

function readVaultFile({ scope = "shared", profileId = "default", projectRoot = "", relPath = "", requireRegisteredProject = false } = {}) {
    const resolved = resolveVaultTargetStrict({ scope, profileId, projectRoot, relPath, requireRegisteredProject });
    if (!resolved.ok) return resolved;
    if (!fs.existsSync(resolved.targetPath)) {
        const isMd = resolved.relPath.toLowerCase().endsWith(".md");
        return {
            ok: true,
            exists: false,
            scope: resolved.scope,
            relPath: resolved.relPath,
            content: "",
            audit: isMd ? auditRuleContent("") : null,
            secretsRedactedCount: 0,
            hardcodedUserPaths: [],
        };
    }
    let st;
    try { st = fs.statSync(resolved.targetPath); } catch { return { ok: false, status: 404, error: "not_found" }; }
    if (!st.isFile() || st.size > MAX_VAULT_FILE_BYTES) {
        return { ok: false, status: st.size > MAX_VAULT_FILE_BYTES ? 413 : 400, error: st.size > MAX_VAULT_FILE_BYTES ? "file_too_large" : "not_a_file" };
    }
    const rawText = fs.readFileSync(resolved.targetPath, "utf8");
    const lowerRel = resolved.relPath.toLowerCase();
    const isMd = lowerRel.endsWith(".md");
    const isSensitiveCfg = lowerRel.endsWith("mcp_config.json") || lowerRel.endsWith("hooks.json") || lowerRel.endsWith(".json");
    if (isSensitiveCfg) {
        const audited = auditAndRedactConfigSecrets(rawText);
        return {
            ok: true,
            exists: true,
            scope: resolved.scope,
            relPath: resolved.relPath,
            content: audited.redactedText,
            hasRedactedSecrets: audited.secretsRedactedCount > 0,
            secretsRedactedCount: audited.secretsRedactedCount,
            hardcodedUserPaths: audited.hardcodedUserPaths,
            audit: null,
        };
    }
    return {
        ok: true,
        exists: true,
        scope: resolved.scope,
        relPath: resolved.relPath,
        content: rawText,
        hasRedactedSecrets: false,
        secretsRedactedCount: 0,
        hardcodedUserPaths: findHardcodedUserPaths(rawText),
        audit: isMd ? auditRuleContent(rawText) : null,
    };
}

function restoreRedactedSecretsFromExisting(nextNode, existingNode) {
    if (nextNode === "***REDACTED***") {
        if (typeof existingNode === "string" && existingNode.trim().length > 0 && existingNode !== "***REDACTED***") {
            return existingNode;
        }
        return nextNode;
    }
    if (Array.isArray(nextNode)) {
        const exArr = Array.isArray(existingNode) ? existingNode : [];
        return nextNode.map((item, idx) => restoreRedactedSecretsFromExisting(item, exArr[idx]));
    }
    if (nextNode && typeof nextNode === "object") {
        const exObj = existingNode && typeof existingNode === "object" && !Array.isArray(existingNode) ? existingNode : {};
        const out = {};
        for (const [k, v] of Object.entries(nextNode)) {
            out[k] = restoreRedactedSecretsFromExisting(v, exObj[k]);
        }
        return out;
    }
    return nextNode;
}

function saveVaultFile({ scope = "shared", profileId = "default", projectRoot = "", relPath = "", content = "", requireRegisteredProject = false } = {}) {
    const resolved = resolveVaultTargetStrict({ scope, profileId, projectRoot, relPath, requireRegisteredProject });
    if (!resolved.ok) return resolved;
    if (typeof content !== "string") {
        return { ok: false, status: 400, error: "invalid_content" };
    }
    if (Buffer.byteLength(content, "utf8") > MAX_VAULT_FILE_BYTES) {
        return { ok: false, status: 413, error: "file_too_large" };
    }
    const lowerRel = resolved.relPath.toLowerCase();
    let writeStr = content;
    if (lowerRel.endsWith(".json")) {
        let parsed;
        try {
            parsed = JSON.parse(content);
        } catch {
            return { ok: false, status: 400, error: "invalid_json" };
        }
        let merged = parsed;
        if (fs.existsSync(resolved.targetPath)) {
            try {
                const existingParsed = JSON.parse(fs.readFileSync(resolved.targetPath, "utf8"));
                merged = restoreRedactedSecretsFromExisting(parsed, existingParsed);
            } catch {}
        }
        const cleaned = stripProfileIdentityFields(merged);
        writeStr = JSON.stringify(cleaned, null, 2);
    }
    const isMd = lowerRel.endsWith(".md");
    if (isMd) {
        ensureExistingDiskSnapshotBeforeChange({
            scope: resolved.scope,
            profileId,
            projectRoot,
            relPath: resolved.relPath,
            targetPath: resolved.targetPath,
            reason: "before-edit",
        });
    }
    try { fs.mkdirSync(path.dirname(resolved.targetPath), { recursive: true, mode: 0o755 }); } catch {}
    atomicWriteFileSync(resolved.targetPath, writeStr, { encoding: "utf8", mode: 0o600, backup: true });
    let historyVersions = null;
    if (isMd) {
        const snap = appendRuleHistorySnapshot({
            scope: resolved.scope,
            profileId,
            projectRoot,
            relPath: resolved.relPath,
            content: writeStr,
            reason: "save",
        });
        historyVersions = snap.versions;
    }
    let syncedProfiles = null;
    if (resolved.scope === "shared" && lowerRel.startsWith("rules/")) {
        try {
            const sr = syncVaultToProfiles();
            if (sr && Array.isArray(sr.syncedProfiles)) syncedProfiles = sr.syncedProfiles;
        } catch {}
    }
    emitAccountsChanged("vault-file-saved");
    return {
        ok: true,
        scope: resolved.scope,
        relPath: resolved.relPath,
        audit: isMd ? auditRuleContent(writeStr) : null,
        hardcodedUserPaths: findHardcodedUserPaths(writeStr),
        ...(historyVersions ? { versions: historyVersions } : {}),
        ...(syncedProfiles ? { syncedProfiles } : {}),
    };
}

function setProfileVaultOverride(profileId, override) {
    const sid = sanitizeId(profileId, "");
    if (!sid) return { ok: false, error: "invalid_profile_id" };
    const manifest = readVaultManifest();
    manifest.profiles[sid] = {
        ...(manifest.profiles[sid] || { override: false, enabledSkills: [], enabledPlugins: [], enabledRules: [], enabledHooks: [], lastSyncAt: 0 }),
        override: Boolean(override),
    };
    const saved = writeVaultManifest(manifest);
    let synced = false;
    if (!saved.profiles[sid].override) {
        try {
            syncVaultToProfiles({ targetProfileIds: [sid], force: true });
            synced = true;
        } catch {}
    }
    emitAccountsChanged("vault-override");
    return { ok: true, profileId: sid, override: saved.profiles[sid].override, synced };
}

function setVaultAutoApplyShared(enabled) {
    const manifest = readVaultManifest();
    manifest.autoApplySharedOnNew = Boolean(enabled);
    const saved = writeVaultManifest(manifest);
    emitAccountsChanged("vault-auto-apply");
    return { ok: true, autoApplySharedOnNew: Boolean(saved.autoApplySharedOnNew) };
}

function copyDirectoryTreeSafe(srcDir, dstDir, dstRootReal = null, relPrefixSegs = [], opts = {}) {
    const rootReal = dstRootReal || ensureRealDirectorySafeSync(dstDir, 0o700);
    if (!rootReal) return 0;
    if (relPrefixSegs.length > 0) {
        const dirChk = assertNoSymlinksAlongPath(rootReal, relPrefixSegs);
        if (!dirChk.ok || !ensureRealDirectorySafeSync(dirChk.resolved, 0o700)) return 0;
    }
    let entries;
    try { entries = fs.readdirSync(srcDir); } catch { return 0; }
    let count = 0;
    for (const name of entries) {
        if (!name || name === "." || name === ".." || isBlockedProfileClonePath(name)) continue;
        const fullSrc = path.join(srcDir, name);
        let lst;
        try { lst = fs.lstatSync(fullSrc); } catch { continue; }
        if (lst.isSymbolicLink()) continue;
        const childSegs = [...relPrefixSegs, name];
        const dstChk = assertNoSymlinksAlongPath(rootReal, childSegs);
        if (!dstChk.ok) continue;
        const fullDst = dstChk.resolved;
        if (lst.isDirectory()) {
            count += copyDirectoryTreeSafe(fullSrc, fullDst, rootReal, childSegs, opts);
        } else if (lst.isFile()) {
            if (name.toLowerCase().endsWith(".json")) {
                try {
                    const parsed = JSON.parse(fs.readFileSync(fullSrc, "utf8"));
                    let cleanObj = stripProfileIdentityFields(parsed);
                    if (opts && opts.redactSecrets) {
                        const audited = auditAndRedactConfigSecrets(JSON.stringify(cleanObj, null, 2));
                        if (audited.parseOk && audited.redactedObj !== null) cleanObj = audited.redactedObj;
                    }
                    atomicWriteJsonSync(fullDst, cleanObj, { mode: 0o600, backup: true });
                    count++;
                } catch {}
            } else {
                atomicWriteFileSync(fullDst, fs.readFileSync(fullSrc), { mode: 0o600, backup: true });
                count++;
            }
        }
    }
    return count;
}

function copyLogicalVaultItem(srcTargetPath, dstBaseDir, dstRelPath, opts = {}) {
    let lst;
    try { lst = fs.lstatSync(srcTargetPath); } catch { return { ok: false, status: 404, error: "source_not_found" }; }
    if (lst.isSymbolicLink()) return { ok: false, status: 403, error: "symlink_forbidden" };
    const dstRootReal = ensureRealDirectorySafeSync(dstBaseDir, 0o700);
    if (!dstRootReal) return { ok: false, status: 403, error: "symlink_forbidden" };
    const relSegs = String(dstRelPath || "").replace(/\\/g, "/").replace(/^\/+/, "").split("/").filter(Boolean);
    const dstChk = assertNoSymlinksAlongPath(dstRootReal, relSegs);
    if (!dstChk.ok) return dstChk;
    const dstPath = dstChk.resolved;
    if (lst.isDirectory()) {
        const filesCopied = copyDirectoryTreeSafe(srcTargetPath, dstPath, dstRootReal, relSegs, opts);
        return { ok: true, kind: "dir", filesCopied };
    }
    if (lst.isFile()) {
        const parentSegs = relSegs.slice(0, -1);
        if (parentSegs.length > 0) {
            const pChk = assertNoSymlinksAlongPath(dstRootReal, parentSegs);
            if (!pChk.ok || !ensureRealDirectorySafeSync(pChk.resolved, 0o700)) {
                return { ok: false, status: 403, error: "symlink_forbidden" };
            }
        }
        if (dstRelPath.toLowerCase().endsWith(".json")) {
            try {
                const parsed = JSON.parse(fs.readFileSync(srcTargetPath, "utf8"));
                let cleanObj = stripProfileIdentityFields(parsed);
                if (opts && opts.redactSecrets) {
                    const audited = auditAndRedactConfigSecrets(JSON.stringify(cleanObj, null, 2));
                    if (audited.parseOk && audited.redactedObj !== null) cleanObj = audited.redactedObj;
                }
                atomicWriteJsonSync(dstPath, cleanObj, { mode: 0o600, backup: true });
            } catch {
                return { ok: false, status: 400, error: "invalid_json" };
            }
        } else {
            atomicWriteFileSync(dstPath, fs.readFileSync(srcTargetPath), { mode: 0o600, backup: true });
        }
        return { ok: true, kind: "file", filesCopied: 1 };
    }
    return { ok: false, status: 400, error: "unsupported_source_type" };
}

function copyVaultItemToProfiles({
    sourceScope = "shared",
    sourceProfileId = "default",
    sourceProjectRoot = "",
    category = "rules",
    relPath = "",
    targetProfileIds = [],
    targetRelPath = "",
    requireRegisteredProject = false,
} = {}) {
    const cleanCat = String(category || "rules").trim().toLowerCase();
    const resolvedSrc = resolveVaultTargetStrict({
        scope: sourceScope,
        profileId: sourceProfileId,
        projectRoot: sourceProjectRoot,
        relPath,
        requireRegisteredProject,
    });
    if (!resolvedSrc.ok) return resolvedSrc;
    if (!fs.existsSync(resolvedSrc.targetPath)) {
        return { ok: false, status: 404, error: "source_not_found" };
    }
    const rawTargets = Array.isArray(targetProfileIds) ? targetProfileIds : [];
    const accounts = loadAccounts();
    const validProfIds = new Set(accounts.map((a) => a.id));
    const targets = [];
    for (const t of rawTargets) {
        const clean = String(t || "").trim().toLowerCase();
        if (clean === "shared") {
            if (!targets.includes("shared")) targets.push("shared");
        } else {
            const sid = sanitizeId(t, "");
            if (sid && (validProfIds.has(sid) || sid === "default") && !targets.includes(sid)) {
                targets.push(sid);
            }
        }
    }
    if (!targets.length) return { ok: false, status: 400, error: "no_valid_targets" };

    const srcBaseName = path.basename(resolvedSrc.relPath);
    const copiedTo = [];
    const srcLabel = resolvedSrc.scope === "shared" ? "shared" : (resolvedSrc.scope === "project" ? path.basename(String(sourceProjectRoot || "project")) : sanitizeId(sourceProfileId, "default"));

    if (cleanCat === "rules" || resolvedSrc.relPath.toLowerCase().endsWith(".md")) {
        const content = fs.readFileSync(resolvedSrc.targetPath, "utf8");
        for (const t of targets) {
            if (t === "shared") {
                const dstRel = `rules/${path.basename(targetRelPath || srcBaseName)}`;
                const dstRes = resolveVaultTargetStrict({ scope: "shared", relPath: dstRel });
                if (!dstRes.ok) continue;
                ensureExistingDiskSnapshotBeforeChange({ scope: "shared", relPath: dstRes.relPath, targetPath: dstRes.targetPath, reason: "pre-overwrite", sourceLabel: srcLabel });
                try { fs.mkdirSync(path.dirname(dstRes.targetPath), { recursive: true, mode: 0o755 }); } catch {}
                atomicWriteFileSync(dstRes.targetPath, content, { encoding: "utf8", mode: 0o600, backup: true });
                appendRuleHistorySnapshot({ scope: "shared", relPath: dstRes.relPath, content, reason: "copy", sourceLabel: srcLabel });
                copiedTo.push("shared");
            } else {
                const baseRuleName = path.basename(targetRelPath || srcBaseName);
                const relCandidates = targetRelPath
                    ? [targetRelPath]
                    : (baseRuleName.toUpperCase() === "GEMINI.MD" ? ["GEMINI.md", "config/GEMINI.md"] : [`config/${baseRuleName}`]);
                for (const profRel of relCandidates) {
                    const dstRes = resolveVaultTargetStrict({ scope: "profile", profileId: t, relPath: profRel });
                    if (!dstRes.ok) continue;
                    ensureExistingDiskSnapshotBeforeChange({ scope: "profile", profileId: t, relPath: dstRes.relPath, targetPath: dstRes.targetPath, reason: "pre-overwrite", sourceLabel: srcLabel });
                    try { fs.mkdirSync(path.dirname(dstRes.targetPath), { recursive: true, mode: 0o700 }); } catch {}
                    atomicWriteFileSync(dstRes.targetPath, content, { encoding: "utf8", mode: 0o600, backup: true });
                    appendRuleHistorySnapshot({ scope: "profile", profileId: t, relPath: dstRes.relPath, content, reason: "copy", sourceLabel: srcLabel });
                }
                copiedTo.push(t);
            }
        }
    } else {
        const sharedRoot = ensureSharedVaultLayout();
        const catSub = ["skills", "plugins", "hooks"].includes(cleanCat) ? cleanCat : "skills";
        const itemName = srcBaseName;
        for (const t of targets) {
            if (t === "shared") {
                const cp = copyLogicalVaultItem(resolvedSrc.targetPath, sharedRoot, `${catSub}/${itemName}`, { redactSecrets: true });
                if (cp.ok) copiedTo.push("shared");
            } else {
                const gDir = resolveProfileGeminiDir(t);
                const cp1 = copyLogicalVaultItem(resolvedSrc.targetPath, gDir, `config/${catSub}/${itemName}`);
                copyLogicalVaultItem(resolvedSrc.targetPath, gDir, `${catSub}/${itemName}`);
                if (cp1.ok) copiedTo.push(t);
            }
        }
    }

    emitAccountsChanged("vault-copied");
    return { ok: true, copiedTo, restartHint: true };
}

function promoteVaultItemToShared({ profileId = "default", category = "skills", relPath = "" } = {}) {
    const res = copyVaultItemToProfiles({
        sourceScope: "profile",
        sourceProfileId: profileId,
        category,
        relPath,
        targetProfileIds: ["shared"],
    });
    if (res && res.ok) {
        try {
            const sr = syncVaultToProfiles();
            if (sr && Array.isArray(sr.syncedProfiles)) res.syncedProfiles = sr.syncedProfiles;
        } catch {}
    }
    return res;
}

function syncVaultToProfiles({ targetProfileIds = null, selection = null, force = false } = {}) {
    const sharedRoot = ensureSharedVaultLayout();
    const manifest = readVaultManifest();
    const accounts = loadAccounts();
    const targetSet = Array.isArray(targetProfileIds) && targetProfileIds.length > 0
        ? new Set(targetProfileIds.map((x) => sanitizeId(x, "")).filter(Boolean))
        : new Set(accounts.map((a) => a.id));

    const selSkills = Array.isArray(selection?.skills) ? selection.skills : null;
    const selPlugins = Array.isArray(selection?.plugins) ? selection.plugins : null;
    const selRules = Array.isArray(selection?.rules) ? selection.rules : null;
    const selHooks = Array.isArray(selection?.hooks) ? selection.hooks : null;

    const syncedProfiles = [];
    const skippedOverrideProfiles = [];
    const warnings = [];
    let totalRuleTokens = 0;

    const sharedSkills = scanVaultCategoryFiles(sharedRoot, "skills");
    const sharedPlugins = scanVaultCategoryFiles(sharedRoot, "plugins");
    const sharedRules = scanVaultCategoryFiles(sharedRoot, "rules");
    const sharedHooks = scanVaultCategoryFiles(sharedRoot, "hooks");

    beginRuleHistoryBatch();
    try {
    for (const acc of accounts) {
        if (!acc || !targetSet.has(acc.id)) continue;
        const profEntry = manifest.profiles[acc.id] || { override: false, enabledSkills: [], enabledPlugins: [], enabledRules: [], enabledHooks: [], lastSyncAt: 0 };
        if (profEntry.override && !force) {
            skippedOverrideProfiles.push(acc.id);
            continue;
        }
        const useSkills = selSkills !== null ? selSkills : sharedSkills.map((s) => s.relPath);
        const usePlugins = selPlugins !== null ? selPlugins : sharedPlugins.map((s) => s.relPath);
        const useRules = selRules !== null ? selRules : sharedRules.map((s) => s.relPath);
        const useHooks = selHooks !== null ? selHooks : sharedHooks.map((s) => s.relPath);

        const allowList = [...useSkills, ...usePlugins, ...useHooks].filter((r) => r && !isBlockedProfileClonePath(r));
        const targetGeminiDir = resolveProfileGeminiDir(acc.id);
        const gDirReal = ensureRealDirectorySafeSync(targetGeminiDir, 0o700);
        if (!gDirReal) continue;
        const cfgDirChk = assertNoSymlinksAlongPath(gDirReal, ["config"]);
        if (!cfgDirChk.ok) continue;
        const targetConfigDir = cfgDirChk.resolved;
        if (!ensureRealDirectorySafeSync(targetConfigDir, 0o700)) continue;

        if (allowList.length > 0) {
            copyProfilePresetFiles(sharedRoot, targetGeminiDir, { allowList });
            copyProfilePresetFiles(sharedRoot, targetConfigDir, { allowList });
        }

        // Write native skills.json and plugins.json manifests for profile
        const skillsManifestObj = {
            schema: "ave-maria-agy-skills-v1",
            syncedAt: Date.now(),
            skills: useSkills,
        };
        const pluginsManifestObj = {
            schema: "ave-maria-agy-plugins-v1",
            syncedAt: Date.now(),
            plugins: usePlugins,
        };
        const rootSkillsChk = assertNoSymlinksAlongPath(gDirReal, ["skills.json"]);
        const cfgSkillsChk = assertNoSymlinksAlongPath(gDirReal, ["config", "skills.json"]);
        const rootPluginsChk = assertNoSymlinksAlongPath(gDirReal, ["plugins.json"]);
        const cfgPluginsChk = assertNoSymlinksAlongPath(gDirReal, ["config", "plugins.json"]);
        if (rootSkillsChk.ok) atomicWriteJsonSync(rootSkillsChk.resolved, skillsManifestObj, { mode: 0o600, backup: true });
        if (cfgSkillsChk.ok) atomicWriteJsonSync(cfgSkillsChk.resolved, skillsManifestObj, { mode: 0o600, backup: true });
        if (rootPluginsChk.ok) atomicWriteJsonSync(rootPluginsChk.resolved, pluginsManifestObj, { mode: 0o600, backup: true });
        if (cfgPluginsChk.ok) atomicWriteJsonSync(cfgPluginsChk.resolved, pluginsManifestObj, { mode: 0o600, backup: true });

        // Sync GEMINI.md / AGENTS.md rules into <geminiDir>/config/ (and root GEMINI.md) with history snapshot & limit audit
        let profileRuleTokens = 0;
        for (const rRel of useRules) {
            if (isBlockedProfileClonePath(rRel)) continue;
            const srcPath = path.join(sharedRoot, ...rRel.replace(/\\/g, "/").split("/"));
            if (!fs.existsSync(srcPath) || !fs.statSync(srcPath).isFile()) continue;
            const text = fs.readFileSync(srcPath, "utf8");
            const audit = auditRuleContent(text);
            profileRuleTokens += audit.estTokens;
            if (audit.overByteLimit) {
                warnings.push({ type: "rule_byte_limit", profileId: acc.id, relPath: rRel, byteLength: audit.byteLength, maxBytes: RULE_MAX_BYTES });
            }
            const baseName = path.basename(rRel);
            const dstCfgChk = assertNoSymlinksAlongPath(gDirReal, ["config", baseName]);
            if (dstCfgChk.ok) {
                const dstConfigRule = dstCfgChk.resolved;
                ensureExistingDiskSnapshotBeforeChange({
                    scope: "profile",
                    profileId: acc.id,
                    relPath: `config/${baseName}`,
                    targetPath: dstConfigRule,
                    reason: "pre-overwrite",
                    sourceLabel: "shared-sync",
                });
                atomicWriteFileSync(dstConfigRule, text, { encoding: "utf8", mode: 0o600, backup: true });
                appendRuleHistorySnapshot({
                    scope: "profile",
                    profileId: acc.id,
                    relPath: `config/${baseName}`,
                    content: text,
                    reason: "sync",
                    sourceLabel: "shared-sync",
                });
            }
            if (baseName.toUpperCase() === "GEMINI.MD") {
                const dstRootChk = assertNoSymlinksAlongPath(gDirReal, [baseName]);
                if (dstRootChk.ok) {
                    const dstRootRule = dstRootChk.resolved;
                    ensureExistingDiskSnapshotBeforeChange({
                        scope: "profile",
                        profileId: acc.id,
                        relPath: baseName,
                        targetPath: dstRootRule,
                        reason: "pre-overwrite",
                        sourceLabel: "shared-sync",
                    });
                    atomicWriteFileSync(dstRootRule, text, { encoding: "utf8", mode: 0o600, backup: true });
                    appendRuleHistorySnapshot({
                        scope: "profile",
                        profileId: acc.id,
                        relPath: baseName,
                        content: text,
                        reason: "sync",
                        sourceLabel: "shared-sync",
                    });
                }
            }
        }
        if (profileRuleTokens > RULE_TOKEN_BUDGET) {
            warnings.push({ type: "rule_token_budget", profileId: acc.id, estTokens: profileRuleTokens, tokenBudget: RULE_TOKEN_BUDGET });
        }
        totalRuleTokens = Math.max(totalRuleTokens, profileRuleTokens);

        manifest.profiles[acc.id] = {
            ...profEntry,
            enabledSkills: useSkills,
            enabledPlugins: usePlugins,
            enabledRules: useRules,
            enabledHooks: useHooks,
            lastSyncAt: Date.now(),
        };
        syncedProfiles.push(acc.id);
    }
    } finally {
        flushRuleHistoryBatch();
    }

    writeVaultManifest(manifest);
    emitAccountsChanged("vault-synced");
    return {
        ok: true,
        syncedProfiles,
        skippedOverrideProfiles,
        warnings,
        maxProfileRuleTokens: totalRuleTokens,
        restartHint: true,
    };
}

function extractProjectFolderUri(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { folderUri: "", folderPath: "" };
    let folderUri = typeof raw.folderUri === "string" ? raw.folderUri.trim() : "";
    let folderPath = typeof raw.folderPath === "string" ? raw.folderPath.trim() : "";
    if (!folderUri && !folderPath && raw.projectResources && typeof raw.projectResources === "object" && !Array.isArray(raw.projectResources)) {
        const resArr = Array.isArray(raw.projectResources.resources) ? raw.projectResources.resources : [];
        for (const item of resArr) {
            if (!item || typeof item !== "object") continue;
            const candidates = [
                item.gitFolder?.folderUri,
                item.workspaceFolder?.folderUri,
                item.folder?.folderUri,
                item.folderUri,
                item.uri,
            ];
            for (const c of candidates) {
                if (typeof c === "string" && c.trim()) {
                    folderUri = c.trim();
                    break;
                }
            }
            if (folderUri) break;
        }
    }
    if (!folderUri && folderPath) {
        folderUri = "file:///" + path.resolve(folderPath).replace(/\\/g, "/").replace(/^\/+/, "");
    } else if (folderUri && !folderPath && /^file:\/\//i.test(folderUri)) {
        try {
            const u = new URL(folderUri);
            let p = decodeURIComponent(u.pathname || "");
            if (process.platform === "win32" && /^\/[A-Za-z]:/.test(p)) p = p.slice(1);
            folderPath = path.resolve(p);
        } catch {}
    }
    return { folderUri, folderPath };
}

function sanitizeProjectMetadataAllowlist(raw, fallbackId = "") {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const { folderUri, folderPath } = extractProjectFolderUri(raw);
    if (!folderUri && !folderPath) return null;
    const hasNativeResources = Boolean(raw.projectResources && typeof raw.projectResources === "object" && !Array.isArray(raw.projectResources));
    const resources = Array.isArray(raw.projectResources)
        ? raw.projectResources.map((r) => String(r || "").trim()).filter(Boolean).slice(0, 100)
        : (hasNativeResources ? stripProfileIdentityFields(raw.projectResources) : []);
    return {
        id: String(raw.id || fallbackId || crypto.createHash("sha1").update(folderUri).digest("hex").slice(0, 12)).trim().replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64),
        name: String(raw.name || (folderPath ? path.basename(folderPath) : folderUri)).trim().slice(0, 120),
        folderUri,
        projectResources: resources,
        isWorkspaceOnly: Boolean(raw.isWorkspaceOnly),
    };
}

async function scanAllProfilesProjects() {
    const accounts = loadAccounts();
    const byUri = new Map();
    const isoMod = getWinIso();
    for (const acc of accounts) {
        if (!acc || !acc.id) continue;
        const projDir = path.join(resolveProfileGeminiDir(acc.id), "config", "projects");
        if (!fs.existsSync(projDir)) continue;
        let files;
        try { files = fs.readdirSync(projDir); } catch { continue; }
        for (const f of files) {
            if (!f.toLowerCase().endsWith(".json")) continue;
            const fp = path.join(projDir, f);
            try {
                const fst = fs.lstatSync(fp);
                if (fst.isSymbolicLink() || !fst.isFile()) continue;
                const pSig = `${Math.trunc(Number(fst.mtimeMs) || 0)}:${Number(fst.size) || 0}`;
                const pCached = _projectJsonCache.get(fp);
                let parsed;
                if (pCached && pCached.sig === pSig) {
                    parsed = pCached.parsed;
                } else {
                    parsed = JSON.parse(fs.readFileSync(fp, "utf8"));
                    if (_projectJsonCache.size > 400) _projectJsonCache.clear();
                    _projectJsonCache.set(fp, { sig: pSig, parsed });
                }
                if (parsed && parsed.sidecar && !parsed.folderUri && !parsed.folderPath && !(Array.isArray(parsed.projectResources?.resources) && parsed.projectResources.resources.length)) {
                    continue;
                }
                const clean = sanitizeProjectMetadataAllowlist(parsed, path.basename(f, ".json"));
                if (!clean) continue;
                const key = clean.folderUri.toLowerCase();
                if (!byUri.has(key)) {
                    let folderPath = "";
                    if (/^file:\/\//i.test(clean.folderUri)) {
                        try {
                            const u = new URL(clean.folderUri);
                            let p = decodeURIComponent(u.pathname || "");
                            if (process.platform === "win32" && /^\/[A-Za-z]:/.test(p)) p = p.slice(1);
                            folderPath = path.resolve(p);
                        } catch {}
                    }
                    let hasAgentsMd = false;
                    let hasGeminiMd = false;
                    if (folderPath && fs.existsSync(folderPath)) {
                        try { hasAgentsMd = fs.existsSync(path.join(folderPath, "AGENTS.md")); } catch {}
                        try { hasGeminiMd = fs.existsSync(path.join(folderPath, "GEMINI.md")); } catch {}
                    }
                    byUri.set(key, {
                        ...clean,
                        folderPath,
                        hasAgentsMd,
                        hasGeminiMd,
                        profiles: [],
                        aclStatus: {},
                    });
                }
                const entry = byUri.get(key);
                if (!entry.profiles.includes(acc.id)) entry.profiles.push(acc.id);
            } catch {}
        }
    }

    const projects = [...byUri.values()];
    if (isoMod && typeof isoMod.checkWorkspaceAccess === "function") {
        const nowAclTs = Date.now();
        const aclTasks = [];
        for (const proj of projects) {
            if (!proj.folderPath || !fs.existsSync(proj.folderPath)) continue;
            for (const acc of accounts) {
                if (!acc.winUser || (acc.id === "default" && !isAccountIsolated(acc))) continue;
                const aclKey = `${acc.winUser}|${proj.folderPath}`;
                const cachedAcl = _projectAclCache.get(aclKey);
                if (cachedAcl && (nowAclTs - cachedAcl.ts) < PROJECT_ACL_CACHE_TTL_MS) {
                    proj.aclStatus[acc.id] = { ...cachedAcl.res };
                    continue;
                }
                aclTasks.push(async () => {
                    try {
                        const chk = await isoMod.checkWorkspaceAccess(acc.winUser, proj.folderPath);
                        const entry = { ok: Boolean(chk.ok && chk.hasAccess), winUser: acc.winUser, error: chk.error || "" };
                        if (_projectAclCache.size > 500) _projectAclCache.clear();
                        _projectAclCache.set(aclKey, { ts: Date.now(), res: entry });
                        proj.aclStatus[acc.id] = entry;
                    } catch {}
                });
            }
        }
        const concurrency = 6;
        let nextIdx = 0;
        const workerCount = Math.min(concurrency, aclTasks.length);
        await Promise.all(
            Array.from({ length: workerCount }, async () => {
                while (nextIdx < aclTasks.length) {
                    const idx = nextIdx++;
                    await aclTasks[idx]();
                }
            })
        );
    }
    return { ok: true, projects };
}

async function syncProjectsToProfiles({ folderUris = [], targetProfileIds = [], fixAcl = true } = {}) {
    const { projects } = await scanAllProfilesProjects();
    const targetAccs = loadAccounts().filter((a) => targetProfileIds.includes(a.id));
    const wantedUris = new Set((Array.isArray(folderUris) ? folderUris : []).map((u) => String(u || "").trim().toLowerCase()).filter(Boolean));
    const synced = [];
    const aclResults = [];

    for (const proj of projects) {
        if (wantedUris.size > 0 && !wantedUris.has(proj.folderUri.toLowerCase())) continue;
        const cleanMeta = sanitizeProjectMetadataAllowlist(proj, proj.id);
        if (!cleanMeta) continue;
        const isNativeRes = Boolean(cleanMeta.projectResources && !Array.isArray(cleanMeta.projectResources));
        const diskPayload = isNativeRes
            ? {
                id: cleanMeta.id,
                name: cleanMeta.name,
                projectResources: cleanMeta.projectResources,
                permissionGrants: { v2Migrated: true },
                settings: {},
                isWorkspaceOnly: cleanMeta.isWorkspaceOnly,
            }
            : cleanMeta;
        for (const acc of targetAccs) {
            const gDirReal = ensureRealDirectorySafeSync(resolveProfileGeminiDir(acc.id), 0o700);
            if (!gDirReal) continue;
            const projDirChk = assertNoSymlinksAlongPath(gDirReal, ["config", "projects"]);
            if (!projDirChk.ok || !ensureRealDirectorySafeSync(projDirChk.resolved, 0o700)) continue;
            const safeFile = `${cleanMeta.id || "proj"}.json`;
            const dstFileChk = assertNoSymlinksAlongPath(gDirReal, ["config", "projects", safeFile]);
            if (!dstFileChk.ok) continue;
            atomicWriteJsonSync(dstFileChk.resolved, diskPayload, { mode: 0o600, backup: true });
            synced.push({ profileId: acc.id, folderUri: cleanMeta.folderUri, id: cleanMeta.id });
            if (fixAcl && proj.folderPath && acc.winUser && (acc.id !== "default" || isAccountIsolated(acc))) {
                const acl = await grantFolderAccessForAccount(acc.id, proj.folderPath);
                aclResults.push({ profileId: acc.id, folderPath: proj.folderPath, ...acl });
            }
        }
    }

    emitAccountsChanged("vault-projects-synced");
    return { ok: true, synced, aclResults, restartHint: true };
}

function listVaultPresets() {
    const manifest = readVaultManifest();
    return Object.values(manifest.presets);
}

function saveVaultPreset(presetInput = {}) {
    const id = sanitizeId(presetInput.id || presetInput.name || `preset_${Date.now().toString(36)}`, "");
    if (!id) return { ok: false, error: "invalid_preset_id" };
    const manifest = readVaultManifest();
    manifest.presets[id] = {
        id,
        name: String(presetInput.name || id).trim().slice(0, 64) || id,
        description: String(presetInput.description || "").trim().slice(0, 200),
        skills: Array.isArray(presetInput.skills) ? presetInput.skills : [],
        plugins: Array.isArray(presetInput.plugins) ? presetInput.plugins : [],
        rules: Array.isArray(presetInput.rules) ? presetInput.rules : [],
        hooks: Array.isArray(presetInput.hooks) ? presetInput.hooks : [],
        projects: Array.isArray(presetInput.projects) ? presetInput.projects : [],
        updatedAt: Date.now(),
    };
    const saved = writeVaultManifest(manifest);
    emitAccountsChanged("vault-preset-saved");
    return { ok: true, preset: saved.presets[id], presets: Object.values(saved.presets) };
}

function deleteVaultPreset(presetId) {
    const id = sanitizeId(presetId, "");
    const manifest = readVaultManifest();
    if (!id || !manifest.presets[id]) return { ok: false, error: "preset_not_found" };
    delete manifest.presets[id];
    const saved = writeVaultManifest(manifest);
    emitAccountsChanged("vault-preset-deleted");
    return { ok: true, id, presets: Object.values(saved.presets) };
}

function applyVaultPresetToDir(presetId, targetGeminiDir) {
    const id = sanitizeId(presetId, "");
    const manifest = readVaultManifest();
    const preset = id ? manifest.presets[id] : null;
    if (!preset || !targetGeminiDir) return { ok: false, error: "preset_not_found" };
    const sharedRoot = ensureSharedVaultLayout();
    const allowList = [
        ...(preset.skills || []),
        ...(preset.plugins || []),
        ...(preset.hooks || []),
    ].filter((r) => r && !isBlockedProfileClonePath(r));
    if (allowList.length > 0) {
        copyProfilePresetFiles(sharedRoot, targetGeminiDir, { allowList });
    }
    try { fs.mkdirSync(path.join(targetGeminiDir, "config"), { recursive: true, mode: 0o700 }); } catch {}
    atomicWriteJsonSync(path.join(targetGeminiDir, "skills.json"), {
        schema: "ave-maria-agy-skills-v1",
        syncedAt: Date.now(),
        skills: preset.skills || [],
    }, { mode: 0o600, backup: true });
    atomicWriteJsonSync(path.join(targetGeminiDir, "plugins.json"), {
        schema: "ave-maria-agy-plugins-v1",
        syncedAt: Date.now(),
        plugins: preset.plugins || [],
    }, { mode: 0o600, backup: true });
    for (const rRel of (preset.rules || [])) {
        if (isBlockedProfileClonePath(rRel)) continue;
        const src = path.join(sharedRoot, ...String(rRel).replace(/\\/g, "/").split("/"));
        if (!fs.existsSync(src) || !fs.statSync(src).isFile()) continue;
        const dst = path.join(targetGeminiDir, "config", path.basename(rRel));
        atomicWriteFileSync(dst, fs.readFileSync(src, "utf8"), { encoding: "utf8", mode: 0o600, backup: true });
    }
    return { ok: true, presetId: id };
}

// ===== Local Disk Avatar Cache (P1 Perf M: SSRF + magic-bytes + 512KB + TTL 7d) =====

function getAvatarCacheDir() {
    const pm = getPathsMod();
    const base = pm && typeof pm.getSharedConfigDir === "function"
        ? pm.getSharedConfigDir()
        : path.join(getAppDataRoot(), "Antigravity");
    return path.join(base, "avatar_cache");
}

function detectAvatarImageMime(buf) {
    return strictDetectImageMime(buf, { minBytes: 4 }) || "";
}

function isAvatarIpBlocked(rawIp) {
    return isPrivateOrReservedIp(rawIp);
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
    const cleanHost = String(urlObj.hostname || "").replace(/^\[|\]$/g, "");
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
            servername: net.isIP(cleanHost) ? undefined : cleanHost,
            headers: {
                "User-Agent": "Antigravity-AvatarCache/1.0",
                "Accept": "image/avif,image/webp,image/png,image/jpeg,image/gif,*/*;q=0.5",
            },
            lookup: (_h, options, cb) => {
                if (typeof options === "function") {
                    options(null, pinnedAddress, pinnedFamily);
                    return;
                }
                if (options && options.all) {
                    cb(null, [{ address: pinnedAddress, family: pinnedFamily }]);
                    return;
                }
                cb(null, pinnedAddress, pinnedFamily);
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
    const pf = getProxyForwarding();
    const isHttpConnectProxy = (p) => Boolean(p && (p.protocol === "http" || p.protocol === "https") && p.host && Number(p.port) > 0);
    if (opts.proxy !== undefined) {
        if (!isHttpConnectProxy(opts.proxy)) return { proxy: null, allowDirectFallback: true };
        const explicitAllow = opts.allowDirectFallback !== undefined
            ? Boolean(opts.allowDirectFallback)
            : Boolean(opts.proxy.isLoopback);
        return { proxy: opts.proxy, allowDirectFallback: explicitAllow };
    }
    try {
        const envProxy = process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy || "";
        if (envProxy && typeof pf.parseProxyUrl === "function") {
            const parsed = pf.parseProxyUrl(envProxy, "env");
            if (isHttpConnectProxy(parsed)) return { proxy: parsed, allowDirectFallback: Boolean(parsed.isLoopback) };
        }
    } catch {}
    try {
        if (typeof pf.resolveExternalProxy === "function") {
            const p = await pf.resolveExternalProxy();
            if (isHttpConnectProxy(p)) return { proxy: p, allowDirectFallback: Boolean(p.isLoopback) };
        }
    } catch {}
    return { proxy: null, allowDirectFallback: true };
}

function requestHttpsViaHttpProxy(urlObj, proxy, opts = {}) {
    return requestHttpsBufferViaHttpProxy(urlObj, proxy, {
        maxBytes: Number.isFinite(Number(opts.maxBytes)) ? Number(opts.maxBytes) : AVATAR_CACHE_MAX_BYTES,
        timeoutMs: Number.isFinite(Number(opts.timeoutMs)) ? Number(opts.timeoutMs) : AVATAR_FETCH_TIMEOUT_MS,
        tooLargeError: "avatar_too_large",
        userAgent: "Antigravity-AvatarCache/1.0",
        accept: "image/avif,image/webp,image/png,image/jpeg,image/gif,*/*;q=0.5",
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
        atomicWriteFileSync(pathsObj.binPath, entry.buf, { mode: 0o600, ensureDir: false });
        atomicWriteJsonSync(pathsObj.metaPath, {
            url: String(entry.url || ""),
            mime: String(entry.mime || ""),
            fetchedAt: Number(entry.fetchedAt) || Date.now(),
            size: entry.buf.length,
        }, { mode: 0o600, ensureDir: false });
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

function invalidateAccountsCache() {
    _accountsCache = { file: "", mtimeMs: -1, size: -1, list: null };
}

const accountsStoreApi = {
    setDeps,
    invalidateAccountsCache,
    getTabSessionFile,
    sanitizeTabSessionState,
    readTabSessionState,
    saveTabSessionState,
    getActiveProfileId,
    loadAccounts,
    loadRawAccounts,
    getRawAccountById,
    getAccountById,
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
    renameAccountWithWinUser,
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
    requestHttpsBufferPinned,
    resolveAvatarFetchProxy,
    fetchSafeAvatarBytes,
    getCachedAvatar,
    writeCachedAvatarSync,
    deleteCachedAvatar,
    ensureAvatarCached,
    getAccountsMetaFile,
    readAccountsMeta,
    setIsolationDisclaimerAccepted,
    USAGE_STATS_SCHEMA,
    USAGE_RETENTION_DAYS,
    getUsageStatsFile,
    formatUtcDayKey,
    readUsageStatsSync,
    writeUsageStatsSync,
    recordUsageEvent,
    resetUsageStats,
    getUsageSummary,
    VAULT_MANIFEST_SCHEMA,
    RULE_MAX_BYTES,
    RULE_TOKEN_BUDGET,
    getSharedVaultDir,
    ensureSharedVaultLayout,
    getVaultManifestFile,
    resolveProfileGeminiDir,
    auditRuleContent,
    findHardcodedUserPaths,
    auditAndRedactConfigSecrets,
    readVaultManifest,
    writeVaultManifest,
    resolveVaultTargetStrict,
    scanVaultLogicalItems,
    getVaultTree,
    readVaultFile,
    saveVaultFile,
    setProfileVaultOverride,
    setVaultAutoApplyShared,
    listRuleHistory,
    getRulesHistoryFile,
    rollbackRuleHistory,
    appendRuleHistorySnapshot,
    promoteVaultItemToShared,
    copyVaultItemToProfiles,
    syncVaultToProfiles,
    extractProjectFolderUri,
    sanitizeProjectMetadataAllowlist,
    scanAllProfilesProjects,
    syncProjectsToProfiles,
    listVaultPresets,
    saveVaultPreset,
    deleteVaultPreset,
    applyVaultPresetToDir,
};

bootstrap.registerService("accountsStore", accountsStoreApi);

module.exports = accountsStoreApi;
