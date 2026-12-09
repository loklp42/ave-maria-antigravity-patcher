// ===== 3. LAZY SHADOW DOM MODAL UI & TOOLTIPS =====
var modalUiReady = false;
if (typeof shadowHost === "undefined" || !shadowHost) {
    shadowHost = document.createElement("div");
    shadowHost.id = "agy-wp-shadow-host";
    shadowHost.style.cssText = "position:fixed;inset:0;z-index:2147483000;pointer-events:none;background:transparent;";
}
let shadow = null;
let shadowStyle = null;
let container = null;
let tipBox = null;

function setSafeInnerHtml(el, html) {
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
    try {
        const tt = typeof window !== "undefined" ? window.trustedTypes : null;
        if (tt && typeof tt.createPolicy === "function") {
            const pol = window.__agyTrustedHtmlPolicy || (window.__agyTrustedHtmlPolicy = tt.createPolicy("agy-wp-html", { createHTML: (s) => s }));
            if (pol && typeof pol.createHTML === "function") {
                el.innerHTML = pol.createHTML(raw);
                return;
            }
        } else {
            el.innerHTML = raw;
            return;
        }
    } catch {}
    el.textContent = "";
}

let activeTipTarget = null;
function hideTip() {
    activeTipTarget = null;
    if (!tipBox || !tipBox.style) return;
    tipBox.style.opacity = "0";
    tipBox.style.left = "-9999px";
    tipBox.style.top = "-9999px";
}
function showTipFor(target) {
    if (!tipBox || !target || typeof target.getAttribute !== "function") { hideTip(); return; }
    const txt = (target.getAttribute("data-agy-tip") || "").trim();
    if (!txt) { hideTip(); return; }
    activeTipTarget = target;
    // Phase 1: Batch geometry reads BEFORE style mutations to eliminate forced reflow
    const rect = typeof target.getBoundingClientRect === "function" ? target.getBoundingClientRect() : null;
    if (!rect) return;
    if (tipBox.textContent !== txt) tipBox.textContent = txt;
    const tipW = tipBox.offsetWidth || 160;
    const tipH = tipBox.offsetHeight || 28;
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    let left = rect.left + rect.width / 2 - tipW / 2;
    left = Math.max(8, Math.min(vw - tipW - 8, left));
    let top = rect.top - tipH - 8;
    if (top < 8) top = Math.min(vh - tipH - 8, rect.bottom + 8);
    // Phase 2: Batch all writes
    tipBox.style.left = Math.round(left) + "px";
    tipBox.style.top = Math.round(top) + "px";
    tipBox.style.opacity = "1";
}
window.addEventListener("blur", hideTip);
window.addEventListener("keydown", hideTip, true);

const mountShadow = () => {
    const parent = document.documentElement || document.body;
    if (parent && shadowHost.parentNode !== parent) parent.appendChild(shadowHost);
};

const $ = (sel) => (shadow ? shadow.querySelector(sel) : null);
const $$ = (sel) => (shadow ? Array.from(shadow.querySelectorAll(sel) || []) : []);

let backdrop = null;
let panel = null;
let previewVideo = null;
let previewImg = null;
let previewName = null;
let previewInfo = null;
let wpList = null;
let hiddenDrawer = null;
let hiddenList = null;
let hiddenCount = null;
let fltPopover = null;
let btnFltOpts = null;
let panelTitle = null;
let panelSub = null;
let btnReset = null;
let resetWrap = null;
let resetConfirmPop = null;
let btnClose = null;
let btnCheckUpdates = null;
let lastUpdaterState = { type: "idle" };
let updateCheckTimeoutId = null;
let updateCheckProbeTimerId = null;
let upToDateTimerId = null;
let upToDateFeedbackUntil = 0;

function clearUpdateCheckTimers() {
    if (updateCheckTimeoutId) {
        clearTimeout(updateCheckTimeoutId);
        updateCheckTimeoutId = null;
    }
    if (updateCheckProbeTimerId) {
        clearTimeout(updateCheckProbeTimerId);
        updateCheckProbeTimerId = null;
    }
}

function clearUpToDateTimer() {
    if (upToDateTimerId) {
        clearTimeout(upToDateTimerId);
        upToDateTimerId = null;
    }
}

function applyIncomingUpdaterState(nextState) {
    if (!nextState || typeof nextState !== "object") return;
    const prevType = String(lastUpdaterState?.type || "idle");
    const nextType = String(nextState.type || "idle");
    if (nextType !== "checking-for-updates") clearUpdateCheckTimers();
    if (prevType === "checking-for-updates" && nextType === "idle") {
        upToDateFeedbackUntil = Date.now() + 3500;
        clearUpToDateTimer();
        upToDateTimerId = setTimeout(() => {
            upToDateTimerId = null;
            upToDateFeedbackUntil = 0;
            syncUpdateButtonUi();
        }, 3500);
    } else if (nextType !== "idle") {
        upToDateFeedbackUntil = 0;
        clearUpToDateTimer();
    }
    lastUpdaterState = nextState;
    syncUpdateButtonUi();
}
lumaBadge = null;
let cpPop = null;
let cpSv = null;
let cpSvThumb = null;
let cpHue = null;
let cpHueThumb = null;
let cpHex = null;
let cpPreview = null;
let cpTitle = null;

let _modalBindingsDone = false;
function ensureModalUiBuilt(opts = null) {
    if (modalUiReady && shadow) {
        mountShadow();
        return true;
    }
    shadow = shadowHost.shadowRoot || shadowHost.attachShadow({ mode: "open" });
    shadowStyle = document.createElement("style");
    shadowStyle.textContent = String(__wpBoot.settingsCss || "");
    shadow.appendChild(shadowStyle);

    container = document.createElement("div");
    setSafeInnerHtml(container, String(__wpBoot.settingsHtml || ""));
    shadow.appendChild(container);

    tipBox = document.createElement("div");
    tipBox.id = "agy-shadow-tooltip";
    tipBox.style.cssText = "position:fixed;left:-9999px;top:-9999px;z-index:2147483005;pointer-events:none;opacity:0;contain:layout style;padding:6px 10px;border-radius:var(--agy-radius-sm,8px);font-family:var(--agy-ui-font,'Segoe UI Variable','Segoe UI',system-ui,sans-serif);font-size:11.5px;font-weight:500;line-height:1.35;max-width:260px;word-wrap:break-word;background:var(--m-menu-bg,var(--m-popover-bg,rgba(16,18,26,0.94)));backdrop-filter:blur(var(--agy-panel-blur,20px));-webkit-backdrop-filter:blur(var(--agy-panel-blur,20px));color:var(--m-fg,#f1f5f9);border:1px solid var(--m-border-strong,rgba(255,255,255,0.22));box-shadow:0 10px 28px rgba(0,0,0,0.45);transition:none;";
    shadow.appendChild(tipBox);

    if (typeof shadow.addEventListener === "function") {
        shadow.addEventListener("pointerover", (e) => {
            let cur = e.target;
            let found = null;
            while (cur && cur !== shadow) {
                if (cur.getAttribute) {
                    const nt = cur.getAttribute("title");
                    if (nt) {
                        cur.setAttribute("data-agy-tip", nt);
                        cur.removeAttribute("title");
                        found = cur;
                        break;
                    }
                    if (cur.getAttribute("data-agy-tip")) {
                        found = cur;
                        break;
                    }
                }
                cur = cur.parentNode;
            }
            if (found) showTipFor(found);
            else hideTip();
        });
        shadow.addEventListener("pointerout", (e) => {
            if (activeTipTarget && (!e.relatedTarget || !activeTipTarget.contains?.(e.relatedTarget))) {
                hideTip();
            }
        });
        shadow.addEventListener("pointerdown", hideTip, true);
    }

    mountShadow();

    backdrop = $("#backdrop");
    panel = $("#panel");
    previewVideo = $("#preview-video");
    previewImg = $("#preview-img");
    previewName = $("#preview-name");
    previewInfo = $("#preview-info");
    wpList = $("#wp-list");
    hiddenDrawer = $("#hidden-drawer");
    hiddenList = $("#hidden-list");
    hiddenCount = $("#hidden-count");
    fltPopover = $("#flt-popover");
    btnFltOpts = $("#btn-flt-opts");
    panelTitle = $("#panel-title");
    panelSub = $("#panel-sub");
    btnReset = $("#btn-reset");
    resetWrap = $("#reset-wrap");
    resetConfirmPop = $("#reset-confirm-pop");
    btnClose = $("#btn-close");
    btnCheckUpdates = $("#btn-check-updates");
    cpPop = $("#cpicker-pop");
    cpSv = $("#cp-sv");
    cpSvThumb = $("#cp-sv-thumb");
    cpHue = $("#cp-hue");
    cpHueThumb = $("#cp-hue-thumb");
    cpHex = $("#cp-hex");
    cpPreview = $("#cp-preview");
    cpTitle = $("#cp-title");

    if (Array.isArray(state.customFonts) && state.customFonts.length && typeof registerCustomFonts === "function") {
        registerCustomFonts(state.customFonts);
    }
    modalUiReady = true;
    if (!_modalBindingsDone) {
        _modalBindingsDone = true;
        bindModalBackdropAndReset();
        bindModalResetButtons();
        bindModalMainControlsPart1();
        bindModalMainControlsPart2();
        bindModalColorAndFontControls();
        bindModalFontScaleAndPerfControls();
        bindModalDevDockControls();
        bindModalUpdaterControls();
    }
    applyPanelTranslations();
    applyVisualVars();
    const tabOnlyOpt = opts && typeof opts.tabOnly === "string" && VALID_TABS.has(opts.tabOnly) ? opts.tabOnly : "";
    if (tabOnlyOpt) {
        syncControlsFromState({ tabOnly: tabOnlyOpt, force: true });
    } else {
        syncControlsFromState({ force: true });
        if (state.videos.length > 0 && wpList && (!wpList.children || wpList.children.length === 0)) {
            renderVideoList($("#inp-search")?.value || "");
        }
    }
    syncUpdateButtonUi();
    return true;
}
window.__agyEnsureModalUiBuilt = ensureModalUiBuilt;

const EXT_ACCOUNTS_ENABLED = window.__AGY_EXTRAS_BOOT__?.accountsEnabled !== false;
const VALID_TABS = new Set(["wallpapers", "theme", "widgets", "accounts", "hotkeys", "perf"]);

const PA_MIN = 0;
const PA_MAX = 1;
const panelAlphaToPct = (a) => {
    const num = Number.isFinite(Number(a)) ? Number(a) : DEFAULTS.panelAlpha;
    return Math.round(Math.max(0, Math.min(1, (num - PA_MIN) / (PA_MAX - PA_MIN))) * 100);
};
const pctToPanelAlpha = (pct) => {
    const clamped = Math.max(0, Math.min(100, Number(pct) || 0)) / 100;
    return Math.round((PA_MIN + clamped * (PA_MAX - PA_MIN)) * 1000) / 1000;
};

const PERF_PRESETS = {
    quality: { staticWallpaperMode: false, pauseVideoInModal: false, pauseVideoOnBlur: false, reduceMotion: false },
    balanced: { staticWallpaperMode: false, pauseVideoInModal: false, pauseVideoOnBlur: true, reduceMotion: false },
    eco: { staticWallpaperMode: true, pauseVideoInModal: true, pauseVideoOnBlur: true, reduceMotion: true },
};

const _smCloseTimers = new WeakMap();
const _smDepTimers = new WeakMap();
const _smActiveTimers = new Set();
let _smHeadSwapRaf = 0;

function isSettingsReducedMotion() {
    if (state && state.reduceMotion) return true;
    if (shadowHost?.getAttribute?.("data-agy-reduce-motion") === "1") return true;
    if (document.documentElement?.getAttribute?.("data-agy-reduce-motion") === "1") return true;
    try {
        if (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
            return true;
        }
    } catch {}
    return false;
}

function clearAllSettingsMotionTimers() {
    for (const t of _smActiveTimers) clearTimeout(t);
    _smActiveTimers.clear();
    if (_smHeadSwapRaf && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(_smHeadSwapRaf);
        _smHeadSwapRaf = 0;
    }
}

function setHidden(idOrEl, hidden) {
    const el = typeof idOrEl === "string" ? $(idOrEl) : idOrEl;
    if (!el) return;
    el.hidden = Boolean(hidden);
    if (el.classList) el.classList.toggle("hidden", Boolean(hidden));
}

function setHiddenAnimated(idOrEl, hidden, durationMs = 150) {
    const el = typeof idOrEl === "string" ? $(idOrEl) : idOrEl;
    if (!el) return;
    const prevT = _smCloseTimers.get(el);
    if (prevT) {
        clearTimeout(prevT);
        _smCloseTimers.delete(el);
        _smActiveTimers.delete(prevT);
    }
    const wantHidden = Boolean(hidden);
    if (!wantHidden) {
        el.removeAttribute?.("data-agy-closing");
        setHidden(el, false);
        return;
    }
    const wasVisible = !el.hidden && (!el.classList || !el.classList.contains("hidden"));
    setHidden(el, true);
    if (!wasVisible || isSettingsReducedMotion() || typeof setTimeout !== "function") {
        el.removeAttribute?.("data-agy-closing");
        return;
    }
    el.setAttribute?.("data-agy-closing", "1");
    const t = setTimeout(() => {
        _smCloseTimers.delete(el);
        _smActiveTimers.delete(t);
        if (el.hidden) el.removeAttribute?.("data-agy-closing");
    }, durationMs);
    _smCloseTimers.set(el, t);
    _smActiveTimers.add(t);
}

function setOpenAnimated(idOrEl, nextOpen, openCls = "open", closingCls = "closing", durationMs = 155, onClosed = null) {
    const el = typeof idOrEl === "string" ? $(idOrEl) : idOrEl;
    if (!el || !el.classList) return false;
    const next = Boolean(nextOpen);
    const wasOpen = Boolean(el.classList.contains(openCls));
    const prevT = _smCloseTimers.get(el);
    if (prevT) {
        clearTimeout(prevT);
        _smCloseTimers.delete(el);
        _smActiveTimers.delete(prevT);
    }
    if (next) {
        el.classList.remove(closingCls);
        el.removeAttribute?.("data-agy-closing");
        el.classList.add(openCls);
        return !wasOpen;
    }
    el.classList.remove(openCls);
    if (!wasOpen || isSettingsReducedMotion() || typeof setTimeout !== "function") {
        el.classList.remove(closingCls);
        el.removeAttribute?.("data-agy-closing");
        if (typeof onClosed === "function") onClosed(el);
        return wasOpen;
    }
    el.classList.add(closingCls);
    el.setAttribute?.("data-agy-closing", "1");
    const t = setTimeout(() => {
        _smCloseTimers.delete(el);
        _smActiveTimers.delete(t);
        if (el.classList && !el.classList.contains(openCls)) {
            el.classList.remove(closingCls);
            el.removeAttribute?.("data-agy-closing");
            if (typeof onClosed === "function") onClosed(el);
        }
    }, durationMs);
    _smCloseTimers.set(el, t);
    _smActiveTimers.add(t);
    return true;
}

function triggerSettingsHeadSwap() {
    const headLeft = $(".panel-head-left");
    if (!headLeft || !headLeft.classList || isSettingsReducedMotion() || typeof requestAnimationFrame !== "function") return;
    if (_smHeadSwapRaf && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(_smHeadSwapRaf);
        _smHeadSwapRaf = 0;
    }
    headLeft.classList.remove("agy-head-swap");
    _smHeadSwapRaf = requestAnimationFrame(() => {
        _smHeadSwapRaf = 0;
        if (headLeft.classList && backdrop?.classList?.contains("open")) {
            headLeft.classList.add("agy-head-swap");
        }
    });
}

function setDepCollapsed(idOrEl, collapsed) {
    const el = typeof idOrEl === "string" ? $(idOrEl) : idOrEl;
    if (!el) return;
    const prevT = _smDepTimers.get(el);
    if (prevT) {
        clearTimeout(prevT);
        _smDepTimers.delete(el);
        _smActiveTimers.delete(prevT);
    }
    const prevRaw = el.dataset ? el.dataset.collapsed : el.getAttribute?.("data-collapsed");
    const wasCollapsed = prevRaw === "true";
    const flag = Boolean(collapsed);
    if (el.dataset) el.dataset.collapsed = flag ? "true" : "false";
    el.setAttribute?.("aria-hidden", flag ? "true" : "false");
    try { if ("inert" in el) el.inert = flag; } catch {}
    if (flag && typeof el.querySelectorAll === "function") {
        for (const m of el.querySelectorAll(".cselect-menu.open, .popover.open")) {
            m.classList?.remove("open");
        }
    }
    const canAnimate = Boolean(backdrop?.classList?.contains("open") && prevRaw !== undefined && !isSettingsReducedMotion() && typeof setTimeout === "function");
    if (!canAnimate || wasCollapsed === flag) {
        el.removeAttribute?.("data-agy-expanding");
        el.removeAttribute?.("data-agy-collapsing");
        return;
    }
    if (!flag && wasCollapsed) {
        el.removeAttribute?.("data-agy-collapsing");
        el.setAttribute?.("data-agy-expanding", "1");
        const t = setTimeout(() => {
            _smDepTimers.delete(el);
            _smActiveTimers.delete(t);
            el.removeAttribute?.("data-agy-expanding");
        }, 165);
        _smDepTimers.set(el, t);
        _smActiveTimers.add(t);
    } else if (flag && !wasCollapsed) {
        el.removeAttribute?.("data-agy-expanding");
        el.setAttribute?.("data-agy-collapsing", "1");
        const t = setTimeout(() => {
            _smDepTimers.delete(el);
            _smActiveTimers.delete(t);
            el.removeAttribute?.("data-agy-collapsing");
        }, 125);
        _smDepTimers.set(el, t);
        _smActiveTimers.add(t);
    }
}

function setTxt(sel, text) {
    const el = $(sel);
    if (el) el.textContent = text;
}

function setTip(sel, text) {
    const el = $(sel);
    if (!el) return;
    if (text) el.setAttribute("data-agy-tip", text);
    else el.removeAttribute("data-agy-tip");
    el.removeAttribute("title");
}

function setSw(sel, on) {
    const el = $(sel);
    if (!el) return;
    el.classList?.toggle("on", !!on);
    el.setAttribute?.("aria-checked", on ? "true" : "false");
}

function setR(sel, val, lblSel, lblText) {
    const r = $(sel);
    if (r) r.value = String(val);
    if (lblSel && $(lblSel)) $(lblSel).textContent = lblText;
}

function isStaticWallpaperItem(item) {
    return Boolean(item && item.kind !== "video");
}

function getExtrasState() {
    if (typeof window.__agyGetExtrasState === "function") {
        try {
            return window.__agyGetExtrasState() || null;
        } catch {}
    }
    return null;
}

function emitExtrasPref(detail) {
    if (!detail || typeof detail !== "object") return;
    window.dispatchEvent(new CustomEvent("agy-extras-pref", { detail }));
}

function getTabMeta(tab) {
    const ru = isRu();
    switch (tab) {
        case "theme":
            return {
                title: ru ? "Внешний вид" : "Appearance",
                sub: ru ? "Язык, тема, поверхности, цвета палитры и типографика" : "Language, theme, surfaces, palette colors & typography",
            };
        case "widgets":
            return {
                title: ru ? "Плеер и виджеты" : "Player & Widgets",
                sub: ru ? "Музыкальный плеер, караоке, чат и интерфейсный звук" : "Music player, karaoke, chat input widgets & UI sound",
            };
        case "accounts":
            return {
                title: ru ? "Окна и приватность" : "Windows & Privacy",
                sub: ru ? "Запуск профилей, верхняя панель и маскировка при демонстрации" : "Startup sessions, tab bar & screen-sharing privacy controls",
            };
        case "hotkeys":
            return {
                title: ru ? "Горячие клавиши" : "Hotkeys",
                sub: ru ? "Глобальные сочетания клавиш ОС и диагностика конфликтов" : "OS-wide global shortcuts & conflict diagnostics",
            };
        case "perf":
            return {
                title: ru ? "Производительность" : "Performance",
                sub: ru ? "Профиль ресурсов, фоновые паузы видео и упрощение анимаций" : "Resource profiles, video pausing & reduced animations",
            };
        case "wallpapers":
        default:
            return {
                title: ru ? "Фон и обои" : "Background & Wallpapers",
                sub: ru ? "Режим фона, библиотека обоев, коррекция, параллакс и погода" : "Background mode, wallpaper library, tuning, parallax & weather",
            };
    }
}

function getActiveTabTitle() {
    return getTabMeta(state.activeTab).title;
}

