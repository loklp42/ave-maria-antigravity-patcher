// Redesigned music player card, sidebar mini-widget, composer subtitles, smooth progress & fullscreen karaoke
// ===== 1. Adaptive Theme Tokens + Shadow Host + Redesigned Player Card + Fullscreen Karaoke =====
const ICONS = {
    note: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>',
    prev: '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><path d="M6 6h2v12H6zm3.5 6l8.5 6V6z"/></svg>',
    next: '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><path d="M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z"/></svg>',
    play: '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>',
    pause: '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M6 5h4v14H6zm8 0h4v14h-4z"/></svg>',
    volOn: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>',
    volOff: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>',
    lyrics: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="22"/></svg>',
    expand: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>',
    collapse: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>',
    refresh: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>',
    alignCenter: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="6" y1="12" x2="18" y2="12"/><line x1="4" y1="18" x2="20" y2="18"/></svg>',
    alignLeft: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="15" y2="12"/><line x1="3" y1="18" x2="18" y2="18"/></svg>',
};

function _plSafeHtml(el, html) {
    if (!el) return;
    if (typeof window !== "undefined" && window.__AgyContrast && typeof window.__AgyContrast.safeSetHtml === "function") {
        window.__AgyContrast.safeSetHtml(el, html);
        return;
    }
    const raw = String(html || "");
    if (!raw) {
        if (typeof el.replaceChildren === "function") el.replaceChildren();
        else el.textContent = "";
        return;
    }
    try { el.innerHTML = raw; } catch { el.textContent = ""; }
}

const host = document.createElement("div");
host.id = "agy-extras-shadow-host";
host.style.setProperty("-webkit-app-region", "no-drag");
const sh = host.attachShadow({ mode: "open" });

let extrasWrapEl = null;
let contrastObserver = null;
let isApplyingAdaptiveColors = false;
let lastAdaptiveInputSig = "";
let lastAdaptiveDataSig = "";
let lastBlurRuleSig = "";
const rootExtrasCache = new Map();
const hostExtrasCache = new Map();

function syncAdaptiveTextColors(evt) {
    if (isApplyingAdaptiveColors) return;
    const root = document.documentElement;
    if (!root) return;
    const det = evt && evt.detail ? evt.detail : null;
    const preTok = det && det.tokens && typeof det.tokens === "object" ? det.tokens : null;

    let tok;
    let highContrast;
    let noBlur;
    let blurSkip;
    let panelBlurVal;
    let privFlag;
    let privReveal;
    let privStyle;
    let modHeld;
    let explicitFg = "";
    let explicitMuted = "";
    let explicitSubtle = "";
    let explicitBorder = "";
    let explicitBorderStrong = "";
    let explicitDivider = "";
    let explicitHover = "";
    let explicitSubtleBg = "";
    let explicitSubtleBgStrong = "";
    let explicitSurfaceCard = "";
    let explicitSurfaceDialog = "";
    let explicitSurfaceModal = "";
    let explicitSurfacePopover = "";
    let explicitShadowPanel = "";
    let explicitShadowCard = "";
    let explicitDanger = "";
    let explicitWarn = "";
    let explicitOk = "";

    if (preTok) {
        tok = preTok;
        highContrast = det.uiContrast === "high";
        noBlur = Boolean(det.reduceBackdropBlur);
        blurSkip = Boolean(det.blurSkip);
        const rawDetailBlur = Number.isFinite(Number(det.effectivePanelBlurPx))
            ? Number(det.effectivePanelBlurPx)
            : (Number.isFinite(Number(det.panelBlurPx)) ? Number(det.panelBlurPx) : (noBlur ? 0 : 20));
        const clampedBlur = Math.max(0, Math.min(32, Math.round(rawDetailBlur)));
        panelBlurVal = (noBlur || blurSkip) ? "0px" : (clampedBlur + "px");
        privFlag = det.privacyMode ? "1" : "0";
        privReveal = det.privacyRevealMode || "modifier";
        privStyle = det.privacyHideStyle || "blur";
        modHeld = det.modHeld ? "1" : (root.getAttribute("data-agy-mod-held") === "1" ? "1" : "0");
        const panelAlphaNum = Number.isFinite(Number(det.panelAlpha)) ? Number(det.panelAlpha) : 0.68;
        lastAdaptiveInputSig = [
            det.themeMode === "light" ? "light" : "dark",
            String(det.tintRgb || ""),
            String(det.accentRgb || ""),
            highContrast ? "1" : "0",
            noBlur ? "1" : "0",
            blurSkip ? "1" : "0",
            String(panelAlphaNum),
            panelBlurVal,
            tok.fg || "",
            privFlag,
            privReveal,
            privStyle,
            modHeld,
        ].join("|");
    } else {
        const inlineTint = root.style ? root.style.getPropertyValue("--agy-tint-rgb").trim() : "";
        const computed = inlineTint ? null : getComputedStyle(root);
        const readVar = (name) => {
            const v = root.style ? root.style.getPropertyValue(name).trim() : "";
            if (v) return v;
            return computed ? computed.getPropertyValue(name).trim() : "";
        };
        const tintVal = readVar("--agy-tint-rgb") || "12, 14, 20";
        const accentVal = readVar("--agy-accent-rgb") || "96, 165, 250";
        const explicitThemeMode = root.getAttribute("data-agy-theme-mode");
        const modeAttr = explicitThemeMode
            ? (explicitThemeMode === "light" ? "light" : "dark")
            : ((document.body?.classList?.contains("light") || root.classList?.contains("theme-light")) ? "light" : "dark");
        highContrast = root.getAttribute("data-agy-contrast") === "high";
        noBlur = root.getAttribute("data-agy-no-blur") === "1";
        blurSkip = root.getAttribute("data-agy-blur-skip") === "1";
        const panelAlphaVal = parseFloat(readVar("--agy-panel-alpha"));
        const rawPanelBlur = readVar("--agy-panel-blur");
        const detailBlur = (evt && evt.detail && Number.isFinite(Number(evt.detail.panelBlurPx)))
            ? (Math.max(0, Math.min(32, Math.round(Number(evt.detail.panelBlurPx)))) + "px")
            : "";
        panelBlurVal = rawPanelBlur || detailBlur || ((noBlur || blurSkip) ? "0px" : "20px");
        const parsedPanelBlurPx = parseInt(panelBlurVal, 10);
        const panelBlurPxNum = Number.isFinite(parsedPanelBlurPx) ? parsedPanelBlurPx : ((noBlur || blurSkip) ? 0 : 20);
        explicitFg = readVar("--agy-fg");
        privFlag = root.getAttribute("data-agy-privacy") === "1" ? "1" : "0";
        privReveal = root.getAttribute("data-agy-privacy-reveal") || "modifier";
        privStyle = root.getAttribute("data-agy-privacy-style") || "blur";
        modHeld = root.getAttribute("data-agy-mod-held") === "1" ? "1" : "0";

        const inputSig = [
            modeAttr,
            tintVal,
            accentVal,
            highContrast ? "1" : "0",
            noBlur ? "1" : "0",
            blurSkip ? "1" : "0",
            Number.isFinite(panelAlphaVal) ? String(panelAlphaVal) : "0.68",
            panelBlurVal,
            explicitFg,
            privFlag,
            privReveal,
            privStyle,
            modHeld,
        ].join("|");
        if (inputSig === lastAdaptiveInputSig) return;
        lastAdaptiveInputSig = inputSig;

        tok = buildUiDesignTokens({
            effectiveMode: modeAttr,
            tintRgb: tintVal,
            accentRgb: accentVal,
            uiContrast: highContrast ? "high" : "default",
            panelAlpha: Number.isFinite(panelAlphaVal) ? panelAlphaVal : 0.68,
            reduceBackdropBlur: noBlur,
            panelBlurPx: panelBlurPxNum,
            useCustomText: /^#[0-9a-fA-F]{6}$/.test(explicitFg),
            customTextHex: explicitFg,
        });
        explicitMuted = readVar("--agy-fg-muted");
        explicitSubtle = readVar("--agy-fg-subtle");
        explicitBorder = readVar("--agy-border");
        explicitBorderStrong = readVar("--agy-border-strong");
        explicitDivider = readVar("--agy-divider");
        explicitHover = readVar("--agy-hover-bg");
        explicitSubtleBg = readVar("--agy-subtle-bg");
        explicitSubtleBgStrong = readVar("--agy-subtle-bg-strong");
        explicitSurfaceCard = readVar("--agy-surface-card");
        explicitSurfaceDialog = readVar("--agy-surface-dialog");
        explicitSurfaceModal = readVar("--agy-surface-modal");
        explicitSurfacePopover = readVar("--agy-surface-popover");
        explicitShadowPanel = readVar("--agy-shadow-panel");
        explicitShadowCard = readVar("--agy-shadow-card");
        explicitDanger = readVar("--agy-danger-fg");
        explicitWarn = readVar("--agy-warn-fg");
        explicitOk = readVar("--agy-ok-fg");
    }

    const effectiveNoBlur = noBlur || blurSkip;
    const next = {
        "--agy-extras-text-primary": explicitFg || tok.fg,
        "--agy-extras-text-muted": explicitMuted || tok.fgMuted,
        "--agy-extras-text-subtle": explicitSubtle || tok.fgSubtle,
        "--agy-extras-border": explicitBorder || tok.border,
        "--agy-extras-border-strong": explicitBorderStrong || tok.borderStrong,
        "--agy-extras-divider": explicitDivider || tok.divider,
        "--agy-extras-hover": explicitHover || tok.hoverBg,
        "--agy-extras-subtle": explicitSubtleBg || tok.subtleBg,
        "--agy-extras-subtle-strong": explicitSubtleBgStrong || tok.subtleBgStrong,
        "--agy-extras-surface-card": explicitSurfaceCard || tok.surfaceCard,
        "--agy-extras-surface-modal": explicitSurfaceDialog || explicitSurfaceModal || tok.surfaceDialog || tok.surfaceModal,
        "--agy-extras-surface-popover": explicitSurfacePopover || tok.surfacePopover,
        "--agy-extras-shadow-panel": explicitShadowPanel || tok.shadowPanel,
        "--agy-extras-shadow-card": explicitShadowCard || tok.shadowCard,
        "--agy-extras-ring-track": tok.ringTrack,
        "--agy-extras-on-solid-accent": tok.onSolidAccent,
        "--agy-extras-on-tinted-accent": tok.onTintedAccent,
        "--agy-extras-on-accent": tok.onTintedAccent,
        "--agy-extras-accent-text": tok.accentText,
        "--agy-extras-danger-fg": explicitDanger || tok.dangerFg,
        "--agy-extras-warn-fg": explicitWarn || tok.warnFg,
        "--agy-extras-ok-fg": explicitOk || tok.okFg,
        "--agy-extras-panel-blur": effectiveNoBlur ? "0px" : panelBlurVal,
        "--agy-fs-bg": tok.fsBg,
        "--agy-fs-bg-filter": tok.fsBgFilter,
        "--agy-fs-lyric-idle": tok.fsLyricsIdle,
        "--agy-fs-lyric-past": tok.fsLyricsPast,
        "--agy-fs-lyric-active": tok.fsLyricsActive,
    };

    isApplyingAdaptiveColors = true;
    try {
        for (const [name, value] of Object.entries(next)) {
            if (rootExtrasCache.get(name) !== value) {
                rootExtrasCache.set(name, value);
                root.style.setProperty(name, value);
            }
            if (host && hostExtrasCache.get(name) !== value) {
                hostExtrasCache.set(name, value);
                host.style.setProperty(name, value);
            }
        }
        if (host && host.dataset) {
            const dsSig = [
                highContrast ? "high" : "default",
                tok.isLightSurface ? "light" : "dark",
                effectiveNoBlur ? "1" : "0",
                root.dataset?.agyReduceMotion === "1" ? "1" : "0",
                privFlag,
                privReveal,
                privStyle,
                modHeld,
            ].join("|");
            if (dsSig !== lastAdaptiveDataSig) {
                lastAdaptiveDataSig = dsSig;
                host.dataset.agyContrast = highContrast ? "high" : "default";
                host.dataset.agySurface = tok.isLightSurface ? "light" : "dark";
                host.dataset.agyNoBlur = effectiveNoBlur ? "1" : "0";
                host.dataset.agyReduceMotion = root.dataset?.agyReduceMotion === "1" ? "1" : "0";
                host.dataset.agyPrivacy = privFlag;
                host.dataset.agyPrivacyReveal = privReveal;
                host.dataset.agyPrivacyStyle = privStyle;
                host.dataset.agyModHeld = modHeld;
            }
        }
        if (extrasWrapEl) extrasWrapEl.classList.toggle("no-blur", effectiveNoBlur);
        const blurRule = effectiveNoBlur ? "none" : ("blur(" + panelBlurVal + ")");
        const popBg = explicitSurfacePopover || tok.surfacePopover;
        const ctxBorder = highContrast ? (explicitBorderStrong || tok.borderStrong) : (explicitBorder || tok.border);
        const accBorder = explicitBorderStrong || tok.borderStrong;
        const popSig = blurRule + "|" + popBg + "|" + ctxBorder + "|" + accBorder;
        if (popSig !== lastBlurRuleSig) {
            const ctxPop = document.getElementById("agy-ctx-pop");
            const accPop = document.getElementById("agy-acc-side-popover");
            if (ctxPop || accPop) lastBlurRuleSig = popSig;
            if (ctxPop && ctxPop.style) {
                if (typeof ctxPop.style.setProperty === "function") {
                    ctxPop.style.setProperty("--agy-pop-blur", blurRule);
                    ctxPop.style.setProperty("--agy-pop-border", ctxBorder);
                    ctxPop.style.setProperty("--agy-pop-bg", popBg);
                }
            }
            if (accPop && accPop.style) {
                if (typeof accPop.style.setProperty === "function") {
                    accPop.style.setProperty("--agy-pop-blur", blurRule);
                    accPop.style.setProperty("--agy-pop-border", accBorder);
                    accPop.style.setProperty("--agy-pop-bg", popBg);
                }
            }
        }
    } finally {
        if (contrastObserver && typeof contrastObserver.takeRecords === "function") {
            try { contrastObserver.takeRecords(); } catch {}
        }
        isApplyingAdaptiveColors = false;
    }
}

syncAdaptiveTextColors();
window.addEventListener("agy-visual-sync", syncAdaptiveTextColors);
window.addEventListener("agy-fonts-sync", (e) => {
    const cssText = String(e?.detail?.cssText || "");
    let fStyle = sh.getElementById ? sh.getElementById("agy-extras-custom-fonts-css") : sh.querySelector("#agy-extras-custom-fonts-css");
    if (!fStyle) {
        fStyle = document.createElement("style");
        fStyle.id = "agy-extras-custom-fonts-css";
        sh.prepend(fStyle);
    }
    if (fStyle.textContent !== cssText) fStyle.textContent = cssText;
});
let contrastRafScheduled = false;
let pendingPlacementSync = false;
contrastObserver = new MutationObserver((mutations) => {
    if (isApplyingAdaptiveColors) return;
    if (Array.isArray(mutations)) {
        for (let i = 0; i < mutations.length; i++) {
            const attr = mutations[i] && mutations[i].attributeName;
            if (attr === "data-agy-no-topbar" || attr === "class") {
                pendingPlacementSync = true;
                break;
            }
        }
    } else {
        pendingPlacementSync = true;
    }
    if (contrastRafScheduled) return;
    contrastRafScheduled = true;
    const flush = () => {
        contrastRafScheduled = false;
        const doPlace = pendingPlacementSync;
        pendingPlacementSync = false;
        syncAdaptiveTextColors();
        if (doPlace && typeof syncPlayerPlacement === "function") syncPlayerPlacement();
    };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(flush);
    else flush();
});
if (document.documentElement) {
    contrastObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: [
            "style", "class", "data-agy-no-blur", "data-agy-blur-skip", "data-agy-no-topbar", "data-agy-reduce-motion",
            "data-agy-theme-mode", "data-agy-surface", "data-agy-contrast",
            "data-agy-privacy", "data-agy-privacy-reveal", "data-agy-privacy-style", "data-agy-mod-held",
        ],
    });
}
window.addEventListener("agy-mod-held", (ev) => {
    if (ev?.detail?.source === "host") window.__agyHostModSync = true;
    const held = ev?.detail?.held ? "1" : "";
    const root = document.documentElement;
    if (root) {
        if (held) root.dataset.agyModHeld = "1";
        else delete root.dataset.agyModHeld;
    }
    if (host) {
        if (held) host.dataset.agyModHeld = "1";
        else delete host.dataset.agyModHeld;
    }
});

