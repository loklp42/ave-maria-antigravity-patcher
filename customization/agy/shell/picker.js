let snapshot = { activeId: "", viewMode: "picker", openTabOrder: [], accounts: [] };
let videosList = [];
let currentVideoId = "";
let editingId = null;
let confirmDelId = null;
let confirmDefaultIso = false;
let deferredAccountsRender = false;
let busyId = null;
let isVisible = typeof __boot !== "undefined" && typeof __boot.initialVisible === "boolean" ? __boot.initialVisible : true;
if (typeof document !== "undefined" && document.documentElement) {
    if (isVisible) document.documentElement.removeAttribute?.("data-agy-tab-hidden");
    else document.documentElement.setAttribute?.("data-agy-tab-hidden", "1");
}
let deferredPickerVideoSrc = "";
let deferredPickerImgSrc = "";
let pickerVideoDetachTimer = null;
let pickerDetachedVideoTime = 0;
let pickerActiveBakedFilter = null;
let pickerVideoEpochMs = Number.isFinite(Number(__boot.videoEpochMs)) ? Number(__boot.videoEpochMs) : Date.now();
let pickerLastNx = (__boot.initialParallax && Number.isFinite(Number(__boot.initialParallax.nx)))
    ? Math.max(-1, Math.min(1, Number(__boot.initialParallax.nx)))
    : 0;
let pickerLastNy = (__boot.initialParallax && Number.isFinite(Number(__boot.initialParallax.ny)))
    ? Math.max(-1, Math.min(1, Number(__boot.initialParallax.ny)))
    : 0;

function capturePickerVideoPoster(videoEl) {
    if (!videoEl || typeof document === "undefined" || typeof document.createElement !== "function") return "";
    const vw = Number(videoEl.videoWidth) || 0;
    const vh = Number(videoEl.videoHeight) || 0;
    if (vw <= 0 || vh <= 0 || Number(videoEl.readyState || 0) < 2) return "";
    try {
        const scale = Math.min(1, 960 / vw);
        const cw = Math.max(64, Math.round(vw * scale));
        const ch = Math.max(36, Math.round(vh * scale));
        const c = document.createElement("canvas");
        c.width = cw;
        c.height = ch;
        const cctx = typeof c.getContext === "function" ? c.getContext("2d") : null;
        if (!cctx || typeof cctx.drawImage !== "function" || typeof c.toDataURL !== "function") return "";
        cctx.drawImage(videoEl, 0, 0, cw, ch);
        const url = c.toDataURL("image/jpeg", 0.82);
        return typeof url === "string" && url.startsWith("data:image/") ? url : "";
    } catch {
        return "";
    }
}

function resolvePickerSyncedVideoTime(durationSec, fallbackTime = 0) {
    const dur = Number(durationSec);
    if (!Number.isFinite(dur) || dur <= 0.5) return Math.max(0, Number(fallbackTime) || 0);
    const rate = Math.max(0.25, Math.min(2, Number(themeState.playbackRate) || 1));
    const elapsedSec = Math.max(0, (Date.now() - pickerVideoEpochMs) / 1000) * rate;
    return elapsedSec % dur;
}

function clearPickerVideoDetachTimer() {
    if (pickerVideoDetachTimer) {
        clearTimeout(pickerVideoDetachTimer);
        pickerVideoDetachTimer = null;
    }
}

function scheduleHiddenPickerVideoDetach() {
    clearPickerVideoDetachTimer();
    if (typeof setTimeout !== "function") return;
    if (isVisible && !document.hidden) return;
    const activeVidSrc = bgVideo ? (bgVideo.getAttribute?.("src") || bgVideo.src || "") : "";
    const activeImgSrc = bgImg ? (bgImg.getAttribute?.("src") || bgImg.src || "") : "";
    if (!activeVidSrc && !activeImgSrc) return;
    pickerVideoDetachTimer = setTimeout(() => {
        pickerVideoDetachTimer = null;
        if (isVisible && !document.hidden) return;
        if (bgVideo) {
            const curSrc = bgVideo.getAttribute?.("src") || bgVideo.src || "";
            if (curSrc) {
                const ct = Number(bgVideo.currentTime);
                pickerDetachedVideoTime = Number.isFinite(ct) && ct > 0 ? ct : 0;
                deferredPickerVideoSrc = curSrc;
                try {
                    const framePoster = capturePickerVideoPoster(bgVideo);
                    if (framePoster) {
                        bgVideo.setAttribute?.("poster", framePoster);
                    } else {
                        const matchItem = currentVideoId ? videosList.find((v) => v && v.id === currentVideoId) : null;
                        if (matchItem && matchItem.hasPoster && Number.isInteger(matchItem.index)) {
                            bgVideo.setAttribute?.("poster", withToken(BASE_URL + "/poster/" + matchItem.index));
                        }
                    }
                } catch {}
                try {
                    bgVideo.pause();
                    bgVideo.removeAttribute?.("src");
                    bgVideo.load?.();
                } catch {}
            }
        }
        // Keep static bgImg attached on hidden Picker (0% GPU/CPU when hidden, prevents black flash on returning to Picker)
    }, 3500);
}
let statsOpen = false;
let statsDays = 7;
let statsSummary = null;
let statsLoading = false;
let statsConfirmReset = false;
let statsRefreshTimer = null;
let pendingAddLabel = null;
let isoModalMode = null; // "confirm" | "info" | null
let _usageStatsSeq = 0;
let _vaultRuleLoadSeq = 0;
let _vaultHistorySeq = 0;

function maskVaultWinUser(winUser) {
    const wu = String(winUser || "");
    if (!wu) return "";
    if (wu.startsWith("AgyAcc_")) return "AgyAcc_***";
    if (typeof maskDisplayNameString === "function") return maskDisplayNameString(wu);
    return wu.length > 3 ? wu.slice(0, 3) + "***" : "***";
}

function renderVaultWinUserHtml(winUser, prefix = "", suffix = "") {
    const wu = String(winUser || "");
    if (!wu) return "";
    if (themeState.privacyMode) {
        if (themeState.privacyHideStyle === "mask") {
            return `${esc(prefix)}Windows: ${esc(maskVaultWinUser(wu))}${esc(suffix)}`;
        }
        return `${esc(prefix)}Windows: <span class="vault-priv">${esc(wu)}</span>${esc(suffix)}`;
    }
    return `${esc(prefix)}Windows: ${esc(wu)}${esc(suffix)}`;
}

const vaultHubState = {
    open: false,
    tab: "skills",
    ctxMode: "shared", // "shared" | "profile"
    ctxProfileId: "default",
    tree: null,
    projects: [],
    ruleScope: "shared",
    ruleProfileId: "default",
    ruleProjectRoot: "",
    ruleRelPath: "rules/GEMINI.md",
    ruleContent: "",
    fileNotice: "",
    fileNoticeHtml: "",
    historyOpen: false,
    historyVersions: [],
    historyPreviewId: "",
    copyBoxOpen: false,
    copySource: null,
    copyTargets: {},
    projTargets: {},
    renameOpen: false,
    renameVal: "",
    renameWinChk: true,
    msg: "",
    msgErr: false,
};

const bgVideo = document.getElementById("bg-video");
const bgImg = document.getElementById("bg-img");
const bgShader = document.getElementById("bg-shader");
const banner = document.getElementById("banner");
const bannerText = document.getElementById("banner-text");

let shellShaderEngine = null;
let lastShellShaderKey = "";
let shellAudioBass = 0;
let shellAudioEnergy = 0;
let shellMouseX = 0.5;
let shellMouseY = 0.5;

function resolvePickerBgMode() {
    if (themeState.bgMode === "shader" || themeState.bgMode === "solid" || themeState.bgMode === "wallpaper") {
        return themeState.bgMode;
    }
    return themeState.wallpaperEnabled === false ? "solid" : "wallpaper";
}

function getShellShaderCode() {
    if (themeState.shaderPresetId === "custom" && typeof themeState.shaderCustomCode === "string" && themeState.shaderCustomCode.trim()) {
        return themeState.shaderCustomCode;
    }
    if (typeof getShaderPresetById === "function") {
        const p = getShaderPresetById(themeState.shaderPresetId);
        if (p && p.code) return p.code;
    }
    return "";
}

function isPickerPlaybackFocused() {
    if (!themeState.pauseVideoOnBlur) return true;
    return !(typeof window !== "undefined" && window.__agyHostFocusSync && window.__agyHostWindowFocused === false) &&
        document.documentElement?.dataset?.agyWindowBlurred !== "1";
}

function syncPickerShader() {
    const mode = resolvePickerBgMode();
    if (!bgShader || typeof createWebglShaderEngine !== "function") return;
    if (mode !== "shader") {
        bgShader.style.display = "none";
        if (shellShaderEngine) shellShaderEngine.setActive(false);
        return;
    }
    bgShader.style.display = "block";
    if (!shellShaderEngine) {
        shellShaderEngine = createWebglShaderEngine(bgShader, {});
    }
    const code = getShellShaderCode();
    const key = (themeState.shaderPresetId || "") + "|" + code.length + "|" + code.slice(0, 64);
    if (code && (key !== lastShellShaderKey || !shellShaderEngine.hasProgram)) {
        const res = shellShaderEngine.compile(code);
        if (res && res.ok) lastShellShaderKey = key;
    }
    const isLight = (document.documentElement?.dataset?.agySurface || "dark") === "light";
    const tintStr = document.documentElement?.style?.getPropertyValue("--agy-tint-rgb") || themeState.tintRgb || "12, 14, 20";
    const accStr = document.documentElement?.style?.getPropertyValue("--agy-accent-rgb") || themeState.accentRgb || "96, 165, 250";
    const tintArr = typeof parseRgb === "function" ? parseRgb(tintStr, [12, 14, 20]) : [12, 14, 20];
    const accArr = typeof parseRgb === "function" ? parseRgb(accStr, [96, 165, 250]) : [96, 165, 250];
    shellShaderEngine.setUniformState({
        speed: themeState.shaderSpeed,
        scale: themeState.shaderScale,
        reactivity: themeState.shaderReactivity,
        mouseX: shellMouseX,
        mouseY: shellMouseY,
        tintRgb: tintArr,
        accentRgb: accArr,
        isLight,
        audioBass: shellAudioBass,
        audioEnergy: shellAudioEnergy,
    });
    const canRun = isVisible && !document.hidden && !themeState.reduceMotion && isPickerPlaybackFocused();
    shellShaderEngine.setActive(canRun);
    if (!canRun && isVisible && !document.hidden && themeState.reduceMotion && shellShaderEngine.hasProgram) {
        shellShaderEngine.setActive(true);
        shellShaderEngine.renderFrame(0);
        shellShaderEngine.setActive(false);
    }
}

const shellSwapTimers = new WeakMap();
const shellExitTimers = new WeakMap();
function triggerShellSwap(el, cls = "agy-shell-swap", durMs = 190) {
    if (!el || !el.classList || isPickerReducedMotion()) return;
    if (typeof document !== "undefined" && document.documentElement?.dataset?.agyBoot === "pending") return;
    const prev = shellSwapTimers.get(el);
    if (prev) {
        if (prev.raf && typeof cancelAnimationFrame === "function") { try { cancelAnimationFrame(prev.raf); } catch {} }
        if (prev.timer) clearTimeout(prev.timer);
    }
    el.classList.remove(cls);
    const arm = () => {
        if (!el.isConnected && el.isConnected !== undefined) return;
        el.classList.add(cls);
        const timer = typeof setTimeout === "function" ? setTimeout(() => {
            shellSwapTimers.delete(el);
            el.classList?.remove?.(cls);
        }, durMs) : null;
        shellSwapTimers.set(el, { raf: 0, timer });
    };
    if (typeof requestAnimationFrame === "function") {
        const raf = requestAnimationFrame(arm);
        shellSwapTimers.set(el, { raf, timer: null });
    } else {
        arm();
    }
}
function startHiddenClosingTransition(el, durMs = 175) {
    if (!el) return;
    const prev = shellExitTimers.get(el);
    if (prev) clearTimeout(prev);
    const wasVisible = !el.hidden;
    el.hidden = true;
    el.removeAttribute?.("data-agy-closing");
    if (wasVisible && !isPickerReducedMotion() && typeof setTimeout === "function" && typeof document !== "undefined" && document.documentElement?.dataset?.agyBoot === "ready") {
        el.setAttribute?.("data-agy-closing", "1");
        const tid = setTimeout(() => {
            shellExitTimers.delete(el);
            el.removeAttribute?.("data-agy-closing");
        }, durMs);
        shellExitTimers.set(el, tid);
    }
}
function cancelHiddenClosingTransition(el) {
    if (!el) return;
    const prev = shellExitTimers.get(el);
    if (prev) {
        clearTimeout(prev);
        shellExitTimers.delete(el);
    }
    el.removeAttribute?.("data-agy-closing");
}

let bannerCloseTimer = null;
function showBanner(text, isErr = false, isLoading = false) {
    if (bannerCloseTimer) { clearTimeout(bannerCloseTimer); bannerCloseTimer = null; }
    const wantShow = Boolean(text);
    const wasShow = Boolean(banner.classList && banner.classList.contains("show"));
    if (wantShow) {
        banner.classList?.remove("closing");
        if (bannerText) bannerText.textContent = text || "";
        banner.classList.toggle("show", true);
        banner.classList.toggle("error", Boolean(isErr));
        banner.classList.toggle("loading", Boolean(isLoading && !isErr));
    } else {
        banner.classList.toggle("show", false);
        banner.classList.toggle("loading", false);
        if (wasShow && !isPickerReducedMotion() && typeof setTimeout === "function" && typeof document !== "undefined" && document.documentElement?.dataset?.agyBoot === "ready") {
            banner.classList?.add("closing");
            bannerCloseTimer = setTimeout(() => {
                bannerCloseTimer = null;
                banner.classList?.remove("closing", "error");
                if (bannerText) bannerText.textContent = "";
            }, 190);
        } else {
            banner.classList?.remove("closing", "error");
            if (bannerText) bannerText.textContent = "";
        }
    }
}

let pickerBgLayerEl = null;
function syncPickerGpuBudgetFlags() {
    const docEl = typeof document !== "undefined" ? document.documentElement : null;
    if (!docEl || !docEl.dataset) return;
    const bgMode = resolvePickerBgMode();
    const wpOn = themeState.wallpaperEnabled !== false && bgMode !== "solid";
    const parallaxOn = Boolean(wpOn && themeState.parallaxEnabled && !themeState.reduceMotion);
    const shaderLive = Boolean(wpOn && bgMode === "shader" && !themeState.reduceMotion && isVisible && !document.hidden);
    const videoLive = Boolean(
        wpOn &&
        bgMode === "wallpaper" &&
        !themeState.staticWallpaperMode &&
        isVisible &&
        !document.hidden &&
        isPickerPlaybackFocused() &&
        bgVideo &&
        bgVideo.style.display === "block" &&
        Boolean(bgVideo.src || deferredPickerVideoSrc)
    );
    const liveOn = shaderLive || videoLive;
    if (parallaxOn) docEl.dataset.agyParallax = "1";
    else delete docEl.dataset.agyParallax;
    if (liveOn) docEl.dataset.agyLiveVideo = "1";
    else delete docEl.dataset.agyLiveVideo;
}

let pickerParallaxRaf = 0;
let pickerParallaxLastTs = 0;
let pickerParallaxSettled = true;
let pickerCurPxX = 0;
let pickerCurPxY = 0;
let pickerParallaxInitialized = false;
let pickerParallaxRafDepth = 0;
let pickerParallaxSyncRaf = false;

function computePickerParallaxMetrics() {
    const str = Math.max(0.2, Math.min(2.0, Number(themeState.parallaxStrength ?? 1.0) || 1.0));
    const vw = Math.max(320, Number(window.innerWidth) || 1280);
    const vh = Math.max(240, Number(window.innerHeight) || 800);
    // Exact mathematical parity with themeRuntime.js refreshFxMetricsCache()
    const vpFactor = Math.max(1.0, Math.min(1.45, vw / 1440));
    const maxPx = 28 * str * vpFactor;
    const overscan = 1 + Math.max(0.05, (maxPx * 2.45) / Math.min(vw, vh));
    const blurScale = themeState.videoBlur > 0 ? (1 + themeState.videoBlur * 0.003) : 1;
    const effScale = Math.max(blurScale, overscan);
    return { maxPx, blurScale, effScale };
}

function writePickerParallaxStyles(pxX, pxY, effScale) {
    if (!pickerBgLayerEl && typeof document !== "undefined" && typeof document.querySelector === "function") {
        pickerBgLayerEl = document.querySelector(".bg-layer") || null;
    }
    const targetStyle = (pickerBgLayerEl && pickerBgLayerEl.style) || document.documentElement?.style;
    if (!targetStyle) return;
    targetStyle.setProperty("--agy-parallax-x", (Number(pxX) || 0).toFixed(1) + "px");
    targetStyle.setProperty("--agy-parallax-y", (Number(pxY) || 0).toFixed(1) + "px");
    targetStyle.setProperty("--agy-media-scale", (Number(effScale) || 1).toFixed(4));
}

function cancelPickerParallaxRaf() {
    if (pickerParallaxRaf && typeof cancelAnimationFrame === "function") {
        try { cancelAnimationFrame(pickerParallaxRaf); } catch {}
    }
    pickerParallaxRaf = 0;
    pickerParallaxLastTs = 0;
}

function stepPickerParallaxRaf(rafTs) {
    pickerParallaxRaf = 0;
    if (!isVisible || document.hidden || !themeState.parallaxEnabled || themeState.reduceMotion || resolvePickerBgMode() === "solid") {
        pickerParallaxSettled = true;
        pickerParallaxLastTs = 0;
        return;
    }
    const { maxPx, effScale } = computePickerParallaxMetrics();
    const now = Number.isFinite(rafTs)
        ? rafTs
        : ((typeof performance !== "undefined" && typeof performance.now === "function") ? performance.now() : Date.now());
    const dtSec = pickerParallaxLastTs > 0
        ? Math.min(0.08, Math.max(0.008, (now - pickerParallaxLastTs) / 1000))
        : 0.016;
    pickerParallaxLastTs = now;
    const targetPxX = -pickerLastNx * maxPx;
    const targetPxY = -pickerLastNy * maxPx * 0.78;
    if (Math.abs(targetPxX - pickerCurPxX) < 0.35 && Math.abs(targetPxY - pickerCurPxY) < 0.35) {
        pickerCurPxX = targetPxX;
        pickerCurPxY = targetPxY;
        pickerParallaxSettled = true;
        pickerParallaxLastTs = 0;
    } else {
        const lerpFactor = 1 - Math.exp(-13 * dtSec);
        pickerCurPxX += (targetPxX - pickerCurPxX) * lerpFactor;
        pickerCurPxY += (targetPxY - pickerCurPxY) * lerpFactor;
        pickerParallaxSettled = false;
    }
    writePickerParallaxStyles(pickerCurPxX, pickerCurPxY, effScale);
    if (!pickerParallaxSettled && !pickerParallaxSyncRaf && typeof requestAnimationFrame === "function" && pickerParallaxRafDepth < 2) {
        pickerParallaxRafDepth++;
        let ranSync = false;
        const h = requestAnimationFrame((ts) => {
            ranSync = true;
            stepPickerParallaxRaf(ts);
        });
        pickerParallaxRafDepth--;
        if (ranSync) pickerParallaxSyncRaf = true;
        else pickerParallaxRaf = h;
    }
}

function syncPickerParallaxVars(nx = pickerLastNx, ny = pickerLastNy, snap = true) {
    const { maxPx, blurScale, effScale } = computePickerParallaxMetrics();
    if (!themeState.parallaxEnabled || themeState.reduceMotion || resolvePickerBgMode() === "solid") {
        cancelPickerParallaxRaf();
        pickerCurPxX = 0;
        pickerCurPxY = 0;
        pickerParallaxSettled = true;
        pickerParallaxInitialized = false;
        writePickerParallaxStyles(0, 0, blurScale);
        return;
    }
    const cNx = Math.max(-1, Math.min(1, Number(nx) || 0));
    const cNy = Math.max(-1, Math.min(1, Number(ny) || 0));
    pickerLastNx = cNx;
    pickerLastNy = cNy;
    if (snap || !pickerParallaxInitialized) {
        cancelPickerParallaxRaf();
        pickerCurPxX = -cNx * maxPx;
        pickerCurPxY = -cNy * maxPx * 0.78;
        pickerParallaxSettled = true;
        pickerParallaxInitialized = true;
        writePickerParallaxStyles(pickerCurPxX, pickerCurPxY, effScale);
        return;
    }
    pickerParallaxSettled = false;
    if (!pickerParallaxRaf && typeof requestAnimationFrame === "function") {
        pickerParallaxSyncRaf = false;
        pickerParallaxRafDepth++;
        let ranSync = false;
        const h = requestAnimationFrame((ts) => {
            ranSync = true;
            stepPickerParallaxRaf(ts);
        });
        pickerParallaxRafDepth--;
        if (ranSync) pickerParallaxSyncRaf = true;
        else pickerParallaxRaf = h;
    } else if (!pickerParallaxRaf) {
        stepPickerParallaxRaf();
    }
}

window.__agyGetParallaxNorm = function getPickerParallaxNorm() {
    if (pickerParallaxInitialized && themeState.parallaxEnabled && !themeState.reduceMotion) {
        const { maxPx } = computePickerParallaxMetrics();
        const maxPy = maxPx * 0.78;
        return {
            nx: Math.max(-1, Math.min(1, Math.round((-pickerCurPxX / maxPx) * 10000) / 10000)),
            ny: Math.max(-1, Math.min(1, Math.round((-pickerCurPxY / maxPy) * 10000) / 10000)),
        };
    }
    return {
        nx: Math.max(-1, Math.min(1, Number(pickerLastNx) || 0)),
        ny: Math.max(-1, Math.min(1, Number(pickerLastNy) || 0)),
    };
};

window.__agySetParallaxTarget = function setPickerParallaxTarget(nx, ny) {
    if (!isVisible || document.hidden || !themeState.parallaxEnabled || themeState.reduceMotion || resolvePickerBgMode() === "solid") return;
    const nextNx = Math.max(-1, Math.min(1, Number(nx) || 0));
    const nextNy = Math.max(-1, Math.min(1, Number(ny) || 0));
    if (Math.abs(nextNx - pickerLastNx) > 0.002 || Math.abs(nextNy - pickerLastNy) > 0.002 || !pickerParallaxInitialized) {
        syncPickerParallaxVars(nextNx, nextNy, false);
    }
};

window.__agySyncParallaxImmediate = function syncPickerParallaxImmediate(p) {
    try {
        if (!p || !Number.isFinite(Number(p.nx)) || !Number.isFinite(Number(p.ny))) return false;
        syncPickerParallaxVars(Number(p.nx), Number(p.ny), true);
        return true;
    } catch {
        return false;
    }
};

let pickerTabEnterTimer = null;
function triggerPickerEnterMicroAnim() {
    const docEl = typeof document !== "undefined" ? document.documentElement : null;
    if (!docEl || themeState.reduceMotion) return;
    if (pickerTabEnterTimer) {
        clearTimeout(pickerTabEnterTimer);
        pickerTabEnterTimer = null;
    }
    docEl.removeAttribute?.("data-agy-tab-enter");
    const arm = () => {
        if (!isVisible || themeState.reduceMotion) return;
        docEl.setAttribute?.("data-agy-tab-enter", "1");
        pickerTabEnterTimer = setTimeout(() => {
            pickerTabEnterTimer = null;
            docEl.removeAttribute?.("data-agy-tab-enter");
        }, 240);
    };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(arm);
    else arm();
}

window.__agyPreSyncFrame = function preSyncPickerFrame(detail = {}) {
    try {
        if (detail && Number.isFinite(Number(detail.videoEpochMs)) && Number(detail.videoEpochMs) > 0) {
            pickerVideoEpochMs = Number(detail.videoEpochMs);
        }
        const p = detail && detail.parallax;
        if (p && Number.isFinite(Number(p.nx)) && Number.isFinite(Number(p.ny))) {
            syncPickerParallaxVars(Number(p.nx), Number(p.ny));
        }
        // Ensure deferred media starts loading/playing immediately behind outgoing tab
        isVisible = true;
        if (deferredAccountsRender && !editingId && !confirmDelId && !confirmDefaultIso) {
            deferredAccountsRender = false;
            render();
        }
        if (typeof syncPickerVideoPlayback === "function") {
            try { syncPickerVideoPlayback(); } catch {}
        }
        // Eliminate 1-frame empty wallpaper flash (f=1229) & post-reveal reset: mark everVisiblyRevealed BEFORE raising Picker above tab!
        if (detail && detail.fromTabSwitch && typeof pickerBoot !== "undefined" && (pickerBoot.pendingFirstReveal || pickerBoot.phase !== "ready" || !pickerBoot.everVisiblyRevealed)) {
            pickerBoot.pendingFirstReveal = false;
            pickerBoot.hasRevealedOnce = true;
            pickerBoot.everVisiblyRevealed = true;
            pickerBoot.hostRevealReceived = true;
            pickerBoot.phase = "ready";
            if (typeof document !== "undefined" && document.documentElement) {
                document.documentElement.setAttribute?.("data-agy-boot", "ready");
            }
        }
        const waitPaint = () => {
            if (typeof requestAnimationFrame !== "function") return Promise.resolve(true);
            return new Promise((resolve) => {
                let done = false;
                const finish = () => { if (!done) { done = true; clearTimeout(tid); resolve(true); } };
                const tid = setTimeout(finish, 140);
                requestAnimationFrame(() => {
                    if (done) return;
                    requestAnimationFrame(finish);
                });
            });
        };
        if (bgImg && bgImg.style.display === "block" && bgImg.src && typeof bgImg.decode === "function" && (!bgImg.complete || !bgImg.naturalWidth)) {
            return Promise.race([bgImg.decode().catch(() => {}), new Promise((r) => setTimeout(r, 240))]).then(waitPaint);
        }
        if (bgVideo && bgVideo.style.display === "block" && bgVideo.src && !themeState.staticWallpaperMode && Number(bgVideo.readyState || 0) < 2) {
            return new Promise((resolve) => {
                let done = false;
                const finish = () => {
                    if (!done) {
                        done = true;
                        clearTimeout(vtid);
                        waitPaint().then(resolve);
                    }
                };
                const vtid = setTimeout(finish, 280);
                bgVideo.addEventListener?.("loadeddata", finish, { once: true });
                bgVideo.addEventListener?.("playing", finish, { once: true });
                bgVideo.addEventListener?.("canplay", finish, { once: true });
                bgVideo.addEventListener?.("error", finish, { once: true });
                if (typeof bgVideo.requestVideoFrameCallback === "function") {
                    try { bgVideo.requestVideoFrameCallback(finish); } catch {}
                }
            });
        }
        return waitPaint();
    } catch {}
    return Promise.resolve(true);
};