function applyPanelTranslations() {
    if (!modalUiReady || !shadow) return;
    const ru = isRu();
    const meta = getTabMeta(state.activeTab);

    setTxt("#t-tab-wallpapers", ru ? "Фон и обои" : "Background & Wallpapers");
    setTxt("#t-tab-theme", ru ? "Внешний вид" : "Appearance");
    setTxt("#t-tab-widgets", ru ? "Плеер и виджеты" : "Player & Widgets");
    setTxt("#t-tab-accounts", ru ? "Окна и приватность" : "Windows & Privacy");
    setTxt("#t-tab-hotkeys", ru ? "Горячие клавиши" : "Hotkeys");
    setTxt("#t-tab-perf", ru ? "Производительность" : "Performance");
    syncUpdateButtonUi();

    setTxt("#panel-title", meta.title);
    setTxt("#panel-sub", meta.sub);
    setTxt("#t-export-settings", ru ? "Сохранить" : "Save");
    setTip("#btn-export-settings", selectedExportKind === "theme"
        ? (ru ? "Сохранить только оформление (.agy-theme.json)" : "Save appearance only (.agy-theme.json)")
        : (ru ? "Сохранить все настройки (.agy-settings.json)" : "Save all settings (.agy-settings.json)"));
    setTxt("#lbl-exp-theme", ru ? "Тема" : "Theme");
    setTxt("#lbl-exp-full", ru ? "Всё" : "Full");
    setTip("#seg-export-kind", ru ? "Что сохранить в файл: только оформление или все настройки" : "What to export: appearance only or all settings");
    setTxt("#t-import-settings", ru ? "Загрузить" : "Load");
    setTip("#btn-import-settings", ru ? "Загрузить тему или настройки из файла" : "Load a theme or settings file");
    setTxt("#t-reset", ru ? "Сбросить" : "Reset");
    setTip("#btn-reset", ru ? "Открыть варианты сброса настроек" : "Open reset options");
    setTip("#btn-close", ru ? "Закрыть настройки (Esc)" : "Close settings (Esc)");
    $("#btn-close")?.setAttribute("aria-label", ru ? "Закрыть" : "Close");

    // Reset Popover
    setTxt("#t-reset-title", ru ? "Сброс настроек" : "Reset Settings");
    setTxt("#t-reset-sub", ru ? "Выберите, что вернуть к исходным значениям" : "Choose what to restore to factory defaults");
    setTxt("#t-reset-all", ru ? "Сбросить всё" : "Reset Everything");
    setTxt("#t-reset-all-sub", ru ? "Фон, тема, окна, хоткеи, плеер, виджеты и звук UI" : "Wallpapers, theme, windows, hotkeys, player, widgets & UI SFX");
    setTxt("#t-reset-app", ru ? "Только фон, тема и окна" : "Background, Theme & Windows Only");
    setTxt("#t-reset-app-sub", ru ? "Обои, цвета, шрифты, приватность и хоткеи" : "Wallpapers, colors, fonts, privacy & hotkeys");
    setTxt("#t-reset-wid", ru ? "Только плеер, виджеты и звук UI" : "Player, Widgets & UI SFX Only");
    setTxt("#t-reset-wid-sub", ru ? "Плеер, караоке, кольцо контекста, Agent Pulse и SFX" : "Player, karaoke, context ring, Agent Pulse & SFX");
    setTxt("#btn-reset-cancel", ru ? "Отмена" : "Cancel");

    // Tab 1: Wallpapers & Background
    setTxt("#t-cat-bg-mode", ru ? "Режим фона" : "Background Mode");
    setTxt("#t-bg-mode", ru ? "Какой фон использовать" : "Background Type");
    setTxt("#t-bg-mode-sub", ru ? "Картинки и видео, плавный живой фон или один ровный цвет" : "Images & videos, live generated background, or a solid color");
    setTxt("#lbl-bgmode-wp", ru ? "Обои" : "Wallpapers");
    setTxt("#lbl-bgmode-shader", ru ? "Живой фон" : "Live Background");
    setTxt("#lbl-bgmode-solid", ru ? "Один цвет" : "Solid Color");
    setTxt("#t-cat-wp-shader", ru ? "Живой анимированный фон" : "Live Animated Background");
    setTxt("#t-shader-presets", ru ? "Готовые эффекты" : "Built-in Effects");
    setTxt("#t-shader-presets-sub", ru ? "Подстраиваются под цвета темы, движение мыши, набор текста, статус ИИ и музыку" : "React to theme colors, mouse, typing, AI status & music");
    setTxt("#t-open-glsl", ru ? "Свой код (GLSL)" : "Custom Code (GLSL)");
    setTip("#btn-open-glsl-editor", ru ? "Открыть окно для своего кода фона (для продвинутых)" : "Open custom background code editor (advanced)");
    setTxt("#t-shader-custom-active", ru ? "Сейчас работает ваш собственный код фона." : "Using your custom background code.");
    setTxt("#btn-edit-custom-glsl", ru ? "Изменить" : "Edit");
    setTxt("#t-shader-motion-note", ru ? "При включении «Упрощённых анимаций» живой фон замирает на одном кадре." : "Reduced Animations freezes the live background on one frame.");
    setTxt("#t-shader-speed", ru ? "Скорость движения" : "Animation Speed");
    setTxt("#t-shader-scale", ru ? "Масштаб и чёткость" : "Scale & Sharpness");
    setTxt("#t-shader-react", ru ? "Отклик на звук, текст и ИИ" : "Sound, Typing & AI Reaction");
    setTxt("#t-shader-dim", ru ? "Затемнение фона" : "Background Dim");
    setTxt("#t-glsl-title", ru ? "Свой код живого фона (GLSL)" : "Custom Background Code (GLSL)");
    setTxt("#t-glsl-hint", ru
        ? "Нажмите пример ниже или напишите свой код живого фона на GLSL (void mainImage). Доступны время (u_time), мышь (u_mouse), цвета темы (u_tint_rgb, u_accent_rgb, u_is_light) и звук (u_audio_bass, u_audio_energy)."
        : "Pick an example below or write custom GLSL background code (void mainImage). Variables: u_time, u_resolution, u_mouse, u_tint_rgb, u_accent_rgb, u_is_light, u_audio_bass, u_audio_energy.");
    setTxt("#t-glsl-tpls", ru ? "Примеры:" : "Examples:");
    setTxt("#btn-glsl-tpl-simple", ru ? "Простой градиент" : "Simple Gradient");
    setTxt("#btn-glsl-tpl-waves", ru ? "Волны" : "Waves");
    setTxt("#btn-glsl-tpl-aurora", ru ? "Сияние" : "Aurora");
    setTxt("#btn-glsl-tpl-nebula", ru ? "Космос" : "Nebula");
    setTxt("#btn-glsl-reset", ru ? "Вернуть стандартный" : "Load Default");
    setTxt("#btn-glsl-apply", ru ? "Применить" : "Apply");
    setTxt("#t-solid-bg-note", ru ? "Включён однотонный фон. Видео и фото обоев скрыты; 3D-параллакс и погода продолжают работать поверх однотонной заливки." : "Solid background is active. Wallpaper media is hidden; 3D parallax and weather continue working over your solid color.");
    setTxt("#btn-goto-theme-colors", ru ? "Открыть цвета" : "Open colors");

    setTxt("#t-cat-wp-lib", ru ? "Источник и библиотека" : "Source & Library");
    setTip("#c-prev", ru ? "Предыдущие обои" : "Previous wallpaper");
    setTip("#c-play", ru ? "Пауза / Воспроизведение" : "Play / Pause");
    setTip("#c-next", ru ? "Следующие обои" : "Next wallpaper");
    setTip("#c-mute", ru ? "Вкл / Выкл звук видео" : "Mute / Unmute video");
    setTxt("#t-add-wp", ru ? "Добавить файл" : "Add File");
    setTxt("#t-folder", ru ? "Папка обоев" : "Wallpapers Folder");
    setTxt("#t-rescan", ru ? "Обновить" : "Refresh");
    setTxt("#t-hidden-btn", ru ? "Скрытые" : "Hidden");
    setTxt("#hidden-drawer-title", ru ? "Скрытые обои" : "Hidden Wallpapers");
    setTxt("#btn-unhide-all", ru ? "Восстановить все" : "Restore All");
    if ($("#inp-search")) $("#inp-search").placeholder = ru ? "Поиск по названию…" : "Search wallpapers…";
    setTxt("#t-flt-all", ru ? "Все" : "All");
    setTxt("#t-flt-vid", ru ? "Видео" : "Video");
    setTxt("#t-flt-img", ru ? "Фото" : "Photos");
    setTip("#btn-flt-opts", ru ? "Фильтры качества и контента" : "Quality and content filters");
    setTxt("#t-flt-opts-title", ru ? "Фильтры библиотеки" : "Library Filters");
    setTxt("#t-hide-mature", ru ? "Скрывать 18+ (NSFW)" : "Hide 18+ (NSFW)");
    setTxt("#t-hide-lowres", ru ? "Скрывать низкое качество" : "Hide low resolution");

    setTxt("#t-cat-wp-play", ru ? "Воспроизведение и смена" : "Playback & Switching");
    setTxt("#t-play-mode", ru ? "Режим смены обоев" : "Wallpaper Switching");
    setTxt("#t-m-lock", ru ? "Фиксировать" : "Pinned");
    setTxt("#t-m-seq", ru ? "По очереди" : "Sequential");
    setTxt("#t-m-rnd", ru ? "Случайно" : "Shuffle");
    setTxt("#t-timer", ru ? "Таймер автосмены" : "Rotation Interval");
    setTxt("#btn-timer-next", ru ? "Далее" : "Next");
    setTxt("#t-fit", ru ? "Масштаб фона" : "Background Fit");
    setTxt("#t-fit-cov", ru ? "Заполнить (Обрезка)" : "Cover (Crop)");
    setTxt("#t-fit-con", ru ? "Вместить целиком" : "Contain (Fit)");
    setTxt("#t-speed", ru ? "Скорость видео" : "Video Speed");
    setTxt("#t-vol", ru ? "Громкость звука обоев" : "Wallpaper Video Volume");
    setTxt("#t-static-wp-video-note", ru ? "Выбраны статичные обои (изображение/сцена) — параметры скорости и громкости видео скрыты." : "Static wallpaper (image/scene) selected — video speed and audio controls are hidden.");

    setTxt("#t-cat-wp-fx", ru ? "Коррекция обоев" : "Wallpaper Adjustments");
    setTxt("#t-dim", ru ? "Затемнение обоев" : "Background Dimming");
    setTxt("#t-vblur", ru ? "Размытие обоев" : "Wallpaper Blur");
    setTxt("#t-vsat", ru ? "Насыщенность" : "Saturation");
    setTxt("#t-vcon", ru ? "Контрастность обоев" : "Wallpaper Contrast");

    setTxt("#t-cat-wp-depth", ru ? "Глубина и сдвиг" : "Motion & Depth");
    setTxt("#t-wp-parallax", ru ? "3D-параллакс фона" : "3D Background Parallax");
    setTxt("#t-wp-parallax-sub", ru ? "Сдвиг обоев и слоёв глубины вслед за курсором" : "Subtle motion parallax & depth particles reacting to pointer");
    setTxt("#t-parallax-str", ru ? "Глубина параллакса" : "Parallax Depth");
    setTxt("#btn-fix-parallax-conflict", ru ? "Разрешить движение" : "Allow motion");

    setTxt("#t-cat-wp-weather", ru ? "Погода поверх фона" : "Background Weather Overlay");
    setTxt("#t-weather-mode", ru ? "Эффект погоды" : "Weather Effect");
    setTxt("#t-weather-sub", ru ? "Анимированные осадки и атмосферный шум поверх обоев или однотонного фона" : "Canvas weather particles & ambient audio over wallpaper or solid background");
    setTxt("#lbl-wm-off", ru ? "Выкл" : "Off");
    setTxt("#lbl-wm-rain", ru ? "Дождь" : "Rain");
    setTxt("#lbl-wm-storm", ru ? "Гроза" : "Storm");
    setTxt("#lbl-wm-snow", ru ? "Снег" : "Snow");
    setTxt("#lbl-wm-wind", ru ? "Ветер" : "Wind");
    setTxt("#lbl-wm-fog", ru ? "Туман" : "Fog");
    setTxt("#lbl-wm-auto", ru ? "Авто" : "Auto");
    setTxt("#btn-fix-weather-conflict", ru ? "Разрешить эффекты" : "Enable effects");
    setTxt("#t-weather-city", ru ? "Город для живой погоды (Open-Meteo)" : "City for Live Weather (Open-Meteo)");
    if ($("#inp-weather-city")) $("#inp-weather-city").placeholder = ru ? "Москва, Лондон, Токио…" : "London, Berlin, Tokyo…";
    setTxt("#btn-weather-refresh", ru ? "Обновить" : "Refresh");
    setTip("#btn-weather-refresh", ru ? "Запросить актуальный прогноз Open-Meteo" : "Fetch latest Open-Meteo forecast");
    setTxt("#t-weather-intensity", ru ? "Интенсивность погоды" : "Weather Intensity");
    setTxt("#t-weather-sound", ru ? "Звук погоды" : "Weather Ambient Sound");
    setTxt("#t-weather-sound-sub", ru ? "Процедурный фоновый шум дождя, грома, метели или ветра" : "Procedural ambient rain, thunder, blizzard or wind audio");
    setTxt("#t-weather-vol", ru ? "Громкость звука погоды" : "Weather Audio Volume");

    // Tab 2: Appearance
    setTxt("#t-cat-lang", ru ? "Язык интерфейса" : "Interface Language");
    setTxt("#t-lang", ru ? "Язык настроек и модулей" : "Settings & Modules Language");
    setTxt("#t-lang-sub", ru ? "Язык окна настроек, плеера, караоке и системных подсказок" : "Language for settings, player, karaoke and status prompts");
    setTxt("#cs-lang-lbl", ru ? "Русский" : "English");
    setTxt("#t-cat-theme-surface", ru ? "Тема, контраст и поверхности" : "Theme, Contrast & Surfaces");
    setTxt("#t-theme", ru ? "Цветовая тема" : "Color Theme");
    setTxt("#t-th-dark", ru ? "Тёмная" : "Dark");
    setTxt("#t-th-light", ru ? "Светлая" : "Light");
    setTxt("#t-th-sys", ru ? "Системная" : "System");
    setTxt("#t-contrast", ru ? "Контрастность текста и границ" : "UI Text & Border Contrast");
    setTxt("#t-ct-def", ru ? "Обычная" : "Normal");
    setTxt("#t-ct-high", ru ? "Высокая (WCAG)" : "High (WCAG)");
    setTxt("#t-alpha", ru ? "Плотность панелей" : "Panel Opacity");
    setTxt("#t-panel-blur", ru ? "Размытие за панелями" : "Panel Backdrop Blur");
    setTxt("#t-blur-alpha-skip", ru ? "При плотности от 96% панели почти непрозрачны — размытие автоматически пропускается без изменения ползунка." : "At >=96% panel opacity panels are virtually solid — backdrop blur is skipped without altering the slider.");
    setTxt("#t-auto-c", ru ? "Автоконтраст обоев" : "Wallpaper Auto-Contrast");
    setTxt("#t-auto-c-sub", ru ? "Подстройка подложки под яркость текущих обоев" : "Automatically balances scrim contrast by wallpaper luminance");

    setTxt("#t-cat-colors", ru ? "Цвета и акцент" : "Colors & Accent");
    setTxt("#t-cedit-mode", ru ? "Редактируемая палитра" : "Edited Palette");
    setTxt("#t-cedit-sub", ru ? "Отдельные сохранённые цвета для тёмного и светлого режима" : "Separate saved colors for Dark and Light mode");
    setTxt("#t-cedit-dark", ru ? "Тёмная палитра" : "Dark Palette");
    setTxt("#t-cedit-light", ru ? "Светлая палитра" : "Light Palette");
    setTxt("#t-adapt-acc", ru ? "Авто-акцент из обоев" : "Auto-Accent from Wallpaper");
    setTxt("#t-adapt-acc-sub", ru ? "Извлекает доминирующий оттенок из обоев; ручной выбор отключает режим" : "Samples dominant wallpaper hue; manual choice turns Auto off");
    setTxt("#t-col-bg", ru ? "Фон" : "Background");
    setTxt("#t-col-txt", ru ? "Текст" : "Text");
    setTxt("#t-col-acc", ru ? "Акцент" : "Accent");
    setTxt("#btn-reset-colors", ru ? "Сброс" : "Reset");
    setTip('button[data-target="bg"]', ru ? "Настроить цвет фона панелей" : "Customize panel background tint");
    setTip('button[data-target="text"]', ru ? "Настроить цвет основного текста" : "Customize primary text color");
    setTip('button[data-target="accent"]', ru ? "Настроить акцентный цвет" : "Customize UI accent color");
    setTip("#btn-reset-colors", ru ? "Сбросить все цвета выбранной палитры к значениям по умолчанию" : "Reset all colors in the active edited palette");
    setTxt("#cp-title", ru ? "Настройка цвета" : "Color Picker");
    setTxt("#btn-cp-reset-one", ru ? "Авто" : "Auto");

    setTxt("#t-cat-typo", ru ? "Типографика и геометрия" : "Typography & Geometry");
    setTxt("#t-font", ru ? "Шрифт интерфейса" : "UI Font Family");
    setTxt("#t-add-font", ru ? "Загрузить" : "Upload");
    setTip("#btn-upload-font", ru ? "Добавить файл шрифта (.ttf, .otf, .woff2)" : "Add custom font file (.ttf, .otf, .woff2)");
    setTip("#btn-open-fonts", ru ? "Открыть папку пользовательских шрифтов" : "Open custom fonts directory");
    setTxt("#t-cf-title", ru ? "Загруженные шрифты" : "Uploaded Fonts");
    setTxt("#t-fsize", ru ? "Масштаб и шрифт интерфейса" : "UI & Font Scale");
    setTxt("#t-radius", ru ? "Скругление углов" : "Corner Radius");
    setTxt("#t-cat-presets", ru ? "Темы и готовые наборы" : "Themes & Saved Looks");
    setTxt("#t-theme-io", ru ? "Поделиться темой или настройками" : "Share Theme or Settings");
    setTxt("#t-theme-io-sub", ru
        ? "Файл темы (.agy-theme.json) передаёт только цвета, фон и эффекты — без ваших аккаунтов и приватных настроек"
        : "A theme file (.agy-theme.json) shares colors, glass & effects without your accounts, privacy or hotkey settings");
    setTxt("#t-export-theme", ru ? "Сохранить тему (.agy-theme.json)" : "Save Theme (.agy-theme.json)");
    setTxt("#t-export-full", ru ? "Все настройки (.agy-settings.json)" : "Save All Settings (.agy-settings.json)");
    setTxt("#t-import-theme-tab", ru ? "Загрузить из файла…" : "Load from File…");
    setTxt("#t-presets-heading", ru ? "Быстрые наборы настроек" : "Quick Saved Presets");
    if ($("#inp-preset-name")) $("#inp-preset-name").placeholder = ru ? "Название набора…" : "Name this preset…";
    setTxt("#lbl-pk-theme", ru ? "Тема" : "Theme");
    setTxt("#lbl-pk-full", ru ? "Всё" : "Full");
    setTxt("#btn-save-preset", ru ? "Сохранить" : "Save");

    // Tab 3: Player & Widgets
    setTxt("#t-w-hint", ru ? "Модуль плеера и виджетов отключён в сборке этого окна или не загружен." : "Player & widgets runtime is disabled in this window or not loaded.");
    setTxt("#t-cat-w-player", ru ? "Музыкальный плеер" : "Music Player");
    setTxt("#t-w-player", ru ? "Включить музыкальный плеер" : "Enable Music Player");
    setTxt("#t-w-player-sub", ru ? "Автоматический перехват треков, управление медиа и синхронизация текстов" : "OS media tracking, playback controls & synced lyrics");
    setTxt("#t-w-ppos", ru ? "Расположение плеера" : "Player Placement");
    setTxt("#lbl-w-ppos-tabbar", ru ? "Панель вкладок" : "Top Tab Bar");
    setTxt("#lbl-w-ppos-sidebar", ru ? "Сайдбар" : "Sidebar");
    setTxt("#t-ppos-topbar-hidden", ru ? "Верхняя панель вкладок отключена — плеер автоматически перенесён в сайдбар." : "Top tab bar is hidden — player automatically falls back to sidebar.");
    setTxt("#btn-goto-topbar", ru ? "Открыть вкладки" : "Tab bar settings");
    setTxt("#t-w-hide-idle", ru ? "Скрывать при простое" : "Hide When Idle");
    setTxt("#t-w-hide-idle-sub", ru ? "Убирает плашку плеера, если в ОС нет активного воспроизведения" : "Hides the player pill when no media is playing in OS");
    setTxt("#t-cat-w-popovers", ru ? "Всплывающие виджеты" : "Widget Popovers");
    setTxt("#t-w-pop", ru ? "Открытие всплывающих виджетов" : "Widget Popover Trigger");
    setTxt("#t-w-pop-sub", ru ? "Единый режим для карточки плеера, окна контекста и панели аккаунтов" : "Unified strict trigger for player card, context window and accounts panel");
    setTxt("#lbl-w-pop-click", ru ? "По нажатию" : "On Click");
    setTxt("#lbl-w-pop-hover", ru ? "По наведению" : "On Hover");
    setTxt("#t-w-eq", ru ? "Визуализация бита" : "Beat Visualizer");
    setTxt("#t-w-eq-sub", ru ? "Реактивная волна и ритмическая пульсация в такт активному треку" : "Reactive waveform & beat pulse synced to active media");
    setTxt("#lbl-w-eq-comp", ru ? "Над полем ввода" : "Above Composer");
    setTxt("#lbl-w-eq-player", ru ? "В плеере" : "In Player");
    setTxt("#lbl-w-eq-hide", ru ? "Скрыть" : "Hidden");
    setTxt("#t-eq-motion-conflict", ru ? "«Упрощённые анимации» останавливает волны визуализации бита." : "Reduced Animations stops beat visualizer waves.");
    setTxt("#btn-fix-eq-motion", ru ? "Разрешить анимации" : "Allow animations");
    setTxt("#t-w-audio-heading", ru ? "Полосы и подсветка под музыку" : "Music-Reactive Visualizer & Glow");
    setTxt("#t-w-audio-spec", ru ? "Живые полосы звука" : "Live Sound Bars");
    setTxt("#t-w-audio-spec-sub", ru ? "Показывает ритм играющей на ПК музыки в плеере, караоке и над полем ввода" : "Shows real-time music rhythm from your PC in player, karaoke & composer");
    setTxt("#t-w-audio-pulse", ru ? "Пульсация рамок в такт басу" : "Bass Border Pulse");
    setTxt("#t-w-audio-pulse-sub", ru ? "Рамки поля ввода и плеера слегка пульсируют под бас и замирают в тишине" : "Input & player borders pulse gently with bass and pause in silence");
    setTxt("#t-w-audio-sens", ru ? "Чувствительность к громкости" : "Audio Sensitivity");
    setTxt("#t-w-eqsize", ru ? "Размер полосы бита (над полем ввода)" : "Beat Bar Size (Above Composer)");
    setTxt("#lbl-w-eqsize-compact", ru ? "Компактный" : "Compact");
    setTxt("#lbl-w-eqsize-large", ru ? "Крупный" : "Large");
    setTxt("#t-w-lyricsmode", ru ? "Строка караоке" : "Live Lyrics Line");
    setTxt("#t-w-lyricsmode-sub", ru ? "Где показывать текущую строчку текста (в дополнение к полноэкранному караоке)" : "Where to show active lyric line (in addition to fullscreen mode)");
    setTxt("#lbl-w-lm-player", ru ? "В плеере" : "In Player");
    setTxt("#lbl-w-lm-comp", ru ? "Над полем ввода" : "Above Composer");
    setTxt("#lbl-w-lm-hide", ru ? "Скрыть" : "Hidden");
    setTxt("#t-w-clypos", ru ? "Позиция строки относительно бита" : "Line Position vs Beat Bar");
    setTxt("#lbl-w-cly-overlay", ru ? "Поверх волны бита" : "Over Beat Wave");
    setTxt("#lbl-w-cly-above", ru ? "Над волной бита" : "Above Beat Wave");
    setTxt("#t-w-clysize", ru ? "Размер строки над полем ввода" : "Composer Line Size");
    setTxt("#t-w-compfont", ru ? "Шрифт строки над полем ввода" : "Composer Line Font");
    setTxt("#t-w-fs-heading", ru ? "Синхронизация и полноэкранное караоке" : "Timing Sync & Fullscreen Karaoke");
    setTxt("#t-w-loffset", ru ? "Синхронизация текста (все режимы)" : "Lyrics Timing Offset (All Modes)");
    setTxt("#t-w-lsize", ru ? "Размер текста (полноэкранный режим)" : "Lyrics Size (Fullscreen Mode)");
    setTxt("#t-w-lalign", ru ? "Выравнивание (полноэкранный режим)" : "Lyrics Alignment (Fullscreen Mode)");
    setTxt("#lbl-w-la-center", ru ? "По центру" : "Center");
    setTxt("#lbl-w-la-left", ru ? "Слева" : "Left");

    setTxt("#t-cat-w-chat", ru ? "Чат и поле ввода" : "Chat & Composer");
    setTxt("#t-w-ctx", ru ? "Индикатор контекстного окна" : "Context Window Ring");
    setTxt("#t-w-ctx-sub", ru ? "Круговое кольцо заполнения контекста рядом с полем ввода" : "Circular token usage gauge beside chat composer");
    setTxt("#t-w-ctx-pct", ru ? "Процент внутри кольца" : "Percentage Inside Ring");
    setTxt("#t-w-ctx-pct-sub", ru ? "Отображает точное числовое значение заполнения" : "Displays numeric context fill percentage inside ring");
    setTxt("#t-w-pulse", ru ? "Agent Pulse (подсветка поля ввода)" : "Agent Pulse (Composer Status Glow)");
    setTxt("#t-w-pulse-sub", ru ? "Статусная рамка поля ввода: зелёная — готов, голубая — думает, янтарная — ожидает ввода" : "Status frame: green ready, cyan thinking, amber waiting approval");
    setTxt("#t-pulse-motion-conflict", ru ? "«Упрощённые анимации» отключает пульсацию и луч по рамке Agent Pulse (остаётся статичный цвет статуса)." : "Reduced Animations disables Agent Pulse beam/pulse animation (keeps static status frame).");
    setTxt("#btn-fix-pulse-motion", ru ? "Разрешить анимации" : "Allow animations");

    setTxt("#t-cat-w-sfx", ru ? "Интерфейсный звук (SFX)" : "Interface Sound (SFX)");
    setTxt("#t-w-sfx", ru ? "Звуковое сопровождение интерфейса" : "Enable Interface Sound Effects");
    setTxt("#t-w-sfx-sub", ru ? "Тактильные звуковые сигналы клавиатуры, кликов и событий агента" : "Tactile audio cues for typing, clicks & agent completion");
    setTxt("#t-w-sfx-profile", ru ? "Звуковой профиль" : "Sound Profile");
    setTxt("#lbl-w-sfx-soft", ru ? "Механика" : "Mechanical");
    setTxt("#lbl-w-sfx-glass", ru ? "Кристалл" : "Crystal");
    setTxt("#lbl-w-sfx-min", ru ? "Минимал" : "Minimal");
    setTxt("#t-w-sfx-vol", ru ? "Громкость звуков UI" : "UI SFX Volume");
    setTxt("#t-w-sfx-type", ru ? "Печать в поле ввода" : "Composer Typing");
    setTxt("#t-w-sfx-type-sub", ru ? "Лёгкий клавишный клик при наборе текста в чате" : "Keystroke sound cue while typing in chat input");
    setTxt("#t-w-sfx-ui", ru ? "Клики и переключатели" : "Buttons & Switches");
    setTxt("#t-w-sfx-ui-sub", ru ? "Отклик кнопок, вкладок и элементов настроек" : "Click feedback for controls, tabs and toggles");
    setTxt("#t-w-sfx-agent", ru ? "События агента" : "Agent Notifications");
    setTxt("#t-w-sfx-agent-sub", ru ? "Оповещения о завершении работы или запросе подтверждения" : "Audio chime on task completion or confirmation prompt");

    // Tab 4: Windows, Tabs & Privacy
    setTxt("#t-acc-unavail", ru ? "Модуль мультиаккаунтов не активен в текущем запуске." : "Multi-account manager is inactive in this session.");
    setTxt("#t-cat-acc-launch", ru ? "Запуск и сессии" : "Startup & Sessions");
    setTxt("#t-acc-startup", ru ? "Действие при старте приложения" : "Application Startup Mode");
    setTxt("#t-acc-startup-sub", ru ? "Какие профили открывать при запуске IDE" : "Which account windows to open when starting the IDE");
    setTxt("#lbl-acc-st-picker", ru ? "Выбор аккаунта" : "Account Picker");
    setTxt("#lbl-acc-st-primary", ru ? "Основной" : "Primary Account");
    setTxt("#lbl-acc-st-last", ru ? "Последний" : "Last Used");
    setTxt("#lbl-acc-st-all-open", ru ? "Все открытые" : "All open");
    setTxt("#t-acc-primary", ru ? "Основной профиль для быстрого входа" : "Primary Account Profile");
    setTxt("#t-acc-stop-close", ru ? "Завершать фоновый процесс при закрытии вкладки" : "Stop Background Server on Tab Close");
    setTxt("#t-acc-stop-close-sub", ru ? "Останавливает внутренний Language Server аккаунта ради экономии ОЗУ" : "Terminates account Language Server on tab close to free RAM");
    setTxt("#t-btn-picker", ru ? "Открыть окно выбора профиля" : "Open Account Picker");

    setTxt("#t-cat-acc-topbar", ru ? "Верхняя панель вкладок" : "Top Tab Bar");
    setTxt("#t-acc-topbar", ru ? "Показывать верхнюю панель вкладок" : "Show Top Tab Bar");
    setTxt("#t-acc-topbar-sub", ru ? "Отображает вкладки аккаунтов и верхний плеер; при выключении переключатель профилей переносится в сайдбар" : "Displays account tabs and top player; when off, profile switcher moves to sidebar");
    setTxt("#t-acc-tb-priority", ru ? "Приоритет ширины на верхней панели" : "Top Tab Bar Width Priority");
    setTxt("#t-acc-tb-priority-sub", ru ? "Какой блок сжимается последним на узких экранах" : "Which section resists shrinking first on narrow windows");
    setTxt("#lbl-acc-tbp-player", ru ? "Плеер и караоке" : "Player & Karaoke");
    setTxt("#lbl-acc-tbp-tabs", ru ? "Вкладки аккаунтов" : "Account Tabs");

    setTxt("#t-cat-privacy", ru ? "Режим приватности (стрим / запись экрана)" : "Privacy Mode (Stream / Screen Share)");
    setTxt("#t-priv", ru ? "Включить режим приватности" : "Enable Privacy Mode");
    setTxt("#t-priv-sub", ru ? "Скрывает email, аккаунты, пути проектов и чувствительный текст на экране" : "Blurs or masks emails, accounts, project paths & sensitive UI labels");
    setTxt("#t-priv-reveal", ru ? "Условие временного раскрытия" : "Temporary Reveal Condition");
    setTxt("#t-priv-rev-never", ru ? "Никогда" : "Never");
    setTxt("#t-priv-rev-mod", "Alt / Ctrl");
    setTxt("#t-priv-rev-hover", ru ? "Наведение" : "Hover");
    setTxt("#t-priv-style", ru ? "Стиль скрытия данных" : "Masking Style");
    setTxt("#t-priv-st-blur", ru ? "Размытие" : "Blur");
    setTxt("#t-priv-st-mask", ru ? "Плотная маска" : "Solid Mask");
    setTxt("#t-priv-paths", ru ? "Скрывать пути, имена файлов и заголовок окна" : "Hide File Paths, Names & Window Title");
    setTxt("#t-priv-paths-sub", ru ? "Маскирует открытые папки в дереве файлов и верхнем заголовке" : "Protects workspace folder names across file tree & title bar");

    // Tab 5: Hotkeys
    setTxt("#t-hk-unavail", ru ? "Глобальные горячие клавиши ОС недоступны в текущей сборке окна." : "OS global hotkeys module is unavailable in this window build.");
    setTxt("#t-cat-shortcuts", ru ? "Глобальные хоткеи ОС" : "OS Global Hotkeys");
    setTxt("#t-acc-gshortcuts", ru ? "Включить глобальные сочетания клавиш" : "Enable Global Shortcuts");
    setTxt("#t-acc-gshortcuts-sub", ru ? "Работают поверх любых окон системы (с учётом занятых ОС комбинаций)" : "Work across other desktop windows where OS permits registration");
    const tabLbl = $("#t-acc-gs-tabs");
    if (tabLbl) setSafeInnerHtml(tabLbl, (ru ? "Переключение аккаунтов " : "Switch Accounts ") + "<kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>1..9</kbd>");
    setTxt("#t-acc-gs-tabs-sub", ru ? "Мгновенный переход к профилю по номеру или стрелками влево/вправо" : "Direct jump to profile by slot or Left/Right arrows");
    const privLbl = $("#t-acc-gs-privacy");
    if (privLbl) setSafeInnerHtml(privLbl, (ru ? "Режим приватности " : "Toggle Privacy ") + "<kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>P</kbd>");
    setTxt("#t-acc-gs-privacy-sub", ru ? "Быстрое включение и отключение маскировки во время созвона" : "Instant toggle of screen-sharing masking during calls");
    const sumLbl = $("#t-acc-gs-summon");
    if (sumLbl) setSafeInnerHtml(sumLbl, (ru ? "Вызов окна IDE " : "Show / Minimize Window ") + "<kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>Space</kbd>");
    setTxt("#t-acc-gs-summon-sub", ru ? "Разворачивает окно на передний план или сворачивает обратно" : "Brings IDE window forward or minimizes when already focused");

    // Tab 6: Performance
    setTxt("#t-cat-perf-preset", ru ? "Профиль энергосбережения" : "Resource Preset");
    setTxt("#t-perf-preset", ru ? "Быстрый профиль ресурсов GPU/CPU" : "Quick GPU/CPU Profile");
    setTxt("#t-perf-preset-sub", ru ? "Переключает параметры ниже; при ручной корректировке режим помечается как «Пользовательский»" : "Configures switches below; manual overrides automatically display as Custom");
    setTxt("#lbl-perf-quality", ru ? "Макс. качество" : "Max Quality");
    setTxt("#lbl-perf-balanced", ru ? "Баланс" : "Balanced");
    setTxt("#lbl-perf-eco", ru ? "Экономия ресурсов" : "Power Saver");

    setTxt("#t-cat-perf-video", ru ? "Видео-обои и фоновые паузы" : "Video Wallpaper & Pausing");
    setTxt("#t-perf-solid-bg", ru ? "Выбран однотонный фон — декодирование видео-обоев уже полностью остановлено." : "Solid color background is active — video wallpaper decoding is already stopped.");
    setTxt("#t-p-static", ru ? "Статичный кадр вместо видео" : "Static Poster Frame Instead of Video");
    setTxt("#t-p-static-sub", ru ? "Останавливает только воспроизведение видео-обоев (фиксированный постер), не отключая погоду и параллакс" : "Renders video wallpapers as a still frame without pausing weather or parallax");
    setTxt("#t-p-modal", ru ? "Пауза видео при открытых настройках" : "Pause Video When Settings Open");
    setTxt("#t-p-modal-sub", ru ? "Снижает нагрузку, пока открыто окно персонализации" : "Frees GPU bandwidth while the Personalization modal is visible");
    setTxt("#t-p-blur", ru ? "Пауза видео и эффектов в неактивном окне" : "Pause Video & Effects on Window Blur");
    setTxt("#t-p-blur-sub", ru ? "Ставит видео-обои, параллакс и погоду на паузу при сворачивании или потере фокуса ОС" : "Pauses video wallpapers, parallax and weather when IDE loses OS focus");

    setTxt("#t-cat-perf-motion", ru ? "Анимации интерфейса" : "UI Animations");
    setTxt("#t-p-motion", ru ? "Упрощённые анимации" : "Reduced Animations");
    setTxt("#t-p-motion-sub", ru ? "Отключает плавные переходы, параллакс, погодные частицы, волны бита и пульсацию Agent Pulse" : "Disables UI transitions, parallax, weather particles, beat waves & Agent Pulse glow");

    setTxt("#t-cat-perf-dev", ru ? "Инструменты разработчика" : "Developer Tools");
    setTxt("#t-p-devmode", ru ? "Режим разработчика (Dev Tools)" : "Developer Mode (Dev Tools)");
    setTxt("#t-p-devmode-sub", ru ? "Включает плавающую Dev-панель, DOM-дамп, Hot-Reload стилей с диска и инспектор" : "Enables floating Dev Dock, raw DOM dump, disk CSS/HTML hot-reload & glass inspector");
    setTxt("#t-dev-dump", ru ? "DOM-дамп" : "DOM Dump");
    setTxt("#t-dev-reload", ru ? "Hot-Reload стилей" : "Hot-Reload UI");
    setTxt("#t-dev-inspect", ru ? "Hover-инспектор" : "Hover Inspector");
    setTxt("#t-dev-resample", ru ? "Переснять акцент" : "Resample Accent");
    setTip("#btn-dev-dump", ru ? "Сохранить полный DOM-дамп и конфиг в dev_dumps/ (Ctrl+Alt+Shift+D)" : "Save raw DOM dump & configs into dev_dumps/ (Ctrl+Alt+Shift+D)");
    setTip("#btn-dev-reload", ru ? "Перезагрузить CSS/HTML с диска из customization/agy/ (Ctrl+Alt+Shift+R)" : "Hot-reload CSS/HTML from customization/agy/ on disk (Ctrl+Alt+Shift+R)");
    setTip("#btn-dev-inspect", ru ? "Подсветить элемент под курсором и его стили/блюр (Ctrl+Alt+Shift+I)" : "Inspect element classes, radius, backdrop-filter & blockers (Ctrl+Alt+Shift+I)");
    setTip("#btn-dev-resample", ru ? "Заново снять адаптивный акцент и яркость с текущих обоев" : "Re-sample adaptive accent & luminance from active wallpaper");

    setTxt("#btn-dock-dump", ru ? "DOM-дамп" : "DOM Dump");
    setTxt("#btn-dock-reload", "Hot-Reload");
    setTxt("#btn-dock-inspect", ru ? "Инспектор" : "Inspector");
    setTxt("#btn-dock-resample", ru ? "Акцент" : "Accent");
    setTip("#btn-dock-dump", ru ? "Полный DOM-дамп в dev_dumps/ (Ctrl+Alt+Shift+D)" : "Save raw DOM dump to dev_dumps/ (Ctrl+Alt+Shift+D)");
    setTip("#btn-dock-reload", ru ? "Hot-Reload стилей с диска (Ctrl+Alt+Shift+R)" : "Hot-reload disk styles (Ctrl+Alt+Shift+R)");
    setTip("#btn-dock-inspect", ru ? "Инспектор стекла и стилей (Ctrl+Alt+Shift+I)" : "Glass & styles inspector (Ctrl+Alt+Shift+I)");
    setTip("#btn-dock-resample", ru ? "Переснять акцент и яркость обоев" : "Re-sample adaptive accent from wallpaper");
    setTip("#btn-dev-dock-min", ru ? "Свернуть / развернуть панель" : "Collapse / expand Dev Dock");
    setTip("#btn-dev-dock-close", ru ? "Отключить режим разработчика" : "Disable Developer Mode");
}

function setLanguage(lang) {
    const next = lang === "en" ? "en" : "ru";
    if (state.lang === next) return;
    state.lang = next;
    applyPanelTranslations();
    syncControlsFromState();
    saveState(true);
    window.dispatchEvent(new CustomEvent("agy-set-lang", { detail: { lang: state.lang } }));
}

let modalSyncDirty = false;
const dirtyModalTabs = new Set(["wallpapers", "theme", "widgets", "accounts", "hotkeys", "perf"]);
let lastVideoListSig = "";
let inactiveTabsSyncTimer = null;

function markAllModalTabsDirty() {
    modalSyncDirty = true;
    for (const t of VALID_TABS) dirtyModalTabs.add(t);
}

function switchTab(tab, opts = null) {
    const prevTab = state.activeTab;
    const target = VALID_TABS.has(tab) ? tab : "wallpapers";
    state.activeTab = target;
    for (const el of $$(".nav-item")) {
        const isAct = el.dataset.tab === target;
        el.classList?.toggle("active", isAct);
        el.setAttribute?.("aria-selected", isAct ? "true" : "false");
    }
    for (const el of $$(".pane")) {
        el.classList?.toggle("active", el.id === "pane-" + target);
    }
    if (prevTab && prevTab !== target && backdrop?.classList?.contains("open") && !opts?.skipHeadSwap) {
        triggerSettingsHeadSwap();
    }
    const meta = getTabMeta(target);
    setTxt("#panel-title", meta.title);
    setTxt("#panel-sub", meta.sub);
    if (target === "wallpapers") renderVideoList($("#inp-search")?.value || "");
    if (target === "theme") {
        refreshPresetsFromServer();
    }
    if (target === "widgets") {
        window.dispatchEvent(new CustomEvent("agy-sfx-preload"));
        updateAudioStatusUi();
    }
    if (target === "accounts") {
        loadAccountsForTab();
    }
    if (target === "hotkeys") {
        syncShortcutsStatusFromServer();
    }
    if (target === "perf" && state.devModeEnabled) {
        refreshDevInfoFromServer();
    }
    syncControlsFromState(opts?.tabOnly ? opts : { tabOnly: target });
}

