let snapshot = { activeId: "", viewMode: "picker", openTabOrder: [], accounts: [] };
let lastReportedHeight = 0;

const MEDIA_ENABLED = __boot.mediaEnabled !== false;
const TB_ICONS = {
    note: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>',
    prev: '<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor"><path d="M6 6h2v12H6zm3.5 6l8.5 6V6z"/></svg>',
    next: '<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor"><path d="M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z"/></svg>',
    play: '<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>',
    pause: '<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor"><path d="M6 5h4v14H6zm8 0h4v14h-4z"/></svg>',
    volOn: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>',
    volOff: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>',
};

const tbPlayerPrefs = {
    showPlayer: true,
    playerPosition: "tabbar",
    tabbarPriority: "player", // "player" | "tabs"
    hidePlayerWhenIdle: false,
    playerOpenMode: "click",
    lyricsBarMode: "player",
    eqPosition: "composer",
    lyricsOffsetSec: 0,
};

const tbMedia = {
    data: {},
    trackKey: "",
    coverUrl: "",
    anchorPos: 0,
    anchorTs: 0,
    volume: 100,
    muted: false,
    volLockUntil: 0,
    lyrics: [],
    lastLyricIdx: -2,
    desiredTextW: 138,
    cardOpen: false,
    volPopOpen: false,
    hoverFrozen: false,
    pendingText: "",
    pendingIsLyric: false,
    lyricTimer: null,
    volTimer: null,
    volHoverTimer: null,
};

const MIN_TB_TEXT_W = 104;
const MAX_TB_TEXT_W = 460;
const TAB_FULL_MIN_W = 153;
const TAB_AVATAR_SLOT_W = 39;

let tbMeasureCanvas = null;
function measureTbStringPx(text) {
    const str = String(text || "");
    if (!str) return 0;
    const fontPx = Math.max(10, Math.round(14 * 0.78));
    try {
        if (!tbMeasureCanvas && typeof document.createElement === "function") {
            tbMeasureCanvas = document.createElement("canvas");
        }
        const ctx = tbMeasureCanvas && typeof tbMeasureCanvas.getContext === "function"
            ? tbMeasureCanvas.getContext("2d")
            : null;
        if (ctx && typeof ctx.measureText === "function") {
            const fontFam = themeState.uiFontChoice || "'Segoe UI Variable', 'Segoe UI', system-ui, sans-serif";
            ctx.font = "500 " + fontPx + "px " + fontFam;
            const w = ctx.measureText(str).width;
            if (Number.isFinite(w) && w > 0) return Math.ceil(w);
        }
    } catch {}
    return Math.ceil(str.length * fontPx * 0.58);
}

function updateTbDesiredTextWidth() {
    const d = tbMedia.data || {};
    if (!d.title) {
        const idleTxt = themeState.lang !== "en" ? "Музыка" : "Music";
        tbMedia.desiredTextW = Math.max(54, Math.min(110, measureTbStringPx(idleTxt) + 10));
        return tbMedia.desiredTextW;
    }
    const baseLabel = (d.artist ? d.artist + " — " : "") + d.title;
    let maxW = measureTbStringPx(baseLabel);
    if (tbPlayerPrefs.lyricsBarMode === "player" && Array.isArray(tbMedia.lyrics) && tbMedia.lyrics.length > 0) {
        for (const item of tbMedia.lyrics) {
            if (!item || !item.txt) continue;
            const lw = measureTbStringPx(item.txt);
            if (lw > maxW) maxW = lw;
        }
    }
    tbMedia.desiredTextW = Math.max(MIN_TB_TEXT_W, Math.min(MAX_TB_TEXT_W, Math.ceil(maxW) + 10));
    return tbMedia.desiredTextW;
}

function setTbTip(el, txt) {
    if (!el) return;
    const s = String(txt || "").trim();
    if (s) el.setAttribute("data-agy-tip", s);
    else el.removeAttribute("data-agy-tip");
    if (typeof el.removeAttribute === "function") el.removeAttribute("title");
}

let tbTipTimer = null;
let tbTipActiveEl = null;
let tbTipVisible = false;
function sendTabTooltip(show, text = "", anchorCenterX = 0) {
    const nextShow = Boolean(show && text);
    if (!nextShow) {
        if (!tbTipVisible) return;
        tbTipVisible = false;
    } else {
        tbTipVisible = true;
    }
    apiFetch("/tabs/tooltip", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ show: nextShow, text: nextShow ? text : "", anchorCenterX: Math.round(Number(anchorCenterX) || 0) }),
    }).catch(() => {});
}
function hideTbCustomTip() {
    clearTimeout(tbTipTimer);
    tbTipTimer = null;
    tbTipActiveEl = null;
    sendTabTooltip(false);
}
function findTbTipTarget(start) {
    let cur = start;
    while (cur && cur.nodeType === 1) {
        const nt = cur.getAttribute && cur.getAttribute("title");
        if (nt) {
            cur.setAttribute("data-agy-tip", nt);
            cur.removeAttribute("title");
            return cur;
        }
        if (cur.getAttribute && cur.getAttribute("data-agy-tip")) return cur;
        cur = cur.parentElement;
    }
    return null;
}
document.addEventListener("pointerover", (e) => {
    const target = findTbTipTarget(e.target);
    if (!target) { if (tbTipActiveEl || tbTipVisible) hideTbCustomTip(); return; }
    if (target === tbTipActiveEl) return;
    hideTbCustomTip();
    tbTipActiveEl = target;
    tbTipTimer = setTimeout(() => {
        if (!target || !target.isConnected) { hideTbCustomTip(); return; }
        const txt = (target.getAttribute("data-agy-tip") || "").trim();
        if (!txt) { hideTbCustomTip(); return; }
        const r = typeof target.getBoundingClientRect === "function" ? target.getBoundingClientRect() : { left: 0, width: 0 };
        const cx = Math.round((Number(r.left) || 0) + (Number(r.width) || 0) / 2);
        sendTabTooltip(true, txt, cx);
    }, 240);
}, true);
document.addEventListener("pointerout", (e) => {
    if (!tbTipActiveEl) return;
    const rel = e.relatedTarget;
    if (rel && tbTipActiveEl.contains && tbTipActiveEl.contains(rel)) return;
    hideTbCustomTip();
}, true);
document.addEventListener("pointerdown", hideTbCustomTip, true);
window.addEventListener("blur", hideTbCustomTip);
window.addEventListener("keydown", hideTbCustomTip, true);

function hydrateTbPlayerPrefs(ex) {
    if (!ex || typeof ex !== "object") return;
    if (typeof ex.showPlayer === "boolean") tbPlayerPrefs.showPlayer = ex.showPlayer;
    if (ex.playerPosition === "tabbar" || ex.playerPosition === "sidebar") tbPlayerPrefs.playerPosition = ex.playerPosition;
    if (ex.tabbarPriority === "player" || ex.tabbarPriority === "tabs") tbPlayerPrefs.tabbarPriority = ex.tabbarPriority;
    if (typeof ex.hidePlayerWhenIdle === "boolean") tbPlayerPrefs.hidePlayerWhenIdle = ex.hidePlayerWhenIdle;
    if (ex.widgetOpenMode === "hover" || ex.widgetOpenMode === "click") tbPlayerPrefs.playerOpenMode = ex.widgetOpenMode;
    else if (ex.playerOpenMode === "hover" || ex.playerOpenMode === "click") tbPlayerPrefs.playerOpenMode = ex.playerOpenMode;
    else if (typeof ex.hoverOpenPlayer === "boolean") tbPlayerPrefs.playerOpenMode = ex.hoverOpenPlayer ? "hover" : "click";
    if (ex.lyricsBarMode === "player" || ex.lyricsBarMode === "composer" || ex.lyricsBarMode === "off") {
        tbPlayerPrefs.lyricsBarMode = ex.lyricsBarMode;
    } else if (typeof ex.showLyricsInBar === "boolean") {
        tbPlayerPrefs.lyricsBarMode = ex.showLyricsInBar ? "player" : "off";
    }
    if (ex.eqPosition === "composer" || ex.eqPosition === "header" || ex.eqPosition === "off") tbPlayerPrefs.eqPosition = ex.eqPosition;
    if (Number.isFinite(Number(ex.lyricsOffsetSec))) tbPlayerPrefs.lyricsOffsetSec = Math.max(-5, Math.min(5, Number(ex.lyricsOffsetSec)));
}

