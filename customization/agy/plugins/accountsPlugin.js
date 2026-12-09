"use strict";

const fs = require("fs");
const path = require("path");
const { readJsonBody, sendJson } = require("../core/netSecurity");
const { atomicWriteFileSync } = require("../core/storage");
const bootstrap = require("../core/bootstrap");
const pluginHost = require("../core/pluginHost");
const accountsStore = require("../services/accountsStore");
const tabManager = require("../services/tabManager");
const mediaScanner = require("../services/mediaScanner");
const { renderTabBarHtml, renderPickerHtml, renderSplashHtml } = require("../shell/shellRenderer");
const { registerSharedExtrasSurface } = require("./extrasPlugin");

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_PNG_BYTES = 4 * 1024 * 1024;

let electronDialog = null;
let electronShell = null;
try {
    const el = require("electron");
    electronDialog = el.dialog || null;
    electronShell = el.shell || null;
} catch {}

function runAsyncRoute(res, fn) {
    try {
        Promise.resolve(fn()).catch((err) => {
            console.error("[AccountsPlugin] Async route error:", err?.message || err);
            sendJson(res, 500, { ok: false, error: "internal_error", message: String(err?.message || err) });
        });
    } catch (err) {
        console.error("[AccountsPlugin] Route error:", err?.message || err);
        sendJson(res, 500, { ok: false, error: "internal_error", message: String(err?.message || err) });
    }
}

function resolveTabBoundProfile(authCtx) {
    if (authCtx?.authRole === "tab" && typeof authCtx.authProfile === "string" && authCtx.authProfile.trim()) {
        return authCtx.authProfile.trim();
    }
    return "";
}

async function readJsonBodyStrict(req, res, maxBytes = 200000) {
    const parsed = await readJsonBody(req, maxBytes);
    if (!parsed || !parsed.ok) {
        const errCode = parsed?.error === "bad_json" ? "invalid_json" : (parsed?.error || "invalid_json");
        sendJson(res, parsed?.status || 400, { ok: false, error: errCode });
        return null;
    }
    return parsed.data;
}

function getShellDeps() {
    const readExtras = bootstrap.getService("readExtrasConfigSync");
    const wp = bootstrap.getService("wallpaperPlugin");
    return {
        readAppearanceConfig: mediaScanner.readAppearanceConfig,
        readExtrasConfigSync: typeof readExtras === "function" ? readExtras : () => ({}),
        getAccountsSnapshot: accountsStore.getAccountsSnapshot,
        isMediaEnabled: () => pluginHost.isPluginEnabled("media"),
        scanWallpapers: () => mediaScanner.scanWallpapers(false),
        scanCustomFonts: () => mediaScanner.scanCustomFonts(),
        selectActiveWallpaperItem: typeof wp?.selectActiveWallpaperItem === "function" ? wp.selectActiveWallpaperItem : undefined,
        resolveStreamMediaSource: typeof wp?.resolveStreamMediaSource === "function" ? wp.resolveStreamMediaSource : undefined,
        getExistingVideoPosterPath: typeof wp?.getExistingVideoPosterPath === "function" ? wp.getExistingVideoPosterPath : undefined,
        ensureVideoPosterBuild: typeof wp?.ensureVideoPosterBuild === "function" ? wp.ensureVideoPosterBuild : undefined,
        getCachedWallpaperMetrics: typeof wp?.getCachedWallpaperMetrics === "function" ? wp.getCachedWallpaperMetrics : undefined,
        getFxEpochs: typeof wp?.getFxEpochs === "function" ? wp.getFxEpochs : undefined,
        getMediaStatus: () => {
            try {
                const mp = bootstrap.getService("mediaPlugin");
                return mp?.getLastStatus?.() || mp?.mediaDaemon?.lastStatus || null;
            } catch {
                return null;
            }
        },
    };
}