// ===== Primary Account Privacy Formatting =====
let cachedAccountsList = [];
function maskPrivacyEmail(email) {
    const s = String(email || "").trim();
    if (!s.includes("@")) return s;
    const at = s.indexOf("@");
    const local = s.slice(0, at);
    const domain = s.slice(at + 1);
    const lShow = local.slice(0, Math.min(2, local.length));
    const dParts = domain.split(".");
    const d0 = dParts[0] || "";
    const rest = dParts.length > 1 ? "." + dParts.slice(1).join(".") : "";
    return lShow + "***@" + d0.slice(0, 1) + "***" + rest;
}
function maskPrivacyName(name) {
    const s = String(name || "").trim();
    if (!s) return "";
    return s.slice(0, Math.min(2, s.length)) + "***";
}
function isPrimaryAccLabelSensitive(acc, text) {
    const raw = String(text || "").trim();
    if (!raw) return false;
    if (raw.includes("@")) return true;
    const email = String(acc?.email || "").trim();
    if (email && email.includes("@")) return true;
    const name = String(acc?.name || acc?.label || "").trim();
    if (name && raw === name && !/^(по умолчанию|default|аккаунт|account\s+\d+)$/i.test(raw)) return true;
    return false;
}
function formatPrimaryAccountOption(acc) {
    const email = String(acc?.email || "").trim();
    const disp = String(acc?.displayName || acc?.label || acc?.name || "").trim();
    const fallback = String(acc?.id || "");
    if (!state.privacyMode) {
        if (disp && email && disp !== email && !disp.includes(email)) return disp + " (" + email + ")";
        return disp || email || fallback;
    }
    if (email) {
        const maskedEm = maskPrivacyEmail(email);
        if (disp && disp !== email) return maskPrivacyName(disp) + " (" + maskedEm + ")";
        return maskedEm;
    }
    if (disp) return maskPrivacyName(disp);
    return fallback;
}
function renderPrimaryAccountOptionContent(targetEl, acc) {
    if (!targetEl) return;
    targetEl.textContent = "";
    const email = String(acc?.email || "").trim();
    const disp = String(acc?.displayName || acc?.label || acc?.name || "").trim();
    const raw = (disp && email && disp !== email && !disp.includes(email))
        ? (disp + " (" + email + ")")
        : (disp || email || String(acc?.id || ""));
    if (!state.privacyMode || !isPrimaryAccLabelSensitive(acc, raw)) {
        targetEl.textContent = formatPrimaryAccountOption(acc);
        return;
    }
    const style = state.privacyHideStyle || "blur";
    if (style === "mask") {
        targetEl.textContent = formatPrimaryAccountOption(acc);
        return;
    }
    const emailMatch = raw.match(/^(.+?)\s*\(([^()\s]+@[^()\s]+)\)$/);
    if (emailMatch) {
        const namePart = emailMatch[1];
        const emailPart = emailMatch[2];
        if (!/^(аккаунт|account|по умолчанию|default)/i.test(namePart.trim())) {
            const spName = document.createElement("span");
            spName.setAttribute("data-agy-spoiler", "1");
            spName.setAttribute("data-agy-spoiler-wrap", "1");
            spName.textContent = namePart;
            targetEl.appendChild(spName);
        } else {
            targetEl.appendChild(document.createTextNode(namePart));
        }
        targetEl.appendChild(document.createTextNode(" ("));
        const spEmail = document.createElement("span");
        spEmail.setAttribute("data-agy-spoiler", "1");
        spEmail.setAttribute("data-agy-spoiler-wrap", "1");
        spEmail.textContent = emailPart;
        targetEl.appendChild(spEmail);
        targetEl.appendChild(document.createTextNode(")"));
        return;
    }
    const sp = document.createElement("span");
    sp.setAttribute("data-agy-spoiler", "1");
    sp.setAttribute("data-agy-spoiler-wrap", "1");
    sp.textContent = raw;
    targetEl.appendChild(sp);
}
function renderPrimaryAccountSelect() {
    const lbl = $("#cs-primary-acc-lbl");
    const menu = $("#cs-primary-acc-menu");
    if (!lbl || !menu) return;
    const ru = isRu();
    const accounts = cachedAccountsList.length
        ? cachedAccountsList
        : [{ id: state.primaryAccountId || "default", label: state.primaryAccountId === "default" ? (ru ? "По умолчанию" : "Default") : state.primaryAccountId }];
    const activeAcc = accounts.find((a) => a.id === state.primaryAccountId) || accounts[0];
    renderPrimaryAccountOptionContent(lbl, activeAcc);
    menu.textContent = "";
    for (const acc of accounts) {
        const opt = document.createElement("button");
        opt.type = "button";
        opt.className = "cselect-opt" + (acc.id === activeAcc.id ? " active" : "");
        opt.setAttribute("role", "option");
        opt.dataset.accId = acc.id;
        renderPrimaryAccountOptionContent(opt, acc);
        opt.onclick = () => {
            state.primaryAccountId = acc.id;
            closeAllCselectMenus();
            syncControlsFromState();
            saveState(true);
        };
        menu.appendChild(opt);
    }
}
let accountsTabDirty = false;
let _accountsTabLoadSeq = 0;
function loadAccountsForTab() {
    if (!EXT_ACCOUNTS_ENABLED) return;
    const seq = ++_accountsTabLoadSeq;
    accountsTabDirty = false;
    apiFetch("/accounts/list")
        .then((r) => r.json())
        .then((data) => {
            if (seq !== _accountsTabLoadSeq) return;
            if (Array.isArray(data?.accounts)) {
                cachedAccountsList = data.accounts;
                renderPrimaryAccountSelect();
            }
        })
        .catch(() => {});
}

// ===== Weather Live Status & Global Shortcuts Banner =====
let lastShortcutsStatus = null;
function formatWeatherEffectLabel(effect, ru) {
    const mapRu = { clear: "Ясно", rain: "Дождь", storm: "Гроза", snow: "Снег", wind: "Ветер", fog: "Туман" };
    const mapEn = { clear: "Clear", rain: "Rain", storm: "Storm", snow: "Snow", wind: "Wind", fog: "Fog" };
    return (ru ? mapRu : mapEn)[effect] || String(effect || "—");
}
function updateWeatherLiveBadge() {
    const el = $("#t-weather-live-status");
    if (!el) return;
    const ru = isRu();
    const city = typeof state.weatherCity === "string" ? state.weatherCity.trim() : "";
    if (!city) {
        el.textContent = ru ? "Укажите город для автоматического режима" : "Enter a city name for automatic weather";
        return;
    }
    if (!liveWeatherMeta) {
        el.textContent = ru ? ("Загрузка прогноза для «" + city + "»…") : ("Fetching forecast for \"" + city + "\"…");
        return;
    }
    if (!liveWeatherMeta.ok) {
        const err = String(liveWeatherMeta.error || "network_error");
        if (err === "city_not_found") el.textContent = ru ? ("Город «" + city + "» не найден") : ("City \"" + city + "\" not found");
        else if (err === "city_required") el.textContent = ru ? "Укажите город" : "Enter city";
        else el.textContent = ru ? ("Open-Meteo недоступен (" + err + ")") : ("Open-Meteo unavailable (" + err + ")");
        return;
    }
    const loc = [liveWeatherMeta.city || city, liveWeatherMeta.country].filter(Boolean).join(", ");
    const temp = Number.isFinite(Number(liveWeatherMeta.tempC)) ? (" " + (liveWeatherMeta.tempC > 0 ? "+" : "") + liveWeatherMeta.tempC + "°C") : "";
    const effTxt = formatWeatherEffectLabel(liveWeatherMeta.effect, ru);
    const windTxt = Number.isFinite(Number(liveWeatherMeta.windKmh)) ? (" · " + Math.round(liveWeatherMeta.windKmh) + (ru ? " км/ч" : " km/h")) : "";
    el.textContent = loc + ":" + temp + " — " + effTxt + windTxt;
}
function renderShortcutsStatusBanner() {
    const banner = $("#acc-gshortcuts-status");
    if (!banner) return;
    const ru = isRu();
    if (!state.globalShortcutsEnabled) {
        banner.className = "info-banner";
        banner.textContent = ru ? "Глобальные сочетания клавиш отключены." : "Global hotkeys are disabled.";
        return;
    }
    if (!lastShortcutsStatus) {
        banner.className = "info-banner";
        banner.textContent = ru ? "Проверка регистрации хоткеев в ОС…" : "Checking OS hotkey registration…";
        return;
    }
    if (lastShortcutsStatus.available === false) {
        banner.className = "info-banner warn";
        banner.textContent = ru ? "ОС globalShortcut API недоступен в этой среде." : "OS globalShortcut API unavailable in this environment.";
        return;
    }
    const conflicts = Array.isArray(lastShortcutsStatus.conflicts) ? lastShortcutsStatus.conflicts : [];
    const items = Array.isArray(lastShortcutsStatus.items) ? lastShortcutsStatus.items : [];
    const activeCount = items.filter((it) => it && it.registered).length;
    if (conflicts.length > 0) {
        banner.className = "info-banner warn";
        banner.textContent = (ru ? "Конфликт (занято ОС/другим приложением): " : "Occupied by OS or another app: ") + conflicts.join(", ");
        return;
    }
    banner.className = "info-banner ok";
    banner.textContent = ru
        ? ("Активных глобальных комбинаций: " + activeCount)
        : ("Registered global hotkeys: " + activeCount);
}
function syncShortcutsStatusFromServer() {
    apiFetch("/shortcuts/status")
        .then((r) => r.json())
        .then((data) => {
            if (data && typeof data === "object") {
                lastShortcutsStatus = data;
                renderShortcutsStatusBanner();
            }
        })
        .catch(() => {});
}

// ===== Wallpaper List, Preview & Playback =====
function formatDur(s) {
    if (!Number.isFinite(Number(s)) || s <= 0) return "";
    const n = Math.round(Number(s));
    const m = Math.floor(n / 60);
    const sec = n % 60;
    return m + ":" + (sec < 10 ? "0" : "") + sec;
}
function getCurrentWallpaperItem() {
    return state.videos[state.currentIndex] || state.allVideos.find((v) => v.id === state.currentId) || null;
}

function captureBgVideoPoster() {
    try {
        if (!bgVideo || !bgVideo.videoWidth || !bgVideo.videoHeight) return "";
        const w = Math.min(480, bgVideo.videoWidth);
        const h = Math.max(1, Math.round(w * (bgVideo.videoHeight / bgVideo.videoWidth)));
        const c = document.createElement("canvas");
        c.width = w;
        c.height = h;
        const ctx = c.getContext("2d");
        if (!ctx) return "";
        ctx.drawImage(bgVideo, 0, 0, w, h);
        return c.toDataURL("image/jpeg", 0.78);
    } catch {
        return "";
    }
}

function syncPreviewMedia() {
    if (!previewVideo || !previewImg) return;
    if (!backdrop?.classList?.contains("open") || state.activeTab !== "wallpapers" || resolveBgModeLocal() !== "wallpaper") {
        try { previewVideo.pause?.(); previewVideo.removeAttribute?.("src"); previewVideo.load?.(); } catch {}
        if (previewVideo.style) previewVideo.style.display = "none";
        if (previewImg.style) previewImg.style.display = "none";
        try { previewImg.removeAttribute?.("src"); } catch {}
        return;
    }
    const cur = getCurrentWallpaperItem();
    const isStatic = isStaticWallpaperItem(cur);
    if (!currentStreamUrl) {
        try { previewVideo.pause?.(); } catch {}
        if (previewVideo.style) previewVideo.style.display = "none";
        if (previewImg.style) previewImg.style.display = "none";
        return;
    }
    if (isStatic) {
        try { previewVideo.pause?.(); previewVideo.removeAttribute?.("src"); } catch {}
        if (previewVideo.style) {
            previewVideo.style.display = "none";
            previewVideo.style.opacity = "0";
        }
        if (previewImg.style) {
            previewImg.style.display = "block";
            previewImg.style.opacity = "1";
        }
        if (previewImg.src !== currentStreamUrl) previewImg.src = currentStreamUrl;
        return;
    }
    if (state.staticWallpaperMode) {
        const poster = captureBgVideoPoster();
        if (poster) {
            try { previewVideo.pause?.(); previewVideo.removeAttribute?.("src"); } catch {}
            if (previewVideo.style) {
                previewVideo.style.display = "none";
                previewVideo.style.opacity = "0";
            }
            if (previewImg.style) {
                previewImg.style.display = "block";
                previewImg.style.opacity = "1";
            }
            previewImg.src = poster;
        } else {
            if (previewImg.style) {
                previewImg.style.display = "none";
                previewImg.style.opacity = "0";
            }
            if (previewVideo.style) {
                previewVideo.style.display = "block";
                previewVideo.style.opacity = "1";
            }
            previewVideo.muted = true;
            if (previewVideo.src !== currentStreamUrl) previewVideo.src = currentStreamUrl;
            previewVideo.onloadeddata = () => {
                previewVideo.onloadeddata = null;
                try { previewVideo.pause?.(); } catch {}
            };
        }
        return;
    }
    if (previewImg.style) {
        previewImg.style.display = "none";
        previewImg.style.opacity = "0";
    }
    if (previewVideo.style) {
        previewVideo.style.display = "block";
        previewVideo.style.opacity = "1";
    }
    previewVideo.muted = true;
    if (previewVideo.src !== currentStreamUrl) previewVideo.src = currentStreamUrl;
    previewVideo.playbackRate = state.playbackRate;
    if (!state.paused) previewVideo.play?.().catch?.(() => {});
    else try { previewVideo.pause?.(); } catch {}
}

function updatePanelBlurHint() {
    if (!modalUiReady) return;
    const ru = isRu();
    const blurSlider = $("#r-panel-blur");
    const effectiveOff = Boolean(state.reduceBackdropBlur || Number(state.panelBlurPx) <= 0);
    const val = effectiveOff ? 0 : Math.max(0, Math.min(32, Math.round(Number(state.panelBlurPx ?? 20))));
    if ($("#r-panel-blur")) $("#r-panel-blur").disabled = false;
    setR("#r-panel-blur", val, "#v-panel-blur", effectiveOff ? (ru ? "Выкл (0 px)" : "Off (0 px)") : (val + " px"));
    const alphaPct = panelAlphaToPct(state.panelAlpha);
    setHidden("#banner-blur-alpha-skip", effectiveOff || alphaPct < 96);
}

function updateTitleDisplay(itemObj, statusPrefix = "") {
    const ru = isRu();
    const nm = itemObj ? itemObj.name : (ru ? "Нет обоев" : "No wallpapers");
    if (previewName) previewName.textContent = statusPrefix ? (statusPrefix + nm) : nm;
    if (previewInfo) {
        if (!itemObj) previewInfo.textContent = "—";
        else {
            const parts = [itemObj.kind === "video" ? (ru ? "Видео" : "Video") : (ru ? "Фото" : "Image")];
            if (itemObj.width && itemObj.height) parts.push(itemObj.width + "×" + itemObj.height);
            const dur = formatDur(itemObj.duration);
            if (dur) parts.push(dur);
            previewInfo.textContent = parts.join(" · ");
        }
    }
}

function updateLumaBadge() {}

// ===== Color Palette & Picker =====
function getColorEditMode() {
    return (state.colorEditMode === "light" || state.colorEditMode === "dark")
        ? state.colorEditMode
        : resolveEffectiveThemeMode();
}
function setColorEditMode(m) {
    if (m === "light" || m === "dark") state.colorEditMode = m;
}
function hexToHsl(hex) {
    const r = parseInt(hex.slice(1, 3), 16) / 255;
    const g = parseInt(hex.slice(3, 5), 16) / 255;
    const b = parseInt(hex.slice(5, 7), 16) / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    let h = 0, s = 0, l = (max + min) / 2;
    if (max !== min) {
        const d = max - min;
        s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
        if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
        else if (max === g) h = ((b - r) / d + 2) / 6;
        else h = ((r - g) / d + 4) / 6;
    }
    return [Math.round(h * 360), Math.round(s * 100), Math.round(l * 100)];
}
function hslToHex(h, s, l) {
    h /= 360; s /= 100; l /= 100;
    const f = (n) => {
        const k = (n + h * 12) % 12;
        const a = s * Math.min(l, 1 - l);
        const col = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
        return Math.round(255 * col).toString(16).padStart(2, "0");
    };
    return "#" + f(0) + f(8) + f(4);
}
function hsvToRgb(h, s, v) {
    const f = (n) => {
        const k = (n + h / 60) % 6;
        return Math.round(255 * (v - v * s * Math.max(Math.min(k, 4 - k, 1), 0)));
    };
    return "#" + f(5).toString(16).padStart(2, "0") + f(3).toString(16).padStart(2, "0") + f(1).toString(16).padStart(2, "0");
}
function rgbToHsv(hex) {
    const r = parseInt(hex.slice(1, 3), 16) / 255;
    const g = parseInt(hex.slice(3, 5), 16) / 255;
    const b = parseInt(hex.slice(5, 7), 16) / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    let h = 0;
    if (d !== 0) {
        if (max === r) h = 60 * (((g - b) / d) % 6);
        else if (max === g) h = 60 * ((b - r) / d + 2);
        else h = 60 * ((r - g) / d + 4);
    }
    if (h < 0) h += 360;
    return [h, max === 0 ? 0 : d / max, max];
}

let cpTarget = null;
let cpHsv = [215, 0.75, 0.95];
function renderPickerThumbs() {
    if (!cpSv || !cpHue || !cpSvThumb || !cpHueThumb) return;
    const [h, s, v] = cpHsv;
    cpSv.style.backgroundColor = "hsl(" + Math.round(h) + ", 100%, 50%)";
    cpSvThumb.style.left = (s * 100) + "%";
    cpSvThumb.style.top = ((1 - v) * 100) + "%";
    cpHueThumb.style.left = ((h / 360) * 100) + "%";
}
function getTargetHex(target, editMode) {
    const prof = getThemeColorProfile(editMode);
    if (target === "bg") return prof.bgHex;
    if (target === "text") return prof.textHex;
    return prof.accentHex;
}
function applyTargetHex(target, editMode, cleanHex) {
    const isL = editMode === "light";
    if (target === "bg") {
        if (isL) { state.lightUseCustomBg = true; state.lightCustomBgHex = cleanHex; }
        else { state.darkUseCustomBg = true; state.darkCustomBgHex = cleanHex; }
    } else if (target === "text") {
        if (isL) { state.lightUseCustomText = true; state.lightCustomTextHex = cleanHex; }
        else { state.darkUseCustomText = true; state.darkCustomTextHex = cleanHex; }
    } else if (target === "accent") {
        state.adaptiveAccent = false;
        state.customAccentHex = cleanHex;
        if (isL) state.lightCustomAccentHex = cleanHex;
        else state.darkCustomAccentHex = cleanHex;
    }
    if (cpHex) cpHex.value = cleanHex;
    if (cpPreview) cpPreview.style.background = cleanHex;
    scheduleVisualUpdate({ tokens: true, deferDomSync: true });
    syncColorSummaryUi();
}
function openColorPicker(target) {
    if (!cpPop) return;
    if (cpTarget === target && cpPop.classList.contains("open")) {
        closeColorPicker();
        return;
    }
    cpTarget = target;
    for (const b of $$(".color-btn")) b.classList?.toggle("active", b.dataset.target === target);
    const editMode = getColorEditMode();
    const ru = isRu();
    const labels = {
        bg: ru ? "Цвет фона панелей" : "Panel Background",
        text: ru ? "Цвет основного текста" : "Primary Text Color",
        accent: ru ? "Акцентный цвет" : "Accent Color",
    };
    if (cpTitle) cpTitle.textContent = (labels[target] || "") + " (" + (editMode === "light" ? (ru ? "Светлая" : "Light") : (ru ? "Тёмная" : "Dark")) + ")";
    const hex = getTargetHex(target, editMode);
    cpHsv = rgbToHsv(isHex6(hex) ? hex : "#60a5fa");
    renderPickerThumbs();
    if (cpHex) cpHex.value = hex;
    if (cpPreview) cpPreview.style.background = hex;
    setTxt("#btn-cp-reset-one", target === "accent" && state.wallpaperEnabled !== false ? (ru ? "Авто" : "Auto") : (ru ? "По умолчанию" : "Default"));
    setOpenAnimated(cpPop, true, "open", "closing", 160);
}
function closeColorPicker() {
    cpTarget = null;
    setOpenAnimated(cpPop, false, "open", "closing", 130);
    for (const b of $$(".color-btn")) b.classList?.remove("active");
}
function syncColorSummaryUi() {
    const ru = isRu();
    const effMode = resolveEffectiveThemeMode();
    const editMode = getColorEditMode();
    const prof = getThemeColorProfile(editMode);
    const plainBg = state.wallpaperEnabled === false;
    const usingAutoAcc = !plainBg && !!state.adaptiveAccent;

    for (const b of $$("#seg-color-edit button[data-cedit]")) {
        b.classList?.toggle("active", b.dataset.cedit === editMode);
    }
    const mismatch = editMode !== effMode;
    setHidden("#color-edit-banner", !mismatch);
    if (mismatch) {
        const msg = editMode === "light"
            ? (ru ? "Вы редактируете светлую палитру, сейчас активна тёмная — изменения применятся при переключении темы." : "Editing Light palette while Dark theme is active — changes take effect when switching theme.")
            : (ru ? "Вы редактируете тёмную палитру, сейчас активна светлая — изменения применятся при переключении темы." : "Editing Dark palette while Light theme is active — changes take effect when switching theme.");
        setTxt("#color-edit-banner-txt", msg);
    }

    if ($("#prev-bg")) $("#prev-bg").style.background = prof.bgHex;
    if ($("#prev-text")) $("#prev-text").style.background = prof.textHex;
    if ($("#prev-accent")) {
        const shownAcc = usingAutoAcc
            ? ("rgb(" + (state.adaptiveRgb || hexToRgbTriplet(prof.accentHex, BASE_THEME.accentRgb)) + ")")
            : prof.accentHex;
        $("#prev-accent").style.background = shownAcc;
    }

    setTxt("#badge-bg", prof.useBg ? (ru ? "Свой" : "Custom") : (ru ? "Авто" : "Auto"));
    setTxt("#badge-text", prof.useText ? (ru ? "Свой" : "Custom") : (ru ? "Авто" : "Auto"));
    setTxt("#badge-accent", usingAutoAcc ? (ru ? "Авто" : "Auto") : (ru ? "Свой" : "Custom"));

    const swBox = $("#swatches");
    if (swBox) swBox.classList?.toggle("muted-auto", usingAutoAcc);
    for (const s of $$("#swatches .swatch")) {
        const activeHex = !usingAutoAcc && prof.accentHex?.toLowerCase() === s.dataset.hex?.toLowerCase();
        s.classList?.toggle("active", Boolean(activeHex));
    }

    if (plainBg) {
        setTxt("#t-accent-mode-hint", ru
            ? "Однотонный фон активен — используется выбранный вручную акцент и фон палитры."
            : "Solid background is active — manual palette accent & background are applied.");
    } else if (usingAutoAcc) {
        setTxt("#t-accent-mode-hint", ru
            ? "Включён авто-акцент из обоев; выбор свотча или цвета переключит акцент в ручной режим."
            : "Wallpaper Auto-Accent is active; picking any swatch or custom color switches to manual mode.");
    } else {
        setTxt("#t-accent-mode-hint", ru
            ? "Ручной акцент — оттенок зафиксирован выбранным цветом палитры."
            : "Manual accent — color stays fixed to the selected palette swatch.");
    }
}

const swatchBox = $("#swatches");
if (swatchBox) {
    for (const hex of ACCENT_SWATCHES) {
        const s = document.createElement("button");
        s.type = "button";
        s.className = "swatch";
        s.style.background = hex;
        s.dataset.hex = hex;
        s.setAttribute("data-agy-tip", hex);
        s.onclick = () => {
            applyTargetHex("accent", getColorEditMode(), hex);
            saveState(true);
        };
        swatchBox.appendChild(s);
    }
}

// ===== Fonts Drawer & Selectors =====
let lastFontOptionsSig = "";
let lastCompFontOptionsSig = "";
function getAllFontEntries() {
    const ru = isRu();
    const customs = (Array.isArray(state.customFonts) ? state.customFonts : []).map((f) => ({
        value: f.cssFamily ? ("'" + String(f.cssFamily).replace(/'/g, "") + "', sans-serif") : (f.cssValue || f.family),
        label: (f.family || f.fileName || "Custom") + (ru ? " (Свой)" : " (Custom)"),
        custom: true,
        fileName: f.fileName,
    }));
    const builtins = (Array.isArray(BUILTIN_FONTS) ? BUILTIN_FONTS : []).map((f) => ({
        value: f.cssValue || f.value || "",
        label: f.label,
        custom: false,
    })).filter((f) => Boolean(f.value));
    return [...customs, ...builtins];
}
function closeAllCselectMenus(exceptMenu = null) {
    for (const cs of $$(".cselect")) {
        const menu = cs.querySelector?.(".cselect-menu");
        if (exceptMenu && menu === exceptMenu) continue;
        if (menu) {
            setOpenAnimated(menu, false, "open", "closing", 125, (m) => {
                m.classList?.remove("flip-up");
            });
        }
        cs.classList?.remove("open");
    }
}
function toggleCselectMenu(menu) {
    if (!menu) return;
    const willOpen = !menu.classList?.contains("open");
    const parentCs = menu.closest?.(".cselect") || menu.parentNode;
    let shouldFlip = false;
    if (willOpen) {
        // Batch geometry reads BEFORE closeAllCselectMenus() DOM writes to prevent forced synchronous reflow
        try {
            const btnRect = parentCs?.getBoundingClientRect?.();
            const contentEl = parentCs?.closest?.(".content") || $("#panel");
            const boundRect = contentEl?.getBoundingClientRect?.() || { top: 0, bottom: window.innerHeight || 800 };
            if (btnRect) {
                const spaceBelow = Math.min(boundRect.bottom, window.innerHeight || 800) - btnRect.bottom;
                const spaceAbove = btnRect.top - Math.max(boundRect.top, 0);
                if (spaceBelow < 225 && spaceAbove > spaceBelow) shouldFlip = true;
            }
        } catch {}
    }
    closeAllCselectMenus(willOpen ? menu : null);
    if (willOpen) {
        menu.classList?.toggle("flip-up", shouldFlip);
        setOpenAnimated(menu, true, "open", "closing", 145);
        parentCs?.classList?.add("open");
    } else {
        setOpenAnimated(menu, false, "open", "closing", 125, (m) => {
            m.classList?.remove("flip-up");
        });
        parentCs?.classList?.remove("open");
    }
}
function renderFontOptions() {
    const lbl = $("#cs-font-lbl");
    const menu = $("#cs-font-menu");
    if (!lbl || !menu) return;
    const entries = getAllFontEntries();
    const curVal = state.uiFontChoice || (entries[0]?.value || "");
    const normFont = (s) => String(s || "").trim().toLowerCase().replace(/\s+/g, " ");
    const active = entries.find((e) => e.value === curVal || normFont(e.value) === normFont(curVal)) || entries[0];
    lbl.textContent = active ? active.label : curVal;
    const matchedVal = active ? active.value : curVal;
    const sig = entries.map((e) => e.value + "|" + e.label).join(";") + "::" + matchedVal;
    if (sig !== lastFontOptionsSig) {
        lastFontOptionsSig = sig;
        menu.textContent = "";
        for (const ent of entries) {
            const b = document.createElement("button");
            b.type = "button";
            b.className = "cselect-opt" + (ent.value === matchedVal ? " active" : "");
            b.setAttribute("role", "option");
            b.textContent = ent.label;
            b.style.fontFamily = ent.value;
            b.onclick = () => {
                state.uiFontChoice = ent.value;
                closeAllCselectMenus();
                renderFontOptions();
                applyVisualVars({ forceDomSync: true });
                saveState(true);
            };
            menu.appendChild(b);
        }
    }
    const drawer = $("#custom-fonts-drawer");
    const cfList = $("#custom-fonts-list");
    const customs = entries.filter((e) => e.custom);
    if (drawer && cfList) {
        drawer.style.display = customs.length > 0 ? "flex" : "none";
        const cfSig = customs.map((c) => c.fileName + "|" + c.label).join(";");
        if (drawer.dataset.cfSig === cfSig && (customs.length === 0 || cfList.children?.length === customs.length)) {
            return;
        }
        drawer.dataset.cfSig = cfSig;
        cfList.textContent = "";
        for (const f of customs) {
            const row = document.createElement("div");
            row.className = "cf-item";
            const nm = document.createElement("span");
            nm.textContent = f.label;
            const del = document.createElement("button");
            del.type = "button";
            del.className = "cf-del";
            del.textContent = isRu() ? "Удалить" : "Remove";
            del.setAttribute("data-agy-tip", isRu() ? "Удалить шрифт" : "Delete font");
            del.onclick = () => {
                apiFetch("/fonts/delete", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ fileName: f.fileName }),
                }).then((r) => r.json()).then((d) => {
                    if (d?.ok && Array.isArray(d.fonts)) {
                        registerCustomFonts(d.fonts);
                        if (state.uiFontChoice === f.value) {
                            state.uiFontChoice = DEFAULTS.uiFontChoice;
                            applyVisualVars();
                            saveState(true);
                        }
                        renderFontOptions();
                        renderComposerFontOptions();
                    }
                }).catch(() => {});
            };
            row.append(nm, del);
            cfList.appendChild(row);
        }
    }
}
function renderComposerFontOptions() {
    const lbl = $("#cs-w-compfont-lbl");
    const menu = $("#cs-w-compfont-menu");
    if (!lbl || !menu) return;
    const ru = isRu();
    const ex = getExtrasState() || {};
    const curVal = (!ex.composerLyricsFont || ex.composerLyricsFont === "system") ? "system" : ex.composerLyricsFont;
    const entries = [
        { value: "system", label: ru ? "Шрифт интерфейса" : "Interface font" },
        ...getAllFontEntries(),
    ];
    const active = entries.find((e) => e.value === curVal) || entries[0];
    lbl.textContent = active.label;
    const sig = entries.map((e) => e.value + "|" + e.label).join(";") + "::" + active.value;
    if (sig === lastCompFontOptionsSig) return;
    lastCompFontOptionsSig = sig;
    menu.textContent = "";
    for (const ent of entries) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "cselect-opt" + (ent.value === active.value ? " active" : "");
        b.setAttribute("role", "option");
        b.textContent = ent.label;
        if (ent.value && ent.value !== "system") b.style.fontFamily = ent.value;
        b.onclick = () => {
            closeAllCselectMenus();
            emitExtrasPref({ composerLyricsFont: ent.value });
            renderComposerFontOptions();
        };
        menu.appendChild(b);
    }
}

// ===== Performance Profile Detection & Conflict Helpers =====
function detectPerfPreset() {
    for (const [name, p] of Object.entries(PERF_PRESETS)) {
        if (
            Boolean(state.staticWallpaperMode) === p.staticWallpaperMode &&
            Boolean(state.pauseVideoInModal) === p.pauseVideoInModal &&
            Boolean(state.pauseVideoOnBlur) === p.pauseVideoOnBlur &&
            Boolean(state.reduceMotion) === p.reduceMotion
        ) {
            return name;
        }
    }
    return "custom";
}
function syncPerfSection() {
    const ru = isRu();
    const preset = detectPerfPreset();
    for (const b of $$("#seg-perf-preset button[data-perfpreset]")) {
        b.classList?.toggle("active", b.dataset.perfpreset === preset);
    }
    const badge = $("#perf-preset-badge");
    if (badge) {
        const names = {
            quality: ru ? "Макс. качество" : "Max Quality",
            balanced: ru ? "Баланс" : "Balanced",
            eco: ru ? "Экономия ресурсов" : "Power Saver",
            custom: ru ? "Пользовательский" : "Custom",
        };
        badge.textContent = names[preset] || names.custom;
        badge.classList?.toggle("custom", preset === "custom");
    }

    const modeNow = resolveBgModeLocal();
    const stopVideo = modeNow !== "wallpaper";
    if (stopVideo) {
        setTxt("#t-perf-solid-bg", modeNow === "shader"
            ? (ru ? "Включён живой фон — воспроизведение видео полностью остановлено." : "Live background is active — video playback is completely stopped.")
            : (ru ? "Выбран однотонный фон — декодирование видео-обоев уже полностью остановлено." : "Solid color background is active — video wallpaper decoding is already stopped."));
    }
    setHidden("#banner-perf-solid-bg", !stopVideo);
    setDepCollapsed("#card-perf-video", stopVideo);
    setDepCollapsed("#sec-perf-video-pause", Boolean(state.staticWallpaperMode));

    const ex = getExtrasState();
    const affectedMotion = [];
    if (state.parallaxEnabled) affectedMotion.push(ru ? "3D-параллакс" : "3D parallax");
    if (state.weatherMode && state.weatherMode !== "off") affectedMotion.push(ru ? "погода" : "weather");
    if (ex && ex.showPlayer && ex.eqPosition !== "hidden") affectedMotion.push(ru ? "волна бита" : "beat wave");
    if (ex && ex.agentPulse) affectedMotion.push("Agent Pulse");
    const showMotionWarn = Boolean(state.reduceMotion && affectedMotion.length > 0);
    setHidden("#banner-perf-motion-fx", !showMotionWarn);
    if (showMotionWarn) {
        setTxt("#t-perf-motion-fx", (ru ? "Подавлены эффекты: " : "Effects currently suppressed: ") + affectedMotion.join(", ") + ".");
    }
}