function parseTbLrc(lrc) {
    const out = [];
    for (const rawLine of String(lrc || "").split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        const tags = [...line.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
        if (!tags.length) continue;
        const txt = line.replace(/\[\d+:\d+(?:\.\d+)?\]/g, "").trim();
        if (!txt) continue;
        for (const m of tags) {
            out.push({ sec: parseInt(m[1], 10) * 60 + parseFloat(m[2]), txt });
        }
    }
    out.sort((a, b) => a.sec - b.sec);
    return out;
}

const tbNowMs = () => (typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now());

function getTbInterpolatedPos() {
    const d = tbMedia.data;
    if (!d || !d.title) return 0;
    let pos = tbMedia.anchorPos;
    if (d.status === "Playing" && tbMedia.anchorTs > 0) {
        pos += (tbNowMs() - tbMedia.anchorTs) / 1000;
    }
    if (d.dur > 0) pos = Math.min(d.dur, pos);
    return Math.max(0, pos);
}

function shouldShowTbPlayer() {
    if (!MEDIA_ENABLED) return false;
    if (!tbPlayerPrefs.showPlayer) return false;
    if (tbPlayerPrefs.playerPosition !== "tabbar") return false;
    const hasTrack = Boolean(tbMedia.data && tbMedia.data.title);
    if (!hasTrack && tbPlayerPrefs.hidePlayerWhenIdle) return false;
    return true;
}

function sendTbMediaUi(action) {
    const root = document.getElementById("tb-player");
    const payload = { action, source: "tabbar" };
    if (root && typeof root.getBoundingClientRect === "function") {
        const r = root.getBoundingClientRect();
        payload.anchorLeftPx = Math.max(0, Math.round(r.left));
        payload.anchorRightPx = Math.max(0, Math.round(window.innerWidth - r.right));
        payload.anchorWidthPx = Math.max(0, Math.round(r.width));
    }
    apiFetch("/media/ui", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    }).catch(() => {});
}

function sendTbVolUi(action) {
    const volBtn = document.getElementById("tb-pl-vol");
    const payload = {
        action,
        source: "tabbar",
        viewportWidth: Math.max(1, Math.round(Number(window.innerWidth) || 0)),
    };
    if (volBtn && typeof volBtn.getBoundingClientRect === "function") {
        const r = volBtn.getBoundingClientRect();
        payload.anchorCenterX = Math.max(0, Math.round((Number(r.left) || 0) + (Number(r.width) || 0) / 2));
        payload.anchorRightPx = Math.max(0, Math.round((Number(window.innerWidth) || 0) - (Number(r.right) || 0)));
    }
    apiFetch("/media/ui", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    }).catch(() => {});
}

function sendTbMediaCmd(cmd) {
    apiFetch("/media/" + cmd, { method: "POST" }).catch(() => {});
}

function pushTbVolume(vol, muted) {
    tbMedia.volLockUntil = Date.now() + 700;
    clearTimeout(tbMedia.volTimer);
    tbMedia.volTimer = setTimeout(() => {
        const body = {};
        if (vol !== undefined) body.volume = Math.max(0, Math.min(100, Math.round(vol)));
        if (typeof muted === "boolean") body.muted = muted;
        apiFetch("/media/volume", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
        }).catch(() => {});
    }, 35);
}

const tbSwapTimers = new WeakMap();
function triggerTbSwap(el, cls = "tb-media-swap") {
    if (!el || !el.classList || isTabbarReducedMotion()) return;
    if (typeof document !== "undefined" && document.documentElement?.dataset?.agyBoot === "pending") return;
    const prev = tbSwapTimers.get(el);
    if (prev) {
        if (prev.raf && typeof cancelAnimationFrame === "function") { try { cancelAnimationFrame(prev.raf); } catch {} }
        if (prev.timer) clearTimeout(prev.timer);
    }
    el.classList.remove(cls);
    const arm = () => {
        if (!el.isConnected && el.isConnected !== undefined) return;
        el.classList.add(cls);
        const timer = typeof setTimeout === "function" ? setTimeout(() => {
            tbSwapTimers.delete(el);
            el.classList?.remove?.(cls);
        }, 190) : null;
        tbSwapTimers.set(el, { raf: 0, timer });
    };
    if (typeof requestAnimationFrame === "function") {
        const raf = requestAnimationFrame(arm);
        tbSwapTimers.set(el, { raf, timer: null });
    } else {
        arm();
    }
}

function setTbTextSafe(text, isLyric) {
    tbMedia.pendingText = text;
    tbMedia.pendingIsLyric = Boolean(isLyric);
    if (tbMedia.hoverFrozen) return;
    const el = document.getElementById("tb-pl-text");
    if (!el) return;
    const prevTxt = el.textContent;
    const changed = prevTxt !== text;
    if (changed) el.textContent = text;
    el.classList.toggle("is-lyric", Boolean(isLyric));
    if (changed && prevTxt) {
        triggerTbSwap(el, "tb-media-swap");
    }
}

function syncTbLyricTimer() {
    const active = shouldShowTbPlayer()
        && tbPlayerPrefs.lyricsBarMode === "player"
        && tbMedia.data.status === "Playing"
        && tbMedia.lyrics.length > 0
        && !document.hidden;
    if (active) {
        if (!tbMedia.lyricTimer) {
            tbMedia.lyricTimer = setInterval(updateTbLyricLine, 220);
        }
    } else if (tbMedia.lyricTimer) {
        clearInterval(tbMedia.lyricTimer);
        tbMedia.lyricTimer = null;
    }
}

function updateTbLyricLine() {
    const d = tbMedia.data;
    if (!d || !d.title) return;
    const baseLabel = (d.artist ? d.artist + " — " : "") + d.title;
    if (tbPlayerPrefs.lyricsBarMode !== "player" || d.status !== "Playing" || !tbMedia.lyrics.length) {
        tbMedia.lastLyricIdx = -2;
        setTbTextSafe(baseLabel, false);
        return;
    }
    const adjPos = getTbInterpolatedPos() + 0.18 + (Number(tbPlayerPrefs.lyricsOffsetSec) || 0);
    let idx = -1;
    for (let i = 0; i < tbMedia.lyrics.length; i++) {
        if (tbMedia.lyrics[i].sec <= adjPos) idx = i;
        else break;
    }
    if (idx !== tbMedia.lastLyricIdx) {
        tbMedia.lastLyricIdx = idx;
        if (idx >= 0) setTbTextSafe(tbMedia.lyrics[idx].txt, true);
        else setTbTextSafe(baseLabel, false);
    }
}

function fetchTbTrackLyrics(d) {
    if (!MEDIA_ENABLED || !d || !d.title || tbPlayerPrefs.lyricsBarMode !== "player") return;
    const expectedKey = (d.artist || "") + "||" + d.title;
    const qs = "artist=" + encodeURIComponent(d.artist || "") + "&title=" + encodeURIComponent(d.title || "") + "&duration=" + encodeURIComponent(Math.round(d.dur || 0));
    apiFetch("/media/lyrics?" + qs)
        .then((r) => r.json())
        .then((ly) => {
            if (expectedKey !== tbMedia.trackKey) return;
            tbMedia.lyrics = (ly && ly.synced) ? parseTbLrc(ly.synced) : [];
            tbMedia.lastLyricIdx = -2;
            updateTbDesiredTextWidth();
            updateTbLyricLine();
            updateTbPlayerTier();
            syncTbLyricTimer();
        })
        .catch(() => {});
}