const st = document.createElement("style");
st.textContent = `
    :host {
        --acc: var(--agy-accent-rgb, 96, 165, 250);
        --rad: var(--agy-radius, 10px);
        --rad-sm: var(--agy-radius-sm, 7px);
        --card-alpha: var(--agy-surface-card-alpha, 0.80);
        --modal-alpha: var(--agy-surface-modal-alpha, 0.88);
        font-family: var(--agy-ui-font, 'Segoe UI Variable', 'Segoe UI', system-ui, sans-serif);
        font-size: var(--agy-base-font-size, 14px);
        color: var(--agy-extras-text-primary, #f1f5f9);
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    button { font-family: inherit; cursor: pointer; border: none; background: transparent; color: inherit; }

    :host([data-agy-privacy="1"]) [data-agy-spoiler="1"] {
        filter: blur(5px) !important;
        opacity: 0.82 !important;
        transition: filter 0.22s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.22s ease !important;
        user-select: none !important;
    }
    :host([data-agy-privacy="1"][data-agy-privacy-style="mask"]) [data-agy-spoiler="1"] {
        filter: none !important;
        opacity: 1 !important;
    }
    :host([data-agy-privacy="1"][data-agy-privacy-reveal="modifier"]) [data-agy-spoiler="1"] { cursor: help; }
    :host([data-agy-privacy="1"][data-agy-privacy-reveal="hover"]) [data-agy-spoiler="1"] { cursor: pointer; }
    :host([data-agy-privacy="1"][data-agy-privacy-reveal="never"]) [data-agy-spoiler="1"] { cursor: default; }
    :host([data-agy-privacy="1"][data-agy-privacy-reveal="modifier"][data-agy-mod-held="1"]:not([data-agy-privacy-style="mask"])) [data-agy-spoiler="1"]:hover,
    :host([data-agy-privacy="1"][data-agy-privacy-reveal="hover"]:not([data-agy-privacy-style="mask"])) [data-agy-spoiler="1"]:hover {
        filter: none !important;
        opacity: 1 !important;
    }

    @keyframes cardGlideIn {
        from { opacity: 0; transform: translate3d(0, -6px, 0) scale3d(0.978, 0.978, 1); }
        to { opacity: 1; transform: translate3d(0, 0, 0) scale3d(1, 1, 1); }
    }
    @keyframes cardBodyGlideUp {
        from { opacity: 0; transform: translate3d(0, 6px, 0) scale3d(0.978, 0.978, 1); }
        to { opacity: 1; transform: translate3d(0, 0, 0) scale3d(1, 1, 1); }
    }
    @keyframes cardBodyGlideOut {
        from { opacity: 1; transform: translate3d(0, 0, 0) scale3d(1, 1, 1); }
        to { opacity: 0; transform: translate3d(0, -5px, 0) scale3d(0.978, 0.978, 1); }
    }
    @keyframes cardBodyGlideOutDown {
        from { opacity: 1; transform: translate3d(0, 0, 0) scale3d(1, 1, 1); }
        to { opacity: 0; transform: translate3d(0, 5px, 0) scale3d(0.978, 0.978, 1); }
    }
    @keyframes mediaSwapIn {
        from { opacity: 0.16; transform: translate3d(0, 4px, 0); }
        to { opacity: 1; transform: translate3d(0, 0, 0); }
    }
    @keyframes ctxGlideIn {
        from { opacity: 0; transform: translate3d(0, 6px, 0) scale3d(0.975, 0.975, 1); }
        to { opacity: 1; transform: translate3d(0, 0, 0) scale3d(1, 1, 1); }
    }
    @keyframes agyPulseGlow {
        0%, 100% { transform: scale3d(1, 1, 1); opacity: 1; }
        50% { transform: scale3d(1.25, 1.25, 1); opacity: 0.65; }
    }
    @keyframes modalFadeIn {
        from { opacity: 0; }
        to { opacity: 1; }
    }
    @keyframes modalFadeOut {
        from { opacity: 1; }
        to { opacity: 0; }
    }
    @keyframes fsContentIn {
        from { opacity: 0; transform: translate3d(0, 10px, 0) scale3d(0.985, 0.985, 1); }
        to { opacity: 1; transform: translate3d(0, 0, 0) scale3d(1, 1, 1); }
    }
    @keyframes fsContentOut {
        from { opacity: 1; transform: translate3d(0, 0, 0) scale3d(1, 1, 1); }
        to { opacity: 0; transform: translate3d(0, 8px, 0) scale3d(0.985, 0.985, 1); }
    }
    @keyframes dotPulse {
        0%, 80%, 100% { opacity: 0.28; transform: scale3d(0.84, 0.84, 1); }
        40% { opacity: 1; transform: scale3d(1.12, 1.12, 1); }
    }
    @keyframes spin { to { transform: rotate(360deg); } }

    .no-blur .player-card,
    .no-blur .player-card-bg,
    .no-blur .vol-pop,
    .no-blur .switch-overlay,
    :host([data-agy-no-blur="1"]) .player-card-bg,
    :host([data-agy-no-blur="1"]) .vol-pop,
    :host([data-agy-no-blur="1"]) .switch-overlay {
        backdrop-filter: none !important;
        -webkit-backdrop-filter: none !important;
    }

    /* Compact Redesigned Floating Player Card (~312px) with Split-Layer glass (0 Backdrop Root for #c-vol-pop!) */
    .player-card {
        position: fixed;
        top: 6px;
        right: 148px;
        z-index: 2147483645;
        width: 312px;
        max-width: calc(100vw - 16px);
        padding: 12px;
        border-radius: var(--rad);
        background: transparent;
        backdrop-filter: none;
        -webkit-backdrop-filter: none;
        border: none;
        box-shadow: none;
        display: none;
        flex-direction: column;
        user-select: none;
        -webkit-app-region: no-drag;
        app-region: no-drag;
    }
    .player-card-bg {
        position: absolute;
        inset: 0;
        z-index: 0;
        border-radius: inherit;
        pointer-events: none;
        background: var(--agy-extras-surface-popover, var(--agy-extras-surface-modal, rgba(var(--agy-tint-rgb, 14, 17, 24), var(--modal-alpha))));
        backdrop-filter: blur(var(--agy-extras-panel-blur, 20px));
        -webkit-backdrop-filter: blur(var(--agy-extras-panel-blur, 20px));
        border: 1px solid var(--agy-extras-border, rgba(255, 255, 255, 0.14));
        box-shadow: var(--agy-extras-shadow-panel, 0 18px 46px rgba(0, 0, 0, 0.58));
    }
    .player-card-body {
        position: relative;
        z-index: 1;
        display: flex;
        flex-direction: column;
        gap: 10px;
    }
    .player-card.open { display: flex; }
    .player-card.open .player-card-bg { animation: modalFadeIn 0.19s cubic-bezier(0.16, 1, 0.3, 1); }
    .player-card.open .player-card-body { animation: cardGlideIn 0.2s cubic-bezier(0.16, 1, 0.3, 1); }
    .player-card.open.from-sidebar .player-card-body { animation: cardBodyGlideUp 0.2s cubic-bezier(0.16, 1, 0.3, 1); }
    .player-card.closing {
        display: flex;
        pointer-events: none !important;
    }
    .player-card.closing .player-card-bg { animation: modalFadeOut 0.15s cubic-bezier(0.4, 0, 1, 1) forwards; }
    .player-card.closing .player-card-body { animation: cardBodyGlideOut 0.15s cubic-bezier(0.4, 0, 1, 1) forwards; }
    .player-card.closing.from-sidebar .player-card-body { animation: cardBodyGlideOutDown 0.15s cubic-bezier(0.4, 0, 1, 1) forwards; }
    .player-card::before {
        content: "";
        position: absolute;
        top: -10px;
        left: 0;
        right: 0;
        height: 10px;
    }
    .player-card.from-sidebar::before {
        top: 0;
        bottom: 0;
        left: -12px;
        right: auto;
        width: 12px;
        height: auto;
    }

    .card-head {
        display: flex;
        align-items: center;
        gap: 11px;
        min-width: 0;
    }
    .card-cover-box {
        position: relative;
        width: 66px;
        height: 66px;
        border-radius: calc(var(--rad) * 0.72);
        overflow: hidden;
        background: var(--agy-extras-subtle, rgba(255, 255, 255, 0.06));
        border: 1px solid var(--agy-extras-border, rgba(255, 255, 255, 0.10));
        color: var(--agy-extras-text-subtle, rgba(255, 255, 255, 0.34));
        display: flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        cursor: pointer;
        transition: border-color 0.16s ease, transform 0.16s ease;
    }
    .card-cover-box:hover {
        border-color: rgba(var(--acc), 0.58);
        transform: scale(1.02);
    }
    .card-cover-box img {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        object-fit: cover;
        display: none;
    }
    .card-meta {
        flex: 1;
        min-width: 0;
        display: flex;
        flex-direction: column;
        gap: 2px;
    }
    .meta-title {
        font-size: 13.5px;
        font-weight: 600;
        line-height: 1.25;
        color: var(--agy-extras-text-primary, #fff);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }
    .meta-artist {
        font-size: 12px;
        line-height: 1.25;
        color: var(--agy-extras-text-muted, #94a3b8);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }
    .meta-app {
        display: inline-flex;
        align-self: flex-start;
        margin-top: 3px;
        padding: 1px 6px;
        border-radius: calc(var(--rad-sm) * 0.65);
        background: var(--agy-extras-subtle, rgba(255, 255, 255, 0.06));
        border: 1px solid var(--agy-extras-divider, rgba(255, 255, 255, 0.08));
        font-size: 10.5px;
        font-weight: 500;
        color: var(--agy-extras-text-muted, #94a3b8);
        max-width: 100%;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }
    .meta-app:empty { display: none; }
    .expand-btn {
        width: 30px;
        height: 30px;
        align-self: flex-start;
        border-radius: var(--rad-sm);
        background: var(--agy-extras-subtle, rgba(255, 255, 255, 0.06));
        border: 1px solid var(--agy-extras-border, rgba(255, 255, 255, 0.12));
        color: var(--agy-extras-text-muted, #cbd5e1);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        transition: background 0.15s ease, border-color 0.15s ease, color 0.15s ease;
    }
    .expand-btn:hover {
        background: rgba(var(--acc), 0.22);
        border-color: rgba(var(--acc), 0.55);
        color: var(--agy-extras-on-tinted-accent, #fff);
    }

    .sessions-bar { display: none; flex-wrap: wrap; gap: 5px; }
    .sessions-bar.show { display: flex; }
    .sess-btn {
        font-size: 11px;
        font-weight: 500;
        padding: 3px 8px;
        border-radius: calc(var(--rad-sm) * 0.85);
        background: var(--agy-extras-subtle, rgba(255, 255, 255, 0.06));
        border: 1px solid var(--agy-extras-border, rgba(255, 255, 255, 0.10));
        color: var(--agy-extras-text-muted, #cbd5e1);
        transition: background 0.14s ease, color 0.14s ease, border-color 0.14s ease;
    }
    .sess-btn:hover { background: var(--agy-extras-hover, rgba(255, 255, 255, 0.12)); color: var(--agy-extras-text-primary, #fff); }
    .sess-btn.active {
        background: rgba(var(--acc), 0.22);
        border-color: rgba(var(--acc), 0.56);
        color: var(--agy-extras-on-tinted-accent, #fff);
        font-weight: 600;
    }

    /* Inline 2-line LRC Preview inside Expanded Card */
    .card-lyrics-preview {
        display: none;
        flex-direction: column;
        gap: 3px;
        padding: 7px 9px;
        border-radius: var(--rad-sm);
        background: var(--agy-extras-subtle, rgba(255, 255, 255, 0.05));
        border: 1px solid var(--agy-extras-divider, rgba(255, 255, 255, 0.08));
        cursor: pointer;
        text-align: left;
        transition: background 0.15s ease, border-color 0.15s ease;
    }
    .card-lyrics-preview.show { display: flex; }
    .card-lyrics-preview:hover {
        background: var(--agy-extras-hover, rgba(255, 255, 255, 0.09));
        border-color: rgba(var(--acc), 0.42);
    }
    .card-ly-cur {
        font-size: 12px;
        font-weight: 600;
        line-height: 1.3;
        color: var(--agy-extras-text-primary, #fff);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }
    .card-ly-next {
        font-size: 11px;
        line-height: 1.25;
        color: var(--agy-extras-text-subtle, #94a3b8);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }

    .seek-wrap { position: relative; padding: 6px 0; cursor: pointer; }
    .seek-wrap.disabled { cursor: default; }
    .prog-bar {
        position: relative;
        width: 100%;
        height: 4px;
        border-radius: 2px;
        background: var(--agy-extras-ring-track, rgba(255, 255, 255, 0.16));
        overflow: visible;
        transition: transform 0.12s ease;
    }
    .seek-wrap:not(.disabled):hover .prog-bar { transform: scaleY(1.45); }
    .prog-clip {
        position: relative;
        width: 100%;
        height: 100%;
        border-radius: inherit;
        overflow: hidden;
    }
    .prog-fill {
        width: 100%;
        height: 100%;
        border-radius: 2px;
        background: rgb(var(--acc));
        transform-origin: left center;
        transform: scaleX(0);
    }
    .prog-thumb-track {
        position: absolute;
        inset: 0;
        pointer-events: none;
        transform: translate3d(0%, 0, 0);
    }
    .prog-thumb {
        position: absolute;
        left: 0;
        top: 50%;
        transform: translate3d(-50%, -50%, 0) scale3d(0, 0, 1);
        width: 10px;
        height: 10px;
        border-radius: 50%;
        background: var(--agy-extras-text-primary, #fff);
        transition: transform 0.12s ease;
    }
    .seek-wrap:not(.disabled):hover .prog-thumb,
    .seek-wrap.dragging .prog-thumb { transform: translate3d(-50%, -50%, 0) scale3d(1, 1, 1); }
    .seek-tip {
        position: absolute;
        bottom: 14px;
        transform: translateX(-50%);
        padding: 2px 6px;
        border-radius: calc(var(--rad-sm) * 0.7);
        background: var(--agy-extras-surface-modal, rgba(var(--agy-tint-rgb, 14, 17, 24), 0.96));
        border: 1px solid var(--agy-extras-border-strong, rgba(255, 255, 255, 0.18));
        font-size: 10px;
        font-variant-numeric: tabular-nums;
        color: var(--agy-extras-text-primary, #fff);
        pointer-events: none;
        display: none;
    }
    .time-row {
        display: flex;
        justify-content: space-between;
        font-size: 10.5px;
        color: var(--agy-extras-text-muted, #94a3b8);
        font-variant-numeric: tabular-nums;
        margin-top: 1px;
    }

    .card-spectrum {
        display: none;
        width: 100%;
        height: 24px;
        border-radius: calc(var(--rad-sm) * 0.7);
        pointer-events: none;
    }
    .card-spectrum.active { display: block; }
    .fs-spectrum {
        display: none;
        width: 100%;
        height: 36px;
        border-radius: calc(var(--rad-sm) * 0.8);
        pointer-events: none;
    }
    .fs-spectrum.active { display: block; }
    .player-card[data-agy-audio-pulse="1"] .player-card-bg {
        border-color: rgba(var(--acc, 96, 165, 250), min(0.45, var(--agy-audio-border-alpha, 0.16)));
        box-shadow: 0 18px 46px rgba(0, 0, 0, 0.55), 0 0 calc(8px + var(--agy-audio-bass, 0) * 14px) rgba(var(--acc, 96, 165, 250), min(0.32, calc(var(--agy-audio-border-alpha, 0) * 0.7)));
    }

    .controls-row {
        display: grid;
        grid-template-columns: 1fr auto 1fr;
        align-items: center;
        width: 100%;
        column-gap: 8px;
    }
    .controls-main {
        grid-column: 2;
        justify-self: center;
        display: inline-flex;
        align-items: center;
        gap: 12px;
    }
    .controls-row .ctrl-vol-wrap {
        grid-column: 3;
        justify-self: end;
    }
    .ctrl-btn {
        width: 32px;
        height: 32px;
        border-radius: var(--rad-sm);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        color: var(--agy-extras-text-primary, #e2e8f0);
        transition: background 0.14s ease, color 0.14s ease, transform 0.12s ease;
    }
    .ctrl-btn:hover { background: var(--agy-extras-hover, rgba(255, 255, 255, 0.10)); color: var(--agy-extras-text-primary, #fff); }
    .ctrl-btn:active { transform: scale(0.93); }
    .ctrl-btn.primary {
        width: 38px;
        height: 38px;
        background: rgba(var(--acc), 0.22);
        border: 1px solid rgba(var(--acc), 0.52);
        color: var(--agy-extras-on-tinted-accent, #fff);
    }
    .ctrl-btn.primary:hover { background: rgba(var(--acc), 0.34); border-color: rgba(var(--acc), 0.72); }

    /* Yandex-Music Style Hidden Vertical Pill Volume Popover (Card, Fullscreen & TabBar) */
    .ctrl-vol-wrap {
        position: relative;
        display: inline-flex;
        align-items: center;
    }
    .ctrl-vol-btn.open {
        background: rgba(var(--acc), 0.22);
        color: var(--agy-extras-text-primary, #fff);
    }
    .vol-pop {
        position: absolute;
        bottom: calc(100% + 8px);
        left: 50%;
        transform: translateX(-50%);
        width: 34px;
        padding: 11px 0;
        border-radius: calc(var(--rad, 10px) * 1.8);
        background: var(--agy-extras-surface-popover, var(--agy-extras-surface-modal, rgba(var(--agy-tint-rgb, 14, 17, 24), 0.96)));
        border: 1px solid var(--agy-extras-border-strong, rgba(255, 255, 255, 0.18));
        box-shadow: var(--agy-extras-shadow-panel, 0 12px 30px rgba(0, 0, 0, 0.56));
        backdrop-filter: blur(var(--agy-extras-panel-blur, 20px));
        -webkit-backdrop-filter: blur(var(--agy-extras-panel-blur, 20px));
        display: none;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        z-index: 20;
        user-select: none;
        -webkit-app-region: no-drag;
        app-region: no-drag;
    }
    .vol-pop::before {
        content: "";
        position: absolute;
        left: -8px;
        right: -8px;
        bottom: -10px;
        height: 12px;
    }
    .vol-pop.from-tabbar {
        position: fixed;
        top: 4px;
        bottom: auto;
        left: 0;
        transform: none;
        z-index: 2147483646;
    }
    .vol-pop.from-tabbar::before {
        top: -8px;
        bottom: auto;
        height: 10px;
    }
    .vol-pop.open {
        display: flex;
        animation: volPopUp 0.15s cubic-bezier(0.16, 1, 0.3, 1);
    }
    .vol-pop.from-tabbar.open {
        animation: volPopDown 0.15s cubic-bezier(0.16, 1, 0.3, 1);
    }
    .vol-pop.closing {
        display: flex;
        pointer-events: none !important;
        animation: volPopUpOut 0.13s cubic-bezier(0.4, 0, 1, 1) forwards;
    }
    .vol-pop.from-tabbar.closing {
        animation: volPopDownOut 0.13s cubic-bezier(0.4, 0, 1, 1) forwards;
    }
    @keyframes volPopUp {
        from { opacity: 0; transform: translate3d(-50%, 6px, 0) scale3d(0.95, 0.95, 1); }
        to { opacity: 1; transform: translate3d(-50%, 0, 0) scale3d(1, 1, 1); }
    }
    @keyframes volPopUpOut {
        from { opacity: 1; transform: translate3d(-50%, 0, 0) scale3d(1, 1, 1); }
        to { opacity: 0; transform: translate3d(-50%, 6px, 0) scale3d(0.95, 0.95, 1); }
    }
    @keyframes volPopDown {
        from { opacity: 0; transform: translate3d(0, -6px, 0) scale3d(0.95, 0.95, 1); }
        to { opacity: 1; transform: translate3d(0, 0, 0) scale3d(1, 1, 1); }
    }
    @keyframes volPopDownOut {
        from { opacity: 1; transform: translate3d(0, 0, 0) scale3d(1, 1, 1); }
        to { opacity: 0; transform: translate3d(0, -6px, 0) scale3d(0.95, 0.95, 1); }
    }
    .vol-vtrack {
        position: relative;
        width: 24px;
        height: 110px;
        display: flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        touch-action: none;
    }
    .vol-vrail {
        position: relative;
        width: 6px;
        height: 100%;
        border-radius: calc(var(--rad-sm, 7px) * 0.6);
        background: var(--agy-extras-subtle-strong, rgba(255, 255, 255, 0.22));
        overflow: hidden;
        transition: transform 0.12s ease;
    }
    .vol-vtrack:hover .vol-vrail,
    .vol-vtrack.dragging .vol-vrail {
        transform: scaleX(1.18);
    }
    .vol-vfill {
        position: absolute;
        left: 0;
        right: 0;
        bottom: 0;
        height: 100%;
        border-radius: calc(var(--rad-sm, 7px) * 0.6);
        background: var(--agy-extras-text-primary, #f8fafc);
        transform-origin: bottom center;
        transition: transform 0.06s linear;
    }
    .vol-vtrack.dragging .vol-vfill {
        transition: none;
    }

    :host([data-agy-contrast="high"]) .player-card-bg,
    :host([data-agy-contrast="high"]) .vol-pop,
    :host([data-agy-contrast="high"]) .card-cover-box,
    :host([data-agy-contrast="high"]) .card-lyrics-preview,
    :host([data-agy-contrast="high"]) .sess-btn,
    :host([data-agy-contrast="high"]) .ctrl-btn.primary,
    :host([data-agy-contrast="high"]) .expand-btn,
    :host([data-agy-contrast="high"]) .fs-close,
    :host([data-agy-contrast="high"]) .fs-tune-btn,
    :host([data-agy-contrast="high"]) .retry-btn {
        border-color: var(--agy-extras-border-strong) !important;
    }
    :host([data-agy-contrast="high"]) :is(button, [role="button"]):focus-visible {
        outline: 2px solid rgba(var(--acc), 0.9);
        outline-offset: 1px;
    }

    /* Fullscreen Karaoke Modal */
    .fs-modal {
        position: fixed;
        inset: 0;
        z-index: 2147483647;
        display: none;
        background: var(--agy-fs-bg, #080a0f);
        color: var(--agy-extras-text-primary, #f8fafc);
        overflow: hidden;
        -webkit-app-region: no-drag;
    }
    .fs-modal.open {
        display: flex;
        align-items: center;
        justify-content: center;
    }
    .fs-modal.open .fs-bg { animation: modalFadeIn 0.22s ease; }
    .fs-modal.open :is(.fs-topbar, .fs-grid) { animation: fsContentIn 0.24s cubic-bezier(0.16, 1, 0.3, 1); }
    .fs-modal.closing {
        display: flex;
        align-items: center;
        justify-content: center;
        pointer-events: none !important;
    }
    .fs-modal.closing .fs-bg { animation: modalFadeOut 0.17s cubic-bezier(0.4, 0, 1, 1) forwards; }
    .fs-modal.closing :is(.fs-topbar, .fs-grid) { animation: fsContentOut 0.17s cubic-bezier(0.4, 0, 1, 1) forwards; }
    .agy-media-swap {
        animation: mediaSwapIn 0.16s cubic-bezier(0.22, 1, 0.36, 1);
    }
    .fs-bg {
        position: absolute;
        inset: -60px;
        background-size: cover;
        background-position: center;
        filter: var(--agy-fs-bg-filter, blur(64px) brightness(0.30) saturate(1.30));
        transform: scale(1.08);
        z-index: 0;
    }
    .fs-topbar {
        position: absolute;
        top: 16px;
        left: 24px;
        right: 24px;
        z-index: 4;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        pointer-events: none;
    }
    .fs-topbar > * { pointer-events: auto; }
    .fs-close {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 6px 14px;
        border-radius: var(--rad-sm);
        background: var(--agy-extras-subtle, rgba(255, 255, 255, 0.08));
        border: 1px solid var(--agy-extras-border, rgba(255, 255, 255, 0.14));
        font-size: 0.86em;
        font-weight: 500;
        color: var(--agy-extras-text-primary, #f1f5f9);
        transition: background 0.15s ease, border-color 0.15s ease;
    }
    .fs-close:hover { background: var(--agy-extras-hover, rgba(255, 255, 255, 0.16)); }

    .fs-tune-bar {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 4px 6px;
        border-radius: var(--rad-sm);
        background: var(--agy-extras-subtle, rgba(255, 255, 255, 0.08));
        border: 1px solid var(--agy-extras-border, rgba(255, 255, 255, 0.14));
    }
    .fs-tune-grp {
        display: inline-flex;
        align-items: center;
        gap: 2px;
    }
    .fs-tune-sep {
        width: 1px;
        height: 16px;
        background: var(--agy-extras-divider, rgba(255, 255, 255, 0.14));
    }
    .fs-tune-btn {
        height: 26px;
        min-width: 26px;
        padding: 0 7px;
        border-radius: calc(var(--rad-sm) * 0.75);
        border: 1px solid transparent;
        background: transparent;
        color: var(--agy-extras-text-primary, #f1f5f9);
        font-size: 11.5px;
        font-weight: 600;
        font-variant-numeric: tabular-nums;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        transition: background 0.14s ease, border-color 0.14s ease;
    }
    .fs-tune-btn:hover { background: var(--agy-extras-hover, rgba(255, 255, 255, 0.14)); }
    .fs-tune-val {
        font-size: 11px;
        font-weight: 600;
        font-variant-numeric: tabular-nums;
        color: var(--agy-extras-text-muted, #cbd5e1);
        padding: 0 4px;
        min-width: 42px;
        text-align: center;
    }

    .fs-grid {
        position: relative;
        z-index: 2;
        width: min(1360px, 92vw);
        height: min(82vh, 760px);
        margin-top: 24px;
        display: grid;
        grid-template-columns: minmax(290px, 360px) 1fr;
        gap: clamp(32px, 5vw, 80px);
        align-items: center;
    }
    .fs-left {
        display: flex;
        flex-direction: column;
        align-items: center;
        text-align: center;
        gap: 14px;
        width: 100%;
    }
    .fs-left > * { width: 100%; max-width: 350px; box-sizing: border-box; }
    .fs-left .meta-title,
    .fs-left .meta-artist { text-align: center; width: 100%; }
    .fs-left .meta-app { align-self: center; margin: 4px auto 0; }
    .fs-cover-box {
        width: 100%;
        max-width: 340px;
        aspect-ratio: 1 / 1;
        border-radius: var(--rad);
        overflow: hidden;
        background: var(--agy-extras-subtle, rgba(255, 255, 255, 0.05));
        border: 1px solid var(--agy-extras-border, rgba(255, 255, 255, 0.12));
        color: var(--agy-extras-text-subtle, rgba(255, 255, 255, 0.28));
        display: flex;
        align-items: center;
        justify-content: center;
        box-shadow: var(--agy-extras-shadow-panel, 0 24px 60px rgba(0, 0, 0, 0.65));
        position: relative;
    }
    .fs-cover-box img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; display: none; }

    .fs-lyrics {
        position: relative;
        height: 100%;
        box-sizing: border-box;
        overflow-y: auto;
        overflow-x: hidden;
        padding: 28vh 32px 44vh 24px;
        display: flex;
        flex-direction: column;
        gap: 20px;
        text-align: var(--agy-lyrics-align, center);
        -webkit-mask-image: linear-gradient(to bottom, transparent 0%, #000 12%, #000 86%, transparent 100%);
        mask-image: linear-gradient(to bottom, transparent 0%, #000 12%, #000 86%, transparent 100%);
    }
    .fs-lyrics.at-top {
        -webkit-mask-image: linear-gradient(to bottom, #000 0%, #000 86%, transparent 100%);
        mask-image: linear-gradient(to bottom, #000 0%, #000 86%, transparent 100%);
    }
    .fs-lyrics::-webkit-scrollbar { width: 4px; }
    .fs-lyrics::-webkit-scrollbar-thumb { background: var(--agy-extras-subtle-strong, rgba(255, 255, 255, 0.20)); border-radius: 2px; }
    .lyric-line {
        font-size: var(--agy-lyrics-size, 26px);
        font-weight: 700;
        line-height: 1.38;
        color: var(--agy-fs-lyric-idle, rgba(255, 255, 255, 0.26));
        opacity: 0.72;
        overflow-wrap: break-word;
        word-break: normal;
        transition: color 0.28s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.28s cubic-bezier(0.16, 1, 0.3, 1), transform 0.28s cubic-bezier(0.16, 1, 0.3, 1);
        transform-origin: var(--agy-lyrics-origin, center center);
    }
    .lyric-line.synced { cursor: pointer; }
    .lyric-line.synced:hover { color: var(--agy-extras-text-primary, #ffffff); opacity: 0.9; transform: scale(1.015); }
    .lyric-line.past { color: var(--agy-fs-lyric-past, rgba(255, 255, 255, 0.42)); opacity: 0.62; }
    .lyric-line.active {
        color: var(--agy-fs-lyric-active, #ffffff);
        opacity: 1;
        transform: scale(1.035);
        text-shadow: 0 0 24px rgba(var(--acc), 0.34);
    }
    .lyric-break {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        min-height: 24px;
        justify-content: var(--agy-lyrics-justify, center);
        opacity: 0.30;
        transition: opacity 0.28s ease;
    }
    .lyric-break.active { opacity: 1; }
    .lyric-break span {
        width: 7px;
        height: 7px;
        border-radius: 50%;
        background: rgb(var(--acc));
        display: inline-block;
    }
    .lyric-break.active span:nth-child(1) { animation: dotPulse 1.3s ease-in-out 0s infinite; }
    .lyric-break.active span:nth-child(2) { animation: dotPulse 1.3s ease-in-out 0.22s infinite; }
    .lyric-break.active span:nth-child(3) { animation: dotPulse 1.3s ease-in-out 0.44s infinite; }
    .lyric-plain { font-size: 18px; font-weight: 500; line-height: 1.55; color: var(--agy-extras-text-primary, rgba(241, 245, 249, 0.88)); }
    .lyric-empty { font-size: 16px; color: var(--agy-extras-text-muted, rgba(203, 213, 225, 0.86)); display: flex; flex-direction: column; gap: 10px; align-items: flex-start; padding-top: 4px; }
    .retry-btn {
        display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px;
        border-radius: var(--rad-sm); background: var(--agy-extras-subtle, rgba(255,255,255,0.10));
        border: 1px solid var(--agy-extras-border, rgba(255,255,255,0.16)); font-size: 12px; color: var(--agy-extras-text-primary, #f8fafc);
        transition: background 0.16s ease, transform 0.12s ease;
    }
    .retry-btn:hover { background: var(--agy-extras-hover, rgba(255,255,255,0.18)); transform: translate3d(0, -1px, 0); }
    .retry-btn:active { transform: translate3d(0, 0, 0) scale3d(0.96, 0.96, 1); }

    .switch-overlay {
        position: fixed;
        inset: 0;
        z-index: 2147483647;
        background: var(--agy-extras-surface-modal, rgba(var(--agy-tint-rgb, 8, 10, 15), 0.92));
        backdrop-filter: blur(var(--agy-extras-panel-blur, 20px));
        -webkit-backdrop-filter: blur(var(--agy-extras-panel-blur, 20px));
        display: none;
        align-items: center;
        justify-content: center;
        flex-direction: column;
        gap: 12px;
        color: var(--agy-extras-text-primary, #f8fafc);
        font-size: 13.5px;
        font-weight: 500;
        opacity: 0;
    }
    .switch-overlay.show { display: flex; opacity: 1; animation: modalFadeIn 0.2s cubic-bezier(0.16, 1, 0.3, 1); }
    .switch-overlay.closing { display: flex; pointer-events: none !important; animation: modalFadeOut 0.16s cubic-bezier(0.4, 0, 1, 1) forwards; }
    .no-blur .switch-overlay,
    :host-context(html[data-agy-live-video="1"]) .switch-overlay,
    :host-context(html[data-agy-no-blur="1"]) .switch-overlay {
        backdrop-filter: none !important;
        -webkit-backdrop-filter: none !important;
    }
    .spinner {
        width: 22px; height: 22px; border-radius: 50%;
        border: 2px solid var(--agy-extras-border-strong, rgba(255,255,255,0.18));
        border-top-color: rgb(var(--acc));
        will-change: transform;
        animation: spin 0.7s linear infinite;
    }
    :host([data-agy-reduce-motion="1"]) *,
    :host([data-agy-reduce-motion="1"]) *::before,
    :host([data-agy-reduce-motion="1"]) *::after {
        animation: none !important;
        transition: none !important;
        will-change: auto !important;
    }
    @media (prefers-reduced-motion: reduce) {
        *, *::before, *::after {
            animation: none !important;
            transition: none !important;
            will-change: auto !important;
        }
    }
    :host-context(html[data-agy-reduce-motion="1"]) .spinner {
        animation: none !important;
        will-change: auto !important;
    }
`;