function applyPickerVideoFilter(item = null) {
    const filters = [];
    if (themeState.videoBlur > 0) filters.push("blur(" + themeState.videoBlur + "px)");
    if (Math.abs(themeState.videoSat - 1) > 0.01) filters.push("saturate(" + themeState.videoSat + ")");
    if (Math.abs(themeState.videoContrast - 1) > 0.01) filters.push("contrast(" + themeState.videoContrast + ")");
    const filterStr = filters.join(" ") || "none";
    const baked = (item && item.proxyBakedFilter) || pickerActiveBakedFilter || null;
    const matchesBake = Boolean(
        baked &&
        themeState.videoBlur <= 0 &&
        Math.abs(themeState.videoSat - Number(baked.sat ?? 1)) < 0.02 &&
        Math.abs(themeState.videoContrast - Number(baked.con ?? 1)) < 0.02
    );
    bgVideo.style.filter = matchesBake ? "none" : filterStr;
    bgVideo.style.objectFit = themeState.videoFit || "cover";
    bgImg.style.filter = filterStr;
    bgImg.style.objectFit = themeState.videoFit || "cover";
}

function applyWallpaper() {
    syncPickerParallaxVars(pickerLastNx, pickerLastNy);
    const bgDimEl = typeof document.querySelector === "function" ? document.querySelector(".bg-dim") : null;
    const bgMode = resolvePickerBgMode();
    if (bgMode === "solid" || themeState.wallpaperEnabled === false) {
        clearPickerVideoDetachTimer();
        pickerDetachedVideoTime = 0;
        deferredPickerVideoSrc = "";
        pickerActiveBakedFilter = null;
        currentVideoId = "";
        try { bgVideo.pause(); bgVideo.removeAttribute("src"); bgVideo.load(); } catch {}
        try { bgVideo.removeAttribute?.("poster"); } catch {}
        try { bgImg.removeAttribute("src"); } catch {}
        bgVideo.style.display = "none";
        bgImg.style.display = "none";
        if (bgDimEl) bgDimEl.style.display = "none";
        syncPickerShader();
        syncPickerGpuBudgetFlags();
        return;
    }
    if (bgMode === "shader") {
        clearPickerVideoDetachTimer();
        pickerDetachedVideoTime = 0;
        deferredPickerVideoSrc = "";
        pickerActiveBakedFilter = null;
        currentVideoId = "";
        try { bgVideo.pause(); bgVideo.removeAttribute("src"); bgVideo.load(); } catch {}
        try { bgVideo.removeAttribute?.("poster"); } catch {}
        try { bgImg.removeAttribute("src"); } catch {}
        bgVideo.style.display = "none";
        bgImg.style.display = "none";
        if (bgDimEl) bgDimEl.style.display = "";
        syncPickerShader();
        syncPickerGpuBudgetFlags();
        return;
    }
    syncPickerShader();
    if (bgDimEl) bgDimEl.style.display = "";

    const hiddenSet = new Set(Array.isArray(themeState.hiddenIds) ? themeState.hiddenIds : []);
    const filteredVideos = videosList.filter((v) => {
        if (!v) return false;
        if (hiddenSet.has(v.id)) return false;
        if (themeState.hideMature && v.isMature) return false;
        if (themeState.hideLowRes && v.isLowRes) return false;
        if (themeState.mediaFilter === "video" && v.kind !== "video") return false;
        if (themeState.mediaFilter === "image" && v.kind === "video") return false;
        return true;
    });

    if (!filteredVideos.length) {
        deferredPickerVideoSrc = "";
        pickerActiveBakedFilter = null;
        currentVideoId = "";
        try { bgVideo.pause(); bgVideo.removeAttribute("src"); bgVideo.load(); } catch {}
        bgVideo.style.display = "none";
        bgImg.style.display = "none";
        syncPickerGpuBudgetFlags();
        return;
    }
    let item = themeState.currentId ? filteredVideos.find((v) => v.id === themeState.currentId) : null;
    if (!item) item = filteredVideos[themeState.currentIndex] || filteredVideos[0];
    if (!item) return;

    pickerActiveBakedFilter = item.kind === "video" ? (item.proxyBakedFilter || null) : null;
    applyPickerVideoFilter(item);

    const allowVideoPlayback = isVisible && !document.hidden && !themeState.staticWallpaperMode && isPickerPlaybackFocused();
    const allowVideoMount = isVisible && !document.hidden;
    if (item.id !== currentVideoId) {
        currentVideoId = item.id;
        const src = withToken(BASE_URL + "/stream/" + item.index);
        if (item.kind === "video") {
            bgImg.style.display = "none";
            bgVideo.style.display = "block";
            bgVideo.muted = true;
            bgVideo.playbackRate = themeState.playbackRate || 1.0;
            if (item.hasPoster && Number.isInteger(item.index)) {
                try { bgVideo.setAttribute?.("poster", withToken(BASE_URL + "/poster/" + item.index)); } catch {}
            } else {
                try { bgVideo.removeAttribute?.("poster"); } catch {}
            }
            if (!allowVideoMount) {
                deferredPickerVideoSrc = src;
                try { bgVideo.pause(); } catch {}
            } else {
                deferredPickerVideoSrc = "";
                bgVideo.src = src;
                if (typeof bgVideo.addEventListener === "function") {
                    bgVideo.addEventListener("loadedmetadata", () => {
                        try {
                            const targetT = resolvePickerSyncedVideoTime(bgVideo.duration, 0);
                            if (Number.isFinite(targetT) && Math.abs((Number(bgVideo.currentTime) || 0) - targetT) > 0.35) {
                                bgVideo.currentTime = targetT;
                            }
                        } catch {}
                    }, { once: true });
                    const clearMountPoster = () => {
                        try { bgVideo.removeAttribute?.("poster"); } catch {}
                    };
                    bgVideo.addEventListener("playing", clearMountPoster, { once: true });
                    bgVideo.addEventListener("loadeddata", clearMountPoster, { once: true });
                }
                if (allowVideoPlayback) bgVideo.play().catch(() => {});
                else { try { bgVideo.pause(); } catch {} }
            }
        } else {
            deferredPickerVideoSrc = "";
            try { bgVideo.pause(); bgVideo.removeAttribute("src"); bgVideo.load(); } catch {}
            bgVideo.style.display = "none";
            bgImg.style.display = "block";
            deferredPickerImgSrc = "";
            bgImg.src = src;
        }
    } else if (item.kind === "video") {
        bgVideo.playbackRate = themeState.playbackRate || 1.0;
        syncPickerVideoPlayback();
        return;
    }
    syncPickerGpuBudgetFlags();
}

function syncPickerVideoPlayback() {
    const bgMode = resolvePickerBgMode();
    if (bgMode === "wallpaper" && themeState.wallpaperEnabled !== false && isVisible && !document.hidden) {
        clearPickerVideoDetachTimer();
        if (deferredPickerImgSrc && bgImg && bgImg.style.display === "block" && bgImg.src !== deferredPickerImgSrc) {
            bgImg.src = deferredPickerImgSrc;
            deferredPickerImgSrc = "";
        }
        if (deferredPickerVideoSrc && bgVideo.style.display === "block" && bgVideo.src !== deferredPickerVideoSrc) {
            const restoreTime = pickerDetachedVideoTime;
            pickerDetachedVideoTime = 0;
            bgVideo.src = deferredPickerVideoSrc;
            deferredPickerVideoSrc = "";
            if (typeof bgVideo.addEventListener === "function") {
                const onLoaded = () => {
                    try {
                        const synced = resolvePickerSyncedVideoTime(bgVideo.duration, restoreTime);
                        if (Number.isFinite(synced) && synced > 0) {
                            if (Number.isFinite(bgVideo.duration) && bgVideo.duration > 0) {
                                bgVideo.currentTime = Math.min(synced, Math.max(0, bgVideo.duration - 0.1));
                            } else {
                                bgVideo.currentTime = synced;
                            }
                        }
                    } catch {}
                };
                const clearRestoredPoster = () => {
                    try { bgVideo.removeAttribute?.("poster"); } catch {}
                };
                bgVideo.addEventListener("loadedmetadata", onLoaded, { once: true });
                bgVideo.addEventListener("playing", clearRestoredPoster, { once: true });
                bgVideo.addEventListener("loadeddata", clearRestoredPoster, { once: true });
            }
        } else if (bgVideo && bgVideo.style.display === "block" && bgVideo.src && Number.isFinite(bgVideo.duration) && bgVideo.duration > 0.5) {
            try {
                const synced = resolvePickerSyncedVideoTime(bgVideo.duration, bgVideo.currentTime);
                if (Math.abs((Number(bgVideo.currentTime) || 0) - synced) > 0.35) {
                    bgVideo.currentTime = synced;
                }
            } catch {}
        }
        if (!themeState.staticWallpaperMode && isPickerPlaybackFocused()) {
            if (bgVideo.style.display === "block" && bgVideo.paused && bgVideo.src) {
                const schedulePlay = typeof requestAnimationFrame === "function" ? requestAnimationFrame : (fn) => setTimeout(fn, 0);
                schedulePlay(() => {
                    if (isVisible && !document.hidden && isPickerPlaybackFocused() && bgVideo.style.display === "block" && bgVideo.src) {
                        bgVideo.play().catch(() => {});
                    }
                });
            }
        } else {
            try { bgVideo.pause(); } catch {}
        }
    } else {
        try { bgVideo.pause(); } catch {}
        if (!isVisible || document.hidden) {
            scheduleHiddenPickerVideoDetach();
        }
    }
    syncPickerGpuBudgetFlags();
}

window.addEventListener("agy-host-focus", () => {
    syncPickerVideoPlayback();
    syncPickerShader();
});

window.addEventListener("agy-tab-visibility", (e) => {
    const det = e && e.detail ? e.detail : {};
    isVisible = Boolean(det.visible);
    if (Number.isFinite(Number(det.videoEpochMs)) && Number(det.videoEpochMs) > 0) {
        pickerVideoEpochMs = Number(det.videoEpochMs);
    }
    if (!isVisible) {
        cancelPickerParallaxRaf();
        pickerParallaxSettled = true;
    }
    if (isVisible && det.parallax && Number.isFinite(Number(det.parallax.nx)) && Number.isFinite(Number(det.parallax.ny))) {
        pickerLastNx = Math.max(-1, Math.min(1, Number(det.parallax.nx)));
        pickerLastNy = Math.max(-1, Math.min(1, Number(det.parallax.ny)));
        syncPickerParallaxVars(pickerLastNx, pickerLastNy, true);
    }
    if (typeof document !== "undefined" && document.documentElement) {
        if (isVisible) document.documentElement.removeAttribute?.("data-agy-tab-hidden");
        else document.documentElement.setAttribute?.("data-agy-tab-hidden", "1");
    }
    if (isVisible && deferredAccountsRender && !editingId && !confirmDelId && !confirmDefaultIso) {
        deferredAccountsRender = false;
        render();
    }
    syncPickerVideoPlayback();
    syncPickerShader();
    if (isVisible && det.tabSwitch && typeof triggerPickerEnterMicroAnim === "function") {
        triggerPickerEnterMicroAnim();
    }
    if (!isVisible && typeof document !== "undefined" && document.documentElement) {
        if (pickerTabEnterTimer) { clearTimeout(pickerTabEnterTimer); pickerTabEnterTimer = null; }
        document.documentElement.removeAttribute?.("data-agy-tab-enter");
    }
    if (isVisible && typeof handlePickerFirstVisibleReveal === "function") {
        handlePickerFirstVisibleReveal("tab-visible");
    }
});

window.addEventListener("pointermove", (e) => {
    if (!e || !isVisible || document.hidden) return;
    const w = Math.max(1, Number(window.innerWidth) || 1280);
    const h = Math.max(1, Number(window.innerHeight) || 800);
    if (resolvePickerBgMode() === "shader") {
        shellMouseX = Math.max(0, Math.min(1, (Number(e.clientX) || 0) / w));
        shellMouseY = Math.max(0, Math.min(1, 1 - (Number(e.clientY) || 0) / h));
        if (shellShaderEngine) shellShaderEngine.setUniformState({ mouseX: shellMouseX, mouseY: shellMouseY });
    }
    if (themeState.parallaxEnabled && !themeState.reduceMotion) {
        const nextNx = Math.max(-1, Math.min(1, ((Number(e.clientX) || 0) / w - 0.5) * 2));
        const nextNy = Math.max(-1, Math.min(1, ((Number(e.clientY) || 0) / h - 0.5) * 2));
        if (Math.abs(nextNx - pickerLastNx) > 0.002 || Math.abs(nextNy - pickerLastNy) > 0.002 || !pickerParallaxInitialized) {
            syncPickerParallaxVars(nextNx, nextNy, false);
        }
    }
}, { passive: true });
window.addEventListener("blur", () => {
    cancelPickerParallaxRaf();
    pickerParallaxSettled = true;
    if (window.__agyHostFocusSync) return;
    if (pickerParallaxRaf && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(pickerParallaxRaf);
        pickerParallaxRaf = 0;
    }
});

window.addEventListener("agy-audio-energy", (e) => {
    const det = e && e.detail ? e.detail : {};
    shellAudioBass = Math.max(0, Math.min(1, Number(det.bass) || 0));
    shellAudioEnergy = Math.max(0, Math.min(1, Number(det.energy) || 0));
    if (shellShaderEngine) shellShaderEngine.setUniformState({ audioBass: shellAudioBass, audioEnergy: shellAudioEnergy });
});

document.addEventListener("visibilitychange", () => {
    syncPickerVideoPlayback();
    syncPickerShader();
});
window.addEventListener("pagehide", () => { if (shellShaderEngine) shellShaderEngine.dispose(); });

function formatRelativeTime(ts, ru) {
    if (!ts) return ru ? "нет данных" : "no data";
    const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (diffSec < 45) return ru ? "только что" : "just now";
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return ru ? (diffMin + " мин назад") : (diffMin + "m ago");
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return ru ? (diffHr + " ч назад") : (diffHr + "h ago");
    const d = new Date(ts);
    return d.toLocaleDateString(ru ? "ru-RU" : "en-US", { day: "2-digit", month: "2-digit" }) + " " +
        d.toLocaleTimeString(ru ? "ru-RU" : "en-US", { hour: "2-digit", minute: "2-digit" });
}

function formatResetTime(resetStr, ru) {
    if (!resetStr) return "";
    const ts = Date.parse(resetStr);
    if (!Number.isFinite(ts)) return resetStr;
    const diffMs = ts - Date.now();
    if (diffMs <= 0) return ru ? "сброс скоро" : "resets soon";
    const mins = Math.ceil(diffMs / 60000);
    if (mins < 60) return (ru ? "сброс " : "reset ") + mins + (ru ? "м" : "m");
    const hrs = Math.floor(mins / 60);
    const remM = mins % 60;
    if (hrs < 48) return (ru ? "сброс " : "reset ") + hrs + (ru ? "ч " : "h ") + remM + (ru ? "м" : "m");
    const days = Math.floor(hrs / 24);
    return (ru ? "сброс " : "reset ") + days + (ru ? "д" : "d");
}

function renderQuotas(acc, ru) {
    const box = document.createElement("div");
    box.className = "quotas-box";

    const tierLabel = acc.tier?.planName || acc.tier?.name || (ru ? "Тариф не загружен" : "Plan not synced");
    const freshness = acc.isLiveQuota
        ? (ru ? "В реальном времени" : "Live")
        : (acc.quotaUpdatedAt ? ((ru ? "Обновлено " : "Updated ") + formatRelativeTime(acc.quotaUpdatedAt, ru)) : "");

    const hdr = document.createElement("div");
    hdr.className = "quotas-hdr";
    hdr.innerHTML =
        '<span class="tier-name">' + esc(tierLabel) + '</span>' +
        '<span>' + esc(freshness) + '</span>';
    box.appendChild(hdr);

    const rawQuotas = Array.isArray(acc.quotas) ? acc.quotas : [];
    const quotas = typeof normalizeQuotasForTier === "function" ? normalizeQuotasForTier(rawQuotas, acc.tier) : rawQuotas;
    if (quotas.length === 0) {
        const empty = document.createElement("div");
        empty.className = "q-empty";
        empty.textContent = acc.tabOpen
            ? (ru ? "Загрузка квот из активной сессии..." : "Loading quotas from active session...")
            : (ru ? "Откройте аккаунт один раз, чтобы сохранить снимок тарифа и квот по моделям." : "Open this account once to capture its plan & model quotas.");
        box.appendChild(empty);
        return box;
    }

    const localizePoolLabel = (lbl) => {
        if (!ru) return lbl;
        if (lbl === "Gemini Models") return "Модели Gemini";
        if (lbl === "Claude & GPT") return "Модели Claude и GPT";
        if (lbl === "Claude Models") return "Модели Claude";
        if (lbl === "GPT Models") return "Модели GPT";
        if (lbl === "Gemini & Argon" || lbl === "Gemini & Argon Models") return "Модели Gemini и Argon";
        if (lbl === "Orchestrator") return "Оркестратор";
        return lbl;
    };

    // Display grouped quota pools cleanly
    for (const q of quotas.slice(0, 6)) {
        const pct = q.remainingFraction >= 0 ? Math.round(q.remainingFraction * 100) : null;
        let barColor = "rgb(var(--agy-accent-rgb))";
        if (pct !== null && pct <= 15) barColor = "var(--agy-danger-fg, #ef4444)";
        else if (pct !== null && pct <= 40) barColor = "var(--agy-warn-fg, #f59e0b)";
        const resetTxt = q.resetTime && q.resetTime !== "[object Object]" ? formatResetTime(q.resetTime, ru) : "";

        const row = document.createElement("div");
        row.className = "q-row";
        row.innerHTML =
            '<div class="q-label-line">' +
                '<span class="q-model">' + esc(localizePoolLabel(q.label)) + '</span>' +
                '<span class="q-val">' + (pct !== null ? (pct + "%") : "—") + (resetTxt ? (" · " + esc(resetTxt)) : "") + '</span>' +
            '</div>' +
            '<div class="q-track"><div class="q-fill" style="width:100%;transform:scaleX(' + (pct !== null ? Math.max(0.02, pct / 100).toFixed(4) : "0") + ');background:' + barColor + ';"></div></div>';
        box.appendChild(row);
    }
    return box;
}

function openAccount(id) {
    if (busyId) return;
    confirmDelId = null;
    confirmDefaultIso = false;
    const ru = themeState.lang !== "en";
    busyId = id;
    showBanner(ru
        ? "Запуск изолированного сервера аккаунта... Обычно это занимает 3–10 секунд, процесс не завис."
        : "Starting isolated account server... This usually takes 3–10 seconds.", false, true);
    render();
    apiFetch("/tabs/open", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
    })
        .then((r) => r.json())
        .then((res) => {
            if (!res || !res.ok) {
                showBanner(res?.message || (ru ? "Не удалось открыть аккаунт" : "Failed to open account"), true);
            } else {
                showBanner("");
            }
        })
        .catch((err) => showBanner(String(err), true))
        .finally(() => {
            busyId = null;
            render();
        });
}