function computeTabbarLayout({ barW, openCount, hasTrack, showPlayer, showHeaderEq, desiredTextW, priority }) {
    const pickerPlusAddReserve = 148 + (openCount > 0 ? 34 : 0);
    const avail = Math.max(120, Math.round((Number(barW) || 1280) - pickerPlusAddReserve));
    const tabsFullW = openCount * TAB_FULL_MIN_W;
    const tabsAvW = openCount * TAB_AVATAR_SLOT_W;
    const wantTextW = Math.max(hasTrack ? MIN_TB_TEXT_W : 54, Number(desiredTextW) || 138);

    if (!showPlayer) {
        const tabDensity = tabsFullW <= avail ? "full" : "avatar";
        return { tabDensity, playerTier: "hidden", textW: 0, scrollTabs: tabDensity === "avatar" && tabsAvW > avail };
    }

    const playerChromeFull = hasTrack ? (132 + (showHeaderEq ? 16 : 0)) : 38;
    const idealPlayerFullW = playerChromeFull + wantTextW;
    const playerCompactW = 86;
    const playerIconW = 36;
    const prio = priority === "tabs" ? "tabs" : "player";

    if (tabsFullW + idealPlayerFullW <= avail) {
        return { tabDensity: "full", playerTier: "full", textW: wantTextW, scrollTabs: false };
    }

    if (prio === "tabs") {
        const remAfterFullTabs = avail - tabsFullW;
        if (remAfterFullTabs >= playerChromeFull + 88) {
            return {
                tabDensity: "full",
                playerTier: "full",
                textW: Math.min(wantTextW, Math.floor(remAfterFullTabs - playerChromeFull)),
                scrollTabs: false,
            };
        }
        if (remAfterFullTabs >= playerCompactW) {
            return { tabDensity: "full", playerTier: "compact", textW: 0, scrollTabs: false };
        }
        if (remAfterFullTabs >= playerIconW) {
            return { tabDensity: "full", playerTier: "icon", textW: 0, scrollTabs: false };
        }
        const remAfterAv = avail - tabsAvW;
        if (remAfterAv >= idealPlayerFullW) {
            return { tabDensity: "avatar", playerTier: "full", textW: wantTextW, scrollTabs: false };
        }
        if (remAfterAv >= playerChromeFull + 96) {
            return {
                tabDensity: "avatar",
                playerTier: "full",
                textW: Math.floor(remAfterAv - playerChromeFull),
                scrollTabs: false,
            };
        }
        if (remAfterAv >= playerCompactW) {
            return { tabDensity: "avatar", playerTier: "compact", textW: 0, scrollTabs: false };
        }
        return {
            tabDensity: "avatar",
            playerTier: "icon",
            textW: 0,
            scrollTabs: tabsAvW > (avail - playerIconW),
        };
    }

    // Priority: "player" (default) — compress tabs to avatar-only before shrinking player
    const minAvatarBand = openCount > 0 ? Math.min(tabsAvW, Math.max(78, Math.floor(avail * 0.36))) : 0;
    const playerBudget = Math.max(0, avail - minAvatarBand);

    let playerTier = "icon";
    let textW = 0;
    if (!hasTrack) {
        if (playerBudget >= idealPlayerFullW) {
            playerTier = "full";
            textW = wantTextW;
        } else {
            playerTier = "icon";
        }
    } else if (playerBudget >= idealPlayerFullW) {
        playerTier = "full";
        textW = wantTextW;
    } else if (playerBudget >= playerChromeFull + 96) {
        playerTier = "full";
        textW = Math.floor(playerBudget - playerChromeFull);
    } else if (playerBudget >= playerCompactW) {
        playerTier = "compact";
    } else {
        playerTier = "icon";
    }
    const estPlayerW = playerTier === "full"
        ? (playerChromeFull + textW)
        : (playerTier === "compact" ? playerCompactW : playerIconW);
    return {
        tabDensity: "avatar",
        playerTier,
        textW,
        scrollTabs: tabsAvW > Math.max(0, avail - estPlayerW),
    };
}

function updateTbPlayerTier() {
    const root = document.getElementById("tb-player");
    const bar = document.getElementById("bar");
    const tabsEl = document.getElementById("tabs");
    if (!bar) return;
    const rectW = typeof bar.getBoundingClientRect === "function" ? Number(bar.getBoundingClientRect().width) : 0;
    const barW = rectW > 120 ? rectW : (Number(window.innerWidth) || 1280);
    const openCount = Array.isArray(snapshot.openTabOrder) ? snapshot.openTabOrder.length : 0;
    const d = tbMedia.data || {};
    const hasTrack = Boolean(d.title);
    const showPlayer = shouldShowTbPlayer();
    const showHeaderEq = hasTrack && tbPlayerPrefs.eqPosition === "header";
    const layout = computeTabbarLayout({
        barW,
        openCount,
        hasTrack,
        showPlayer,
        showHeaderEq,
        desiredTextW: tbMedia.desiredTextW,
        priority: tbPlayerPrefs.tabbarPriority,
    });
    if (tabsEl) {
        if (tabsEl.dataset.tabDensity !== layout.tabDensity) tabsEl.dataset.tabDensity = layout.tabDensity;
    }
    if (root && showPlayer) {
        if (root.dataset.tier !== layout.playerTier) root.dataset.tier = layout.playerTier;
        if (layout.playerTier === "full" && layout.textW > 0 && root.style && typeof root.style.setProperty === "function") {
            root.style.setProperty("--tb-pl-text-w", layout.textW + "px");
        }
    }
}

function ensureTbPlayerMounted() {
    const root = document.getElementById("tb-player");
    if (!root || !MEDIA_ENABLED || root.dataset.mounted === "1") return root;
    root.dataset.mounted = "1";
    root.innerHTML =
        '<button type="button" class="tb-pl-info" id="tb-pl-info">' +
            '<span class="tb-pl-cover" id="tb-pl-cover">' + TB_ICONS.note + '<img id="tb-pl-img" alt=""></span>' +
            '<span class="tb-pl-text" id="tb-pl-text"></span>' +
            '<span class="tb-pl-eq" id="tb-pl-eq"><span></span><span></span><span></span><span></span></span>' +
        '</button>' +
        '<div class="tb-pl-ctrls" id="tb-pl-ctrls">' +
            '<button type="button" class="tb-pl-btn tb-pl-prev" id="tb-pl-prev">' + TB_ICONS.prev + '</button>' +
            '<button type="button" class="tb-pl-btn tb-pl-play" id="tb-pl-play">' + TB_ICONS.play + '</button>' +
            '<button type="button" class="tb-pl-btn tb-pl-next" id="tb-pl-next">' + TB_ICONS.next + '</button>' +
            '<button type="button" class="tb-pl-btn tb-pl-vol" id="tb-pl-vol">' + TB_ICONS.volOn + '</button>' +
        '</div>';

    const infoBtn = document.getElementById("tb-pl-info");
    const prevBtn = document.getElementById("tb-pl-prev");
    const playBtn = document.getElementById("tb-pl-play");
    const nextBtn = document.getElementById("tb-pl-next");
    const volBtn = document.getElementById("tb-pl-vol");

    root.addEventListener("mouseenter", () => {
        tbMedia.hoverFrozen = true;
    });
    root.addEventListener("mouseleave", () => {
        tbMedia.hoverFrozen = false;
        if (tbMedia.pendingText) setTbTextSafe(tbMedia.pendingText, tbMedia.pendingIsLyric);
    });

    if (infoBtn) {
        infoBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            if (tbPlayerPrefs.playerOpenMode === "hover") return;
            sendTbMediaUi("toggle-card");
        });
        infoBtn.addEventListener("keydown", (e) => {
            if (e.key !== "Enter" && e.key !== " ") return;
            e.preventDefault();
            if (tbPlayerPrefs.playerOpenMode === "hover") return;
            sendTbMediaUi("toggle-card");
        });
        infoBtn.addEventListener("mouseenter", () => {
            hideTbCustomTip();
            if (tbPlayerPrefs.playerOpenMode === "hover") sendTbMediaUi("hover-enter");
        });
        infoBtn.addEventListener("mouseleave", () => {
            if (tbPlayerPrefs.playerOpenMode === "hover") sendTbMediaUi("hover-leave");
        });
    }
    if (prevBtn) prevBtn.addEventListener("click", (e) => { e.stopPropagation(); sendTbMediaCmd("prev"); });
    if (playBtn) playBtn.addEventListener("click", (e) => { e.stopPropagation(); sendTbMediaCmd("playpause"); });
    if (nextBtn) nextBtn.addEventListener("click", (e) => { e.stopPropagation(); sendTbMediaCmd("next"); });
    if (volBtn) {
        volBtn.addEventListener("mouseenter", () => {
            hideTbCustomTip();
            clearTimeout(tbMedia.volHoverTimer);
            tbMedia.volHoverTimer = setTimeout(() => {
                tbMedia.volHoverTimer = null;
                sendTbVolUi("vol-hover-enter");
            }, 65);
        });
        volBtn.addEventListener("mouseleave", () => {
            clearTimeout(tbMedia.volHoverTimer);
            tbMedia.volHoverTimer = null;
            sendTbVolUi("vol-hover-leave");
        });
        volBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            clearTimeout(tbMedia.volHoverTimer);
            tbMedia.volHoverTimer = null;
            const nextMuted = !tbMedia.muted;
            const nextVol = (!nextMuted && tbMedia.volume <= 0) ? 50 : tbMedia.volume;
            tbMedia.muted = nextMuted;
            tbMedia.volume = nextVol;
            renderTbPlayer();
            pushTbVolume(nextVol, nextMuted);
            sendTbVolUi("vol-hover-enter");
        });
        volBtn.addEventListener("wheel", (e) => {
            e.preventDefault();
            e.stopPropagation();
            const cur = tbMedia.muted ? 0 : tbMedia.volume;
            const next = Math.max(0, Math.min(100, cur + (e.deltaY < 0 ? 5 : -5)));
            tbMedia.volume = next;
            tbMedia.muted = next === 0;
            renderTbPlayer();
            pushTbVolume(next, next === 0);
        }, { passive: false });
    }

    if (typeof ResizeObserver === "function") {
        try {
            const ro = new ResizeObserver(() => updateTbPlayerTier());
            const bar = document.getElementById("bar");
            if (bar) ro.observe(bar);
        } catch {}
    }
    window.addEventListener("resize", updateTbPlayerTier);
    return root;
}