const wrap = document.createElement("div");
extrasWrapEl = wrap;
if (document.documentElement && document.documentElement.getAttribute("data-agy-no-blur") === "1") {
    wrap.classList.add("no-blur");
}
_plSafeHtml(wrap, `
    <div class="player-card" id="player-card" role="dialog" aria-label="Music player">
        <div class="player-card-bg"></div>
        <div class="player-card-body">
        <div class="card-head">
            <div class="card-cover-box" id="c-cover-box" data-agy-tip="Караоке на весь экран">
                <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>
                <img id="c-cover" alt="">
            </div>
            <div class="card-meta">
                <div class="meta-title" id="c-title">Нет активного трека</div>
                <div class="meta-artist" id="c-artist">—</div>
            </div>
            <button type="button" class="expand-btn" id="c-expand" data-agy-tip="Караоке на весь экран">${ICONS.expand}</button>
        </div>
        <button type="button" class="card-lyrics-preview" id="c-lyrics-preview" data-agy-tip="Открыть караоке на весь экран">
            <span class="card-ly-cur" id="c-ly-cur"></span>
            <span class="card-ly-next" id="c-ly-next"></span>
        </button>
        <div>
            <canvas class="card-spectrum" id="c-spectrum" width="280" height="24"></canvas>
            <div class="seek-wrap" id="c-seek-wrap">
                <div class="seek-tip" id="c-seek-tip">0:00</div>
                <div class="prog-bar" id="c-prog-bar"><div class="prog-clip"><div class="prog-fill" id="c-prog"></div></div><div class="prog-thumb-track" id="c-prog-thumb-wrap"><div class="prog-thumb"></div></div></div>
            </div>
            <div class="time-row"><span id="c-pos">0:00</span><span id="c-dur">0:00</span></div>
        </div>
        <div class="controls-row">
            <div class="controls-main">
                <button type="button" class="ctrl-btn" id="p-prev" data-agy-tip="Предыдущий трек">${ICONS.prev}</button>
                <button type="button" class="ctrl-btn primary" id="p-play" data-agy-tip="Воспроизвести / Пауза">${ICONS.play}</button>
                <button type="button" class="ctrl-btn" id="p-next" data-agy-tip="Следующий трек">${ICONS.next}</button>
            </div>
            <div class="ctrl-vol-wrap" id="c-vol-anchor">
                <button type="button" class="ctrl-btn ctrl-vol-btn" id="c-vol-btn" aria-expanded="false" aria-label="Громкость">${ICONS.volOn}</button>
                <div class="vol-pop" id="c-vol-pop">
                    <div class="vol-vtrack" id="c-vol-track" role="slider" aria-label="Громкость" aria-valuemin="0" aria-valuemax="100" aria-valuenow="100">
                        <div class="vol-vrail"><div class="vol-vfill" id="c-vol-fill"></div></div>
                    </div>
                </div>
            </div>
        </div>
        </div>
    </div>

    <div class="vol-pop from-tabbar" id="tb-vol-pop">
        <div class="vol-vtrack" id="tb-vol-track" role="slider" aria-label="Громкость" aria-valuemin="0" aria-valuemax="100" aria-valuenow="100">
            <div class="vol-vrail"><div class="vol-vfill" id="tb-vol-fill"></div></div>
        </div>
    </div>

    <div class="fs-modal" id="fs-modal">
        <div class="fs-bg" id="fs-bg"></div>
        <div class="fs-topbar">
            <button type="button" class="fs-close" id="fs-close">${ICONS.collapse}<span id="fs-close-lbl">Свернуть</span></button>
            <div class="fs-tune-bar" id="fs-tune-bar">
                <div class="fs-tune-grp">
                    <button type="button" class="fs-tune-btn" id="fs-off-dec" data-agy-tip="Сдвиг -0.25с">−0.25с</button>
                    <button type="button" class="fs-tune-btn fs-tune-val" id="fs-off-val" data-agy-tip="Сбросить сдвиг">0.00с</button>
                    <button type="button" class="fs-tune-btn" id="fs-off-inc" data-agy-tip="Сдвиг +0.25с">+0.25с</button>
                </div>
                <span class="fs-tune-sep"></span>
                <div class="fs-tune-grp">
                    <button type="button" class="fs-tune-btn" id="fs-size-dec" data-agy-tip="Уменьшить шрифт">A−</button>
                    <span class="fs-tune-val" id="fs-size-val">26px</span>
                    <button type="button" class="fs-tune-btn" id="fs-size-inc" data-agy-tip="Увеличить шрифт">A+</button>
                </div>
                <span class="fs-tune-sep"></span>
                <button type="button" class="fs-tune-btn" id="fs-align-toggle" data-agy-tip="Выравнивание текста">${ICONS.alignCenter}</button>
            </div>
        </div>
        <div class="fs-grid">
            <div class="fs-left">
                <div class="fs-cover-box">
                    <svg viewBox="0 0 24 24" width="60" height="60" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>
                    <img id="fs-cover" alt="">
                </div>
                <div style="min-width:0;width:100%;">
                    <div class="meta-title" style="font-size:19px;" id="fs-title">—</div>
                    <div class="meta-artist" style="font-size:13.5px;margin-top:3px;" id="fs-artist">—</div>
                    <span class="meta-app" id="fs-app"></span>
                </div>
                <div>
                    <canvas class="fs-spectrum" id="fs-spectrum" width="320" height="36"></canvas>
                    <div class="seek-wrap" id="fs-seek-wrap">
                        <div class="seek-tip" id="fs-seek-tip">0:00</div>
                        <div class="prog-bar" id="fs-prog-bar"><div class="prog-clip"><div class="prog-fill" id="fs-prog"></div></div><div class="prog-thumb-track" id="fs-prog-thumb-wrap"><div class="prog-thumb"></div></div></div>
                    </div>
                    <div class="time-row"><span id="fs-pos">0:00</span><span id="fs-dur">0:00</span></div>
                </div>
                <div class="controls-row">
                    <div class="controls-main">
                        <button type="button" class="ctrl-btn" id="fs-prev" data-agy-tip="Предыдущий трек">${ICONS.prev}</button>
                        <button type="button" class="ctrl-btn primary" id="fs-play" style="width:44px;height:44px;" data-agy-tip="Воспроизвести / Пауза">${ICONS.play}</button>
                        <button type="button" class="ctrl-btn" id="fs-next" data-agy-tip="Следующий трек">${ICONS.next}</button>
                    </div>
                    <div class="ctrl-vol-wrap" id="fs-vol-anchor">
                        <button type="button" class="ctrl-btn ctrl-vol-btn" id="fs-vol-btn" aria-expanded="false" aria-label="Громкость">${ICONS.volOn}</button>
                        <div class="vol-pop" id="fs-vol-pop">
                            <div class="vol-vtrack" id="fs-vol-track" role="slider" aria-label="Громкость" aria-valuemin="0" aria-valuemax="100" aria-valuenow="100">
                                <div class="vol-vrail"><div class="vol-vfill" id="fs-vol-fill"></div></div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
            <div class="fs-lyrics at-top" id="fs-lyrics">
                <div class="lyric-empty">Ожидание трека...</div>
            </div>
        </div>
    </div>

    <div class="switch-overlay" id="switch-overlay">
        <div class="spinner"></div>
        <span id="switch-overlay-text">Переключение аккаунта...</span>
    </div>
`);