function render() {
    const ru = themeState.lang !== "en";
    setShellKnownDisplayNames(snapshot.accounts);
    document.getElementById("hdr-title").textContent = ru ? "Выбор аккаунта" : "Account Picker";
    document.getElementById("hdr-sub").textContent = ru
        ? "Отдельные аккаунты Google со своими тарифами и лимитами в одном окне"
        : "Separate Google accounts with their own plans, limits, and tabs in one window";
    document.getElementById("new-label").placeholder = ru ? "Метка нового аккаунта..." : "New account label...";
    document.getElementById("lbl-add").textContent = ru ? "Добавить аккаунт" : "Add account";
    document.getElementById("btn-lang").textContent = ru ? "RU" : "EN";
    const statsBtn = document.getElementById("btn-stats-toggle");
    const statsLbl = document.getElementById("lbl-stats-toggle");
    if (statsLbl) statsLbl.textContent = ru ? "Статистика" : "Stats";
    const vaultBtn = document.getElementById("btn-vault-hub");
    const vaultLbl = document.getElementById("lbl-vault-hub");
    if (vaultLbl) vaultLbl.textContent = ru ? "Навыки" : "Skills";
    if (vaultBtn) {
        vaultBtn.classList.toggle("is-active", vaultHubState.open);
        vaultBtn.setAttribute("data-agy-tip", ru ? "Навыки, правила для ИИ и проекты" : "Skills, AI rules & projects");
    }
    if (vaultHubState.open && !isVaultHubBusyInteracting() && !(vaultHubState.tab === "rules" && document.getElementById("vh-rule-text"))) {
        renderVaultHubModal();
    }
    if (statsBtn) {
        statsBtn.classList.toggle("is-active", statsOpen);
        statsBtn.setAttribute("data-agy-tip", ru ? "Время работы и картинка с итогами недели" : "Usage time & weekly summary picture");
    }
    const isoInfoBtn = document.getElementById("btn-isolation-info");
    if (isoInfoBtn) {
        const isoTip = ru ? "Полный гайд по патчу: изоляция, права Windows, общие настройки и интерфейс" : "Full Patch Guide: isolation, Windows ACLs, shared hub & UI";
        isoInfoBtn.setAttribute("data-agy-tip", isoTip);
        isoInfoBtn.setAttribute("aria-label", isoTip);
    }
    if (statsOpen) renderStatsDrawer();
    if (isoModalMode) renderIsolationDisclaimerModal();

    const grid = document.getElementById("grid");
    const list = snapshot.accounts || [];
    const isWin = snapshot.platform === "win32";
    const cardExitTimers = render._exitTimers || (render._exitTimers = new Map());
    const cardMap = render._cardMap || (render._cardMap = new Map());
    const removeCardSafe = (node) => {
        if (!node) return;
        if (typeof node.remove === "function") { node.remove(); return; }
        if (grid && Array.isArray(grid.children)) {
            const idx = grid.children.indexOf(node);
            if (idx >= 0) grid.children.splice(idx, 1);
        }
    };
    const nextAccIds = new Set(list.map((a) => a && a.id).filter(Boolean));
    for (const [prevId, prevCard] of [...cardMap.entries()]) {
        if (!nextAccIds.has(prevId)) {
            cardMap.delete(prevId);
            if (cardExitTimers.has(prevId)) { clearTimeout(cardExitTimers.get(prevId)); cardExitTimers.delete(prevId); }
            if (!isPickerReducedMotion() && typeof setTimeout === "function" && typeof document !== "undefined" && document.documentElement?.dataset?.agyBoot === "ready") {
                prevCard.classList?.remove("agy-card-enter");
                prevCard.classList?.add("agy-card-exit");
                prevCard.setAttribute?.("aria-hidden", "true");
                cardExitTimers.set(prevId, setTimeout(() => {
                    cardExitTimers.delete(prevId);
                    if (!cardMap.has(prevId)) removeCardSafe(prevCard);
                }, 170));
            } else {
                removeCardSafe(prevCard);
            }
        }
    }

    const canAnimateNewCard = render._hasRenderedOnce && !isPickerReducedMotion() && typeof document !== "undefined" && document.documentElement?.dataset?.agyBoot === "ready";
    const orderedCards = [];
    const newlyEnteredCards = [];
    let cardIdx = 0;
    for (const acc of list) {
        const st = getStatusMeta(acc, ru);
        const title = getAccountTitle(acc, ru);
        const isDefault = acc.id === "default";
        const isStarting = acc.status === "starting" || busyId === acc.id;

        if (cardExitTimers.has(acc.id)) {
            clearTimeout(cardExitTimers.get(acc.id));
            cardExitTimers.delete(acc.id);
        }
        let card = cardMap.get(acc.id);
        const isNewCard = !card;
        if (!card) {
            card = document.createElement("div");
            cardMap.set(acc.id, card);
        }
        const wasEditingThis = card.dataset?.editing === "1" && editingId === acc.id;
        card.className = "card" + (acc.tabOpen ? " is-open" : "") + (isNewCard && canAnimateNewCard ? " agy-card-enter" : "");
        card.removeAttribute?.("aria-hidden");
        if (isNewCard && canAnimateNewCard) newlyEnteredCards.push(card);
        if (card.dataset) card.dataset.accId = acc.id;
        if (card.style && typeof card.style.setProperty === "function") {
            card.style.setProperty("--agy-stagger", String(Math.min(8, cardIdx)));
        }
        cardIdx++;

        const cardSig = [
            ru ? "ru" : "en",
            themeState.privacyMode ? 1 : 0,
            themeState.privacyHideStyle || "",
            themeState.privacyHidePaths ? 1 : 0,
            title, acc.email || "", acc.customLabel || "", acc.displayName || "",
            acc.avatar || "", acc.avatarKey || "",
            acc.status || "", acc.waitingForUser ? 1 : 0, acc.activeAgentCount || 0,
            acc.isolated ? 1 : 0, acc.isolationMode || "", acc.isolationReady ? 1 : 0, acc.winUser || "",
            acc.tabOpen ? 1 : 0, acc.lsRunning ? 1 : 0, isStarting ? 1 : 0,
            confirmDelId === acc.id ? 1 : 0, (isDefault && confirmDefaultIso) ? 1 : 0,
            editingId === acc.id ? 1 : 0, acc.lastError || "",
            JSON.stringify(acc.quotas || []), acc.planName || "",
        ].join("|");
        if (!isNewCard && (wasEditingThis || card.__agyRenderSig === cardSig)) {
            orderedCards.push(card);
            continue;
        }
        card.__agyRenderSig = cardSig;
        if (card.dataset) card.dataset.editing = editingId === acc.id ? "1" : "0";

        // Top: Avatar + Name + Email
        const top = document.createElement("div");
        top.className = "card-top";
        if (editingId !== acc.id) {
            top.onclick = () => openAccount(acc.id);
        }

        const av = document.createElement("div");
        av.className = "av";
        mountShellAvatar(av, acc);

        const ident = document.createElement("div");
        ident.className = "ident";
        if (editingId === acc.id) {
            const inp = document.createElement("input");
            inp.className = "rename-inp";
            inp.value = acc.customLabel || acc.displayName || "";
            inp.placeholder = ru ? "Название..." : "Label...";
            let renameDone = false;
            const cancelRename = () => {
                if (renameDone) return;
                renameDone = true;
                editingId = null;
                deferredAccountsRender = false;
                render();
            };
            const commit = () => {
                if (renameDone) return;
                renameDone = true;
                editingId = null;
                deferredAccountsRender = false;
                apiFetch("/accounts/rename", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ id: acc.id, label: inp.value }),
                }).catch(() => {});
                render();
            };
            inp.onkeydown = (ev) => {
                if (ev.key === "Enter") { ev.preventDefault(); commit(); }
                if (ev.key === "Escape") { ev.preventDefault(); cancelRename(); }
            };
            inp.onblur = () => commit();
            ident.appendChild(inp);
            setTimeout(() => inp.focus(), 10);
        } else {
            const isEmailTitle = title.includes("@");
            const isPrivTitle = isAccountTitlePrivate(acc, title);
            const dispTitle = formatPrivacyValue(title, isEmailTitle, isPrivTitle);
            const isIso = !isDefault || Boolean(acc.isolated);
            const rawEmailLine = acc.email || (isDefault && !isIso ? (isWin ? (ru ? "Основная сессия Windows" : "Primary Windows session") : (ru ? "Основная сессия" : "Primary session")) : (ru ? "Вход в Google при открытии" : "Sign in to Google on open"));
            const dispEmailLine = formatPrivacyValue(rawEmailLine, Boolean(acc.email), false);
            ident.innerHTML =
                '<div class="ident-name' + (title.includes("@") ? ' is-email' : (isPrivTitle ? ' is-private' : '')) + '">' + esc(dispTitle) + '</div>' +
                '<div class="ident-email">' + esc(dispEmailLine) + '</div>';
        }
        top.append(av, ident);

        // Meta tags: Live Status + Profile Isolation
        const metaRow = document.createElement("div");
        metaRow.className = "meta-row";

        const stTag = document.createElement("span");
        stTag.className = "tag";
        stTag.innerHTML = '<span class="st-sq ' + esc(st.key) + '" style="background:' + esc(st.color) + ';"></span><span>' + esc(st.label) + '</span>';

        const isoTag = document.createElement("span");
        const isIsoDefault = Boolean(isDefault && acc.isolated);
        if (isDefault && !isIsoDefault) {
            isoTag.className = "tag tag-muted";
            isoTag.textContent = ru ? "Основной пользователь" : "Primary user";
        } else if (!isWin || acc.isolationMode === "legacy") {
            isoTag.className = "tag tag-muted";
            isoTag.textContent = ru ? "Изолированный профиль" : "Isolated profile";
        } else if (acc.isolationReady && acc.winUser) {
            isoTag.className = "tag tag-muted";
            if (themeState.privacyMode) {
                if (themeState.privacyHideStyle === "mask") {
                    isoTag.textContent = "Windows: " + maskVaultWinUser(acc.winUser);
                } else {
                    isoTag.innerHTML = 'Windows: <span class="vault-priv">' + esc(acc.winUser) + "</span>";
                }
            } else {
                isoTag.textContent = "Windows: " + acc.winUser;
            }
        } else {
            isoTag.className = "tag tag-warn";
            isoTag.textContent = ru ? "Требуется настройка изоляции" : "Needs isolation setup";
        }
        metaRow.append(stTag, isoTag);

        // Quotas Box
        const quotasBox = renderQuotas(acc, ru);

        // Footer actions
        const foot = document.createElement("div");
        foot.className = "card-foot";

        const openBtn = document.createElement("button");
        openBtn.className = "btn btn-primary";
        openBtn.disabled = isStarting;
        openBtn.textContent = isStarting
            ? (ru ? "Запуск..." : "Starting...")
            : (acc.tabOpen ? (ru ? "Переключиться" : "Switch to tab") : (ru ? "Открыть вкладку" : "Open tab"));
        openBtn.onclick = () => openAccount(acc.id);

        const acts = document.createElement("div");
        acts.className = "icon-acts";

        if (acc.tabOpen || acc.lsRunning) {
            const stopBtn = document.createElement("button");
            stopBtn.className = "icon-btn";
            stopBtn.setAttribute("data-agy-tip", ru ? "Закрыть вкладку и остановить сервер" : "Close tab & stop server");
            stopBtn.innerHTML = '<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="1.5"/></svg>';
            stopBtn.onclick = (e) => {
                e.stopPropagation();
                apiFetch("/tabs/close", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ id: acc.id, stopServer: true }),
                }).catch(() => {});
            };
            acts.appendChild(stopBtn);
        }

        if (isWin && (!isDefault || acc.isolated) && acc.isolationReady && acc.winUser) {
            const folderBtn = document.createElement("button");
            folderBtn.className = "icon-btn";
            folderBtn.setAttribute("data-agy-tip", ru ? "Выдать этому аккаунту доступ к папке проекта" : "Grant project folder access");
            folderBtn.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>';
            folderBtn.onclick = (e) => {
                e.stopPropagation();
                apiFetch("/accounts/grant-folder", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ id: acc.id }),
                }).then((r) => r.json()).then((res) => {
                    if (res?.ok && res.folder) {
                        showBanner((ru ? "Доступ выдан к папке: " : "Access granted to: ") + getSafePrivacyTip(res.folder));
                    } else if (res && !res.canceled && !res.ok) {
                        showBanner(res.message || (ru ? "Не удалось выдать доступ" : "Could not grant folder access"), true);
                    }
                }).catch(() => {});
            };
            acts.appendChild(folderBtn);
        }

        if (isDefault) {
            const isIsoNow = Boolean(acc.isolated);
            const isoBtn = document.createElement("button");
            isoBtn.className = "icon-btn" + (confirmDefaultIso && isIsoNow ? " danger" : "");
            isoBtn.disabled = Boolean(busyId);
            isoBtn.setAttribute("data-agy-tip", confirmDefaultIso
                ? (isIsoNow
                    ? (isWin ? (ru ? "Подтвердить возврат в обычный режим (удалит AgyAcc_* и данные партиции)" : "Confirm revert to native mode (removes AgyAcc_* & partition data)") : (ru ? "Подтвердить возврат в обычный режим (удалит данные партиции)" : "Confirm revert to native mode (removes partition data)"))
                    : (isWin ? (ru ? "Подтвердить запуск в отдельной партиции и AgyAcc_* без доступа к %USERPROFILE%" : "Confirm isolated partition & AgyAcc_* without %USERPROFILE% access") : (ru ? "Подтвердить запуск в отдельной партиции без основного профиля" : "Confirm isolated partition mode")))
                : (isIsoNow
                    ? (ru ? "Вернуть основной профиль в обычный режим" : "Revert primary profile to native mode")
                    : (isWin ? (ru ? "Включить изолированный режим (отдельная партиция и AgyAcc_* без %USERPROFILE%)" : "Enable isolated mode (separate partition & AgyAcc_* without %USERPROFILE%)") : (ru ? "Включить изолированный режим (отдельная партиция)" : "Enable isolated mode (separate partition)"))));
            isoBtn.innerHTML = confirmDefaultIso
                ? (isIsoNow ? (ru ? "Обычный?" : "Native?") : (ru ? "Изолировать?" : "Isolate?"))
                : '<svg viewBox="0 0 24 24" width="13" height="13" fill="' + (isIsoNow ? "currentColor" : "none") + '" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>';
            isoBtn.onclick = (e) => {
                e.stopPropagation();
                if (busyId) return;
                if (!confirmDefaultIso) {
                    confirmDelId = null;
                    confirmDefaultIso = true;
                    render();
                    return;
                }
                confirmDefaultIso = false;
                const enableIso = !isIsoNow;
                busyId = "default";
                showBanner(enableIso
                    ? (isWin
                        ? (ru ? "Включение изолированного режима основного профиля (подтвердите UAC)..." : "Enabling isolated mode for primary profile (confirm UAC)...")
                        : (ru ? "Включение изолированного режима основного профиля..." : "Enabling isolated mode for primary profile..."))
                    : (isWin
                        ? (ru ? "Отключение изоляции основного профиля и удаление AgyAcc_* (подтвердите UAC)..." : "Disabling primary profile isolation & removing AgyAcc_* (confirm UAC)...")
                        : (ru ? "Возврат основного профиля в обычный режим..." : "Reverting primary profile to native mode...")),
                    false, true);
                render();
                apiFetch("/accounts/default-isolation", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ enabled: enableIso, purgeData: true }),
                }).then((r) => r.json()).then((res) => {
                    if (!res || !res.ok) {
                        const msg = res?.error === "uac_cancelled"
                            ? (ru ? "Запрос UAC отменён — режим основного профиля не изменён." : "UAC prompt cancelled — primary profile mode unchanged.")
                            : (res?.message || (ru ? "Не удалось изменить режим изоляции" : "Failed to change isolation mode"));
                        showBanner(msg, true, false);
                    } else {
                        showBanner("");
                    }
                }).catch((err) => showBanner(String(err), true, false))
                  .finally(() => { busyId = null; render(); });
            };
            acts.appendChild(isoBtn);
        }

        const renBtn = document.createElement("button");
        renBtn.className = "icon-btn";
        renBtn.setAttribute("data-agy-tip", ru ? "Переименовать" : "Rename");
        renBtn.innerHTML = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z"/></svg>';
        renBtn.onclick = (e) => {
            e.stopPropagation();
            confirmDelId = null;
            confirmDefaultIso = false;
            editingId = acc.id;
            render();
        };
        acts.appendChild(renBtn);

        if (!isDefault) {
            const delBtn = document.createElement("button");
            const confirming = confirmDelId === acc.id;
            delBtn.className = "icon-btn danger";
            delBtn.setAttribute("data-agy-tip", confirming ? (isWin ? (ru ? "Подтвердить удаление пользователя Windows и данных" : "Confirm deletion") : (ru ? "Подтвердить удаление профиля и данных" : "Confirm deletion")) : (ru ? "Удалить аккаунт" : "Delete account"));
            delBtn.innerHTML = confirming
                ? (ru ? "Удалить?" : "Confirm?")
                : '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/></svg>';
            delBtn.onclick = (e) => {
                e.stopPropagation();
                if (!confirming) { confirmDefaultIso = false; confirmDelId = acc.id; render(); return; }
                confirmDelId = null;
                showBanner(isWin
                    ? (ru ? "Удаление изолированного профиля Windows (подтвердите UAC)..." : "Removing isolated Windows profile (confirm UAC)...")
                    : (ru ? "Удаление изолированного профиля и данных..." : "Removing isolated profile and data..."));
                apiFetch("/accounts/delete", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ id: acc.id, purgeData: true }),
                }).then((r) => r.json()).then((res) => {
                    if (!res?.ok) showBanner(res?.message || (ru ? "Удаление отменено или завершилось ошибкой" : "Delete failed or cancelled"), true);
                    else showBanner("");
                }).catch((err) => showBanner(String(err), true));
            };
            acts.appendChild(delBtn);
        }

        foot.append(openBtn, acts);
        if (typeof card.replaceChildren === "function") {
            card.replaceChildren(top, metaRow, quotasBox, foot);
        } else {
            card.innerHTML = "";
            card.append(top, metaRow, quotasBox, foot);
        }

        if (acc.lastError) {
            const errEl = document.createElement("div");
            errEl.style.cssText = "font-size:0.78em;color:var(--agy-danger-fg, #fca5a5);line-height:1.35;";
            errEl.textContent = themeState.privacyMode ? maskSensitiveString(acc.lastError, themeState.privacyHidePaths) : acc.lastError;
            card.appendChild(errEl);
        }
        orderedCards.push(card);
    }
    if (grid) {
        if (typeof grid.insertBefore === "function") {
            let gAnchor = grid.firstElementChild || null;
            for (const cNode of orderedCards) {
                while (gAnchor && gAnchor.classList && gAnchor.classList.contains("agy-card-exit")) {
                    gAnchor = gAnchor.nextElementSibling;
                }
                if (gAnchor === cNode) {
                    gAnchor = gAnchor.nextElementSibling;
                } else {
                    grid.insertBefore(cNode, gAnchor);
                }
            }
        } else if (typeof grid.replaceChildren === "function") {
            const exiting = Array.isArray(grid.children) ? grid.children.filter((x) => x?.classList?.contains?.("agy-card-exit")) : [];
            grid.replaceChildren(...orderedCards, ...exiting);
        } else {
            grid.innerHTML = "";
            for (const cNode of orderedCards) grid.appendChild(cNode);
        }
    }
    render._hasRenderedOnce = true;
    if (newlyEnteredCards.length && typeof setTimeout === "function") {
        setTimeout(() => {
            for (const nc of newlyEnteredCards) nc.classList?.remove?.("agy-card-enter");
        }, 340);
    }
}

function formatStatsDuration(ms, ru) {
    const safe = Math.max(0, Math.round(Number(ms) || 0));
    if (safe === 0) return ru ? "0 мин" : "0m";
    const totalMins = Math.floor(safe / 60000);
    if (totalMins < 1) return ru ? "< 1 мин" : "< 1m";
    const hrs = Math.floor(totalMins / 60);
    const mins = totalMins % 60;
    if (hrs <= 0) return mins + (ru ? " мин" : "m");
    return mins > 0
        ? (hrs + (ru ? " ч " : "h ") + mins + (ru ? " мин" : "m"))
        : (hrs + (ru ? " ч" : "h"));
}