function applyTbMediaData(d) {
    if (!MEDIA_ENABLED) return;
    const prevTk = tbMedia.trackKey;
    if (!d || !d.title) {
        tbMedia.data = {};
        tbMedia.trackKey = "";
        tbMedia.coverUrl = "";
        tbMedia.lyrics = [];
        tbMedia.lastLyricIdx = -2;
        updateTbDesiredTextWidth();
        syncTbLyricTimer();
        renderTbPlayer();
        return;
    }
    const tk = (d.artist || "") + "||" + d.title;
    const incomingPos = Number(d.pos) || 0;
    const sameTrack = tk === prevTk && tbMedia.data.status === d.status;
    if (!sameTrack || d.status !== "Playing" || Math.abs(incomingPos - getTbInterpolatedPos()) >= 1.2) {
        tbMedia.anchorPos = incomingPos;
        tbMedia.anchorTs = tbNowMs();
    }
    tbMedia.data = d;
    if (Date.now() > tbMedia.volLockUntil && Number.isFinite(Number(d.volume))) {
        tbMedia.volume = Math.max(0, Math.min(100, Math.round(Number(d.volume))));
        tbMedia.muted = Boolean(d.muted) || tbMedia.volume === 0;
    }
    const nextCover = d.coverKey
        ? withToken(BASE_URL + "/media/cover?key=" + encodeURIComponent(d.coverKey) + "&rev=" + encodeURIComponent(d.coverRev || "lo"))
        : "";
    tbMedia.coverUrl = nextCover;

    if (tk !== prevTk) {
        tbMedia.trackKey = tk;
        tbMedia.lyrics = [];
        tbMedia.lastLyricIdx = -2;
        updateTbDesiredTextWidth();
        fetchTbTrackLyrics(d);
    }
    renderTbPlayer();
    updateTbLyricLine();
    syncTbLyricTimer();
}

let tbPlayerCloseTimer = null;
function removeDomNodeSafe(node, parent) {
    if (!node) return;
    if (typeof node.remove === "function") {
        node.remove();
        return;
    }
    if (parent && Array.isArray(parent.children)) {
        const idx = parent.children.indexOf(node);
        if (idx >= 0) parent.children.splice(idx, 1);
    }
}

function renderTbPlayer() {
    const root = document.getElementById("tb-player");
    if (!root) {
        updateTbPlayerTier();
        return;
    }
    const wantShow = shouldShowTbPlayer();
    const wasVisible = root.style.display === "inline-flex";
    if (!wantShow) {
        syncTbLyricTimer();
        updateTbPlayerTier();
        if (tbPlayerCloseTimer) { clearTimeout(tbPlayerCloseTimer); tbPlayerCloseTimer = null; }
        root.classList?.remove?.("tb-pl-enter");
        if (wasVisible && !isTabbarReducedMotion() && typeof setTimeout === "function" && typeof document !== "undefined" && document.documentElement?.dataset?.agyBoot === "ready") {
            root.setAttribute?.("data-agy-closing", "1");
            tbPlayerCloseTimer = setTimeout(() => {
                tbPlayerCloseTimer = null;
                root.removeAttribute?.("data-agy-closing");
                root.style.display = "none";
            }, 160);
        } else {
            root.removeAttribute?.("data-agy-closing");
            root.style.display = "none";
        }
        return;
    }
    if (tbPlayerCloseTimer) { clearTimeout(tbPlayerCloseTimer); tbPlayerCloseTimer = null; }
    root.removeAttribute?.("data-agy-closing");
    ensureTbPlayerMounted();
    root.style.display = "inline-flex";
    if (!wasVisible && !isTabbarReducedMotion() && typeof document !== "undefined" && document.documentElement?.dataset?.agyBoot === "ready") {
        triggerTbSwap(root, "tb-pl-enter");
    }
    const ru = themeState.lang !== "en";
    const d = tbMedia.data || {};
    const hasTrack = Boolean(d.title);
    const playing = d.status === "Playing";
    root.classList.toggle("is-idle", !hasTrack);
    root.classList.toggle("is-paused", hasTrack && !playing);
    root.classList.toggle("card-open", Boolean(tbMedia.cardOpen));

    const imgEl = document.getElementById("tb-pl-img");
    if (imgEl) {
        if (hasTrack && tbMedia.coverUrl) {
            const covChanged = imgEl.src !== tbMedia.coverUrl;
            if (covChanged) {
                imgEl.src = tbMedia.coverUrl;
                triggerTbSwap(imgEl, "tb-media-swap");
            }
            imgEl.style.display = "block";
        } else {
            imgEl.removeAttribute("src");
            imgEl.style.display = "none";
        }
    }

    const infoBtn = document.getElementById("tb-pl-info");
    if (infoBtn) setTbTip(infoBtn, "");
    if (!hasTrack) {
        setTbTextSafe(ru ? "Музыка" : "Music", false);
    } else if (tbPlayerPrefs.lyricsBarMode !== "player" || !playing || !tbMedia.lyrics.length) {
        setTbTextSafe((d.artist ? d.artist + " — " : "") + d.title, false);
    }

    const eqEl = document.getElementById("tb-pl-eq");
    if (eqEl) {
        const showEq = hasTrack && tbPlayerPrefs.eqPosition === "header";
        eqEl.classList.toggle("show", showEq);
        eqEl.classList.toggle("playing", showEq && playing);
    }
    const playBtn = document.getElementById("tb-pl-play");
    if (playBtn) {
        const wantPlayKey = playing ? "pause" : "play";
        if (playBtn.dataset.agyIcon !== wantPlayKey) {
            playBtn.dataset.agyIcon = wantPlayKey;
            playBtn.innerHTML = playing ? TB_ICONS.pause : TB_ICONS.play;
        }
        setTbTip(playBtn, playing ? (ru ? "Пауза" : "Pause") : (ru ? "Воспроизвести" : "Play"));
    }
    const prevBtn = document.getElementById("tb-pl-prev");
    if (prevBtn) setTbTip(prevBtn, ru ? "Предыдущий трек" : "Previous track");
    const nextBtn = document.getElementById("tb-pl-next");
    if (nextBtn) setTbTip(nextBtn, ru ? "Следующий трек" : "Next track");
    const volBtn = document.getElementById("tb-pl-vol");
    if (volBtn) {
        const isMuted = tbMedia.muted || tbMedia.volume === 0;
        const wantVolKey = isMuted ? "off" : "on";
        if (volBtn.dataset.agyIcon !== wantVolKey) {
            volBtn.dataset.agyIcon = wantVolKey;
            volBtn.innerHTML = isMuted ? TB_ICONS.volOff : TB_ICONS.volOn;
        }
        setTbTip(volBtn, "");
        volBtn.setAttribute("aria-label", (ru ? "Громкость: " : "Volume: ") + (isMuted ? "0%" : tbMedia.volume + "%"));
        volBtn.classList.toggle("open", Boolean(tbMedia.volPopOpen));
    }
    updateTbPlayerTier();
}

