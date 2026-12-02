"use strict";

const fs = require("fs");
const path = require("path");
const { resolveSharedConfigDir, statSignatureSync } = require("../core/paths");
const { atomicWriteJsonSync, readJsonSafeSync } = require("./storage");

const MODULES_STATE_FILENAME = "agy_modules_state.json";

const DEFAULT_MODULE_STATE = Object.freeze({
    wallpaper: true,
    media: true,
    context: true,
    i18n: true,
    accounts: true,
});

const KNOWN_PLUGIN_NAMES = Object.freeze(Object.keys(DEFAULT_MODULE_STATE));

let _stateOverride = null;
let _moduleStateCache = { path: "", sig: "", value: null };
const _registeredPlugins = new Map(); // name -> { plugin, active, ctx, cleanups }

function invalidateModuleStateCache() {
    _moduleStateCache = { path: "", sig: "", value: null };
}

function getModuleStatePath(opts = {}) {
    if (opts.filePath) return path.resolve(String(opts.filePath));
    const baseDir = opts.sharedDir ? path.resolve(String(opts.sharedDir)) : resolveSharedConfigDir();
    return path.join(baseDir, MODULES_STATE_FILENAME);
}

function normalizeModuleState(raw) {
    const src = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    const resolveBool = (camelKey, snakeKey, fallback) => {
        if (typeof src[camelKey] === "boolean") return src[camelKey];
        if (snakeKey && typeof src[snakeKey] === "boolean") return src[snakeKey];
        return fallback;
    };
    return {
        wallpaper: resolveBool("wallpaper", "", DEFAULT_MODULE_STATE.wallpaper),
        media: resolveBool("media", "", DEFAULT_MODULE_STATE.media),
        context: resolveBool("context", "", DEFAULT_MODULE_STATE.context),
        i18n: resolveBool("i18n", "", DEFAULT_MODULE_STATE.i18n),
        accounts: resolveBool("accounts", "", DEFAULT_MODULE_STATE.accounts),
    };
}

function loadModuleState(opts = {}) {
    if (_stateOverride && !opts.ignoreOverride && !opts.filePath) {
        return { ..._stateOverride };
    }
    const fp = getModuleStatePath(opts);
    const sig = statSignatureSync(fp);
    if (_moduleStateCache.path === fp && _moduleStateCache.sig === sig && _moduleStateCache.value) {
        return { ..._moduleStateCache.value };
    }
    const parsed = sig ? readJsonSafeSync(fp, { fallback: null }) : null;
    const normalized = normalizeModuleState(parsed);
    _moduleStateCache = { path: fp, sig, value: normalized };
    return { ...normalized };
}

function saveModuleState(patch, opts = {}) {
    const current = loadModuleState({ ...opts, ignoreOverride: true });
    const next = normalizeModuleState({ ...current, ...(patch && typeof patch === "object" ? patch : {}) });
    const fp = getModuleStatePath(opts);
    fs.mkdirSync(path.dirname(fp), { recursive: true });
    atomicWriteJsonSync(fp, next, { mode: 0o600, ensureDir: false });
    _moduleStateCache = { path: fp, sig: statSignatureSync(fp), value: next };
    return { ...next };
}

function setModuleStateOverride(patchOrNull) {
    if (patchOrNull === null) {
        _stateOverride = null;
        return;
    }
    const base = normalizeModuleState(patchOrNull);
    if (patchOrNull && typeof patchOrNull === "object" && !Array.isArray(patchOrNull)) {
        for (const [k, v] of Object.entries(patchOrNull)) {
            const key = String(k || "").trim();
            if (key && typeof v === "boolean" && !Object.prototype.hasOwnProperty.call(base, key)) {
                base[key] = v;
            }
        }
    }
    _stateOverride = base;
}

function isPluginEnabled(name, opts = {}) {
    const state = loadModuleState(opts);
    const key = String(name || "").trim();
    if (!key) return false;
    if (Object.prototype.hasOwnProperty.call(state, key)) {
        return Boolean(state[key]);
    }
    return true;
}

function registerPlugin(pluginDef) {
    if (!pluginDef || typeof pluginDef.name !== "string" || typeof pluginDef.init !== "function") {
        throw new Error("Invalid plugin definition: name and init() are required");
    }
    const name = pluginDef.name.trim();
    if (!name) throw new Error("Plugin name cannot be empty");
    const prev = _registeredPlugins.get(name);
    if (prev && prev.active) {
        disposeSinglePluginEntry(name, prev);
    }
    _registeredPlugins.set(name, {
        plugin: pluginDef,
        active: false,
        ctx: null,
        cleanups: [],
    });
    return name;
}