function formatDayAxisLabel(isoDate, ru) {
    const s = String(isoDate || "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    const d = new Date(s + "T12:00:00Z");
    if (!Number.isFinite(d.getTime())) return s.slice(5);
    return d.toLocaleDateString(ru ? "ru-RU" : "en-US", { month: "2-digit", day: "2-digit", timeZone: "UTC" });
}

function resolveStatsAccountTitle(entry, ru, forceMaskForExport = false) {
    const live = (snapshot.accounts || []).find((a) => a && a.id === entry.id);
    const merged = {
        id: entry.id,
        customLabel: live?.customLabel || entry.customLabel || "",
        displayName: live?.displayName || entry.displayName || "",
        email: live?.email || entry.email || "",
    };
    const privOn = Boolean(themeState.privacyMode || (typeof document !== "undefined" && document.documentElement?.dataset?.agyPrivacy === "1"));
    const rawTitle = getAccountTitle(merged, ru);
    const isEmailTitle = rawTitle.includes("@");
    const isPrivTitle = isAccountTitlePrivate(merged, rawTitle);
    let text = formatPrivacyValue(rawTitle, isEmailTitle, isPrivTitle);
    if (forceMaskForExport && privOn && text === rawTitle) {
        let masked = typeof maskSensitiveString === "function" ? maskSensitiveString(rawTitle, themeState.privacyHidePaths) : rawTitle;
        if (isEmailTitle && masked === rawTitle && typeof maskEmailString === "function") {
            masked = maskEmailString(rawTitle);
        } else if ((isPrivTitle || merged.displayName === rawTitle) && masked === rawTitle && typeof maskDisplayNameString === "function") {
            masked = maskDisplayNameString(rawTitle);
        }
        text = masked;
    }
    return { text, isEmailTitle, isPrivTitle };
}

function buildWeeklySummaryCardModel(summary, ru) {
    const src = summary && typeof summary === "object" ? summary : {};
    const daily = Array.isArray(src.daily) ? src.daily.slice(-7) : [];
    const topModel = src.topModel?.model || (ru ? "Нет данных" : "No data");
    const peakLabel = src.peakDay && (src.peakDay.activeMs > 0 || src.peakDay.prompts > 0)
        ? (formatDayAxisLabel(src.peakDay.date, ru) + " · " + formatStatsDuration(src.peakDay.activeMs, ru))
        : (ru ? "Нет активности" : "No activity");
    const accounts = (Array.isArray(src.accounts) ? src.accounts : []).slice(0, 4).map((a) => ({
        title: resolveStatsAccountTitle(a, ru, true).text,
        activeText: formatStatsDuration(a.activeMs, ru),
        prompts: Number(a.prompts) || 0,
        sharePct: Number(a.sharePct) || 0,
    }));
    const models = (Array.isArray(src.models) ? src.models : []).slice(0, 4).map((m) => ({
        model: String(m.model || ""),
        count: Number(m.count) || 0,
        sharePct: Number(m.sharePct) || 0,
    }));
    const rangeStart = daily[0]?.date ? formatDayAxisLabel(daily[0].date, ru) : "";
    const rangeEnd = daily[daily.length - 1]?.date ? formatDayAxisLabel(daily[daily.length - 1].date, ru) : "";
    return {
        title: ru ? "Итоги недели Antigravity" : "Antigravity Weekly Summary",
        period: rangeStart && rangeEnd ? (rangeStart + " — " + rangeEnd) : (ru ? "Последние 7 дней" : "Last 7 days"),
        kpis: [
            { label: ru ? "Активное время" : "Active Time", value: formatStatsDuration(src.totalActiveMs, ru) },
            { label: ru ? "Отправлено запросов" : "Requests Sent", value: String(Number(src.totalPrompts) || 0) },
            { label: ru ? "Активных дней / Серия" : "Active Days / Streak", value: `${Number(src.activeDays) || 0} / ${Number(src.streakDays) || 0}d` },
            { label: ru ? "Частая модель" : "Top Model", value: topModel },
        ],
        peakLabel,
        daily,
        accounts,
        models,
    };
}

if (typeof window !== "undefined") {
    window.__agyPickerApi = {
        buildWeeklySummaryCardModel,
        renderWeeklySummaryPngBase64,
        formatStatsDuration,
        resolveStatsAccountTitle,
        loadVaultRuleFile,
        loadUsageStats,
        getVaultHubState: () => vaultHubState,
        getStatsSummary: () => statsSummary,
        setStatsDays: (d) => { statsDays = Number(d) === 30 ? 30 : 7; },
    };
}

function renderWeeklySummaryPngBase64(summary, ru) {
    const canvas = document.createElement("canvas");
    canvas.width = 1200;
    canvas.height = 630;
    const ctx = typeof canvas.getContext === "function" ? canvas.getContext("2d") : null;
    if (!ctx) return "";
    const isLight = (document.documentElement?.dataset?.agySurface || "dark") === "light";
    const tintStr = document.documentElement?.style?.getPropertyValue("--agy-tint-rgb") || themeState.tintRgb || "14, 17, 24";
    const accStr = document.documentElement?.style?.getPropertyValue("--agy-accent-rgb") || themeState.accentRgb || "96, 165, 250";
    const tint = typeof parseRgb === "function" ? parseRgb(tintStr, [14, 17, 24]) : [14, 17, 24];
    const acc = typeof parseRgb === "function" ? parseRgb(accStr, [96, 165, 250]) : [96, 165, 250];
    const fg = isLight ? "#0f172a" : "#f8fafc";
    const muted = isLight ? "rgba(15, 23, 42, 0.68)" : "rgba(241, 245, 249, 0.68)";
    const panelBg = isLight ? "rgba(255, 255, 255, 0.72)" : "rgba(255, 255, 255, 0.06)";
    const borderCol = isLight ? "rgba(15, 23, 42, 0.14)" : "rgba(255, 255, 255, 0.14)";
    const accCss = `rgb(${acc[0]}, ${acc[1]}, ${acc[2]})`;
    const clipText = (val, maxLen) => {
        const s = String(val || "");
        return s.length > maxLen ? (s.slice(0, Math.max(1, maxLen - 1)) + "…") : s;
    };
    const model = buildWeeklySummaryCardModel(summary, ru);

    const drawRoundRect = (x, y, w, h, r) => {
        ctx.beginPath();
        if (typeof ctx.roundRect === "function") {
            ctx.roundRect(x, y, w, h, r);
        } else {
            ctx.rect(x, y, w, h);
        }
    };

    const grad = ctx.createLinearGradient(0, 0, 1200, 630);
    grad.addColorStop(0, `rgb(${tint[0]}, ${tint[1]}, ${tint[2]})`);
    grad.addColorStop(1, isLight ? "#e2e8f0" : `rgb(${Math.max(0, tint[0] - 8)}, ${Math.max(0, tint[1] - 8)}, ${Math.max(0, tint[2] - 6)})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 1200, 630);

    const glow = ctx.createRadialGradient(1020, 90, 20, 1020, 90, 420);
    glow.addColorStop(0, `rgba(${acc[0]}, ${acc[1]}, ${acc[2]}, 0.34)`);
    glow.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, 1200, 630);

    ctx.font = "700 34px 'Segoe UI', system-ui, sans-serif";
    ctx.fillStyle = fg;
    ctx.fillText(model.title, 48, 72);
    ctx.font = "500 18px 'Segoe UI', system-ui, sans-serif";
    ctx.fillStyle = muted;
    ctx.fillText(model.period + (themeState.privacyMode ? (ru ? "  ·  Приватный режим" : "  ·  Privacy Mode") : ""), 48, 104);

    // 4 KPI boxes
    const kpiW = 262;
    for (let i = 0; i < model.kpis.length; i++) {
        const kx = 48 + i * (kpiW + 18);
        drawRoundRect(kx, 130, kpiW, 92, 14);
        ctx.fillStyle = panelBg;
        ctx.fill();
        ctx.strokeStyle = borderCol;
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.font = "600 14px 'Segoe UI', system-ui, sans-serif";
        ctx.fillStyle = muted;
        ctx.fillText(model.kpis[i].label, kx + 18, 160);
        ctx.font = "700 24px 'Segoe UI', system-ui, sans-serif";
        ctx.fillStyle = fg;
        ctx.fillText(clipText(model.kpis[i].value, 20), kx + 18, 198);
    }

    // Left panel: 7-day bar chart
    drawRoundRect(48, 246, 670, 326, 16);
    ctx.fillStyle = panelBg;
    ctx.fill();
    ctx.strokeStyle = borderCol;
    ctx.stroke();
    ctx.font = "700 17px 'Segoe UI', system-ui, sans-serif";
    ctx.fillStyle = fg;
    ctx.fillText(ru ? "Активность по дням" : "Daily Activity", 72, 282);
    ctx.font = "500 14px 'Segoe UI', system-ui, sans-serif";
    ctx.fillStyle = muted;
    ctx.fillText((ru ? "Пик: " : "Peak: ") + model.peakLabel, 72, 306);

    const days = model.daily;
    const maxVal = Math.max(1, ...days.map((d) => (Number(d.activeMs) || 0) + (Number(d.prompts) || 0) * 60000));
    const chartBottom = 524;
    const chartH = 175;
    const barGap = 16;
    const areaW = 622;
    const barW = days.length > 0 ? Math.floor((areaW - barGap * (days.length - 1)) / days.length) : 64;
    for (let i = 0; i < days.length; i++) {
        const d = days[i];
        const v = (Number(d.activeMs) || 0) + (Number(d.prompts) || 0) * 60000;
        const bh = v > 0 ? Math.max(8, Math.round((v / maxVal) * chartH)) : 4;
        const bx = 72 + i * (barW + barGap);
        const by = chartBottom - bh;
        drawRoundRect(bx, by, barW, bh, 6);
        ctx.fillStyle = v > 0 ? accCss : borderCol;
        ctx.fill();
        ctx.font = "500 13px 'Segoe UI', system-ui, sans-serif";
        ctx.fillStyle = muted;
        ctx.fillText(formatDayAxisLabel(d.date, ru), bx + 4, 548);
    }

    // Right panel: accounts & models breakdown
    drawRoundRect(742, 246, 410, 326, 16);
    ctx.fillStyle = panelBg;
    ctx.fill();
    ctx.strokeStyle = borderCol;
    ctx.stroke();
    ctx.font = "700 17px 'Segoe UI', system-ui, sans-serif";
    ctx.fillStyle = fg;
    ctx.fillText(ru ? "Аккаунты и модели" : "Accounts & Models", 766, 282);

    let ry = 314;
    const listRows = model.accounts.length ? model.accounts : [{ title: ru ? "Пока нет данных" : "No activity yet", activeText: "—", sharePct: 0 }];
    for (const row of listRows.slice(0, 3)) {
        ctx.font = "600 14px 'Segoe UI', system-ui, sans-serif";
        ctx.fillStyle = fg;
        ctx.fillText(clipText(row.title, 26), 766, ry);
        ctx.font = "500 13px 'Segoe UI', system-ui, sans-serif";
        ctx.fillStyle = muted;
        ctx.fillText(`${row.activeText} · ${row.prompts || 0} ${ru ? "запр." : "req"} (${row.sharePct}%)`, 766, ry + 18);
        ry += 44;
    }

    ctx.strokeStyle = borderCol;
    ctx.beginPath();
    ctx.moveTo(766, 450);
    ctx.lineTo(1128, 450);
    ctx.stroke();
    ctx.font = "700 14px 'Segoe UI', system-ui, sans-serif";
    ctx.fillStyle = fg;
    ctx.fillText(ru ? "Топ моделей" : "Top Models", 766, 474);
    const modRows = model.models.length ? model.models : [{ model: ru ? "Пока нет данных" : "No models recorded yet", count: 0, sharePct: 0 }];
    let my = 498;
    for (const m of modRows.slice(0, 3)) {
        ctx.font = "500 13px 'Segoe UI', system-ui, sans-serif";
        ctx.fillStyle = muted;
        const mTxt = m.count > 0 ? `${clipText(m.model, 24)} · ${m.count} (${m.sharePct}%)` : clipText(m.model, 32);
        ctx.fillText(mTxt, 766, my);
        my += 21;
    }

    ctx.font = "600 13px 'Segoe UI', system-ui, sans-serif";
    ctx.fillStyle = muted;
    ctx.fillText("Ave Maria Antigravity", 48, 604);
    try {
        return canvas.toDataURL("image/png");
    } catch {
        return "";
    }
}

function loadUsageStats() {
    const seq = ++_usageStatsSeq;
    statsLoading = true;
    renderStatsDrawer();
    return apiFetch("/stats/summary?days=" + encodeURIComponent(String(statsDays)))
        .then((r) => r.json())
        .then((res) => {
            if (seq !== _usageStatsSeq) return;
            if (res && res.ok) statsSummary = res;
        })
        .catch(() => {})
        .finally(() => {
            if (seq !== _usageStatsSeq) return;
            statsLoading = false;
            if (statsOpen) renderStatsDrawer();
        });
}

function scheduleUsageStatsRefresh() {
    if (!statsOpen) return;
    clearTimeout(statsRefreshTimer);
    statsRefreshTimer = setTimeout(() => {
        if (statsOpen) void loadUsageStats();
    }, 1200);
}

let statsDrawerCloseTimer = null;
function renderStatsDrawer() {
    const drawer = document.getElementById("stats-drawer");
    if (!drawer) return;
    const wasOpen = Boolean(drawer.classList && drawer.classList.contains("open"));
    if (statsDrawerCloseTimer) { clearTimeout(statsDrawerCloseTimer); statsDrawerCloseTimer = null; }
    drawer.classList.toggle("open", statsOpen);
    drawer.setAttribute("aria-hidden", statsOpen ? "false" : "true");
    if (!statsOpen) {
        if (wasOpen && !isPickerReducedMotion() && typeof setTimeout === "function" && typeof document !== "undefined" && document.documentElement?.dataset?.agyBoot === "ready") {
            drawer.classList?.add("closing");
            statsDrawerCloseTimer = setTimeout(() => {
                statsDrawerCloseTimer = null;
                drawer.classList?.remove("closing");
            }, 190);
        } else {
            drawer.classList?.remove("closing");
        }
        return;
    }
    drawer.classList?.remove("closing");

    const ru = themeState.lang !== "en";
    const s = statsSummary;
    const days = Array.isArray(s?.daily) ? s.daily : [];
    const models = Array.isArray(s?.models) ? s.models : [];
    const accounts = Array.isArray(s?.accounts) ? s.accounts : [];
    const isEmpty = !s || ((Number(s.totalActiveMs) || 0) === 0 && (Number(s.totalPrompts) || 0) === 0);
    const maxWeight = Math.max(1, ...days.map((d) => (Number(d.activeMs) || 0) + (Number(d.prompts) || 0) * 60000));

    let html = "";
    html += `<div class="stats-head">`;
    html += `<div class="stats-title-row"><div class="stats-title">${esc(ru ? "Статистика работы" : "Usage Statistics")}</div>`;
    html += `<div class="stats-sub">${esc(ru ? "Время работы и количество запросов по аккаунтам и моделям (хранится на ПК 90 дней)" : "Usage time and requests by account & model (stored locally for 90 days)")}</div></div>`;
    html += `<div class="stats-controls">`;
    html += `<div class="stats-seg" role="group">`;
    html += `<button type="button" class="stats-seg-btn${statsDays === 7 ? " active" : ""}" data-stats-days="7">${esc(ru ? "7 дней" : "7 days")}</button>`;
    html += `<button type="button" class="stats-seg-btn${statsDays === 30 ? " active" : ""}" data-stats-days="30">${esc(ru ? "30 дней" : "30 days")}</button>`;
    html += `</div>`;
    html += `<button type="button" class="btn" id="btn-stats-export" data-agy-tip="${esc(ru ? "Скачать картинку с итогами недели (PNG)" : "Download weekly summary card (PNG)")}">${esc(ru ? "Итоги недели (PNG)" : "Weekly Summary (PNG)")}</button>`;
    if (statsConfirmReset) {
        html += `<button type="button" class="btn btn-danger" id="btn-stats-reset-confirm">${esc(ru ? "Подтвердить сброс" : "Confirm Reset")}</button>`;
        html += `<button type="button" class="btn" id="btn-stats-reset-cancel">${esc(ru ? "Отмена" : "Cancel")}</button>`;
    } else {
        html += `<button type="button" class="btn" id="btn-stats-reset" data-agy-tip="${esc(ru ? "Очистить статистику" : "Clear usage statistics")}">${esc(ru ? "Сброс" : "Reset")}</button>`;
    }
    html += `</div></div>`;

    if (statsLoading && !s) {
        html += `<div class="stats-empty">${esc(ru ? "Загрузка статистики..." : "Loading statistics...")}</div>`;
    } else if (isEmpty) {
        html += `<div class="stats-empty">${esc(ru ? "Пока нет данных: поработайте в окнах аккаунтов и отправьте пару запросов ИИ — здесь появится график по дням, моделям и аккаунтам." : "No data yet: work in account tabs and send a few chat requests to see daily activity, models, and accounts.")}</div>`;
    } else {
        const peakVal = s.peakDay && (s.peakDay.activeMs > 0 || s.peakDay.prompts > 0)
            ? `${formatDayAxisLabel(s.peakDay.date, ru)} · ${formatStatsDuration(s.peakDay.activeMs, ru)}`
            : "—";
        const topModel = s.topModel?.model || "—";
        const topModelMeta = s.topModel ? `${s.topModel.count} ${ru ? "запр." : "req"} (${s.topModel.sharePct}%)` : (ru ? "Пока нет запросов с моделью" : "No model requests yet");
        html += `<div class="stats-kpis">`;
        html += `<div class="stats-kpi"><div class="stats-kpi-lbl">${esc(ru ? "Активное время" : "Active Time")}</div><div class="stats-kpi-val">${esc(formatStatsDuration(s.totalActiveMs, ru))}</div><div class="stats-kpi-meta">${esc(peakVal)}</div></div>`;
        html += `<div class="stats-kpi"><div class="stats-kpi-lbl">${esc(ru ? "Запросы" : "Requests")}</div><div class="stats-kpi-val">${Number(s.totalPrompts) || 0}</div><div class="stats-kpi-meta">${esc(ru ? `За ${s.windowDays || statsDays} дн.` : `Over ${s.windowDays || statsDays}d`)}</div></div>`;
        html += `<div class="stats-kpi"><div class="stats-kpi-lbl">${esc(ru ? "Активные дни / Серия" : "Active Days / Streak")}</div><div class="stats-kpi-val">${Number(s.activeDays) || 0} / ${Number(s.streakDays) || 0}</div><div class="stats-kpi-meta">${esc(ru ? "Дней подряд" : "Day streak")}</div></div>`;
        html += `<div class="stats-kpi"><div class="stats-kpi-lbl">${esc(ru ? "Частая модель" : "Top Model")}</div><div class="stats-kpi-val">${esc(topModel)}</div><div class="stats-kpi-meta">${esc(topModelMeta)}</div></div>`;
        html += `</div>`;

        html += `<div class="stats-chart-box"><div class="stats-sec-hdr"><span>${esc(ru ? `Активность по дням (${days.length} дн.)` : `Daily Activity (${days.length}d)`)}</span><span>${esc(peakVal)}</span></div><div class="stats-bars">`;
        for (let i = 0; i < days.length; i++) {
            const d = days[i];
            const weight = (Number(d.activeMs) || 0) + (Number(d.prompts) || 0) * 60000;
            const pct = weight > 0 ? Math.max(4, Math.round((weight / maxWeight) * 100)) : 2;
            const tip = `${formatDayAxisLabel(d.date, ru)}: ${formatStatsDuration(d.activeMs, ru)}, ${Number(d.prompts) || 0} ${ru ? "запр." : "req"}`;
            const showLbl = days.length <= 10 || i === 0 || i === days.length - 1 || i % 5 === 0;
            html += `<div class="stats-bar-col" data-agy-tip="${esc(tip)}"><div class="stats-bar-track"><div class="stats-bar-fill${weight === 0 ? " is-zero" : ""}" style="height:100%;transform:scaleY(${(pct / 100).toFixed(4)});"></div></div><div class="stats-bar-lbl">${showLbl ? esc(formatDayAxisLabel(d.date, ru)) : ""}</div></div>`;
        }
        html += `</div></div>`;

        html += `<div class="stats-cols">`;
        html += `<div class="stats-panel"><div class="stats-sec-hdr"><span>${esc(ru ? "По моделям" : "Model Breakdown")}</span><span>${models.length}</span></div>`;
        if (!models.length) {
            html += `<div class="q-empty">${esc(ru ? "Пока нет запросов с известной моделью." : "No model requests recorded yet.")}</div>`;
        } else {
            for (const m of models) {
                const mw = Math.max(2, Math.min(100, m.sharePct));
                html += `<div class="stats-dist-row"><div class="stats-dist-line"><span class="stats-dist-name">${esc(m.model)}</span><span class="stats-dist-val">${m.count} (${m.sharePct}%)</span></div><div class="stats-dist-track"><div class="stats-dist-fill" style="width:100%;transform:scaleX(${(mw / 100).toFixed(4)});"></div></div></div>`;
            }
        }
        html += `</div>`;

        html += `<div class="stats-panel"><div class="stats-sec-hdr"><span>${esc(ru ? "По аккаунтам" : "Account Breakdown")}</span><span>${accounts.length}</span></div>`;
        if (!accounts.length) {
            html += `<div class="q-empty">${esc(ru ? "Пока нет данных по аккаунтам." : "No account records yet.")}</div>`;
        } else {
            const totalAccMs = Math.max(1, Number(s?.totalActiveMs) || accounts.reduce((acc, item) => acc + (Number(item?.activeMs) || 0), 0));
            const totalAccPrompts = Math.max(1, Number(s?.totalPrompts) || accounts.reduce((acc, item) => acc + (Number(item?.prompts) || 0), 0));
            for (const a of accounts) {
                const info = resolveStatsAccountTitle(a, ru, false);
                const privCls = info.isEmailTitle ? " is-email" : (info.isPrivTitle ? " is-private" : "");
                const pct = Number.isFinite(Number(a.sharePct))
                    ? Math.max(0, Math.min(100, Math.round(Number(a.sharePct))))
                    : ((Number(s?.totalActiveMs) > 0 || accounts.some((x) => (Number(x?.activeMs) || 0) > 0))
                        ? Math.round(((Number(a.activeMs) || 0) / totalAccMs) * 100)
                        : Math.round(((Number(a.prompts) || 0) / totalAccPrompts) * 100));
                const safePrompts = Number(a.prompts) || 0;
                const aw = Math.max(2, Math.min(100, pct));
                html += `<div class="stats-dist-row"><div class="stats-dist-line"><span class="stats-dist-name${privCls}">${esc(info.text)}</span><span class="stats-dist-val">${esc(formatStatsDuration(a.activeMs, ru))} · ${safePrompts} (${pct}%)</span></div><div class="stats-dist-track"><div class="stats-dist-fill" style="width:100%;transform:scaleX(${(aw / 100).toFixed(4)});"></div></div></div>`;
            }
        }
        html += `</div></div>`;
    }

    drawer.innerHTML = html;
    drawer.querySelectorAll("[data-stats-days]").forEach((btn) => {
        btn.onclick = () => {
            const nextDays = Number(btn.getAttribute("data-stats-days")) === 30 ? 30 : 7;
            if (nextDays !== statsDays) {
                statsDays = nextDays;
                statsConfirmReset = false;
                void loadUsageStats();
            }
        };
    });
    const expBtn = document.getElementById("btn-stats-export");
    if (expBtn) {
        expBtn.onclick = () => {
            expBtn.disabled = true;
            const summaryPromise = (statsDays === 7 && statsSummary)
                ? Promise.resolve(statsSummary)
                : apiFetch("/stats/summary?days=7").then((r) => r.json()).catch(() => statsSummary || {});
            summaryPromise
                .then((weekly) => {
                    const dataUrl = renderWeeklySummaryPngBase64(weekly, ru);
                    if (!dataUrl) {
                        showBanner(ru ? "Не удалось нарисовать картинку PNG." : "Failed to render PNG summary card.", true);
                        return;
                    }
                    return apiFetch("/stats/export-png", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ pngBase64: dataUrl }),
                    })
                        .then((r) => r.json())
                        .then((res) => {
                            if (res && res.ok && !res.cancelled) {
                                const pathText = themeState.privacyMode
                                    ? maskSensitiveString(res.path || res.fileName || "", themeState.privacyHidePaths)
                                    : (res.path || res.fileName || "");
                                showBanner((ru ? "Карточка итогов недели сохранена: " : "Weekly summary PNG saved: ") + pathText, false);
                            } else if (res && res.error) {
                                showBanner(res.error, true);
                            }
                        });
                })
                .catch((err) => showBanner(String(err), true))
                .finally(() => { expBtn.disabled = false; });
        };
    }
    const rstBtn = document.getElementById("btn-stats-reset");
    if (rstBtn) {
        rstBtn.onclick = () => { statsConfirmReset = true; renderStatsDrawer(); };
    }
    const rstCancel = document.getElementById("btn-stats-reset-cancel");
    if (rstCancel) {
        rstCancel.onclick = () => { statsConfirmReset = false; renderStatsDrawer(); };
    }
    const rstOk = document.getElementById("btn-stats-reset-confirm");
    if (rstOk) {
        rstOk.onclick = () => {
            statsConfirmReset = false;
            apiFetch("/stats/reset", { method: "POST" })
                .then(() => loadUsageStats())
                .catch((err) => showBanner(String(err), true));
        };
    }
}

let isoGuideTab = "overview";

function renderIsolationDisclaimerModal() {
    const backdrop = document.getElementById("isolation-disclaimer-modal");
    if (!backdrop) return;
    if (!isoModalMode) {
        startHiddenClosingTransition(backdrop, 180);
        return;
    }
    cancelHiddenClosingTransition(backdrop);
    const ru = themeState.lang !== "en";
    const isConfirm = isoModalMode === "confirm";
    const badge = document.getElementById("iso-modal-badge");
    const title = document.getElementById("iso-modal-title");
    const lead = document.getElementById("iso-modal-lead");
    const tabsEl = document.getElementById("iso-guide-tabs");
    const colsBox = document.getElementById("iso-cols-box");
    const guideBody = document.getElementById("iso-guide-body");
    const yesHdr = document.getElementById("iso-yes-hdr");
    const yesList = document.getElementById("iso-yes-list");
    const noHdr = document.getElementById("iso-no-hdr");
    const noList = document.getElementById("iso-no-list");
    const chkRow = document.getElementById("iso-chk-row");
    const chk = document.getElementById("chk-iso-confirm");
    const chkLbl = document.getElementById("lbl-iso-confirm");
    const btnCancel = document.getElementById("btn-iso-cancel");
    const btnProceed = document.getElementById("btn-iso-proceed");

    if (badge) {
        badge.hidden = !isConfirm;
        badge.textContent = isConfirm ? (ru ? "Перед созданием профиля" : "Before Creating Account") : "";
    }
    if (title) {
        title.textContent = isConfirm
            ? (ru ? "Как разделяются аккаунты Antigravity" : "How Antigravity Separates Accounts")
            : (ru ? "Справка и устройство патча" : "Patch Architecture & Guide");
    }
    if (lead) {
        lead.hidden = !isConfirm;
        lead.textContent = isConfirm
            ? (ru
                ? "Каждый аккаунт изолируется локально на этом ПК, но не меняет интернет и не даёт защиты от банов Google."
                : "Accounts are isolated locally on this PC, without changing your network or preventing Google bans.")
            : "";
    }

    const tabIco = {
        overview: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
        acl: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>',
        vault: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg>',
        ui: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.77 1 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
    };

    if (tabsEl) {
        const gTabs = [
            { id: "overview", lbl: ru ? "Изоляция" : "Isolation" },
            { id: "acl", lbl: ru ? "Права Windows" : "Windows ACL" },
            { id: "vault", lbl: ru ? "Навыки и общие" : "Skills & Shared" },
            { id: "ui", lbl: ru ? "Фишки и сеть" : "UI & Network" },
        ];
        tabsEl.hidden = false;
        tabsEl.innerHTML = gTabs.map((x) => `<button type="button" class="stats-seg-btn${isoGuideTab === x.id ? " active" : ""}" data-iso-tab="${x.id}">${tabIco[x.id] || ""}<span>${esc(x.lbl)}</span></button>`).join("");
        tabsEl.querySelectorAll?.("[data-iso-tab]")?.forEach?.((btn) => {
            btn.onclick = () => {
                isoGuideTab = String(btn.getAttribute("data-iso-tab") || "overview");
                renderIsolationDisclaimerModal();
                const gb = document.getElementById("iso-guide-body");
                if (gb && !gb.hidden) triggerShellSwap(gb, "agy-shell-swap", 180);
                else {
                    const cb = document.getElementById("iso-cols-box");
                    if (cb && !cb.hidden) triggerShellSwap(cb, "agy-shell-swap", 180);
                }
            };
        });
    }

    if (yesHdr) yesHdr.textContent = ru ? "Что реально разделяется" : "Separated Per Account";
    if (yesList) {
        const htmlItems = ru
            ? [
                "<b>Входы в Google</b> — у каждого аккаунта своя вкладка и отдельная авторизация",
                "<b>Настройки и кэш</b> — хранятся в отдельных папках, а не в одной общей куче",
                "<b>Отдельный пользователь Windows</b> — скрытая учётная запись не видит файлы соседних аккаунтов",
                "<b>Тарифы и чаты</b> — у каждого входа свои лимиты, проекты и история диалогов",
            ]
            : [
                "<b>Google Logins</b> — each account keeps its own tab and separate sign-in session",
                "<b>Folders &amp; Caches</b> — saved separately for each profile on your PC",
                "<b>Separate Windows Account</b> — hidden OS profile keeps accounts from reading each other's files",
                "<b>Plans &amp; Chats</b> — separate quotas, linked workspaces, and chat history",
            ];
        yesList.innerHTML = htmlItems.map((t) => "<li>" + t + "</li>").join("");
    }
    if (noHdr) noHdr.textContent = ru ? "Важные ограничения" : "Important Limits";
    if (noList) {
        const htmlItems = ru
            ? [
                "<b>Интернет и IP общие</b> — если нужен другой IP для аккаунта, включайте свой VPN или прокси",
                "<b>Железо компьютера не меняется</b> — серийники диска, видеокарты и MAC-адрес остаются прежними",
                "<b>Нет защиты от банов Google</b> — если сервис ограничит аккаунт, патч его не спасёт",
                "<b>Доступ к закрытым папкам</b> — новые аккаунты не видят ваш Рабочий стол и Документы без разрешения",
            ]
            : [
                "<b>Shared Internet &amp; IP</b> — set up your own VPN or proxy if you need separate IPs",
                "<b>Real Hardware</b> — disk, GPU, MAC, and PC name are not spoofed",
                "<b>No Ban Protection</b> — Google limits and account bans still apply normally",
                "<b>Protected Folders</b> — new accounts cannot open your Desktop/Documents until allowed",
            ];
        noList.innerHTML = htmlItems.map((t) => "<li>" + t + "</li>").join("");
    }

    const activeTab = isConfirm && !isoGuideTab ? "overview" : isoGuideTab;
    if (colsBox) colsBox.hidden = activeTab !== "overview";
    if (guideBody) {
        const ico = {
            layers: '<span class="iso-guide-ico"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg></span>',
            shield: '<span class="iso-guide-ico"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg></span>',
            lock: '<span class="iso-guide-ico"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg></span>',
            folder: '<span class="iso-guide-ico"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg></span>',
            sync: '<span class="iso-guide-ico"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg></span>',
            edit: '<span class="iso-guide-ico"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg></span>',
            globe: '<span class="iso-guide-ico"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg></span>',
            eye: '<span class="iso-guide-ico"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg></span>',
            music: '<span class="iso-guide-ico"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg></span>',
            key: '<span class="iso-guide-ico"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M8 14h8"/></svg></span>',
        };
        const arrow = '<div class="iso-flow-arrow"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="13 6 19 12 13 18"/></svg></div>';
        let gHtml = "";
        if (activeTab === "overview") {
            gHtml = ru
                ? `<div class="iso-guide-card">
                    <div class="iso-guide-hdr">${ico.layers}<span>Как всё устроено на самом деле</span></div>
                    <div class="iso-guide-flow">
                        <div class="iso-flow-step"><span class="iso-flow-badge">Шаг 1</span><strong>Одно общее окно</strong><span>Вы видите все аккаунты вкладками сверху и экран выбора профиля</span></div>
                        ${arrow}
                        <div class="iso-flow-step"><span class="iso-flow-badge">Шаг 2</span><strong>Своя вкладка Google</strong><span>В каждой вкладке отдельный вход — почта и сессии не смешиваются</span></div>
                        ${arrow}
                        <div class="iso-flow-step"><span class="iso-flow-badge">Шаг 3</span><strong>Свой профиль Windows</strong><span>Помощник ИИ работает отдельно и не лезет в папки чужих аккаунтов</span></div>
                    </div>
                </div>
                <div class="iso-bento">
                    <div class="iso-guide-card accent">
                        <div class="iso-guide-hdr">${ico.shield}<span>Зачем нужен второй пользователь Windows</span></div>
                        <p class="iso-guide-p">Обычных вкладок мало: фоновый помощник ИИ всё равно читает настройки из вашей основной папки Windows. Отдельная скрытая учётная запись надёжно изолирует профили друг от друга.</p>
                    </div>
                    <div class="iso-guide-card">
                        <div class="iso-guide-hdr">${ico.lock}<span>Как изолировать даже основной аккаунт</span></div>
                        <p class="iso-guide-p">На карточке самого первого (основного) профиля есть кнопка со щитом — она переводит его в такой же изолированный режим, чтобы не смешивать с вашей обычной системой.</p>
                    </div>
                </div>`
                : `<div class="iso-guide-card">
                    <div class="iso-guide-hdr">${ico.layers}<span>How Everything Fits Together</span></div>
                    <div class="iso-guide-flow">
                        <div class="iso-flow-step"><span class="iso-flow-badge">Step 1</span><strong>One Window</strong><span>Manage all accounts as tabs and switch from the Picker</span></div>
                        ${arrow}
                        <div class="iso-flow-step"><span class="iso-flow-badge">Step 2</span><strong>Separate Google Tab</strong><span>Each tab has its own sign-in so Google sessions never mix</span></div>
                        ${arrow}
                        <div class="iso-flow-step"><span class="iso-flow-badge">Step 3</span><strong>Dedicated Windows Profile</strong><span>The AI helper stays inside its own profile and cannot read other accounts</span></div>
                    </div>
                </div>
                <div class="iso-bento">
                    <div class="iso-guide-card accent">
                        <div class="iso-guide-hdr">${ico.shield}<span>Why a Hidden Windows User?</span></div>
                        <p class="iso-guide-p">Browser tabs alone are not enough because the background AI service still reads your main Windows home folder. A separate Windows profile cleanly isolates files and logins.</p>
                    </div>
                    <div class="iso-guide-card">
                        <div class="iso-guide-hdr">${ico.lock}<span>Isolate Your Primary Account Too</span></div>
                        <p class="iso-guide-p">Click the shield icon on your first (Primary) account card to move it into its own isolated folder just like extra accounts.</p>
                    </div>
                </div>`;
        } else if (activeTab === "acl") {
            gHtml = ru
                ? `<div class="iso-bento">
                    <div class="iso-guide-card warn">
                        <div class="iso-guide-hdr">${ico.lock}<span>Подводный камень с правами на папки</span></div>
                        <p class="iso-guide-p">Даже если новый профиль считается администратором, сам редактор запускается в обычном режиме (без окна «Запуск от имени администратора»).</p>
                        <p class="iso-guide-p">Из-за правил безопасности Windows права «Администраторов» в таком режиме не срабатывают — новый аккаунт пустит в папку только если к ней есть общий доступ или вы выдали его вручную.</p>
                    </div>
                    <div class="iso-guide-card ok">
                        <div class="iso-guide-hdr">${ico.folder}<span>Какие папки открываются сразу, а какие нет</span></div>
                        <ul class="iso-guide-list">
                            <li><b>Работают сразу:</b> папки проектов на отдельном диске или вне вашего личного профиля, где открыт общий доступ для пользователей ПК.</li>
                            <li><b>Закрыты по умолчанию:</b> всё внутри вашего <b>Рабочего стола, Документов и Загрузок</b> — Windows защищает их от других учётных записей.</li>
                        </ul>
                    </div>
                </div>
                <div class="iso-guide-card">
                    <div class="iso-guide-hdr">${ico.sync}<span>Как открыть проект для другого аккаунта</span></div>
                    <div class="iso-pill-row">
                        <span class="iso-chip-demo ok">✓ готов — можно сразу открывать</span>
                        <span class="iso-chip-demo warn">! нет прав — папка закрыта системой</span>
                        <span class="iso-chip-demo">+ добавить — ещё не привязан к профилю</span>
                    </div>
                    <p class="iso-guide-p">Откройте <b>«Навыки → Проекты и доступ»</b>, отметьте нужные аккаунты и нажмите <b>«Применить к выбранным»</b>. История чатов не переносится — переносится только ссылка на папку и выдаётся доступ Windows. Для любой другой папки есть кнопка с папкой прямо на карточке аккаунта.</p>
                </div>`
                : `<div class="iso-bento">
                    <div class="iso-guide-card warn">
                        <div class="iso-guide-hdr">${ico.lock}<span>The Folder Permission Catch</span></div>
                        <p class="iso-guide-p">Even when an extra Windows account is in the Administrators group, Antigravity runs as a normal (non-elevated) app — so Windows ignores generic Administrator rights unless the folder grants regular user access.</p>
                    </div>
                    <div class="iso-guide-card ok">
                        <div class="iso-guide-hdr">${ico.folder}<span>Which Folders Work Right Away</span></div>
                        <ul class="iso-guide-list">
                            <li><b>Ready right away:</b> project folders on secondary drives or shared workspace directories.</li>
                            <li><b>Blocked by default:</b> your personal <b>Desktop, Documents, and Downloads</b> folders.</li>
                        </ul>
                    </div>
                </div>
                <div class="iso-guide-card">
                    <div class="iso-guide-hdr">${ico.sync}<span>Sharing Projects Without Mixing Chats</span></div>
                    <div class="iso-pill-row">
                        <span class="iso-chip-demo ok">✓ ready — accessible now</span>
                        <span class="iso-chip-demo warn">! no access — Windows blocked it</span>
                        <span class="iso-chip-demo">+ add — not linked yet</span>
                    </div>
                    <p class="iso-guide-p">Open <b>Skills → Projects &amp; Access</b>, select target accounts, and click <b>Apply to Selected</b>. Only the folder link and Windows permission are added — chat history stays private.</p>
                </div>`;
        } else if (activeTab === "vault") {
            gHtml = ru
                ? `<div class="iso-guide-card">
                    <div class="iso-guide-hdr">${ico.layers}<span>Как устроены общие правила и навыки</span></div>
                    <div class="iso-guide-flow">
                        <div class="iso-flow-step"><span class="iso-flow-badge">Общая копилка</span><strong>Для всех сразу</strong><span>Здесь хранятся общие навыки, плагины и правила для ИИ</span></div>
                        ${arrow}
                        <div class="iso-flow-step"><span class="iso-flow-badge">Режим «Общие»</span><strong>Обновляются сами</strong><span>Любая правка общих правил сразу прилетает в эти аккаунты</span></div>
                        <div class="iso-flow-step"><span class="iso-flow-badge">Режим «Свои»</span><strong>Живут отдельно</strong><span>Общие обновления никогда не перезапишут такой аккаунт</span></div>
                    </div>
                </div>
                <div class="iso-bento">
                    <div class="iso-guide-card accent">
                        <div class="iso-guide-hdr">${ico.edit}<span>Как переименовать профиль и юзера Windows</span></div>
                        <ul class="iso-guide-list">
                            <li><b>Карандаш ✎ на карточке:</b> быстро меняет только видимое имя внутри программы (удобно, но Windows-профиль остаётся со старым именем).</li>
                            <li><b>«Навыки → Переименовать»:</b> позволяет сменить не только подпись, но и саму учётную запись Windows (с подтверждением прав администратора).</li>
                            <li><b>При создании:</b> введённое вами имя сразу превращается в аккуратное имя пользователя Windows.</li>
                        </ul>
                    </div>
                    <div class="iso-guide-card">
                        <div class="iso-guide-hdr">${ico.sync}<span>История правок и безопасность</span></div>
                        <ul class="iso-guide-list">
                            <li><b>Ничего не пропадёт:</b> перед любой заменой правил старая версия автоматически сохраняется — можно откатить назад в один клик.</li>
                            <li><b>Личное не копируется:</b> ваши чаты и секретные ключи никогда не переезжают между профилями сами.</li>
                        </ul>
                    </div>
                </div>`
                : `<div class="iso-guide-card">
                    <div class="iso-guide-hdr">${ico.layers}<span>How Shared Skills &amp; Rules Work</span></div>
                    <div class="iso-guide-flow">
                        <div class="iso-flow-step"><span class="iso-flow-badge">Shared Library</span><strong>One Place</strong><span>Holds your shared skills, plugins, and AI rules</span></div>
                        ${arrow}
                        <div class="iso-flow-step"><span class="iso-flow-badge">Shared Mode</span><strong>Auto-Updated</strong><span>Changes to Shared rules apply to these accounts automatically</span></div>
                        <div class="iso-flow-step"><span class="iso-flow-badge">Own Mode</span><strong>Untouched</strong><span>Shared updates never overwrite this profile</span></div>
                    </div>
                </div>
                <div class="iso-bento">
                    <div class="iso-guide-card accent">
                        <div class="iso-guide-hdr">${ico.edit}<span>Two Ways to Rename Accounts</span></div>
                        <ul class="iso-guide-list">
                            <li><b>Pencil ✎ on card:</b> updates only the visible label inside the app (no Windows prompt).</li>
                            <li><b>Skills Hub → Rename:</b> lets you rename both the display name and the Windows account via admin confirmation.</li>
                            <li><b>New profiles:</b> your label automatically shapes the new Windows profile name.</li>
                        </ul>
                    </div>
                    <div class="iso-guide-card">
                        <div class="iso-guide-hdr">${ico.sync}<span>Rule History &amp; Privacy</span></div>
                        <ul class="iso-guide-list">
                            <li><b>Permanent backups:</b> previous rule versions are saved automatically before any overwrite, ready to restore anytime.</li>
                            <li><b>Never copied:</b> chats and private tokens stay isolated per account.</li>
                        </ul>
                    </div>
                </div>`;
        } else {
            gHtml = ru
                ? `<div class="iso-bento">
                    <div class="iso-guide-card warn">
                        <div class="iso-guide-hdr">${ico.globe}<span>Прокси и сеть (честно)</span></div>
                        <p class="iso-guide-p">Внутри патча <b>нет</b> встроенного VPN или обходов блокировок. Но если у вас на ПК уже работает ваш прокси или системный VPN, патч аккуратно пробрасывает его в дополнительные аккаунты, чтобы они тоже видели сеть.</p>
                    </div>
                    <div class="iso-guide-card">
                        <div class="iso-guide-hdr">${ico.eye}<span>Режим приватности (для стримов и скринов)</span></div>
                        <ul class="iso-guide-list">
                            <li><b>Размытие или скрытие:</b> прячет имена, почты и личные пути к диску — даже если вы сами переименовали аккаунт.</li>
                            <li><b>Картинка со статистикой за неделю:</b> при сохранении в файл всегда затирает личные данные.</li>
                        </ul>
                    </div>
                    <div class="iso-guide-card accent">
                        <div class="iso-guide-hdr">${ico.music}<span>Темы, плеер и эффекты</span></div>
                        <p class="iso-guide-p">Вверху рядом с кнопками окна живёт мини-плеер (с текстом песен и эквалайзером), а в <b>«Персонализации»</b> внутри редактора можно поставить видео-обои, шейдеры, погоду со звуком, 3D-наклон и звуки интерфейса.</p>
                    </div>
                    <div class="iso-guide-card">
                        <div class="iso-guide-hdr">${ico.key}<span>Горячие клавиши Windows</span></div>
                        <p class="iso-guide-p">По желанию включаются в Настройках:</p>
                        <div class="iso-kbd-row">
                            <span class="iso-kbd-item"><kbd class="iso-kbd">Alt+Shift+1..9</kbd> вкладки</span>
                            <span class="iso-kbd-item"><kbd class="iso-kbd">Alt+Shift+P</kbd> приватность</span>
                            <span class="iso-kbd-item"><kbd class="iso-kbd">Alt+Shift+Space</kbd> окно</span>
                        </div>
                    </div>
                </div>`
                : `<div class="iso-bento">
                    <div class="iso-guide-card warn">
                        <div class="iso-guide-hdr">${ico.globe}<span>Proxy &amp; Network (No Built-in VPN)</span></div>
                        <p class="iso-guide-p">The patch has no built-in VPN or anti-block bypasses, but if you run your own system or local proxy, it forwards it cleanly into extra accounts so they keep network access.</p>
                    </div>
                    <div class="iso-guide-card">
                        <div class="iso-guide-hdr">${ico.eye}<span>Privacy Mode (For Streams &amp; Screenshots)</span></div>
                        <ul class="iso-guide-list">
                            <li><b>Blur or mask:</b> hides Google names, custom account labels, emails, and user folder paths.</li>
                            <li><b>Weekly summary image:</b> always masks account names before exporting.</li>
                        </ul>
                    </div>
                    <div class="iso-guide-card accent">
                        <div class="iso-guide-hdr">${ico.music}<span>Player, Wallpapers &amp; Effects</span></div>
                        <p class="iso-guide-p">Topbar mini-player with synced lyrics, plus IDE Personalization for video/shader wallpapers, 3D parallax, weather effects, and UI sounds.</p>
                    </div>
                    <div class="iso-guide-card">
                        <div class="iso-guide-hdr">${ico.key}<span>Global Shortcuts</span></div>
                        <div class="iso-kbd-row">
                            <span class="iso-kbd-item"><kbd class="iso-kbd">Alt+Shift+1..9</kbd> tabs</span>
                            <span class="iso-kbd-item"><kbd class="iso-kbd">Alt+Shift+P</kbd> privacy</span>
                            <span class="iso-kbd-item"><kbd class="iso-kbd">Alt+Shift+Space</kbd> focus</span>
                        </div>
                    </div>
                </div>`;
        }
        guideBody.innerHTML = gHtml;
        guideBody.hidden = false;
    }

    if (chkRow) chkRow.hidden = !isConfirm;
    if (chkLbl) {
        chkLbl.textContent = ru
            ? "Я понимаю, что разделяются только файлы и сессии на ПК, и сам отвечаю за свои аккаунты."
            : "I understand that only files and sessions on this PC are separated, and I take responsibility for using multiple accounts.";
    }
    if (btnCancel) {
        btnCancel.style.display = isConfirm ? "" : "none";
        btnCancel.textContent = ru ? "Отмена" : "Cancel";
    }
    if (btnProceed) {
        btnProceed.textContent = isConfirm
            ? (ru ? "Понятно, создать аккаунт" : "Got it, Create Account")
            : (ru ? "Понятно" : "Got it");
        btnProceed.disabled = isConfirm ? !(chk && chk.checked) : false;
    }
    backdrop.hidden = false;
}

function openIsolationDisclaimerModal(mode, addLabel = "", tab = "overview") {
    isoModalMode = mode;
    isoGuideTab = tab || "overview";
    pendingAddLabel = mode === "confirm" ? String(addLabel || "") : null;
    const chk = document.getElementById("chk-iso-confirm");
    if (chk) chk.checked = false;
    renderIsolationDisclaimerModal();
}

function closeIsolationDisclaimerModal(restoreInput = false) {
    if (restoreInput && typeof pendingAddLabel === "string" && pendingAddLabel) {
        const inp = document.getElementById("new-label");
        if (inp && !inp.value) inp.value = pendingAddLabel;
    }
    isoModalMode = null;
    pendingAddLabel = null;
    renderIsolationDisclaimerModal();
}

function computeShellRuleMetrics(text) {
    const str = String(text || "");
    const byteLength = typeof TextEncoder !== "undefined" ? new TextEncoder().encode(str).length : str.length;
    const estTokens = str ? Math.max(1, Math.ceil(str.length / 4)) : 0;
    return {
        byteLength,
        maxBytes: 24000,
        estTokens,
        tokenBudget: 20000,
        overByteLimit: byteLength > 24000,
        overTokenBudget: estTokens > 20000,
    };
}

const shellCselectCloseTimers = new WeakMap();
function finishCloseShellCselectMenu(m) {
    if (!m) return;
    const prevTid = shellCselectCloseTimers.get(m);
    if (prevTid) { clearTimeout(prevTid); shellCselectCloseTimers.delete(m); }
    const wasOpen = Boolean(m.classList && m.classList.contains("open"));
    m.classList.remove("open");
    if (wasOpen && !isPickerReducedMotion() && typeof setTimeout === "function") {
        m.classList.add("closing");
        shellCselectCloseTimers.set(m, setTimeout(() => {
            shellCselectCloseTimers.delete(m);
            m.classList.remove("closing", "flip-up");
        }, 150));
    } else {
        m.classList.remove("closing", "flip-up");
    }
    m.closest?.(".shell-cselect")?.classList?.remove("open");
}

function openShellCselectMenu(menu, triggerBtn, willOpen) {
    if (!menu) return;
    const wrap = menu.closest(".shell-cselect");
    let shouldFlip = false;
    if (willOpen) {
        // Batch geometry reads BEFORE closeShellCselectMenus() DOM writes to prevent forced synchronous reflow
        try {
            const btnRect = (triggerBtn || wrap)?.getBoundingClientRect?.();
            const container = wrap?.closest(".vault-body, .vault-modal-card, main, .page");
            const cRect = container?.getBoundingClientRect?.();
            const vh = window.innerHeight || 800;
            const lowBound = Math.min(cRect ? cRect.bottom : vh, vh);
            const highBound = Math.max(cRect ? cRect.top : 0, 0);
            if (btnRect) {
                const spaceBelow = lowBound - btnRect.bottom;
                const spaceAbove = btnRect.top - highBound;
                if (spaceBelow < 235 && spaceAbove > spaceBelow) shouldFlip = true;
            }
        } catch {}
    }
    closeShellCselectMenus(willOpen ? menu.id : "");
    if (willOpen) {
        const prevTid = shellCselectCloseTimers.get(menu);
        if (prevTid) { clearTimeout(prevTid); shellCselectCloseTimers.delete(menu); }
        menu.classList.remove("closing");
        menu.classList.toggle("flip-up", shouldFlip);
        menu.classList.add("open");
        wrap?.classList?.add("open");
        triggerBtn?.setAttribute("aria-expanded", "true");
    } else {
        finishCloseShellCselectMenu(menu);
        triggerBtn?.setAttribute("aria-expanded", "false");
    }
}

function closeShellCselectMenus(exceptMenuId = "") {
    for (const m of document.querySelectorAll(".shell-cselect-menu.open")) {
        if (exceptMenuId && m.id === exceptMenuId) continue;
        finishCloseShellCselectMenu(m);
    }
    for (const b of document.querySelectorAll(".shell-cselect-btn[aria-expanded='true']")) {
        const wrap = b.closest(".shell-cselect");
        const menu = wrap?.querySelector(".shell-cselect-menu");
        if (exceptMenuId && menu?.id === exceptMenuId) continue;
        b.setAttribute("aria-expanded", "false");
    }
}

document.addEventListener("click", (e) => {
    if (!e.target?.closest?.(".shell-cselect")) closeShellCselectMenus();
});

function isVaultHubBusyInteracting() {
    if (!vaultHubState.open) return false;
    const card = document.getElementById("vault-hub-card");
    if (!card) return false;
    if (vaultHubState.renameOpen || vaultHubState.copyBoxOpen) return true;
    const active = typeof document !== "undefined" ? document.activeElement : null;
    if (active && card.contains?.(active)) {
        const tag = String(active.tagName || "").toUpperCase();
        if (tag === "TEXTAREA" || tag === "INPUT" || tag === "SELECT") return true;
    }
    if (card.querySelector?.(".shell-cselect-menu.open")) return true;
    return false;
}

let _vaultHubDataSeq = 0;
let _lastVaultHubDataSig = "";
function loadVaultHubData(opts = {}) {
    const seq = ++_vaultHubDataSeq;
    const background = Boolean(opts && opts.background);
    return Promise.all([
        apiFetch("/vault/tree").then((r) => r.json()).catch(() => null),
        apiFetch("/vault/projects").then((r) => r.json()).catch(() => ({ projects: [] })),
    ]).then(([treeRes, projRes]) => {
        if (seq !== _vaultHubDataSeq) return;
        let nextSig = "";
        try { nextSig = JSON.stringify([treeRes, projRes]); } catch {}
        const changed = !nextSig || nextSig !== _lastVaultHubDataSig;
        if (nextSig) _lastVaultHubDataSig = nextSig;
        if (treeRes && treeRes.ok) vaultHubState.tree = treeRes;
        if (projRes && Array.isArray(projRes.projects)) vaultHubState.projects = projRes.projects;
        if (changed && vaultHubState.open && (!background || (!isVaultHubBusyInteracting() && !(vaultHubState.tab === "rules" && document.getElementById("vh-rule-text"))))) {
            renderVaultHubModal();
        }
    });
}

function loadVaultRuleHistory(scope, profileId, projectRoot, relPath) {
    const seq = ++_vaultHistorySeq;
    const qs = `?scope=${encodeURIComponent(scope)}&profileId=${encodeURIComponent(profileId || "default")}&projectRoot=${encodeURIComponent(projectRoot || "")}&relPath=${encodeURIComponent(relPath)}`;
    return apiFetch("/vault/history" + qs)
        .then((r) => r.json())
        .then((res) => {
            if (seq !== _vaultHistorySeq) return;
            vaultHubState.historyVersions = res && res.ok && Array.isArray(res.versions) ? res.versions : [];
            if (vaultHubState.open) renderVaultHubModal();
        })
        .catch(() => {});
}

function loadVaultRuleFile(scope, profileId, relPath, projectRoot = "") {
    const seq = ++_vaultRuleLoadSeq;
    const histSeq = ++_vaultHistorySeq;
    vaultHubState.ruleScope = scope;
    vaultHubState.ruleProfileId = profileId || "default";
    vaultHubState.ruleProjectRoot = projectRoot || "";
    vaultHubState.ruleRelPath = relPath;
    vaultHubState.fileNotice = "";
    vaultHubState.fileNoticeHtml = "";
    vaultHubState.historyPreviewId = "";
    const qs = `?scope=${encodeURIComponent(scope)}&profileId=${encodeURIComponent(vaultHubState.ruleProfileId)}&projectRoot=${encodeURIComponent(vaultHubState.ruleProjectRoot)}&relPath=${encodeURIComponent(relPath)}`;
    return Promise.all([
        apiFetch("/vault/file" + qs).then((r) => r.json()),
        relPath.toLowerCase().endsWith(".md")
            ? apiFetch("/vault/history" + qs).then((r) => r.json()).catch(() => ({ ok: false }))
            : Promise.resolve({ ok: true, versions: [] }),
    ])
        .then(([res, histRes]) => {
            if (seq !== _vaultRuleLoadSeq) return;
            if (res && res.ok) {
                vaultHubState.ruleContent = String(res.content || "");
                const notes = [];
                const notesHtml = [];
                if (res.secretsRedactedCount > 0) {
                    const secMsg = themeState.lang !== "en" ? `Ключи и пароли скрыты для безопасности (${res.secretsRedactedCount})` : `Secrets hidden for safety (${res.secretsRedactedCount})`;
                    notes.push(secMsg);
                    notesHtml.push(esc(secMsg));
                }
                if (Array.isArray(res.hardcodedUserPaths) && res.hardcodedUserPaths.length) {
                    const prefix = themeState.lang !== "en" ? "Найдены пути к личной папке пользователя (другие аккаунты не смогут их открыть): " : "Personal user folder paths found (other accounts cannot open them): ";
                    const rawList = res.hardcodedUserPaths.join(", ");
                    const dispPaths = themeState.privacyMode
                        ? res.hardcodedUserPaths.map((p) => (typeof maskSensitiveString === "function" ? maskSensitiveString(String(p), themeState.privacyHidePaths) : "***"))
                        : res.hardcodedUserPaths.map(String);
                    notes.push(prefix + dispPaths.join(", "));
                    if (themeState.privacyMode && themeState.privacyHideStyle !== "mask") {
                        notesHtml.push(esc(prefix) + `<span class="vault-priv">${esc(rawList)}</span>`);
                    } else {
                        notesHtml.push(esc(prefix + dispPaths.join(", ")));
                    }
                }
                vaultHubState.fileNotice = notes.join(" · ");
                vaultHubState.fileNoticeHtml = notesHtml.join(" · ");
                if (histSeq === _vaultHistorySeq) {
                    vaultHubState.historyVersions = histRes && histRes.ok && Array.isArray(histRes.versions) ? histRes.versions : [];
                }
            } else {
                vaultHubState.ruleContent = "";
                vaultHubState.historyVersions = [];
                vaultHubState.msg = res?.error || "Load failed";
                vaultHubState.msgErr = true;
            }
        })
        .catch((err) => {
            if (seq !== _vaultRuleLoadSeq) return;
            vaultHubState.ruleContent = "";
            vaultHubState.historyVersions = [];
            vaultHubState.msg = String(err);
            vaultHubState.msgErr = true;
        })
        .finally(() => {
            if (seq === _vaultRuleLoadSeq && vaultHubState.open) renderVaultHubModal();
        });
}

function openVaultHubModal(tab = "skills") {
    vaultHubState.open = true;
    vaultHubState.tab = ["skills", "rules", "projects"].includes(tab) ? tab : "skills";
    vaultHubState.msg = "";
    vaultHubState.msgErr = false;
    vaultHubState.copyBoxOpen = false;
    vaultHubState.copySource = null;
    renderVaultHubModal();
    void loadVaultHubData();
    if (vaultHubState.tab === "rules") {
        void loadVaultRuleFile(vaultHubState.ruleScope, vaultHubState.ruleProfileId, vaultHubState.ruleRelPath, vaultHubState.ruleProjectRoot);
    }
}

function closeVaultHubModal() {
    vaultHubState.open = false;
    const bd = document.getElementById("vault-hub-modal");
    if (bd) startHiddenClosingTransition(bd, 180);
}

function formatVaultAccountLabel(accId, ru) {
    const allAccs = (snapshot.accounts && snapshot.accounts.length) ? snapshot.accounts : (vaultHubState.tree?.accounts || []);
    const idx = allAccs.findIndex((a) => a && a.id === accId);
    const acc = (idx >= 0 ? allAccs[idx] : null) || { id: accId };
    const custom = String(acc.customLabel || "").trim();
    const disp = String(acc.displayName || "").trim();
    const email = String(acc.email || "").trim();
    if (themeState.privacyMode) {
        if (themeState.privacyHideStyle !== "mask") {
            if (custom) return custom;
            if (disp) return disp;
            if (email) return email;
        }
        if (accId === "default") return ru ? "Основной" : "Primary";
        return idx >= 0 ? (ru ? `Аккаунт #${idx + 1}` : `Account #${idx + 1}`) : accId;
    }
    if (custom) return custom;
    if (disp && email && disp !== email) return `${disp} (${email})`;
    return disp || email || (accId === "default" ? (ru ? "Основной" : "Primary") : (idx >= 0 ? (ru ? `Аккаунт #${idx + 1}` : `Account #${idx + 1}`) : accId));
}

function renderVaultAccountLabelHtml(accId, ru) {
    const allAccs = (snapshot.accounts && snapshot.accounts.length) ? snapshot.accounts : (vaultHubState.tree?.accounts || []);
    const acc = allAccs.find((a) => a && a.id === accId) || { id: accId };
    const hasIdentity = Boolean(String(acc.customLabel || acc.displayName || acc.email || "").trim());
    const lbl = formatVaultAccountLabel(accId, ru);
    if (themeState.privacyMode && themeState.privacyHideStyle !== "mask" && hasIdentity) {
        return `<span class="vault-priv">${esc(lbl)}</span>`;
    }
    return esc(lbl);
}

function formatVaultHistoryReason(reason, ru) {
    const mapRu = {
        "save": "Сохранено",
        "before-edit": "До правки",
        "pre-overwrite": "Перед заменой",
        "pre-rollback": "Перед откатом",
        "rollback": "Откат",
        "copy": "Копия",
        "sync": "Синхронизация",
    };
    const mapEn = {
        "save": "Saved",
        "before-edit": "Before edit",
        "pre-overwrite": "Before overwrite",
        "pre-rollback": "Before rollback",
        "rollback": "Rollback",
        "copy": "Copy",
        "sync": "Sync",
    };
    return (ru ? mapRu : mapEn)[reason] || reason || (ru ? "Версия" : "Version");
}

function formatVaultTs(ts, ru) {
    try {
        return new Date(Number(ts || 0)).toLocaleString(ru ? "ru-RU" : "en-US", {
            year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
        });
    } catch {
        return "";
    }
}

function getRuleFileOptionsForContext(ru) {
    const accounts = snapshot.accounts || [];
    const projects = vaultHubState.projects || [];
    const activePid = vaultHubState.ctxMode === "profile" ? vaultHubState.ctxProfileId : "";
    const opts = [
        { scope: "shared", profileId: "default", projectRoot: "", relPath: "rules/GEMINI.md", lbl: ru ? "Общие правила · GEMINI.md" : "Shared Rules · GEMINI.md" },
        { scope: "shared", profileId: "default", projectRoot: "", relPath: "rules/AGENTS.md", lbl: ru ? "Общие правила · AGENTS.md" : "Shared Rules · AGENTS.md" },
    ];
    for (const o of opts) o.lblHtml = esc(o.lbl);
    const orderedAccs = activePid
        ? accounts.slice().sort((a, b) => (a.id === activePid ? -1 : b.id === activePid ? 1 : 0))
        : accounts;
    for (const acc of orderedAccs) {
        const title = formatVaultAccountLabel(acc.id, ru);
        const titleHtml = renderVaultAccountLabelHtml(acc.id, ru);
        opts.push({ scope: "profile", profileId: acc.id, projectRoot: "", relPath: "GEMINI.md", lbl: `${title} · GEMINI.md`, lblHtml: `${titleHtml} · GEMINI.md` });
        opts.push({ scope: "profile", profileId: acc.id, projectRoot: "", relPath: "config/GEMINI.md", lbl: `${title} · config/GEMINI.md`, lblHtml: `${titleHtml} · config/GEMINI.md` });
        opts.push({ scope: "profile", profileId: acc.id, projectRoot: "", relPath: "config/mcp_config.json", lbl: `${title} · config/mcp_config.json`, lblHtml: `${titleHtml} · config/mcp_config.json` });
        opts.push({ scope: "profile", profileId: acc.id, projectRoot: "", relPath: "config/hooks.json", lbl: `${title} · config/hooks.json`, lblHtml: `${titleHtml} · config/hooks.json` });
    }
    const filteredProjs = activePid
        ? projects.filter((p) => Array.isArray(p.profiles) && p.profiles.includes(activePid))
        : projects;
    for (const pr of filteredProjs) {
        if (!pr.folderPath) continue;
        const agLbl = `${ru ? "Проект" : "Project"} «${pr.name || pr.id}» · AGENTS.md`;
        const gmLbl = `${ru ? "Проект" : "Project"} «${pr.name || pr.id}» · GEMINI.md`;
        opts.push({ scope: "project", profileId: activePid || "default", projectRoot: pr.folderPath, relPath: "AGENTS.md", lbl: agLbl, lblHtml: esc(agLbl) });
        opts.push({ scope: "project", profileId: activePid || "default", projectRoot: pr.folderPath, relPath: "GEMINI.md", lbl: gmLbl, lblHtml: esc(gmLbl) });
    }
    return opts;
}

function renderVaultCopyBoxHtml(accounts, ru) {
    if (!vaultHubState.copyBoxOpen || !vaultHubState.copySource) return "";
    const src = vaultHubState.copySource;
    const sharedLbl = ru ? "Общие для всех" : "Shared for All";
    const targets = [{ id: "shared", lbl: sharedLbl, lblHtml: esc(sharedLbl) }];
    for (const acc of accounts) {
        if (src.sourceScope === "profile" && acc.id === src.sourceProfileId) continue;
        targets.push({ id: acc.id, lbl: formatVaultAccountLabel(acc.id, ru), lblHtml: renderVaultAccountLabelHtml(acc.id, ru) });
    }
    return `<div class="vault-copy-box">
        <div class="vault-row"><b>${ru ? `Скопировать «${src.titleHtml || esc(src.title || src.relPath)}» в:` : `Copy "${src.titleHtml || esc(src.title || src.relPath)}" to:`}</b><button type="button" class="btn btn-sm" id="btn-vh-copy-cancel">×</button></div>
        <div class="vault-check-grid">${targets.map((tg) => `<label class="vault-check-pill"><input type="checkbox" class="vh-copy-chk" data-target-id="${esc(tg.id)}"${vaultHubState.copyTargets[tg.id] ? " checked" : ""}><span>${tg.lblHtml || esc(tg.lbl)}</span></label>`).join("")}</div>
        <div class="vault-row" style="justify-content:flex-end;">
            <button type="button" class="btn btn-sm" id="btn-vh-copy-all">${esc(ru ? "Выбрать все профили" : "Select All Profiles")}</button>
            <button type="button" class="btn btn-sm btn-primary" id="btn-vh-copy-apply">${esc(ru ? "Скопировать" : "Copy Now")}</button>
        </div>
    </div>`;
}

function renderVaultHubModal() {
    const backdrop = document.getElementById("vault-hub-modal");
    const card = document.getElementById("vault-hub-card");
    if (!backdrop || !card) return;
    if (!vaultHubState.open) {
        startHiddenClosingTransition(backdrop, 180);
        return;
    }
    cancelHiddenClosingTransition(backdrop);
    backdrop.hidden = false;

    const ru = themeState.lang !== "en";
    const t = vaultHubState.tab;
    const accounts = snapshot.accounts || [];
    const tree = vaultHubState.tree || {};
    const shared = tree.shared || {};
    const profMap = tree.profiles || {};
    const sharedPathDisplay = themeState.privacyMode
        ? maskSensitiveString(tree.sharedDir || "", themeState.privacyHidePaths)
        : (tree.sharedDir || "");

    const ctxOpts = [
        { val: "shared:", lblHtml: esc(ru ? "Общие для всех" : "Shared for All") },
        ...accounts.map((acc) => ({ val: `profile:${acc.id}`, lblHtml: renderVaultAccountLabelHtml(acc.id, ru) })),
    ];
    const curCtxVal = vaultHubState.ctxMode === "profile" ? `profile:${vaultHubState.ctxProfileId}` : "shared:";
    const activeCtxOpt = ctxOpts.find((o) => o.val === curCtxVal) || ctxOpts[0];

    const tabItems = [
        { id: "skills", lbl: ru ? "Навыки и расширения" : "Skills & Extensions" },
        { id: "rules", lbl: ru ? "Правила для ИИ" : "AI Rules" },
        { id: "projects", lbl: ru ? "Проекты и доступ" : "Projects & Access" },
    ];

    let html = "";
    html += `<div class="iso-modal-head">
        <div class="iso-modal-title-wrap"><h2>${esc(ru ? "Навыки, правила и проекты" : "Skills, Rules & Projects")}</h2></div>
        <div class="vault-head-controls">
            <div class="shell-cselect" id="vh-ctx-cselect" style="min-width:200px;max-width:270px;">
                <button type="button" class="shell-cselect-btn" id="vh-ctx-btn" aria-haspopup="listbox" aria-expanded="false" style="height:2.2em;">
                    <span>${activeCtxOpt.lblHtml}</span>
                    <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
                </button>
                <div class="shell-cselect-menu" id="vh-ctx-menu" role="listbox">${ctxOpts.map((o) => `<button type="button" class="shell-cselect-opt${o.val === activeCtxOpt.val ? " active" : ""}" data-vh-ctx="${esc(o.val)}">${o.lblHtml}</button>`).join("")}</div>
            </div>
            <button class="icon-btn" id="btn-vh-close" type="button" aria-label="Close">×</button>
        </div>
    </div>`;
    html += `<div class="vault-tabs">${tabItems.map((x) => `<button type="button" class="stats-seg-btn${t === x.id ? " active" : ""}" data-vh-tab="${x.id}">${esc(x.lbl)}</button>`).join("")}</div>`;

    let ruleFileOpts = [];
    let activeRuleOpt = null;
    let ruleMetrics = null;
    let isJsonAudit = false;
    if (t === "rules") {
        ruleMetrics = computeShellRuleMetrics(vaultHubState.ruleContent);
        ruleFileOpts = getRuleFileOptionsForContext(ru);
        const curRuleKey = `${vaultHubState.ruleScope}:${vaultHubState.ruleProfileId}:${vaultHubState.ruleProjectRoot}:${vaultHubState.ruleRelPath}`;
        activeRuleOpt = ruleFileOpts.find((o) => `${o.scope}:${o.profileId}:${o.projectRoot}:${o.relPath}` === curRuleKey) || ruleFileOpts[0];
        const fillPct = Math.min(100, Math.round((ruleMetrics.byteLength / 24000) * 100));
        const fillCls = (ruleMetrics.overByteLimit || ruleMetrics.overTokenBudget) ? "over" : (fillPct > 80 ? "warn" : "");
        isJsonAudit = vaultHubState.ruleRelPath.toLowerCase().endsWith(".json");
        html += `<div class="vault-toolbar">
            <div class="shell-cselect" id="vh-rule-cselect" style="flex:1;min-width:240px;">
                <button type="button" class="shell-cselect-btn" id="vh-rule-btn" aria-haspopup="listbox" aria-expanded="false">
                    <span>${activeRuleOpt ? (activeRuleOpt.lblHtml || esc(activeRuleOpt.lbl)) : esc(vaultHubState.ruleRelPath)}</span>
                    <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
                </button>
                <div class="shell-cselect-menu" id="vh-rule-menu" role="listbox">${ruleFileOpts.map((o, idx) => `<button type="button" class="shell-cselect-opt${activeRuleOpt === o ? " active" : ""}" data-vh-file-idx="${idx}">${o.lblHtml || esc(o.lbl)}</button>`).join("")}</div>
            </div>
            <div class="vault-meter-wrap">
                <div class="vault-meter-track"><div class="vault-meter-fill ${fillCls}" id="vh-meter-fill" style="width:100%;transform:scaleX(${(fillPct / 100).toFixed(4)});"></div></div>
                <span id="vh-rule-meter" class="vault-muted">${ruleMetrics.byteLength} / 24000 ${ru ? "байт" : "B"}</span>
            </div>
        </div>`;
    }

    html += `<div class="vault-body">`;

    if (t === "skills") {
        const shSkills = shared.skills || [];
        const shPlugins = shared.plugins || [];
        const shHooks = shared.hooks || [];
        const shRules = shared.rules || [];
        const allSharedItems = [
            ...shSkills.map((x) => ({ ...x, cat: "skills", catLbl: ru ? "Навык" : "Skill" })),
            ...shPlugins.map((x) => ({ ...x, cat: "plugins", catLbl: ru ? "Плагин" : "Plugin" })),
            ...shHooks.map((x) => ({ ...x, cat: "hooks", catLbl: ru ? "Хук" : "Hook" })),
            ...shRules.map((x) => ({ ...x, cat: "rules", catLbl: ru ? "Правило" : "Rule" })),
        ];

        if (vaultHubState.ctxMode === "shared") {
            html += `<div class="vault-box">
                <div class="vault-row">
                    <b>${esc(ru ? "Общая папка для всех аккаунтов" : "Shared Folder for All Accounts")}</b>
                    <div style="display:flex;gap:6px;flex-wrap:wrap;">
                        <button type="button" class="btn btn-sm" id="btn-vh-open-dir">${esc(ru ? "Открыть папку" : "Open Folder")}</button>
                        <button type="button" class="btn btn-sm btn-primary" id="btn-vh-sync-now">${esc(ru ? "Синхронизировать все общие" : "Sync All Shared")}</button>
                    </div>
                </div>
                <div class="vault-muted">${esc(ru ? "Изменения в «Общих» сразу применяются ко всем аккаунтам с режимом «Общие». Аккаунты в режиме «Свои» не затрагиваются." : "Changes in Shared automatically apply to accounts in Shared mode. Accounts in Own mode are kept separate.")} · ${esc(sharedPathDisplay || (ru ? "Общая папка" : "Shared Folder"))}</div>
                <label style="display:flex;align-items:center;gap:7px;font-size:0.83em;cursor:pointer;">
                    <input type="checkbox" id="chk-vh-auto-apply"${tree.autoApplySharedOnNew ? " checked" : ""}>
                    <span>${esc(ru ? "Автоматически применять общие навыки и правила к новым аккаунтам" : "Automatically apply shared skills & rules to new accounts")}</span>
                </label>`;
            if (allSharedItems.length) {
                for (const item of allSharedItems) {
                    html += `<div class="vault-list-row">
                        <div><span class="tag">${esc(item.catLbl)}</span> <b>${esc(item.name || item.relPath)}</b>${item.fileCount > 1 ? ` <span class="vault-muted">(${item.fileCount} ${ru ? "файлов" : "files"})</span>` : ""}</div>
                        <button type="button" class="btn btn-sm vh-copy-item" data-scope="shared" data-pid="default" data-cat="${esc(item.cat)}" data-rel="${esc(item.relPath)}" data-title="${esc(item.name || item.relPath)}">${esc(ru ? "Скопировать в…" : "Copy to…")}</button>
                    </div>`;
                }
            } else {
                html += `<div class="vault-muted">${esc(ru ? "В общей папке пока пусто. Выберите аккаунт вверху и нажмите «Сделать общим» у нужного навыка или правила, либо откройте папку вручную." : "Shared folder is empty. Select an account above and click Make Shared on any skill or rule, or open the folder.")}</div>`;
            }
            html += `</div>`;
            html += renderVaultCopyBoxHtml(accounts, ru);
            html += `<div class="vault-box"><b>${esc(ru ? "Режим аккаунтов" : "Account Modes")}</b>`;
            for (const acc of accounts) {
                const pm = profMap[acc.id] || {};
                const cnt = (pm.skills || []).length + (pm.plugins || []).length;
                const winHintHtml = renderVaultWinUserHtml(acc.winUser, " · ");
                html += `<div class="vault-list-row">
                    <div><b>${renderVaultAccountLabelHtml(acc.id, ru)}</b> <span class="vault-muted">· ${ru ? `элементов: ${cnt} · правил: ${(pm.rules || []).length}` : `${cnt} items · ${(pm.rules || []).length} rules`}${winHintHtml}</span></div>
                    <div class="vault-seg" role="group">
                        <button type="button" class="vault-seg-btn${!pm.override ? " active" : ""} vh-mode-btn" data-acc-id="${esc(acc.id)}" data-ov="0">${esc(ru ? "Общие" : "Shared")}</button>
                        <button type="button" class="vault-seg-btn${pm.override ? " active" : ""} vh-mode-btn" data-acc-id="${esc(acc.id)}" data-ov="1">${esc(ru ? "Свои" : "Own")}</button>
                    </div>
                </div>`;
            }
            html += `</div>`;
        } else {
            const pid = vaultHubState.ctxProfileId;
            const accObj = accounts.find((a) => a && a.id === pid) || { id: pid };
            const pm = profMap[pid] || {};
            const profItems = [
                ...(pm.skills || []).map((x) => ({ ...x, cat: "skills", catLbl: ru ? "Навык" : "Skill" })),
                ...(pm.plugins || []).map((x) => ({ ...x, cat: "plugins", catLbl: ru ? "Плагин" : "Plugin" })),
                ...(pm.hooks || []).map((x) => ({ ...x, cat: "hooks", catLbl: ru ? "Хук" : "Hook" })),
                ...(pm.mcp || []).map((x) => ({ ...x, cat: "mcp", catLbl: "MCP" })),
            ];
            html += `<div class="vault-box">
                <div class="vault-row">
                    <div>
                        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                            <b>${renderVaultAccountLabelHtml(pid, ru)}</b>
                            <button type="button" class="btn btn-sm" id="btn-vh-rename-toggle">${esc(ru ? "Переименовать" : "Rename")}</button>
                        </div>
                        <div class="vault-muted">${renderVaultWinUserHtml(accObj.winUser, "", " · ")}${esc(pm.override ? (ru ? "Режим «Свои»: общие обновления не перезаписывают этот аккаунт." : "Own mode: skipped during shared updates.") : (ru ? "Режим «Общие»: изменения из общей папки применяются сюда автоматически." : "Shared mode: receives updates from Shared automatically."))}</div>
                    </div>
                    <div class="vault-seg" role="group">
                        <button type="button" class="vault-seg-btn${!pm.override ? " active" : ""} vh-mode-btn" data-acc-id="${esc(pid)}" data-ov="0">${esc(ru ? "Общие для всех" : "Use Shared")}</button>
                        <button type="button" class="vault-seg-btn${pm.override ? " active" : ""} vh-mode-btn" data-acc-id="${esc(pid)}" data-ov="1">${esc(ru ? "Свои (не перезаписывать)" : "Keep Own")}</button>
                    </div>
                </div>`;
            if (vaultHubState.renameOpen) {
                html += `<div class="vault-rename-bar">
                    <input type="text" class="inp" id="vh-rename-inp" maxlength="48" value="${esc(vaultHubState.renameVal || accObj.customLabel || "")}" placeholder="${esc(ru ? "Новое название профиля..." : "New profile name...")}" style="flex:1;min-width:170px;height:2.2em;">
                    ${accObj.winUser && snapshot.platform === "win32" ? `<label class="vault-check-pill"><input type="checkbox" id="vh-rename-win"${vaultHubState.renameWinChk ? " checked" : ""}><span>${esc(ru ? "Переименовать пользователя Windows (UAC)" : "Rename Windows user (UAC)")}</span></label>` : ""}
                    <button type="button" class="btn btn-sm btn-primary" id="btn-vh-rename-save">${esc(ru ? "Сохранить имя" : "Save Name")}</button>
                </div>`;
            }
            html += `<div style="display:flex;gap:6px;flex-wrap:wrap;">
                    <button type="button" class="btn btn-sm btn-primary" id="btn-vh-pull-shared">${esc(ru ? "Применить общие сюда" : "Apply Shared Here")}</button>
                    <button type="button" class="btn btn-sm" id="btn-vh-open-dir">${esc(ru ? "Открыть общую папку" : "Open Shared Folder")}</button>
                </div>
            </div>`;
            html += `<div class="vault-box"><b>${esc(ru ? "Навыки, плагины и конфиги аккаунта" : "Account Skills, Plugins & Configs")}</b>`;
            if (profItems.length) {
                for (const item of profItems) {
                    const isCfg = item.cat === "mcp" || item.relPath.endsWith("hooks.json");
                    html += `<div class="vault-list-row">
                        <div><span class="tag">${esc(item.catLbl)}</span> <b>${esc(item.name || item.relPath)}</b>${item.fileCount > 1 ? ` <span class="vault-muted">(${item.fileCount} ${ru ? "файлов" : "files"})</span>` : ""}</div>
                        <div style="display:flex;gap:6px;flex-wrap:wrap;">
                            ${isCfg ? `<button type="button" class="btn btn-sm vh-open-cfg-rule" data-pid="${esc(pid)}" data-rel="${esc(item.relPath)}">${esc(ru ? "Открыть" : "View")}</button>` : `
                                <button type="button" class="btn btn-sm vh-promote-item" data-pid="${esc(pid)}" data-cat="${esc(item.cat)}" data-rel="${esc(item.relPath)}">${esc(ru ? "Сделать общим" : "Make Shared")}</button>
                                <button type="button" class="btn btn-sm vh-copy-item" data-scope="profile" data-pid="${esc(pid)}" data-cat="${esc(item.cat)}" data-rel="${esc(item.relPath)}" data-title="${esc(item.name || item.relPath)}">${esc(ru ? "Копировать в…" : "Copy to…")}</button>
                            `}
                        </div>
                    </div>`;
                }
            } else {
                html += `<div class="vault-muted">${esc(ru ? "Пользовательских навыков и плагинов в этом аккаунте пока не найдено (в .gemini/config/)." : "No custom skills or plugins found in this account (.gemini/config/).")}</div>`;
            }
            html += `</div>`;
            html += renderVaultCopyBoxHtml(accounts, ru);
        }
    } else if (t === "rules") {
        html += `<div class="vault-box">`;
        if (ruleMetrics && (ruleMetrics.overByteLimit || ruleMetrics.overTokenBudget)) {
            html += `<div class="vault-warn">${esc(ru ? "Файл слишком большой (больше 24 КБ или ~20 000 токенов) — сократите текст, иначе часть правил обрежется." : "File too large (> 24 KB or ~20,000 tokens) — shorten it so Antigravity doesn't cut off rules.")}</div>`;
        }
        if (vaultHubState.fileNoticeHtml || vaultHubState.fileNotice) {
            html += `<div class="vault-warn">${vaultHubState.fileNoticeHtml || esc(vaultHubState.fileNotice)}</div>`;
        }
        html += `<textarea class="vault-ed" id="vh-rule-text"${isJsonAudit ? " readonly" : ""} placeholder="${esc(ru ? "Введите правила для ИИ (Markdown)..." : "Write AI rules (Markdown)...")}">${esc(vaultHubState.ruleContent)}</textarea>`;
        html += `<div class="vault-row">
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
                ${!isJsonAudit ? `<button type="button" class="btn btn-sm" id="btn-vh-history-toggle">${esc(ru ? `История версий (${(vaultHubState.historyVersions || []).length})` : `History (${(vaultHubState.historyVersions || []).length})`)}</button>` : ""}
                ${!isJsonAudit && vaultHubState.ruleScope !== "shared" ? `<button type="button" class="btn btn-sm" id="btn-vh-rule-promote">${esc(ru ? "Сделать общим" : "Make Shared")}</button>` : ""}
                ${!isJsonAudit ? `<button type="button" class="btn btn-sm" id="btn-vh-rule-copy">${esc(ru ? "Скопировать в профили…" : "Copy to Profiles…")}</button>` : ""}
            </div>
            ${isJsonAudit ? "" : `<button type="button" class="btn btn-primary" id="btn-vh-save-rule">${esc(ru ? "Сохранить" : "Save")}</button>`}
        </div></div>`;
        html += renderVaultCopyBoxHtml(accounts, ru);
        if (vaultHubState.historyOpen && !isJsonAudit) {
            const vers = vaultHubState.historyVersions || [];
            html += `<div class="vault-box"><div class="vault-row"><b>${esc(ru ? "История версий (без срока давности)" : "Version History (Permanent)")}</b><span class="vault-muted">${esc(ru ? "Создаётся при сохранении или перед перезаписью, если текст изменился" : "Saved on edit or before overwrite when content changes")}</span></div>`;
            if (!vers.length) {
                html += `<div class="vault-muted">${esc(ru ? "Сохранённых версий для этого файла пока нет." : "No saved versions for this file yet.")}</div>`;
            } else {
                html += `<div class="vault-hist-list">`;
                for (const v of vers) {
                    const isPrev = vaultHubState.historyPreviewId === v.id;
                    html += `<div class="vault-hist-item">
                        <div class="vault-row">
                            <div><span class="tag">${esc(formatVaultHistoryReason(v.reason, ru))}</span> <b>${esc(formatVaultTs(v.ts, ru))}</b> <span class="vault-muted">· ${v.byteLength} ${ru ? "байт" : "B"}${v.sourceLabel ? ` · ${esc(v.sourceLabel)}` : ""}</span></div>
                            <div style="display:flex;gap:6px;">
                                <button type="button" class="btn btn-sm vh-hist-preview" data-vid="${esc(v.id)}">${esc(isPrev ? (ru ? "Скрыть" : "Hide") : (ru ? "Просмотр" : "Preview"))}</button>
                                <button type="button" class="btn btn-sm btn-primary vh-hist-rollback" data-vid="${esc(v.id)}">${esc(ru ? "Откатить" : "Restore")}</button>
                            </div>
                        </div>
                        ${isPrev ? `<pre class="vault-hist-preview">${esc(v.content || "")}</pre>` : ""}
                    </div>`;
                }
                html += `</div>`;
            }
            html += `</div>`;
        }
    } else {
        const projs = vaultHubState.projects || [];
        const focusPid = vaultHubState.ctxMode === "profile" ? vaultHubState.ctxProfileId : "";
        const sortedProjs = focusPid
            ? projs.slice().sort((a, b) => {
                const aHas = (a.profiles || []).includes(focusPid) ? 0 : 1;
                const bHas = (b.profiles || []).includes(focusPid) ? 0 : 1;
                return aHas - bHas;
            })
            : projs;
        html += `<div class="vault-box"><div class="vault-row"><b>${esc(ru ? "Проекты и доступ по аккаунтам" : "Projects & Account Access")}</b><span class="vault-muted">${esc(ru ? "Отметьте нужные аккаунты — проект добавится в профиль и получит права Windows к папке (история чатов не переносится)" : "Select accounts to link the project and grant Windows folder access (no chat history copied)")}</span></div>`;
        if (!sortedProjs.length) {
            html += `<div class="vault-muted">${esc(ru ? "Проекты в аккаунтах пока не найдены." : "No projects found in accounts yet.")}</div>`;
        } else {
            for (const pr of sortedProjs) {
                const uri = pr.folderUri || "";
                const rawPath = pr.folderPath || uri;
                const dispPath = themeState.privacyMode ? maskSensitiveString(rawPath, themeState.privacyHidePaths) : rawPath;
                if (!vaultHubState.projTargets[uri]) {
                    const initMap = {};
                    for (const acc of accounts) {
                        const linked = (pr.profiles || []).includes(acc.id);
                        const acl = pr.aclStatus?.[acc.id];
                        if ((focusPid && acc.id === focusPid && (!linked || (acl && !acl.ok))) || (!focusPid && (!linked || (acl && !acl.ok)))) {
                            initMap[acc.id] = true;
                        }
                    }
                    vaultHubState.projTargets[uri] = initMap;
                }
                const selMap = vaultHubState.projTargets[uri];
                const pillsHtml = accounts.map((acc) => {
                    const linked = (pr.profiles || []).includes(acc.id);
                    const acl = pr.aclStatus?.[acc.id];
                    const ready = linked && (!acl || acl.ok);
                    const cls = ready ? "is-ok" : (linked && acl && !acl.ok ? "is-warn" : "");
                    const stIcon = ready ? "✓" : (linked && acl && !acl.ok ? "!" : "+");
                    const stText = ready ? (ru ? "готов" : "ready") : (linked && acl && !acl.ok ? (ru ? "нет прав" : "no access") : (ru ? "добавить" : "add"));
                    return `<label class="vault-check-pill ${cls}"><input type="checkbox" class="vh-proj-chk" data-uri="${esc(uri)}" data-acc-id="${esc(acc.id)}"${selMap[acc.id] ? " checked" : ""}><span><b>${renderVaultAccountLabelHtml(acc.id, ru)}</b></span><span class="vault-pill-st">${esc(stIcon)} ${esc(stText)}</span></label>`;
                }).join("");
                html += `<div class="vault-list-row" style="flex-direction:column;align-items:stretch;gap:8px;">
                    <div class="vault-row">
                        <div style="min-width:220px;flex:1;">
                            <div><b>${esc(pr.name || pr.id)}</b></div>
                            <div class="vault-muted">${esc(dispPath)}</div>
                        </div>
                        <button type="button" class="btn btn-sm btn-primary vh-sync-proj" data-uri="${esc(uri)}">${esc(ru ? "Применить к выбранным" : "Apply to Selected")}</button>
                    </div>
                    <div class="vault-check-grid">${pillsHtml}</div>
                </div>`;
            }
        }
        html += `</div>`;
    }

    html += `</div>`;
    if (vaultHubState.msg) {
        const renderedMsg = vaultHubState.msgHtmlFor === vaultHubState.msg && vaultHubState.msgHtml
            ? vaultHubState.msgHtml
            : esc(vaultHubState.msg);
        html += `<div class="vault-muted" style="color:${vaultHubState.msgErr ? "var(--agy-danger-fg)" : "var(--agy-accent-text)"};font-weight:600;">${renderedMsg}</div>`;
    }
    card.innerHTML = html;

    document.getElementById("btn-vh-close")?.addEventListener("click", closeVaultHubModal);
    document.getElementById("vh-ctx-btn")?.addEventListener("click", (e) => {
        e.stopPropagation();
        const menu = document.getElementById("vh-ctx-menu");
        if (menu) openShellCselectMenu(menu, e.currentTarget, !menu.classList.contains("open"));
    });
    card.querySelectorAll("[data-vh-ctx]").forEach((optBtn) => {
        optBtn.addEventListener("click", () => {
            const raw = String(optBtn.getAttribute("data-vh-ctx") || "shared:");
            closeShellCselectMenus();
            if (raw.startsWith("profile:")) {
                vaultHubState.ctxMode = "profile";
                vaultHubState.ctxProfileId = raw.slice("profile:".length) || "default";
            } else {
                vaultHubState.ctxMode = "shared";
            }
            vaultHubState.copyBoxOpen = false;
            vaultHubState.msg = "";
            if (vaultHubState.tab === "rules") {
                if (vaultHubState.ctxMode === "shared") {
                    vaultHubState.ruleScope = "shared";
                    vaultHubState.ruleProfileId = "default";
                    vaultHubState.ruleProjectRoot = "";
                    vaultHubState.ruleRelPath = "rules/GEMINI.md";
                } else {
                    vaultHubState.ruleScope = "profile";
                    vaultHubState.ruleProfileId = vaultHubState.ctxProfileId;
                    vaultHubState.ruleProjectRoot = "";
                    vaultHubState.ruleRelPath = "GEMINI.md";
                }
                renderVaultHubModal();
                void loadVaultRuleFile(vaultHubState.ruleScope, vaultHubState.ruleProfileId, vaultHubState.ruleRelPath, "");
            } else {
                renderVaultHubModal();
            }
        });
    });

    card.querySelectorAll("[data-vh-tab]").forEach((btn) => {
        btn.addEventListener("click", () => {
            vaultHubState.tab = btn.getAttribute("data-vh-tab") || "skills";
            vaultHubState.msg = "";
            vaultHubState.copyBoxOpen = false;
            if (vaultHubState.tab === "rules") {
                const targetScope = vaultHubState.ctxMode === "shared" ? "shared" : "profile";
                const targetPid = targetScope === "shared" ? "default" : (vaultHubState.ctxProfileId || "default");
                const sameContext = (vaultHubState.ruleScope === "project")
                    || (vaultHubState.ruleScope === targetScope && (targetScope === "shared" || vaultHubState.ruleProfileId === targetPid));
                if (!sameContext) {
                    vaultHubState.ruleScope = targetScope;
                    vaultHubState.ruleProfileId = targetPid;
                    vaultHubState.ruleProjectRoot = "";
                    vaultHubState.ruleRelPath = targetScope === "shared" ? "rules/GEMINI.md" : "GEMINI.md";
                }
                renderVaultHubModal();
                const vb = card.querySelector?.(".vault-body");
                if (vb) triggerShellSwap(vb, "agy-shell-swap", 180);
                void loadVaultRuleFile(vaultHubState.ruleScope, vaultHubState.ruleProfileId, vaultHubState.ruleRelPath, vaultHubState.ruleProjectRoot);
            } else {
                renderVaultHubModal();
                const vb = card.querySelector?.(".vault-body");
                if (vb) triggerShellSwap(vb, "agy-shell-swap", 180);
            }
        });
    });

    const openDirFn = () => apiFetch("/vault/open-folder", { method: "POST" }).catch(() => {});
    document.getElementById("btn-vh-open-dir")?.addEventListener("click", openDirFn);
    document.getElementById("btn-vh-rename-toggle")?.addEventListener("click", () => {
        const accObj = accounts.find((a) => a && a.id === vaultHubState.ctxProfileId);
        vaultHubState.renameOpen = !vaultHubState.renameOpen;
        vaultHubState.renameVal = accObj?.customLabel || accObj?.displayName || "";
        renderVaultHubModal();
    });
    document.getElementById("vh-rename-inp")?.addEventListener("input", (e) => {
        vaultHubState.renameVal = String(e.target?.value || "");
    });
    document.getElementById("vh-rename-win")?.addEventListener("change", (e) => {
        vaultHubState.renameWinChk = Boolean(e.target?.checked);
    });
    document.getElementById("btn-vh-rename-save")?.addEventListener("click", () => {
        const label = String(document.getElementById("vh-rename-inp")?.value ?? vaultHubState.renameVal ?? "").trim();
        const renameWinUser = Boolean(document.getElementById("vh-rename-win")?.checked);
        apiFetch("/vault/profile-rename", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id: vaultHubState.ctxProfileId, label, renameWinUser }),
        })
            .then((r) => r.json())
            .then((res) => {
                if (res && Array.isArray(res.list)) snapshot.accounts = res.list;
                vaultHubState.renameOpen = false;
                vaultHubState.msgErr = !(res && res.ok);
                if (res && res.ok) {
                    const wu = String(res.winUser || "");
                    const dispWu = themeState.privacyMode ? maskVaultWinUser(wu) : wu;
                    const wuHtml = themeState.privacyMode
                        ? (themeState.privacyHideStyle === "mask" ? esc(dispWu) : `<span class="vault-priv">${esc(wu)}</span>`)
                        : esc(wu);
                    if (res.winUserRenamed) {
                        vaultHubState.msg = ru ? `Профиль и пользователь Windows переименованы (${dispWu}).` : `Profile & Windows user renamed (${dispWu}).`;
                        vaultHubState.msgHtml = ru ? `Профиль и пользователь Windows переименованы (${wuHtml}).` : `Profile & Windows user renamed (${wuHtml}).`;
                    } else if (res.winUserError) {
                        vaultHubState.msg = ru ? `Название сохранено (Windows-пользователь оставлен: ${dispWu}).` : `Label saved (Windows user kept: ${dispWu}).`;
                        vaultHubState.msgHtml = ru ? `Название сохранено (Windows-пользователь оставлен: ${wuHtml}).` : `Label saved (Windows user kept: ${wuHtml}).`;
                    } else {
                        vaultHubState.msg = ru ? "Название профиля сохранено." : "Profile name saved.";
                        vaultHubState.msgHtml = "";
                    }
                    vaultHubState.msgHtmlFor = vaultHubState.msgHtml ? vaultHubState.msg : "";
                } else {
                    vaultHubState.msg = res?.error || "Rename failed";
                    vaultHubState.msgHtml = "";
                    vaultHubState.msgHtmlFor = "";
                }
                return loadVaultHubData();
            })
            .catch((err) => { vaultHubState.msgErr = true; vaultHubState.msg = String(err); renderVaultHubModal(); });
    });
    document.getElementById("chk-vh-auto-apply")?.addEventListener("change", (e) => {
        apiFetch("/vault/auto-apply", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ enabled: Boolean(e.target?.checked) }),
        }).then(() => loadVaultHubData()).catch(() => {});
    });
    card.querySelectorAll(".vh-mode-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
            const accId = btn.getAttribute("data-acc-id");
            const ov = btn.getAttribute("data-ov") === "1";
            apiFetch("/vault/override", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ profileId: accId, override: ov }),
            }).then(() => loadVaultHubData()).catch(() => {});
        });
    });
    document.getElementById("btn-vh-sync-now")?.addEventListener("click", () => {
        apiFetch("/vault/sync", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) })
            .then((r) => r.json())
            .then((res) => {
                vaultHubState.msgErr = !(res && res.ok);
                const cnt = res?.syncedProfiles?.length || 0;
                vaultHubState.msg = res && res.ok
                    ? (ru ? `Настройки обновлены в аккаунтах: ${cnt}. Перезапустите открытые вкладки, чтобы изменения вступили в силу.` : `Updated ${cnt} account(s). Restart open tabs to apply.`)
                    : (res?.error || "Sync failed");
                return loadVaultHubData();
            })
            .catch((err) => { vaultHubState.msgErr = true; vaultHubState.msg = String(err); renderVaultHubModal(); });
    });
    document.getElementById("btn-vh-pull-shared")?.addEventListener("click", () => {
        apiFetch("/vault/sync", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ targetProfileIds: [vaultHubState.ctxProfileId], force: true }),
        })
            .then((r) => r.json())
            .then((res) => {
                vaultHubState.msgErr = !(res && res.ok);
                vaultHubState.msg = res && res.ok
                    ? (ru ? "Общие навыки и правила применены к аккаунту." : "Shared skills & rules applied.")
                    : (res?.error || "Sync failed");
                return loadVaultHubData();
            })
            .catch((err) => { vaultHubState.msgErr = true; vaultHubState.msg = String(err); renderVaultHubModal(); });
    });
    card.querySelectorAll(".vh-promote-item").forEach((btn) => {
        btn.addEventListener("click", () => {
            apiFetch("/vault/promote", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    profileId: btn.getAttribute("data-pid"),
                    category: btn.getAttribute("data-cat"),
                    relPath: btn.getAttribute("data-rel"),
                }),
            })
                .then((r) => r.json())
                .then((res) => {
                    vaultHubState.msgErr = !(res && res.ok);
                    vaultHubState.msg = res && res.ok ? (ru ? "Скопировано в общую папку." : "Copied to Shared Folder.") : (res?.error || "Error");
                    return loadVaultHubData();
                })
                .catch((err) => { vaultHubState.msgErr = true; vaultHubState.msg = String(err); renderVaultHubModal(); });
        });
    });
    card.querySelectorAll(".vh-open-cfg-rule").forEach((btn) => {
        btn.addEventListener("click", () => {
            vaultHubState.tab = "rules";
            void loadVaultRuleFile("profile", btn.getAttribute("data-pid") || "default", btn.getAttribute("data-rel") || "config/mcp_config.json", "");
        });
    });
    card.querySelectorAll(".vh-copy-item").forEach((btn) => {
        btn.addEventListener("click", () => {
            vaultHubState.copyBoxOpen = true;
            vaultHubState.copySource = {
                sourceScope: btn.getAttribute("data-scope") || "shared",
                sourceProfileId: btn.getAttribute("data-pid") || "default",
                sourceProjectRoot: "",
                category: btn.getAttribute("data-cat") || "skills",
                relPath: btn.getAttribute("data-rel") || "",
                title: btn.getAttribute("data-title") || "",
            };
            vaultHubState.copyTargets = {};
            renderVaultHubModal();
        });
    });

    document.getElementById("vh-rule-btn")?.addEventListener("click", (e) => {
        e.stopPropagation();
        const menu = document.getElementById("vh-rule-menu");
        if (menu) openShellCselectMenu(menu, e.currentTarget, !menu.classList.contains("open"));
    });
    card.querySelectorAll("[data-vh-file-idx]").forEach((optBtn) => {
        optBtn.addEventListener("click", () => {
            const idx = Number(optBtn.getAttribute("data-vh-file-idx"));
            const opt = ruleFileOpts[idx];
            closeShellCselectMenus();
            if (opt) {
                vaultHubState.copyBoxOpen = false;
                void loadVaultRuleFile(opt.scope, opt.profileId, opt.relPath, opt.projectRoot);
            }
        });
    });
    const updateVhMeter = () => {
        const m = computeShellRuleMetrics(vaultHubState.ruleContent);
        const meter = document.getElementById("vh-rule-meter");
        if (meter) meter.textContent = `${m.byteLength} / 24000 ${ru ? "байт" : "B"}`;
        const fill = document.getElementById("vh-meter-fill");
        if (fill) {
            const pct = Math.min(100, Math.round((m.byteLength / 24000) * 100));
            fill.style.width = "100%";
            fill.style.transform = "scaleX(" + (pct / 100).toFixed(4) + ")";
            fill.className = "vault-meter-fill" + ((m.overByteLimit || m.overTokenBudget) ? " over" : (pct > 80 ? " warn" : ""));
        }
    };
    document.getElementById("vh-rule-text")?.addEventListener("input", (e) => {
        vaultHubState.ruleContent = String(e.target?.value || "");
        updateVhMeter();
    });
    document.getElementById("vh-rule-text")?.addEventListener("keydown", (e) => {
        if (!e || e.key === "Escape") return;
        if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === "s") {
            e.preventDefault();
            e.stopPropagation();
            document.getElementById("btn-vh-save-rule")?.click?.();
            return;
        }
        if (e.key === "Tab") {
            e.preventDefault();
            e.stopPropagation();
            const ed = e.target;
            const start = ed.selectionStart ?? 0;
            const end = ed.selectionEnd ?? start;
            const prevTop = ed.scrollTop || 0;
            const val = String(ed.value || "");
            ed.value = val.slice(0, start) + "  " + val.slice(end);
            vaultHubState.ruleContent = ed.value;
            ed.selectionStart = ed.selectionEnd = start + 2;
            ed.scrollTop = prevTop;
            updateVhMeter();
            return;
        }
        e.stopPropagation();
    });
    document.getElementById("btn-vh-save-rule")?.addEventListener("click", () => {
        const edBefore = document.getElementById("vh-rule-text");
        const prevTop = edBefore ? edBefore.scrollTop : 0;
        const prevStart = edBefore && typeof edBefore.selectionStart === "number" ? edBefore.selectionStart : null;
        const prevEnd = edBefore && typeof edBefore.selectionEnd === "number" ? edBefore.selectionEnd : prevStart;
        apiFetch("/vault/save", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                scope: vaultHubState.ruleScope,
                profileId: vaultHubState.ruleProfileId,
                projectRoot: vaultHubState.ruleProjectRoot,
                relPath: vaultHubState.ruleRelPath,
                content: vaultHubState.ruleContent,
            }),
        })
            .then((r) => r.json())
            .then((res) => {
                vaultHubState.msgErr = !(res && res.ok);
                const syncedCnt = Array.isArray(res?.syncedProfiles) ? res.syncedProfiles.length : 0;
                vaultHubState.msg = res && res.ok
                    ? (syncedCnt > 0
                        ? (ru ? `Сохранено в историю и применено в общих аккаунтах: ${syncedCnt}.` : `Saved to history & synced to ${syncedCnt} shared account(s).`)
                        : (ru ? "Файл и версия сохранены." : "File & version saved."))
                    : (res?.error || "Save failed");
                if (res && Array.isArray(res.versions)) vaultHubState.historyVersions = res.versions;
                renderVaultHubModal();
                const edAfter = document.getElementById("vh-rule-text");
                if (edAfter) {
                    if (prevStart !== null) { try { edAfter.focus(); edAfter.setSelectionRange(prevStart, prevEnd); } catch {} }
                    edAfter.scrollTop = prevTop;
                }
            })
            .catch((err) => { vaultHubState.msgErr = true; vaultHubState.msg = String(err); renderVaultHubModal(); });
    });
    document.getElementById("btn-vh-history-toggle")?.addEventListener("click", () => {
        vaultHubState.historyOpen = !vaultHubState.historyOpen;
        renderVaultHubModal();
        if (vaultHubState.historyOpen) {
            void loadVaultRuleHistory(vaultHubState.ruleScope, vaultHubState.ruleProfileId, vaultHubState.ruleProjectRoot, vaultHubState.ruleRelPath);
        }
    });
    document.getElementById("btn-vh-rule-promote")?.addEventListener("click", () => {
        apiFetch("/vault/copy", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                sourceScope: vaultHubState.ruleScope,
                sourceProfileId: vaultHubState.ruleProfileId,
                sourceProjectRoot: vaultHubState.ruleProjectRoot,
                category: "rules",
                relPath: vaultHubState.ruleRelPath,
                targetProfileIds: ["shared"],
            }),
        })
            .then((r) => r.json())
            .then((res) => {
                vaultHubState.msgErr = !(res && res.ok);
                vaultHubState.msg = res && res.ok ? (ru ? "Правила скопированы в общие." : "Rules copied to Shared.") : (res?.error || "Error");
                renderVaultHubModal();
            })
            .catch((err) => { vaultHubState.msgErr = true; vaultHubState.msg = String(err); renderVaultHubModal(); });
    });
    document.getElementById("btn-vh-rule-copy")?.addEventListener("click", () => {
        vaultHubState.copyBoxOpen = !vaultHubState.copyBoxOpen;
        vaultHubState.copySource = {
            sourceScope: vaultHubState.ruleScope,
            sourceProfileId: vaultHubState.ruleProfileId,
            sourceProjectRoot: vaultHubState.ruleProjectRoot,
            category: "rules",
            relPath: vaultHubState.ruleRelPath,
            title: activeRuleOpt ? activeRuleOpt.lbl : vaultHubState.ruleRelPath,
            titleHtml: activeRuleOpt ? (activeRuleOpt.lblHtml || esc(activeRuleOpt.lbl)) : esc(vaultHubState.ruleRelPath),
        };
        vaultHubState.copyTargets = {};
        renderVaultHubModal();
    });
    document.getElementById("btn-vh-copy-cancel")?.addEventListener("click", () => {
        vaultHubState.copyBoxOpen = false;
        renderVaultHubModal();
    });
    card.querySelectorAll(".vh-copy-chk").forEach((chk) => {
        chk.addEventListener("change", () => {
            vaultHubState.copyTargets[chk.getAttribute("data-target-id")] = Boolean(chk.checked);
        });
    });
    document.getElementById("btn-vh-copy-all")?.addEventListener("click", () => {
        for (const acc of accounts) vaultHubState.copyTargets[acc.id] = true;
        renderVaultHubModal();
    });
    document.getElementById("btn-vh-copy-apply")?.addEventListener("click", () => {
        const targetProfileIds = Object.entries(vaultHubState.copyTargets).filter(([, v]) => v).map(([k]) => k);
        if (!targetProfileIds.length || !vaultHubState.copySource) return;
        apiFetch("/vault/copy", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ...vaultHubState.copySource, targetProfileIds }),
        })
            .then((r) => r.json())
            .then((res) => {
                vaultHubState.msgErr = !(res && res.ok);
                vaultHubState.msg = res && res.ok
                    ? (ru ? `Скопировано (${(res.copiedTo || []).length}). Перед заменой сделаны снимки в истории.` : `Copied to ${(res.copiedTo || []).length} target(s).`)
                    : (res?.error || "Copy failed");
                vaultHubState.copyBoxOpen = false;
                return loadVaultHubData();
            })
            .catch((err) => { vaultHubState.msgErr = true; vaultHubState.msg = String(err); renderVaultHubModal(); });
    });
    card.querySelectorAll(".vh-hist-preview").forEach((btn) => {
        btn.addEventListener("click", () => {
            const vid = btn.getAttribute("data-vid") || "";
            vaultHubState.historyPreviewId = vaultHubState.historyPreviewId === vid ? "" : vid;
            renderVaultHubModal();
        });
    });
    card.querySelectorAll(".vh-hist-rollback").forEach((btn) => {
        btn.addEventListener("click", () => {
            const vid = btn.getAttribute("data-vid") || "";
            apiFetch("/vault/rollback", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    scope: vaultHubState.ruleScope,
                    profileId: vaultHubState.ruleProfileId,
                    projectRoot: vaultHubState.ruleProjectRoot,
                    relPath: vaultHubState.ruleRelPath,
                    versionId: vid,
                }),
            })
                .then((r) => r.json())
                .then((res) => {
                    if (res && res.ok) {
                        vaultHubState.ruleContent = String(res.content || "");
                        if (Array.isArray(res.versions)) vaultHubState.historyVersions = res.versions;
                        vaultHubState.msgErr = false;
                        vaultHubState.msg = ru ? "Версия восстановлена (предыдущее состояние сохранено в истории)." : "Version restored.";
                    } else {
                        vaultHubState.msgErr = true;
                        vaultHubState.msg = res?.error || "Rollback failed";
                    }
                    renderVaultHubModal();
                })
                .catch((err) => { vaultHubState.msgErr = true; vaultHubState.msg = String(err); renderVaultHubModal(); });
        });
    });
    card.querySelectorAll(".vh-proj-chk").forEach((chk) => {
        chk.addEventListener("change", () => {
            const uri = chk.getAttribute("data-uri") || "";
            const aid = chk.getAttribute("data-acc-id") || "";
            if (!vaultHubState.projTargets[uri]) vaultHubState.projTargets[uri] = {};
            vaultHubState.projTargets[uri][aid] = Boolean(chk.checked);
        });
    });
    card.querySelectorAll(".vh-sync-proj").forEach((btn) => {
        btn.addEventListener("click", () => {
            const uri = btn.getAttribute("data-uri") || "";
            const selMap = vaultHubState.projTargets[uri] || {};
            let targetIds = Object.entries(selMap).filter(([, v]) => v).map(([k]) => k);
            if (!targetIds.length) targetIds = accounts.map((a) => a.id);
            apiFetch("/vault/projects/sync", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ folderUris: [uri], targetProfileIds: targetIds, fixAcl: true }),
            })
                .then((r) => r.json())
                .then((res) => {
                    vaultHubState.msgErr = !(res && res.ok);
                    vaultHubState.msg = res && res.ok
                        ? (ru ? "Проекты и доступ к папкам обновлены. Перезапустите открытые вкладки." : "Projects & folder access updated. Restart open tabs.")
                        : (res?.error || "Sync failed");
                    return loadVaultHubData();
                })
                .catch((err) => { vaultHubState.msgErr = true; vaultHubState.msg = String(err); renderVaultHubModal(); });
        });
    });
}

