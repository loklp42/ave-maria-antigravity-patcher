"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const DEFAULT_RETRY_DELAYS_MS = [25, 50, 100, 150, 200];
const RETRYABLE_FS_ERRORS = new Set(["EPERM", "EBUSY", "EACCES"]);

let _tmpSeq = 0;

/**
 * Synchronous sleep backed by Atomics.wait with busy-wait fallback for restricted contexts.
 */
function sleepSyncMs(ms) {
    if (!(ms > 0)) return;
    try {
        if (typeof SharedArrayBuffer === "function" && typeof Atomics === "object" && typeof Atomics.wait === "function") {
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
            return;
        }
    } catch {}
    const end = Date.now() + ms;
    while (Date.now() < end) { /* fallback spin */ }
}

/**
 * Atomically rename `src` over `dst`, retrying transient Windows AV/indexer locks.
 */
function renameOverWithRetrySync(src, dst, retryDelaysMs = DEFAULT_RETRY_DELAYS_MS) {
    const delays = Array.isArray(retryDelaysMs) ? retryDelaysMs : DEFAULT_RETRY_DELAYS_MS;
    for (let i = 0; ; i++) {
        try {
            fs.renameSync(src, dst);
            return;
        } catch (err) {
            const code = err && err.code;
            if (!RETRYABLE_FS_ERRORS.has(code) || i >= delays.length) throw err;
            sleepSyncMs(delays[i]);
        }
    }
}

/**
 * Crash-safe atomic file write via temp file in the destination directory + optional `.bak` snapshot.
 */
function atomicWriteFileSync(dstPath, content, options = {}) {
    const opts = options && typeof options === "object" ? options : {};
    const mode = opts.mode !== undefined ? opts.mode : 0o600;
    const ensureDir = opts.ensureDir !== false;
    if (ensureDir) {
        try { fs.mkdirSync(path.dirname(dstPath), { recursive: true }); } catch {}
    }
    const suffix = `${process.pid}.${Date.now()}.${++_tmpSeq}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    const tmpPath = `${dstPath}.${suffix}`;
    const writeOpts = opts.encoding !== undefined ? { encoding: opts.encoding, mode } : { mode };
    fs.writeFileSync(tmpPath, content, writeOpts);
    try {
        if (opts.backup) {
            const bakPath = `${dstPath}.bak`;
            const bakTmp = `${dstPath}.bak.${suffix}`;
            try {
                if (fs.existsSync(dstPath)) {
                    fs.copyFileSync(dstPath, bakTmp);
                    try { fs.chmodSync(bakTmp, mode); } catch {}
                    renameOverWithRetrySync(bakTmp, bakPath, opts.retryDelaysMs);
                }
            } catch {
                try { if (fs.existsSync(bakTmp)) fs.unlinkSync(bakTmp); } catch {}
            }
        }
        renameOverWithRetrySync(tmpPath, dstPath, opts.retryDelaysMs);
    } finally {
        try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
    }
}

/**
 * Crash-safe atomic UTF-8 JSON write with 0o600 permissions by default.
 */
function atomicWriteJsonSync(dstPath, obj, options = {}) {
    const payload = JSON.stringify(obj, null, 2);
    atomicWriteFileSync(dstPath, payload, { encoding: "utf8", mode: 0o600, ...(options || {}) });
}

/**
 * Read JSON safely, returning `fallback` (and trying `${filePath}.bak` when `useBak` is enabled).
 */
function readJsonSafeSync(filePath, { fallback = null, useBak = false } = {}) {
    const candidates = useBak ? [filePath, `${filePath}.bak`] : [filePath];
    for (const fp of candidates) {
        try {
            if (!fp || !fs.existsSync(fp)) continue;
            return JSON.parse(fs.readFileSync(fp, "utf8"));
        } catch {}
    }
    return fallback;
}

module.exports = {
    DEFAULT_RETRY_DELAYS_MS,
    RETRYABLE_FS_ERRORS,
    sleepSyncMs,
    renameOverWithRetrySync,
    atomicWriteFileSync,
    atomicWriteJsonSync,
    readJsonSafeSync,
};