function syncWidgetsSection() {
    const ru = isRu();
    const ex = getExtrasState();
    const extAvailable = Boolean(ex);
    setHidden("#w-unavailable-banner", extAvailable);

    const mediaEnabled = extAvailable && window.__AGY_EXTRAS_BOOT__?.mediaEnabled !== false;
    const contextEnabled = extAvailable && window.__AGY_EXTRAS_BOOT__?.contextEnabled !== false;
    setHidden("#sec-w-player", !mediaEnabled);
    setHidden("#sec-w-chat", !extAvailable);
    setHidden("#sec-w-ctx-wrap", !contextEnabled);
    setHidden("#sec-w-sfx", !extAvailable);

    if (!ex) return;

    const playerOn = Boolean(ex.showPlayer);
    setSw("#sw-w-player", playerOn);
    setDepCollapsed("#sec-w-player-children", !playerOn);

    for (const b of $$("#seg-w-ppos button[data-ppos]")) {
        b.classList?.toggle("active", b.dataset.ppos === (ex.playerPosition || "tabbar"));
    }
    const pposHiddenConflict = Boolean(playerOn && (ex.playerPosition || "tabbar") === "tabbar" && state.showTopTabBar === false);
    setHidden("#banner-ppos-topbar-hidden", !pposHiddenConflict);

    setSw("#sw-w-hide-idle", !!ex.hidePlayerWhenIdle);
    const curPopMode = ex.widgetOpenMode || ex.playerOpenMode || (ex.hoverOpenPlayer ? "hover" : "click");
    for (const b of $$("#seg-w-pop button[data-pop]")) {
        b.classList?.toggle("active", b.dataset.pop === curPopMode);
    }

    const rawEqPos = ex.eqPosition || "composer";
    const eqPos = rawEqPos === "player" ? "header" : (rawEqPos === "hidden" ? "off" : rawEqPos);
    for (const b of $$("#seg-w-eq button[data-eqpos]")) {
        b.classList?.toggle("active", b.dataset.eqpos === eqPos);
    }
    setDepCollapsed("#sec-w-eq-size", eqPos !== "composer");
    const eqSz = ex.composerEqSize === "compact" ? "small" : (ex.composerEqSize || "small");
    for (const b of $$("#seg-w-eqsize button[data-eqsize]")) {
        b.classList?.toggle("active", b.dataset.eqsize === eqSz);
    }
    setHidden("#banner-eq-motion-conflict", !(playerOn && eqPos !== "off" && state.reduceMotion));

    const rawLm = ex.lyricsBarMode || "player";
    const lm = rawLm === "hidden" ? "off" : rawLm;
    for (const b of $$("#seg-w-lyricsmode button[data-lyricsmode]")) {
        b.classList?.toggle("active", b.dataset.lyricsmode === lm);
    }
    setDepCollapsed("#sec-w-comp-lyrics", lm !== "composer");
    setDepCollapsed("#sec-w-comp-ly-pos", !(lm === "composer" && eqPos === "composer"));
    for (const b of $$("#seg-w-complypos button[data-complypos]")) {
        b.classList?.toggle("active", b.dataset.complypos === (ex.composerLyricsPlacement || "overlay"));
    }
    const clySz = Number.isFinite(Number(ex.composerLyricsFontSize)) ? Number(ex.composerLyricsFontSize) : 15;
    setR("#r-w-cly-size", clySz, "#v-w-cly-size", clySz + " px");
    renderComposerFontOptions();

    const lOffset = Number.isFinite(Number(ex.lyricsOffsetSec)) ? Number(ex.lyricsOffsetSec) : 0;
    const lSize = Number.isFinite(Number(ex.lyricsFontSize)) ? Number(ex.lyricsFontSize) : 24;
    setR("#r-w-loffset", lOffset.toFixed(1), "#v-w-loffset", (lOffset > 0 ? "+" : "") + lOffset.toFixed(1) + (ru ? " с" : " s"));
    setR("#r-w-lsize", lSize, "#v-w-lsize", lSize + " px");
    for (const b of $$("#seg-w-lalign button[data-lalign]")) {
        b.classList?.toggle("active", b.dataset.lalign === (ex.lyricsAlign || "center"));
    }

    const ctxOn = Boolean(ex.showContextRing);
    setSw("#sw-w-ctx", ctxOn);
    setDepCollapsed("#row-w-ctx-pct", !ctxOn);
    setSw("#sw-w-ctx-pct", !!ex.showContextPercent);

    const pulseOn = Boolean(ex.agentPulse);
    setSw("#sw-w-pulse", pulseOn);
    setHidden("#banner-pulse-motion-conflict", !(pulseOn && state.reduceMotion));

    setSw("#sw-w-audio-spec", ex.audioSpectrumEnabled !== false);
    setSw("#sw-w-audio-pulse", ex.audioBorderPulseEnabled !== false);
    const aSens = Number.isFinite(Number(ex.audioSensitivity)) ? Math.max(0.2, Math.min(2.5, Number(ex.audioSensitivity))) : 1.0;
    setR("#r-w-audio-sens", aSens.toFixed(2), "#v-w-audio-sens", aSens.toFixed(2) + "x");
    updateAudioStatusUi();

    const sfxOn = Boolean(ex.sfxEnabled);
    setSw("#sw-w-sfx", sfxOn);
    setDepCollapsed("#sec-w-sfx-children", !sfxOn);
    for (const b of $$("#seg-w-sfx-profile button[data-sfxprofile]")) {
        b.classList?.toggle("active", b.dataset.sfxprofile === (ex.sfxProfile || "soft"));
    }
    const sfxVolPct = Math.round((Number.isFinite(Number(ex.sfxVolume)) ? Number(ex.sfxVolume) : 0.35) * 100);
    setR("#r-w-sfx-vol", sfxVolPct, "#v-w-sfx-vol", sfxVolPct + "%");
    setSw("#sw-w-sfx-typing", ex.sfxTyping !== false);
    setSw("#sw-w-sfx-ui", ex.sfxUiClicks !== false);
    setSw("#sw-w-sfx-agent", ex.sfxAgentEvents !== false);
}

// ===== Master Control Synchronization =====
let lastShaderGridLang = "";
let lastPresetsListSig = "";
function markOtherModalTabsDirty(keepTab) {
    for (const t of VALID_TABS) {
        if (t !== keepTab) dirtyModalTabs.add(t);
    }
    if (dirtyModalTabs.size > 0) modalSyncDirty = true;
}
function syncControlsFromState(opts = null) {
    if (!modalUiReady || !shadow) return;
    const tabOnly = typeof opts === "string"
        ? (VALID_TABS.has(opts) ? opts : "")
        : (opts && typeof opts.tabOnly === "string" && VALID_TABS.has(opts.tabOnly) ? opts.tabOnly : "");
    const shouldSyncTab = (t) => !tabOnly || tabOnly === t;
    const ru = isRu();
    const bgMode = resolveBgModeLocal();
    const wpOn = bgMode === "wallpaper";
    const shaderOn = bgMode === "shader";
    const solidOn = bgMode === "solid";
    const curItem = getCurrentWallpaperItem();

    // Tab 1: Background & Wallpapers
    if (shouldSyncTab("wallpapers")) {
        dirtyModalTabs.delete("wallpapers");
        for (const b of $$("#seg-bg-mode button[data-bgmode]")) {
            b.classList?.toggle("active", b.dataset.bgmode === bgMode);
        }
        setHidden("#banner-solid-bg", !solidOn);
        setHidden("#sec-wp-media-group", !wpOn);
        setHidden("#sec-wp-shader-group", !shaderOn);
        if (shaderOn) renderShaderPresetsGrid();
        setHidden("#banner-shader-custom", !(shaderOn && state.shaderPresetId === "custom"));
        setHidden("#banner-shader-motion", !(shaderOn && state.reduceMotion));
        const sSpeed = Math.max(0.1, Math.min(3.0, Number(state.shaderSpeed ?? 1.0) || 1.0));
        const sScale = Math.max(0.3, Math.min(3.0, Number(state.shaderScale ?? 1.0) || 1.0));
        const sReact = Math.round(Math.max(0, Math.min(1, Number.isFinite(Number(state.shaderReactivity)) ? Number(state.shaderReactivity) : 0.75)) * 100);
        setR("#r-shader-speed", sSpeed.toFixed(2), "#v-shader-speed", sSpeed.toFixed(2) + "x");
        setR("#r-shader-scale", sScale.toFixed(2), "#v-shader-scale", sScale.toFixed(2) + "x");
        setR("#r-shader-react", sReact, "#v-shader-react", sReact + "%");
        setR("#r-shader-dim", Math.round(state.dim * 100), "#v-shader-dim", Math.round(state.dim * 100) + "%");

        const hasMedia = Boolean(curItem);
        const isStatic = isStaticWallpaperItem(curItem);
        const hideVideoCtrls = !hasMedia || isStatic;
        setHidden("#c-play", hideVideoCtrls);
        setHidden("#c-mute", hideVideoCtrls);
        setDepCollapsed("#sec-wp-video-params", hideVideoCtrls);
        setHidden("#banner-static-wp-video", !wpOn || !hasMedia || !isStatic);

        if ($("#c-play")) {
            setSafeInnerHtml($("#c-play"), state.paused ? SVG.play : SVG.pause);
        }
        if ($("#c-mute")) {
            setSafeInnerHtml($("#c-mute"), state.muted ? SVG.volOff : SVG.volOn);
        }

        for (const b of $$("button[data-mode]")) b.classList?.toggle("active", b.dataset.mode === state.playMode);
        setDepCollapsed("#timer-section", state.playMode === "lock");
        setR("#r-timer", state.timerMinutes, "#v-timer", state.timerMinutes + (ru ? " мин" : " min"));

        for (const b of $$("button[data-fit]")) b.classList?.toggle("active", b.dataset.fit === state.videoFit);
        for (const b of $$(".filter-tabs button[data-filter]")) b.classList?.toggle("active", b.dataset.filter === state.mediaFilter);
        setR("#r-speed", state.playbackRate.toFixed(2), "#v-speed", state.playbackRate.toFixed(2) + "x");
        const volPct = Math.round((Number.isFinite(Number(state.wallpaperVolume)) ? Number(state.wallpaperVolume) : 0.35) * 100);
        setR("#r-vol", volPct, "#v-vol", volPct + "%");

        setR("#r-dim", Math.round(state.dim * 100), "#v-dim", Math.round(state.dim * 100) + "%");
        setR("#r-vblur", state.videoBlur, "#v-vblur", state.videoBlur + " px");
        setR("#r-vsat", Math.round(state.videoSat * 100), "#v-vsat", Math.round(state.videoSat * 100) + "%");
        setR("#r-vcon", Math.round(state.videoContrast * 100), "#v-vcon", Math.round(state.videoContrast * 100) + "%");

        setSw("#sw-mature", state.hideMature);
        setSw("#sw-lowres", state.hideLowRes);
        if (hiddenCount) hiddenCount.textContent = String(state.hiddenIds.length);

        // Parallax
        const pOn = Boolean(state.parallaxEnabled);
        setSw("#sw-wp-parallax", pOn);
        setDepCollapsed("#sec-wp-parallax-sub", !pOn);
        const pStr = Math.round((Number.isFinite(Number(state.parallaxStrength)) ? Number(state.parallaxStrength) : 1.0) * 100);
        setR("#r-parallax-str", pStr, "#v-parallax-str", pStr + "%");
        setHidden("#banner-parallax-conflict", !(pOn && state.reduceMotion));
        if (pOn && state.reduceMotion) {
            setTxt("#t-parallax-conflict", ru ? "3D-параллакс приостановлен: активен режим «Упрощённые анимации»." : "3D parallax suspended by Reduced Animations.");
        }

        // Weather
        const wm = state.weatherMode || "off";
        for (const b of $$("#seg-weather-mode button[data-weather]")) {
            b.classList?.toggle("active", b.dataset.weather === wm);
        }
        setDepCollapsed("#sec-weather-controls", wm === "off");
        setDepCollapsed("#sec-weather-city", wm !== "auto");
        if ($("#inp-weather-city") && document.activeElement !== $("#inp-weather-city") && shadow.activeElement !== $("#inp-weather-city")) {
            $("#inp-weather-city").value = state.weatherCity || "";
        }
        setHidden("#banner-weather-conflict", !(wm !== "off" && state.reduceMotion));
        if (wm !== "off" && state.reduceMotion) {
            setTxt("#t-weather-conflict", ru ? "Погода отключена: активен режим «Упрощённые анимации»." : "Weather disabled by Reduced Animations.");
        }
        const wInt = Math.round((Number.isFinite(Number(state.weatherIntensity)) ? Number(state.weatherIntensity) : 0.7) * 100);
        setR("#r-weather-intensity", wInt, "#v-weather-intensity", wInt + "%");
        setSw("#sw-weather-sound", !!state.weatherSoundEnabled);
        setDepCollapsed("#sec-weather-vol", !state.weatherSoundEnabled);
        const wVol = Math.round((Number.isFinite(Number(state.weatherVolume)) ? Number(state.weatherVolume) : 0.45) * 100);
        setR("#r-weather-vol", wVol, "#v-weather-vol", wVol + "%");
        updateWeatherLiveBadge();
    }

    // Tab 2: Appearance
    if (shouldSyncTab("theme")) {
        dirtyModalTabs.delete("theme");
        for (const b of $$("#cs-lang-menu button[data-lang]")) b.classList?.toggle("active", b.dataset.lang === state.lang);
        setTxt("#cs-lang-lbl", state.lang === "en" ? "English" : "Русский");
        for (const b of $$("button[data-theme]")) b.classList?.toggle("active", b.dataset.theme === state.themeMode);
        for (const b of $$("button[data-contrast]")) b.classList?.toggle("active", b.dataset.contrast === state.uiContrast);

        const alphaPct = panelAlphaToPct(state.panelAlpha);
        setR("#r-alpha", alphaPct, "#v-alpha", alphaPct + "%");
        updatePanelBlurHint();
        setDepCollapsed("#row-autocontrast", bgMode === "solid");
        setSw("#sw-autocontrast", state.autoContrast);
        setDepCollapsed("#row-adapt-acc", bgMode !== "wallpaper");
        setSw("#sw-adapt-acc", state.adaptiveAccent);
        syncExportKindUi();
        renderPresetsList();
        syncColorSummaryUi();
        renderFontOptions();
        const formatFontScaleLabel = (px) => {
            const clamped = Math.max(12, Math.min(18, Math.round(Number(px) || 14)));
            return clamped + " px · " + Math.round((clamped / 14) * 100) + "%";
        };
        setR("#r-fsize", state.fontSizePx, "#v-fsize", formatFontScaleLabel(state.fontSizePx));
        setR("#r-radius", state.radiusPx, "#v-radius", state.radiusPx + " px");
    }

    // Tab 3: Widgets
    if (shouldSyncTab("widgets")) {
        dirtyModalTabs.delete("widgets");
        syncWidgetsSection();
    }

    // Tab 4 & 5: Windows & Privacy / Hotkeys
    if (shouldSyncTab("accounts") || shouldSyncTab("hotkeys")) {
        if (shouldSyncTab("accounts")) dirtyModalTabs.delete("accounts");
        if (shouldSyncTab("hotkeys")) dirtyModalTabs.delete("hotkeys");
        setHidden("#sec-acc-unavailable", EXT_ACCOUNTS_ENABLED);
        setHidden("#sec-acc-multi", !EXT_ACCOUNTS_ENABLED);
        setHidden("#sec-hk-unavailable", EXT_ACCOUNTS_ENABLED);
        setHidden("#sec-acc-gshortcuts-wrap", !EXT_ACCOUNTS_ENABLED);
        if (EXT_ACCOUNTS_ENABLED) {
            const stMode = state.accountStartupMode || "picker";
            for (const b of $$("#seg-acc-startup button[data-startup]")) b.classList?.toggle("active", b.dataset.startup === stMode);
            setDepCollapsed("#sec-primary-acc", stMode !== "primary");
            renderPrimaryAccountSelect();
            setSw("#sw-acc-stop-close", state.stopServerOnTabClose !== false);

            const topbarOn = state.showTopTabBar !== false;
            setSw("#sw-acc-topbar", topbarOn);
            setDepCollapsed("#sec-acc-tb-priority", !topbarOn);
            const ex = getExtrasState() || {};
            for (const b of $$("#seg-acc-tb-priority button[data-tbpriority]")) {
                b.classList?.toggle("active", b.dataset.tbpriority === (ex.tabbarPriority || "player"));
            }

            const gsOn = !!state.globalShortcutsEnabled;
            setSw("#sw-acc-gshortcuts", gsOn);
            setDepCollapsed("#sec-acc-gshortcuts-children", !gsOn);
            setSw("#sw-acc-gs-tabs", state.globalShortcutTabs !== false);
            setSw("#sw-acc-gs-privacy", state.globalShortcutPrivacy !== false);
            setSw("#sw-acc-gs-summon", state.globalShortcutSummon !== false);
            renderShortcutsStatusBanner();
        }

        const privOn = !!state.privacyMode;
        setSw("#sw-privacy", privOn);
        setDepCollapsed("#sec-privacy-sub", !privOn);
        for (const b of $$("button[data-preveal]")) b.classList?.toggle("active", b.dataset.preveal === (state.privacyRevealMode || "modifier"));
        for (const b of $$("button[data-pstyle]")) b.classList?.toggle("active", b.dataset.pstyle === (state.privacyHideStyle || "blur"));
        setSw("#sw-priv-paths", state.privacyHidePaths !== false);
    }

    // Tab 6: Performance & Dev Tools
    if (shouldSyncTab("perf")) {
        dirtyModalTabs.delete("perf");
        setSw("#sw-p-static", !!state.staticWallpaperMode);
        setSw("#sw-p-modal", !!state.pauseVideoInModal);
        setSw("#sw-p-blur", !!state.pauseVideoOnBlur);
        setSw("#sw-p-motion", !!state.reduceMotion);
        setSw("#sw-p-devmode", !!state.devModeEnabled);
        setDepCollapsed("#sec-perf-dev-children", !state.devModeEnabled);
        syncPerfSection();
        if (typeof syncDevDockVisibility === "function") syncDevDockVisibility();
        if (typeof updateDevTracerUi === "function") updateDevTracerUi();
    }

    updateLumaBadge();
    updateTitleDisplay(curItem);
    if (!opts?.skipPreviewSync) syncPreviewMedia();
    if (dirtyModalTabs.size === 0) modalSyncDirty = false;
}

let cachedEyeOffIconTpl = null;
function appendEyeOffIcon(targetBtn) {
    if (!targetBtn) return;
    if (!cachedEyeOffIconTpl) {
        const probe = document.createElement("span");
        setSafeInnerHtml(probe, SVG.eyeOff || '<svg viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>');
        const firstChild = probe.children && probe.children[0];
        if (firstChild && typeof firstChild.cloneNode === "function") {
            cachedEyeOffIconTpl = firstChild;
        }
    }
    if (cachedEyeOffIconTpl && typeof cachedEyeOffIconTpl.cloneNode === "function" && typeof targetBtn.appendChild === "function") {
        targetBtn.appendChild(cachedEyeOffIconTpl.cloneNode(true));
        return;
    }
    setSafeInnerHtml(targetBtn, SVG.eyeOff || '<svg viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>');
}

// ===== List & Hidden Wallpapers Rendering =====
function renderVideoList(filterText = "") {
    if (!wpList) return;
    const ru = isRu();
    const q = String(filterText || "").trim().toLowerCase();
    const activeVid = getCurrentWallpaperItem();
    const activeId = activeVid ? activeVid.id : state.currentId;
    const filtered = state.videos.filter((v) => !q || String(v.name || "").toLowerCase().includes(q));
    const listSig = ru + "\0" + q + "\0" + filtered.map((v) => v.id + ":" + (v.duration || "") + ":" + (v.width || "") + ":" + (v.height || "")).join("|");
    if (listSig === lastVideoListSig && wpList.children && wpList.children.length > 0 && filtered.length > 0) {
        for (let i = 0; i < wpList.children.length; i++) {
            const c = wpList.children[i];
            if (c && c.classList && c.dataset) {
                c.classList.toggle("active", c.dataset.vidId === activeId);
            }
        }
        return;
    }
    lastVideoListSig = listSig;
    wpList.textContent = "";
    if (filtered.length === 0) {
        const empty = document.createElement("div");
        empty.className = "wp-empty";
        empty.textContent = ru ? "Ничего не найдено по текущим фильтрам" : "No wallpapers match current filters";
        wpList.appendChild(empty);
        return;
    }
    const frag = document.createDocumentFragment ? document.createDocumentFragment() : null;
    for (const v of filtered) {
        const listIdx = state.videos.indexOf(v);
        const item = document.createElement("div");
        item.className = "wp-item" + (v.id === activeId ? " active" : "");
        if (item.dataset) item.dataset.vidId = v.id;
        item.setAttribute("role", "option");
        item.setAttribute("data-agy-tip", v.name + (v.width ? (" (" + v.width + "×" + v.height + ")") : ""));
        item.onclick = () => {
            playVideoAtIndex(listIdx);
            resetTimer();
        };

        const left = document.createElement("div");
        left.className = "wp-item-left";
        const kind = document.createElement("span");
        kind.className = "wp-kind";
        kind.textContent = v.kind === "video" ? (ru ? "VID" : "VID") : (v.kind === "image" ? "IMG" : "PIC");
        const nm = document.createElement("span");
        nm.className = "wp-name";
        nm.textContent = v.name || v.id;
        left.append(kind, nm);

        const right = document.createElement("div");
        right.className = "wp-right";
        const dur = formatDur(v.duration);
        if (dur) {
            const dEl = document.createElement("span");
            dEl.className = "wp-dur";
            dEl.textContent = dur;
            right.appendChild(dEl);
        }
        const hideBtn = document.createElement("button");
        hideBtn.type = "button";
        hideBtn.className = "wp-hide";
        hideBtn.setAttribute("data-agy-tip", ru ? "Скрыть из списка" : "Hide from list");
        appendEyeOffIcon(hideBtn);
        hideBtn.onclick = (e) => {
            e.stopPropagation();
            if (!state.hiddenIds.includes(v.id)) state.hiddenIds.push(v.id);
            applyFiltersAndReload();
        };
        right.appendChild(hideBtn);

        item.append(left, right);
        if (frag) frag.appendChild(item);
        else wpList.appendChild(item);
    }
    if (frag) wpList.appendChild(frag);
}

function renderHiddenDrawer() {
    if (!hiddenList) return;
    hiddenList.textContent = "";
    const ru = isRu();
    if (hiddenCount) hiddenCount.textContent = String(state.hiddenIds.length);
    if (state.hiddenIds.length === 0) {
        const em = document.createElement("div");
        em.className = "wp-empty";
        em.textContent = ru ? "Скрытых обоев нет" : "No hidden wallpapers";
        hiddenList.appendChild(em);
        return;
    }
    for (const id of state.hiddenIds) {
        const meta = state.allVideos.find((x) => x.id === id);
        const row = document.createElement("div");
        row.className = "hid-item";
        const nm = document.createElement("span");
        nm.textContent = meta ? meta.name : id;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "btn-outline sm";
        btn.textContent = ru ? "Вернуть" : "Restore";
        btn.onclick = () => {
            state.hiddenIds = state.hiddenIds.filter((x) => x !== id);
            renderHiddenDrawer();
            applyFiltersAndReload();
        };
        row.append(nm, btn);
        hiddenList.appendChild(row);
    }
}

function applyFiltersAndReload() {
    const prevId = state.currentId;
    rebuildFilteredList();
    if (state.videos.length > 0) {
        const keep = state.videos.findIndex((v) => v.id === prevId);
        if (keep >= 0) state.currentIndex = keep;
        else playVideoAtIndex(0);
    } else {
        state.currentIndex = -1;
        state.currentId = "";
        currentStreamUrl = "";
        try { bgVideo.pause?.(); bgVideo.removeAttribute?.("src"); bgVideo.load?.(); } catch {}
        try { sceneImg.removeAttribute?.("src"); } catch {}
        applyWallpaperMediaState();
    }
    renderVideoList($("#inp-search")?.value || "");
    renderHiddenDrawer();
    syncControlsFromState();
    saveState(true);
}

// ===== Wallpaper Sampling, Playback & Timer =====
const SAMPLE_W = 32;
const SAMPLE_H = 18;
const sampleCanvas = document.createElement("canvas");
sampleCanvas.width = SAMPLE_W;
sampleCanvas.height = SAMPLE_H;
const sampleCtx = sampleCanvas.getContext ? sampleCanvas.getContext("2d", { willReadFrequently: true }) : null;

var accentBlackRetryTimer = null;
var accentSettledRetryTimer = null;
var accentBootDeferTimer = null;
function clearAccentRetryTimers() {
    if (accentBlackRetryTimer) {
        clearTimeout(accentBlackRetryTimer);
        accentBlackRetryTimer = null;
    }
    if (accentSettledRetryTimer) {
        clearTimeout(accentSettledRetryTimer);
        accentSettledRetryTimer = null;
    }
    if (accentBootDeferTimer) {
        clearTimeout(accentBootDeferTimer);
        accentBootDeferTimer = null;
    }
}

function extractDominantAccentMetrics(data) {
    const bins = Array.from({ length: 24 }, () => ({ w: 0, r: 0, g: 0, b: 0 }));
    let sum = 0;
    let brightSum = 0, brightCnt = 0;
    let darkSum = 0, darkCnt = 0;
    let fallbackScore = -1;
    let fallbackRgb = null;

    for (let i = 0; i < data.length; i += 4) {
        const r = data[i], g = data[i + 1], b = data[i + 2];
        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        sum += lum;
        if (lum >= 128) { brightSum += lum; brightCnt++; }
        else { darkSum += lum; darkCnt++; }

        const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
        if (mx < 24 || lum < 12) continue;
        const delta = mx - mn;
        const sat = delta / mx;
        const chroma = delta / 255;

        const fbScore = sat * 1.2 + chroma * 0.9 + (lum > 36 && lum < 235 ? 0.45 : 0);
        if (fbScore > fallbackScore) {
            fallbackScore = fbScore;
            fallbackRgb = [r, g, b];
        }

        if (delta < 12 || sat < 0.14) continue;
        let h6 = 0;
        if (mx === r) h6 = ((g - b) / delta) % 6;
        else if (mx === g) h6 = (b - r) / delta + 2;
        else h6 = (r - g) / delta + 4;
        const hueDeg = ((h6 * 60) + 360) % 360;
        const binIdx = Math.floor(hueDeg / 15) % 24;
        const weight = (0.35 + sat * 0.65) * (0.4 + chroma * 0.6) * (lum > 30 && lum < 238 ? 1.0 : 0.55);
        const bin = bins[binIdx];
        bin.w += weight;
        bin.r += r * weight;
        bin.g += g * weight;
        bin.b += b * weight;
    }

    let bestBinIdx = -1;
    let bestClusterW = 0;
    for (let b = 0; b < 24; b++) {
        if (bins[b].w <= 0) continue;
        const clusterW = bins[b].w + 0.35 * (bins[(b + 23) % 24].w + bins[(b + 1) % 24].w);
        if (clusterW > bestClusterW) {
            bestClusterW = clusterW;
            bestBinIdx = b;
        }
    }

    let bestRgb = fallbackRgb;
    if (bestBinIdx >= 0 && bins[bestBinIdx].w > 0) {
        const win = bins[bestBinIdx];
        bestRgb = [
            Math.round(win.r / win.w),
            Math.round(win.g / win.w),
            Math.round(win.b / win.w),
        ];
    }

    const pxCount = data.length / 4;
    const avg = pxCount > 0 ? sum / pxCount : 128;
    return { avg, brightSum, brightCnt, darkSum, darkCnt, bestRgb };
}

let lastAccentTrace = {
    ts: 0,
    wallpaperEnabled: true,
    adaptiveAccent: true,
    activeKind: "none",
    streamUrl: "",
    readyState: 0,
    complete: false,
    width: 0,
    height: 0,
    avgLuma: null,
    brightLuma: null,
    darkLuma: null,
    sampledRgb: "",
    finalAccentRgb: "",
    reason: "not_sampled_yet",
    error: "",
};