function submitAddAccount(label) {
    const ru = themeState.lang !== "en";
    const inp = document.getElementById("new-label");
    const btn = document.getElementById("btn-add");
    if (!btn || btn.disabled) return;
    confirmDelId = null;
    confirmDefaultIso = false;
    const cleanLabel = String(label || "").trim();
    if (inp) inp.value = "";
    btn.disabled = true;
    const isWin = snapshot.platform === "win32";
    showBanner(isWin
        ? (ru
            ? "Создание изолированного пользователя Windows... Это занимает 5–15 секунд, не закрывайте окно. Подтвердите запрос UAC, если он появился."
            : "Provisioning isolated Windows user... This takes 5–15 seconds. Confirm the UAC prompt if shown.")
        : (ru
            ? "Создание изолированного профиля и запуск сервера аккаунта..."
            : "Creating isolated profile and starting account server..."), false, true);
    const slowHint = setTimeout(() => {
        if (btn.disabled) {
            showBanner(ru
                ? "Настройка прав доступа и первый запуск сервера аккаунта... Процесс работает, вкладка откроется автоматически."
                : "Configuring permissions and launching account server... Still working, tab will open automatically.", false, true);
        }
    }, 5500);
    apiFetch("/accounts/add", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label: cleanLabel, openInNewWindow: false }),
    })
        .then((r) => r.json())
        .then((res) => {
            if (!res || !res.ok) {
                const msg = res?.error === "uac_cancelled"
                    ? (ru ? "Запрос UAC отменён — аккаунт не создан." : "UAC prompt cancelled — account not created.")
                    : (res?.message || (ru ? "Не удалось создать аккаунт" : "Failed to create account"));
                showBanner(msg, true, false);
            } else {
                showBanner("");
            }
        })
        .catch((err) => showBanner(String(err), true, false))
        .finally(() => { clearTimeout(slowHint); btn.disabled = false; });
}