sh.append(st, wrap);
if (document.body) document.body.appendChild(host);

// Custom tooltips inside Shadow DOM + sidebar/composer Light DOM widgets + TabBar cross-view layer
const setTip = (el, txt) => {
    if (!el) return;
    const s = String(txt || "").trim();
    if (s) el.setAttribute("data-agy-tip", s);
    else el.removeAttribute("data-agy-tip");
    if (typeof el.removeAttribute === "function") el.removeAttribute("title");
};

(() => {
    const tipEl = document.createElement("div");
    tipEl.setAttribute("role", "tooltip");
    tipEl.style.cssText = [
        "position:fixed", "z-index:2147483647", "pointer-events:none", "contain:layout style",
        "opacity:0", "transition:opacity 0.12s ease", "visibility:hidden",
        "padding:5px 9px", "max-width:min(320px,85vw)", "line-height:1.35",
        "border-radius:var(--agy-radius-sm,7px)",
        "background:var(--agy-extras-surface-popover,rgba(var(--agy-tint-rgb,14,17,24),var(--agy-surface-modal-alpha,0.92)))",
        "border:1px solid var(--agy-extras-border-strong,rgba(255,255,255,0.20))",
        "box-shadow:var(--agy-extras-shadow-panel,0 10px 28px rgba(0,0,0,0.52))",
        "color:var(--agy-extras-text-primary,#f1f5f9)",
        "font-family:var(--agy-ui-font,'Segoe UI Variable','Segoe UI',system-ui,sans-serif)",
        "font-size:calc(var(--agy-base-font-size,14px) * 0.84)",
        "font-weight:500", "white-space:normal", "word-break:break-word",
    ].join(";");
    sh.appendChild(tipEl);

    const OWN_LIGHT_ROOTS = new Set([
        "agy-accounts-side-btn",
        "agy-style-side-btn",
        "agy-sidebar-player",
        "agy-composer-lyrics",
        "agy-acc-menu",
        "agy-ctx-ring",
        "agy-ctx-pop",
    ]);
    const isInsideOwnLightRoot = (node) => {
        let cur = node;
        while (cur && cur.nodeType === 1) {
            if (cur.id && OWN_LIGHT_ROOTS.has(cur.id)) return true;
            cur = cur.parentElement;
        }
        return false;
    };

    let tipTimer = null;
    let activeEl = null;
    let tabTipActive = false;
    const hideTip = () => {
        clearTimeout(tipTimer);
        tipTimer = null;
        activeEl = null;
        tabTipActive = false;
        tipEl.style.opacity = "0";
        tipEl.style.visibility = "hidden";
    };
    const showTipFor = (el) => {
        if (!el || !el.isConnected) { hideTip(); return; }
        const txt = (el.getAttribute("data-agy-tip") || "").trim();
        if (!txt) { hideTip(); return; }
        tabTipActive = false;
        // Batch geometry reads BEFORE positioning writes to avoid forced synchronous reflow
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
        tipEl.style.visibility = "visible";
        tipEl.style.opacity = "1";
    };
    window.__agyHandleTabTooltip = (msg) => {
        if (!msg || !msg.show || !msg.text || !isTabVisible || document.hidden) {
            if (tabTipActive || !msg?.show) hideTip();
            return;
        }
        clearTimeout(tipTimer);
        tipTimer = null;
        activeEl = null;
        tabTipActive = true;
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
    const findTipTarget = (start, onlyOwnRoots) => {
        if (!start || start.nodeType !== 1) return null;
        if (onlyOwnRoots && !isInsideOwnLightRoot(start)) return null;
        let cur = start;
        while (cur && cur.nodeType === 1) {
            if (onlyOwnRoots && !isInsideOwnLightRoot(cur)) break;
            const nativeTitle = cur.getAttribute("title");
            if (nativeTitle) {
                cur.setAttribute("data-agy-tip", nativeTitle);
                cur.removeAttribute("title");
                return cur;
            }
            if (cur.getAttribute("data-agy-tip")) return cur;
            cur = cur.parentElement;
        }
        return null;
    };
    const bindRoot = (root, onlyOwnRoots) => {
        root.addEventListener("pointerover", (e) => {
            const target = findTipTarget(e.target, onlyOwnRoots);
            if (!target) { if (activeEl && !onlyOwnRoots) hideTip(); return; }
            if (target === activeEl) return;
            hideTip();
            activeEl = target;
            tipTimer = setTimeout(() => showTipFor(target), 240);
        }, true);
        root.addEventListener("pointerout", (e) => {
            if (!activeEl) return;
            const rel = e.relatedTarget;
            if (rel && activeEl.contains && activeEl.contains(rel)) return;
            hideTip();
        }, true);
        root.addEventListener("pointerdown", hideTip, true);
    };
    bindRoot(sh, false);
    bindRoot(document, true);
    window.addEventListener("blur", hideTip);
    window.addEventListener("scroll", hideTip, true);
    window.addEventListener("keydown", hideTip, true);
    window.addEventListener("agy-tab-visibility", (e) => {
        if (!e?.detail?.visible) hideTip();
    });
})();

const $s = (q) => sh.querySelector(q);
const fmt = (s) => {
    s = Math.max(0, Math.floor(Number(s) || 0));
    return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
};

const PROGRESS_DRIFT_SNAP_SEC = 1.2;
const SEEK_LOCK_MS = 900;
const VOL_LOCK_MS = 700;
const INSTRUMENTAL_GAP_SEC = 6.0;

const mediaState = {
    trackKey: "",
    coverUrl: "",
    data: {},
    anchorPos: 0,
    anchorTs: 0,
    seekLockUntil: 0,
    volLockUntil: 0,
    draggingSeek: false,
    draggingVol: false,
    dragSec: 0,
    volume: 100,
    muted: false,
    lyrics: [], // Array<{ sec: number, txt: string, type: "line" | "break" }>
    lyricsMode: "none",
    manualScrollUntil: 0,
    lastActiveIdx: -2,
    scrollAnimRaf: 0,
    scrollAnimTarget: 0,
    lastCardSource: "tabbar",
    lastAnchorRightPx: 148,
};

function getEffectiveLyricsBarMode() {
    if (exState.lyricsBarMode === "player" || exState.lyricsBarMode === "composer" || exState.lyricsBarMode === "off") {
        return exState.lyricsBarMode;
    }
    return exState.showLyricsInBar === false ? "off" : "player";
}

function resolveEffectivePlayerPlacement() {
    if (!EXT_MEDIA_ENABLED || !exState.showPlayer) return "none";
    if (exState.playerPosition === "sidebar") return "sidebar";
    const topBarHidden = !EXT_ACCOUNTS_ENABLED
        || window.__agyShowTopTabBar === false
        || document.documentElement?.getAttribute("data-agy-no-topbar") === "1";
    if (topBarHidden) return "sidebar";
    return "tabbar";
}

function shouldSnapProgressAnchor(incomingPos, currentPos, sameTrackAndPlaying, seekLocked) {
    if (seekLocked) return false;
    if (!sameTrackAndPlaying) return true;
    return Math.abs(incomingPos - currentPos) >= PROGRESS_DRIFT_SNAP_SEC;
}

function parseLrc(lrc) {
    const out = [];
    for (const rawLine of String(lrc || "").split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        const tags = [...line.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
        if (!tags.length) continue;
        const txt = line.replace(/\[\d+:\d+(?:\.\d+)?\]/g, "").trim();
        if (!txt) continue;
        for (const m of tags) {
            out.push({ sec: parseInt(m[1], 10) * 60 + parseFloat(m[2]), txt, type: "line" });
        }
    }
    out.sort((a, b) => a.sec - b.sec);
    return out;
}

function buildLyricsDisplayList(parsed) {
    if (!Array.isArray(parsed) || !parsed.length) return [];
    const out = [];
    if (parsed[0].sec >= INSTRUMENTAL_GAP_SEC) {
        out.push({ sec: 0, txt: "• • •", type: "break" });
    }
    for (let i = 0; i < parsed.length; i++) {
        out.push(parsed[i]);
        const next = parsed[i + 1];
        if (next && (next.sec - parsed[i].sec) >= INSTRUMENTAL_GAP_SEC) {
            out.push({ sec: parsed[i].sec + 3.5, txt: "• • •", type: "break" });
        }
    }
    return out;
}

function getInterpolatedPos() {
    const d = mediaState.data;
    if (!d || !d.title) return 0;
    if (mediaState.draggingSeek) return mediaState.dragSec;
    let pos = mediaState.anchorPos;
    if (d.status === "Playing" && mediaState.anchorTs > 0) {
        pos += (performance.now() - mediaState.anchorTs) / 1000;
    }
    if (d.dur > 0) pos = Math.min(d.dur, pos);
    return Math.max(0, pos);
}

// ===== Motion Helpers (GPU Compositor Swaps & Enter/Exit Lifecycle) =====
const _plCloseTimers = new WeakMap();
const _plActiveCloseTimers = new Set();
const _plSwapRafs = new WeakMap();

function isPlayerReducedMotion() {
    if (document.documentElement && typeof document.documentElement.getAttribute === "function") {
        if (document.documentElement.getAttribute("data-agy-reduce-motion") === "1") return true;
    }
    try {
        if (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
            return true;
        }
    } catch {}
    return false;
}

function triggerPlayerSwap(el, cls = "agy-media-swap") {
    if (!el || !el.classList || isPlayerReducedMotion()) return;
    const prevRaf = _plSwapRafs.get(el);
    if (prevRaf && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(prevRaf);
        _plSwapRafs.delete(el);
    }
    el.classList.remove(cls);
    if (typeof requestAnimationFrame !== "function") return;
    const rafId = requestAnimationFrame(() => {
        _plSwapRafs.delete(el);
        if (el.classList) el.classList.add(cls);
    });
    _plSwapRafs.set(el, rafId);
}

function setPlClassStateWithClosing(el, nextOpen, openCls = "open", closingCls = "closing", durationMs = 165, onClosed = null) {
    if (!el || !el.classList) return false;
    const next = Boolean(nextOpen);
    const wasOpen = el.classList.contains(openCls);
    const prevTimer = _plCloseTimers.get(el);
    if (prevTimer) {
        clearTimeout(prevTimer);
        _plCloseTimers.delete(el);
        _plActiveCloseTimers.delete(prevTimer);
    }
    if (next) {
        el.classList.remove(closingCls);
        if (typeof el.removeAttribute === "function") el.removeAttribute("data-agy-closing");
        el.classList.add(openCls);
        return !wasOpen;
    }
    el.classList.remove(openCls);
    if (!wasOpen || isPlayerReducedMotion() || typeof setTimeout !== "function") {
        el.classList.remove(closingCls);
        if (typeof el.removeAttribute === "function") el.removeAttribute("data-agy-closing");
        if (typeof onClosed === "function") onClosed(el);
        return wasOpen;
    }
    el.classList.add(closingCls);
    if (typeof el.setAttribute === "function") el.setAttribute("data-agy-closing", "1");
    const t = setTimeout(() => {
        _plCloseTimers.delete(el);
        _plActiveCloseTimers.delete(t);
        if (el.classList && !el.classList.contains(openCls)) {
            el.classList.remove(closingCls);
            if (typeof el.removeAttribute === "function") el.removeAttribute("data-agy-closing");
            if (typeof onClosed === "function") onClosed(el);
        }
    }, durationMs);
    _plCloseTimers.set(el, t);
    _plActiveCloseTimers.add(t);
    return true;
}

function clearAllPlayerMotionTimers() {
    for (const t of _plActiveCloseTimers) {
        clearTimeout(t);
    }
    _plActiveCloseTimers.clear();
}

// ===== Sidebar Mini-Player & Composer Subtitle Strip =====
function ensureLightDomPlayerStyles() {
    if (document.getElementById("agy-player-lightdom-style")) return;
    const s = document.createElement("style");
    s.id = "agy-player-lightdom-style";
    s.textContent = `
        @keyframes agySidePlEnter {
            from { opacity: 0; transform: translate3d(0, 6px, 0) scale3d(0.985, 0.985, 1); }
            to { opacity: 1; transform: translate3d(0, 0, 0) scale3d(1, 1, 1); }
        }
        @keyframes agySidePlOut {
            from { opacity: 1; transform: translate3d(0, 0, 0) scale3d(1, 1, 1); }
            to { opacity: 0; transform: translate3d(0, 4px, 0) scale3d(0.985, 0.985, 1); }
        }
        @keyframes agyCompLyEnter {
            from { opacity: 0; transform: translate3d(0, 4px, 0); }
            to { opacity: 0.94; transform: translate3d(0, 0, 0); }
        }
        @keyframes agyCompLyOut {
            from { opacity: 0.94; transform: translate3d(0, 0, 0); }
            to { opacity: 0; transform: translate3d(0, 4px, 0); }
        }
        @keyframes agyMediaLightSwap {
            from { opacity: 0; transform: translate3d(0, 3px, 0); }
            to { opacity: 1; transform: translate3d(0, 0, 0); }
        }
        #agy-sidebar-player {
            display: flex;
            align-items: center;
            gap: 7px;
            width: 100%;
            box-sizing: border-box;
            padding: 5px 6px;
            margin-bottom: 4px;
            border-radius: var(--agy-radius-sm, 7px);
            background: var(--agy-extras-subtle, rgba(255, 255, 255, 0.05));
            border: 1px solid var(--agy-extras-border, rgba(255, 255, 255, 0.10));
            color: var(--agy-extras-text-primary, #f1f5f9);
            font-family: var(--agy-ui-font, 'Segoe UI Variable', system-ui, sans-serif);
            user-select: none;
            transition: background 0.15s ease, border-color 0.15s ease, opacity 0.16s ease, transform var(--agy-dur-fast, 120ms) var(--agy-ease-out, cubic-bezier(0.16, 1, 0.3, 1));
        }
        #agy-sidebar-player.agy-side-pl-enter {
            animation: agySidePlEnter var(--agy-dur-ui, 160ms) var(--agy-ease-out, cubic-bezier(0.16, 1, 0.3, 1));
        }
        #agy-sidebar-player.agy-side-pl-closing {
            display: flex !important;
            pointer-events: none !important;
            animation: agySidePlOut var(--agy-dur-fast, 135ms) var(--agy-ease-in, cubic-bezier(0.4, 0, 1, 1)) forwards;
        }
        #agy-sidebar-player .agy-media-swap,
        #agy-composer-lyrics-txt.agy-media-swap {
            animation: agyMediaLightSwap 0.15s var(--agy-ease-swap, cubic-bezier(0.22, 1, 0.36, 1));
        }
        #agy-sidebar-player:hover {
            background: var(--agy-extras-hover, rgba(255, 255, 255, 0.09));
            border-color: var(--agy-extras-border-strong, rgba(255, 255, 255, 0.18));
            opacity: 1;
        }
        #agy-sidebar-player.is-paused { opacity: 0.78; }
        #agy-sidebar-player.is-idle { opacity: 0.74; }
        #agy-sidebar-player.card-open {
            background: rgba(var(--agy-accent-rgb, 96, 165, 250), 0.16);
            border-color: rgba(var(--agy-accent-rgb, 96, 165, 250), 0.54);
            opacity: 1;
        }
        .agy-side-pl-info {
            flex: 1;
            min-width: 0;
            display: flex;
            align-items: center;
            gap: 7px;
            border: none;
            background: transparent;
            color: inherit;
            font: inherit;
            text-align: left;
            cursor: pointer;
            padding: 0;
        }
        .agy-side-pl-cov {
            position: relative;
            width: 28px;
            height: 28px;
            border-radius: calc(var(--agy-radius-sm, 7px) * 0.72);
            background: var(--agy-extras-subtle-strong, rgba(255, 255, 255, 0.08));
            color: var(--agy-extras-text-muted, #94a3b8);
            display: inline-flex;
            align-items: center;
            justify-content: center;
            overflow: hidden;
            flex-shrink: 0;
        }
        #agy-sidebar-player.is-idle .agy-side-pl-cov { width: 22px; height: 22px; }
        .agy-side-pl-cov img {
            position: absolute;
            inset: 0;
            width: 100%;
            height: 100%;
            object-fit: cover;
            display: none;
        }
        .agy-side-pl-meta {
            flex: 1;
            min-width: 0;
            display: flex;
            flex-direction: column;
            gap: 1px;
        }
        .agy-side-pl-title {
            font-size: 12px;
            font-weight: 600;
            line-height: 1.2;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
            color: var(--agy-extras-text-primary, #f8fafc);
        }
        .agy-side-pl-sub {
            font-size: 10.5px;
            line-height: 1.2;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
            color: var(--agy-extras-text-muted, #94a3b8);
        }
        .agy-side-pl-sub.is-lyric { color: var(--agy-extras-accent-text, #93c5fd); }
        #agy-sidebar-player.is-idle .agy-side-pl-sub,
        #agy-sidebar-player.is-idle .agy-side-pl-ctrls,
        #agy-sidebar-player.is-idle #agy-side-pl-eq { display: none !important; }
        #agy-side-pl-eq {
            display: none;
            align-items: flex-end;
            gap: 1.5px;
            height: 11px;
            flex-shrink: 0;
        }
        #agy-side-pl-eq span {
            width: 2px;
            height: 11px;
            border-radius: 1px;
            background: rgb(var(--agy-accent-rgb, 96, 165, 250));
            transform-origin: bottom center;
            transform: scaleY(0.18);
        }
        #agy-side-pl-eq.playing:not(.fft-live) span:nth-child(1) { animation: agySideEqA 0.62s ease-in-out infinite alternate; }
        #agy-side-pl-eq.playing:not(.fft-live) span:nth-child(2) { animation: agySideEqB 0.48s ease-in-out infinite alternate; }
        #agy-side-pl-eq.playing:not(.fft-live) span:nth-child(3) { animation: agySideEqC 0.72s ease-in-out infinite alternate; }
        #agy-side-pl-eq.playing:not(.fft-live) span:nth-child(4) { animation: agySideEqA 0.54s ease-in-out infinite alternate 0.14s; }
        #agy-side-pl-eq.fft-live span {
            animation: none !important;
            height: 10px !important;
            transition: transform 0.06s linear;
        }
        @keyframes agySideEqA { from { transform: scaleY(0.18); } to { transform: scaleY(0.92); } }
        @keyframes agySideEqB { from { transform: scaleY(0.27); } to { transform: scaleY(0.82); } }
        @keyframes agySideEqC { from { transform: scaleY(0.18); } to { transform: scaleY(1); } }
        .agy-side-pl-ctrls {
            display: inline-flex;
            align-items: center;
            gap: 1px;
            flex-shrink: 0;
        }
        .agy-side-pl-btn {
            width: 22px;
            height: 22px;
            border-radius: calc(var(--agy-radius-sm, 7px) * 0.7);
            border: none;
            background: transparent;
            color: var(--agy-extras-text-muted, #cbd5e1);
            display: inline-flex;
            align-items: center;
            justify-content: center;
            cursor: pointer;
            transition: background 0.14s ease, color 0.14s ease, transform 0.12s var(--agy-ease-out, cubic-bezier(0.16, 1, 0.3, 1));
        }
        .agy-side-pl-btn:hover { background: var(--agy-extras-hover, rgba(255, 255, 255, 0.12)); color: var(--agy-extras-text-primary, #fff); }
        .agy-side-pl-btn:active { transform: scale3d(0.91, 0.91, 1); }

        #agy-composer-lyrics {
            display: none;
            align-items: center;
            justify-content: center;
            gap: 6px;
            width: 100%;
            max-width: 100%;
            box-sizing: border-box;
            padding: 1px 10px;
            margin: 0;
            border: none;
            background: transparent;
            color: var(--agy-extras-text-primary, #f1f5f9);
            font-family: var(--agy-composer-lyrics-font, var(--agy-ui-font, 'Segoe UI Variable', system-ui, sans-serif));
            font-size: var(--agy-composer-lyrics-size, 13px);
            font-weight: 500;
            line-height: 1.25;
            cursor: pointer;
            pointer-events: auto;
            user-select: none;
            text-align: center;
            transition: color 0.16s ease, opacity 0.22s ease;
        }
        #agy-composer-media-stage[data-ly-pos="overlay"] #agy-composer-lyrics {
            padding: 2px 10px;
            text-shadow: 0 1px 6px rgba(var(--agy-tint-rgb, 14, 17, 24), 0.88), 0 0 12px rgba(var(--agy-tint-rgb, 14, 17, 24), 0.65);
        }
        #agy-composer-media-stage[data-ly-pos="above"] #agy-composer-lyrics {
            padding: 1px 4px;
            color: var(--agy-extras-text-muted, #cbd5e1);
        }
        #agy-composer-lyrics.active {
            display: flex;
            opacity: 0.94;
            animation: agyCompLyEnter var(--agy-dur-ui, 170ms) var(--agy-ease-out, cubic-bezier(0.16, 1, 0.3, 1));
        }
        #agy-composer-lyrics.closing {
            display: flex;
            pointer-events: none !important;
            animation: agyCompLyOut var(--agy-dur-fast, 135ms) var(--agy-ease-in, cubic-bezier(0.4, 0, 1, 1)) forwards;
        }
        #agy-composer-lyrics:hover { color: var(--agy-extras-text-primary, #ffffff); opacity: 1; }
        #agy-composer-lyrics-txt {
            max-width: 100%;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
        }
        html[data-agy-reduce-motion="1"] #agy-side-pl-eq.playing span { animation: none !important; height: 5px; }
        html[data-agy-reduce-motion="1"] #agy-sidebar-player,
        html[data-agy-reduce-motion="1"] #agy-sidebar-player *,
        html[data-agy-reduce-motion="1"] #agy-composer-lyrics,
        html[data-agy-reduce-motion="1"] #agy-composer-lyrics * {
            animation: none !important;
            transition: none !important;
        }
        @media (prefers-reduced-motion: reduce) {
            #agy-sidebar-player,
            #agy-sidebar-player *,
            #agy-composer-lyrics,
            #agy-composer-lyrics * {
                animation: none !important;
                transition: none !important;
            }
        }
    `;
    (document.head || document.documentElement).appendChild(s);
}

function createSidebarPlayerElement() {
    ensureLightDomPlayerStyles();
    const el = document.createElement("div");
    el.id = "agy-sidebar-player";
    el.setAttribute("data-agy-no-i18n", "1");
    _plSafeHtml(el,
        '<button type="button" class="agy-side-pl-info" id="agy-side-pl-info" aria-expanded="false">' +
            '<span class="agy-side-pl-cov">' + ICONS.note + '<img id="agy-side-pl-img" alt=""></span>' +
            '<span class="agy-side-pl-meta">' +
                '<span class="agy-side-pl-title" id="agy-side-pl-title">' + (isRu() ? "Музыка" : "Music") + '</span>' +
                '<span class="agy-side-pl-sub" id="agy-side-pl-sub"></span>' +
            '</span>' +
            '<span id="agy-side-pl-eq"><span></span><span></span><span></span><span></span></span>' +
        '</button>' +
        '<div class="agy-side-pl-ctrls">' +
            '<button type="button" class="agy-side-pl-btn" id="agy-side-pl-prev">' + ICONS.prev + '</button>' +
            '<button type="button" class="agy-side-pl-btn" id="agy-side-pl-play">' + ICONS.play + '</button>' +
            '<button type="button" class="agy-side-pl-btn" id="agy-side-pl-next">' + ICONS.next + '</button>' +
        '</div>'
    );

    const infoBtn = el.querySelector("#agy-side-pl-info");
    const prevBtn = el.querySelector("#agy-side-pl-prev");
    const playBtn = el.querySelector("#agy-side-pl-play");
    const nextBtn = el.querySelector("#agy-side-pl-next");

    if (infoBtn) {
        infoBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            if (isHoverOpenMode()) return;
            togglePlayerCardAtSidebar(el);
        });
        infoBtn.addEventListener("keydown", (e) => {
            if (e.key !== "Enter" && e.key !== " ") return;
            e.preventDefault();
            if (isHoverOpenMode()) return;
            togglePlayerCardAtSidebar(el);
        });
        infoBtn.addEventListener("mouseenter", () => {
            if (isHoverOpenMode()) scheduleCardHoverOpen("sidebar", el);
        });
        infoBtn.addEventListener("mouseleave", () => {
            if (isHoverOpenMode()) scheduleCardHoverClose(210);
        });
    }
    if (prevBtn) prevBtn.addEventListener("click", (e) => { e.stopPropagation(); sendMediaCmd("prev"); });
    if (playBtn) playBtn.addEventListener("click", (e) => { e.stopPropagation(); sendMediaCmd("playpause"); });
    if (nextBtn) nextBtn.addEventListener("click", (e) => { e.stopPropagation(); sendMediaCmd("next"); });
    return el;
}