function syncTabbarRightPadding(scale = 1) {
    try {
        const rs = document.documentElement && document.documentElement.style;
        if (!rs || typeof rs.setProperty !== "function") return;
        const wco = typeof navigator !== "undefined" ? navigator.windowControlsOverlay : null;
        if (wco && typeof wco.getTitlebarAreaRect === "function") {
            const rect = wco.getTitlebarAreaRect();
            const vw = Number(window.innerWidth) || 0;
            if (rect && rect.width > 0 && vw > 0) {
                const rightOcc = Math.max(8, Math.round(vw - (rect.x + rect.width)) + 4);
                rs.setProperty("--agy-tb-right-pad", rightOcc + "px");
                return;
            }
        }
        const isMac = typeof navigator !== "undefined" && /mac/i.test(String(navigator.platform || navigator.userAgent || ""));
        if (isMac) {
            rs.setProperty("--agy-tb-right-pad", "8px");
            return;
        }
        const safeScale = Math.max(0.75, Math.min(1.5, Number(scale) || 1));
        const rightPx = Math.max(96, Math.round(138 / safeScale) + 2);
        rs.setProperty("--agy-tb-right-pad", rightPx + "px");
    } catch {}
}

function syncBarHeight() {
    const f = Math.max(12, Math.min(18, Math.round(Number(themeState.fontSizePx) || 14)));
    syncTabbarRightPadding(f / 14);
    const target = Math.max(34, Math.min(56, Math.round(40 * (f / 14))));
    if (target !== lastReportedHeight) {
        lastReportedHeight = target;
        apiFetch("/tabs/bar-height", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ height: target }),
        }).catch(() => {});
    }
}

let lastTabbarStructureSig = "";
function computeTabbarStructureSig(snap) {
    const s = snap || {};
    const accById = new Map((s.accounts || []).map((a) => [a.id, a]));
    const open = (s.openTabOrder || []).filter((id) => accById.has(id));
    const parts = open.map((id) => {
        const a = accById.get(id);
        return [
            a.id, a.customLabel || "", a.displayName || "", a.email || "",
            a.avatar || "", a.avatarKey || "", a.status || "",
            a.waitingForUser ? 1 : 0, a.activeAgentCount || 0,
        ].join(":");
    });
    return [
        themeState.lang !== "en" ? "ru" : "en",
        themeState.privacyMode ? 1 : 0,
        themeState.privacyHideStyle || "",
        themeState.privacyHidePaths ? 1 : 0,
        parts.join("|"),
    ].join("||");
}

function syncActiveTabHighlight() {
    const pickerBtn = document.getElementById("btn-picker");
    const tabsEl = document.getElementById("tabs");
    if (pickerBtn) pickerBtn.classList.toggle("active", snapshot.viewMode === "picker");
    if (tabsEl && tabsEl.children) {
        for (let i = 0; i < tabsEl.children.length; i++) {
            const node = tabsEl.children[i];
            if (node && node.classList && node.classList.contains("tab") && node.dataset) {
                const isAct = snapshot.viewMode === "tab" && snapshot.activeId === node.dataset.accId;
                node.classList.toggle("active", isAct);
            }
        }
    }
    renderTbPlayer();
}

const _seenTabIds = new Set();
const _tabElsById = new Map();
const _tabExitTimers = new Map();
let _hintEl = null;
let _addBtnEl = null;
let _hasCompletedInitialTabRender = false;

function scheduleTabExitRemoval(id, tabEl, tabsEl) {
    if (!tabEl) return;
    const prevTid = _tabExitTimers.get(id);
    if (prevTid) { clearTimeout(prevTid); _tabExitTimers.delete(id); }
    _tabElsById.delete(id);
    if (isTabbarReducedMotion() || typeof setTimeout !== "function" || (typeof document !== "undefined" && document.documentElement?.dataset?.agyBoot !== "ready")) {
        removeDomNodeSafe(tabEl, tabsEl);
        return;
    }
    tabEl.classList?.remove?.("active", "agy-tab-enter");
    tabEl.classList?.add?.("agy-tab-exit");
    tabEl.setAttribute?.("aria-hidden", "true");
    const done = () => {
        const cur = _tabExitTimers.get(id);
        if (cur) clearTimeout(cur);
        _tabExitTimers.delete(id);
        if (!_tabElsById.has(id)) {
            removeDomNodeSafe(tabEl, tabsEl);
        }
    };
    const tid = setTimeout(done, 155);
    _tabExitTimers.set(id, tid);
}

function reconcileTabChildren(tabsEl, desiredNodes) {
    if (!tabsEl) return;
    if (typeof tabsEl.insertBefore !== "function") {
        // Fallback for lightweight VM DOM stubs without insertBefore: preserve closing tabs at end
        const exiting = [];
        if (Array.isArray(tabsEl.children)) {
            for (const c of tabsEl.children) {
                if (c && c.classList && c.classList.contains("agy-tab-exit")) exiting.push(c);
            }
        }
        if (typeof tabsEl.replaceChildren === "function") tabsEl.replaceChildren(...desiredNodes, ...exiting);
        else tabsEl.children = [...desiredNodes, ...exiting];
        return;
    }
    let anchor = tabsEl.firstElementChild || null;
    for (let i = 0; i < desiredNodes.length; i++) {
        const want = desiredNodes[i];
        while (anchor && anchor.classList && anchor.classList.contains("agy-tab-exit")) {
            anchor = anchor.nextElementSibling;
        }
        if (anchor === want) {
            anchor = anchor.nextElementSibling;
            continue;
        }
        tabsEl.insertBefore(want, anchor);
    }
}