document.getElementById("add-form").onsubmit = (e) => {
    e.preventDefault();
    const btn = document.getElementById("btn-add");
    if (btn && btn.disabled) return;
    const inp = document.getElementById("new-label");
    const label = inp ? inp.value.trim() : "";
    const extraCount = (snapshot.accounts || []).filter((a) => a && a.id !== "default").length;
    if (!snapshot.isolationDisclaimerAccepted && extraCount === 0) {
        openIsolationDisclaimerModal("confirm", label);
        return;
    }
    submitAddAccount(label);
};

document.getElementById("btn-stats-toggle")?.addEventListener("click", () => {
    statsOpen = !statsOpen;
    const btn = document.getElementById("btn-stats-toggle");
    if (btn) btn.classList.toggle("is-active", statsOpen);
    if (statsOpen) {
        void loadUsageStats();
    } else {
        statsConfirmReset = false;
        renderStatsDrawer();
    }
});

document.getElementById("btn-isolation-info")?.addEventListener("click", () => {
    openIsolationDisclaimerModal("info");
});

document.getElementById("btn-vault-hub")?.addEventListener("click", () => {
    openVaultHubModal("skills");
});

document.getElementById("vault-hub-modal")?.addEventListener("click", (e) => {
    if (e.target === e.currentTarget) closeVaultHubModal();
});