function updateSidebarPlayerUi(options = {}) {
    const el = document.getElementById("agy-sidebar-player");
    if (!el) return;
    const d = mediaState.data || {};
    const hasTrack = Boolean(d.title);
    const playing = d.status === "Playing";
    const hideIdle = !hasTrack && Boolean(exState.hidePlayerWhenIdle);
    const prevHidden = el.style.display === "none" && !el.classList.contains("agy-side-pl-closing");
    if (hideIdle) {
        if (!prevHidden) {
            setPlClassStateWithClosing(el, false, "agy-side-pl-show", "agy-side-pl-closing", 140, (node) => {
                if (node && node.style) node.style.display = "none";
            });
            if (isPlayerReducedMotion() || typeof setTimeout !== "function") {
                el.style.display = "none";
            }
        } else {
            el.style.display = "none";
        }
    } else {
        el.style.display = "flex";
        setPlClassStateWithClosing(el, true, "agy-side-pl-show", "agy-side-pl-closing", 140);
        if (options.justMounted || prevHidden) {
            triggerPlayerSwap(el, "agy-side-pl-enter");
        }
    }
    el.classList.toggle("is-idle", !hasTrack);
    el.classList.toggle("is-paused", hasTrack && !playing);
    el.classList.toggle("card-open", Boolean(playerCardEl && playerCardEl.classList.contains("open")));

    const imgEl = el.querySelector("#agy-side-pl-img");
    const wantCover = hasTrack ? mediaState.coverUrl : "";
    const coverChanged = imgEl && (imgEl.getAttribute?.("src") || "") !== (wantCover || "");
    setCoverImg(imgEl, wantCover);
    if (options.swapTrack && coverChanged && wantCover) {
        triggerPlayerSwap(el.querySelector(".agy-side-pl-cov"));
    }

    const titleEl = el.querySelector("#agy-side-pl-title");
    const subEl = el.querySelector("#agy-side-pl-sub");
    const wantTitle = hasTrack ? d.title : (isRu() ? "Музыка" : "Music");
    if (titleEl && titleEl.textContent !== wantTitle) {
        const hadTitle = Boolean(titleEl.textContent);
        titleEl.textContent = wantTitle;
        if (options.swapTrack && hadTitle) triggerPlayerSwap(titleEl);
    }
    if (subEl && !subEl.classList.contains("is-lyric")) {
        const wantSub = hasTrack ? (d.artist || d.appName || "") : "";
        if (subEl.textContent !== wantSub) {
            const hadSub = Boolean(subEl.textContent);
            subEl.textContent = wantSub;
            if (options.swapTrack && hadSub && wantSub) triggerPlayerSwap(subEl);
        }
    }
    const playBtn = el.querySelector("#agy-side-pl-play");
    if (playBtn) {
        const wantIconKey = playing ? "pause" : "play";
        if (playBtn.dataset?.agyIcon !== wantIconKey) {
            if (playBtn.dataset) playBtn.dataset.agyIcon = wantIconKey;
            _plSafeHtml(playBtn, playing ? ICONS.pause : ICONS.play);
        }
        setTip(playBtn, playing ? (isRu() ? "Пауза" : "Pause") : (isRu() ? "Воспроизвести" : "Play"));
    }
    const prevBtn = el.querySelector("#agy-side-pl-prev");
    if (prevBtn) setTip(prevBtn, isRu() ? "Предыдущий трек" : "Previous track");
    const nextBtn = el.querySelector("#agy-side-pl-next");
    if (nextBtn) setTip(nextBtn, isRu() ? "Следующий трек" : "Next track");
    const infoBtn = el.querySelector("#agy-side-pl-info");
    if (infoBtn) setTip(infoBtn, "");

    const eqEl = el.querySelector("#agy-side-pl-eq");
    if (eqEl) {
        const showEq = hasTrack && exState.showPlayer && exState.eqPosition === "header";
        eqEl.style.display = showEq ? "inline-flex" : "none";
        eqEl.classList.toggle("playing", showEq && playing);
    }
}

let lastEffectivePlacement = "";
function syncPlayerPlacement() {
    const placement = resolveEffectivePlayerPlacement();
    if (placement !== lastEffectivePlacement) {
        lastEffectivePlacement = placement;
        if (playerCardEl && playerCardEl.classList.contains("open")) {
            closePlayerCard(true);
        }
        if (placement !== "tabbar" && typeof setTbVolPopOpen === "function") {
            setTbVolPopOpen(false);
        }
    }
    const existing = document.getElementById("agy-sidebar-player");
    if (placement !== "sidebar") {
        if (existing) existing.remove();
        syncMediaTimers();
        return;
    }
    const anchor = document.getElementById("agy-accounts-side-btn")
        || document.getElementById("agy-style-side-btn")
        || (typeof findSidebarSettingsButton === "function" ? findSidebarSettingsButton() : null);
    if (!anchor || !anchor.parentElement) return;
    const parent = anchor.parentElement;
    let sideEl = existing;
    let justMounted = false;
    if (!sideEl) {
        sideEl = createSidebarPlayerElement();
        justMounted = true;
    }
    if (sideEl.parentElement !== parent || sideEl.nextElementSibling !== anchor) {
        parent.insertBefore(sideEl, anchor);
    }
    updateSidebarPlayerUi({ justMounted });
    syncMediaTimers();
}

function createComposerLyricsElement() {
    ensureLightDomPlayerStyles();
    const btn = document.createElement("button");
    btn.type = "button";
    btn.id = "agy-composer-lyrics";
    btn.setAttribute("data-agy-no-i18n", "1");
    setTip(btn, isRu() ? "Открыть караоке на весь экран" : "Open fullscreen karaoke");
    _plSafeHtml(btn, '<span id="agy-composer-lyrics-txt"></span>');
    btn.addEventListener("click", (e) => {
        e.stopPropagation();
        openFullscreenKaraoke();
    });
    return btn;
}

function mountAndSyncComposerLyrics() {
    const mode = getEffectiveLyricsBarMode();
    let el = document.getElementById("agy-composer-lyrics");
    if (!EXT_MEDIA_ENABLED || !exState.showPlayer || mode !== "composer") {
        if (el) el.remove();
        if (typeof syncComposerMediaStageFlags === "function") syncComposerMediaStageFlags();
        return;
    }
    const stage = typeof ensureComposerMediaStage === "function" ? ensureComposerMediaStage() : null;
    const eqEl = document.getElementById("agy-composer-eq");
    const hostParent = stage || (eqEl && eqEl.parentElement) || (typeof findComposerEqInsertTarget === "function" ? findComposerEqInsertTarget()?.parentElement : null);
    if (!hostParent) return;
    if (!el) {
        el = createComposerLyricsElement();
    }
    if (stage) {
        if (eqEl && eqEl.parentElement === stage) {
            if (el.parentElement !== stage || el.nextElementSibling !== eqEl) {
                stage.insertBefore(el, eqEl);
            }
        } else if (el.parentElement !== stage) {
            stage.appendChild(el);
        }
    } else {
        const target = eqEl || (typeof findComposerEqInsertTarget === "function" ? findComposerEqInsertTarget() : null);
        if (!target || !target.parentElement) return;
        if (el.parentElement !== target.parentElement || el.nextElementSibling !== target) {
            target.parentElement.insertBefore(el, target);
        }
    }
    const compSize = Math.max(11, Math.min(20, Math.round(Number(exState.composerLyricsFontSize) || 13)));
    const rawCompFont = typeof exState.composerLyricsFont === "string" ? exState.composerLyricsFont.trim() : "";
    const compFontVal = (!rawCompFont || rawCompFont === "system")
        ? "var(--agy-ui-font, 'Segoe UI Variable', system-ui, sans-serif)"
        : rawCompFont;
    if (el.style) {
        el.style.fontSize = compSize + "px";
        el.style.fontFamily = compFontVal;
    }
    const playing = mediaState.data && mediaState.data.status === "Playing";
    const hasSynced = mediaState.lyricsMode === "synced" && mediaState.lyrics.length > 0;
    const activeItem = (hasSynced && mediaState.lastActiveIdx >= 0) ? mediaState.lyrics[mediaState.lastActiveIdx] : null;
    const txtEl = el.querySelector("#agy-composer-lyrics-txt");
    const wantActive = Boolean(playing && activeItem && activeItem.txt);
    const wasActive = el.classList.contains("active");
    if (wantActive) {
        if (txtEl && txtEl.textContent !== activeItem.txt) {
            txtEl.textContent = activeItem.txt;
            if (wasActive) triggerPlayerSwap(txtEl);
        }
        setPlClassStateWithClosing(el, true, "active", "closing", 140);
    } else {
        setPlClassStateWithClosing(el, false, "active", "closing", 140);
    }
    if (typeof syncComposerMediaStageFlags === "function") syncComposerMediaStageFlags(stage);
}

// ===== Volume Controls (Yandex-Music Vertical Pill Popovers + 700ms Lock) =====
const volCloseTimers = { card: null, fs: null, tabbar: null };

function clearVolCloseTimer(key) {
    if (volCloseTimers[key]) {
        clearTimeout(volCloseTimers[key]);
        volCloseTimers[key] = null;
    }
}

function setPopOpenState(popSel, btnSel, open, notifyTabbar = false) {
    const pop = $s(popSel);
    const btn = btnSel ? $s(btnSel) : null;
    const next = Boolean(open);
    const wasOpen = Boolean(pop && pop.classList && typeof pop.classList.contains === "function" && pop.classList.contains("open"));
    if (pop) {
        setPlClassStateWithClosing(pop, next, "open", "closing", 135);
    }
    if (btn && btn.classList) {
        if (typeof btn.classList.toggle === "function") btn.classList.toggle("open", next);
        else if (next && typeof btn.classList.add === "function") btn.classList.add("open");
        else if (!next && typeof btn.classList.remove === "function") btn.classList.remove("open");
    }
    if (btn && typeof btn.setAttribute === "function") {
        btn.setAttribute("aria-expanded", next ? "true" : "false");
    }
    if (notifyTabbar && wasOpen !== next) {
        apiFetch("/media/ui", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "vol-pop-state", source: "widget", open: next }),
        }).catch(() => {});
    }
}

function setVolPopOpen(open) {
    clearVolCloseTimer("card");
    setPopOpenState("#c-vol-pop", "#c-vol-btn", open);
}

function setFsVolPopOpen(open) {
    clearVolCloseTimer("fs");
    setPopOpenState("#fs-vol-pop", "#fs-vol-btn", open);
}

function setTbVolPopOpen(open) {
    clearVolCloseTimer("tabbar");
    setPopOpenState("#tb-vol-pop", null, open, true);
}

function scheduleVolPopClose(key, popSel, setOpenFn, delayMs = 180) {
    clearVolCloseTimer(key);
    volCloseTimers[key] = setTimeout(() => {
        volCloseTimers[key] = null;
        if (mediaState.draggingVol) return;
        const pop = $s(popSel);
        if (pop && pop.matches && pop.matches(":hover")) return;
        setOpenFn(false);
    }, delayMs);
}