function analyzeCurrentWallpaperOnce(opts = {}) {
    const o = typeof opts === "object" && opts ? opts : {};
    const prevAdaptive = state.adaptiveRgb;
    lastAccentTrace = {
        ...lastAccentTrace,
        ts: Date.now(),
        wallpaperEnabled: state.wallpaperEnabled !== false,
        adaptiveAccent: !!state.adaptiveAccent,
        streamUrl: currentStreamUrl || "",
        error: "",
    };
    if (!sampleCtx || resolveBgModeLocal() !== "wallpaper") {
        lastAccentTrace.reason = resolveBgModeLocal() !== "wallpaper" ? (resolveBgModeLocal() === "shader" ? "shader_background" : "solid_background") : "no_sample_canvas";
        if (typeof updateDevTracerUi === "function") updateDevTracerUi();
        return lastAccentTrace;
    }
    if (!o.force && !state.adaptiveAccent && !state.autoContrast) {
        lastAccentTrace.reason = "sampling_not_needed";
        if (typeof updateDevTracerUi === "function") updateDevTracerUi();
        return lastAccentTrace;
    }
    if (!o.force && typeof document !== "undefined" && document.documentElement?.dataset?.agyBoot === "revealing") {
        if (!accentBootDeferTimer && typeof setTimeout === "function") {
            accentBootDeferTimer = setTimeout(() => {
                accentBootDeferTimer = null;
                analyzeCurrentWallpaperOnce({ ...o, force: false });
            }, 520);
        }
        lastAccentTrace.reason = "deferred_during_reveal";
        if (typeof updateDevTracerUi === "function") updateDevTracerUi();
        return lastAccentTrace;
    }
    const curWpId = String(state.currentId || INITIAL_MEDIA?.id || "").trim();
    if (!o.force && curWpId && lastSampledWallpaperId === curWpId && state.wallpaperSampled && (state.adaptiveRgb || Number.isFinite(Number(state.wallpaperBrightLuma)) || Number.isFinite(Number(state.wallpaperDarkLuma)))) {
        lastAccentTrace.sampledRgb = state.adaptiveRgb;
        lastAccentTrace.brightLuma = state.wallpaperBrightLuma;
        lastAccentTrace.darkLuma = state.wallpaperDarkLuma;
        lastAccentTrace.reason = "cached_host_wallpaper_metrics";
        if (typeof updateDevTracerUi === "function") updateDevTracerUi();
        return lastAccentTrace;
    }
    const isImgReady = Boolean(activeMediaEl === sceneImg && sceneImg.complete && sceneImg.naturalWidth > 0);
    const isVidReady = Boolean(activeMediaEl === bgVideo && bgVideo.readyState >= 2 && bgVideo.videoWidth > 0);
    lastAccentTrace.activeKind = activeMediaEl === sceneImg ? "image" : (activeMediaEl === bgVideo ? "video" : "none");
    lastAccentTrace.readyState = activeMediaEl === bgVideo ? Number(bgVideo.readyState || 0) : (sceneImg.complete ? 4 : 0);
    lastAccentTrace.complete = Boolean(sceneImg?.complete);
    lastAccentTrace.width = isImgReady ? Number(sceneImg.naturalWidth || 0) : (isVidReady ? Number(bgVideo.videoWidth || 0) : 0);
    lastAccentTrace.height = isImgReady ? Number(sceneImg.naturalHeight || 0) : (isVidReady ? Number(bgVideo.videoHeight || 0) : 0);

    const srcEl = isImgReady ? sceneImg : (isVidReady ? bgVideo : null);
    if (!srcEl) {
        lastAccentTrace.reason = "media_not_ready";
        if (typeof updateDevTracerUi === "function") updateDevTracerUi();
        return lastAccentTrace;
    }
    const curSampleKey = (isImgReady ? "img:" : "vid:") + (currentStreamUrl || "") + ":" + lastAccentTrace.width + "x" + lastAccentTrace.height;
    if (!o.force && typeof lastSampledStreamKey === "string" && lastSampledStreamKey && lastSampledStreamKey === curSampleKey && state.adaptiveRgb) {
        lastAccentTrace.reason = "cached_stream_sample";
        if (typeof updateDevTracerUi === "function") updateDevTracerUi();
        return lastAccentTrace;
    }
    try {
        sampleCtx.drawImage(srcEl, 0, 0, SAMPLE_W, SAMPLE_H);
        const data = sampleCtx.getImageData(0, 0, SAMPLE_W, SAMPLE_H).data;
        const { avg, brightSum, brightCnt, darkSum, darkCnt, bestRgb } = extractDominantAccentMetrics(data);
        if (srcEl === bgVideo && avg < 8 && o.retryOnBlack !== false) {
            if (accentBlackRetryTimer) clearTimeout(accentBlackRetryTimer);
            accentBlackRetryTimer = setTimeout(() => {
                accentBlackRetryTimer = null;
                analyzeCurrentWallpaperOnce({ force: true, retryOnBlack: false, saveIfChanged: true });
            }, 900);
            lastAccentTrace.avgLuma = Math.round(avg);
            lastAccentTrace.reason = "dark_intro_frame_retry_scheduled";
            if (typeof updateDevTracerUi === "function") updateDevTracerUi();
            return lastAccentTrace;
        }
        state.wallpaperBrightLuma = brightCnt > 0 ? Math.round((brightSum / brightCnt) * 0.65 + avg * 0.35) : Math.round(avg);
        state.wallpaperDarkLuma = darkCnt > 0 ? Math.round((darkSum / darkCnt) * 0.65 + avg * 0.35) : Math.round(avg);
        if (bestRgb) {
            const normed = typeof normalizeAdaptiveAccent === "function" ? normalizeAdaptiveAccent(bestRgb) : bestRgb;
            if (Array.isArray(normed)) {
                state.adaptiveRgb = normed.join(", ");
            }
        }
        state.wallpaperSampled = true;
        if (curWpId) lastSampledWallpaperId = curWpId;
        lastAccentTrace.avgLuma = Math.round(avg);
        lastAccentTrace.brightLuma = state.wallpaperBrightLuma;
        lastAccentTrace.darkLuma = state.wallpaperDarkLuma;
        lastAccentTrace.sampledRgb = state.adaptiveRgb || "";
        const applied = applyVisualVars();
        lastSampledStreamKey = curSampleKey;
        lastAccentTrace.finalAccentRgb = applied?.accentRgb || state.adaptiveRgb || "";
        lastAccentTrace.reason = state.adaptiveAccent ? "ok_adaptive" : "sampled_while_manual_accent";
        syncColorSummaryUi();
        updateLumaBadge();
        if (curWpId && Number(__wpBoot.port || 0) > 0 && typeof apiFetch === "function") {
            const computedLumaBoost = Number.isFinite(Number(state.lumaBoost)) ? Number(state.lumaBoost) : 0;
            apiFetch("/wallpaper/metrics", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    id: curWpId,
                    adaptiveRgb: state.adaptiveRgb || "",
                    brightLuma: state.wallpaperBrightLuma,
                    darkLuma: state.wallpaperDarkLuma,
                    lumaBoost: computedLumaBoost,
                }),
            }).catch(() => {});
        }
        if (srcEl === bgVideo && !o.force && o.retryOnBlack !== false && !bgVideo.paused && (avg < 24 || Number(bgVideo.currentTime || 0) < 0.45)) {
            if (accentSettledRetryTimer) clearTimeout(accentSettledRetryTimer);
            accentSettledRetryTimer = setTimeout(() => {
                accentSettledRetryTimer = null;
                analyzeCurrentWallpaperOnce({ force: true, retryOnBlack: false, saveIfChanged: true });
            }, 900);
        }
        if (o.saveIfChanged && state.adaptiveRgb && state.adaptiveRgb !== prevAdaptive && Number(__wpBoot.port || 0) > 0) {
            saveState(false);
        }
    } catch (err) {
        lastAccentTrace.reason = "canvas_error";
        lastAccentTrace.error = String(err?.message || err || "canvas_sample_error");
    }
    if (typeof updateDevTracerUi === "function") updateDevTracerUi();
    return lastAccentTrace;
}

function playVideoAtIndex(idx, retries = 0, opts = null) {
    if (!state.videos.length) return;
    const len = state.videos.length;
    const normIdx = ((idx % len) + len) % len;
    const item = state.videos[normIdx];
    if (!item) return;

    const prevStreamUrl = currentStreamUrl;
    state.currentIndex = normIdx;
    state.currentId = item.id;
    const streamIdx = Number.isInteger(item.index) ? item.index : normIdx;
    currentStreamUrl = withToken(BASE_URL + "/stream/" + streamIdx);
    if (prevStreamUrl !== currentStreamUrl && typeof lastSampledStreamKey !== "undefined") {
        lastSampledStreamKey = "";
        state.wallpaperSampled = false;
        clearAccentRetryTimers();
        try { bgVideo.removeAttribute?.("poster"); } catch {}
    }
    applyWallpaperMediaState();

    if (resolveBgModeLocal() === "wallpaper") {
        if (item.kind !== "video") {
            if (typeof clearHiddenVideoDetachTimer === "function") clearHiddenVideoDetachTimer();
            const sameRawUrl = sceneImgRawSrc === currentStreamUrl;
            if (!sameRawUrl) {
                if (typeof revokeBakedSceneImgBlob === "function") revokeBakedSceneImgBlob();
            } else if (typeof invalidateStaleBakedSceneImgIfNeeded === "function") {
                invalidateStaleBakedSceneImgIfNeeded(null);
            }
            deferredBgVideoSrc = "";
            detachedBgVideoSrc = "";
            detachedBgVideoTime = 0;
            activeMediaEl = sceneImg;
            try { sceneImg.removeAttribute?.("data-agy-video-poster"); } catch {}
            sceneImgRawSrc = currentStreamUrl;
            sceneImg.style.display = "";
            sceneImg.style.opacity = "1";
            bgVideo.style.display = "none";
            bgVideo.style.opacity = "0";
            try { bgVideo.pause?.(); } catch {}
            // Always pre-load static sceneImg.src immediately (even on hidden tabs: 0% GPU when hidden, eliminates black screen on first switch)
            deferredSceneImgSrc = "";
            detachedSceneImgSrc = "";
            const hasValidBakedBlob = Boolean(
                sameRawUrl &&
                typeof bakedSceneImgBlobUrl === "string" &&
                bakedSceneImgBlobUrl &&
                sceneImg.src === bakedSceneImgBlobUrl
            );
            if (hasValidBakedBlob) {
                if (sceneImg.style.filter !== "none") sceneImg.style.filter = "none";
            } else {
                const targetFilter = lastVideoFilterStr || "none";
                if (sceneImg.style.filter !== targetFilter) sceneImg.style.filter = targetFilter;
                if (sceneImg.src !== currentStreamUrl) {
                    sceneImgDecodedSrc = "";
                    sceneImg.src = currentStreamUrl;
                    if (typeof armSceneImgDecodeWatch === "function") armSceneImgDecodeWatch(sceneImg, currentStreamUrl);
                    if (typeof sceneImg.addEventListener === "function") {
                        sceneImg.addEventListener("load", () => {
                            if (!String(sceneImg.src || "").startsWith("blob:") && typeof scheduleBakeStaticSceneImg === "function") {
                                scheduleBakeStaticSceneImg(120);
                            }
                        }, { once: true });
                    }
                } else {
                    if (typeof armSceneImgDecodeWatch === "function") armSceneImgDecodeWatch(sceneImg, currentStreamUrl);
                    if (sceneImg.complete && Number(sceneImg.naturalWidth || 0) > 0) {
                        if (typeof scheduleBakeStaticSceneImg === "function") scheduleBakeStaticSceneImg(120);
                    } else if (typeof sceneImg.addEventListener === "function") {
                        sceneImg.addEventListener("load", () => {
                            if (!String(sceneImg.src || "").startsWith("blob:") && typeof scheduleBakeStaticSceneImg === "function") {
                                scheduleBakeStaticSceneImg(120);
                            }
                        }, { once: true });
                    }
                }
            }
            if (typeof syncParallaxTransformOnly === "function") syncParallaxTransformOnly();
        } else {
            activeMediaEl = bgVideo;
            activeVideoBakedFilter = item.proxyBakedFilter || null;
            bgVideo.style.display = "";
            bgVideo.style.opacity = "1";
            const itemPosterUrl = item.posterCached
                ? withToken(BASE_URL + "/poster/" + item.index)
                : ((INITIAL_MEDIA && item.id === INITIAL_MEDIA.id && INITIAL_MEDIA.posterUrl) ? INITIAL_MEDIA.posterUrl : "");
            if (itemPosterUrl && !bgVideoFirstFrameReady && typeof showVideoPosterBackdrop === "function") {
                showVideoPosterBackdrop(itemPosterUrl);
            } else {
                if (typeof clearVideoPosterBackdrop === "function") clearVideoPosterBackdrop();
                sceneImg.style.display = "none";
                sceneImg.style.opacity = "0";
            }
            if (typeof applyVideoFilterFast === "function") applyVideoFilterFast();
            if (typeof syncParallaxTransformOnly === "function") syncParallaxTransformOnly();
            bgVideo.muted = state.muted;
            bgVideo.volume = state.wallpaperVolume;
            bgVideo.playbackRate = state.playbackRate;
            const curTabVisible = typeof tabVisible === "boolean" ? tabVisible : INITIAL_TAB_VISIBLE;
            const curWinFocused = typeof windowFocused === "boolean" ? windowFocused : true;
            if (!curTabVisible || document.visibilityState === "hidden") {
                if (typeof clearHiddenVideoDetachTimer === "function") clearHiddenVideoDetachTimer();
                deferredBgVideoSrc = currentStreamUrl;
                detachedBgVideoSrc = "";
                detachedBgVideoTime = 0;
                try { bgVideo.pause?.(); } catch {}
            } else {
                if (typeof clearHiddenVideoDetachTimer === "function") clearHiddenVideoDetachTimer();
                deferredBgVideoSrc = "";
                detachedBgVideoSrc = "";
                detachedBgVideoTime = 0;
                if (bgVideo.src !== currentStreamUrl) {
                    bgVideoFirstFrameReady = false;
                    bgVideo.src = currentStreamUrl;
                }
                const shouldPlayNow = !state.paused &&
                    !state.staticWallpaperMode &&
                    !(state.pauseVideoOnBlur && !curWinFocused) &&
                    !(state.pauseVideoInModal && backdrop?.classList?.contains("open"));
                if (shouldPlayNow) {
                    bgVideo.play?.().catch?.((err) => {
                        const ename = String(err?.name || "");
                        if (ename === "AbortError" || ename === "NotAllowedError") return;
                        const visNow = (typeof tabVisible === "boolean" ? tabVisible : INITIAL_TAB_VISIBLE) && document.visibilityState !== "hidden";
                        if (state.paused || state.staticWallpaperMode || !visNow) return;
                        if (!opts?.skipSave && retries < 1 && state.videos.length > 1) pickRandom(retries + 1);
                    });
                } else {
                    try { bgVideo.pause?.(); } catch {}
                }
            }
        }
    }

    if (modalUiReady && backdrop?.classList?.contains("open")) {
        if (state.activeTab === "wallpapers") renderVideoList($("#inp-search")?.value || "");
        updateTitleDisplay(item);
        syncControlsFromState({ tabOnly: state.activeTab });
    } else {
        if (modalUiReady) updateTitleDisplay(item);
        markAllModalTabsDirty();
    }
    if (!opts?.skipSave) {
        saveState(true);
    }
    if (resolveBgModeLocal() === "wallpaper") {
        if ((activeMediaEl === sceneImg && sceneImg.complete && sceneImg.naturalWidth > 0) ||
            (activeMediaEl === bgVideo && bgVideo.readyState >= 2 && bgVideo.videoWidth > 0)) {
            analyzeCurrentWallpaperOnce({ retryOnBlack: true, saveIfChanged: true, force: Boolean(opts?.forceSample) });
        }
    }
}

function pickRandom(retries = 0) {
    if (!state.videos.length) return;
    if (state.videos.length === 1) { playVideoAtIndex(0, retries); return; }
    if (!Array.isArray(state.shuffleBag) || state.shuffleBag.length === 0) {
        refillShuffleBag(state.currentIndex);
    }
    const next = state.shuffleBag.shift();
    playVideoAtIndex(Number.isInteger(next) ? next : 0, retries);
}

function resetTimer() {
    if (state.timerHandle) {
        clearInterval(state.timerHandle);
        state.timerHandle = null;
    }
    if (state.playMode !== "lock" && resolveBgModeLocal() === "wallpaper" && state.videos.length > 1) {
        const ms = Math.max(1, Number(state.timerMinutes) || 15) * 60 * 1000;
        state.timerHandle = setInterval(() => {
            if (resolveBgModeLocal() === "wallpaper" && state.videos.length > 1) {
                if (!state.paused && tabVisible && document.visibilityState !== "hidden") {
                    if (state.playMode === "seq") playVideoAtIndex(state.currentIndex + 1);
                    else if (state.playMode === "random") pickRandom();
                }
            }
        }, ms);
    }
}

// ===== Slider Drag Helper =====
let dragResumeTimer = null;
let pausedPreviewForDrag = false;
function beginSliderDrag() {
    if (dragResumeTimer) {
        clearTimeout(dragResumeTimer);
        dragResumeTimer = null;
    }
    if (!pausedPreviewForDrag && previewVideo && !previewVideo.paused && backdrop?.classList?.contains("open")) {
        pausedPreviewForDrag = true;
        try { previewVideo.pause?.(); } catch {}
    }
}
function endSliderDrag() {
    if (dragResumeTimer) clearTimeout(dragResumeTimer);
    dragResumeTimer = setTimeout(() => {
        dragResumeTimer = null;
        if (!pausedPreviewForDrag) return;
        pausedPreviewForDrag = false;
        if (backdrop?.classList?.contains("open") && state.activeTab === "wallpapers" && state.wallpaperEnabled !== false && !state.paused && !state.staticWallpaperMode && previewVideo && previewVideo.src) {
            previewVideo.play?.().catch?.(() => {});
        }
    }, 180);
}

// ===== Modal Open / Close / Dismiss =====
let resetPopOpen = false;
function closeResetPopover() {
    resetPopOpen = false;
    setHiddenAnimated(resetConfirmPop, true, 130);
    btnReset?.setAttribute?.("aria-expanded", "false");
}
let previewOpenTimer = null;
function openModal(requestedTab = null) {
    const activeTab = (typeof requestedTab === "string" && VALID_TABS.has(requestedTab))
        ? requestedTab
        : (VALID_TABS.has(state.activeTab) ? state.activeTab : "wallpapers");
    ensureModalUiBuilt({ tabOnly: activeTab });
    try { if (typeof window.__agyEnsureSettingsBootSync === "function") window.__agyEnsureSettingsBootSync(); } catch {}
    try {
        mountShadow();
        if (shadowHost && shadowHost.style) {
            shadowHost.style.display = "block";
            shadowHost.style.visibility = "visible";
        }
    } catch {}
    try { window.dispatchEvent(new CustomEvent("agy-close-vault")); } catch {}
    try { closeResetPopover(); } catch {}
    try { closeColorPicker(); } catch {}
    try {
        setOpenAnimated(fltPopover, false, "open", "closing", 130);
        btnFltOpts?.setAttribute?.("aria-expanded", "false");
        closeAllCselectMenus();
    } catch {}
    try {
        switchTab(activeTab, { tabOnly: activeTab, skipPreviewSync: true, skipHeadSwap: true });
    } catch {}
    if (backdrop && typeof backdrop.offsetWidth === "number") void backdrop.offsetWidth;
    setOpenAnimated(backdrop, true, "open", "closing", 195);
    backdrop?.setAttribute?.("aria-hidden", "false");
    try {
        Promise.resolve(window.electronUpdater?.getState?.()).then((st) => {
            if (st && typeof st === "object") {
                if (String(st.type || "idle") !== "checking-for-updates") clearUpdateCheckTimers();
                lastUpdaterState = st;
                syncUpdateButtonUi();
            }
        }).catch(() => {});
    } catch {}
    if (previewOpenTimer) {
        clearTimeout(previewOpenTimer);
        previewOpenTimer = null;
    }
    if (inactiveTabsSyncTimer) {
        clearTimeout(inactiveTabsSyncTimer);
        inactiveTabsSyncTimer = null;
    }
    // Defer heavy preview video decode/play until after first open paint frame
    const curItem = getCurrentWallpaperItem();
    const needsDeferredVideoPreview = activeTab === "wallpapers" && resolveBgModeLocal() === "wallpaper" && curItem && !isStaticWallpaperItem(curItem) && !state.staticWallpaperMode;
    if (needsDeferredVideoPreview) {
        previewOpenTimer = setTimeout(() => {
            previewOpenTimer = null;
            if (!backdrop?.classList?.contains("open")) return;
            try { syncPreviewMedia(); } catch {}
            try { syncVideoPlaybackState({ skipFxSync: true }); } catch {}
        }, 140);
    } else {
        const schedulePostFrame = typeof requestAnimationFrame === "function" ? requestAnimationFrame : (fn) => setTimeout(fn, 0);
        schedulePostFrame(() => {
            if (!backdrop?.classList?.contains("open")) return;
            try { syncPreviewMedia(); } catch {}
            try { syncVideoPlaybackState({ skipFxSync: true }); } catch {}
        });
    }
    try { window.dispatchEvent(new CustomEvent("agy-sfx-preload")); } catch {}
    try { window.dispatchEvent(new CustomEvent("agy-wallpaper-modal-state", { detail: { open: true } })); } catch {}
}
function closeModal() {
    if (previewOpenTimer) {
        clearTimeout(previewOpenTimer);
        previewOpenTimer = null;
    }
    if (inactiveTabsSyncTimer) {
        clearTimeout(inactiveTabsSyncTimer);
        inactiveTabsSyncTimer = null;
    }
    hideTip();
    closeResetPopover();
    closeColorPicker();
    setOpenAnimated(fltPopover, false, "open", "closing", 130);
    btnFltOpts?.setAttribute?.("aria-expanded", "false");
    closeAllCselectMenus();
    setOpenAnimated(backdrop, false, "open", "closing", 160);
    backdrop?.setAttribute?.("aria-hidden", "true");
    syncPreviewMedia();
    syncVideoPlaybackState();
    window.dispatchEvent(new CustomEvent("agy-wallpaper-modal-state", { detail: { open: false } }));
}

window.__agyWallpaperOpenModal = openModal;
window.addEventListener("agy-open-settings", (e) => openModal(e?.detail?.tab || null));
window.addEventListener("agy-close-settings", () => closeModal());
window.addEventListener("agy-toggle-style-panel", () => {
    if (backdrop?.classList?.contains("open")) closeModal();
    else openModal();
});

function bindModalBackdropAndReset() {
if (btnClose) btnClose.onclick = closeModal;
if (backdrop) {
    backdrop.addEventListener("mousedown", (e) => {
        if (e.target === backdrop) closeModal();
    });
}
if (panel) {
    panel.addEventListener("pointerdown", (e) => {
        const t = e.target;
        if (resetPopOpen && resetWrap && !resetWrap.contains?.(t)) closeResetPopover();
        if (fltPopover?.classList?.contains("open") && !t?.closest?.(".flt-pop-wrap")) {
            setOpenAnimated(fltPopover, false, "open", "closing", 130);
            btnFltOpts?.setAttribute?.("aria-expanded", "false");
        }
        if (cpPop?.classList?.contains("open") && !t?.closest?.("#cpicker-pop") && !t?.closest?.(".color-btn")) {
            closeColorPicker();
        }
        for (const cs of $$(".cselect")) {
            const menu = cs.querySelector?.(".cselect-menu");
            if (menu?.classList?.contains("open") && !cs.contains?.(t)) {
                setOpenAnimated(menu, false, "open", "closing", 125, (m) => m.classList?.remove("flip-up"));
                cs.classList?.remove("open");
            }
        }
    });
}
if ($("#cpicker-pop")) $("#cpicker-pop").addEventListener("pointerdown", (e) => e.stopPropagation());

// ===== Reset Flows & Inline Confirmation Popover =====
if (btnReset) {
    btnReset.onclick = (e) => {
        e.stopPropagation();
        resetPopOpen = !resetPopOpen;
        setHiddenAnimated(resetConfirmPop, !resetPopOpen, resetPopOpen ? 155 : 130);
        btnReset.setAttribute?.("aria-expanded", resetPopOpen ? "true" : "false");
    };
}
if ($("#btn-reset-cancel")) {
    $("#btn-reset-cancel").onclick = closeResetPopover;
}
}

function performAppearanceReset({ preserveLang = false } = {}) {
    const keepLang = state.lang;
    const base = typeof FACTORY_DEFAULTS !== "undefined" ? FACTORY_DEFAULTS : DEFAULTS;
    hydrateFromObject(base);
    state.hiddenIds = [];
    if (preserveLang) state.lang = keepLang;
    state.adaptiveRgb = "";
    liveWeatherEffect = "";
    liveWeatherMeta = null;
    if (bgVideo) bgVideo.playbackRate = state.playbackRate;
    rebuildFilteredList();
    if (state.videos.length > 0) playVideoAtIndex(0);
    else {
        state.currentIndex = -1;
        state.currentId = "";
        currentStreamUrl = "";
        applyWallpaperMediaState();
    }
    resetTimer();
    applyPanelTranslations();
    applyVisualVars({ forceDomSync: true });
    syncControlsFromState();
    saveState(true);
    window.dispatchEvent(new CustomEvent("agy-set-lang", { detail: { lang: state.lang, persist: false } }));
}

function performWidgetsReset({ preserveLang = false } = {}) {
    const keepLang = state.lang;
    window.dispatchEvent(new CustomEvent("agy-extras-reset", { detail: { preserveLang } }));
    if (typeof window.__agyGetExtrasState !== "function") {
        apiFetch("/extras/config", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ _reset: true, lang: preserveLang ? keepLang : "ru" }),
        }).catch(() => {});
    }
}

function bindModalResetButtons() {
if ($("#btn-reset-all")) {
    $("#btn-reset-all").onclick = () => {
        closeResetPopover();
        performAppearanceReset({ preserveLang: false });
        performWidgetsReset({ preserveLang: false });
    };
}
if ($("#btn-reset-appearance")) {
    $("#btn-reset-appearance").onclick = () => {
        closeResetPopover();
        performAppearanceReset({ preserveLang: false });
    };
}
if ($("#btn-reset-widgets")) {
    $("#btn-reset-widgets").onclick = () => {
        closeResetPopover();
        performWidgetsReset({ preserveLang: true });
        setTimeout(syncControlsFromState, 30);
    };
}
}