document.getElementById("chk-iso-confirm")?.addEventListener("change", (e) => {
    const btnProceed = document.getElementById("btn-iso-proceed");
    if (btnProceed && isoModalMode === "confirm") {
        btnProceed.disabled = !Boolean(e.target?.checked);
    }
});

document.getElementById("btn-iso-x")?.addEventListener("click", () => closeIsolationDisclaimerModal(true));
document.getElementById("btn-iso-cancel")?.addEventListener("click", () => closeIsolationDisclaimerModal(true));
document.getElementById("isolation-disclaimer-modal")?.addEventListener("click", (e) => {
    if (e.target === e.currentTarget) closeIsolationDisclaimerModal(true);
});

document.getElementById("btn-iso-proceed")?.addEventListener("click", () => {
    if (isoModalMode === "info") {
        closeIsolationDisclaimerModal(false);
        return;
    }
    const chk = document.getElementById("chk-iso-confirm");
    if (!chk || !chk.checked) return;
    const btnProceed = document.getElementById("btn-iso-proceed");
    const labelToCreate = pendingAddLabel || "";
    if (btnProceed) btnProceed.disabled = true;
    apiFetch("/accounts/isolation-disclaimer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accepted: true }),
    })
        .then((r) => r.json())
        .then((res) => {
            if (!res || !res.ok) {
                showBanner(res?.error || "Failed to save disclaimer confirmation", true);
                return;
            }
            snapshot.isolationDisclaimerAccepted = true;
            closeIsolationDisclaimerModal(false);
            submitAddAccount(labelToCreate);
        })
        .catch((err) => showBanner(String(err), true))
        .finally(() => {
            if (btnProceed && isoModalMode === "confirm") {
                btnProceed.disabled = !Boolean(document.getElementById("chk-iso-confirm")?.checked);
            }
        });
});

document.getElementById("btn-lang").onclick = () => {
    const next = themeState.lang === "en" ? "ru" : "en";
    themeState.lang = next;
    render();
    Promise.all([
        apiFetch("/extras/config", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ lang: next }),
        }),
        apiFetch("/config", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ lang: next }),
        }),
    ]).catch(() => {});
};

const INITIAL_CONFIG = __boot.initialConfig || {};
const INITIAL_EXTRAS = __boot.initialExtras || {};
const INITIAL_ACCOUNTS = __boot.initialAccounts || {};
const INITIAL_FONTS = Array.isArray(__boot.initialFonts) ? __boot.initialFonts : [];
const INITIAL_VIDEOS = Array.isArray(__boot.initialVideos) ? __boot.initialVideos : [];
const INITIAL_WP_METRICS = __boot.initialWallpaperMetrics && typeof __boot.initialWallpaperMetrics === "object" ? __boot.initialWallpaperMetrics : null;
if (INITIAL_FONTS.length && typeof registerShellCustomFonts === "function") {
    registerShellCustomFonts(INITIAL_FONTS);
}
if (INITIAL_VIDEOS.length) {
    videosList = INITIAL_VIDEOS.slice();
}
hydrateTheme(INITIAL_CONFIG, INITIAL_EXTRAS);
if (INITIAL_WP_METRICS) {
    if (typeof INITIAL_WP_METRICS.adaptiveRgb === "string" && INITIAL_WP_METRICS.adaptiveRgb) {
        themeState.accentRgb = INITIAL_WP_METRICS.adaptiveRgb;
    }
    if (INITIAL_WP_METRICS.brightLuma !== null && INITIAL_WP_METRICS.brightLuma !== undefined && Number.isFinite(Number(INITIAL_WP_METRICS.brightLuma))) {
        themeState.wallpaperBrightLuma = Math.max(0, Math.min(255, Math.round(Number(INITIAL_WP_METRICS.brightLuma))));
    }
    if (INITIAL_WP_METRICS.darkLuma !== null && INITIAL_WP_METRICS.darkLuma !== undefined && Number.isFinite(Number(INITIAL_WP_METRICS.darkLuma))) {
        themeState.wallpaperDarkLuma = Math.max(0, Math.min(255, Math.round(Number(INITIAL_WP_METRICS.darkLuma))));
    }
    if (INITIAL_WP_METRICS.lumaBoost !== null && INITIAL_WP_METRICS.lumaBoost !== undefined && Number.isFinite(Number(INITIAL_WP_METRICS.lumaBoost))) {
        themeState.lumaBoost = Math.max(0, Math.min(0.92, Number(INITIAL_WP_METRICS.lumaBoost)));
    }
}
applySharedThemeVars();
if (INITIAL_ACCOUNTS && Array.isArray(INITIAL_ACCOUNTS.accounts)) snapshot = INITIAL_ACCOUNTS;
let lastConfigSig = computeShellConfigSig();
let lastAccountsSig = computeAccountsSnapSig(snapshot);
render();
applyWallpaper();

// ===== Picker First-Frame Paint Gate & Two-Phase Compositor-Only Cold-Start Reveal =====
// Phase 1 (READY): hold data-agy-boot="pending" until render + first wallpaper frame, then POST /ui/ready.
// Phase 2 (REVEAL): wait for host agy-reveal (sent AFTER BaseWindow.show()) + VSync rAF, then animate opacity/transform.
const PICKER_MEDIA_WAIT_MS = 220;
const PICKER_BOOT_FALLBACK_MS = 650;
const PICKER_HOST_REVEAL_FALLBACK_MS = 550;
const PICKER_REVEAL_DURATION_MS = 680;
const pickerBoot = {
    phase: "pending",
    uiReadySent: false,
    hostRevealReceived: false,
    pendingFirstReveal: !isVisible,
    hasRevealedOnce: false,
    reason: "",
    mediaTimer: null,
    fallbackTimer: null,
    hostRevealTimer: null,
    revealFrameTimer: null,
    revealTimer: null,
    disposed: false,
};
function isPickerReducedMotion() {
    if (themeState.reduceMotion) return true;
    if (typeof document !== "undefined" && document.documentElement?.dataset?.agyReduceMotion === "1") return true;
    try {
        if (typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
            return true;
        }
    } catch {}
    return false;
}
function clearPickerBootTimers() {
    for (const k of ["mediaTimer", "fallbackTimer", "hostRevealTimer", "revealFrameTimer", "revealTimer"]) {
        if (pickerBoot[k]) { clearTimeout(pickerBoot[k]); pickerBoot[k] = null; }
    }
}
function notifyPickerUiReady(reason) {
    if (pickerBoot.uiReadySent || pickerBoot.disposed) return;
    pickerBoot.uiReadySent = true;
    try {
        window.dispatchEvent(new CustomEvent("agy-ui-ready", { detail: { view: "picker", reason } }));
    } catch {}
    if (typeof apiFetch === "function") {
        apiFetch("/ui/ready", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ view: "picker", reason }),
        }).catch(() => {});
    }
}
function schedulePickerRevealFrame(fn) {
    if (pickerBoot.disposed) return;
    let ran = false;
    const run = () => {
        if (ran || pickerBoot.disposed) return;
        ran = true;
        if (pickerBoot.revealFrameTimer) { clearTimeout(pickerBoot.revealFrameTimer); pickerBoot.revealFrameTimer = null; }
        fn();
    };
    if (typeof requestAnimationFrame === "function") {
        requestAnimationFrame(() => {
            if (pickerBoot.disposed) return;
            requestAnimationFrame(run);
        });
        if (typeof setTimeout === "function") {
            pickerBoot.revealFrameTimer = setTimeout(run, 64);
        }
    } else {
        run();
    }
}
function startPickerRevealAnimation(reason = "ready", opts = {}) {
    if (pickerBoot.disposed) return;
    if (pickerBoot.hostRevealTimer) { clearTimeout(pickerBoot.hostRevealTimer); pickerBoot.hostRevealTimer = null; }
    if (pickerBoot.revealTimer) { clearTimeout(pickerBoot.revealTimer); pickerBoot.revealTimer = null; }
    syncPickerParallaxVars(pickerLastNx, pickerLastNy);
    pickerBoot.pendingFirstReveal = false;
    pickerBoot.hasRevealedOnce = true;
    pickerBoot.everVisiblyRevealed = Boolean(isVisible && !(typeof document !== "undefined" && document.hidden));
    pickerBoot.reason = reason;
    const docEl = typeof document !== "undefined" ? document.documentElement : null;
    if (isPickerReducedMotion()) {
        pickerBoot.phase = "ready";
        if (docEl) docEl.setAttribute?.("data-agy-boot", "ready");
        return;
    }
    const enterRevealing = () => {
        if (pickerBoot.disposed) return;
        pickerBoot.everVisiblyRevealed = Boolean(isVisible && !(typeof document !== "undefined" && document.hidden));
        pickerBoot.phase = "revealing";
        if (docEl) docEl.setAttribute?.("data-agy-boot", "revealing");
        if (typeof setTimeout === "function") {
            pickerBoot.revealTimer = setTimeout(() => {
                pickerBoot.revealTimer = null;
                if (pickerBoot.disposed) return;
                pickerBoot.phase = "ready";
                if (docEl) docEl.setAttribute?.("data-agy-boot", "ready");
            }, PICKER_REVEAL_DURATION_MS);
        } else {
            pickerBoot.phase = "ready";
            if (docEl) docEl.setAttribute?.("data-agy-boot", "ready");
        }
    };
    if (opts && opts.immediateFrame) enterRevealing();
    else schedulePickerRevealFrame(enterRevealing);
}
function revealPickerNow(reason = "ready", opts = {}) {
    if (pickerBoot.disposed) return;
    if (pickerBoot.mediaTimer) { clearTimeout(pickerBoot.mediaTimer); pickerBoot.mediaTimer = null; }
    if (pickerBoot.fallbackTimer) { clearTimeout(pickerBoot.fallbackTimer); pickerBoot.fallbackTimer = null; }
    syncPickerParallaxVars(pickerLastNx, pickerLastNy);
    notifyPickerUiReady(reason);
    const docEl = typeof document !== "undefined" ? document.documentElement : null;
    if (!isVisible) {
        pickerBoot.phase = "pending";
        pickerBoot.pendingFirstReveal = true;
        pickerBoot.reason = reason;
        if (docEl) docEl.setAttribute?.("data-agy-boot", "pending");
        return;
    }
    pickerBoot.reason = reason;
    if (isPickerReducedMotion()) {
        startPickerRevealAnimation(reason, { immediateFrame: true });
        return;
    }
    if (opts.forceShow || pickerBoot.hostRevealReceived) {
        startPickerRevealAnimation(reason, { immediateFrame: Boolean(opts.immediateFrame) });
        return;
    }
    // Hold at data-agy-boot="pending" until BaseWindow.show() dispatches agy-reveal, with local safety fallback
    pickerBoot.phase = "pending";
    if (docEl) docEl.setAttribute?.("data-agy-boot", "pending");
    if (typeof setTimeout === "function") {
        if (pickerBoot.hostRevealTimer) clearTimeout(pickerBoot.hostRevealTimer);
        pickerBoot.hostRevealTimer = setTimeout(() => {
            pickerBoot.hostRevealTimer = null;
            if (!pickerBoot.hasRevealedOnce && isVisible && !pickerBoot.disposed) {
                startPickerRevealAnimation(reason + ":host-fallback", { immediateFrame: true });
            }
        }, PICKER_HOST_REVEAL_FALLBACK_MS);
    } else {
        startPickerRevealAnimation(reason, { immediateFrame: true });
    }
}
function handlePickerFirstVisibleReveal(reason = "tab-visible") {
    if (pickerBoot.disposed || !isVisible) return;
    pickerBoot.hostRevealReceived = true;
    if (!pickerBoot.pendingFirstReveal && pickerBoot.hasRevealedOnce) return;
    revealPickerNow(reason, { forceShow: true });
}
window.addEventListener("agy-reveal", (e) => {
    const det = e && e.detail ? e.detail : {};
    pickerBoot.hostRevealReceived = true;
    if (pickerBoot.hostRevealTimer) { clearTimeout(pickerBoot.hostRevealTimer); pickerBoot.hostRevealTimer = null; }
    if (!isVisible) return;
    if (det && det.fromTabSwitch && pickerBoot.everVisiblyRevealed) return;
    if (pickerBoot.pendingFirstReveal) {
        handlePickerFirstVisibleReveal(det.cold ? "host-cold-reveal" : "host-reveal");
        return;
    }
    const canReplayUnseen = pickerBoot.hasRevealedOnce && !pickerBoot.everVisiblyRevealed && Boolean(det.cold || det.firstReveal || det.replayReveal);
    if ((pickerBoot.uiReadySent && !pickerBoot.hasRevealedOnce) || canReplayUnseen) {
        if (canReplayUnseen && !isPickerReducedMotion() && typeof document !== "undefined" && document.documentElement) {
            document.documentElement.setAttribute?.("data-agy-boot", "pending");
            if (typeof document.documentElement.offsetWidth === "number") void document.documentElement.offsetWidth;
        }
        startPickerRevealAnimation(det.reason || "host-reveal");
    }
});
window.__agyPickerBootApi = {
    getBootState: () => ({
        phase: pickerBoot.phase,
        uiReadySent: pickerBoot.uiReadySent,
        hostRevealReceived: pickerBoot.hostRevealReceived,
        pendingFirstReveal: pickerBoot.pendingFirstReveal,
        hasRevealedOnce: pickerBoot.hasRevealedOnce,
        reason: pickerBoot.reason,
        bootAttr: (typeof document !== "undefined" && document.documentElement?.getAttribute?.("data-agy-boot")) || "",
    }),
    forceRevealForTest: (reason = "test") => revealPickerNow(reason, { forceShow: true, immediateFrame: true }),
};
(() => {
    if (!isVisible) {
        revealPickerNow("boot-hidden");
        return;
    }
    const bgMode = resolvePickerBgMode();
    const waitImg = bgMode === "wallpaper" && themeState.wallpaperEnabled !== false && bgImg && bgImg.style?.display === "block" && Boolean(bgImg.src) && !(bgImg.complete && Number(bgImg.naturalWidth || 0) > 0);
    const waitVid = bgMode === "wallpaper" && themeState.wallpaperEnabled !== false && bgVideo && bgVideo.style?.display === "block" && Boolean(bgVideo.src) && Number(bgVideo.readyState || 0) < 2;
    if (!waitImg && !waitVid) {
        revealPickerNow("immediate");
        return;
    }
    let settled = false;
    const done = (r) => {
        if (settled || pickerBoot.disposed) return;
        settled = true;
        revealPickerNow(r);
    };
    if (waitImg && typeof bgImg.addEventListener === "function") {
        bgImg.addEventListener("load", () => done("img-load"), { once: true });
        bgImg.addEventListener("error", () => done("img-error"), { once: true });
    } else if (waitVid && typeof bgVideo.addEventListener === "function") {
        bgVideo.addEventListener("loadeddata", () => done("video-loadeddata"), { once: true });
        bgVideo.addEventListener("canplay", () => done("video-canplay"), { once: true });
        bgVideo.addEventListener("error", () => done("video-error"), { once: true });
    }
    if (typeof setTimeout === "function") {
        pickerBoot.mediaTimer = setTimeout(() => done("media-timeout"), PICKER_MEDIA_WAIT_MS);
        pickerBoot.fallbackTimer = setTimeout(() => done("timeout-fallback"), PICKER_BOOT_FALLBACK_MS);
    } else {
        done("sync-fallback");
    }
})();