function updateVolumeUi(vol, muted) {
    const v = Math.max(0, Math.min(100, Math.round(Number(vol) || 0)));
    const isMuted = !!muted || v === 0;
    mediaState.volume = v;
    mediaState.muted = isMuted;
    const displayVal = isMuted ? 0 : v;
    for (const [fId, tId] of [
        ["#c-vol-fill", "#c-vol-track"],
        ["#fs-vol-fill", "#fs-vol-track"],
        ["#tb-vol-fill", "#tb-vol-track"],
    ]) {
        const fill = $s(fId);
        const track = $s(tId);
        if (fill && fill.style) {
            fill.style.height = "100%";
            fill.style.transform = "scaleY(" + Number((displayVal / 100).toFixed(3)) + ")";
        }
        if (track) track.setAttribute("aria-valuenow", String(displayVal));
    }
    const label = isMuted ? (isRu() ? "Звук выключен" : "Muted") : ((isRu() ? "Громкость: " : "Volume: ") + displayVal + "%");
    for (const bId of ["#c-vol-btn", "#fs-vol-btn"]) {
        const btn = $s(bId);
        if (btn) {
            _plSafeHtml(btn, isMuted ? ICONS.volOff : ICONS.volOn);
            setTip(btn, "");
            btn.setAttribute("aria-label", label);
        }
    }
}

let volDebounce = null;
function pushMediaVolume(vol, muted) {
    mediaState.volLockUntil = Date.now() + VOL_LOCK_MS;
    clearTimeout(volDebounce);
    volDebounce = setTimeout(() => {
        const payload = {};
        if (vol !== undefined) payload.volume = Math.max(0, Math.min(100, Math.round(vol)));
        if (typeof muted === "boolean") payload.muted = muted;
        apiFetch("/media/volume", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
        }).catch(() => {});
    }, 35);
}

function adjustVolumeByWheel(e) {
    e.preventDefault();
    e.stopPropagation();
    const cur = mediaState.muted ? 0 : mediaState.volume;
    const next = Math.max(0, Math.min(100, cur + (e.deltaY < 0 ? 5 : -5)));
    updateVolumeUi(next, next === 0);
    pushMediaVolume(next, next === 0);
}

function bindVerticalVolumeTrack(trackSel, popSel, onAfterDrag) {
    const track = $s(trackSel);
    const pop = $s(popSel);
    if (!track || !pop) return;
    const calcVol = (clientY) => {
        const rect = track.getBoundingClientRect();
        const ratio = Math.max(0, Math.min(1, (rect.bottom - clientY) / Math.max(1, rect.height)));
        return Math.round(ratio * 100);
    };
    track.addEventListener("mousedown", (e) => {
        e.preventDefault();
        e.stopPropagation();
        mediaState.draggingVol = true;
        track.classList.add("dragging");
        const applyEv = (ev) => {
            const val = calcVol(ev.clientY);
            updateVolumeUi(val, val === 0);
            pushMediaVolume(val, val === 0);
        };
        applyEv(e);
        const onMove = (ev) => applyEv(ev);
        const onUp = () => {
            window.removeEventListener("mousemove", onMove);
            window.removeEventListener("mouseup", onUp);
            window.removeEventListener("blur", onUp);
            mediaState.draggingVol = false;
            track.classList.remove("dragging");
            if (typeof onAfterDrag === "function") onAfterDrag();
            if (isHoverOpenMode() && !$s("#player-card").matches?.(":hover")) {
                scheduleCardHoverClose(200);
            }
        };
        window.addEventListener("mousemove", onMove);
        window.addEventListener("mouseup", onUp);
        window.addEventListener("blur", onUp);
    });
    pop.addEventListener("wheel", adjustVolumeByWheel, { passive: false });
}

function bindHoverVolumeControl(key, anchorSel, btnSel, popSel, trackSel, setOpenFn) {
    const anchor = $s(anchorSel);
    const btn = $s(btnSel);
    const pop = $s(popSel);
    bindVerticalVolumeTrack(trackSel, popSel, () => {
        if (anchor && !(anchor.matches && anchor.matches(":hover"))) {
            scheduleVolPopClose(key, popSel, setOpenFn, 180);
        }
    });
    if (anchor) {
        anchor.addEventListener("mouseenter", () => {
            clearVolCloseTimer(key);
            setOpenFn(true);
        });
        anchor.addEventListener("mouseleave", () => {
            if (!mediaState.draggingVol) scheduleVolPopClose(key, popSel, setOpenFn, 180);
        });
    }
    if (btn) {
        btn.addEventListener("click", (e) => {
            e.stopPropagation();
            const wasOpen = Boolean(pop && pop.classList.contains("open"));
            if (!wasOpen) {
                setOpenFn(true);
                return;
            }
            const nextMuted = !mediaState.muted;
            const nextVol = (!nextMuted && mediaState.volume <= 0) ? 50 : mediaState.volume;
            updateVolumeUi(nextVol, nextMuted);
            pushMediaVolume(nextVol, nextMuted);
        });
        btn.addEventListener("wheel", adjustVolumeByWheel, { passive: false });
    }
}

bindHoverVolumeControl("card", "#c-vol-anchor", "#c-vol-btn", "#c-vol-pop", "#c-vol-track", setVolPopOpen);
bindHoverVolumeControl("fs", "#fs-vol-anchor", "#fs-vol-btn", "#fs-vol-pop", "#fs-vol-track", setFsVolPopOpen);

const tbVolPopEl = $s("#tb-vol-pop");
bindVerticalVolumeTrack("#tb-vol-track", "#tb-vol-pop", () => {
    if (tbVolPopEl && !(tbVolPopEl.matches && tbVolPopEl.matches(":hover"))) {
        scheduleVolPopClose("tabbar", "#tb-vol-pop", setTbVolPopOpen, 180);
    }
});
if (tbVolPopEl) {
    tbVolPopEl.addEventListener("mouseenter", () => {
        clearVolCloseTimer("tabbar");
    });
    tbVolPopEl.addEventListener("mouseleave", () => {
        if (!mediaState.draggingVol) scheduleVolPopClose("tabbar", "#tb-vol-pop", setTbVolPopOpen, 180);
    });
}

// ===== Lyrics Prefs, Fullscreen Quick-Tune & Smooth Inertial Scroll =====
const lyricsBox = $s("#fs-lyrics");
function applyLyricsPrefs() {
    if (!host) return;
    const size = Math.max(18, Math.min(36, Math.round(Number(exState.lyricsFontSize) || 26)));
    const align = exState.lyricsAlign === "left" ? "left" : "center";
    const offset = Math.max(-5, Math.min(5, Number(exState.lyricsOffsetSec) || 0));
    host.style.setProperty("--agy-lyrics-size", size + "px");
    host.style.setProperty("--agy-lyrics-align", align);
    host.style.setProperty("--agy-lyrics-origin", align === "left" ? "left center" : "center center");
    host.style.setProperty("--agy-lyrics-justify", align === "left" ? "flex-start" : "center");

    const compSize = Math.max(11, Math.min(20, Math.round(Number(exState.composerLyricsFontSize) || 13)));
    const rawCompFont = typeof exState.composerLyricsFont === "string" ? exState.composerLyricsFont.trim() : "";
    const compFontVal = (!rawCompFont || rawCompFont === "system")
        ? "var(--agy-ui-font, 'Segoe UI Variable', system-ui, sans-serif)"
        : rawCompFont;
    if (document.documentElement && document.documentElement.style) {
        document.documentElement.style.setProperty("--agy-composer-lyrics-size", compSize + "px");
        document.documentElement.style.setProperty("--agy-composer-lyrics-font", compFontVal);
    }
    const compLyEl = document.getElementById("agy-composer-lyrics");
    if (compLyEl && compLyEl.style) {
        compLyEl.style.fontSize = compSize + "px";
        compLyEl.style.fontFamily = compFontVal;
    }

    const offVal = $s("#fs-off-val");
    if (offVal) offVal.textContent = (offset > 0 ? "+" : "") + offset.toFixed(2) + (isRu() ? "с" : "s");
    const szVal = $s("#fs-size-val");
    if (szVal) szVal.textContent = size + "px";
    const alignBtn = $s("#fs-align-toggle");
    if (alignBtn) {
        _plSafeHtml(alignBtn, align === "left" ? ICONS.alignLeft : ICONS.alignCenter);
        setTip(alignBtn, align === "left"
            ? (isRu() ? "Выравнивание: по левому краю" : "Align: left")
            : (isRu() ? "Выравнивание: по центру" : "Align: center"));
    }
}
applyLyricsPrefs();

function dispatchLyricsPrefPatch(patch) {
    const EvCtor = typeof CustomEvent === "function" ? CustomEvent : window.CustomEvent;
    if (typeof EvCtor === "function") {
        window.dispatchEvent(new EvCtor("agy-extras-pref", { detail: patch }));
    }
}

if ($s("#fs-off-dec")) {
    $s("#fs-off-dec").addEventListener("click", (e) => {
        e.stopPropagation();
        const cur = Number(exState.lyricsOffsetSec) || 0;
        const next = Math.max(-5, Math.round((cur - 0.25) * 4) / 4);
        dispatchLyricsPrefPatch({ lyricsOffsetSec: next });
    });
}
if ($s("#fs-off-inc")) {
    $s("#fs-off-inc").addEventListener("click", (e) => {
        e.stopPropagation();
        const cur = Number(exState.lyricsOffsetSec) || 0;
        const next = Math.min(5, Math.round((cur + 0.25) * 4) / 4);
        dispatchLyricsPrefPatch({ lyricsOffsetSec: next });
    });
}
if ($s("#fs-off-val")) {
    $s("#fs-off-val").addEventListener("click", (e) => {
        e.stopPropagation();
        dispatchLyricsPrefPatch({ lyricsOffsetSec: 0 });
    });
}
if ($s("#fs-size-dec")) {
    $s("#fs-size-dec").addEventListener("click", (e) => {
        e.stopPropagation();
        const cur = Number(exState.lyricsFontSize) || 26;
        dispatchLyricsPrefPatch({ lyricsFontSize: Math.max(18, cur - 2) });
    });
}
if ($s("#fs-size-inc")) {
    $s("#fs-size-inc").addEventListener("click", (e) => {
        e.stopPropagation();
        const cur = Number(exState.lyricsFontSize) || 26;
        dispatchLyricsPrefPatch({ lyricsFontSize: Math.min(36, cur + 2) });
    });
}
if ($s("#fs-align-toggle")) {
    $s("#fs-align-toggle").addEventListener("click", (e) => {
        e.stopPropagation();
        dispatchLyricsPrefPatch({ lyricsAlign: exState.lyricsAlign === "left" ? "center" : "left" });
    });
}

function updateLyricsMask() {
    if (!lyricsBox) return;
    lyricsBox.classList.toggle("at-top", lyricsBox.scrollTop <= 6);
}
lyricsBox.addEventListener("scroll", updateLyricsMask, { passive: true });
lyricsBox.addEventListener("wheel", () => {
    mediaState.manualScrollUntil = Date.now() + 3500;
    if (mediaState.scrollAnimRaf) {
        cancelAnimationFrame(mediaState.scrollAnimRaf);
        mediaState.scrollAnimRaf = 0;
    }
}, { passive: true });

function animateLyricsScrollTo(targetTop, smooth = true) {
    if (!lyricsBox) return;
    if (mediaState.scrollAnimRaf) {
        cancelAnimationFrame(mediaState.scrollAnimRaf);
        mediaState.scrollAnimRaf = 0;
    }
    const reduced = document.documentElement?.getAttribute("data-agy-reduce-motion") === "1";
    if (!smooth || reduced || typeof requestAnimationFrame !== "function") {
        lyricsBox.scrollTop = targetTop;
        updateLyricsMask();
        return;
    }
    mediaState.scrollAnimTarget = targetTop;
    const step = () => {
        if (!lyricsBox || Date.now() < mediaState.manualScrollUntil) {
            mediaState.scrollAnimRaf = 0;
            return;
        }
        const cur = lyricsBox.scrollTop;
        const diff = mediaState.scrollAnimTarget - cur;
        if (Math.abs(diff) <= 0.75) {
            lyricsBox.scrollTop = mediaState.scrollAnimTarget;
            mediaState.scrollAnimRaf = 0;
            updateLyricsMask();
            return;
        }
        lyricsBox.scrollTop = cur + diff * 0.16;
        updateLyricsMask();
        mediaState.scrollAnimRaf = requestAnimationFrame(step);
    };
    mediaState.scrollAnimRaf = requestAnimationFrame(step);
}

function scrollLyricLineToFocus(lineEl, smooth = true) {
    if (!lyricsBox || !lineEl) return;
    const maxScroll = Math.max(0, lyricsBox.scrollHeight - lyricsBox.clientHeight);
    const focusOffset = Math.round(lyricsBox.clientHeight * 0.30);
    const targetTop = Math.max(0, Math.min(maxScroll, lineEl.offsetTop - focusOffset));
    animateLyricsScrollTo(targetTop, smooth);
}

const _uiRefs = {
    card: null,
    fsModal: null,
    cProg: null,
    cProgThumb: null,
    cPos: null,
    cDur: null,
    fsProg: null,
    fsProgThumb: null,
    fsPos: null,
    fsDur: null,
    cLyPrev: null,
    cLyCur: null,
    cLyNext: null,
};
const getUiRef = (key, sel) => _uiRefs[key] || (_uiRefs[key] = $s(sel));

function setProgBarTransform(fillEl, thumbWrapEl, pct) {
    const safePct = Math.max(0, Math.min(100, Number(pct) || 0));
    const ratioStr = "scaleX(" + Number((safePct / 100).toFixed(4)) + ")";
    if (fillEl && fillEl.style && fillEl.style.transform !== ratioStr) {
        fillEl.style.transform = ratioStr;
    }
    const thumbTf = "translate3d(" + safePct.toFixed(2) + "%, 0, 0)";
    if (thumbWrapEl && thumbWrapEl.style && thumbWrapEl.style.transform !== thumbTf) {
        thumbWrapEl.style.transform = thumbTf;
    }
}

function findNextTextLyric(fromIdx) {
    for (let i = Math.max(0, fromIdx + 1); i < mediaState.lyrics.length; i++) {
        if (mediaState.lyrics[i].type === "line") return mediaState.lyrics[i].txt;
    }
    return "";
}

function updateCardLyricsPreview(activeIdx) {
    const box = getUiRef("cLyPrev", "#c-lyrics-preview");
    const curEl = getUiRef("cLyCur", "#c-ly-cur");
    const nextEl = getUiRef("cLyNext", "#c-ly-next");
    if (!box || !curEl || !nextEl) return;
    const hasSynced = mediaState.lyricsMode === "synced" && mediaState.lyrics.length > 0 && Boolean(mediaState.data.title);
    const wasShown = box.classList.contains("show");
    box.classList.toggle("show", hasSynced);
    if (!hasSynced) return;
    const curItem = activeIdx >= 0 ? mediaState.lyrics[activeIdx] : mediaState.lyrics[0];
    const curTxt = curItem ? curItem.txt : "";
    const nextTxt = findNextTextLyric(activeIdx >= 0 ? activeIdx : 0);
    if (curEl.textContent !== curTxt) {
        curEl.textContent = curTxt;
        if (wasShown) triggerPlayerSwap(curEl);
    }
    if (nextEl.textContent !== nextTxt) {
        nextEl.textContent = nextTxt;
        if (wasShown && nextTxt) triggerPlayerSwap(nextEl);
    }
}

function updateProgressUi(forceInstantScroll = false) {
    const d = mediaState.data;
    const pos = getInterpolatedPos();
    const dur = Number(d.dur) || 0;
    const pct = dur > 0 ? Math.min(100, Math.max(0, (pos / dur) * 100)) : 0;

    const cardEl = getUiRef("card", "#player-card");
    const fsEl = getUiRef("fsModal", "#fs-modal");
    const cardOpen = Boolean(cardEl && cardEl.classList.contains("open"));
    const fsOpen = Boolean(fsEl && fsEl.classList.contains("open"));

    if (cardOpen || forceInstantScroll === true || forceInstantScroll === "card") {
        const posStr = fmt(pos);
        const durStr = fmt(dur);
        const cProg = getUiRef("cProg", "#c-prog");
        const cProgThumb = getUiRef("cProgThumb", "#c-prog-thumb-wrap");
        const cPos = getUiRef("cPos", "#c-pos");
        const cDur = getUiRef("cDur", "#c-dur");
        setProgBarTransform(cProg, cProgThumb, pct);
        if (cPos && cPos.textContent !== posStr) cPos.textContent = posStr;
        if (cDur && cDur.textContent !== durStr) cDur.textContent = durStr;
    }
    if (fsOpen || forceInstantScroll === true) {
        const posStr = fmt(pos);
        const durStr = fmt(dur);
        const fsProg = getUiRef("fsProg", "#fs-prog");
        const fsProgThumb = getUiRef("fsProgThumb", "#fs-prog-thumb-wrap");
        const fsPos = getUiRef("fsPos", "#fs-pos");
        const fsDur = getUiRef("fsDur", "#fs-dur");
        setProgBarTransform(fsProg, fsProgThumb, pct);
        if (fsPos && fsPos.textContent !== posStr) fsPos.textContent = posStr;
        if (fsDur && fsDur.textContent !== durStr) fsDur.textContent = durStr;
    }

    if (mediaState.lyricsMode === "synced" && mediaState.lyrics.length) {
        const adjPos = pos + 0.18 + (Number(exState.lyricsOffsetSec) || 0);
        let activeIdx = -1;
        for (let i = 0; i < mediaState.lyrics.length; i++) {
            if (mediaState.lyrics[i].sec <= adjPos) activeIdx = i;
            else break;
        }
        if (activeIdx !== mediaState.lastActiveIdx || forceInstantScroll) {
            mediaState.lastActiveIdx = activeIdx;
            if (fsOpen || forceInstantScroll === true) {
                const nodes = lyricsBox.querySelectorAll("[data-ly-idx]");
                let activeNode = null;
                nodes.forEach((n, idx) => {
                    const isAct = idx === activeIdx;
                    n.classList.toggle("active", isAct);
                    n.classList.toggle("past", activeIdx >= 0 && idx < activeIdx);
                    if (isAct) activeNode = n;
                });
                if (fsOpen && Date.now() > mediaState.manualScrollUntil) {
                    if (activeNode) {
                        scrollLyricLineToFocus(activeNode, !forceInstantScroll);
                    } else if (activeIdx < 0) {
                        animateLyricsScrollTo(0, !forceInstantScroll);
                    }
                }
            }
            updateCardLyricsPreview(activeIdx);
            const lyMode = getEffectiveLyricsBarMode();
            const sideSub = document.getElementById("agy-side-pl-sub");
            if (sideSub) {
                if (lyMode === "player" && activeIdx >= 0 && d.status === "Playing") {
                    const txt = mediaState.lyrics[activeIdx].txt;
                    const hadLyric = sideSub.classList.contains("is-lyric");
                    if (sideSub.textContent !== txt) {
                        sideSub.textContent = txt;
                        if (hadLyric || txt) triggerPlayerSwap(sideSub);
                    }
                    sideSub.classList.add("is-lyric");
                } else {
                    const baseSub = d.artist || d.appName || "";
                    const hadLyric = sideSub.classList.contains("is-lyric");
                    if (sideSub.textContent !== baseSub) {
                        sideSub.textContent = baseSub;
                        if (hadLyric && baseSub) triggerPlayerSwap(sideSub);
                    }
                    sideSub.classList.remove("is-lyric");
                }
            }
            if (lyMode === "composer") {
                mountAndSyncComposerLyrics();
            }
        }
    } else {
        updateCardLyricsPreview(-1);
        const sideSub = document.getElementById("agy-side-pl-sub");
        if (sideSub) {
            sideSub.classList.remove("is-lyric");
            const baseSub = d.title ? (d.artist || d.appName || "") : "";
            if (sideSub.textContent !== baseSub) sideSub.textContent = baseSub;
        }
        if (getEffectiveLyricsBarMode() === "composer") mountAndSyncComposerLyrics();
    }
}