function bindModalMainControlsPart1() {
// ===== Event Bindings: Nav & Background Mode =====
for (const b of $$(".nav-item[data-tab]")) {
    b.onclick = () => switchTab(b.dataset.tab);
}
for (const b of $$("#seg-bg-mode button[data-bgmode]")) {
    b.onclick = () => {
        const mode = (b.dataset.bgmode === "shader" || b.dataset.bgmode === "solid") ? b.dataset.bgmode : "wallpaper";
        state.bgMode = mode;
        state.wallpaperEnabled = mode !== "solid";
        applyVisualVars();
        syncControlsFromState();
        resetTimer();
        syncVideoPlaybackState();
        saveState(true);
    };
}
if ($("#r-shader-speed")) {
    $("#r-shader-speed").oninput = (e) => {
        state.shaderSpeed = Math.max(0.1, Math.min(3.0, Number(e.target.value) || 1.0));
        setTxt("#v-shader-speed", state.shaderSpeed.toFixed(2) + "x");
        if (typeof pushShaderUniformsFromState === "function") pushShaderUniformsFromState();
    };
    $("#r-shader-speed").onchange = () => saveState(true);
}
if ($("#r-shader-scale")) {
    $("#r-shader-scale").oninput = (e) => {
        state.shaderScale = Math.max(0.3, Math.min(3.0, Number(e.target.value) || 1.0));
        setTxt("#v-shader-scale", state.shaderScale.toFixed(2) + "x");
        if (typeof pushShaderUniformsFromState === "function") pushShaderUniformsFromState();
    };
    $("#r-shader-scale").onchange = () => saveState(true);
}
if ($("#r-shader-react")) {
    $("#r-shader-react").oninput = (e) => {
        const pct = Math.max(0, Math.min(100, Math.round(Number(e.target.value) || 0)));
        state.shaderReactivity = pct / 100;
        setTxt("#v-shader-react", pct + "%");
        if (typeof pushShaderUniformsFromState === "function") pushShaderUniformsFromState();
    };
    $("#r-shader-react").onchange = () => saveState(true);
}
if ($("#r-shader-dim")) {
    const el = $("#r-shader-dim");
    el.addEventListener("pointerdown", beginSliderDrag);
    el.addEventListener("pointerup", endSliderDrag);
    el.addEventListener("pointercancel", endSliderDrag);
    el.oninput = (e) => {
        const raw = Number(e.target.value) || 0;
        state.dim = raw * 0.01;
        setTxt("#v-shader-dim", Math.round(raw) + "%");
        applyWallpaperLayerVarsFast(true);
    };
    el.onchange = () => { endSliderDrag(); applyVisualVars(); saveState(true); };
}
for (const btnSel of ["#btn-open-glsl-editor", "#btn-edit-custom-glsl"]) {
    if ($(btnSel)) $(btnSel).onclick = () => openGlslEditorModal();
}
    if ($("#btn-glsl-close")) $("#btn-glsl-close").onclick = () => setHiddenAnimated("#glsl-editor-modal", true, 150);
if ($("#glsl-code-input")) {
    $("#glsl-code-input").addEventListener("keydown", (e) => {
        if (!e) return;
        if ((e.ctrlKey || e.metaKey) && e.altKey && e.shiftKey) return;
        if (e.key === "Escape") return;
        e.stopPropagation();
        if (e.key === "Tab") {
            e.preventDefault();
            const inp = e.target;
            const start = inp.selectionStart ?? 0;
            const end = inp.selectionEnd ?? start;
            const prevTop = inp.scrollTop || 0;
            const val = String(inp.value || "");
            inp.value = val.slice(0, start) + "    " + val.slice(end);
            inp.selectionStart = inp.selectionEnd = start + 4;
            inp.scrollTop = prevTop;
        } else if ((e.ctrlKey || e.metaKey) && (e.key === "Enter" || String(e.key).toLowerCase() === "s")) {
            e.preventDefault();
            $("#btn-glsl-apply")?.click?.();
        }
    });
}
if ($("#glsl-editor-modal")) {
    $("#glsl-editor-modal").addEventListener("mousedown", (e) => {
        if (e.target === $("#glsl-editor-modal")) setHiddenAnimated("#glsl-editor-modal", true, 150);
    });
}
const SIMPLE_SHADER_STARTER = `void mainImage(out vec4 fragColor, in vec2 fragCoord) {
    vec2 uv = fragCoord / max(vec2(1.0), u_resolution);
    float w = 0.5 + 0.5 * sin(uv.x * 3.0 + u_time * 0.4 + cos(uv.y * 2.5 - u_time * 0.3));
    vec3 bg = mix(u_tint_rgb, u_accent_rgb, w * (0.28 + u_audio_bass * 0.25));
    fragColor = vec4(clamp(bg, 0.0, 1.0), 1.0);
}`;
for (const [btnSel, presetId] of [
    ["#btn-glsl-tpl-simple", null],
    ["#btn-glsl-tpl-waves", "bioluminescent-waves"],
    ["#btn-glsl-tpl-aurora", "aurora-mesh"],
    ["#btn-glsl-tpl-nebula", "starlight-drift"],
]) {
    if ($(btnSel)) {
        $(btnSel).onclick = () => {
            const inp = $("#glsl-code-input");
            if (!inp) return;
            inp.value = presetId ? (typeof getShaderPresetById === "function" ? getShaderPresetById(presetId)?.code || "" : "") : SIMPLE_SHADER_STARTER;
            setHidden("#glsl-error-box", true);
            inp.focus?.();
        };
    }
}
if ($("#btn-glsl-reset")) {
    $("#btn-glsl-reset").onclick = () => {
        const inp = $("#glsl-code-input");
        if (!inp || typeof getShaderPresetById !== "function") return;
        const p = getShaderPresetById(state.shaderPresetId === "custom" ? "liquid-chrome" : state.shaderPresetId);
        inp.value = p?.code || "";
        setHidden("#glsl-error-box", true);
    };
}
if ($("#btn-glsl-apply")) {
    $("#btn-glsl-apply").onclick = () => {
        const ru = isRu();
        const code = String($("#glsl-code-input")?.value || "");
        const compiler = typeof compileAndApplyCustomShader === "function"
            ? compileAndApplyCustomShader
            : window.__agyThemeApi?.compileShaderCode;
        const res = typeof compiler === "function" ? compiler(code) : { ok: false, error: "Engine unavailable", line: 1 };
        if (!res || !res.ok) {
            setTxt("#glsl-error-text", (ru ? "Ошибка на строке " : "Error on line ") + (res?.line || 1) + ": " + (res?.error || "GLSL error"));
            setHidden("#glsl-error-box", false);
            return;
        }
        setHidden("#glsl-error-box", true);
        setHiddenAnimated("#glsl-editor-modal", true, 150);
        state.bgMode = "shader";
        state.wallpaperEnabled = true;
        applyVisualVars();
        syncControlsFromState();
        saveState(true);
        showIoToast(ru ? "Свой живой фон применён" : "Custom live background applied", "ok");
    };
}
if ($("#btn-goto-theme-colors")) {
    $("#btn-goto-theme-colors").onclick = () => switchTab("theme");
}

// Transport & Library
if ($("#c-prev")) $("#c-prev").onclick = () => { playVideoAtIndex(state.currentIndex - 1); resetTimer(); };
if ($("#c-next")) $("#c-next").onclick = () => { playVideoAtIndex(state.currentIndex + 1); resetTimer(); };
if ($("#c-play")) $("#c-play").onclick = () => {
    state.paused = !state.paused;
    if (state.paused) { try { bgVideo.pause?.(); previewVideo?.pause?.(); } catch {} }
    else { bgVideo.play?.().catch?.(() => {}); if (backdrop?.classList?.contains("open")) previewVideo?.play?.().catch?.(() => {}); }
    syncControlsFromState();
    saveState(true);
};
if ($("#c-mute")) $("#c-mute").onclick = () => {
    state.muted = !state.muted;
    applyVideoAudio();
    syncControlsFromState();
    saveState(true);
};
if ($("#btn-folder")) $("#btn-folder").onclick = () => apiFetch("/custom-wallpapers/open", { method: "POST" }).catch(() => {});
if ($("#btn-add-wp")) $("#btn-add-wp").onclick = () => {
    apiFetch("/custom-wallpapers/add", { method: "POST" }).then((r) => r.json()).then((d) => {
        if (d?.ok && Array.isArray(d.videos)) {
            state.allVideos = d.videos;
            rebuildFilteredList();
            if (d.added > 0) {
                const firstCustom = state.videos.findIndex((v) => v.source === "custom");
                if (firstCustom >= 0) playVideoAtIndex(firstCustom);
            }
            renderVideoList($("#inp-search")?.value || "");
            syncControlsFromState();
        }
    }).catch(() => {});
};
if ($("#btn-rescan")) $("#btn-rescan").onclick = () => {
    apiFetch("/list?refresh=1").then((r) => r.json()).then((data) => {
        state.allVideos = Array.isArray(data.videos) ? data.videos : [];
        applyFiltersAndReload();
    }).catch(() => {});
};
if ($("#btn-manage-hidden")) $("#btn-manage-hidden").onclick = () => {
    if (!hiddenDrawer) return;
    const willOpen = !hiddenDrawer.classList.contains("open");
    setOpenAnimated(hiddenDrawer, willOpen, "open", "closing", 130);
    if (willOpen) renderHiddenDrawer();
};
if ($("#btn-unhide-all")) $("#btn-unhide-all").onclick = () => {
    state.hiddenIds = [];
    renderHiddenDrawer();
    applyFiltersAndReload();
};
if ($("#inp-search")) $("#inp-search").addEventListener("input", (e) => renderVideoList(e.target.value));
for (const b of $$(".filter-tabs button[data-filter]")) {
    b.onclick = () => { state.mediaFilter = b.dataset.filter || "all"; applyFiltersAndReload(); };
}
if (btnFltOpts) btnFltOpts.onclick = (e) => {
    e.stopPropagation();
    const isOp = !fltPopover?.classList?.contains("open");
    setOpenAnimated(fltPopover, isOp, "open", "closing", 130);
    btnFltOpts.setAttribute("aria-expanded", isOp ? "true" : "false");
};
if ($("#sw-mature")) $("#sw-mature").onclick = () => { state.hideMature = !state.hideMature; applyFiltersAndReload(); };
if ($("#sw-lowres")) $("#sw-lowres").onclick = () => { state.hideLowRes = !state.hideLowRes; applyFiltersAndReload(); };

// Playback & Adjustments
for (const b of $$("button[data-mode]")) {
    b.onclick = () => {
        state.playMode = b.dataset.mode || "lock";
        resetTimer();
        syncControlsFromState();
        saveState(true);
    };
}
if ($("#r-timer")) {
    $("#r-timer").oninput = (e) => {
        state.timerMinutes = Math.max(1, Math.min(120, Math.round(Number(e.target.value) || 15)));
        setTxt("#v-timer", state.timerMinutes + (isRu() ? " мин" : " min"));
    };
    $("#r-timer").onchange = () => { resetTimer(); saveState(true); };
}
if ($("#btn-timer-next")) $("#btn-timer-next").onclick = () => {
    if (state.playMode === "random") pickRandom();
    else playVideoAtIndex(state.currentIndex + 1);
    resetTimer();
};
for (const b of $$("button[data-fit]")) {
    b.onclick = () => {
        state.videoFit = b.dataset.fit === "contain" ? "contain" : "cover";
        applyVisualVars();
        syncControlsFromState();
        saveState(true);
    };
}
if ($("#r-speed")) {
    $("#r-speed").oninput = (e) => {
        state.playbackRate = Number(e.target.value) || 1.0;
        if (bgVideo) bgVideo.playbackRate = state.playbackRate;
        if (previewVideo && backdrop?.classList?.contains("open")) previewVideo.playbackRate = state.playbackRate;
        setTxt("#v-speed", state.playbackRate.toFixed(2) + "x");
    };
    $("#r-speed").onchange = () => saveState(true);
}
if ($("#r-vol")) {
    $("#r-vol").oninput = (e) => {
        const pct = Math.max(0, Math.min(100, Number(e.target.value) || 0));
        state.wallpaperVolume = Math.round(pct) / 100;
        if (pct > 0 && state.muted) state.muted = false;
        applyVideoAudio();
        setSw("#c-mute");
        if ($("#c-mute")) setSafeInnerHtml($("#c-mute"), state.muted ? SVG.volOff : SVG.volOn);
        setTxt("#v-vol", Math.round(pct) + "%");
    };
    $("#r-vol").onchange = () => { syncControlsFromState(); saveState(true); };
}

for (const [sel, lbl, key, mult, unit, immediateSave] of [
    ["#r-dim", "#v-dim", "dim", 0.01, "%", false],
    ["#r-vblur", "#v-vblur", "videoBlur", 1, " px", false],
    ["#r-vsat", "#v-vsat", "videoSat", 0.01, "%", false],
    ["#r-vcon", "#v-vcon", "videoContrast", 0.01, "%", false],
]) {
    const el = $(sel);
    if (!el) continue;
    el.addEventListener("pointerdown", beginSliderDrag);
    el.addEventListener("pointerup", endSliderDrag);
    el.addEventListener("pointercancel", endSliderDrag);
    el.oninput = (e) => {
        const raw = Number(e.target.value) || 0;
        state[key] = mult === 1 ? Math.round(raw) : raw * mult;
        setTxt(lbl, Math.round(raw) + unit);
        if (key === "dim") applyWallpaperLayerVarsFast(true);
        else applyVideoFilterFast();
    };
    el.onchange = () => {
        endSliderDrag();
        applyVisualVars();
        saveState(immediateSave || true);
    };
}

// Parallax & Weather
if ($("#sw-wp-parallax")) {
    $("#sw-wp-parallax").onclick = () => {
        state.parallaxEnabled = !state.parallaxEnabled;
        applyVisualVars();
        syncControlsFromState();
        saveState(true);
    };
}
if ($("#r-parallax-str")) {
    $("#r-parallax-str").oninput = (e) => {
        const pct = Math.max(20, Math.min(200, Math.round(Number(e.target.value) || 100)));
        state.parallaxStrength = pct / 100;
        setTxt("#v-parallax-str", pct + "%");
        if (typeof syncParallaxAndWeatherRuntime === "function") syncParallaxAndWeatherRuntime(true);
    };
    $("#r-parallax-str").onchange = () => saveState(true);
}
if ($("#btn-fix-parallax-conflict")) {
    $("#btn-fix-parallax-conflict").onclick = () => {
        state.reduceMotion = false;
        applyVisualVars();
        syncControlsFromState();
        saveState(true);
    };
}

for (const b of $$("#seg-weather-mode button[data-weather]")) {
    b.onclick = () => {
        state.weatherMode = b.dataset.weather || "off";
        if (state.weatherMode === "auto" && state.weatherCity) refreshLiveWeather(false);
        applyVisualVars();
        syncControlsFromState();
        saveState(true);
    };
}
if ($("#btn-fix-weather-conflict")) {
    $("#btn-fix-weather-conflict").onclick = () => {
        state.reduceMotion = false;
        applyVisualVars();
        syncControlsFromState();
        saveState(true);
    };
}
}
function commitWeatherCity(forceRefresh = true) {
    const inp = $("#inp-weather-city");
    if (!inp) return;
    const clean = String(inp.value || "").trim().slice(0, 80);
    const changed = clean !== state.weatherCity;
    state.weatherCity = clean;
    if (changed) saveState(true);
    if (state.weatherMode === "auto") refreshLiveWeather(forceRefresh);
    updateWeatherLiveBadge();
}
function bindModalMainControlsPart2() {
if ($("#inp-weather-city")) {
    $("#inp-weather-city").addEventListener("keydown", (e) => {
        if (e.key === "Enter") { e.preventDefault(); commitWeatherCity(true); }
    });
    $("#inp-weather-city").addEventListener("blur", () => commitWeatherCity(false));
}
if ($("#btn-weather-refresh")) $("#btn-weather-refresh").onclick = () => commitWeatherCity(true);
if ($("#r-weather-intensity")) {
    $("#r-weather-intensity").oninput = (e) => {
        const pct = Math.max(20, Math.min(100, Math.round(Number(e.target.value) || 70)));
        state.weatherIntensity = pct / 100;
        setTxt("#v-weather-intensity", pct + "%");
        if (typeof syncParallaxAndWeatherRuntime === "function") syncParallaxAndWeatherRuntime(true);
    };
    $("#r-weather-intensity").onchange = () => saveState(true);
}
if ($("#sw-weather-sound")) {
    $("#sw-weather-sound").onclick = () => {
        state.weatherSoundEnabled = !state.weatherSoundEnabled;
        applyVisualVars();
        syncControlsFromState();
        saveState(true);
    };
}
if ($("#r-weather-vol")) {
    $("#r-weather-vol").oninput = (e) => {
        const pct = Math.max(0, Math.min(100, Math.round(Number(e.target.value) || 0)));
        state.weatherVolume = pct / 100;
        setTxt("#v-weather-vol", pct + "%");
        if (typeof syncParallaxAndWeatherRuntime === "function") syncParallaxAndWeatherRuntime(false);
    };
    $("#r-weather-vol").onchange = () => saveState(true);
}
if (typeof window.addEventListener === "function") {
    window.addEventListener("agy-weather-updated", () => updateWeatherLiveBadge());
}

// ===== Event Bindings: Appearance Tab =====
if ($("#cs-lang-btn")) {
    $("#cs-lang-btn").onclick = (e) => {
        e.stopPropagation();
        toggleCselectMenu($("#cs-lang-menu"));
    };
}
for (const b of $$("#cs-lang-menu button[data-lang]")) {
    b.onclick = () => {
        closeAllCselectMenus();
        setLanguage(b.dataset.lang || "ru");
    };
}
for (const b of $$("button[data-theme]")) {
    b.onclick = () => {
        state.themeMode = b.dataset.theme || "dark";
        setColorEditMode(resolveEffectiveThemeMode());
        applyVisualVars({ forceDomSync: true });
        syncControlsFromState();
        saveState(true);
    };
}
for (const b of $$("button[data-contrast]")) {
    b.onclick = () => {
        state.uiContrast = b.dataset.contrast === "high" ? "high" : "default";
        applyVisualVars({ forceDomSync: true });
        syncControlsFromState();
        saveState(true);
    };
}
if ($("#r-alpha")) {
    $("#r-alpha").addEventListener("pointerdown", beginSliderDrag);
    $("#r-alpha").addEventListener("pointerup", endSliderDrag);
    $("#r-alpha").addEventListener("pointercancel", endSliderDrag);
    $("#r-alpha").oninput = (e) => {
        const pct = Math.max(0, Math.min(100, Math.round(Number(e.target.value) || 0)));
        state.panelAlpha = pctToPanelAlpha(pct);
        setTxt("#v-alpha", pct + "%");
        scheduleVisualUpdate({ tokens: true, deferDomSync: true });
        updatePanelBlurHint();
    };
    $("#r-alpha").onchange = () => { endSliderDrag(); applyVisualVars(); saveState(true); };
}
if ($("#r-panel-blur")) {
    $("#r-panel-blur").addEventListener("pointerdown", beginSliderDrag);
    $("#r-panel-blur").addEventListener("pointerup", endSliderDrag);
    $("#r-panel-blur").addEventListener("pointercancel", endSliderDrag);
    $("#r-panel-blur").oninput = (e) => {
        const px = Math.max(0, Math.min(32, Math.round(Number(e.target.value) || 0)));
        state.panelBlurPx = px;
        state.reduceBackdropBlur = px <= 0;
        scheduleVisualUpdate({ tokens: true, deferDomSync: true });
        updatePanelBlurHint();
    };
    $("#r-panel-blur").onchange = () => { endSliderDrag(); applyVisualVars(); saveState(true); };
}
if ($("#sw-autocontrast")) {
    $("#sw-autocontrast").onclick = () => {
        state.autoContrast = !state.autoContrast;
        applyVisualVars();
        syncControlsFromState();
        saveState(true);
    };
}
for (const b of $$("#seg-color-edit button[data-cedit]")) {
    b.onclick = () => {
        setColorEditMode(b.dataset.cedit);
        if (cpPop?.classList?.contains("open") && cpTarget) openColorPicker(cpTarget);
        syncColorSummaryUi();
    };
}
if ($("#sw-adapt-acc")) {
    $("#sw-adapt-acc").onclick = () => {
        state.adaptiveAccent = !state.adaptiveAccent;
        if (state.adaptiveAccent) analyzeCurrentWallpaperOnce({ force: true });
        applyVisualVars({ forceDomSync: true });
        syncControlsFromState();
        saveState(true);
    };
}
for (const b of $$(".color-btn[data-target]")) {
    b.onclick = () => openColorPicker(b.dataset.target);
}
if ($("#cp-close")) $("#cp-close").onclick = closeColorPicker;
if ($("#btn-reset-colors")) {
    $("#btn-reset-colors").onclick = () => {
        const editMode = getColorEditMode();
        if (editMode === "light") {
            state.lightUseCustomBg = false;
            state.lightCustomBgHex = LIGHT_DEFAULT_BG_HEX;
            state.lightUseCustomText = false;
            state.lightCustomTextHex = LIGHT_DEFAULT_TEXT_HEX;
            state.lightCustomAccentHex = LIGHT_DEFAULT_ACCENT_HEX;
        } else {
            state.darkUseCustomBg = false;
            state.darkCustomBgHex = DARK_DEFAULT_BG_HEX;
            state.darkUseCustomText = false;
            state.darkCustomTextHex = DARK_DEFAULT_TEXT_HEX;
            state.darkCustomAccentHex = DARK_DEFAULT_ACCENT_HEX;
        }
        if (state.wallpaperEnabled !== false) state.adaptiveAccent = true;
        if (state.adaptiveAccent) analyzeCurrentWallpaperOnce({ force: true });
        closeColorPicker();
        applyVisualVars({ forceDomSync: true });
        syncControlsFromState();
        saveState(true);
    };
}
if ($("#btn-cp-reset-one")) {
    $("#btn-cp-reset-one").onclick = () => {
        if (!cpTarget) return;
        const editMode = getColorEditMode();
        const isL = editMode === "light";
        if (cpTarget === "bg") {
            if (isL) { state.lightUseCustomBg = false; state.lightCustomBgHex = LIGHT_DEFAULT_BG_HEX; }
            else { state.darkUseCustomBg = false; state.darkCustomBgHex = DARK_DEFAULT_BG_HEX; }
        } else if (cpTarget === "text") {
            if (isL) { state.lightUseCustomText = false; state.lightCustomTextHex = LIGHT_DEFAULT_TEXT_HEX; }
            else { state.darkUseCustomText = false; state.darkCustomTextHex = DARK_DEFAULT_TEXT_HEX; }
        } else if (cpTarget === "accent") {
            if (isL) state.lightCustomAccentHex = LIGHT_DEFAULT_ACCENT_HEX;
            else state.darkCustomAccentHex = DARK_DEFAULT_ACCENT_HEX;
            if (state.wallpaperEnabled !== false) state.adaptiveAccent = true;
        }
        if (cpTarget === "accent" && state.adaptiveAccent) analyzeCurrentWallpaperOnce({ force: true });
        closeColorPicker();
        applyVisualVars({ forceDomSync: true });
        syncControlsFromState();
        saveState(true);
    };
}
}

// Inline Color Picker Dragging
function bindPickerTrack(trackEl, onDrag) {
    if (!trackEl) return;
    trackEl.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        try { trackEl.setPointerCapture?.(e.pointerId); } catch {}
        onDrag(e);
        const move = (mv) => onDrag(mv);
        const up = () => {
            window.removeEventListener("pointermove", move);
            window.removeEventListener("pointerup", up);
            saveState(true);
        };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
    });
}
function bindModalColorAndFontControls() {
bindPickerTrack(cpSv, (e) => {
    const r = cpSv.getBoundingClientRect();
    if (!r.width || !r.height) return;
    cpHsv[1] = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    cpHsv[2] = Math.max(0, Math.min(1, 1 - (e.clientY - r.top) / r.height));
    renderPickerThumbs();
    if (cpTarget) applyTargetHex(cpTarget, getColorEditMode(), hsvToRgb(cpHsv[0], cpHsv[1], cpHsv[2]));
});
bindPickerTrack(cpHue, (e) => {
    const r = cpHue.getBoundingClientRect();
    if (!r.width) return;
    cpHsv[0] = Math.max(0, Math.min(359.9, ((e.clientX - r.left) / r.width) * 360));
    renderPickerThumbs();
    if (cpTarget) applyTargetHex(cpTarget, getColorEditMode(), hsvToRgb(cpHsv[0], cpHsv[1], cpHsv[2]));
});
if (cpHex) {
    cpHex.addEventListener("input", () => {
        const clean = String(cpHex.value || "").trim().toLowerCase();
        if (isHex6(clean) && cpTarget) {
            cpHsv = rgbToHsv(clean);
            renderPickerThumbs();
            applyTargetHex(cpTarget, getColorEditMode(), clean);
        }
    });
    cpHex.addEventListener("change", () => saveState(true));
}

// Font controls
if ($("#cs-font-btn")) {
    $("#cs-font-btn").onclick = (e) => {
        e.stopPropagation();
        toggleCselectMenu($("#cs-font-menu"));
    };
}
if ($("#btn-open-fonts")) $("#btn-open-fonts").onclick = () => apiFetch("/fonts/open", { method: "POST" }).catch(() => {});
if ($("#btn-upload-font")) {
    $("#btn-upload-font").onclick = () => {
        apiFetch("/fonts/add", { method: "POST" }).then((r) => r.json()).then((d) => {
            if (d?.ok && Array.isArray(d.fonts)) {
                registerCustomFonts(d.fonts);
                if (Array.isArray(d.addedFonts) && d.addedFonts.length > 0) {
                    const first = d.addedFonts[0];
                    state.uiFontChoice = "'" + String(first.cssFamily || first.family).replace(/'/g, "") + "', sans-serif";
                    applyVisualVars();
                    saveState(true);
                }
                renderFontOptions();
                renderComposerFontOptions();
            }
        }).catch(() => {});
    };
}
}
let liveUiScaleInFlight = false;
let liveUiScaleInFlightPx = null;
let pendingLiveUiScalePx = null;
let fontScaleDragActive = false;

function clampFontScalePx(px) {
    return Math.max(12, Math.min(18, Math.round(Number(px) || 14)));
}

function flushLiveUiScale() {
    if (liveUiScaleInFlight || pendingLiveUiScalePx == null) return;
    const nextPx = clampFontScalePx(pendingLiveUiScalePx);
    pendingLiveUiScalePx = null;
    liveUiScaleInFlight = true;
    liveUiScaleInFlightPx = nextPx;
    try {
        Promise.resolve(apiFetch("/ui-scale", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ fontSizePx: nextPx }),
        })).catch(() => {}).finally(() => {
            const sentPx = liveUiScaleInFlightPx;
            liveUiScaleInFlight = false;
            liveUiScaleInFlightPx = null;
            if (pendingLiveUiScalePx != null && pendingLiveUiScalePx !== sentPx) {
                flushLiveUiScale();
            } else {
                pendingLiveUiScalePx = null;
            }
        });
    } catch {
        liveUiScaleInFlight = false;
        liveUiScaleInFlightPx = null;
    }
}

function pushLiveUiScale(px) {
    const clamped = clampFontScalePx(px);
    if (liveUiScaleInFlight && pendingLiveUiScalePx == null && clamped === liveUiScaleInFlightPx) return;
    pendingLiveUiScalePx = clamped;
    flushLiveUiScale();
}

function bindModalFontScaleAndPerfControls() {
const fSizeEl = $("#r-fsize");
if (fSizeEl) {
    const applyFontScaleInput = (rawVal) => {
        const px = clampFontScalePx(rawVal);
        state.fontSizePx = px;
        if (String(fSizeEl.value) !== String(px)) fSizeEl.value = String(px);
        const pct = Math.round((px / 14) * 100);
        setTxt("#v-fsize", px + " px · " + pct + "%");
        applyVisualVars();
        pushLiveUiScale(px);
    };
    fSizeEl.oninput = (e) => applyFontScaleInput(e?.target?.value ?? fSizeEl.value);
    fSizeEl.onchange = () => {
        if (fontScaleDragActive) return;
        saveState(true);
    };
    fSizeEl.addEventListener("pointerdown", (e) => {
        if (e.button !== undefined && e.button !== 0) return;
        if (e.isPrimary === false || !Number.isFinite(e.screenX) || typeof fSizeEl.getBoundingClientRect !== "function") return;
        const rect = fSizeEl.getBoundingClientRect();
        if (!rect || rect.width <= 20) return;
        e.preventDefault();
        try { fSizeEl.focus?.({ preventScroll: true }); } catch {}
        const minV = 12;
        const maxV = 18;
        const spanV = maxV - minV;
        const thumbPx = 15;
        const trackCssW = Math.max(24, rect.width - thumbPx);
        const trackCssLeft = rect.left + thumbPx * 0.5;
        const curPx = clampFontScalePx(fSizeEl.value || state.fontSizePx);
        const curFrac = (curPx - minV) / spanV;
        const thumbCssX = trackCssLeft + curFrac * trackCssW;
        const startScale = Math.max(0.75, Math.min(1.5, curPx / 14));
        const usableDipW = trackCssW * startScale;
        const clickedFrac = Math.max(0, Math.min(1, (e.clientX - trackCssLeft) / trackCssW));
        const nearThumb = Number.isFinite(e.clientX) && Math.abs(e.clientX - thumbCssX) <= 14;
        const anchorFrac = nearThumb ? curFrac : clickedFrac;
        const startScreenX = e.screenX;
        const pointerId = e.pointerId;
        fontScaleDragActive = true;
        try { fSizeEl.setPointerCapture?.(pointerId); } catch {}
        if (!nearThumb) {
            const initialVal = minV + Math.round(anchorFrac * spanV);
            if (initialVal !== state.fontSizePx || Number(fSizeEl.value) !== initialVal) {
                applyFontScaleInput(initialVal);
            }
        }
        const onMove = (mv) => {
            if (!fontScaleDragActive) return;
            if (mv.pointerId !== undefined && pointerId !== undefined && mv.pointerId !== pointerId) return;
            if (!Number.isFinite(mv.screenX)) return;
            const nextFrac = Math.max(0, Math.min(1, anchorFrac + (mv.screenX - startScreenX) / usableDipW));
            const nextVal = minV + Math.round(nextFrac * spanV);
            if (nextVal !== state.fontSizePx || Number(fSizeEl.value) !== nextVal) {
                applyFontScaleInput(nextVal);
            }
        };
        const endDrag = (upEv) => {
            if (upEv && upEv.type !== "blur" && upEv.pointerId !== undefined && pointerId !== undefined && upEv.pointerId !== pointerId) return;
            if (!fontScaleDragActive) return;
            fontScaleDragActive = false;
            window.removeEventListener("pointermove", onMove, true);
            window.removeEventListener("pointerup", endDrag, true);
            window.removeEventListener("pointercancel", endDrag, true);
            window.removeEventListener("blur", endDrag);
            try { fSizeEl.releasePointerCapture?.(pointerId); } catch {}
            saveState(true);
        };
        window.addEventListener("pointermove", onMove, true);
        window.addEventListener("pointerup", endDrag, true);
        window.addEventListener("pointercancel", endDrag, true);
        window.addEventListener("blur", endDrag);
    });
}
if ($("#r-radius")) {
    $("#r-radius").oninput = (e) => {
        state.radiusPx = Math.max(0, Math.min(18, Math.round(Number(e.target.value) || 10)));
        setTxt("#v-radius", state.radiusPx + " px");
        applyVisualVars();
    };
    $("#r-radius").onchange = () => saveState(true);
}

// ===== Event Bindings: Widgets & Player Tab =====
if ($("#sw-w-player")) {
    $("#sw-w-player").onclick = (e) => {
        const next = !e.currentTarget.classList.contains("on");
        setSw("#sw-w-player", next);
        emitExtrasPref({ showPlayer: next });
        setDepCollapsed("#sec-w-player-children", !next);
    };
}
for (const b of $$("#seg-w-ppos button[data-ppos]")) {
    b.onclick = () => emitExtrasPref({ playerPosition: b.dataset.ppos || "tabbar" });
}
if ($("#btn-goto-topbar")) $("#btn-goto-topbar").onclick = () => switchTab("accounts");
if ($("#sw-w-hide-idle")) {
    $("#sw-w-hide-idle").onclick = (e) => emitExtrasPref({ hidePlayerWhenIdle: !e.currentTarget.classList.contains("on") });
}
for (const b of $$("#seg-w-pop button[data-pop]")) {
    b.onclick = () => {
        const m = b.dataset.pop === "hover" ? "hover" : "click";
        emitExtrasPref({ widgetOpenMode: m, playerOpenMode: m });
    };
}
for (const b of $$("#seg-w-eq button[data-eqpos]")) {
    b.onclick = () => emitExtrasPref({ eqPosition: b.dataset.eqpos || "composer" });
}
if ($("#btn-fix-eq-motion")) {
    $("#btn-fix-eq-motion").onclick = () => {
        state.reduceMotion = false;
        applyVisualVars();
        syncControlsFromState();
        saveState(true);
    };
}
for (const b of $$("#seg-w-eqsize button[data-eqsize]")) {
    b.onclick = () => emitExtrasPref({ composerEqSize: b.dataset.eqsize || "small" });
}
for (const b of $$("#seg-w-lyricsmode button[data-lyricsmode]")) {
    b.onclick = () => emitExtrasPref({ lyricsBarMode: b.dataset.lyricsmode || "player" });
}
for (const b of $$("#seg-w-complypos button[data-complypos]")) {
    b.onclick = () => emitExtrasPref({ composerLyricsPlacement: b.dataset.complypos || "overlay" });
}
if ($("#r-w-cly-size")) {
    $("#r-w-cly-size").oninput = (e) => {
        const v = Math.max(11, Math.min(20, Math.round(Number(e.target.value) || 15)));
        setTxt("#v-w-cly-size", v + " px");
        emitExtrasPref({ composerLyricsFontSize: v });
    };
}
if ($("#cs-w-compfont-btn")) {
    $("#cs-w-compfont-btn").onclick = (e) => {
        e.stopPropagation();
        toggleCselectMenu($("#cs-w-compfont-menu"));
    };
}
if ($("#r-w-loffset")) {
    $("#r-w-loffset").oninput = (e) => {
        const v = Math.max(-5, Math.min(5, Math.round((Number(e.target.value) || 0) * 10) / 10));
        setTxt("#v-w-loffset", (v > 0 ? "+" : "") + v.toFixed(1) + (isRu() ? " с" : " s"));
        emitExtrasPref({ lyricsOffsetSec: v });
    };
}
if ($("#r-w-lsize")) {
    $("#r-w-lsize").oninput = (e) => {
        const v = Math.max(18, Math.min(36, Math.round(Number(e.target.value) || 24)));
        setTxt("#v-w-lsize", v + " px");
        emitExtrasPref({ lyricsFontSize: v });
    };
}
for (const b of $$("#seg-w-lalign button[data-lalign]")) {
    b.onclick = () => emitExtrasPref({ lyricsAlign: b.dataset.lalign || "center" });
}

if ($("#sw-w-ctx")) {
    $("#sw-w-ctx").onclick = (e) => emitExtrasPref({ showContextRing: !e.currentTarget.classList.contains("on") });
}
if ($("#sw-w-ctx-pct")) {
    $("#sw-w-ctx-pct").onclick = (e) => emitExtrasPref({ showContextPercent: !e.currentTarget.classList.contains("on") });
}
if ($("#sw-w-pulse")) {
    $("#sw-w-pulse").onclick = (e) => emitExtrasPref({ agentPulse: !e.currentTarget.classList.contains("on") });
}
if ($("#sw-w-audio-spec")) {
    $("#sw-w-audio-spec").onclick = (e) => emitExtrasPref({ audioSpectrumEnabled: !e.currentTarget.classList.contains("on") });
}
if ($("#sw-w-audio-pulse")) {
    $("#sw-w-audio-pulse").onclick = (e) => emitExtrasPref({ audioBorderPulseEnabled: !e.currentTarget.classList.contains("on") });
}
if ($("#r-w-audio-sens")) {
    $("#r-w-audio-sens").oninput = (e) => {
        const v = Math.max(0.2, Math.min(2.5, Math.round((Number(e.target.value) || 1.0) * 20) / 20));
        setTxt("#v-w-audio-sens", v.toFixed(2) + "x");
        emitExtrasPref({ audioSensitivity: v });
    };
}
window.addEventListener("agy-audio-status", () => updateAudioStatusUi());
if ($("#btn-fix-pulse-motion")) {
    $("#btn-fix-pulse-motion").onclick = () => {
        state.reduceMotion = false;
        applyVisualVars();
        syncControlsFromState();
        saveState(true);
    };
}

if ($("#sw-w-sfx")) {
    $("#sw-w-sfx").onclick = (e) => {
        const next = !e.currentTarget.classList.contains("on");
        emitExtrasPref({ sfxEnabled: next });
        if (next) window.dispatchEvent(new CustomEvent("agy-sfx-preload"));
    };
}
for (const b of $$("#seg-w-sfx-profile button[data-sfxprofile]")) {
    b.onclick = () => {
        const prof = (b.dataset.sfxprofile === "glass" || b.dataset.sfxprofile === "minimal") ? b.dataset.sfxprofile : "soft";
        emitExtrasPref({ sfxProfile: prof });
        window.dispatchEvent(new CustomEvent("agy-sfx-test", { detail: { profile: prof, kind: "profile" } }));
    };
}
if ($("#r-w-sfx-vol")) {
    $("#r-w-sfx-vol").oninput = (e) => {
        const pct = Math.max(0, Math.min(100, Math.round(Number(e.target.value) || 0)));
        setTxt("#v-w-sfx-vol", pct + "%");
        emitExtrasPref({ sfxVolume: pct / 100 });
    };
}
for (const [sel, key] of [["#sw-w-sfx-typing", "sfxTyping"], ["#sw-w-sfx-ui", "sfxUiClicks"], ["#sw-w-sfx-agent", "sfxAgentEvents"]]) {
    const el = $(sel);
    if (el) el.onclick = () => emitExtrasPref({ [key]: !el.classList.contains("on") });
}
window.addEventListener("agy-extras-synced", () => {
    syncControlsFromState();
});

// ===== Event Bindings: Windows, Tabs & Privacy Tab =====
for (const b of $$("#seg-acc-startup button[data-startup]")) {
    b.onclick = () => {
        state.accountStartupMode = b.dataset.startup || "picker";
        markOtherModalTabsDirty("accounts");
        syncControlsFromState({ tabOnly: "accounts" });
        saveState(true);
    };
}
if ($("#cs-primary-acc-btn")) {
    $("#cs-primary-acc-btn").onclick = (e) => {
        e.stopPropagation();
        toggleCselectMenu($("#cs-primary-acc-menu"));
    };
}
if ($("#sw-acc-stop-close")) {
    $("#sw-acc-stop-close").onclick = () => {
        state.stopServerOnTabClose = state.stopServerOnTabClose === false ? true : false;
        markOtherModalTabsDirty("accounts");
        syncControlsFromState({ tabOnly: "accounts" });
        saveState(true);
    };
}
if ($("#btn-open-picker")) {
    $("#btn-open-picker").onclick = () => apiFetch("/accounts/open-picker", { method: "POST" }).catch(() => {});
}
if ($("#sw-acc-topbar")) {
    $("#sw-acc-topbar").onclick = () => {
        state.showTopTabBar = state.showTopTabBar === false ? true : false;
        applyVisualVars();
        markOtherModalTabsDirty("accounts");
        syncControlsFromState({ tabOnly: "accounts" });
        syncControlsFromState({ tabOnly: "widgets" });
        saveState(true);
    };
}
for (const b of $$("#seg-acc-tb-priority button[data-tbpriority]")) {
    b.onclick = () => emitExtrasPref({ tabbarPriority: b.dataset.tbpriority === "tabs" ? "tabs" : "player" });
}
if ($("#sw-privacy")) {
    $("#sw-privacy").onclick = () => {
        state.privacyMode = !state.privacyMode;
        applyVisualVars({ forcePrivacy: true });
        markOtherModalTabsDirty("accounts");
        syncControlsFromState({ tabOnly: "accounts" });
        saveState(true);
    };
}
for (const b of $$("button[data-preveal]")) {
    b.onclick = () => {
        state.privacyRevealMode = b.dataset.preveal || "modifier";
        applyVisualVars({ forcePrivacy: true });
        markOtherModalTabsDirty("accounts");
        syncControlsFromState({ tabOnly: "accounts" });
        saveState(true);
    };
}
for (const b of $$("button[data-pstyle]")) {
    b.onclick = () => {
        state.privacyHideStyle = b.dataset.pstyle === "mask" ? "mask" : "blur";
        applyVisualVars({ forcePrivacy: true });
        markOtherModalTabsDirty("accounts");
        syncControlsFromState({ tabOnly: "accounts" });
        saveState(true);
    };
}
if ($("#sw-priv-paths")) {
    $("#sw-priv-paths").onclick = () => {
        state.privacyHidePaths = state.privacyHidePaths === false ? true : false;
        applyVisualVars({ forcePrivacy: true });
        markOtherModalTabsDirty("accounts");
        syncControlsFromState({ tabOnly: "accounts" });
        saveState(true);
    };
}
if ($("#sw-acc-gshortcuts")) {
    $("#sw-acc-gshortcuts").onclick = () => {
        state.globalShortcutsEnabled = !state.globalShortcutsEnabled;
        markOtherModalTabsDirty("hotkeys");
        syncControlsFromState({ tabOnly: "hotkeys" });
        saveState(true);
        setTimeout(syncShortcutsStatusFromServer, 120);
    };
}
for (const [sel, key] of [
    ["#sw-acc-gs-tabs", "globalShortcutTabs"],
    ["#sw-acc-gs-privacy", "globalShortcutPrivacy"],
    ["#sw-acc-gs-summon", "globalShortcutSummon"],
]) {
    const el = $(sel);
    if (!el) continue;
    el.onclick = () => {
        state[key] = state[key] === false ? true : false;
        markOtherModalTabsDirty("hotkeys");
        syncControlsFromState({ tabOnly: "hotkeys" });
        saveState(true);
        setTimeout(syncShortcutsStatusFromServer, 120);
    };
}

// ===== Event Bindings: Performance Tab =====
for (const b of $$("#seg-perf-preset button[data-perfpreset]")) {
    b.onclick = () => {
        const p = PERF_PRESETS[b.dataset.perfpreset];
        if (!p) return;
        state.staticWallpaperMode = p.staticWallpaperMode;
        state.pauseVideoInModal = p.pauseVideoInModal;
        state.pauseVideoOnBlur = p.pauseVideoOnBlur;
        state.reduceMotion = p.reduceMotion;
        applyVisualVars({ forceDomSync: true });
        syncVideoPlaybackState();
        syncControlsFromState();
        saveState(true);
    };
}
if ($("#sw-p-static")) {
    $("#sw-p-static").onclick = () => {
        state.staticWallpaperMode = !state.staticWallpaperMode;
        applyVisualVars();
        syncVideoPlaybackState();
        syncControlsFromState();
        saveState(true);
    };
}
if ($("#sw-p-modal")) {
    $("#sw-p-modal").onclick = () => {
        state.pauseVideoInModal = !state.pauseVideoInModal;
        syncVideoPlaybackState();
        syncControlsFromState({ tabOnly: "perf" });
        saveState(true);
    };
}
if ($("#sw-p-blur")) {
    $("#sw-p-blur").onclick = () => {
        state.pauseVideoOnBlur = !state.pauseVideoOnBlur;
        applyVisualVars();
        syncVideoPlaybackState();
        syncControlsFromState({ tabOnly: "perf" });
        saveState(true);
    };
}
if ($("#sw-p-motion")) {
    $("#sw-p-motion").onclick = () => {
        state.reduceMotion = !state.reduceMotion;
        applyVisualVars({ forceDomSync: true });
        syncControlsFromState();
        saveState(true);
    };
}
}