function render() {
    hideTbCustomTip();
    const nextStructSig = computeTabbarStructureSig(snapshot);
    const tabsEl = document.getElementById("tabs");
    const barEl = document.getElementById("bar");
    if (lastTabbarStructureSig === nextStructSig && tabsEl && tabsEl.children && tabsEl.children.length > 0) {
        syncActiveTabHighlight();
        return;
    }
    lastTabbarStructureSig = nextStructSig;
    const ru = themeState.lang !== "en";
    setShellKnownDisplayNames(snapshot.accounts);
    const pickerBtn = document.getElementById("btn-picker");
    const pickerLbl = document.getElementById("lbl-picker");

    pickerLbl.textContent = ru ? "Аккаунты" : "Accounts";
    setTbTip(pickerBtn, ru ? "Экран выбора аккаунта и лимитов" : "Account Picker & Quotas");
    pickerBtn.classList.toggle("active", snapshot.viewMode === "picker");

    const accById = new Map((snapshot.accounts || []).map((a) => [a.id, a]));
    const openIds = (snapshot.openTabOrder || []).filter((id) => accById.has(id));
    const tabCountStr = String(Math.max(1, Math.min(6, openIds.length)));
    if (barEl && barEl.style && typeof barEl.style.setProperty === "function") {
        barEl.style.setProperty("--agy-tab-count", tabCountStr);
    }
    if (tabsEl && tabsEl.style && typeof tabsEl.style.setProperty === "function") {
        tabsEl.style.setProperty("--agy-tab-count", tabCountStr);
    }

    if (openIds.length === 0) {
        for (const [prevId, prevNode] of [..._tabElsById.entries()]) {
            scheduleTabExitRemoval(prevId, prevNode, tabsEl);
        }
        if (_addBtnEl) {
            removeDomNodeSafe(_addBtnEl, tabsEl);
            _addBtnEl = null;
        }
        _seenTabIds.clear();
        if (!_hintEl) {
            _hintEl = document.createElement("span");
            _hintEl.className = "hint";
        }
        _hintEl.textContent = ru ? "Выберите аккаунт на экране ниже" : "Select an account below to open a tab";
        reconcileTabChildren(tabsEl, [_hintEl]);
        renderTbPlayer();
        return;
    }

    if (_hintEl) {
        removeDomNodeSafe(_hintEl, tabsEl);
        _hintEl = null;
    }

    // Batch FLIP layout reads before mutating order/DOM
    const reduced = isTabbarReducedMotion();
    const canFlip = !reduced && _hasCompletedInitialTabRender && typeof tabsEl?.children?.[0]?.getBoundingClientRect === "function";
    const prevLeftById = new Map();
    if (canFlip) {
        for (const [eid, eNode] of _tabElsById.entries()) {
            if (eNode && eNode.isConnected !== false) {
                try {
                    const r = eNode.getBoundingClientRect();
                    if (r && Number.isFinite(r.left)) prevLeftById.set(eid, r.left);
                } catch {}
            }
        }
    }

    const nextOpenSet = new Set(openIds);
    for (const prevId of [..._seenTabIds]) {
        if (!nextOpenSet.has(prevId)) _seenTabIds.delete(prevId);
    }
    for (const [prevId, prevNode] of [..._tabElsById.entries()]) {
        if (!nextOpenSet.has(prevId)) {
            scheduleTabExitRemoval(prevId, prevNode, tabsEl);
        }
    }

    const isRevealedOrAsyncTabs = _hasCompletedInitialTabRender || (typeof document !== "undefined" && document.documentElement?.dataset?.agyBoot === "ready");
    const animateDynamicNewTabs = isRevealedOrAsyncTabs && !reduced;
    const orderedNodes = [];
    const newlyEnteredTabs = [];

    let tabIdx = 0;
    for (const id of openIds) {
        const acc = accById.get(id);
        const isActive = snapshot.viewMode === "tab" && snapshot.activeId === id;
        const st = getStatusMeta(acc, ru);
        const title = getAccountTitle(acc, ru);
        const subEmail = acc.email && acc.email !== title ? acc.email : "";
        const showActiveStatus = st.key === "working" || st.key === "waiting" || st.key === "starting" || st.key === "error";
        const isNewlyAddedTab = animateDynamicNewTabs && !_seenTabIds.has(id);
        _seenTabIds.add(id);

        if (_tabExitTimers.has(id)) {
            clearTimeout(_tabExitTimers.get(id));
            _tabExitTimers.delete(id);
        }

        let tab = _tabElsById.get(id);
        let refs = tab && tab.__agyRefs;
        if (!tab) {
            tab = document.createElement("div");
            const av = document.createElement("div");
            av.className = "tab-av";
            const dot = document.createElement("span");
            dot.className = "tab-status-dot";
            const meta = document.createElement("div");
            meta.className = "tab-meta";
            const nameRow = document.createElement("div");
            nameRow.className = "tab-name-row";
            const nameEl = document.createElement("span");
            nameRow.appendChild(nameEl);
            const subEl = document.createElement("div");
            subEl.className = "tab-sub";
            meta.append(nameRow, subEl);
            const closeBtn = document.createElement("button");
            closeBtn.className = "tab-close";
            closeBtn.innerHTML = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';
            closeBtn.onclick = (e) => {
                e.stopPropagation();
                apiFetch("/tabs/close", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ id }),
                }).catch(() => {});
            };
            tab.onclick = () => {
                apiFetch("/tabs/open", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ id }),
                }).catch(() => {});
            };
            tab.append(av, dot, meta, closeBtn);
            refs = { av, dot, meta, nameEl, subEl, closeBtn, avSig: "", metaSig: "" };
            tab.__agyRefs = refs;
            _tabElsById.set(id, tab);
        }

        tab.removeAttribute?.("aria-hidden");
        tab.className = "tab" + (isActive ? " active" : "") + (isNewlyAddedTab ? " agy-tab-enter" : "");
        if (isNewlyAddedTab) {
            newlyEnteredTabs.push(tab);
        }
        if (tab.style && typeof tab.style.setProperty === "function") {
            tab.style.setProperty("--agy-stagger", String(Math.min(6, tabIdx)));
        }
        tabIdx++;
        if (tab.dataset) tab.dataset.accId = id;

        const isEmailTitle = title.includes("@");
        const isPrivTitle = isAccountTitlePrivate(acc, title);
        const dispTitle = formatPrivacyValue(title, isEmailTitle, isPrivTitle);
        const dispSubEmail = formatPrivacyValue(subEmail, true, false);
        const safeTipTitle = (themeState.privacyMode && isPrivTitle)
            ? (acc.id === "default" ? (ru ? "Основной аккаунт" : "Primary account") : (ru ? "Аккаунт" : "Account"))
            : getSafePrivacyTip(title);
        setTbTip(tab, safeTipTitle + (!themeState.privacyMode && acc.email ? " (" + acc.email + ")" : "") + (showActiveStatus ? (" — " + st.label) : ""));
        setTbTip(refs.closeBtn, ru ? "Закрыть вкладку" : "Close tab");

        const avSig = [
            acc.avatar || "", acc.avatarKey || "", title,
            themeState.privacyMode ? 1 : 0, themeState.privacyHideStyle || "",
        ].join("|");
        if (refs.avSig !== avSig) {
            refs.avSig = avSig;
            mountShellAvatar(refs.av, acc);
        }

        if (st && st.color && refs.dot.style.background !== st.color) {
            refs.dot.style.background = st.color;
        }
        const metaSig = [dispTitle, isEmailTitle ? 1 : 0, isPrivTitle ? 1 : 0, showActiveStatus ? 1 : 0, st.color || "", st.label || "", dispSubEmail, subEmail ? 1 : 0].join("|");
        if (refs.metaSig !== metaSig) {
            refs.metaSig = metaSig;
            refs.nameEl.className = "tab-name" + (isEmailTitle ? " tab-email" : (isPrivTitle ? " tab-private" : ""));
            if (refs.nameEl.textContent !== dispTitle) refs.nameEl.textContent = dispTitle;
            refs.subEl.innerHTML =
                (showActiveStatus ? ('<span class="st-text" style="color:' + st.color + ';">' + esc(st.label) + '</span>' + (subEmail ? '<span>·</span>' : '')) : '') +
                (subEmail ? '<span class="tab-email" style="overflow:hidden;text-overflow:ellipsis;">' + esc(dispSubEmail) + '</span>' : (!showActiveStatus ? '<span>' + esc(st.label) + '</span>' : ''));
        }

        orderedNodes.push(tab);
    }

    if (!_addBtnEl) {
        _addBtnEl = document.createElement("button");
        _addBtnEl.className = "tab-add-btn";
        _addBtnEl.innerHTML = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>';
        _addBtnEl.onclick = () => {
            apiFetch("/tabs/show-picker", { method: "POST" }).catch(() => {});
        };
    }
    setTbTip(_addBtnEl, ru ? "Открыть или добавить аккаунт" : "Open or add account");
    orderedNodes.push(_addBtnEl);

    reconcileTabChildren(tabsEl, orderedNodes);

    if (newlyEnteredTabs.length && typeof setTimeout === "function") {
        setTimeout(() => {
            for (const nt of newlyEnteredTabs) nt.classList?.remove?.("agy-tab-enter");
        }, 320);
    }

    // Batch FLIP layout transition for existing tabs that shifted horizontally
    if (canFlip && prevLeftById.size > 0 && typeof requestAnimationFrame === "function") {
        const shifted = [];
        for (const [fid, fNode] of _tabElsById.entries()) {
            if (!prevLeftById.has(fid) || fNode.classList.contains("agy-tab-enter")) continue;
            try {
                const nextR = fNode.getBoundingClientRect();
                const dx = Math.round((prevLeftById.get(fid) || 0) - (nextR?.left || 0));
                if (Math.abs(dx) >= 2 && Math.abs(dx) <= 640) {
                    shifted.push({ el: fNode, dx });
                }
            } catch {}
        }
        if (shifted.length) {
            for (const item of shifted) {
                item.el.style.transition = "none";
                item.el.style.transform = `translate3d(${item.dx}px, 0, 0)`;
            }
            requestAnimationFrame(() => {
                for (const item of shifted) {
                    item.el.style.transition = "transform 160ms cubic-bezier(0.16, 1, 0.3, 1)";
                    item.el.style.transform = "";
                }
                if (typeof setTimeout === "function") {
                    setTimeout(() => {
                        for (const item of shifted) {
                            item.el.style.transition = "";
                        }
                    }, 180);
                }
            });
        }
    }

    _hasCompletedInitialTabRender = true;
    renderTbPlayer();
}