function createPluginContext(pluginName, bootstrap, cleanups, moduleState, serviceNames) {
    return {
        pluginName,
        bootstrap,
        moduleState: { ...moduleState },
        isPluginEnabled: (otherName) => Boolean(moduleState[otherName] ?? isPluginEnabled(otherName)),
        registerService: (serviceName, impl) => {
            const key = String(serviceName || "").trim();
            if (key && serviceNames) {
                if (impl === undefined || impl === null) serviceNames.delete(key);
                else serviceNames.add(key);
            }
            bootstrap?.registerService?.(serviceName, impl);
        },
        getService: (serviceName) => bootstrap?.getService?.(serviceName),
        registerExactRoute: (routePath, handler) => {
            if (!bootstrap || typeof bootstrap.registerExactRoute !== "function") return;
            bootstrap.registerExactRoute(routePath, handler, pluginName);
        },
        registerPrefixRoute: (prefix, handler) => {
            if (!bootstrap || typeof bootstrap.registerPrefixRoute !== "function") return;
            bootstrap.registerPrefixRoute(prefix, handler, pluginName);
        },
        registerInjector: (opts) => {
            if (!bootstrap || typeof bootstrap.registerInjector !== "function") return;
            bootstrap.registerInjector({ ...(opts || {}), pluginName });
        },
        on: (eventName, listener) => {
            if (!bootstrap || typeof bootstrap.on !== "function") return () => {};
            const unsub = bootstrap.on(eventName, listener);
            cleanups.push(unsub);
            return unsub;
        },
        emit: (eventName, payload) => {
            bootstrap?.emit?.(eventName, payload);
        },
        broadcastSse: (eventName, payload) => {
            bootstrap?.broadcastSseEvent?.(eventName, payload);
        },
        addCleanup: (fn) => {
            if (typeof fn === "function") cleanups.push(fn);
        },
    };
}

function disposeSinglePluginEntry(name, entry, bootstrap = null) {
    if (!entry) return;
    if (entry.active && typeof entry.plugin.dispose === "function") {
        try {
            entry.plugin.dispose(entry.ctx);
        } catch (err) {
            console.warn(`[PluginHost] Failed disposing plugin [${name}]:`, err?.message || err);
        }
    }
    for (let i = entry.cleanups.length - 1; i >= 0; i--) {
        try { entry.cleanups[i](); } catch {}
    }
    entry.cleanups.length = 0;
    const bs = bootstrap || entry.ctx?.bootstrap;
    if (entry.serviceNames && bs && typeof bs.registerService === "function") {
        for (const svcName of entry.serviceNames) {
            try { bs.registerService(svcName, null); } catch {}
        }
        entry.serviceNames.clear();
    }
    bs?.unregisterPluginRoutes?.(name);
    bs?.unregisterPluginInjectors?.(name);
    entry.active = false;
    entry.ctx = null;
}

function initEnabledPlugins(bootstrap, opts = {}) {
    const state = loadModuleState(opts);
    const initialized = [];
    const skipped = [];
    for (const [name, entry] of _registeredPlugins.entries()) {
        const enabled = Object.prototype.hasOwnProperty.call(state, name) ? Boolean(state[name]) : true;
        if (!enabled) {
            if (entry.active) {
                disposeSinglePluginEntry(name, entry, bootstrap);
            }
            skipped.push(name);
            continue;
        }
        if (entry.active && !opts.forceReinit) {
            initialized.push(name);
            continue;
        }
        if (entry.active) {
            disposeSinglePluginEntry(name, entry, bootstrap);
        }
        const cleanups = [];
        const serviceNames = new Set();
        const ctx = createPluginContext(name, bootstrap, cleanups, state, serviceNames);
        entry.ctx = ctx;
        entry.cleanups = cleanups;
        entry.serviceNames = serviceNames;
        entry.active = true;
        try {
            entry.plugin.init(ctx);
            initialized.push(name);
        } catch (err) {
            console.error(`[PluginHost] Failed initializing plugin [${name}]:`, err?.message || err);
            disposeSinglePluginEntry(name, entry, bootstrap);
            skipped.push(name);
        }
    }
    return { state, initialized, skipped };
}

function disposeAllPlugins(bootstrap = null) {
    const names = [..._registeredPlugins.keys()].reverse();
    for (const name of names) {
        const entry = _registeredPlugins.get(name);
        if (entry) {
            disposeSinglePluginEntry(name, entry, bootstrap);
        }
    }
}

function unregisterPlugin(name, bootstrap = null) {
    const key = String(name || "").trim();
    const entry = _registeredPlugins.get(key);
    if (entry) {
        disposeSinglePluginEntry(key, entry, bootstrap);
        _registeredPlugins.delete(key);
    }
}

function resetPluginHost(bootstrap = null) {
    disposeAllPlugins(bootstrap);
    _registeredPlugins.clear();
    _stateOverride = null;
    invalidateModuleStateCache();
}

function getRegisteredPluginNames() {
    return [..._registeredPlugins.keys()];
}

function getActivePluginNames() {
    const out = [];
    for (const [name, entry] of _registeredPlugins.entries()) {
        if (entry.active) out.push(name);
    }
    return out;
}

function isPluginActive(name) {
    return Boolean(_registeredPlugins.get(String(name || ""))?.active);
}

module.exports = {
    MODULES_STATE_FILENAME,
    DEFAULT_MODULE_STATE,
    KNOWN_PLUGIN_NAMES,
    getModuleStatePath,
    normalizeModuleState,
    loadModuleState,
    saveModuleState,
    invalidateModuleStateCache,
    setModuleStateOverride,
    isPluginEnabled,
    registerPlugin,
    unregisterPlugin,
    initEnabledPlugins,
    disposeAllPlugins,
    resetPluginHost,
    getRegisteredPluginNames,
    getActivePluginNames,
    isPluginActive,
};