// ===== Export / Import UI & Developer Tools (Dev Dock, DOM Dump, Hot-Reload, Hover Inspector) =====
let ioToastTimer = null;
let devServerInfo = null;
let lastDevActionMsg = "";
let devInspectorActive = false;

function showIoToast(msg, kind = "ok") {
    const toast = $("#settings-io-toast");
    if (!toast) return;
    toast.textContent = String(msg || "");
    toast.className = "io-toast " + (kind === "warn" ? "warn" : "ok");
    setHiddenAnimated(toast, false, 145);
    if (ioToastTimer) clearTimeout(ioToastTimer);
    ioToastTimer = setTimeout(() => {
        ioToastTimer = null;
        setHiddenAnimated(toast, true, 135);
    }, 4200);
}

let selectedExportKind = "settings";
let selectedPresetKind = "theme";
let cachedPresetsList = [];

function renderShaderPresetsGrid() {
    const grid = $("#shader-preset-grid");
    if (!grid || !Array.isArray(SHADER_PRESETS)) return;
    const ru = isRu();
    const langTag = ru ? "ru" : "en";
    if (lastShaderGridLang === langTag && grid.children && grid.children.length === SHADER_PRESETS.length) {
        for (let i = 0; i < grid.children.length; i++) {
            const c = grid.children[i];
            c?.classList?.toggle("active", c.dataset?.shaderid === state.shaderPresetId);
        }
        return;
    }
    lastShaderGridLang = langTag;
    setSafeInnerHtml(grid, "");
    for (const p of SHADER_PRESETS) {
        const card = document.createElement("button");
        card.type = "button";
        card.className = "shader-card" + (state.shaderPresetId === p.id ? " active" : "");
        card.dataset.shaderid = p.id;
        const prev = document.createElement("div");
        prev.className = "shader-card-prev";
        prev.style.background = p.previewGradient || "";
        const nm = document.createElement("div");
        nm.className = "shader-card-name";
        nm.textContent = ru ? p.nameRu : p.nameEn;
        const ds = document.createElement("div");
        ds.className = "shader-card-desc";
        ds.textContent = ru ? p.descRu : p.descEn;
        card.append(prev, nm, ds);
        card.onclick = () => {
            state.bgMode = "shader";
            state.wallpaperEnabled = true;
            state.shaderPresetId = p.id;
            applyVisualVars();
            syncControlsFromState();
            saveState(true);
        };
        grid.appendChild(card);
    }
}

function openGlslEditorModal() {
    const inp = $("#glsl-code-input");
    if (inp) {
        const activeCode = state.shaderPresetId === "custom" && state.shaderCustomCode
            ? state.shaderCustomCode
            : (typeof getShaderPresetById === "function" ? getShaderPresetById(state.shaderPresetId)?.code || "" : "");
        inp.value = activeCode;
    }
    setHidden("#glsl-error-box", true);
    setHiddenAnimated("#glsl-editor-modal", false, 185);
    if (inp && typeof setTimeout === "function") setTimeout(() => { try { inp.focus(); } catch {} }, 25);
}

function updateAudioStatusUi() {
    const lbl = $("#v-w-audio-status");
    if (!lbl) return;
    const ru = isRu();
    const st = window.__agyExtrasApi?.getAudioStatus?.()?.status || "idle";
    const map = {
        loopback_active: ru ? "Состояние: музыка слышна (живая реакция)" : "Status: listening to PC audio",
        linux_monitor_active: ru ? "Состояние: музыка слышна (звук Linux)" : "Status: listening to Linux audio",
        paused_hidden: ru ? "Состояние: на паузе (окно свёрнуто)" : "Status: paused (window hidden)",
        fallback_css: ru ? "Состояние: упрощённая анимация (без захвата звука)" : "Status: basic animation (audio capture unavailable)",
        disabled: ru ? "Состояние: отключено в настройках" : "Status: disabled in settings",
        idle: ru ? "Состояние: ждём, пока заиграет музыка" : "Status: waiting for music",
    };
    lbl.textContent = map[st] || map.idle;
}

function syncExportKindUi() {
    for (const b of $$("#seg-export-kind button[data-expkind]")) {
        b.classList?.toggle("active", b.dataset.expkind === selectedExportKind);
    }
    for (const b of $$("#seg-preset-kind button[data-pkind]")) {
        b.classList?.toggle("active", b.dataset.pkind === selectedPresetKind);
    }
    const ru = isRu();
    setTip("#btn-export-settings", selectedExportKind === "theme"
        ? (ru ? "Сохранить только оформление (.agy-theme.json)" : "Save appearance only (.agy-theme.json)")
        : (ru ? "Сохранить все настройки (.agy-settings.json)" : "Save all settings (.agy-settings.json)"));
}

function renderPresetsList() {
    const listEl = $("#presets-list");
    if (!listEl) return;
    const ru = isRu();
    const listSig = (ru ? "ru" : "en") + "\0" + (Array.isArray(cachedPresetsList)
        ? cachedPresetsList.map((pr) => (pr.id || "") + ":" + (pr.name || "") + ":" + (pr.isThemeOnly ? 1 : 0)).join("|")
        : "");
    if (lastPresetsListSig === listSig && listEl.children && listEl.children.length > 0) {
        return;
    }
    lastPresetsListSig = listSig;
    setSafeInnerHtml(listEl, "");
    if (!Array.isArray(cachedPresetsList) || cachedPresetsList.length === 0) {
        const emp = document.createElement("div");
        emp.className = "wp-empty";
        emp.textContent = ru ? "Сохранённых наборов пока нет" : "No saved presets yet";
        listEl.appendChild(emp);
        return;
    }
    for (const pr of cachedPresetsList) {
        const row = document.createElement("div");
        row.className = "preset-item";
        const left = document.createElement("div");
        left.className = "preset-item-left";
        const sw = document.createElement("span");
        sw.className = "preset-swatch";
        const accColor = pr?.meta?.customAccentHex || (pr?.meta?.accentRgb ? "rgb(" + pr.meta.accentRgb + ")" : "#60a5fa");
        sw.style.background = accColor;
        const nm = document.createElement("span");
        nm.className = "preset-name";
        nm.textContent = pr.name || pr.id;
        const pill = document.createElement("span");
        pill.className = "preset-kind-pill";
        pill.textContent = pr.isThemeOnly ? (ru ? "Тема" : "Theme") : (ru ? "Всё" : "Full");
        left.append(sw, nm, pill);

        const acts = document.createElement("div");
        acts.className = "preset-actions";
        const applyBtn = document.createElement("button");
        applyBtn.type = "button";
        applyBtn.className = "btn-inline";
        applyBtn.textContent = ru ? "Применить" : "Apply";
        applyBtn.onclick = () => applyPresetFromUi(pr.id);
        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "cf-del";
        delBtn.setAttribute("data-agy-tip", ru ? "Удалить набор" : "Delete preset");
        delBtn.textContent = "×";
        delBtn.onclick = () => deletePresetFromUi(pr.id);
        acts.append(applyBtn, delBtn);
        row.append(left, acts);
        listEl.appendChild(row);
    }
}

async function refreshPresetsFromServer() {
    if (Number(__wpBoot.port || 0) <= 0) return;
    try {
        const res = await apiFetch("/settings/presets").then((r) => r.json());
        if (res && Array.isArray(res.presets)) {
            cachedPresetsList = res.presets;
            renderPresetsList();
        }
    } catch {}
}

async function savePresetFromUi() {
    const ru = isRu();
    const inp = $("#inp-preset-name");
    const rawName = String(inp?.value || "").trim();
    const name = rawName || ((ru ? "Набор " : "Preset ") + new Date().toLocaleTimeString());
    try {
        const res = await apiFetch("/settings/presets/save", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name, kind: selectedPresetKind }),
        }).then((r) => r.json());
        if (res?.ok) {
            if (inp) inp.value = "";
            if (Array.isArray(res.presets)) cachedPresetsList = res.presets;
            renderPresetsList();
            showIoToast((ru ? "Набор сохранён: " : "Preset saved: ") + (res.name || name), "ok");
        } else {
            showIoToast(ru ? "Не удалось сохранить набор" : "Failed to save preset", "warn");
        }
    } catch {
        showIoToast(ru ? "Ошибка при сохранении набора" : "Preset save error", "warn");
    }
}

async function applyPresetFromUi(id) {
    const ru = isRu();
    try {
        const res = await apiFetch("/settings/presets/apply", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id }),
        }).then((r) => r.json());
        if (res?.ok && res.bundle?.appearance) {
            applyImportedAppearanceState(res.bundle.appearance);
            showIoToast((ru ? "Включён набор: " : "Applied preset: ") + (res.presetName || id), "ok");
        }
    } catch {
        showIoToast(ru ? "Не удалось включить набор" : "Preset apply error", "warn");
    }
}

async function deletePresetFromUi(id) {
    try {
        const res = await apiFetch("/settings/presets/delete", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id }),
        }).then((r) => r.json());
        if (Array.isArray(res?.presets)) {
            cachedPresetsList = res.presets;
            renderPresetsList();
        }
    } catch {}
}

function applyImportedAppearanceState(appearanceObj) {
    if (!appearanceObj || typeof appearanceObj !== "object") return;
    hydrateFromObject(appearanceObj);
    if (resolveBgModeLocal() === "wallpaper" && state.videos.length > 0) {
        let targetIdx = state.currentId ? state.videos.findIndex((v) => v.id === state.currentId) : -1;
        if (targetIdx < 0 && state.currentIndex >= 0 && state.currentIndex < state.videos.length) targetIdx = state.currentIndex;
        if (targetIdx < 0) targetIdx = 0;
        playVideoAtIndex(targetIdx);
    }
    applyPanelTranslations();
    applyVisualVars({ forceDomSync: true });
    syncControlsFromState();
    syncVideoPlaybackState();
    resetTimer();
    window.dispatchEvent(new CustomEvent("agy-set-lang", { detail: { lang: state.lang, persist: false } }));
    window.dispatchEvent(new CustomEvent("agy-extras-synced"));
}

async function exportSettingsBundleFromUi(kindOverride = null) {
    const ru = isRu();
    const kind = kindOverride === "theme" || kindOverride === "settings" ? kindOverride : selectedExportKind;
    try {
        const res = await apiFetch("/settings/export-save", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ kind }),
        }).then((r) => r.json());
        if (res?.canceled) return res;
        if (res?.ok) {
            const label = String(res.fileName || res.path || (kind === "theme" ? "theme.agy-theme.json" : "settings.agy-settings.json")).split(/[\\/]/).pop();
            showIoToast((ru ? "Экспортировано: " : "Exported: ") + label, "ok");
            return res;
        }
        showIoToast(ru ? "Не удалось экспортировать файл" : "Failed to export file", "warn");
        return res;
    } catch {
        showIoToast(ru ? "Ошибка экспорта" : "Export error", "warn");
        return { ok: false };
    }
}

async function importSettingsBundleFromUi(bundleOverride = null) {
    const ru = isRu();
    try {
        const body = bundleOverride ? { bundle: bundleOverride } : { pickFile: true };
        const res = await apiFetch("/settings/import", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
        }).then((r) => r.json());
        if (res?.canceled) return res;
        if (res?.ok && res.bundle) {
            applyImportedAppearanceState(res.bundle.appearance);
            showIoToast(
                res.kind === "theme"
                    ? (ru ? "Тема импортирована и применена" : "Theme imported & applied")
                    : (ru ? "Настройки импортированы и применены" : "Settings imported & applied"),
                "ok"
            );
            return res;
        }
        showIoToast(ru ? "Неверный файл или ошибка импорта" : "Invalid file or import error", "warn");
        return res;
    } catch {
        showIoToast(ru ? "Ошибка импорта" : "Import error", "warn");
        return { ok: false };
    }
}

function updateDevTracerUi() {
    const ru = isRu();
    const trace = lastAccentTrace || {};
    const effMode = resolveEffectiveThemeMode();
    const effAcc = !state.adaptiveAccent
        ? hexToRgbTriplet(resolveEffectiveAccentHex(), BASE_THEME.accentRgb)
        : (state.adaptiveRgb || BASE_THEME.accentRgb);
    const lines = [
        `ConfigDir: ${devServerInfo?.userConfigDir || "(AppData/default)"}`,
        `PatcherRoot: ${devServerInfo?.patcherRootDir || "none"} (diskAssets=${Boolean(devServerInfo?.hasDevDiskAssets)})`,
        `Theme: ${effMode} | Wallpaper: ${state.wallpaperEnabled === false ? "solid" : (trace.activeKind || "none")} (${trace.width || 0}x${trace.height || 0}, ready=${trace.readyState || 0})`,
        `Accent: ${state.adaptiveAccent ? "AUTO" : "CUSTOM"} -> sampled=[${trace.sampledRgb || "—"}] active=[${effAcc}] (${trace.reason || "—"})`,
        trace.error ? `CanvasError: ${trace.error}` : null,
        lastDevActionMsg ? `Last: ${lastDevActionMsg}` : (ru ? "Хоткеи: Ctrl+Alt+Shift+D (дамп), R (reload), I (инспектор)" : "Hotkeys: Ctrl+Alt+Shift+D (dump), R (reload), I (inspector)"),
    ].filter(Boolean);
    const txt = lines.join("\n");
    if ($("#dev-tracer-box")) $("#dev-tracer-box").textContent = txt;
    if ($("#dev-dock-stat")) $("#dev-dock-stat").textContent = lines.slice(-3).join("\n");
    for (const id of ["#btn-dev-inspect", "#btn-dock-inspect"]) {
        $(id)?.classList?.toggle("active", devInspectorActive);
    }
}

function syncDevDockVisibility() {
    const dock = $("#agy-dev-dock");
    if (!dock) return;
    const on = Boolean(state.devModeEnabled);
    setHiddenAnimated(dock, !on, 135);
    if (!on && devInspectorActive) {
        setDevInspectorActive(false);
    }
}

async function refreshDevInfoFromServer() {
    if (Number(__wpBoot.port || 0) <= 0) return null;
    try {
        const res = await apiFetch("/dev/info").then((r) => r.json());
        if (res?.ok) {
            devServerInfo = res;
            updateDevTracerUi();
            return res;
        }
    } catch {}
    return null;
}

function describeElementShort(el) {
    if (!el || !el.tagName) return "unknown";
    let s = String(el.tagName).toLowerCase();
    if (el.id) s += "#" + el.id;
    const cls = typeof el.className === "string"
        ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 4).join(".")
        : "";
    if (cls) s += "." + cls;
    return s;
}

function buildSerializedDomDump() {
    const parts = [];
    const rootStyle = document.documentElement?.style;
    const tokenLines = [];
    if (rootStyle && typeof rootStyle.getPropertyValue === "function") {
        for (const v of [
            "--agy-accent-rgb", "--agy-panel-alpha", "--agy-panel-blur", "--agy-radius", "--agy-radius-sm",
            "--agy-surface-popover", "--agy-surface-dropdown", "--agy-bg-solid", "--agy-fg", "--agy-border-strong",
        ]) {
            tokenLines.push(`${v}: ${rootStyle.getPropertyValue(v) || "(unset)"}`);
        }
    }
    const datasetJson = JSON.stringify(document.documentElement?.dataset || {}, null, 2);
    parts.push("[ROOT TOKENS & DATASET]");
    parts.push(`URL: ${typeof window.location?.href === "string" ? window.location.href : "n/a"}`);
    parts.push(`Viewport: ${window.innerWidth || 0}x${window.innerHeight || 0} dpr=${window.devicePixelRatio || 1}`);
    parts.push("html.dataset = " + datasetJson);
    parts.push(tokenLines.join("\n"));

    parts.push("\n[ACCENT & FX TRACE]");
    parts.push(JSON.stringify({
        accentTrace: analyzeCurrentWallpaperOnce({ retryOnBlack: false }),
        fx: window.__agyThemeApi?.getFxRuntimeSnapshot?.() || null,
    }, null, 2));

    parts.push("\n[ACTIVE OVERLAYS, DROPDOWNS & BACKDROP CHAINS]");
    try {
        const overlays = Array.from(document.querySelectorAll?.('[role="dialog"], [role="menu"], [role="listbox"], [data-slot*="content"], [data-agy-surface-panel], [data-agy-nested-popup-host]') || []);
        for (const ov of overlays.slice(0, 40)) {
            const cs = typeof getComputedStyle === "function" ? getComputedStyle(ov) : {};
            const rect = ov.getBoundingClientRect?.() || {};
            const chain = typeof inspectBackdropChain === "function" ? inspectBackdropChain(ov) : [];
            const blockers = chain.filter((c) => c.blocksBackdropFilter);
            parts.push(JSON.stringify({
                el: describeElementShort(ov),
                rect: { x: Math.round(rect.left || 0), y: Math.round(rect.top || 0), w: Math.round(rect.width || 0), h: Math.round(rect.height || 0) },
                bg: cs.backgroundColor || "",
                backdropFilter: cs.backdropFilter || cs.webkitBackdropFilter || "",
                radius: cs.borderRadius || "",
                opacity: cs.opacity || "",
                overflow: cs.overflow || "",
                blockers,
            }));
        }
    } catch {}

    parts.push("\n[RAW DOCUMENT DOM]");
    parts.push(String(document.documentElement?.outerHTML || "(documentElement.outerHTML unavailable)"));

    if (shadowHost?.shadowRoot) {
        parts.push("\n[RAW SHADOW DOM: SETTINGS (#backdrop)]");
        const bd = shadowHost.shadowRoot.getElementById?.("backdrop");
        parts.push(String(bd?.outerHTML || shadowHost.shadowRoot.innerHTML || ""));
    }
    const exHost = document.getElementById?.("agy-extras-shadow-host");
    if (exHost?.shadowRoot) {
        parts.push("\n[RAW SHADOW DOM: EXTRAS]");
        parts.push(String(exHost.shadowRoot.innerHTML || ""));
    }
    return parts.join("\n");
}

async function captureAndSaveDomDump() {
    const ru = isRu();
    if (!state.devModeEnabled) return { ok: false, error: "dev_mode_disabled" };
    const content = buildSerializedDomDump();
    try {
        const res = await apiFetch("/dev/dump", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ content }),
        }).then((r) => r.json());
        if (res?.ok) {
            lastDevActionMsg = (ru ? "Дамп: " : "Dump: ") + res.fileName + " (" + res.lines + (ru ? " строк)" : " lines)");
            try { await navigator.clipboard?.writeText?.(res.path); } catch {}
            updateDevTracerUi();
            showIoToast(lastDevActionMsg, "ok");
            return res;
        }
        lastDevActionMsg = (ru ? "Ошибка дампа: " : "Dump failed: ") + (res?.error || "err");
        updateDevTracerUi();
        return res;
    } catch (err) {
        lastDevActionMsg = (ru ? "Ошибка дампа: " : "Dump failed: ") + String(err?.message || err);
        updateDevTracerUi();
        return { ok: false };
    }
}

async function runDevHotReload() {
    const ru = isRu();
    if (!state.devModeEnabled) return { ok: false, error: "dev_mode_disabled" };
    try {
        const res = await apiFetch("/dev/hot-assets").then((r) => r.json());
        if (!res?.ok || !res.assets) {
            lastDevActionMsg = (ru ? "Hot-Reload ошибка: " : "Hot-Reload err: ") + (res?.error || "no_assets");
            updateDevTracerUi();
            showIoToast(lastDevActionMsg, "warn");
            return res;
        }
        const a = res.assets;
        const pal = computeResolvedPalette();
        const tokensResolved = String(a.tokensCss || "")
            .replace(/\{\{ACCENT_RGB\}\}/g, pal.accentRgb || BASE_THEME.accentRgb)
            .replace(/\{\{TINT_RGB\}\}/g, pal.tintRgb || BASE_THEME.tintRgb)
            .replace(/\{\{UI_FONT\}\}/g, state.uiFontChoice || BASE_THEME.uiFont)
            .replace(/\{\{MONO_FONT\}\}/g, BASE_THEME.monoFont)
            .replace(/\{\{FONT_SIZE\}\}/g, "14px");
        const combinedIdeCss = [
            tokensResolved,
            a.wallpaperLayerCss || "",
            a.ideSurfacesCss || "",
            a.modalsAndPopoversCss || "",
            a.browserChromeCss || "",
        ].join("\n\n");

        let hotStyle = document.getElementById("agy-dev-hot-css");
        if (!hotStyle && (document.head || document.documentElement)) {
            hotStyle = document.createElement("style");
            hotStyle.id = "agy-dev-hot-css";
            (document.head || document.documentElement).appendChild(hotStyle);
        }
        if (hotStyle) hotStyle.textContent = combinedIdeCss;
        const mdStyle = document.getElementById("agy-md-override-css");
        if (mdStyle && typeof a.markdownOverrideCss === "string") {
            mdStyle.textContent = a.markdownOverrideCss;
        }
        if (shadowStyle && typeof a.settingsCss === "string") {
            shadowStyle.textContent = a.settingsCss;
        }
        applyVisualVars({ forceDomSync: true });
        if (typeof syncPanelSurfaces === "function") syncPanelSurfaces(document);
        syncControlsFromState();
        lastDevActionMsg = ru ? "Hot-Reload: CSS с диска применён" : "Hot-Reload: disk CSS applied";
        updateDevTracerUi();
        showIoToast(lastDevActionMsg, "ok");
        return { ok: true, dir: res.dir };
    } catch (err) {
        lastDevActionMsg = (ru ? "Hot-Reload ошибка: " : "Hot-Reload err: ") + String(err?.message || err);
        updateDevTracerUi();
        return { ok: false };
    }
}

let inspListenersAttached = false;
let devInspectorRaf = 0;
let devInspectorPending = null;
function renderInspectorForElement(target, cx, cy) {
    const out = $("#agy-dev-insp-outline");
    const card = $("#agy-dev-insp-card");
    if (!out || !card || !target || !target.getBoundingClientRect) return;
    const rect = target.getBoundingClientRect();
    out.style.left = Math.round(rect.left) + "px";
    out.style.top = Math.round(rect.top) + "px";
    out.style.width = Math.max(2, Math.round(rect.width)) + "px";
    out.style.height = Math.max(2, Math.round(rect.height)) + "px";
    setHidden(out, false);

    const cs = typeof getComputedStyle === "function" ? getComputedStyle(target) : {};
    const agyAttrs = Array.from(target.attributes || [])
        .filter((at) => at.name.startsWith("data-agy") || at.name === "role")
        .map((at) => `${at.name}=${at.value || "1"}`)
        .join(" ");
    const chain = typeof inspectBackdropChain === "function" ? inspectBackdropChain(target) : [];
    const blockers = chain.filter((c) => c.blocksBackdropFilter).map((c) => c.selector || c.tag || "ancestor");
    const infoLines = [
        describeElementShort(target) + ` (${Math.round(rect.width)}x${Math.round(rect.height)})`,
        agyAttrs ? `attrs: ${agyAttrs}` : null,
        `bg: ${cs.backgroundColor || "—"} | blur: ${cs.backdropFilter || cs.webkitBackdropFilter || "none"}`,
        `radius: ${cs.borderRadius || "0px"} | z: ${cs.zIndex || "auto"} (${cs.position || "static"})`,
        blockers.length ? `BLOCKERS: ${blockers.join(", ")}` : "blur-chain: clear",
    ].filter(Boolean);
    card.textContent = infoLines.join("\n");
    const cardLeft = (cx || 0) > (window.innerWidth || 1200) * 0.5 ? 16 : Math.max(16, (window.innerWidth || 1200) - 410);
    const cardTop = (cy || 0) > (window.innerHeight || 800) * 0.5 ? 16 : Math.max(16, (window.innerHeight || 800) - 150);
    card.style.left = cardLeft + "px";
    card.style.top = cardTop + "px";
    setHidden(card, false);
    return infoLines.join("\n");
}

function setDevInspectorActive(nextOn) {
    devInspectorActive = Boolean(nextOn) && Boolean(state.devModeEnabled);
    if (!devInspectorActive) {
        if (devInspectorRaf && typeof cancelAnimationFrame === "function") {
            cancelAnimationFrame(devInspectorRaf);
            devInspectorRaf = 0;
        }
        devInspectorPending = null;
        setHidden("#agy-dev-insp-outline", true);
        setHidden("#agy-dev-insp-card", true);
    }
    if (devInspectorActive && !inspListenersAttached) {
        inspListenersAttached = true;
        window.addEventListener("mousemove", (e) => {
            if (!devInspectorActive) return;
            const t = e.target;
            if (!t || t === shadowHost || shadowHost?.contains?.(t)) return;
            devInspectorPending = { target: t, x: e.clientX, y: e.clientY };
            if (!devInspectorRaf) {
                const schedFn = typeof requestAnimationFrame === "function" ? requestAnimationFrame : (fn) => setTimeout(fn, 16);
                devInspectorRaf = schedFn(() => {
                    devInspectorRaf = 0;
                    const p = devInspectorPending;
                    devInspectorPending = null;
                    if (devInspectorActive && p && p.target?.isConnected !== false) {
                        renderInspectorForElement(p.target, p.x, p.y);
                    }
                });
            }
        }, true);
        window.addEventListener("click", (e) => {
            if (!devInspectorActive) return;
            const t = e.target;
            if (t === shadowHost || shadowHost?.contains?.(t)) return;
            e.preventDefault();
            e.stopPropagation();
            const txt = renderInspectorForElement(t, e.clientX, e.clientY) || "";
            if (txt) {
                lastDevActionMsg = "Inspect:\n" + txt;
                try { navigator.clipboard?.writeText?.(txt); } catch {}
            }
            setDevInspectorActive(false);
        }, true);
    }
    updateDevTracerUi();
}

function toggleDevMode(nextState) {
    state.devModeEnabled = Boolean(nextState);
    applyVisualVars();
    syncControlsFromState();
    saveState(true);
    if (state.devModeEnabled) refreshDevInfoFromServer();
}