document.getElementById("btn-picker").onclick = () => {
    apiFetch("/tabs/show-picker", { method: "POST" }).catch(() => {});
};
const tabsWheelEl = document.getElementById("tabs");
if (tabsWheelEl) {
    tabsWheelEl.addEventListener("wheel", (e) => {
        if ((tabsWheelEl.scrollWidth || 0) <= (tabsWheelEl.clientWidth || 0) + 1) return;
        const delta = Math.abs(e.deltaY || 0) >= Math.abs(e.deltaX || 0) ? (e.deltaY || 0) : (e.deltaX || 0);
        if (!delta) return;
        e.preventDefault();
        tabsWheelEl.scrollLeft = (Number(tabsWheelEl.scrollLeft) || 0) + delta;
        hideTbCustomTip();
    }, { passive: false });
}
window.__agyTabbarApi = {
    computeTabbarLayout,
    measureTbStringPx,
    updateTbDesiredTextWidth,
    updateTbPlayerTier,
    setTbTextSafe,
    getBootState: () => ({
        phase: tabbarBoot.phase,
        uiReadySent: tabbarBoot.uiReadySent,
        reason: tabbarBoot.reason,
        bootAttr: (typeof document !== "undefined" && document.documentElement?.getAttribute?.("data-agy-boot")) || "",
    }),
    getState: () => ({
        prefs: Object.assign({}, tbPlayerPrefs),
        desiredTextW: tbMedia.desiredTextW,
        lyricsCount: tbMedia.lyrics.length,
    }),
};

const TABBAR_HOST_REVEAL_FALLBACK_MS = 550;
const TABBAR_REVEAL_DURATION_MS = 620;
const tabbarBoot = {
    phase: "pending",
    uiReadySent: false,
    hostRevealReceived: false,
    hasRevealedOnce: false,
    reason: "",
    hostRevealTimer: null,
    revealFrameTimer: null,
    revealTimer: null,
    disposed: false,
};
function isTabbarReducedMotion() {
    if (themeState.reduceMotion) return true;
    if (typeof document !== "undefined" && document.documentElement?.dataset?.agyReduceMotion === "1") return true;
    try {
        if (typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
            return true;
        }
    } catch {}
    return false;
}
function scheduleTabbarRevealFrame(fn) {
    if (tabbarBoot.disposed) return;
    let ran = false;
    const run = () => {
        if (ran || tabbarBoot.disposed) return;
        ran = true;
        if (tabbarBoot.revealFrameTimer) { clearTimeout(tabbarBoot.revealFrameTimer); tabbarBoot.revealFrameTimer = null; }
        fn();
    };
    if (typeof requestAnimationFrame === "function") {
        requestAnimationFrame(() => {
            if (tabbarBoot.disposed) return;
            requestAnimationFrame(run);
        });
        if (typeof setTimeout === "function") {
            tabbarBoot.revealFrameTimer = setTimeout(run, 64);
        }
    } else {
        run();
    }
}
function startTabbarRevealAnimation(reason = "host-reveal", opts = {}) {
    if (tabbarBoot.disposed || (tabbarBoot.hasRevealedOnce && !(opts && opts.replay))) return;
    if (tabbarBoot.hostRevealTimer) { clearTimeout(tabbarBoot.hostRevealTimer); tabbarBoot.hostRevealTimer = null; }
    if (tabbarBoot.revealTimer) { clearTimeout(tabbarBoot.revealTimer); tabbarBoot.revealTimer = null; }
    syncBarHeight();
    tabbarBoot.hasRevealedOnce = true;
    tabbarBoot.reason = reason;
    const docEl = typeof document !== "undefined" ? document.documentElement : null;
    if (isTabbarReducedMotion()) {
        tabbarBoot.phase = "ready";
        if (docEl) docEl.setAttribute?.("data-agy-boot", "ready");
        return;
    }
    const enterRevealing = () => {
        if (tabbarBoot.disposed) return;
        tabbarBoot.phase = "revealing";
        if (docEl) docEl.setAttribute?.("data-agy-boot", "revealing");
        if (typeof setTimeout === "function") {
            tabbarBoot.revealTimer = setTimeout(() => {
                tabbarBoot.revealTimer = null;
                if (tabbarBoot.disposed) return;
                tabbarBoot.phase = "ready";
                if (docEl) docEl.setAttribute?.("data-agy-boot", "ready");
            }, TABBAR_REVEAL_DURATION_MS);
        } else {
            tabbarBoot.phase = "ready";
            if (docEl) docEl.setAttribute?.("data-agy-boot", "ready");
        }
    };
    if (opts && opts.immediateFrame) enterRevealing();
    else scheduleTabbarRevealFrame(enterRevealing);
}
function revealTabbarNow(reason = "boot") {
    if (tabbarBoot.disposed) return;
    syncBarHeight();
    if (!tabbarBoot.uiReadySent) {
        tabbarBoot.uiReadySent = true;
        try {
            window.dispatchEvent(new CustomEvent("agy-ui-ready", { detail: { view: "tabbar", reason } }));
        } catch {}
        if (typeof apiFetch === "function") {
            apiFetch("/ui/ready", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ view: "tabbar", reason }),
            }).catch(() => {});
        }
    }
    if (tabbarBoot.hasRevealedOnce) return;
    tabbarBoot.reason = reason;
    if (isTabbarReducedMotion()) {
        startTabbarRevealAnimation(reason, { immediateFrame: true });
        return;
    }
    if (tabbarBoot.hostRevealReceived) {
        startTabbarRevealAnimation(reason);
        return;
    }
    const docEl = typeof document !== "undefined" ? document.documentElement : null;
    tabbarBoot.phase = "pending";
    if (docEl) docEl.setAttribute?.("data-agy-boot", "pending");
    if (typeof setTimeout === "function") {
        if (tabbarBoot.hostRevealTimer) clearTimeout(tabbarBoot.hostRevealTimer);
        tabbarBoot.hostRevealTimer = setTimeout(() => {
            tabbarBoot.hostRevealTimer = null;
            if (!tabbarBoot.hasRevealedOnce && !tabbarBoot.disposed) {
                startTabbarRevealAnimation(reason + ":host-fallback", { immediateFrame: true });
            }
        }, TABBAR_HOST_REVEAL_FALLBACK_MS);
    } else {
        startTabbarRevealAnimation(reason, { immediateFrame: true });
    }
}
window.addEventListener("agy-reveal", (e) => {
    const det = e && e.detail ? e.detail : {};
    tabbarBoot.hostRevealReceived = true;
    if (tabbarBoot.hostRevealTimer) { clearTimeout(tabbarBoot.hostRevealTimer); tabbarBoot.hostRevealTimer = null; }
    // Never reset an already-revealed TabBar back to data-agy-boot="pending" (prevents 67ms blank flash + staggered replay on splash dismiss)
    if (tabbarBoot.hasRevealedOnce) return;
    if (tabbarBoot.uiReadySent) {
        startTabbarRevealAnimation(det.reason || "host-reveal");
    }
});

const INITIAL_CONFIG = __boot.initialConfig || {};
const INITIAL_EXTRAS = __boot.initialExtras || {};
const INITIAL_ACCOUNTS = __boot.initialAccounts || {};
const INITIAL_FONTS = Array.isArray(__boot.initialFonts) ? __boot.initialFonts : [];
const INITIAL_MEDIA = __boot.initialMedia && typeof __boot.initialMedia === "object" ? __boot.initialMedia : null;
if (INITIAL_FONTS.length && typeof registerShellCustomFonts === "function") {
    registerShellCustomFonts(INITIAL_FONTS);
}
hydrateTheme(INITIAL_CONFIG, INITIAL_EXTRAS);
hydrateTbPlayerPrefs(INITIAL_EXTRAS);
// Pre-seed lastReportedHeight from initial fontSizePx so cold boot never sends a redundant POST /tabs/bar-height reflow
{
    const initF = Math.max(12, Math.min(18, Math.round(Number(themeState.fontSizePx) || 14)));
    lastReportedHeight = Math.max(34, Math.min(56, Math.round(40 * (initF / 14))));
}
updateTbDesiredTextWidth();
applySharedThemeVars();
if (INITIAL_ACCOUNTS && Array.isArray(INITIAL_ACCOUNTS.accounts)) snapshot = INITIAL_ACCOUNTS;
let lastConfigSig = computeShellConfigSig();
let lastAccountsSig = computeAccountsSnapSig(snapshot);
render();
if (MEDIA_ENABLED && INITIAL_MEDIA && (INITIAL_MEDIA.title || INITIAL_MEDIA.status)) {
    applyTbMediaData(INITIAL_MEDIA);
}
revealTabbarNow("boot");