function setCoverImg(el, url) {
    if (!el) return;
    if (url) {
        if (el.src !== url) el.src = url;
        el.style.display = "block";
    } else {
        el.removeAttribute("src");
        el.style.display = "none";
    }
}

function seekTo(sec) {
    const d = mediaState.data;
    if (!d || !d.dur || !d.canSeek) return;
    const clamped = Math.max(0, Math.min(d.dur, sec));
    mediaState.anchorPos = clamped;
    mediaState.anchorTs = performance.now();
    mediaState.seekLockUntil = Date.now() + SEEK_LOCK_MS;
    updateProgressUi(true);
    apiFetch("/media/seek", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sec: clamped }),
    }).catch(() => {});
}

function bindSeekBar(wrapSel, barSel, tipSel) {
    const w = $s(wrapSel), bar = $s(barSel), tip = $s(tipSel);
    if (!w || !bar || !tip) return;
    const calcSec = (clientX) => {
        const rect = bar.getBoundingClientRect();
        const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
        return { ratio, sec: ratio * (Number(mediaState.data.dur) || 0) };
    };
    w.addEventListener("mousemove", (e) => {
        if (!mediaState.data.dur || !mediaState.data.canSeek) { tip.style.display = "none"; return; }
        const { ratio, sec } = calcSec(e.clientX);
        tip.style.display = "block";
        tip.style.left = (ratio * 100).toFixed(1) + "%";
        tip.textContent = fmt(sec);
    });
    w.addEventListener("mouseleave", () => { if (!mediaState.draggingSeek) tip.style.display = "none"; });
    w.addEventListener("mousedown", (e) => {
        if (!mediaState.data.dur || !mediaState.data.canSeek) return;
        e.preventDefault(); e.stopPropagation();
        mediaState.draggingSeek = true;
        w.classList.add("dragging");
        const update = (ev) => {
            const { ratio, sec } = calcSec(ev.clientX);
            mediaState.dragSec = sec;
            tip.style.display = "block";
            tip.style.left = (ratio * 100).toFixed(1) + "%";
            tip.textContent = fmt(sec);
            updateProgressUi();
        };
        update(e);
        const onMove = (ev) => update(ev);
        const cleanupSeek = () => {
            window.removeEventListener("mousemove", onMove);
            window.removeEventListener("mouseup", onUp);
            window.removeEventListener("blur", onBlur);
            w.classList.remove("dragging");
            tip.style.display = "none";
            mediaState.draggingSeek = false;
        };
        const onBlur = () => {
            cleanupSeek();
            if (isHoverOpenMode() && !$s("#player-card").matches?.(":hover")) {
                scheduleCardHoverClose(200);
            }
        };
        const onUp = (ev) => {
            cleanupSeek();
            const { sec } = calcSec(ev.clientX);
            seekTo(sec);
            if (isHoverOpenMode() && !$s("#player-card").matches?.(":hover")) {
                scheduleCardHoverClose(200);
            }
        };
        window.addEventListener("mousemove", onMove);
        window.addEventListener("mouseup", onUp);
        window.addEventListener("blur", onBlur);
    });
}
bindSeekBar("#c-seek-wrap", "#c-prog-bar", "#c-seek-tip");
bindSeekBar("#fs-seek-wrap", "#fs-prog-bar", "#fs-seek-tip");

function loadTrackLyrics(d) {
    _plSafeHtml(lyricsBox, '<div class="lyric-empty">' + (isRu() ? "Поиск текста..." : "Searching lyrics...") + "</div>");
    lyricsBox.scrollTop = 0;
    updateLyricsMask();
    updateCardLyricsPreview(-1);
    const qs = "artist=" + encodeURIComponent(d.artist || "") + "&title=" + encodeURIComponent(d.title || "") + "&duration=" + encodeURIComponent(Math.round(d.dur || 0));
    apiFetch("/media/lyrics?" + qs)
        .then((r) => r.json())
        .then((ly) => {
            if ((d.artist || "") + "||" + (d.title || "") !== mediaState.trackKey) return;
            mediaState.lyrics = [];
            mediaState.lastActiveIdx = -2;
            if (ly && ly.synced) {
                const parsed = parseLrc(ly.synced);
                const displayList = buildLyricsDisplayList(parsed);
                if (displayList.length) {
                    mediaState.lyrics = displayList;
                    mediaState.lyricsMode = "synced";
                    _plSafeHtml(lyricsBox, "");
                    displayList.forEach((item, idx) => {
                        const el = document.createElement("div");
                        el.setAttribute("data-ly-idx", String(idx));
                        if (item.type === "break") {
                            el.className = "lyric-break";
                            _plSafeHtml(el, "<span></span><span></span><span></span>");
                        } else {
                            el.className = "lyric-line synced";
                            el.textContent = item.txt;
                            el.onclick = () => { mediaState.manualScrollUntil = 0; seekTo(item.sec); };
                        }
                        lyricsBox.appendChild(el);
                    });
                    lyricsBox.scrollTop = 0;
                    updateProgressUi(true);
                    syncMediaTimers();
                    return;
                }
            }
            if (ly && ly.plain) {
                mediaState.lyricsMode = "plain";
                _plSafeHtml(lyricsBox, ly.plain.split(/\r?\n/).map((l) => l.trim() ? '<div class="lyric-plain">' + esc(l) + "</div>" : '<div style="height:10px;"></div>').join(""));
                lyricsBox.scrollTop = 0;
                updateLyricsMask();
                updateCardLyricsPreview(-1);
                return;
            }
            mediaState.lyricsMode = "none";
            _plSafeHtml(lyricsBox, '<div class="lyric-empty"><span>' + (isRu() ? "Текст песни не найден" : "Lyrics not found") + '</span><button type="button" class="retry-btn" id="ly-retry">' + ICONS.refresh + "<span>" + (isRu() ? "Повторить" : "Retry") + "</span></button></div>");
            lyricsBox.scrollTop = 0;
            updateLyricsMask();
            updateCardLyricsPreview(-1);
            const rb = lyricsBox.querySelector("#ly-retry");
            if (rb) rb.onclick = () => loadTrackLyrics(d);
        })
        .catch(() => {});
}

function applyIncomingMediaStatus(d) {
    if (!d || !d.title) {
        mediaState.data = {};
        mediaState.trackKey = "";
        mediaState.coverUrl = "";
        mediaState.lyrics = [];
        mediaState.lyricsMode = "none";
        mediaState.lastActiveIdx = -2;
        syncEqVisualState(false);
        _plSafeHtml($s("#p-play"), ICONS.play);
        _plSafeHtml($s("#fs-play"), ICONS.play);
        $s("#c-title").textContent = isRu() ? "Нет активного трека" : "Nothing playing";
        $s("#c-artist").textContent = "—";
        $s("#fs-title").textContent = "—";
        $s("#fs-artist").textContent = "—";
        $s("#fs-app").textContent = "";
        setCoverImg($s("#c-cover"), "");
        setCoverImg($s("#fs-cover"), "");
        $s("#fs-bg").style.backgroundImage = "none";
        setProgBarTransform(getUiRef("cProg", "#c-prog"), getUiRef("cProgThumb", "#c-prog-thumb-wrap"), 0);
        setProgBarTransform(getUiRef("fsProg", "#fs-prog"), getUiRef("fsProgThumb", "#fs-prog-thumb-wrap"), 0);
        $s("#c-pos").textContent = "0:00";
        $s("#c-dur").textContent = "0:00";
        updateCardLyricsPreview(-1);
        updateSidebarPlayerUi();
        mountAndSyncComposerLyrics();
        syncMediaTimers();
        return;
    }

    const prevTk = mediaState.trackKey;
    const prevStatus = mediaState.data.status;
    const tk = (d.artist || "") + "||" + d.title;
    const trackChanged = Boolean(prevTk && tk && tk !== prevTk);
    const playing = d.status === "Playing";
    const incomingPos = Number(d.pos) || 0;
    const sameTrackAndPlaying = tk === prevTk && prevStatus === "Playing" && playing;
    const seekLocked = Date.now() < mediaState.seekLockUntil;

    if (!mediaState.draggingSeek && shouldSnapProgressAnchor(incomingPos, getInterpolatedPos(), sameTrackAndPlaying, seekLocked)) {
        mediaState.anchorPos = incomingPos;
        mediaState.anchorTs = performance.now();
    }
    mediaState.data = d;

    if (!mediaState.draggingVol && Date.now() > mediaState.volLockUntil && Number.isFinite(Number(d.volume))) {
        updateVolumeUi(d.volume, !!d.muted);
    }

    syncEqVisualState(playing);
    const playBtnP = $s("#p-play");
    const fsPlayBtn = $s("#fs-play");
    const wantPlayKey = playing ? "pause" : "play";
    if (playBtnP && playBtnP.dataset?.agyIcon !== wantPlayKey) {
        if (playBtnP.dataset) playBtnP.dataset.agyIcon = wantPlayKey;
        _plSafeHtml(playBtnP, playing ? ICONS.pause : ICONS.play);
    }
    if (fsPlayBtn && fsPlayBtn.dataset?.agyIcon !== wantPlayKey) {
        if (fsPlayBtn.dataset) fsPlayBtn.dataset.agyIcon = wantPlayKey;
        _plSafeHtml(fsPlayBtn, playing ? ICONS.pause : ICONS.play);
    }

    const wantCardTitle = d.title;
    const wantCardArtist = d.artist || (isRu() ? "Неизвестный исполнитель" : "Unknown artist");
    const wantFsArtist = d.artist || "";
    const wantFsApp = d.appName || "";
    const cTitleEl = $s("#c-title");
    const cArtistEl = $s("#c-artist");
    const fsTitleEl = $s("#fs-title");
    const fsArtistEl = $s("#fs-artist");
    const fsAppEl = $s("#fs-app");
    if (cTitleEl && cTitleEl.textContent !== wantCardTitle) {
        cTitleEl.textContent = wantCardTitle;
        if (trackChanged) triggerPlayerSwap(cTitleEl);
    }
    if (cArtistEl && cArtistEl.textContent !== wantCardArtist) {
        cArtistEl.textContent = wantCardArtist;
        if (trackChanged) triggerPlayerSwap(cArtistEl);
    }
    if (fsTitleEl && fsTitleEl.textContent !== wantCardTitle) {
        fsTitleEl.textContent = wantCardTitle;
        if (trackChanged) triggerPlayerSwap(fsTitleEl);
    }
    if (fsArtistEl && fsArtistEl.textContent !== wantFsArtist) {
        fsArtistEl.textContent = wantFsArtist;
        if (trackChanged) triggerPlayerSwap(fsArtistEl);
    }
    if (fsAppEl && fsAppEl.textContent !== wantFsApp) fsAppEl.textContent = wantFsApp;

    $s("#c-seek-wrap").classList.toggle("disabled", !d.canSeek);
    $s("#fs-seek-wrap").classList.toggle("disabled", !d.canSeek);

    const prevCoverUrl = mediaState.coverUrl;
    const nextCoverUrl = d.coverKey
        ? withToken(BASE_URL + "/media/cover?key=" + encodeURIComponent(d.coverKey) + "&rev=" + encodeURIComponent(d.coverRev || "lo"))
        : "";
    if (nextCoverUrl !== prevCoverUrl) {
        mediaState.coverUrl = nextCoverUrl;
        setCoverImg($s("#c-cover"), nextCoverUrl);
        setCoverImg($s("#fs-cover"), nextCoverUrl);
        $s("#fs-bg").style.backgroundImage = nextCoverUrl ? 'url("' + nextCoverUrl + '")' : "none";
        if (prevTk && nextCoverUrl) {
            triggerPlayerSwap($s("#c-cover-box"));
            triggerPlayerSwap($s("#fs-cover-box"));
        }
    }

    if (tk !== prevTk) {
        mediaState.trackKey = tk;
        mediaState.lyrics = [];
        mediaState.lyricsMode = "none";
        mediaState.lastActiveIdx = -2;
        loadTrackLyrics(d);
    }
    updateSidebarPlayerUi({ swapTrack: trackChanged });
    updateProgressUi();
    mountAndSyncComposerLyrics();
    syncMediaTimers();
    if (typeof syncAudioReactiveState === "function") syncAudioReactiveState();
}

let mediaReqSeq = 0;
function refreshMedia(force = false) {
    if (!exState.showPlayer || !isTabVisible || document.visibilityState === "hidden") return;
    const reqSeq = ++mediaReqSeq;
    apiFetch("/media/rich" + (force ? "?force=1" : ""))
        .then((r) => r.json())
        .then((d) => {
            if (reqSeq !== mediaReqSeq) return;
            applyIncomingMediaStatus(d);
        })
        .catch(() => {});
}

function onMediaSseEvent(data) {
    if (!exState.showPlayer) return;
    if (!isTabVisible || document.hidden || document.visibilityState === "hidden") {
        // Lightweight cache without DOM work while tab is hidden
        if (data && data.title) {
            mediaState.data = data;
            mediaState.anchorPos = Number(data.pos) || 0;
            mediaState.anchorTs = performance.now();
        }
        return;
    }
    applyIncomingMediaStatus(data);
}

// ===== Card State Machine (Click vs Hover + TabBar/Sidebar Anchoring) =====
let cardPinned = false;
let cardHoverOpen = false;
let hoverOpenTimer = null;
let hoverCloseTimer = null;

const playerCardEl = $s("#player-card");

function notifyCardStateToShell(open) {
    apiFetch("/media/ui", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "card-state", source: "widget", open: Boolean(open) }),
    }).catch(() => {});
}

function clearCardTimers() {
    clearTimeout(hoverOpenTimer); hoverOpenTimer = null;
    clearTimeout(hoverCloseTimer); hoverCloseTimer = null;
}

function positionPlayerCard(source, anchorOpts = null) {
    if (!playerCardEl) return;
    mediaState.lastCardSource = source === "sidebar" ? "sidebar" : "tabbar";
    playerCardEl.classList.toggle("from-sidebar", mediaState.lastCardSource === "sidebar");

    if (mediaState.lastCardSource === "sidebar") {
        const el = (anchorOpts && anchorOpts.getBoundingClientRect) ? anchorOpts : document.getElementById("agy-sidebar-player");
        const rect = el && typeof el.getBoundingClientRect === "function"
            ? el.getBoundingClientRect()
            : { right: 240, bottom: window.innerHeight - 80, top: window.innerHeight - 124 };
        const leftPx = Math.max(8, Math.min(window.innerWidth - 324, Math.round(rect.right + 10)));
        const bottomPx = Math.max(10, Math.min(window.innerHeight - 260, Math.round(window.innerHeight - rect.bottom)));
        playerCardEl.style.top = "auto";
        playerCardEl.style.right = "auto";
        playerCardEl.style.left = leftPx + "px";
        playerCardEl.style.bottom = bottomPx + "px";
    } else {
        const rawRight = (anchorOpts && Number.isFinite(Number(anchorOpts.anchorRightPx)))
            ? Number(anchorOpts.anchorRightPx)
            : mediaState.lastAnchorRightPx;
        const clampedRight = Math.max(8, Math.min(Math.max(8, window.innerWidth - 324), Math.round(rawRight)));
        mediaState.lastAnchorRightPx = clampedRight;
        playerCardEl.style.left = "auto";
        playerCardEl.style.bottom = "auto";
        playerCardEl.style.top = "6px";
        playerCardEl.style.right = clampedRight + "px";
    }
}

function syncPlayerAriaExpanded() {
    const sideInfo = document.getElementById("agy-side-pl-info");
    if (sideInfo) {
        sideInfo.setAttribute("aria-expanded", playerCardEl.classList.contains("open") ? "true" : "false");
    }
    const sideEl = document.getElementById("agy-sidebar-player");
    if (sideEl) {
        sideEl.classList.toggle("card-open", playerCardEl.classList.contains("open"));
    }
}

function openPlayerCard(asPinned, source = "tabbar", anchorOpts = null) {
    positionPlayerCard(source, anchorOpts);
    const allowPin = Boolean(asPinned) && !isHoverOpenMode();
    if (allowPin) {
        cardPinned = true;
        cardHoverOpen = false;
    } else {
        cardHoverOpen = true;
        cardPinned = false;
    }
    const wasOpen = playerCardEl.classList.contains("open");
    if (!wasOpen) {
        setPlClassStateWithClosing(playerCardEl, true, "open", "closing", 155);
        updateProgressUi("card");
        syncMediaTimers();
        notifyCardStateToShell(true);
    }
    syncPlayerAriaExpanded();
}

function closePlayerCard(forceAll) {
    clearCardTimers();
    setVolPopOpen(false);
    if (forceAll || isHoverOpenMode()) {
        cardPinned = false;
        cardHoverOpen = false;
    } else {
        cardHoverOpen = false;
        if (cardPinned) return;
    }
    const wasOpen = playerCardEl.classList.contains("open");
    setPlClassStateWithClosing(playerCardEl, false, "open", "closing", 155);
    syncPlayerAriaExpanded();
    if (wasOpen) notifyCardStateToShell(false);
    syncMediaTimers();
}

function togglePlayerCardAtSidebar(sideEl) {
    if (isHoverOpenMode()) return;
    clearCardTimers();
    if (cardPinned || playerCardEl.classList.contains("open")) {
        closePlayerCard(true);
    } else {
        openPlayerCard(true, "sidebar", sideEl);
    }
}

function syncCardModeOnPrefChange() {
    clearCardTimers();
    if (isHoverOpenMode()) {
        if (cardPinned) {
            cardPinned = false;
            const hovered = Boolean(playerCardEl.matches && playerCardEl.matches(":hover"));
            if (hovered && playerCardEl.classList.contains("open")) {
                cardHoverOpen = true;
            } else {
                closePlayerCard(true);
            }
        }
    } else if (cardHoverOpen && !cardPinned) {
        closePlayerCard(true);
    }
}