function registerAccountAndTabRoutes(ctx, deps = {}) {
    const getTm = typeof deps.getTabManager === "function"
        ? deps.getTabManager
        : () => bootstrap.getService("tabManager") || tabManager;
    const getAcc = () => (typeof deps.getAccounts === "function" ? deps.getAccounts() : null) || bootstrap.getService("accountsStore") || accountsStore;

    ctx.registerExactRoute("/shell/tabbar", ({ res, serverPort }) => {
        res.writeHead(200, {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
            "Content-Security-Policy": bootstrap.buildShellCspHeader(serverPort),
        });
        res.end(renderTabBarHtml(serverPort, bootstrap.getShellServerToken(), getShellDeps()));
        return true;
    });

    ctx.registerExactRoute("/shell/picker", ({ res, serverPort }) => {
        res.writeHead(200, {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
            "Content-Security-Policy": bootstrap.buildShellCspHeader(serverPort),
        });
        res.end(renderPickerHtml(serverPort, bootstrap.getShellServerToken(), getShellDeps()));
        return true;
    });

    ctx.registerExactRoute("/shell/splash", ({ reqUrl, res, serverPort }) => {
        const origin = serverPort > 0 ? `http://127.0.0.1:${serverPort}` : "'self'";
        const splashCsp = [
            `default-src 'none'`,
            `script-src 'none'`,
            `style-src 'unsafe-inline'`,
            `img-src 'self' ${origin} data:`,
            `object-src 'none'`,
            `base-uri 'none'`,
            `frame-ancestors 'none'`,
        ].join("; ");
        res.writeHead(200, {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
            "Content-Security-Policy": splashCsp,
        });
        const qW = Number(reqUrl?.searchParams?.get?.("w"));
        const qH = Number(reqUrl?.searchParams?.get?.("h"));
        const splashDeps = (Number.isFinite(qW) && qW >= 320 && Number.isFinite(qH) && qH >= 240)
            ? { ...getShellDeps(), viewportW: qW, viewportH: qH }
            : getShellDeps();
        res.end(renderSplashHtml(serverPort, bootstrap.getShellServerToken(), splashDeps));
        return true;
    });

    ctx.registerPrefixRoute("/accounts/avatar/", ({ reqUrl, req, res }) => {
        if (req.method !== "GET") return false;
        const accMod = getAcc();
        let rawId = "";
        try {
            rawId = decodeURIComponent(reqUrl.pathname.slice("/accounts/avatar/".length) || "");
        } catch {
            sendJson(res, 400, { ok: false, error: "invalid_account_id" });
            return true;
        }
        const normId = accMod.normalizeRequestedId(rawId);
        if (!normId || rawId.includes("/") || rawId.includes("\\") || rawId.includes("..")) {
            sendJson(res, 400, { ok: false, error: "invalid_account_id" });
            return true;
        }
        runAsyncRoute(res, async () => {
            const acc = accMod.getRawAccountById?.(normId) ?? accMod.getAccountById(normId);
            const expectedUrl = acc?.avatar || "";
            let cached = accMod.getCachedAvatar(normId, { expectedUrl: expectedUrl || undefined });
            if (!cached || !cached.fresh) {
                if (expectedUrl) {
                    const refreshed = await accMod.ensureAvatarCached(normId, expectedUrl);
                    if (refreshed && refreshed.ok && Buffer.isBuffer(refreshed.buf)) {
                        cached = refreshed;
                    }
                }
            }
            if (!cached || !Buffer.isBuffer(cached.buf) || !cached.buf.length) {
                if (!res.headersSent) {
                    res.writeHead(404, {
                        "X-Content-Type-Options": "nosniff",
                        "Cache-Control": "no-store",
                    });
                    res.end();
                }
                return;
            }
            if (!res.headersSent) {
                res.writeHead(200, {
                    "Content-Type": cached.mime || "image/png",
                    "Content-Length": String(cached.buf.length),
                    "X-Content-Type-Options": "nosniff",
                    "Content-Security-Policy": "default-src 'none'; sandbox",
                    "Cache-Control": "private, max-age=3600",
                });
                res.end(cached.buf);
            }
        });
        return true;
    });

    ctx.registerExactRoute("/accounts/list", ({ res }) => {
        sendJson(res, 200, getAcc().getAccountsSnapshot());
        return true;
    });

    ctx.registerExactRoute("/accounts/open-picker", ({ req, res }) => {
        if (req.method !== "POST") return false;
        const tm = getTm();
        Promise.resolve(typeof tm?.showPickerSmooth === "function" ? tm.showPickerSmooth() : tm?.showPicker?.())
            .catch(() => {})
            .finally(() => sendJson(res, 200, { ok: true }));
        return true;
    });

    ctx.registerExactRoute("/accounts/sync-current", ({ req, res, authCtx }) => {
        if (req.method !== "POST") return false;
        const accMod = getAcc();
        runAsyncRoute(res, async () => {
            const body = await readJsonBodyStrict(req, res);
            if (!body) return;
            const requestedId = (typeof body.accountId === "string" && body.accountId.trim()) ? body.accountId.trim() : "";
            const boundProfile = (authCtx?.authRole === "tab" && typeof authCtx.authProfile === "string" && authCtx.authProfile.trim())
                ? authCtx.authProfile.trim()
                : "";
            if (boundProfile && requestedId && requestedId !== boundProfile) {
                sendJson(res, 403, { ok: false, error: "forbidden_profile_binding" });
                return;
            }
            const targetId = boundProfile || requestedId || accMod.getActiveProfileId();
            const syncRes = accMod.syncCurrentAccount(targetId, body);
            sendJson(res, 200, { ok: true, ...accMod.getAccountsSnapshot(Array.isArray(syncRes) ? syncRes : null) });
        });
        return true;
    });

    ctx.registerExactRoute("/accounts/add", ({ req, res }) => {
        if (req.method !== "POST") return false;
        const accMod = getAcc();
        runAsyncRoute(res, async () => {
            const body = await readJsonBodyStrict(req, res);
            if (!body) return;
            const vaultPresetId = typeof body.presetId === "string" ? body.presetId.trim() : "";
            const result = await accMod.addAccount(body.label || body.name || "", !!body.openInNewWindow, {
                vaultPresetId,
            });
            sendJson(res, result.ok ? 200 : 500, result);
        });
        return true;
    });

    ctx.registerExactRoute("/accounts/repair-isolation", ({ req, res }) => {
        if (req.method !== "POST") return false;
        const accMod = getAcc();
        runAsyncRoute(res, async () => {
            const body = await readJsonBodyStrict(req, res);
            if (!body) return;
            const accountId = typeof body.id === "string" ? body.id.trim() : "";
            if (!accountId) {
                sendJson(res, 400, { ok: false, error: "missing_account_id" });
                return;
            }
            const result = await accMod.repairAccountIsolation(accountId);
            sendJson(res, result.ok ? 200 : 500, result);
        });
        return true;
    });

    ctx.registerExactRoute("/accounts/default-isolation", ({ req, res }) => {
        if (req.method !== "POST") return false;
        const accMod = getAcc();
        runAsyncRoute(res, async () => {
            const body = await readJsonBodyStrict(req, res);
            if (!body) return;
            if (typeof body.enabled !== "boolean") {
                sendJson(res, 400, { ok: false, error: "invalid_enabled" });
                return;
            }
            const result = await accMod.setDefaultAccountIsolation(body.enabled, {
                purgeData: body.purgeData !== false,
            });
            sendJson(res, result.ok ? 200 : 500, result);
        });
        return true;
    });

    ctx.registerExactRoute("/accounts/grant-folder", ({ req, res }) => {
        if (req.method !== "POST") return false;
        const accMod = getAcc();
        runAsyncRoute(res, async () => {
            const body = await readJsonBodyStrict(req, res);
            if (!body) return;
            const accountId = typeof body.id === "string" ? body.id.trim() : "";
            if (!accountId) {
                sendJson(res, 400, { ok: false, error: "invalid_account_id" });
                return;
            }
            const accSnap = accMod.getAccountsSnapshot();
            const targetAcc = accSnap && Array.isArray(accSnap.accounts)
                ? accSnap.accounts.find((a) => a.id === accountId)
                : null;
            if (!targetAcc) {
                sendJson(res, 404, { ok: false, error: "account_not_found" });
                return;
            }
            if (accountId === "default" && (!targetAcc.isolated || !targetAcc.winUser)) {
                sendJson(res, 400, { ok: false, error: "default_not_isolated" });
                return;
            }
            const dlgMod = (() => { try { return require("electron")?.dialog || electronDialog; } catch { return electronDialog; } })();
            if (!dlgMod || typeof dlgMod.showOpenDialog !== "function") {
                sendJson(res, 501, { ok: false, error: "dialog_unavailable" });
                return;
            }
            const owner = getTm()?.getMainWindow?.() || undefined;
            const dlgOpts = {
                properties: ["openDirectory"],
                title: "Select project folder to grant account access",
            };
            const pickedRes = owner
                ? await dlgMod.showOpenDialog(owner, dlgOpts)
                : await dlgMod.showOpenDialog(dlgOpts);
            if (pickedRes.canceled || !pickedRes.filePaths?.length) {
                sendJson(res, 200, { ok: false, canceled: true });
                return;
            }
            const folder = pickedRes.filePaths[0];
            const grantRes = await accMod.grantFolderAccessForAccount(accountId, folder);
            sendJson(res, grantRes.ok ? 200 : 500, { ...grantRes, folder });
        });
        return true;
    });

    ctx.registerExactRoute("/accounts/rename", ({ req, res }) => {
        if (req.method !== "POST") return false;
        const accMod = getAcc();
        runAsyncRoute(res, async () => {
            const body = await readJsonBodyStrict(req, res);
            if (!body) return;
            const accountId = typeof body.id === "string" ? body.id.trim() : "";
            if (!accountId) {
                sendJson(res, 400, { ok: false, error: "missing_account_id" });
                return;
            }
            const label = body.label || body.name || "";
            const result = body.renameWinUser && typeof accMod.renameAccountWithWinUser === "function"
                ? await accMod.renameAccountWithWinUser(accountId, label, { renameWinUser: true })
                : accMod.renameAccount(accountId, label);
            sendJson(res, result.ok ? 200 : 400, result);
        });
        return true;
    });

    ctx.registerExactRoute("/accounts/stop-server", ({ req, res }) => {
        if (req.method !== "POST") return false;
        const accMod = getAcc();
        runAsyncRoute(res, async () => {
            const body = await readJsonBodyStrict(req, res);
            if (!body) return;
            const accountId = typeof body.id === "string" ? body.id.trim() : "";
            if (!accountId) {
                sendJson(res, 400, { ok: false, error: "missing_account_id" });
                return;
            }
            const result = await accMod.stopAccountServer(accountId, true);
            sendJson(res, result.ok ? 200 : 400, result);
        });
        return true;
    });

    ctx.registerExactRoute("/accounts/delete", ({ req, res }) => {
        if (req.method !== "POST") return false;
        const accMod = getAcc();
        runAsyncRoute(res, async () => {
            const body = await readJsonBodyStrict(req, res);
            if (!body) return;
            const accountId = typeof body.id === "string" ? body.id.trim() : "";
            if (!accountId) {
                sendJson(res, 400, { ok: false, error: "missing_account_id" });
                return;
            }
            const result = await accMod.deleteAccount(accountId, accMod.getActiveProfileId(), body.purgeData !== false);
            sendJson(res, result.ok ? 200 : 400, result);
        });
        return true;
    });

    ctx.registerExactRoute("/accounts/switch", ({ req, res }) => {
        if (req.method !== "POST") return false;
        const accMod = getAcc();
        runAsyncRoute(res, async () => {
            const body = await readJsonBodyStrict(req, res);
            if (!body) return;
            const accountId = typeof body.id === "string" ? body.id.trim() : "";
            if (!accountId) {
                sendJson(res, 400, { ok: false, error: "missing_account_id" });
                return;
            }
            const result = await accMod.switchAccount(accountId, accMod.getActiveProfileId(), !!body.openInNewWindow);
            sendJson(res, result.ok ? 200 : 500, result);
        });
        return true;
    });

    ctx.registerExactRoute("/tabs/open", ({ req, res }) => {
        if (req.method !== "POST") return false;
        const tm = getTm();
        const accMod = getAcc();
        runAsyncRoute(res, async () => {
            const body = await readJsonBodyStrict(req, res);
            if (!body) return;
            const accountId = typeof body.id === "string" ? body.id.trim() : "";
            if (!accountId) {
                sendJson(res, 400, { ok: false, error: "missing_account_id" });
                return;
            }
            if (!tm || !tm.hasMainWindow?.()) {
                const fallback = await accMod.switchAccount(accountId, accMod.getActiveProfileId(), false);
                sendJson(res, fallback.ok ? 200 : 500, fallback);
                return;
            }
            const resObj = await tm.openOrActivateAccount(accountId);
            sendJson(res, resObj.ok ? 200 : 500, resObj);
        });
        return true;
    });

    ctx.registerExactRoute("/tabs/close", ({ req, res }) => {
        if (req.method !== "POST") return false;
        const tm = getTm();
        runAsyncRoute(res, async () => {
            const body = await readJsonBodyStrict(req, res);
            if (!body) return;
            const accountId = typeof body.id === "string" ? body.id.trim() : "";
            if (!accountId) {
                sendJson(res, 400, { ok: false, error: "missing_account_id" });
                return;
            }
            if (!tm || !tm.hasMainWindow?.()) {
                sendJson(res, 400, { ok: false, error: "no_tab_window" });
                return;
            }
            const opts = typeof body.stopServer === "boolean" ? { stopServer: body.stopServer } : {};
            const resObj = await tm.closeAccountTab(accountId, opts);
            sendJson(res, resObj.ok ? 200 : 400, resObj);
        });
        return true;
    });

    ctx.registerExactRoute("/tabs/show-picker", ({ req, res }) => {
        if (req.method !== "POST") return false;
        const tm = getTm();
        Promise.resolve(typeof tm?.showPickerSmooth === "function" ? tm.showPickerSmooth() : tm?.showPicker?.())
            .then((ok) => sendJson(res, ok ? 200 : 400, { ok: Boolean(ok) }))
            .catch(() => sendJson(res, 400, { ok: false }));
        return true;
    });

    ctx.registerExactRoute("/tabs/bar-height", ({ req, res }) => {
        if (req.method !== "POST") return false;
        const tm = getTm();
        runAsyncRoute(res, async () => {
            const body = await readJsonBodyStrict(req, res);
            if (!body) return;
            const h = tm?.setTabBarHeight?.(body.height) || 40;
            sendJson(res, 200, { ok: true, height: h });
        });
        return true;
    });

    ctx.registerExactRoute("/tabs/parallax", ({ req, res }) => {
        if (req.method !== "POST") return false;
        const tm = getTm();
        runAsyncRoute(res, async () => {
            const body = await readJsonBodyStrict(req, res, 4096);
            if (!body) return;
            const ok = Boolean(tm?.forwardTabBarParallaxNorm?.(body.nx, body.ny));
            sendJson(res, 200, { ok });
        });
        return true;
    });

    ctx.registerExactRoute("/accounts/isolation-disclaimer", ({ req, res }) => {
        const accMod = getAcc();
        if (req.method === "GET") {
            sendJson(res, 200, { ok: true, ...accMod.readAccountsMeta() });
            return true;
        }
        if (req.method !== "POST") {
            sendJson(res, 405, { ok: false, error: "method_not_allowed" });
            return true;
        }
        runAsyncRoute(res, async () => {
            const body = await readJsonBodyStrict(req, res, 16384);
            if (!body) return;
            const next = accMod.setIsolationDisclaimerAccepted(body.accepted !== false);
            sendJson(res, 200, { ok: true, ...next });
        });
        return true;
    });

    ctx.registerExactRoute("/stats/summary", ({ reqUrl, req, res }) => {
        if (req.method !== "GET") {
            sendJson(res, 405, { ok: false, error: "method_not_allowed" });
            return true;
        }
        const rawDays = Number(reqUrl?.searchParams?.get("days") || 7);
        const days = Number.isFinite(rawDays) ? Math.max(1, Math.min(90, Math.round(rawDays))) : 7;
        sendJson(res, 200, getAcc().getUsageSummary({ days }));
        return true;
    });

    ctx.registerExactRoute("/stats/report", ({ req, res, authCtx }) => {
        if (req.method !== "POST") {
            sendJson(res, 405, { ok: false, error: "method_not_allowed" });
            return true;
        }
        const accMod = getAcc();
        runAsyncRoute(res, async () => {
            const body = await readJsonBodyStrict(req, res, 32768);
            if (!body) return;
            const boundProfile = (authCtx?.authRole === "tab" && typeof authCtx.authProfile === "string" && authCtx.authProfile.trim())
                ? authCtx.authProfile.trim()
                : "";
            const reqId = typeof body.accountId === "string" ? body.accountId.trim() : "";
            if (boundProfile && reqId && reqId !== boundProfile) {
                sendJson(res, 403, { ok: false, error: "forbidden_profile_binding" });
                return;
            }
            const targetProfile = boundProfile || reqId || accMod.getActiveProfileId() || "default";
            accMod.recordUsageEvent({
                accountId: targetProfile,
                activeMs: body.activeMs,
                prompts: body.prompts,
                model: body.model,
            });
            sendJson(res, 200, { ok: true, profile: targetProfile });
        });
        return true;
    });

    ctx.registerExactRoute("/stats/reset", ({ req, res }) => {
        if (req.method !== "POST") {
            sendJson(res, 405, { ok: false, error: "method_not_allowed" });
            return true;
        }
        getAcc().resetUsageStats();
        sendJson(res, 200, { ok: true });
        return true;
    });

    ctx.registerExactRoute("/stats/export-png", ({ req, res }) => {
        if (req.method !== "POST") {
            sendJson(res, 405, { ok: false, error: "method_not_allowed" });
            return true;
        }
        runAsyncRoute(res, async () => {
            const body = await readJsonBodyStrict(req, res, 6 * 1024 * 1024);
            if (!body) return;
            const rawB64 = String(body.pngBase64 || "").trim().replace(/^data:image\/png;base64,/i, "");
            if (!rawB64 || !/^[A-Za-z0-9+/=]+$/.test(rawB64)) {
                sendJson(res, 400, { ok: false, error: "invalid_png" });
                return;
            }
            const pngBuf = Buffer.from(rawB64, "base64");
            if (pngBuf.length < PNG_MAGIC.length || pngBuf.length > MAX_PNG_BYTES || !pngBuf.subarray(0, 8).equals(PNG_MAGIC)) {
                sendJson(res, 400, { ok: false, error: "invalid_png" });
                return;
            }
            const dateStr = new Date().toISOString().slice(0, 10);
            const defaultName = `ave-maria-weekly-summary-${dateStr}.png`;
            const baseDir = mediaScanner.getUserConfigDir();
            if (!electronDialog || typeof electronDialog.showSaveDialog !== "function") {
                const dst = path.resolve(baseDir, defaultName);
                atomicWriteFileSync(dst, pngBuf, { mode: 0o600, ensureDir: false });
                sendJson(res, 200, { ok: true, path: dst, fileName: defaultName, fallback: true });
                return;
            }
            const pick = await electronDialog.showSaveDialog({
                title: "Экспорт итогов недели (PNG)",
                defaultPath: path.join(baseDir, defaultName),
                filters: [{ name: "PNG Image", extensions: ["png"] }],
            });
            if (!pick || pick.canceled || !pick.filePath) {
                sendJson(res, 200, { ok: false, canceled: true });
                return;
            }
            const dst = path.resolve(pick.filePath);
            atomicWriteFileSync(dst, pngBuf, { mode: 0o600, ensureDir: false });
            sendJson(res, 200, { ok: true, path: dst, fileName: path.basename(dst) });
        });
        return true;
    });

    ctx.registerExactRoute("/tabs/tooltip", ({ req, res }) => {
        if (req.method !== "POST") {
            sendJson(res, 405, { ok: false, error: "method_not_allowed" });
            return true;
        }
        runAsyncRoute(res, async () => {
            const body = await readJsonBodyStrict(req, res, 16384);
            if (!body) return;
            const show = Boolean(body.show);
            const text = show && typeof body.text === "string" ? body.text.trim().slice(0, 320) : "";
            const rawX = Number(body.anchorCenterX);
            const anchorCenterX = Number.isFinite(rawX) ? Math.max(0, Math.min(8192, Math.round(rawX))) : 0;
            ctx.broadcastSse("tab-tooltip", {
                show: Boolean(show && text),
                text,
                anchorCenterX,
            });
            sendJson(res, 200, { ok: true });
        });
        return true;
    });

    // ===== Shared Vault, GEMINI.md Rules, Projects & Presets Hub (Wave 3) =====

    ctx.registerExactRoute("/vault/tree", ({ reqUrl, req, res }) => {
        if (req.method !== "GET") {
            sendJson(res, 405, { ok: false, error: "method_not_allowed" });
            return true;
        }
        const accMod = getAcc();
        const reqProf = String(reqUrl?.searchParams?.get("profileId") || "").trim();
        const tree = accMod.getVaultTree({
            profileId: reqProf || "default",
            includeAllProfiles: true,
        });
        const accounts = (accMod.loadAccounts ? accMod.loadAccounts() : []).map((a) => ({
            id: a.id,
            customLabel: a.customLabel || "",
            displayName: a.displayName || "",
            email: a.email || "",
            winUser: a.winUser || "",
        }));
        sendJson(res, 200, { ...tree, accounts });
        return true;
    });

    ctx.registerExactRoute("/vault/file", ({ reqUrl, req, res, authCtx, authRole }) => {
        if (req.method !== "GET") {
            sendJson(res, 405, { ok: false, error: "method_not_allowed" });
            return true;
        }
        const accMod = getAcc();
        const scope = String(reqUrl?.searchParams?.get("scope") || "shared").trim().toLowerCase();
        const reqProf = String(reqUrl?.searchParams?.get("profileId") || "").trim();
        const projectRoot = String(reqUrl?.searchParams?.get("projectRoot") || "").trim();
        const relPath = String(reqUrl?.searchParams?.get("relPath") || "").trim();
        const boundProfile = resolveTabBoundProfile(authCtx);
        const targetProf = scope === "profile" ? (reqProf || boundProfile || "default") : "default";
        if (scope === "profile" && boundProfile && targetProf !== boundProfile) {
            sendJson(res, 403, { ok: false, error: "forbidden_profile_binding" });
            return true;
        }
        const result = accMod.readVaultFile({
            scope,
            profileId: targetProf,
            projectRoot,
            relPath,
            requireRegisteredProject: authRole !== "shell",
        });
        sendJson(res, result.ok ? 200 : (result.status || 400), result);
        return true;
    });

    ctx.registerExactRoute("/vault/save", ({ req, res, authCtx, authRole }) => {
        if (req.method !== "POST") {
            sendJson(res, 405, { ok: false, error: "method_not_allowed" });
            return true;
        }
        const accMod = getAcc();
        runAsyncRoute(res, async () => {
            const body = await readJsonBodyStrict(req, res, 768 * 1024);
            if (!body) return;
            const scope = String(body.scope || "shared").trim().toLowerCase();
            const reqProf = typeof body.profileId === "string" ? body.profileId.trim() : "";
            const boundProfile = resolveTabBoundProfile(authCtx);
            const targetProf = scope === "profile" ? (reqProf || boundProfile || "default") : "default";
            if (scope === "profile" && boundProfile && targetProf !== boundProfile) {
                sendJson(res, 403, { ok: false, error: "forbidden_profile_binding" });
                return;
            }
            const relPath = typeof body.relPath === "string" ? body.relPath.trim() : "";
            const lowRel = relPath.toLowerCase();
            if (authRole !== "shell" && (lowRel.endsWith("mcp_config.json") || lowRel.endsWith("hooks.json"))) {
                sendJson(res, 403, { ok: false, error: "readonly_config_from_tab" });
                return;
            }
            const result = accMod.saveVaultFile({
                scope,
                profileId: targetProf,
                projectRoot: typeof body.projectRoot === "string" ? body.projectRoot.trim() : "",
                relPath,
                content: body.content,
                requireRegisteredProject: authRole !== "shell",
            });
            sendJson(res, result.ok ? 200 : (result.status || 400), result);
        });
        return true;
    });

    ctx.registerExactRoute("/vault/history", ({ reqUrl, req, res, authCtx, authRole }) => {
        if (req.method !== "GET") {
            sendJson(res, 405, { ok: false, error: "method_not_allowed" });
            return true;
        }
        const accMod = getAcc();
        const scope = String(reqUrl?.searchParams?.get("scope") || "shared").trim().toLowerCase();
        const reqProf = String(reqUrl?.searchParams?.get("profileId") || "").trim();
        const projectRoot = String(reqUrl?.searchParams?.get("projectRoot") || "").trim();
        const relPath = String(reqUrl?.searchParams?.get("relPath") || "").trim();
        const boundProfile = resolveTabBoundProfile(authCtx);
        const targetProf = reqProf || boundProfile || "default";
        if (scope === "profile" && boundProfile && targetProf !== boundProfile) {
            sendJson(res, 403, { ok: false, error: "forbidden_profile_binding" });
            return true;
        }
        const result = accMod.listRuleHistory({
            scope,
            profileId: targetProf,
            projectRoot,
            relPath,
            requireRegisteredProject: authRole !== "shell",
        });
        sendJson(res, result.ok ? 200 : (result.status || 400), result);
        return true;
    });

    ctx.registerExactRoute("/vault/rollback", ({ req, res, authCtx, authRole }) => {
        if (req.method !== "POST") {
            sendJson(res, 405, { ok: false, error: "method_not_allowed" });
            return true;
        }
        const accMod = getAcc();
        runAsyncRoute(res, async () => {
            const body = await readJsonBodyStrict(req, res, 32768);
            if (!body) return;
            const scope = typeof body.scope === "string" ? body.scope.trim().toLowerCase() : "shared";
            const reqProf = typeof body.profileId === "string" ? body.profileId.trim() : "";
            const boundProfile = resolveTabBoundProfile(authCtx);
            const targetProf = reqProf || boundProfile || "default";
            if (scope === "profile" && boundProfile && targetProf !== boundProfile) {
                sendJson(res, 403, { ok: false, error: "forbidden_profile_binding" });
                return;
            }
            const result = accMod.rollbackRuleHistory({
                scope,
                profileId: targetProf,
                projectRoot: typeof body.projectRoot === "string" ? body.projectRoot : "",
                relPath: typeof body.relPath === "string" ? body.relPath : "",
                versionId: typeof body.versionId === "string" ? body.versionId : "",
                requireRegisteredProject: authRole !== "shell",
            });
            sendJson(res, result.ok ? 200 : (result.status || 400), result);
        });
        return true;
    });

    ctx.registerExactRoute("/vault/copy", ({ req, res, authCtx, authRole }) => {
        if (req.method !== "POST") {
            sendJson(res, 405, { ok: false, error: "method_not_allowed" });
            return true;
        }
        const accMod = getAcc();
        runAsyncRoute(res, async () => {
            const body = await readJsonBodyStrict(req, res, 65536);
            if (!body) return;
            const boundProfile = resolveTabBoundProfile(authCtx);
            const srcScope = typeof body.sourceScope === "string" ? body.sourceScope.trim().toLowerCase() : "shared";
            const srcProf = typeof body.sourceProfileId === "string" ? body.sourceProfileId.trim() : "";
            const targetIds = Array.isArray(body.targetProfileIds) ? body.targetProfileIds.map((x) => String(x || "").trim()).filter(Boolean) : [];
            if (boundProfile) {
                if (srcScope === "profile" && srcProf && srcProf !== boundProfile) {
                    sendJson(res, 403, { ok: false, error: "forbidden_profile_binding" });
                    return;
                }
                if (targetIds.some((id) => id !== boundProfile)) {
                    sendJson(res, 403, { ok: false, error: "forbidden_profile_binding" });
                    return;
                }
            }
            const result = accMod.copyVaultItemToProfiles({
                sourceScope: srcScope,
                sourceProfileId: srcProf || boundProfile || "default",
                sourceProjectRoot: typeof body.sourceProjectRoot === "string" ? body.sourceProjectRoot : "",
                category: typeof body.category === "string" ? body.category : "rules",
                relPath: typeof body.relPath === "string" ? body.relPath : "",
                targetProfileIds: targetIds,
                targetRelPath: typeof body.targetRelPath === "string" ? body.targetRelPath : "",
                requireRegisteredProject: authRole !== "shell",
            });
            sendJson(res, result.ok ? 200 : (result.status || 400), result);
        });
        return true;
    });

    ctx.registerExactRoute("/vault/promote", ({ req, res, authCtx }) => {
        if (req.method !== "POST") {
            sendJson(res, 405, { ok: false, error: "method_not_allowed" });
            return true;
        }
        const accMod = getAcc();
        runAsyncRoute(res, async () => {
            const body = await readJsonBodyStrict(req, res, 32768);
            if (!body) return;
            const boundProfile = resolveTabBoundProfile(authCtx);
            const reqProf = typeof body.profileId === "string" ? body.profileId.trim() : "";
            if (boundProfile && reqProf && reqProf !== boundProfile) {
                sendJson(res, 403, { ok: false, error: "forbidden_profile_binding" });
                return;
            }
            const result = accMod.promoteVaultItemToShared({
                profileId: reqProf || boundProfile || "default",
                category: typeof body.category === "string" ? body.category : "skills",
                relPath: typeof body.relPath === "string" ? body.relPath : "",
            });
            sendJson(res, result.ok ? 200 : (result.status || 400), result);
        });
        return true;
    });

    ctx.registerExactRoute("/vault/auto-apply", ({ req, res }) => {
        if (req.method !== "POST") {
            sendJson(res, 405, { ok: false, error: "method_not_allowed" });
            return true;
        }
        const accMod = getAcc();
        runAsyncRoute(res, async () => {
            const body = await readJsonBodyStrict(req, res, 8192);
            if (!body) return;
            const result = accMod.setVaultAutoApplyShared(Boolean(body.enabled));
            sendJson(res, result.ok ? 200 : 400, result);
        });
        return true;
    });

    ctx.registerExactRoute("/vault/profile-rename", ({ req, res, authRole, authProfile }) => {
        if (req.method !== "POST") {
            sendJson(res, 405, { ok: false, error: "method_not_allowed" });
            return true;
        }
        const accMod = getAcc();
        runAsyncRoute(res, async () => {
            const body = await readJsonBodyStrict(req, res, 16384);
            if (!body) return;
            const accountId = typeof body.id === "string" ? body.id.trim() : "";
            if (!accountId) {
                sendJson(res, 400, { ok: false, error: "missing_account_id" });
                return;
            }
            const wantWinRename = Boolean(body.renameWinUser);
            if (wantWinRename && authRole !== "shell") {
                sendJson(res, 403, { ok: false, error: "shell_token_required" });
                return;
            }
            if (authRole === "tab" && authProfile && accountId !== authProfile) {
                sendJson(res, 403, { ok: false, error: "forbidden_profile_binding" });
                return;
            }
            const label = typeof body.label === "string" ? body.label : "";
            const result = typeof accMod.renameAccountWithWinUser === "function"
                ? await accMod.renameAccountWithWinUser(accountId, label, { renameWinUser: wantWinRename })
                : accMod.renameAccount(accountId, label);
            sendJson(res, result.ok ? 200 : 400, result);
        });
        return true;
    });

    ctx.registerExactRoute("/vault/override", ({ req, res, authCtx }) => {
        if (req.method !== "POST") {
            sendJson(res, 405, { ok: false, error: "method_not_allowed" });
            return true;
        }
        const accMod = getAcc();
        runAsyncRoute(res, async () => {
            const body = await readJsonBodyStrict(req, res, 16384);
            if (!body) return;
            const reqProf = typeof body.profileId === "string" ? body.profileId.trim() : "";
            const boundProfile = resolveTabBoundProfile(authCtx);
            if (boundProfile && reqProf && reqProf !== boundProfile) {
                sendJson(res, 403, { ok: false, error: "forbidden_profile_binding" });
                return;
            }
            const resObj = accMod.setProfileVaultOverride(reqProf || boundProfile || "default", Boolean(body.override));
            sendJson(res, resObj.ok ? 200 : 400, resObj);
        });
        return true;
    });

    ctx.registerExactRoute("/vault/sync", ({ req, res, authCtx }) => {
        if (req.method !== "POST") {
            sendJson(res, 405, { ok: false, error: "method_not_allowed" });
            return true;
        }
        const accMod = getAcc();
        runAsyncRoute(res, async () => {
            const body = await readJsonBodyStrict(req, res, 131072);
            if (!body) return;
            const boundProfile = resolveTabBoundProfile(authCtx);
            let targetIds = body.targetProfileIds;
            if (boundProfile) {
                const reqIds = Array.isArray(targetIds) ? targetIds.map((x) => String(x || "").trim()).filter(Boolean) : [];
                if (reqIds.length === 0 || reqIds.some((id) => id !== boundProfile)) {
                    sendJson(res, 403, { ok: false, error: "forbidden_profile_binding" });
                    return;
                }
                targetIds = [boundProfile];
            }
            const resObj = accMod.syncVaultToProfiles({
                targetProfileIds: targetIds,
                selection: body.selection,
                force: Boolean(body.force),
            });
            sendJson(res, resObj.ok ? 200 : 400, resObj);
        });
        return true;
    });

    ctx.registerExactRoute("/vault/projects", ({ req, res }) => {
        if (req.method !== "GET") {
            sendJson(res, 405, { ok: false, error: "method_not_allowed" });
            return true;
        }
        const accMod = getAcc();
        runAsyncRoute(res, async () => {
            const resObj = await accMod.scanAllProfilesProjects();
            sendJson(res, 200, resObj);
        });
        return true;
    });

    ctx.registerExactRoute("/vault/projects/sync", ({ req, res, authCtx, authRole }) => {
        if (req.method !== "POST") {
            sendJson(res, 405, { ok: false, error: "method_not_allowed" });
            return true;
        }
        const accMod = getAcc();
        runAsyncRoute(res, async () => {
            const body = await readJsonBodyStrict(req, res, 131072);
            if (!body) return;
            const boundProfile = resolveTabBoundProfile(authCtx);
            let targetIds = body.targetProfileIds;
            if (boundProfile) {
                const reqIds = Array.isArray(targetIds) ? targetIds.map((x) => String(x || "").trim()).filter(Boolean) : [];
                if (reqIds.length === 0 || reqIds.some((id) => id !== boundProfile)) {
                    sendJson(res, 403, { ok: false, error: "forbidden_profile_binding" });
                    return;
                }
                targetIds = [boundProfile];
            }
            const resObj = await accMod.syncProjectsToProfiles({
                folderUris: body.folderUris,
                targetProfileIds: targetIds,
                fixAcl: authRole === "shell" && body.fixAcl !== false,
            });
            sendJson(res, 200, resObj);
        });
        return true;
    });

    ctx.registerExactRoute("/vault/acl/check", ({ req, res }) => {
        if (req.method !== "POST") {
            sendJson(res, 405, { ok: false, error: "method_not_allowed" });
            return true;
        }
        const accMod = getAcc();
        runAsyncRoute(res, async () => {
            const body = await readJsonBodyStrict(req, res, 32768);
            if (!body) return;
            const folderPath = typeof body.folderPath === "string" ? body.folderPath.trim() : "";
            const profileId = typeof body.profileId === "string" ? body.profileId.trim() : "";
            const acc = accMod.getRawAccountById?.(profileId) ?? accMod.getAccountById(profileId);
            if (!acc) {
                sendJson(res, 404, { ok: false, error: "profile_not_found" });
                return;
            }
            const winIso = bootstrap.getService("winIsolation");
            if (!winIso || typeof winIso.checkWorkspaceAccess !== "function" || !acc.winUser) {
                sendJson(res, 200, { ok: true, hasAccess: true, skipped: true });
                return;
            }
            const resObj = await winIso.checkWorkspaceAccess(acc.winUser, folderPath);
            sendJson(res, 200, resObj);
        });
        return true;
    });

    ctx.registerExactRoute("/vault/acl/fix", ({ req, res }) => {
        if (req.method !== "POST") {
            sendJson(res, 405, { ok: false, error: "method_not_allowed" });
            return true;
        }
        const accMod = getAcc();
        runAsyncRoute(res, async () => {
            const body = await readJsonBodyStrict(req, res, 32768);
            if (!body) return;
            const profileId = typeof body.profileId === "string" ? body.profileId.trim() : "";
            const folderPath = typeof body.folderPath === "string" ? body.folderPath.trim() : "";
            if (!profileId || !folderPath) {
                sendJson(res, 400, { ok: false, error: "missing_params" });
                return;
            }
            const resObj = await accMod.grantFolderAccessForAccount(profileId, folderPath);
            sendJson(res, resObj.ok ? 200 : 400, resObj);
        });
        return true;
    });

    ctx.registerExactRoute("/vault/presets", ({ req, res }) => {
        if (req.method !== "GET") {
            sendJson(res, 405, { ok: false, error: "method_not_allowed" });
            return true;
        }
        sendJson(res, 200, { ok: true, presets: getAcc().listVaultPresets() });
        return true;
    });

    ctx.registerExactRoute("/vault/presets/save", ({ req, res }) => {
        if (req.method !== "POST") {
            sendJson(res, 405, { ok: false, error: "method_not_allowed" });
            return true;
        }
        const accMod = getAcc();
        runAsyncRoute(res, async () => {
            const body = await readJsonBodyStrict(req, res, 65536);
            if (!body) return;
            const resObj = accMod.saveVaultPreset(body);
            sendJson(res, resObj.ok ? 200 : 400, resObj);
        });
        return true;
    });

    ctx.registerExactRoute("/vault/presets/delete", ({ req, res }) => {
        if (req.method !== "POST") {
            sendJson(res, 405, { ok: false, error: "method_not_allowed" });
            return true;
        }
        const accMod = getAcc();
        runAsyncRoute(res, async () => {
            const body = await readJsonBodyStrict(req, res, 16384);
            if (!body) return;
            const resObj = accMod.deleteVaultPreset(body.id);
            sendJson(res, resObj.ok ? 200 : 404, resObj);
        });
        return true;
    });

    ctx.registerExactRoute("/vault/open-hub", ({ req, res }) => {
        if (req.method !== "POST") {
            sendJson(res, 405, { ok: false, error: "method_not_allowed" });
            return true;
        }
        runAsyncRoute(res, async () => {
            const body = await readJsonBodyStrict(req, res, 8192);
            if (!body) return;
            const rawTab = typeof body.tab === "string" ? body.tab.trim().toLowerCase() : "skills";
            const tab = ["skills", "rules", "projects"].includes(rawTab) ? rawTab : "skills";
            try { getTm()?.showPicker?.(); } catch {}
            ctx.broadcastSse("vault-open-hub", { tab });
            sendJson(res, 200, { ok: true, tab });
        });
        return true;
    });

    ctx.registerExactRoute("/vault/open-folder", ({ req, res }) => {
        if (req.method !== "POST") {
            sendJson(res, 405, { ok: false, error: "method_not_allowed" });
            return true;
        }
        const accMod = getAcc();
        const dir = accMod.ensureSharedVaultLayout();
        try { electronShell?.openPath?.(dir); } catch {}
        sendJson(res, 200, { ok: true, dir });
        return true;
    });
}

const accountsPlugin = {
    name: "accounts",
    init(ctx) {
        ctx.registerService("accountsPlugin", { accountsStore, tabManager });
        const unsubAccounts = accountsStore.onAccountsChanged((snapshot, reason) => {
            if (reason === "usage-stats" || reason === "usage-stats-reset") {
                ctx.broadcastSse("usage-stats", { reason });
                return;
            }
            ctx.broadcastSse("accounts", snapshot);
        });
        ctx.addCleanup(unsubAccounts);
        registerAccountAndTabRoutes(ctx);
        registerSharedExtrasSurface(ctx, 21);
    },
    dispose() {},
};

module.exports = {
    ...accountsPlugin,
    registerAccountAndTabRoutes,
};