function refreshAll() {
    Promise.all([
        apiFetch("/config").then((r) => r.json()).catch(() => ({})),
        apiFetch("/extras/config").then((r) => r.json()).catch(() => ({})),
        apiFetch("/accounts/list").then((r) => r.json()).catch(() => null),
        apiFetch("/fonts/list").then((r) => r.json()).catch(() => ({ fonts: [] })),
        MEDIA_ENABLED ? apiFetch("/media/rich").then((r) => r.json()).catch(() => null) : Promise.resolve(null),
    ]).then(([cfg, ex, accRes, fontRes, mediaRes]) => {
        if (fontRes && Array.isArray(fontRes.fonts)) registerShellCustomFonts(fontRes.fonts);
        hydrateTheme(cfg, ex);
        hydrateTbPlayerPrefs(ex);
        const nextCfgSig = computeShellConfigSig();
        let needRender = false;
        if (nextCfgSig !== lastConfigSig) {
            lastConfigSig = nextCfgSig;
            applySharedThemeVars();
            syncBarHeight();
            needRender = true;
        }
        updateTbDesiredTextWidth();
        if (accRes && Array.isArray(accRes.accounts)) {
            const nextAccSig = computeAccountsSnapSig(accRes);
            if (nextAccSig !== lastAccountsSig) {
                lastAccountsSig = nextAccSig;
                snapshot = accRes;
                needRender = true;
            }
        }
        if (mediaRes && typeof mediaRes === "object") {
            applyTbMediaData(mediaRes);
        }
        if (needRender) render();
        else renderTbPlayer();
    });
}

let tabbarDeferredRefreshTimer = null;
const hasSyncTabbarBootstrap = Boolean(INITIAL_ACCOUNTS && Array.isArray(INITIAL_ACCOUNTS.accounts) && INITIAL_ACCOUNTS.accounts.length > 0);
if (hasSyncTabbarBootstrap && typeof setTimeout === "function") {
    tabbarDeferredRefreshTimer = setTimeout(() => {
        tabbarDeferredRefreshTimer = null;
        if (!tabbarBoot.disposed) refreshAll();
    }, 1200);
} else {
    refreshAll();
}

try {
    const es = new EventSource(withToken(BASE_URL + "/events"));
    es.addEventListener("fonts", (ev) => {
        try {
            const payload = JSON.parse(ev.data);
            if (payload && Array.isArray(payload.fonts)) {
                registerShellCustomFonts(payload.fonts);
                updateTbDesiredTextWidth();
                renderTbPlayer();
            }
        } catch {}
    });
    es.addEventListener("accounts", (ev) => {
        try {
            const data = JSON.parse(ev.data);
            if (data && Array.isArray(data.accounts)) {
                const nextAccSig = computeAccountsSnapSig(data);
                if (nextAccSig !== lastAccountsSig) {
                    lastAccountsSig = nextAccSig;
                    snapshot = data;
                    render();
                }
            }
        } catch {}
    });
    es.addEventListener("config", (ev) => {
        try {
            const cfg = JSON.parse(ev.data);
            const prevSig = [themeState.lang, themeState.privacyMode, themeState.privacyHideStyle, themeState.privacyRevealMode, themeState.privacyHidePaths].join("|");
            hydrateTheme(cfg, null);
            const nextCfgSig = computeShellConfigSig();
            if (nextCfgSig === lastConfigSig) return;
            lastConfigSig = nextCfgSig;
            applySharedThemeVars();
            updateTbDesiredTextWidth();
            syncBarHeight();
            const nextSig = [themeState.lang, themeState.privacyMode, themeState.privacyHideStyle, themeState.privacyRevealMode, themeState.privacyHidePaths].join("|");
            if (nextSig !== prevSig) render();
            else renderTbPlayer();
        } catch {}
    });
    es.addEventListener("extras", (ev) => {
        try {
            const ex = JSON.parse(ev.data);
            const prevLang = themeState.lang;
            const prevLyricsMode = tbPlayerPrefs.lyricsBarMode;
            hydrateTheme(null, ex);
            hydrateTbPlayerPrefs(ex);
            const nextCfgSig = computeShellConfigSig();
            if (nextCfgSig !== lastConfigSig || themeState.lang !== prevLang) {
                lastConfigSig = nextCfgSig;
                applySharedThemeVars();
                if (themeState.lang !== prevLang) render();
            }
            updateTbDesiredTextWidth();
            renderTbPlayer();
            if (tbPlayerPrefs.lyricsBarMode === "player" && prevLyricsMode !== "player" && tbMedia.data.title && !tbMedia.lyrics.length) {
                fetchTbTrackLyrics(tbMedia.data);
            }
            updateTbLyricLine();
            syncTbLyricTimer();
        } catch {}
    });
    if (MEDIA_ENABLED) {
        es.addEventListener("media", (ev) => {
            try {
                const data = JSON.parse(ev.data);
                if (data && typeof data === "object") applyTbMediaData(data);
            } catch {}
        });
        es.addEventListener("media-ui", (ev) => {
            try {
                const msg = JSON.parse(ev.data);
                if (msg && msg.action === "card-state" && typeof msg.open === "boolean") {
                    tbMedia.cardOpen = msg.open;
                    const root = document.getElementById("tb-player");
                    if (root) root.classList.toggle("card-open", tbMedia.cardOpen);
                } else if (msg && msg.action === "vol-pop-state" && typeof msg.open === "boolean") {
                    tbMedia.volPopOpen = msg.open;
                    const vb = document.getElementById("tb-pl-vol");
                    if (vb) vb.classList.toggle("open", tbMedia.volPopOpen);
                }
            } catch {}
        });
    }
    document.addEventListener("visibilitychange", syncTbLyricTimer);
    window.addEventListener("resize", () => syncBarHeight());
    let _tbParallaxLastTs = 0;
    window.addEventListener("pointermove", (e) => {
        if (!e || document.hidden || typeof apiFetch !== "function") return;
        const now = Date.now();
        if (now - _tbParallaxLastTs < 34) return;
        _tbParallaxLastTs = now;
        const w = Math.max(1, Number(window.innerWidth) || 1280);
        const nx = Math.max(-1, Math.min(1, ((Number(e.clientX) || 0) / w - 0.5) * 2));
        apiFetch("/tabs/parallax", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ nx, ny: -1 }),
        }).catch(() => {});
    }, { passive: true });
    try {
        navigator.windowControlsOverlay?.addEventListener?.("geometrychange", () => syncBarHeight());
    } catch {}
    window.addEventListener("pagehide", () => {
        tabbarBoot.disposed = true;
        if (tabbarDeferredRefreshTimer) { clearTimeout(tabbarDeferredRefreshTimer); tabbarDeferredRefreshTimer = null; }
        for (const k of ["hostRevealTimer", "revealFrameTimer", "revealTimer"]) {
            if (tabbarBoot[k]) { clearTimeout(tabbarBoot[k]); tabbarBoot[k] = null; }
        }
        if (tbPlayerCloseTimer) { clearTimeout(tbPlayerCloseTimer); tbPlayerCloseTimer = null; }
        for (const tid of _tabExitTimers.values()) clearTimeout(tid);
        _tabExitTimers.clear();
        if (tbMedia.lyricTimer) { clearInterval(tbMedia.lyricTimer); tbMedia.lyricTimer = null; }
        clearTimeout(tbMedia.volTimer);
        clearTimeout(tbMedia.volHoverTimer);
        try { es.close(); } catch {}
    });
} catch {}