function scheduleCardHoverOpen(source = "tabbar", anchorOpts = null) {
    if (!isHoverOpenMode() || $s("#fs-modal").classList.contains("open")) return;
    clearTimeout(hoverCloseTimer); hoverCloseTimer = null;
    if (playerCardEl.classList.contains("open")) {
        positionPlayerCard(source, anchorOpts);
        cardHoverOpen = true;
        cardPinned = false;
        return;
    }
    clearTimeout(hoverOpenTimer);
    hoverOpenTimer = setTimeout(() => {
        hoverOpenTimer = null;
        if (!isHoverOpenMode() || $s("#fs-modal").classList.contains("open")) return;
        openPlayerCard(false, source, anchorOpts);
    }, 120);
}

function scheduleCardHoverClose(delayMs = 220) {
    clearTimeout(hoverOpenTimer); hoverOpenTimer = null;
    if (!isHoverOpenMode() && cardPinned) return;
    if (!cardHoverOpen && !playerCardEl.classList.contains("open")) return;
    clearTimeout(hoverCloseTimer);
    hoverCloseTimer = setTimeout(() => {
        hoverCloseTimer = null;
        if ((!isHoverOpenMode() && cardPinned) || mediaState.draggingSeek || mediaState.draggingVol) return;
        if (playerCardEl.matches && playerCardEl.matches(":hover")) return;
        closePlayerCard(isHoverOpenMode());
    }, delayMs);
}

function openFullscreenKaraoke() {
    closePlayerCard(true);
    setTbVolPopOpen(false);
    setFsVolPopOpen(false);
    setPlClassStateWithClosing($s("#fs-modal"), true, "open", "closing", 175);
    mediaState.manualScrollUntil = 0;
    mediaState.lastActiveIdx = -2;
    applyLyricsPrefs();
    syncMediaTimers();
    requestAnimationFrame(() => updateProgressUi(true));
}

function closeFullscreenKaraoke() {
    setFsVolPopOpen(false);
    setPlClassStateWithClosing($s("#fs-modal"), false, "open", "closing", 175);
    if (mediaState.scrollAnimRaf) {
        cancelAnimationFrame(mediaState.scrollAnimRaf);
        mediaState.scrollAnimRaf = 0;
    }
    syncMediaTimers();
}

function positionTbVolPop(msg) {
    const pop = $s("#tb-vol-pop");
    if (!pop) return;
    const vw = Math.max(120, Number(window.innerWidth) || 1280);
    const srcW = Number(msg && msg.viewportWidth) > 0 ? Number(msg.viewportWidth) : vw;
    const scale = vw / srcW;
    const rawCx = Number.isFinite(Number(msg && msg.anchorCenterX))
        ? Number(msg.anchorCenterX) * scale
        : (vw - (Number(msg && msg.anchorRightPx) || 170) * scale);
    const popW = 34;
    const left = Math.max(8, Math.min(vw - popW - 8, Math.round(rawCx - popW / 2)));
    pop.style.left = left + "px";
    pop.style.top = "4px";
}

function onMediaUiSseEvent(msg) {
    if (!msg || typeof msg !== "object" || msg.source === "widget") return;
    if (!isTabVisible || document.hidden || document.visibilityState === "hidden") return;
    if (!exState.showPlayer) return;
    const act = msg.action;
    if (act === "toggle-card") {
        if (isHoverOpenMode()) return;
        clearCardTimers();
        if (playerCardEl.classList.contains("open")) closePlayerCard(true);
        else openPlayerCard(true, msg.source || "tabbar", msg);
    } else if (act === "open-card") {
        openPlayerCard(!isHoverOpenMode(), msg.source || "tabbar", msg);
    } else if (act === "close-card") {
        closePlayerCard(true);
    } else if (act === "open-fullscreen") {
        openFullscreenKaraoke();
    } else if (act === "hover-enter") {
        if (isHoverOpenMode()) scheduleCardHoverOpen(msg.source || "tabbar", msg);
    } else if (act === "hover-leave") {
        if (isHoverOpenMode()) scheduleCardHoverClose(240);
    } else if (act === "vol-hover-enter") {
        if ($s("#fs-modal").classList.contains("open") || resolveEffectivePlayerPlacement() !== "tabbar") return;
        clearVolCloseTimer("tabbar");
        positionTbVolPop(msg);
        setTbVolPopOpen(true);
    } else if (act === "vol-hover-leave") {
        if (!mediaState.draggingVol) scheduleVolPopClose("tabbar", "#tb-vol-pop", setTbVolPopOpen, 280);
    }
}

playerCardEl.addEventListener("mouseenter", () => {
    if (!isHoverOpenMode()) return;
    clearTimeout(hoverCloseTimer); hoverCloseTimer = null;
});
playerCardEl.addEventListener("mouseleave", () => {
    if (isHoverOpenMode()) scheduleCardHoverClose(220);
});
playerCardEl.addEventListener("mousedown", (e) => {
    const volPop = $s("#c-vol-pop");
    const volAnchor = $s("#c-vol-anchor");
    if (volPop && volPop.classList.contains("open") && volAnchor) {
        const p = e.composedPath ? e.composedPath() : [];
        if (!p.includes(volAnchor)) setVolPopOpen(false);
    }
});

$s("#c-expand").addEventListener("click", (e) => { e.stopPropagation(); openFullscreenKaraoke(); });
$s("#c-cover-box").addEventListener("click", (e) => { e.stopPropagation(); openFullscreenKaraoke(); });
$s("#c-lyrics-preview").addEventListener("click", (e) => { e.stopPropagation(); openFullscreenKaraoke(); });
$s("#fs-close").addEventListener("click", () => {
    closeFullscreenKaraoke();
});

window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
        const fsVolPop = $s("#fs-vol-pop");
        if (fsVolPop && fsVolPop.classList.contains("open")) {
            setFsVolPopOpen(false);
            return;
        }
        const tbVolPop = $s("#tb-vol-pop");
        if (tbVolPop && tbVolPop.classList.contains("open")) {
            setTbVolPopOpen(false);
            return;
        }
        if ($s("#fs-modal").classList.contains("open")) {
            closeFullscreenKaraoke();
            return;
        }
        const volPop = $s("#c-vol-pop");
        if (volPop && volPop.classList.contains("open")) {
            setVolPopOpen(false);
            return;
        }
        if (playerCardEl.classList.contains("open")) closePlayerCard(true);
        if ($s("#switch-overlay").classList.contains("show")) hideSwitchOverlay();
    }
});
document.addEventListener("mousedown", (e) => {
    const p = e.composedPath ? e.composedPath() : [];
    const tbVolPop = $s("#tb-vol-pop");
    if (tbVolPop && tbVolPop.classList.contains("open") && !p.includes(tbVolPop)) {
        setTbVolPopOpen(false);
    }
    const fsVolPop = $s("#fs-vol-pop");
    const fsVolAnchor = $s("#fs-vol-anchor");
    if (fsVolPop && fsVolPop.classList.contains("open") && fsVolAnchor && !p.includes(fsVolAnchor)) {
        setFsVolPopOpen(false);
    }
    const sideEl = document.getElementById("agy-sidebar-player");
    if (!p.includes(playerCardEl) && (!sideEl || !p.includes(sideEl))) {
        closePlayerCard(true);
    } else {
        const volPop = $s("#c-vol-pop");
        const volAnchor = $s("#c-vol-anchor");
        if (volPop && volPop.classList.contains("open") && volAnchor && !p.includes(volAnchor)) {
            setVolPopOpen(false);
        }
    }
});

function sendMediaCmd(cmd) {
    apiFetch("/media/" + cmd, { method: "POST" }).catch(() => {});
}
$s("#p-prev").onclick = $s("#fs-prev").onclick = () => sendMediaCmd("prev");
$s("#p-play").onclick = $s("#fs-play").onclick = () => sendMediaCmd("playpause");
$s("#p-next").onclick = $s("#fs-next").onclick = () => sendMediaCmd("next");

function refreshPlayerLabels() {
    const ru = isRu();
    setTip($s("#c-expand"), ru ? "Караоке на весь экран" : "Fullscreen karaoke");
    setTip($s("#c-cover-box"), ru ? "Караоке на весь экран" : "Fullscreen karaoke");
    setTip($s("#c-lyrics-preview"), ru ? "Открыть караоке на весь экран" : "Open fullscreen karaoke");
    setTip($s("#p-prev"), ru ? "Предыдущий трек" : "Previous track");
    setTip($s("#p-play"), ru ? "Воспроизвести / Пауза" : "Play / Pause");
    setTip($s("#p-next"), ru ? "Следующий трек" : "Next track");
    setTip($s("#fs-prev"), ru ? "Предыдущий трек" : "Previous track");
    setTip($s("#fs-play"), ru ? "Воспроизвести / Пауза" : "Play / Pause");
    setTip($s("#fs-next"), ru ? "Следующий трек" : "Next track");
    setTip($s("#fs-off-dec"), ru ? "Сдвиг -0.25с" : "Offset -0.25s");
    setTip($s("#fs-off-val"), ru ? "Сбросить сдвиг" : "Reset offset");
    setTip($s("#fs-off-inc"), ru ? "Сдвиг +0.25с" : "Offset +0.25s");
    setTip($s("#fs-size-dec"), ru ? "Уменьшить шрифт" : "Decrease font size");
    setTip($s("#fs-size-inc"), ru ? "Увеличить шрифт" : "Increase font size");
    setTip(document.getElementById("agy-composer-lyrics"), ru ? "Открыть караоке на весь экран" : "Open fullscreen karaoke");
    if (!mediaState.data.title) {
        const ct = $s("#c-title");
        if (ct) ct.textContent = ru ? "Нет активного трека" : "Nothing playing";
    }
    updateVolumeUi(mediaState.volume, mediaState.muted);
    applyLyricsPrefs();
    updateSidebarPlayerUi();
}

// ===== 60fps rAF Loop (Zero Background Polling; Driven by SSE + Active Visibility) =====
let progressRafId = 0;
let lastProgressFrameMs = 0;

function stopProgressRaf() {
    if (progressRafId) {
        cancelAnimationFrame(progressRafId);
        progressRafId = 0;
    }
}

function needLiveProgressAnimation() {
    if (!exState.showPlayer || !isTabVisible || document.hidden || document.visibilityState === "hidden") return false;
    if (typeof isHostWindowFocused === "function" && !isHostWindowFocused()) return false;
    if (!mediaState.data || mediaState.data.status !== "Playing") return false;
    const cardOpen = Boolean(playerCardEl && playerCardEl.classList.contains("open"));
    const fsOpen = Boolean(getUiRef("fsModal", "#fs-modal")?.classList?.contains("open"));
    const lyMode = getEffectiveLyricsBarMode();
    const hasSynced = mediaState.lyricsMode === "synced" && mediaState.lyrics.length > 0;
    const needComposerLy = lyMode === "composer" && hasSynced;
    const needSidebarLy = lyMode === "player" && hasSynced && resolveEffectivePlayerPlacement() === "sidebar";
    return cardOpen || fsOpen || needComposerLy || needSidebarLy;
}

function runProgressRaf(ts) {
    if (!needLiveProgressAnimation()) {
        progressRafId = 0;
        return;
    }
    if (!lastProgressFrameMs || (ts - lastProgressFrameMs) >= 32) {
        lastProgressFrameMs = ts;
        updateProgressUi(false);
    }
    progressRafId = requestAnimationFrame(runProgressRaf);
}

function syncMediaTimers() {
    if (needLiveProgressAnimation()) {
        if (!progressRafId && typeof requestAnimationFrame === "function") {
            lastProgressFrameMs = 0;
            progressRafId = requestAnimationFrame(runProgressRaf);
        }
    } else {
        stopProgressRaf();
    }
}

function drawSpectrumBarsCanvas(canvas, bands, isPlaying) {
    if (!canvas) return;
    const specOn = Boolean(exState.showPlayer && exState.audioSpectrumEnabled !== false && isPlaying && Array.isArray(bands) && bands.length > 0 && document.documentElement?.getAttribute("data-agy-reduce-motion") !== "1");
    canvas.classList.toggle("active", specOn);
    if (!specOn) return;
    let ctx = null;
    try { ctx = canvas.getContext("2d"); } catch { ctx = null; }
    if (!ctx) return;
    const w = Number(canvas.width) || 280;
    const h = Number(canvas.height) || 24;
    ctx.clearRect(0, 0, w, h);
    const rootStyle = document.documentElement?.style;
    const accRgb = (rootStyle && typeof rootStyle.getPropertyValue === "function" && rootStyle.getPropertyValue("--agy-accent-rgb").trim()) || "96, 165, 250";
    const barCount = Math.min(36, Math.max(16, bands.length));
    const gap = 2;
    const bw = Math.max(2, (w - gap * (barCount - 1)) / barCount);
    for (let i = 0; i < barCount; i++) {
        const pos = barCount > 1 && bands.length > 1 ? (i / (barCount - 1)) * (bands.length - 1) : 0;
        const idx0 = Math.floor(pos);
        const idx1 = Math.min(bands.length - 1, idx0 + 1);
        const frac = pos - idx0;
        const interp = (Number(bands[idx0]) || 0) * (1 - frac) + (Number(bands[idx1]) || 0) * frac;
        const val = Math.max(0.08, Math.min(1, interp));
        const bh = Math.max(2, Math.round(val * (h - 2)));
        const x = i * (bw + gap);
        const y = h - bh;
        ctx.fillStyle = "rgba(" + accRgb + "," + (0.38 + val * 0.54).toFixed(2) + ")";
        if (typeof ctx.fillRect === "function") {
            ctx.fillRect(x, y, bw, bh);
        }
    }
}

window.addEventListener("agy-audio-energy", (e) => {
    const det = e && e.detail ? e.detail : {};
    const playing = Boolean(mediaState?.data?.status === "Playing" && det.active);
    const cardOpen = Boolean(playerCardEl && playerCardEl.classList.contains("open"));
    const fsOpen = Boolean(getUiRef("fsModal", "#fs-modal")?.classList?.contains("open"));
    const cSpec = $s("#c-spectrum");
    const fSpec = $s("#fs-spectrum");
    if (cSpec) drawSpectrumBarsCanvas(cSpec, det.bands, playing && cardOpen);
    if (fSpec) drawSpectrumBarsCanvas(fSpec, det.bands, playing && fsOpen);
    if (playerCardEl) {
        const pulseOn = Boolean(exState.showPlayer && exState.audioBorderPulseEnabled !== false && playing && Number(det.bass) > 0.01 && document.documentElement?.getAttribute("data-agy-reduce-motion") !== "1");
        if (pulseOn) {
            const cappedAlpha = Math.min(0.45, Math.max(0.10, 0.12 + Number(det.bass) * 0.28)).toFixed(3);
            playerCardEl.setAttribute("data-agy-audio-pulse", "1");
            playerCardEl.style.setProperty("--agy-audio-border-alpha", cappedAlpha);
            playerCardEl.style.setProperty("--agy-audio-bass", Math.min(1, Math.max(0, Number(det.bass) || 0)).toFixed(3));
        } else {
            playerCardEl.removeAttribute("data-agy-audio-pulse");
        }
    }
});

document.addEventListener("visibilitychange", () => {
    syncMediaTimers();
    if (typeof syncAudioReactiveState === "function") syncAudioReactiveState();
    if (!document.hidden && isTabVisible && exState.showPlayer) {
        refreshMedia(false);
    }
});
window.addEventListener("agy-tab-visibility", (e) => {
    if (!e?.detail?.visible) {
        setTbVolPopOpen(false);
        setFsVolPopOpen(false);
    }
});
window.addEventListener("agy-host-focus", () => {
    syncMediaTimers();
});
window.addEventListener("pagehide", () => {
    stopProgressRaf();
    if (mediaState.scrollAnimRaf) {
        cancelAnimationFrame(mediaState.scrollAnimRaf);
        mediaState.scrollAnimRaf = 0;
    }
    clearCardTimers();
    clearVolCloseTimer("card");
    clearVolCloseTimer("fs");
    clearVolCloseTimer("tabbar");
    clearTimeout(volDebounce);
    clearAllPlayerMotionTimers();
});

window.__agyPlayerApi = {
    getState: () => ({
        placement: resolveEffectivePlayerPlacement(),
        lyricsBarMode: getEffectiveLyricsBarMode(),
        trackKey: mediaState.trackKey,
        anchorPos: mediaState.anchorPos,
        volume: mediaState.volume,
        muted: mediaState.muted,
        cardOpen: Boolean(playerCardEl && playerCardEl.classList.contains("open")),
        volPopOpen: Boolean($s("#c-vol-pop") && $s("#c-vol-pop").classList.contains("open")),
        fsVolPopOpen: Boolean($s("#fs-vol-pop") && $s("#fs-vol-pop").classList.contains("open")),
        tbVolPopOpen: Boolean($s("#tb-vol-pop") && $s("#tb-vol-pop").classList.contains("open")),
        fsOpen: Boolean($s("#fs-modal") && $s("#fs-modal").classList.contains("open")),
        lyricsCount: mediaState.lyrics.length,
        lastActiveIdx: mediaState.lastActiveIdx,
        rafActive: Boolean(progressRafId),
    }),
    resolveEffectivePlayerPlacement,
    shouldSnapProgressAnchor,
    parseLrc,
    buildLyricsDisplayList,
    applyIncomingMediaStatus,
    onMediaUiSseEvent,
    syncPlayerPlacement,
    mountAndSyncComposerLyrics,
    updateProgressUi,
    setVolPopOpen,
    setFsVolPopOpen,
    setTbVolPopOpen,
    seekTo,
    pushMediaVolume,
};

const INITIAL_BOOT_MEDIA = (__exBoot && __exBoot.initialMedia && typeof __exBoot.initialMedia === "object")
    ? __exBoot.initialMedia
    : null;
if (INITIAL_BOOT_MEDIA && (INITIAL_BOOT_MEDIA.title || INITIAL_BOOT_MEDIA.status || Number.isFinite(Number(INITIAL_BOOT_MEDIA.volume)))) {
    try { applyIncomingMediaStatus(INITIAL_BOOT_MEDIA); } catch {}
    syncPlayerPlacement();
    syncMediaTimers();
    if (typeof setTimeout === "function") {
        const deferMediaT = setTimeout(() => {
            if (!document.hidden && isTabVisible && exState.showPlayer) refreshMedia(false);
        }, 900);
        window.addEventListener("pagehide", () => { clearTimeout(deferMediaT); }, { once: true });
    }
} else {
    refreshMedia(true);
    syncPlayerPlacement();
    syncMediaTimers();
}