function refreshAll() {
    Promise.all([
        apiFetch("/config").then((r) => r.json()).catch(() => ({})),
        apiFetch("/extras/config").then((r) => r.json()).catch(() => ({})),
        apiFetch("/list").then((r) => r.json()).catch(() => ({ videos: [] })),
        apiFetch("/accounts/list").then((r) => r.json()).catch(() => null),
        apiFetch("/fonts/list").then((r) => r.json()).catch(() => ({ fonts: [] })),
    ]).then(([cfg, ex, listData, accRes, fontRes]) => {
        if (fontRes && Array.isArray(fontRes.fonts)) registerShellCustomFonts(fontRes.fonts);
        hydrateTheme(cfg, ex);
        const nextCfgSig = computeShellConfigSig();
        let needRender = false;
        if (nextCfgSig !== lastConfigSig) {
            lastConfigSig = nextCfgSig;
            applySharedThemeVars();
            needRender = true;
        }
        videosList = Array.isArray(listData?.videos) ? listData.videos : [];
        applyWallpaper();
        if (accRes && Array.isArray(accRes.accounts)) {
            const nextAccSig = computeAccountsSnapSig(accRes);
            if (nextAccSig !== lastAccountsSig) {
                lastAccountsSig = nextAccSig;
                snapshot = accRes;
                needRender = true;
            }
        }
        if (needRender && !editingId && !confirmDelId && !confirmDefaultIso) render();
    });
}

let pickerDeferredRefreshTimer = null;
const hasSyncPickerBootstrap = Boolean(
    INITIAL_ACCOUNTS && Array.isArray(INITIAL_ACCOUNTS.accounts) && INITIAL_ACCOUNTS.accounts.length > 0 &&
    (INITIAL_VIDEOS.length > 0 || resolvePickerBgMode() !== "wallpaper" || themeState.wallpaperEnabled === false)
);
if (hasSyncPickerBootstrap && typeof setTimeout === "function") {
    pickerDeferredRefreshTimer = setTimeout(() => {
        pickerDeferredRefreshTimer = null;
        if (!pickerBoot.disposed) refreshAll();
    }, 1200);
} else {
    refreshAll();
}
const pickerPeriodicRenderTimer = setInterval(() => { if (!document.hidden && !confirmDefaultIso) { if (isVisible && !editingId && !confirmDelId) render(); } }, 30000);

// Custom tooltips in Picker view (replaces native OS title popups)
(() => {
    const tipEl = document.createElement("div");
    tipEl.setAttribute("role", "tooltip");
    tipEl.style.cssText = [
        "position:fixed", "z-index:2147483647", "pointer-events:none", "contain:layout style",
        "opacity:0", "transform:translate3d(0, 4px, 0) scale3d(0.97, 0.97, 1)",
        "transition:opacity var(--agy-dur-fast, 130ms) cubic-bezier(0.16, 1, 0.3, 1), transform var(--agy-dur-fast, 130ms) cubic-bezier(0.16, 1, 0.3, 1), visibility 0s linear var(--agy-dur-fast, 130ms)",
        "visibility:hidden",
        "padding:5px 9px", "max-width:min(320px,85vw)", "line-height:1.35",
        "border-radius:var(--agy-radius-sm,7px)",
        "background:var(--agy-surface-popover,rgba(var(--agy-tint-rgb,14,17,24),var(--agy-surface-modal-alpha,0.92)))",
        "border:1px solid var(--agy-border-strong,rgba(255,255,255,0.22))",
        "box-shadow:var(--agy-shadow-panel,0 10px 28px rgba(0,0,0,0.42))",
        "color:var(--agy-text-primary,#f1f5f9)",
        "font-family:var(--agy-ui-font,'Segoe UI Variable','Segoe UI',system-ui,sans-serif)",
        "font-size:calc(var(--agy-base-font-size,14px) * 0.84)",
        "font-weight:500", "white-space:normal", "word-break:break-word",
    ].join(";");
    document.body.appendChild(tipEl);

    let tipTimer = null;
    let activeEl = null;
    let tabTipShown = false;
    const hideTip = () => {
        clearTimeout(tipTimer);
        tipTimer = null;
        activeEl = null;
        tabTipShown = false;
        tipEl.style.opacity = "0";
        tipEl.style.transform = "translate3d(0, 4px, 0) scale3d(0.97, 0.97, 1)";
        tipEl.style.transition = "opacity var(--agy-dur-fast, 130ms) cubic-bezier(0.4, 0, 1, 1), transform var(--agy-dur-fast, 130ms) cubic-bezier(0.4, 0, 1, 1), visibility 0s linear var(--agy-dur-fast, 130ms)";
        tipEl.style.visibility = "hidden";
    };
    const showTipFor = (el) => {
        if (!el || !el.isConnected) { hideTip(); return; }
        const txt = (el.getAttribute("data-agy-tip") || "").trim();
        if (!txt) { hideTip(); return; }
        tabTipShown = false;
        const r = el.getBoundingClientRect();
        if (tipEl.textContent !== txt) tipEl.textContent = txt;
        const tr = tipEl.getBoundingClientRect();
        const gap = 7;
        let left = r.left + (r.width - tr.width) / 2;
        left = Math.max(8, Math.min(window.innerWidth - tr.width - 8, left));
        let top = r.bottom + gap;
        if (top + tr.height > window.innerHeight - 8) {
            top = Math.max(8, r.top - tr.height - gap);
        }
        tipEl.style.left = Math.round(left) + "px";
        tipEl.style.top = Math.round(top) + "px";
        tipEl.style.transition = "opacity var(--agy-dur-fast, 130ms) cubic-bezier(0.16, 1, 0.3, 1), transform var(--agy-dur-fast, 130ms) cubic-bezier(0.16, 1, 0.3, 1), visibility 0s linear 0s";
        tipEl.style.visibility = "visible";
        tipEl.style.opacity = "1";
        tipEl.style.transform = "translate3d(0, 0, 0) scale3d(1, 1, 1)";
    };
    window.__agyHandleTabTooltip = (msg) => {
        if (!msg || !msg.show || !msg.text || !isVisible || document.hidden) {
            if (tabTipShown || !msg?.show) hideTip();
            return;
        }
        clearTimeout(tipTimer);
        tipTimer = null;
        activeEl = null;
        tabTipShown = true;
        const txt = String(msg.text).trim();
        if (tipEl.textContent !== txt) tipEl.textContent = txt;
        const tr = tipEl.getBoundingClientRect();
        const anchorX = Number(msg.anchorCenterX) || 0;
        let left = anchorX - tr.width / 2;
        left = Math.max(8, Math.min(window.innerWidth - tr.width - 8, left));
        tipEl.style.left = Math.round(left) + "px";
        tipEl.style.top = "6px";
        tipEl.style.visibility = "visible";
        tipEl.style.opacity = "1";
    };
    document.addEventListener("pointerover", (e) => {
        let cur = e.target;
        let found = null;
        while (cur && cur.nodeType === 1) {
            const nt = cur.getAttribute("title");
            if (nt) { cur.setAttribute("data-agy-tip", nt); cur.removeAttribute("title"); found = cur; break; }
            if (cur.getAttribute("data-agy-tip")) { found = cur; break; }
            cur = cur.parentElement;
        }
        if (!found) { if (activeEl) hideTip(); return; }
        if (found === activeEl) return;
        hideTip();
        activeEl = found;
        tipTimer = setTimeout(() => showTipFor(found), 240);
    }, true);
    document.addEventListener("pointerout", (e) => {
        if (!activeEl) return;
        if (e.relatedTarget && activeEl.contains && activeEl.contains(e.relatedTarget)) return;
        hideTip();
    }, true);
    document.addEventListener("pointerdown", hideTip, true);
    window.addEventListener("blur", hideTip);
    window.addEventListener("keydown", (e) => {
        hideTip();
        if (e.key === "Escape" && document.querySelector(".shell-cselect-menu.open")) {
            closeShellCselectMenus();
            return;
        }
        if (e.key === "Escape" && vaultHubState.open) {
            closeVaultHubModal();
            return;
        }
        if (e.key === "Escape" && isoModalMode) {
            closeIsolationDisclaimerModal(true);
            return;
        }
        if (e.key === "Escape" && !editingId && (confirmDelId || confirmDefaultIso)) {
            confirmDelId = null;
            confirmDefaultIso = false;
            render();
        }
    }, true);
})();

try {
    const es = new EventSource(withToken(BASE_URL + "/events"));
    es.addEventListener("fonts", (ev) => {
        try {
            const payload = JSON.parse(ev.data);
            if (payload && Array.isArray(payload.fonts)) registerShellCustomFonts(payload.fonts);
        } catch {}
    });
    es.addEventListener("accounts", (ev) => {
        try {
            const data = JSON.parse(ev.data);
            if (data && Array.isArray(data.accounts)) {
                const nextAccSig = computeAccountsSnapSig(data);
                if (nextAccSig === lastAccountsSig) return;
                lastAccountsSig = nextAccSig;
                snapshot = data;
                if (!isVisible || document.hidden || editingId || confirmDelId || confirmDefaultIso) {
                    deferredAccountsRender = true;
                } else {
                    deferredAccountsRender = false;
                    render();
                }
                if (isVisible && !document.hidden) scheduleUsageStatsRefresh();
                if (isVisible && vaultHubState.open && vaultHubState.tab !== "rules") {
                    void loadVaultHubData({ background: true });
                }
            }
        } catch {}
    });
    const applyPickerWallpaperMetrics = (m) => {
        if (!m || !m.id || (currentVideoId && m.id !== currentVideoId)) return false;
        let changed = false;
        if (typeof m.adaptiveRgb === "string" && m.adaptiveRgb && themeState.adaptiveAccent && themeState.accentRgb !== m.adaptiveRgb) {
            themeState.accentRgb = m.adaptiveRgb;
            changed = true;
        }
        if (m.brightLuma !== null && m.brightLuma !== undefined && Number.isFinite(Number(m.brightLuma))) {
            const bl = Math.max(0, Math.min(255, Math.round(Number(m.brightLuma))));
            if (themeState.wallpaperBrightLuma !== bl) {
                themeState.wallpaperBrightLuma = bl;
                changed = true;
            }
        }
        if (m.darkLuma !== null && m.darkLuma !== undefined && Number.isFinite(Number(m.darkLuma))) {
            const dl = Math.max(0, Math.min(255, Math.round(Number(m.darkLuma))));
            if (themeState.wallpaperDarkLuma !== dl) {
                themeState.wallpaperDarkLuma = dl;
                changed = true;
            }
        }
        if (m.lumaBoost !== null && m.lumaBoost !== undefined && Number.isFinite(Number(m.lumaBoost))) {
            const nextLb = Math.max(0, Math.min(0.92, Number(m.lumaBoost)));
            if (Math.abs((themeState.lumaBoost || 0) - nextLb) > 0.002) {
                themeState.lumaBoost = nextLb;
                changed = true;
            }
        }
        if (changed) {
            lastConfigSig = computeShellConfigSig();
            applySharedThemeVars();
        }
        return changed;
    };
    es.addEventListener("config", (ev) => {
        try {
            const cfg = JSON.parse(ev.data);
            const prevId = themeState.currentId;
            const prevSig = [themeState.lang, themeState.privacyMode, themeState.privacyHideStyle, themeState.privacyRevealMode, themeState.privacyHidePaths].join("|");
            hydrateTheme(cfg, null);
            const wpIdChanged = Boolean(themeState.currentId && themeState.currentId !== prevId);
            if (wpIdChanged) {
                themeState.lumaBoost = 0;
                themeState.wallpaperBrightLuma = null;
                themeState.wallpaperDarkLuma = null;
            }
            const nextCfgSig = computeShellConfigSig();
            if (nextCfgSig === lastConfigSig) return;
            lastConfigSig = nextCfgSig;
            applySharedThemeVars();
            applyWallpaper();
            if (wpIdChanged && BASE_URL && typeof apiFetch === "function") {
                const wantId = themeState.currentId;
                apiFetch("/wallpaper/metrics?id=" + encodeURIComponent(wantId))
                    .then((r) => (r && r.ok ? r.json() : null))
                    .then((d) => {
                        if (d && d.metrics && themeState.currentId === wantId) {
                            applyPickerWallpaperMetrics(d.metrics);
                        }
                    })
                    .catch(() => {});
            }
            const nextSig = [themeState.lang, themeState.privacyMode, themeState.privacyHideStyle, themeState.privacyRevealMode, themeState.privacyHidePaths].join("|");
            if (nextSig !== prevSig) {
                if (!isVisible || document.hidden || editingId || confirmDelId || confirmDefaultIso) deferredAccountsRender = true;
                else render();
            }
        } catch {}
    });
    es.addEventListener("extras", (ev) => {
        try {
            const ex = JSON.parse(ev.data);
            const prevLang = themeState.lang;
            hydrateTheme(null, ex);
            const nextCfgSig = computeShellConfigSig();
            if (nextCfgSig === lastConfigSig && themeState.lang === prevLang) return;
            lastConfigSig = nextCfgSig;
            applySharedThemeVars();
            syncPickerShader();
            if (themeState.lang !== prevLang) {
                if (!isVisible || document.hidden || editingId || confirmDelId || confirmDefaultIso) deferredAccountsRender = true;
                else render();
            }
        } catch {}
    });
    es.addEventListener("wallpaper-metrics", (ev) => {
        try {
            const m = JSON.parse(ev.data);
            applyPickerWallpaperMetrics(m);
        } catch {}
    });
    es.addEventListener("video-proxy-ready", (ev) => {
        try {
            const payload = JSON.parse(ev.data);
            if (!payload || !payload.id) return;
            const match = videosList.find((v) => v && v.id === payload.id);
            if (match) match.proxyBakedFilter = payload.bakedFilter || null;
            if (payload.id === currentVideoId && resolvePickerBgMode() === "wallpaper") {
                pickerActiveBakedFilter = payload.bakedFilter || null;
                applyPickerVideoFilter(match || null);
            }
        } catch {}
    });
    es.addEventListener("tab-tooltip", (ev) => {
        try {
            const msg = JSON.parse(ev.data);
            if (typeof window.__agyHandleTabTooltip === "function") window.__agyHandleTabTooltip(msg);
        } catch {}
    });
    if (__boot.mediaEnabled !== false) {
        const pVol = {
            volume: 100,
            muted: false,
            dragging: false,
            lockUntil: 0,
            closeTimer: null,
            pushTimer: null,
            loaded: false,
            pop: null,
            track: null,
            fill: null,
        };
        const ensurePickerVolPop = () => {
            if (pVol.pop) return pVol.pop;
            const pop = document.createElement("div");
            pop.id = "picker-tb-vol-pop";
            pop.className = "tb-vol-pop";
            const track = document.createElement("div");
            track.id = "picker-tb-vol-track";
            track.className = "tb-vol-vtrack";
            track.setAttribute("role", "slider");
            track.setAttribute("aria-label", "Volume");
            track.setAttribute("aria-valuemin", "0");
            track.setAttribute("aria-valuemax", "100");
            track.setAttribute("aria-valuenow", "100");
            const rail = document.createElement("div");
            rail.className = "tb-vol-vrail";
            const fill = document.createElement("div");
            fill.id = "picker-tb-vol-fill";
            fill.className = "tb-vol-vfill";
            rail.appendChild(fill);
            track.appendChild(rail);
            pop.appendChild(track);
            if (document.body) document.body.appendChild(pop);
            pVol.pop = pop;
            pVol.track = track;
            pVol.fill = fill;
            const applyUi = (vol, muted) => {
                const v = Math.max(0, Math.min(100, Math.round(Number(vol) || 0)));
                const isMuted = Boolean(muted) || v === 0;
                pVol.volume = v;
                pVol.muted = isMuted;
                const dv = isMuted ? 0 : v;
                if (pVol.fill && pVol.fill.style) {
                    pVol.fill.style.height = "100%";
                    pVol.fill.style.transform = "scaleY(" + (dv / 100).toFixed(3) + ")";
                }
                if (pVol.track && pVol.track.setAttribute) pVol.track.setAttribute("aria-valuenow", String(dv));
            };
            const pushVol = (vol, muted) => {
                pVol.lockUntil = Date.now() + 700;
                clearTimeout(pVol.pushTimer);
                pVol.pushTimer = setTimeout(() => {
                    const body = { volume: Math.max(0, Math.min(100, Math.round(vol))), muted: Boolean(muted) };
                    apiFetch("/media/volume", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify(body),
                    }).catch(() => {});
                }, 35);
            };
            let popExitTimer = null;
            const setOpen = (open) => {
                clearTimeout(pVol.closeTimer);
                pVol.closeTimer = null;
                if (popExitTimer) { clearTimeout(popExitTimer); popExitTimer = null; }
                const next = Boolean(open);
                const wasOpen = Boolean(pop.classList && pop.classList.contains("open"));
                if (pop.classList) {
                    if (next) {
                        pop.classList.remove("closing");
                        pop.classList.add("open");
                    } else {
                        pop.classList.remove("open");
                        if (wasOpen && !isPickerReducedMotion() && typeof setTimeout === "function") {
                            pop.classList.add("closing");
                            popExitTimer = setTimeout(() => {
                                popExitTimer = null;
                                pop.classList?.remove?.("closing");
                            }, 150);
                        } else {
                            pop.classList.remove("closing");
                        }
                    }
                }
                if (wasOpen !== next) {
                    apiFetch("/media/ui", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ action: "vol-pop-state", source: "widget", open: next }),
                    }).catch(() => {});
                }
            };
            pVol.applyUi = applyUi;
            pVol.setOpen = setOpen;
            if (pVol.track) {
                const calc = (clientY) => {
                    const r = typeof pVol.track.getBoundingClientRect === "function" ? pVol.track.getBoundingClientRect() : { bottom: 114, height: 110 };
                    const ratio = Math.max(0, Math.min(1, ((Number(r.bottom) || 0) - clientY) / Math.max(1, Number(r.height) || 110)));
                    return Math.round(ratio * 100);
                };
                pVol.track.addEventListener("mousedown", (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    pVol.dragging = true;
                    pVol.track.classList?.add("dragging");
                    const applyEv = (ev) => {
                        const val = calc(ev.clientY);
                        applyUi(val, val === 0);
                        pushVol(val, val === 0);
                    };
                    applyEv(e);
                    const onMove = (ev) => applyEv(ev);
                    const onUp = () => {
                        window.removeEventListener("mousemove", onMove);
                        window.removeEventListener("mouseup", onUp);
                        window.removeEventListener("blur", onUp);
                        pVol.dragging = false;
                        pVol.track.classList?.remove("dragging");
                        if (!(pop.matches && pop.matches(":hover"))) {
                            pVol.closeTimer = setTimeout(() => { if (!pVol.dragging) setOpen(false); }, 180);
                        }
                    };
                    window.addEventListener("mousemove", onMove);
                    window.addEventListener("mouseup", onUp);
                    window.addEventListener("blur", onUp);
                });
            }
            pop.addEventListener("wheel", (e) => {
                e.preventDefault();
                e.stopPropagation();
                const cur = pVol.muted ? 0 : pVol.volume;
                const next = Math.max(0, Math.min(100, cur + (e.deltaY < 0 ? 5 : -5)));
                applyUi(next, next === 0);
                pushVol(next, next === 0);
            }, { passive: false });
            pop.addEventListener("mouseenter", () => {
                clearTimeout(pVol.closeTimer);
                pVol.closeTimer = null;
            });
            pop.addEventListener("mouseleave", () => {
                if (pVol.dragging) return;
                clearTimeout(pVol.closeTimer);
                pVol.closeTimer = setTimeout(() => {
                    pVol.closeTimer = null;
                    if (!pVol.dragging && !(pop.matches && pop.matches(":hover"))) setOpen(false);
                }, 180);
            });
            return pop;
        };
        const syncPickerInitialVol = () => {
            if (pVol.loaded) return;
            pVol.loaded = true;
            apiFetch("/media/rich")
                .then((r) => r.json())
                .then((d) => {
                    if (d && typeof d === "object" && Number.isFinite(Number(d.volume)) && !pVol.dragging && Date.now() > pVol.lockUntil) {
                        ensurePickerVolPop();
                        pVol.applyUi(d.volume, Boolean(d.muted));
                    }
                })
                .catch(() => {});
        };
        es.addEventListener("media", (ev) => {
            try {
                const d = JSON.parse(ev.data);
                if (d && typeof d === "object" && Number.isFinite(Number(d.volume)) && !pVol.dragging && Date.now() > pVol.lockUntil) {
                    pVol.loaded = true;
                    ensurePickerVolPop();
                    pVol.applyUi(d.volume, Boolean(d.muted));
                }
            } catch {}
        });
        es.addEventListener("media-ui", (ev) => {
            try {
                const msg = JSON.parse(ev.data);
                if (!msg || typeof msg !== "object" || msg.source === "widget") return;
                if (!isVisible || document.hidden) return;
                if (msg.action === "vol-hover-enter") {
                    const pop = ensurePickerVolPop();
                    syncPickerInitialVol();
                    clearTimeout(pVol.closeTimer);
                    pVol.closeTimer = null;
                    const vw = Math.max(120, Number(window.innerWidth) || 1280);
                    const srcW = Number(msg.viewportWidth) > 0 ? Number(msg.viewportWidth) : vw;
                    const scale = vw / srcW;
                    const rawCx = Number.isFinite(Number(msg.anchorCenterX))
                        ? Number(msg.anchorCenterX) * scale
                        : (vw - (Number(msg.anchorRightPx) || 170) * scale);
                    const left = Math.max(8, Math.min(vw - 34 - 8, Math.round(rawCx - 17)));
                    if (pop.style) {
                        pop.style.left = left + "px";
                        pop.style.top = "4px";
                    }
                    pVol.setOpen(true);
                } else if (msg.action === "vol-hover-leave") {
                    if (!pVol.pop || pVol.dragging) return;
                    clearTimeout(pVol.closeTimer);
                    pVol.closeTimer = setTimeout(() => {
                        pVol.closeTimer = null;
                        if (!pVol.dragging && !(pVol.pop.matches && pVol.pop.matches(":hover"))) pVol.setOpen(false);
                    }, 280);
                }
            } catch {}
        });
        document.addEventListener("mousedown", (e) => {
            if (!pVol.pop || !pVol.pop.classList || !pVol.pop.classList.contains("open")) return;
            const path = e.composedPath ? e.composedPath() : [];
            if (!path.includes(pVol.pop)) pVol.setOpen(false);
        });
        window.addEventListener("keydown", (e) => {
            if (e.key === "Escape" && pVol.pop && pVol.pop.classList && pVol.pop.classList.contains("open")) {
                pVol.setOpen(false);
            }
        }, true);
        window.addEventListener("agy-tab-visibility", (e) => {
            if (!e?.detail?.visible && pVol.setOpen) pVol.setOpen(false);
        });
        window.addEventListener("pagehide", () => {
            clearTimeout(pVol.closeTimer);
            clearTimeout(pVol.pushTimer);
        });
    }
    es.addEventListener("usage-stats", () => {
        scheduleUsageStatsRefresh();
    });
    es.addEventListener("vault-open-hub", (ev) => {
        try {
            const msg = JSON.parse(ev.data);
            openVaultHubModal(msg?.tab || "skills");
        } catch {}
    });
    window.addEventListener("pagehide", () => {
        pickerBoot.disposed = true;
        if (bannerCloseTimer) { clearTimeout(bannerCloseTimer); bannerCloseTimer = null; }
        if (statsDrawerCloseTimer) { clearTimeout(statsDrawerCloseTimer); statsDrawerCloseTimer = null; }
        if (pickerDeferredRefreshTimer) { clearTimeout(pickerDeferredRefreshTimer); pickerDeferredRefreshTimer = null; }
        clearPickerBootTimers();
        clearPickerVideoDetachTimer();
        clearInterval(pickerPeriodicRenderTimer);
        try { es.close(); } catch {}
    });
} catch {}