function bindModalDevDockControls() {
if ($("#btn-export-settings")) $("#btn-export-settings").onclick = () => exportSettingsBundleFromUi();
if ($("#btn-import-settings")) $("#btn-import-settings").onclick = () => importSettingsBundleFromUi();
for (const b of $$("#seg-export-kind button[data-expkind]")) {
    b.onclick = () => {
        selectedExportKind = b.dataset.expkind === "theme" ? "theme" : "settings";
        syncExportKindUi();
    };
}
for (const b of $$("#seg-preset-kind button[data-pkind]")) {
    b.onclick = () => {
        selectedPresetKind = b.dataset.pkind === "settings" ? "settings" : "theme";
        syncExportKindUi();
    };
}
if ($("#btn-export-theme")) $("#btn-export-theme").onclick = () => exportSettingsBundleFromUi("theme");
if ($("#btn-export-full")) $("#btn-export-full").onclick = () => exportSettingsBundleFromUi("settings");
if ($("#btn-import-theme-tab")) $("#btn-import-theme-tab").onclick = () => importSettingsBundleFromUi();
if ($("#btn-save-preset")) $("#btn-save-preset").onclick = () => savePresetFromUi();
if ($("#sw-p-devmode")) $("#sw-p-devmode").onclick = () => toggleDevMode(!state.devModeEnabled);
if ($("#btn-dev-dock-close")) $("#btn-dev-dock-close").onclick = () => toggleDevMode(false);
if ($("#btn-dev-dock-min")) $("#btn-dev-dock-min").onclick = () => $("#agy-dev-dock")?.classList?.toggle("minimized");
for (const id of ["#btn-dev-dump", "#btn-dock-dump"]) {
    if ($(id)) $(id).onclick = () => captureAndSaveDomDump();
}
for (const id of ["#btn-dev-reload", "#btn-dock-reload"]) {
    if ($(id)) $(id).onclick = () => runDevHotReload();
}
for (const id of ["#btn-dev-inspect", "#btn-dock-inspect"]) {
    if ($(id)) $(id).onclick = () => setDevInspectorActive(!devInspectorActive);
}
for (const id of ["#btn-dev-resample", "#btn-dock-resample"]) {
    if ($(id)) $(id).onclick = () => {
        const trace = analyzeCurrentWallpaperOnce({ retryOnBlack: true, saveIfChanged: true, force: true });
        lastDevActionMsg = "Resample: " + (trace.sampledRgb || trace.reason || "done");
        updateDevTracerUi();
    };
}

// Dragging floating Dev Dock
if ($("#dev-dock-head") && $("#agy-dev-dock")) {
    let draggingDock = false;
    let startX = 0, startY = 0, origLeft = 0, origTop = 0;
    $("#dev-dock-head").addEventListener("mousedown", (e) => {
        if (e.target?.closest?.("button")) return;
        const dock = $("#agy-dev-dock");
        const r = dock.getBoundingClientRect();
        draggingDock = true;
        startX = e.clientX;
        startY = e.clientY;
        origLeft = r.left;
        origTop = r.top;
        dock.style.right = "auto";
        dock.style.bottom = "auto";
        dock.style.left = Math.round(origLeft) + "px";
        dock.style.top = Math.round(origTop) + "px";
    });
    window.addEventListener("mousemove", (e) => {
        if (!draggingDock) return;
        const dock = $("#agy-dev-dock");
        if (!dock) return;
        const nx = Math.max(8, Math.min((window.innerWidth || 1200) - 120, origLeft + (e.clientX - startX)));
        const ny = Math.max(8, Math.min((window.innerHeight || 800) - 48, origTop + (e.clientY - startY)));
        dock.style.left = Math.round(nx) + "px";
        dock.style.top = Math.round(ny) + "px";
    });
    window.addEventListener("mouseup", () => { draggingDock = false; });
}
}

// Dev Tools Hotkeys (Ctrl+Alt+Shift+D/R/I) — active only when devModeEnabled=true
window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && devInspectorActive) {
        e.preventDefault();
        setDevInspectorActive(false);
        return;
    }
    if (!state.devModeEnabled || !e.ctrlKey || !e.altKey || !e.shiftKey) return;
    if (e.code === "KeyD") {
        e.preventDefault();
        captureAndSaveDomDump();
    } else if (e.code === "KeyR") {
        e.preventDefault();
        runDevHotReload();
    } else if (e.code === "KeyI") {
        e.preventDefault();
        setDevInspectorActive(!devInspectorActive);
    }
}, true);

if (typeof window.__agyThemeApi === "object" && window.__agyThemeApi) {
    Object.assign(window.__agyThemeApi, {
        getAccentTrace: () => ({ ...lastAccentTrace }),
        resampleAccent: () => analyzeCurrentWallpaperOnce({ retryOnBlack: true, saveIfChanged: true, force: true }),
        ensureModalUiBuilt,
        isModalUiReady: () => Boolean(modalUiReady),
        captureDomDump: captureAndSaveDomDump,
        buildSerializedDomDump,
        hotReloadDevAssets: runDevHotReload,
        toggleDevInspector: () => setDevInspectorActive(!devInspectorActive),
        exportSettingsBundle: exportSettingsBundleFromUi,
        importSettingsBundle: importSettingsBundleFromUi,
    });
}

// ===== Keyboard, Focus & Video Lifecycle Sync =====
window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
        const glslModal = $("#glsl-editor-modal");
        if (glslModal && !glslModal.hidden) {
            setHiddenAnimated(glslModal, true, 150);
            return;
        }
    }
    if (e.key === "Escape" && backdrop?.classList?.contains("open")) {
        if (resetPopOpen) { closeResetPopover(); return; }
        if (cpPop?.classList?.contains("open")) { closeColorPicker(); return; }
        if (fltPopover?.classList?.contains("open")) {
            setOpenAnimated(fltPopover, false, "open", "closing", 130);
            btnFltOpts?.setAttribute?.("aria-expanded", "false");
            return;
        }
        closeModal();
    }
});

window.addEventListener("pagehide", () => {
    if (ioToastTimer) { clearTimeout(ioToastTimer); ioToastTimer = null; }
    clearAllSettingsMotionTimers();
});

let tabVisible = typeof INITIAL_TAB_VISIBLE === "boolean" ? INITIAL_TAB_VISIBLE : (__wpBoot.initialTabVisible !== false);
let windowFocused = typeof window.__agyHostWindowFocused === "boolean" ? window.__agyHostWindowFocused : true;
const initTs = Date.now();

function captureBgVideoFramePoster(videoEl) {
    if (typeof captureVideoPosterDataUrl === "function") {
        return captureVideoPosterDataUrl(videoEl, 960, 0.82);
    }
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

function resolveSyncedBgVideoTime(durationSec, fallbackTime = 0) {
    const dur = Number(durationSec);
    if (!Number.isFinite(dur) || dur <= 0.5) return Math.max(0, Number(fallbackTime) || 0);
    const rate = Math.max(0.25, Math.min(2, Number(state.playbackRate) || 1));
    const elapsedSec = Math.max(0, (Date.now() - sharedVideoEpochMs) / 1000) * rate;
    return elapsedSec % dur;
}

function restoreDeferredBgVideoIfNeeded() {
    if (typeof clearHiddenVideoDetachTimer === "function") clearHiddenVideoDetachTimer();
    if (resolveBgModeLocal() !== "wallpaper" || state.wallpaperEnabled === false) return false;
    if (activeMediaEl === sceneImg) {
        const targetImg = deferredSceneImgSrc || detachedSceneImgSrc || "";
        if (!targetImg) return false;
        deferredSceneImgSrc = "";
        detachedSceneImgSrc = "";
        currentStreamUrl = targetImg;
        sceneImgRawSrc = targetImg;
        sceneImg.style.display = "";
        sceneImg.style.opacity = "1";
        if (sceneImg.style.filter !== (lastVideoFilterStr || "none")) sceneImg.style.filter = lastVideoFilterStr || "none";
        if (sceneImg.src !== targetImg) {
            sceneImgDecodedSrc = "";
            sceneImg.src = targetImg;
            if (typeof armSceneImgDecodeWatch === "function") armSceneImgDecodeWatch(sceneImg, targetImg);
            if (typeof sceneImg.addEventListener === "function") {
                sceneImg.addEventListener("load", () => {
                    if (!String(sceneImg.src || "").startsWith("blob:") && typeof scheduleBakeStaticSceneImg === "function") {
                        scheduleBakeStaticSceneImg(120);
                    }
                }, { once: true });
            }
        }
        return true;
    }
    if (activeMediaEl !== bgVideo) return false;
    const targetSrc = deferredBgVideoSrc || detachedBgVideoSrc || "";
    if (!targetSrc) {
        if (bgVideo.src && Number.isFinite(bgVideo.duration) && bgVideo.duration > 0.5) {
            try {
                const synced = resolveSyncedBgVideoTime(bgVideo.duration, bgVideo.currentTime);
                if (Math.abs((Number(bgVideo.currentTime) || 0) - synced) > 0.35) {
                    bgVideo.currentTime = synced;
                }
            } catch {}
        }
        return false;
    }
    const resumeTime = (!deferredBgVideoSrc && detachedBgVideoSrc && Number.isFinite(detachedBgVideoTime) && detachedBgVideoTime > 0)
        ? detachedBgVideoTime
        : 0;
    deferredBgVideoSrc = "";
    detachedBgVideoSrc = "";
    detachedBgVideoTime = 0;
    currentStreamUrl = targetSrc;
    bgVideo.style.display = "";
    bgVideo.style.opacity = "1";
    bgVideo.muted = state.muted;
    bgVideo.volume = state.wallpaperVolume;
    bgVideo.playbackRate = state.playbackRate;
    if (bgVideo.src !== targetSrc) {
        bgVideoFirstFrameReady = false;
        if (INITIAL_MEDIA && INITIAL_MEDIA.posterUrl && (!state.currentId || state.currentId === INITIAL_MEDIA.id) && !bgVideo.getAttribute?.("poster")) {
            try { bgVideo.setAttribute?.("poster", INITIAL_MEDIA.posterUrl); } catch {}
        }
        const restorePoster = bgVideo.getAttribute?.("poster") || "";
        if (restorePoster && typeof showVideoPosterBackdrop === "function") {
            showVideoPosterBackdrop(restorePoster);
        }
        bgVideo.src = targetSrc;
        if (typeof bgVideo.addEventListener === "function") {
            const seekRestore = () => {
                try {
                    const dur = Number(bgVideo.duration);
                    const synced = resolveSyncedBgVideoTime(dur, resumeTime);
                    if (Number.isFinite(synced) && synced > 0) {
                        if (!Number.isFinite(dur) || synced < dur) bgVideo.currentTime = synced;
                    }
                } catch {}
            };
            const clearPosterOnce = () => {
                try { bgVideo.removeAttribute?.("poster"); } catch {}
            };
            bgVideo.addEventListener("loadedmetadata", seekRestore, { once: true });
            bgVideo.addEventListener("playing", clearPosterOnce, { once: true });
            bgVideo.addEventListener("loadeddata", clearPosterOnce, { once: true });
        }
    }
    return true;
}

function scheduleHiddenVideoDetach() {
    if (hiddenDetachTimer || typeof setTimeout !== "function") return;
    hiddenDetachTimer = setTimeout(() => {
        hiddenDetachTimer = null;
        const stillHidden = !tabVisible || document.visibilityState === "hidden";
        if (!stillHidden || state.wallpaperEnabled === false) return;
        if (activeMediaEl === sceneImg) {
            // Keep decoded static sceneImg attached on hidden tabs (0% GPU/CPU when hidden, eliminates black flash on tab switch)
            return;
        }
        if (activeMediaEl !== bgVideo) return;
        const activeSrc = bgVideo.currentSrc || bgVideo.src || currentStreamUrl || "";
        if (!activeSrc) return;
        detachedBgVideoSrc = activeSrc;
        detachedBgVideoTime = Number.isFinite(Number(bgVideo.currentTime)) ? Number(bgVideo.currentTime) : 0;
        try {
            const framePoster = captureBgVideoFramePoster(bgVideo);
            if (framePoster) {
                bgVideo.setAttribute?.("poster", framePoster);
                if (typeof showVideoPosterBackdrop === "function") showVideoPosterBackdrop(framePoster);
            } else if (INITIAL_MEDIA && INITIAL_MEDIA.posterUrl && (!state.currentId || state.currentId === INITIAL_MEDIA.id)) {
                bgVideo.setAttribute?.("poster", INITIAL_MEDIA.posterUrl);
                if (typeof showVideoPosterBackdrop === "function") showVideoPosterBackdrop(INITIAL_MEDIA.posterUrl);
            }
        } catch {}
        try {
            bgVideoFirstFrameReady = false;
            bgVideo.pause?.();
            bgVideo.removeAttribute?.("src");
            bgVideo.load?.();
        } catch {}
    }, 3500);
}

function syncVideoPlaybackState(opts = null) {
    if (!(opts && opts.skipFxSync) && typeof syncParallaxAndWeatherRuntime === "function") {
        syncParallaxAndWeatherRuntime();
    }
    if (state.wallpaperEnabled === false || (activeMediaEl !== bgVideo && activeMediaEl !== sceneImg)) {
        if (typeof clearHiddenVideoDetachTimer === "function") clearHiddenVideoDetachTimer();
        return;
    }
    const isViewportHidden = !tabVisible || document.visibilityState === "hidden";
    if (!isViewportHidden) {
        restoreDeferredBgVideoIfNeeded();
    } else {
        scheduleHiddenVideoDetach();
    }
    if (activeMediaEl !== bgVideo) return;
    const shouldPause =
        state.paused ||
        state.staticWallpaperMode ||
        isViewportHidden ||
        (state.pauseVideoOnBlur && !windowFocused) ||
        (state.pauseVideoInModal && backdrop?.classList?.contains("open"));
    if (shouldPause) {
        try { bgVideo.pause?.(); } catch {}
    } else if (bgVideo.style.display !== "none" && bgVideo.src) {
        bgVideo.play?.().catch?.(() => {});
    }
    if (previewVideo && backdrop?.classList?.contains("open") && state.activeTab === "wallpapers") {
        if (state.paused || state.staticWallpaperMode || isViewportHidden || (state.pauseVideoOnBlur && !windowFocused)) {
            try { previewVideo.pause?.(); } catch {}
        } else if (previewVideo.style.display !== "none" && previewVideo.src) {
            previewVideo.play?.().catch?.(() => {});
        }
    }
}

let autoResumeAttempts = 0;
let autoResumeSrc = "";
function shouldPlayActiveBgVideoNow() {
    return state.wallpaperEnabled !== false &&
        activeMediaEl === bgVideo &&
        Boolean(bgVideo && bgVideo.src) &&
        bgVideo.style.display !== "none" &&
        !state.paused &&
        !state.staticWallpaperMode &&
        tabVisible &&
        document.visibilityState !== "hidden" &&
        !(state.pauseVideoOnBlur && !windowFocused) &&
        !(state.pauseVideoInModal && backdrop?.classList?.contains("open"));
}
function ensureActiveBgVideoPlayback() {
    if (!shouldPlayActiveBgVideoNow()) return;
    if (bgVideo.paused) {
        bgVideo.play?.().catch?.(() => {});
    }
}

window.addEventListener("blur", () => {
    if (window.__agyHostFocusSync) return;
    windowFocused = false;
    setFxViewportState({ windowFocused: false });
    syncVideoPlaybackState({ skipFxSync: true });
});
window.addEventListener("focus", () => {
    const hasDocFocus = typeof document.hasFocus === "function" ? Boolean(document.hasFocus()) : false;
    windowFocused = hasDocFocus || (window.__agyHostFocusSync ? (window.__agyHostWindowFocused !== false) : true);
    if (hasDocFocus) window.__agyHostWindowFocused = true;
    autoResumeAttempts = 0;
    setFxViewportState({ windowFocused });
    syncVideoPlaybackState({ skipFxSync: true });
});
window.addEventListener("agy-host-focus", (e) => {
    const focused = e?.detail?.focused !== false;
    window.__agyHostFocusSync = true;
    window.__agyHostWindowFocused = focused;
    windowFocused = focused;
    if (focused) autoResumeAttempts = 0;
    syncVideoPlaybackState({ skipFxSync: true });
});
document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
        setFxViewportState({ tabVisible });
        syncVideoPlaybackState({ skipFxSync: true });
    } else {
        const hasDocFocus = typeof document.hasFocus === "function" ? Boolean(document.hasFocus()) : false;
        windowFocused = hasDocFocus || (window.__agyHostFocusSync ? (window.__agyHostWindowFocused !== false) : true);
        if (hasDocFocus) window.__agyHostWindowFocused = true;
        autoResumeAttempts = 0;
        setFxViewportState({ tabVisible, windowFocused });
        syncVideoPlaybackState({ skipFxSync: true });
    }
});
if (typeof bgVideo.addEventListener === "function") {
    bgVideo.addEventListener("playing", () => {
        autoResumeAttempts = 0;
        autoResumeSrc = bgVideo.src || "";
    });
    bgVideo.addEventListener("loadeddata", ensureActiveBgVideoPlayback);
    bgVideo.addEventListener("canplay", ensureActiveBgVideoPlayback);
    bgVideo.addEventListener("pause", () => {
        if (state.wallpaperEnabled === false || activeMediaEl !== bgVideo || !bgVideo.src) return;
        if (autoResumeSrc !== bgVideo.src) {
            autoResumeSrc = bgVideo.src;
            autoResumeAttempts = 0;
        }
        if (shouldPlayActiveBgVideoNow() && autoResumeAttempts < 4) {
            autoResumeAttempts++;
            setTimeout(() => {
                ensureActiveBgVideoPlayback();
            }, 70);
        }
    });
}
window.addEventListener("agy-tab-visibility", (e) => {
    const det = e && e.detail ? e.detail : {};
    tabVisible = det.visible !== false;
    if (tabVisible) {
        autoResumeAttempts = 0;
        if (typeof document.hasFocus === "function" && document.hasFocus()) {
            window.__agyHostWindowFocused = true;
            windowFocused = true;
        }
    }
    setFxViewportState({
        tabVisible,
        windowFocused,
        parallax: det.parallax || null,
        videoEpochMs: det.videoEpochMs,
        weatherEpochMs: det.weatherEpochMs,
        tabSwitch: Boolean(det.tabSwitch),
    });
    syncVideoPlaybackState({ skipFxSync: true });
    if (tabVisible && typeof window.__agyHandleBootVisibilityReveal === "function") {
        window.__agyHandleBootVisibilityReveal("tab-activated");
    }
});

const observer = new MutationObserver(() => {
    mountLayer();
    if (modalUiReady) mountShadow();
});
if (document.documentElement) {
    observer.observe(document.documentElement, { childList: true });
}

// ===== SSE Synchronization & Initial Bootstrap =====
if (typeof EventSource === "function" && Number(__wpBoot.port || 0) > 0) {
    const wpEs = window.__agySharedEventSource || (window.__agySharedEventSource = new EventSource(withToken(BASE_URL + "/events")));
    wpEs.addEventListener("config", (ev) => {
        try {
            if (Date.now() - (window.__agyLastWpSaveTs || 0) < 450) return;
            if (fontScaleDragActive) return;
            const incoming = JSON.parse(ev.data || "{}");
            const nextCfgSig = computeConfigVisualSig(incoming);
            if (nextCfgSig && nextCfgSig === lastAppliedConfigSig) return;
            const prevLang = state.lang;
            const prevPaused = state.paused;
            const prevStatic = state.staticWallpaperMode;
            const prevWeatherCity = state.weatherCity;
            const prevWeatherMode = state.weatherMode;
            const prevId = state.currentId;
            hydrateFromObject(incoming);
            rebuildFilteredList();
            if (state.currentId && state.currentId !== prevId) {
                const idx = state.videos.findIndex((v) => v.id === state.currentId);
                if (idx >= 0) playVideoAtIndex(idx, 0, { skipSave: true });
            }
            if (bgVideo) bgVideo.playbackRate = state.playbackRate;
            if (state.lang !== prevLang) {
                applyPanelTranslations();
                window.dispatchEvent(new CustomEvent("agy-set-lang", { detail: { lang: state.lang, persist: false } }));
            }
            if (state.weatherMode === "auto" && (state.weatherCity !== prevWeatherCity || state.weatherMode !== prevWeatherMode)) {
                refreshLiveWeather(false);
            }
            applyVisualVars({ deferDomSync: !tabVisible, forceDomSync: tabVisible });
            lastAppliedConfigSig = computeConfigVisualSig(state);
            if (modalUiReady && backdrop?.classList?.contains("open")) {
                syncControlsFromState({ tabOnly: state.activeTab });
            } else {
                markAllModalTabsDirty();
            }
            if (state.paused !== prevPaused || state.staticWallpaperMode !== prevStatic) {
                syncVideoPlaybackState();
            }
        } catch {}
    });
    wpEs.addEventListener("fonts", (ev) => {
        try {
            const payload = JSON.parse(ev.data || "{}");
            if (Array.isArray(payload.fonts)) {
                registerCustomFonts(payload.fonts);
                if (modalUiReady && backdrop?.classList?.contains("open") && state.activeTab === "theme") {
                    renderFontOptions();
                    renderComposerFontOptions();
                } else {
                    dirtyModalTabs.add("theme");
                    dirtyModalTabs.add("widgets");
                    modalSyncDirty = true;
                }
            }
        } catch {}
    });
    wpEs.addEventListener("extras", () => {
        if (backdrop?.classList?.contains("open")) syncControlsFromState({ tabOnly: state.activeTab });
        else markAllModalTabsDirty();
    });
    wpEs.addEventListener("wallpaper-metrics", (ev) => {
        try {
            const m = JSON.parse(ev.data || "{}");
            if (typeof applyExternalWallpaperMetrics === "function") {
                applyExternalWallpaperMetrics(m);
            }
        } catch {}
    });
    wpEs.addEventListener("video-proxy-ready", (ev) => {
        try {
            const payload = JSON.parse(ev.data || "{}");
            if (!payload || !payload.id) return;
            if (Array.isArray(state.videos)) {
                const matchItem = state.videos.find((v) => v && v.id === payload.id);
                if (matchItem) matchItem.proxyBakedFilter = payload.bakedFilter || null;
            }
            if (payload.id !== state.currentId) return;
            if (resolveBgModeLocal() !== "wallpaper" || activeMediaEl !== bgVideo) return;
            activeVideoBakedFilter = payload.bakedFilter || null;
            const streamIdx = Number.isInteger(payload.index) ? payload.index : state.currentIndex;
            const sep = withToken(BASE_URL + "/stream/" + streamIdx).includes("?") ? "&" : "?";
            const proxyUrl = withToken(BASE_URL + "/stream/" + streamIdx) + sep + "vp=" + (Number(payload.ts) || Date.now());
            currentStreamUrl = proxyUrl;
            if (typeof applyVideoFilterFast === "function") applyVideoFilterFast();
            const curTabVisible = typeof tabVisible === "boolean" ? tabVisible : INITIAL_TAB_VISIBLE;
            if (!curTabVisible || document.visibilityState === "hidden") {
                if (deferredBgVideoSrc) deferredBgVideoSrc = proxyUrl;
                if (detachedBgVideoSrc) detachedBgVideoSrc = proxyUrl;
                return;
            }
            if (!bgVideo || !bgVideo.src) return;
            const resumeTime = Number.isFinite(bgVideo.currentTime) ? bgVideo.currentTime : 0;
            const wasPlaying = !bgVideo.paused && !state.paused && !state.staticWallpaperMode;
            bgVideo.src = proxyUrl;
            if (resumeTime > 0.25 && typeof bgVideo.addEventListener === "function") {
                bgVideo.addEventListener("loadedmetadata", () => {
                    try {
                        if (Number.isFinite(bgVideo.duration) && resumeTime < bgVideo.duration - 0.5) {
                            bgVideo.currentTime = resumeTime;
                        }
                    } catch {}
                }, { once: true });
            }
            if (wasPlaying) bgVideo.play().catch(() => {});
        } catch {}
    });
    wpEs.addEventListener("video-poster-ready", (ev) => {
        try {
            const payload = JSON.parse(ev.data || "{}");
            if (!payload || !payload.id) return;
            if (Array.isArray(state.videos)) {
                const matchItem = state.videos.find((v) => v && v.id === payload.id);
                if (matchItem) matchItem.posterCached = true;
            }
            if (payload.id !== state.currentId) return;
            if (resolveBgModeLocal() !== "wallpaper" || activeMediaEl !== bgVideo || bgVideoFirstFrameReady) return;
            if (Number.isInteger(payload.index) && typeof showVideoPosterBackdrop === "function") {
                showVideoPosterBackdrop(withToken(BASE_URL + "/poster/" + payload.index));
            }
        } catch {}
    });
    wpEs.addEventListener("shortcuts", (ev) => {
        try {
            lastShortcutsStatus = JSON.parse(ev.data || "{}");
            renderShortcutsStatusBanner();
        } catch {}
    });
    wpEs.addEventListener("accounts", (ev) => {
        try {
            const payload = ev && ev.data ? JSON.parse(ev.data) : null;
            if (payload && Array.isArray(payload.accounts)) {
                cachedAccountsList = payload.accounts;
                if (backdrop?.classList?.contains("open") && state.activeTab === "accounts") {
                    renderPrimaryAccountSelect();
                    accountsTabDirty = false;
                } else {
                    accountsTabDirty = true;
                }
                return;
            }
        } catch {}
        if (backdrop?.classList?.contains("open") && state.activeTab === "accounts") {
            loadAccountsForTab();
        } else {
            accountsTabDirty = true;
        }
    });
    if (!window.__agySsePagehideHooked) {
        window.__agySsePagehideHooked = true;
        window.addEventListener("pagehide", () => {
            clearAccentRetryTimers();
            clearUpdateCheckTimers();
            clearUpToDateTimer();
            try { window.__agySharedEventSource?.close?.(); } catch {}
            window.__agySharedEventSource = null;
        });
    }
}

function syncUpdateButtonUi() {
    if (!modalUiReady || !shadow) return;
    const ru = isRu();
    const st = String(lastUpdaterState?.type || "idle");
    const ver = lastUpdaterState?.update?.version ? ` v${lastUpdaterState.update.version}` : "";
    const showUpToDate = st === "idle" && upToDateFeedbackUntil > Date.now();
    let label = showUpToDate
        ? (ru ? "Уже последняя версия" : "Already up to date")
        : (ru ? "Проверить обновления" : "Check for updates");
    let tip = showUpToDate
        ? (ru ? "Установлена актуальная версия Antigravity" : "Antigravity is up to date")
        : (ru ? "Проверить наличие обновлений Antigravity" : "Check for Antigravity updates");
    let disabled = false;
    let ready = false;
    if (st === "checking-for-updates") {
        label = ru ? "Проверка обновлений..." : "Checking for updates...";
        disabled = true;
    } else if (st === "available-for-download" || st === "downloading") {
        label = ru ? `Скачивание${ver}...` : `Downloading${ver}...`;
        disabled = true;
    } else if (st === "ready") {
        label = ru ? `Обновить${ver}` : `Restart to update${ver}`;
        tip = ru ? "Перезапустить Antigravity и установить обновление" : "Restart Antigravity to install update";
        ready = true;
    }
    setTxt("#t-check-updates", label);
    setTip("#btn-check-updates", tip);
    if (btnCheckUpdates) {
        btnCheckUpdates.disabled = disabled;
        if (ready) btnCheckUpdates.setAttribute("data-update-ready", "1");
        else btnCheckUpdates.removeAttribute("data-update-ready");
        if (showUpToDate) btnCheckUpdates.setAttribute("data-update-status", "up-to-date");
        else btnCheckUpdates.removeAttribute("data-update-status");
    }
}

function bindModalUpdaterControls() {
if (btnCheckUpdates) {
    btnCheckUpdates.addEventListener("click", () => {
        const updater = typeof window !== "undefined" ? window.electronUpdater : null;
        if (!updater) return;
        const st = String(lastUpdaterState?.type || "idle");
        if (st === "ready") {
            void updater.quitAndInstall?.();
        } else if (st === "idle" || st === "error") {
            upToDateFeedbackUntil = 0;
            clearUpToDateTimer();
            clearUpdateCheckTimers();
            lastUpdaterState = { type: "checking-for-updates" };
            syncUpdateButtonUi();
            updateCheckProbeTimerId = setTimeout(() => {
                updateCheckProbeTimerId = null;
                if (String(lastUpdaterState?.type || "idle") !== "checking-for-updates") return;
                Promise.resolve(updater.getState?.()).then((liveState) => {
                    if (String(lastUpdaterState?.type || "idle") !== "checking-for-updates") return;
                    if (liveState && typeof liveState === "object" && String(liveState.type || "idle") === "idle") {
                        clearUpdateCheckTimers();
                        lastUpdaterState = liveState;
                        syncUpdateButtonUi();
                    }
                }).catch(() => {});
            }, 1200);
            updateCheckTimeoutId = setTimeout(() => {
                updateCheckTimeoutId = null;
                if (String(lastUpdaterState?.type || "idle") === "checking-for-updates") {
                    clearUpdateCheckTimers();
                    lastUpdaterState = { type: "idle" };
                    syncUpdateButtonUi();
                }
            }, 20000);
            void Promise.resolve(updater.checkForUpdates?.()).catch(() => {
                clearUpdateCheckTimers();
                lastUpdaterState = { type: "idle" };
                syncUpdateButtonUi();
            });
        }
    });
}
}

if (typeof window !== "undefined" && window.electronUpdater) {
    try {
        window.electronUpdater.onStateChanged?.((nextState) => {
            applyIncomingUpdaterState(nextState);
        });
        Promise.resolve(window.electronUpdater.getState?.()).then((st) => {
            if (st && typeof st === "object") {
                if (String(st.type || "idle") !== "checking-for-updates") clearUpdateCheckTimers();
                lastUpdaterState = st;
                syncUpdateButtonUi();
            }
        }).catch(() => {});
    } catch {}
}

applyVisualVars();
if (state.devModeEnabled) {
    ensureModalUiBuilt();
}

if (Number(__wpBoot.port || 0) > 0) {
    let settingsBootSyncStarted = false;
    let settingsBootSyncTimer = null;
    const runSettingsBootSync = () => {
        if (settingsBootSyncStarted) return;
        settingsBootSyncStarted = true;
        if (settingsBootSyncTimer) {
            clearTimeout(settingsBootSyncTimer);
            settingsBootSyncTimer = null;
        }
        // Modal-only /accounts/list & /shortcuts/status load lazily when Settings Modal opens — zero cold-start waste!
        Promise.all([
            apiFetch("/config").then((r) => r.json()).catch(() => ({})),
            apiFetch("/list").then((r) => r.json()).catch(() => ({ videos: [] })),
            apiFetch("/fonts/list").then((r) => r.json()).catch(() => ({ fonts: [] })),
        ]).then(([cfg, listData, fontsData]) => {
            hydrateFromObject(cfg, { isBootSync: true });
            if (Array.isArray(fontsData?.fonts)) registerCustomFonts(fontsData.fonts);
            state.allVideos = Array.isArray(listData?.videos) ? listData.videos : [];
            rebuildFilteredList();
            if (state.videos.length > 0) {
                let targetIdx = state.currentId ? state.videos.findIndex((v) => v.id === state.currentId) : -1;
                if (targetIdx < 0 && state.currentIndex >= 0 && state.currentIndex < state.videos.length) targetIdx = state.currentIndex;
                if (targetIdx < 0) targetIdx = 0;
                playVideoAtIndex(targetIdx, 0, { skipSave: true, forceSample: !state.wallpaperSampled });
            }
            if (state.weatherMode === "auto" && state.weatherCity) refreshLiveWeather(false);
            const bootPostSig = computeConfigVisualSig(state);
            if (bootPostSig !== lastAppliedConfigSig) {
                applyPanelTranslations();
                applyVisualVars({ deferDomSync: !tabVisible, forceDomSync: tabVisible });
                lastAppliedConfigSig = computeConfigVisualSig(state);
            }
            if (modalUiReady) {
                if (wpList && wpList.children && wpList.children.length === 0) {
                    renderVideoList($("#inp-search")?.value || "");
                }
                syncControlsFromState();
            }
            resetTimer();
            if (state.devModeEnabled) refreshDevInfoFromServer();
        }).catch(() => {});
    };
    window.__agyEnsureSettingsBootSync = runSettingsBootSync;
    const canDeferSettingsBoot = Boolean(
        INITIAL_MEDIA && INITIAL_MEDIA.src &&
        INITIAL_CONFIG && Object.keys(INITIAL_CONFIG).length > 0 &&
        typeof setTimeout === "function"
    );
    if (canDeferSettingsBoot) {
        settingsBootSyncTimer = setTimeout(runSettingsBootSync, 900);
        window.addEventListener("pagehide", () => {
            if (settingsBootSyncTimer) { clearTimeout(settingsBootSyncTimer); settingsBootSyncTimer = null; }
        }, { once: true });
    } else {
        runSettingsBootSync();
    }
}
