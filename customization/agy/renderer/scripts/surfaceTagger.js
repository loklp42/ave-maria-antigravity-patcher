// Adaptive panel surface tagging, pill polarity normalizer and backdrop-root diagnosis
function normalizeSurfaceScopeRoots(docRef, roots) {
    if (!roots || !docRef) return null;
    const raw = Array.isArray(roots) ? roots : Array.from(roots);
    if (raw.length === 0) return null;
    const out = [];
    for (let i = 0; i < raw.length; i++) {
        const r = raw[i];
        if (!r || r.nodeType !== 1) continue;
        if (r === docRef.body || r === docRef.documentElement || r.id === "root" || r.id === "app") {
            return null;
        }
        out.push(r);
    }
    return out.length > 0 ? out : null;
}

function queryUniqueInScopes(scopes, sel) {
    const out = [];
    const seen = new Set();
    for (let i = 0; i < scopes.length; i++) {
        const sc = scopes[i];
        if (!sc || sc.nodeType !== 1) continue;
        if (typeof sc.matches === "function" && sc.matches(sel) && !seen.has(sc)) {
            seen.add(sc);
            out.push(sc);
        }
        if (typeof sc.querySelectorAll === "function") {
            const found = sc.querySelectorAll(sel);
            for (let j = 0; j < found.length; j++) {
                const n = found[j];
                if (n && !seen.has(n)) {
                    seen.add(n);
                    out.push(n);
                }
            }
        }
    }
    return out;
}

function syncEditorPaneTags(docRef = document, roots = null) {
    if (!docRef || !docRef.querySelectorAll) return 0;
    const EDITOR_MARKER_SEL = '.file-viewer-root, [data-testid="file-viewer"], .diff-view-mode-detail, .monaco-diff-editor, .monaco-editor, .cm-editor, [data-diff-type], [data-testid="code-gutter-diff"], [data-testid="diff-gutter-strip"], [data-file-uri]';
    const OUTER_VIEWER_SEL = '.file-viewer-root, [data-testid="file-viewer"], .diff-view-mode-detail, .monaco-diff-editor, .monaco-editor, .cm-editor';
    const DIFF_ROW_MARKER_SEL = '[data-diff-type], [data-testid="code-gutter-diff"], [data-testid="diff-gutter-strip"]';
    const scopeRoots = normalizeSurfaceScopeRoots(docRef, roots);
    const scoped = Boolean(scopeRoots);
    const nextPanes = new Set();
    const visitedParents = new WeakMap();
    const markers = scoped ? queryUniqueInScopes(scopeRoots, EDITOR_MARKER_SEL) : docRef.querySelectorAll(EDITOR_MARKER_SEL);
    for (let i = 0; i < markers.length; i++) {
        const el = markers[i];
        if (!el || el.nodeType !== 1) continue;
        if (typeof el.matches === "function" && el.matches(DIFF_ROW_MARKER_SEL) && el.parentElement && typeof el.parentElement.closest === "function" && el.parentElement.closest(OUTER_VIEWER_SEL)) {
            continue;
        }
        if (typeof el.closest === "function" && el.closest('[data-main-content-body], .surface-composer, [aria-label="Sidebar"], [data-testid="title-menu-bar"], #agy-wp-shadow-host, #agy-extras-shadow-host, [data-browser-hole], [data-agy-browser-chrome="1"], [data-agy-browser-bar]')) {
            continue;
        }
        let best = null;
        let cur = el;
        const walkPath = [];
        while (cur && cur.nodeType === 1 && cur !== docRef.body && cur !== docRef.documentElement && cur.id !== "root" && cur.id !== "app") {
            if (visitedParents.has(cur)) {
                const cachedBest = visitedParents.get(cur);
                if (cachedBest) best = cachedBest;
                else best = null;
                break;
            }
            walkPath.push(cur);
            if (typeof cur.matches === "function" && cur.matches('[data-split-panes], [data-split-root="true"], [data-testid="title-menu-bar"], .agy-shell, .agy-inset-shell, [data-agy-browser-hole-anc="1"], [data-agy-browser-chrome="1"], [data-agy-browser-bar]')) {
                break;
            }
            if (typeof cur.querySelector === "function" && cur.querySelector('[data-main-content-body], [aria-label="Sidebar"], [data-testid="title-menu-bar"], .surface-composer, [data-agy-browser-hole-active="1"], [data-agy-browser-chrome="1"], [data-agy-browser-bar]')) {
                break;
            }
            best = cur;
            cur = cur.parentElement;
        }
        for (let wi = 0; wi < walkPath.length; wi++) {
            visitedParents.set(walkPath[wi], best);
        }
        if (best) nextPanes.add(best);
    }
    let prevTagged;
    if (scoped) {
        const prevList = queryUniqueInScopes(scopeRoots, '[data-agy-editor-pane="1"]');
        const prevSet = new Set(prevList);
        for (let i = 0; i < scopeRoots.length; i++) {
            const ancPane = typeof scopeRoots[i].closest === "function" ? scopeRoots[i].closest('[data-agy-editor-pane="1"]') : null;
            if (ancPane && !prevSet.has(ancPane)) {
                // Only inspect ancestor editor pane if it still has markers or lost all markers
                if (typeof ancPane.querySelector === "function" && !ancPane.querySelector(EDITOR_MARKER_SEL)) {
                    prevSet.add(ancPane);
                }
            }
        }
        prevTagged = Array.from(prevSet);
    } else {
        prevTagged = docRef.querySelectorAll('[data-agy-editor-pane="1"]');
    }
    for (let i = 0; i < prevTagged.length; i++) {
        const oldPane = prevTagged[i];
        if (!nextPanes.has(oldPane) && typeof oldPane.removeAttribute === "function") {
            oldPane.removeAttribute("data-agy-editor-pane");
        }
    }
    for (const pane of nextPanes) {
        if (pane.getAttribute("data-agy-editor-pane") !== "1") {
            pane.setAttribute("data-agy-editor-pane", "1");
        }
    }
    return nextPanes.size;
}

const cssColorParseCache = new Map();
function parseCssColorWithAlpha(bg, docRef) {
    if (!bg || typeof bg !== "string") return null;
    if (bg === "rgba(0, 0, 0, 0)" || bg === "transparent" || bg === "none") return null;
    const cached = cssColorParseCache.get(bg);
    if (cached !== undefined) return cached;
    const storeParsed = (val) => {
        if (cssColorParseCache.size >= 512) cssColorParseCache.clear();
        cssColorParseCache.set(bg, val);
        return val;
    };
    const s = bg.trim().toLowerCase();
    if (!s || s === "transparent" || s === "none" || s === "rgba(0, 0, 0, 0)") return storeParsed(null);
    const parseAlpha = (tok) => {
        if (tok === undefined || tok === null || tok === "") return 1;
        const t = String(tok).trim();
        if (t === "none") return 0;
        if (t.endsWith("%")) return Math.max(0, Math.min(1, parseFloat(t) / 100));
        return Math.max(0, Math.min(1, parseFloat(t)));
    };
    const clamp255 = (n) => Math.max(0, Math.min(255, Math.round(n)));
    const parseRgbChan = (tok) => {
        const t = String(tok).trim();
        if (t === "none") return 0;
        if (t.endsWith("%")) return clamp255((parseFloat(t) / 100) * 255);
        return clamp255(parseFloat(t));
    };
    const parseUnit = (tok, pctScale = 1) => {
        const t = String(tok).trim();
        if (t === "none") return 0;
        if (t.endsWith("%")) return (parseFloat(t) / 100) * pctScale;
        return parseFloat(t);
    };
    const oklabToRgb = (L, oa, ob) => {
        const l_ = L + 0.3963377774 * oa + 0.2158037573 * ob;
        const m_ = L - 0.1055613458 * oa - 0.0638541728 * ob;
        const s_ = L - 0.0894841775 * oa - 1.2914855480 * ob;
        const l = l_ * l_ * l_, m = m_ * m_ * m_, sv = s_ * s_ * s_;
        const lr = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * sv;
        const lg = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * sv;
        const lb = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * sv;
        const to255 = (c) => clamp255((c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(Math.max(0, c), 1 / 2.4) - 0.055) * 255);
        return [to255(lr), to255(lg), to255(lb)];
    };

    let m = /^rgba?\(\s*([^,\s/]+)[,\s]+([^,\s/]+)[,\s]+([^,\s/)]+)(?:\s*[,/]\s*([^\s)]+))?\s*\)$/.exec(s);
    if (m) {
        const rgb = [parseRgbChan(m[1]), parseRgbChan(m[2]), parseRgbChan(m[3])];
        const a = parseAlpha(m[4]);
        return storeParsed(rgb.every(Number.isFinite) && Number.isFinite(a) ? { rgb, a } : null);
    }
    m = /^color\(\s*(srgb-linear|srgb|display-p3|a98-rgb|prophoto-rgb|rec2020)\s+([^\s/]+)\s+([^\s/]+)\s+([^\s/)]+)(?:\s*\/\s*([^\s)]+))?\s*\)$/.exec(s);
    if (m) {
        const space = m[1];
        const toSrgb255 = (u) => space === "srgb-linear"
            ? clamp255((u <= 0.0031308 ? 12.92 * u : 1.055 * Math.pow(Math.max(0, u), 1 / 2.4) - 0.055) * 255)
            : clamp255(u * 255);
        const rgb = [toSrgb255(parseUnit(m[2])), toSrgb255(parseUnit(m[3])), toSrgb255(parseUnit(m[4]))];
        const a = parseAlpha(m[5]);
        return storeParsed(rgb.every(Number.isFinite) && Number.isFinite(a) ? { rgb, a } : null);
    }
    m = /^oklab\(\s*([^\s/]+)\s+([^\s/]+)\s+([^\s/)]+)(?:\s*\/\s*([^\s)]+))?\s*\)$/.exec(s);
    if (m) {
        const L = parseUnit(m[1], 1);
        const oa = parseUnit(m[2], 0.4);
        const ob = parseUnit(m[3], 0.4);
        const a = parseAlpha(m[4]);
        if (Number.isFinite(L) && Number.isFinite(oa) && Number.isFinite(ob) && Number.isFinite(a)) {
            return storeParsed({ rgb: oklabToRgb(L, oa, ob), a });
        }
    }
    m = /^oklch\(\s*([^\s/]+)\s+([^\s/]+)\s+([^\s/)]+)(?:\s*\/\s*([^\s)]+))?\s*\)$/.exec(s);
    if (m) {
        const L = parseUnit(m[1], 1);
        const C = parseUnit(m[2], 0.4);
        const hRaw = m[3];
        let hRad = 0;
        if (hRaw !== "none") {
            hRad = parseFloat(hRaw) * (Math.PI / 180);
            if (hRaw.endsWith("rad")) hRad = parseFloat(hRaw);
            else if (hRaw.endsWith("turn")) hRad = parseFloat(hRaw) * Math.PI * 2;
            else if (hRaw.endsWith("grad")) hRad = parseFloat(hRaw) * (Math.PI / 200);
        }
        const a = parseAlpha(m[4]);
        if (Number.isFinite(L) && Number.isFinite(C) && Number.isFinite(hRad) && Number.isFinite(a)) {
            return storeParsed({ rgb: oklabToRgb(L, C * Math.cos(hRad), C * Math.sin(hRad)), a });
        }
    }
    m = /^#([0-9a-f]{3,8})$/.exec(s);
    if (m) {
        const h = m[1];
        if (h.length === 3 || h.length === 4) {
            const rgb = [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16)];
            const a = h.length === 4 ? parseInt(h[3] + h[3], 16) / 255 : 1;
            return storeParsed({ rgb, a });
        }
        if (h.length === 6 || h.length === 8) {
            const rgb = [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
            const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
            return storeParsed({ rgb, a });
        }
    }
    if (docRef && typeof docRef.createElement === "function") {
        try {
            const cvs = docRef._agyColorProbeCanvas || (docRef._agyColorProbeCanvas = docRef.createElement("canvas"));
            if (cvs && typeof cvs.getContext === "function") {
                cvs.width = 1;
                cvs.height = 1;
                const ctx = cvs.getContext("2d", { willReadFrequently: true });
                if (ctx) {
                    ctx.clearRect(0, 0, 1, 1);
                    ctx.fillStyle = "rgba(0,0,0,0)";
                    ctx.fillStyle = bg;
                    ctx.fillRect(0, 0, 1, 1);
                    const d = ctx.getImageData(0, 0, 1, 1).data;
                    return storeParsed({ rgb: [d[0], d[1], d[2]], a: d[3] / 255 });
                }
            }
        } catch {}
    }
    return storeParsed(null);
}

let lastPillSurfaceKey = "";
let checkedPillNodes = new WeakMap();
let checkedInnerNodes = new WeakMap();
let checkedSubmenuNodes = new WeakMap();
const PILL_TAG_SEL = "div, button, span, a, label, section, header, li";
const PILL_SKIP_MATCH_SEL = '[data-main-content-body], [data-agy-editor-pane="1"], [data-browser-hole], [data-agy-browser-hole-active="1"], [data-agy-browser-hole-anc="1"], [data-agy-browser-chrome="1"], [data-agy-browser-bar], [data-agy-browser-omnibox="1"], [data-agy-browser-tab], [aria-label="Sidebar"], [data-testid="settings-sidebar"], [data-testid="title-menu-bar"], [role="switch"], [aria-pressed="true"], [aria-checked="true"], [aria-selected="true"], [aria-current], [data-pressed], [data-checked], [data-active], [data-selected], [data-testid="send-button"], .agy-send-button, [data-testid="voice-live-pill"], .agy-sidebar-raised, .agy-user-bubble, .surface-composer, .bg-red-600, [data-diff-type], [data-testid="diff-gutter-strip"], [data-testid="code-gutter-diff"], .view-lines, .view-line, .line-content, pre, code, svg, img, video, canvas';
const PILL_SKIP_ANCESTOR_SEL = '#agy-wp-shadow-host, #agy-extras-shadow-host, #agy-wallpaper-layer, [data-browser-hole], [data-agy-browser-chrome="1"], [data-agy-browser-bar], [data-agy-browser-omnibox="1"], [data-agy-browser-tab], [aria-label="Sidebar"], [data-testid="settings-sidebar"], [data-slot="toggle-group"], [role="radiogroup"], [role="tablist"], [data-testid="title-menu-bar"], [role="menu"], [role="listbox"], [role="tooltip"], [data-radix-menu-content], [data-radix-popper-content-wrapper], [data-base-ui-portal], [data-base-ui-focusable], [data-floating-ui-portal], [data-headlessui-portal], [data-slot="popover-content"], [data-slot="hover-card-content"], [data-slot="dropdown-menu-content"], [data-slot="dropdown-menu-sub-content"], [data-slot="select-content"], [data-slot="combobox-content"], [cmdk-list], [cmdk-item], .monaco-editor, .cm-editor, .monaco-diff-editor, [data-diff-type], [data-testid="diff-gutter-strip"], [data-testid="code-gutter-diff"], .view-lines, .view-line, .line-content, .code-line, [role="switch"], [data-testid="send-button"], .agy-send-button, [data-testid="voice-live-pill"], .agy-user-bubble, .surface-composer, pre, code';
const PILL_REVIEW_OVERRIDE_SEL = '[data-agy-editor-pane="1"], .diff-view-mode-detail, .file-viewer-root, [data-testid*="review"], [data-testid*="changes"], [data-testid*="diff"], [data-testid*="turn"], [class*="diff-viewer"], [class*="review-panel"]';

function syncLightDarkPills(docRef = document, pal = null, roots = null) {
    if (!docRef || !docRef.querySelectorAll) return 0;
    const activePal = pal || computeResolvedPalette();
    const isLight = Boolean(activePal.isLightSurface);
    const surfaceKey = isLight ? "light" : "dark";
    const surfaceChanged = lastPillSurfaceKey !== surfaceKey;
    lastPillSurfaceKey = surfaceKey;

    // Clear stale tags only when surface mode changed or full scan requested
    const staleRemovals = [];
    const isScopedPills = Boolean(roots && roots.length > 0 && !surfaceChanged);
    if (!isScopedPills) {
        checkedPillNodes = new WeakMap();
        const prevTagged = docRef.querySelectorAll("[data-agy-light-fix]");
        for (let i = 0; i < prevTagged.length; i++) {
            const el = prevTagged[i];
            if (typeof el.getAttribute === "function" && el.getAttribute("data-agy-pill-surface") !== surfaceKey) {
                staleRemovals.push(el);
            }
        }
    }
    if (typeof getComputedStyle !== "function") {
        for (let i = 0; i < staleRemovals.length; i++) {
            if (typeof staleRemovals[i].removeAttribute === "function") {
                staleRemovals[i].removeAttribute("data-agy-light-fix");
                staleRemovals[i].removeAttribute("data-agy-pill-surface");
            }
        }
        return 0;
    }
    const accArr = parseRgb("rgb(" + (lastAccentRgb || BASE_THEME.accentRgb) + ")", [96, 165, 250]);

    // Build candidate list with O(1) subtree pruning (never descends into Sidebar, Monaco, or plain Chat turns!)
    const candidates = [];
    const seenCand = new Set();
    const candPrunedTrusted = new Set();
    const PILL_TAG_SET = new Set(["DIV", "BUTTON", "SPAN", "A", "LABEL", "SECTION", "HEADER", "LI"]);
    const pushCand = (el, fromPruned = false) => {
        if (!el || el.nodeType !== 1 || seenCand.has(el)) return;
        seenCand.add(el);
        if (fromPruned) candPrunedTrusted.add(el);
        candidates.push(el);
    };
    const walkPruned = (node, insideReview = false) => {
        if (!node || node.nodeType !== 1) return;
        const nid = node.id || "";
        if (nid === "agy-wp-shadow-host" || nid === "agy-extras-shadow-host" || nid === "agy-wallpaper-layer") return;
        const hasMatches = typeof node.matches === "function";
        if (hasMatches && node.matches(PILL_SKIP_ANCESTOR_SEL)) return;
        if (!insideReview && hasMatches && node.matches("[data-main-content-body]")) {
            // Jump straight to embedded review/diff panels inside chat without touching thousands of chat spans!
            if (typeof node.querySelectorAll === "function") {
                const reviews = node.querySelectorAll(PILL_REVIEW_OVERRIDE_SEL);
                for (let r = 0; r < reviews.length; r++) walkPruned(reviews[r], true);
            }
            return;
        }
        if (PILL_TAG_SET.has(node.tagName)) pushCand(node, true);
        const ch = node.children;
        if (ch && ch.length) {
            for (let i = 0; i < ch.length; i++) walkPruned(ch[i], insideReview);
        }
    };
    if (roots && roots.length > 0 && !surfaceChanged) {
        for (let rIdx = 0; rIdx < roots.length; rIdx++) {
            const r = roots[rIdx];
            if (!r || r.nodeType !== 1 || r.isConnected === false) continue;
            if (typeof r.closest === "function" && r.closest(PILL_SKIP_ANCESTOR_SEL)) continue;
            const inChat = typeof r.closest === "function" ? r.closest("[data-main-content-body]") : null;
            const inRev = Boolean(inChat && typeof r.closest === "function" && r.closest(PILL_REVIEW_OVERRIDE_SEL));
            if (inChat && !inRev) {
                if (typeof r.querySelectorAll === "function") {
                    const reviews = r.querySelectorAll(PILL_REVIEW_OVERRIDE_SEL);
                    for (let j = 0; j < reviews.length; j++) walkPruned(reviews[j], true);
                }
                continue;
            }
            walkPruned(r, inRev);
        }
    } else {
        const scanRoot = docRef.body && docRef.body.nodeType === 1 ? docRef.body : docRef;
        if (scanRoot && scanRoot.children && scanRoot.children.length > 0) {
            for (let i = 0; i < scanRoot.children.length; i++) walkPruned(scanRoot.children[i], false);
        } else if (scanRoot && typeof scanRoot.querySelectorAll === "function") {
            const list = scanRoot.querySelectorAll(PILL_TAG_SEL);
            for (let j = 0; j < list.length; j++) candidates.push(list[j]);
        }
    }

    // Phase 1 (Style Read ONLY — NO getBoundingClientRect!): filter out ~95%+ transparent / matching elements cheaply
    const sizeCandidates = [];
    for (let i = 0; i < candidates.length; i++) {
        const el = candidates[i];
        if (!el || el.nodeType !== 1) continue;
        if (el.id === "agy-wp-shadow-host" || el.id === "agy-extras-shadow-host" || el.id === "agy-wallpaper-layer" || el.id === "root" || el.id === "app") continue;
        if (typeof el.getAttribute === "function" && el.getAttribute("data-agy-light-fix") && el.getAttribute("data-agy-pill-surface") === surfaceKey) {
            continue;
        }
        if (typeof el.matches === "function" && el.matches(PILL_SKIP_MATCH_SEL)) continue;
        if (!candPrunedTrusted.has(el) && typeof el.closest === "function") {
            if (el.closest(PILL_SKIP_ANCESTOR_SEL)) continue;
            const chatEl = el.closest("[data-main-content-body]");
            if (chatEl) {
                const reviewEl = el.closest(PILL_REVIEW_OVERRIDE_SEL);
                const insideEmbeddedReview = Boolean(reviewEl && reviewEl !== chatEl && (typeof chatEl.contains !== "function" || chatEl.contains(reviewEl)));
                if (!insideEmbeddedReview) continue;
            }
        }
        if (!el.firstChild && (!el.childNodes || el.childNodes.length === 0) && (!el.children || el.children.length === 0) && !el.textContent) continue;
        if ((!el.children || el.children.length <= 6) && (!el.textContent || !el.textContent.trim())) continue;
        let nodePillSig = "";
        if (isScopedPills) {
            nodePillSig = surfaceKey + "|" + (typeof el.className === "string" ? el.className : "") + "|" + (el.style && typeof el.style.cssText === "string" ? el.style.cssText : "");
            if (checkedPillNodes.get(el) === nodePillSig) continue;
        }
        try {
            const parsed = parseCssColorWithAlpha(getComputedStyle(el).backgroundColor, docRef);
            if (isScopedPills) checkedPillNodes.set(el, nodePillSig);
            if (!parsed || !Number.isFinite(parsed.a) || parsed.a < 0.05) continue;
            const bgRgb = parsed.rgb;
            const chroma = Math.max(bgRgb[0], bgRgb[1], bgRgb[2]) - Math.min(bgRgb[0], bgRgb[1], bgRgb[2]);
            if (chroma > 55) continue;
            const accDist = Math.abs(bgRgb[0] - accArr[0]) + Math.abs(bgRgb[1] - accArr[1]) + Math.abs(bgRgb[2] - accArr[2]);
            if (accDist < 65 && parsed.a > 0.55) continue;
            const lum = relativeLuminance(bgRgb);
            const invertedInLight = isLight && lum < 0.30;
            const invertedInDark = !isLight && lum > 0.42;
            if (invertedInLight || invertedInDark) {
                sizeCandidates.push(el);
            }
        } catch {}
    }

    // Phase 2 (Layout Read ONLY on the tiny inverted-background subset)
    const toTag = [];
    for (let i = 0; i < sizeCandidates.length; i++) {
        const el = sizeCandidates[i];
        try {
            if (typeof el.getBoundingClientRect === "function") {
                const r = el.getBoundingClientRect();
                const isStickyOrHdr = el.tagName === "HEADER" || (typeof el.getAttribute === "function" && el.getAttribute("data-agy-sticky-header") === "1");
                const maxH = isStickyOrHdr ? 180 : 96;
                if (r && (r.height > maxH || (r.height > 0 && r.height < 12) || (r.width > 0 && r.width < 12))) continue;
            }
            toTag.push(el);
        } catch {}
    }

    // Phase 3 (Batched Write Phase — ZERO interleaved reads!)
    for (let i = 0; i < staleRemovals.length; i++) {
        try {
            staleRemovals[i].removeAttribute("data-agy-light-fix");
            staleRemovals[i].removeAttribute("data-agy-pill-surface");
        } catch {}
    }
    let fixed = 0;
    const toTagSet = new Set(toTag);
    for (let i = 0; i < toTag.length; i++) {
        const el = toTag[i];
        try {
            let hasFixedAncestor = Boolean(typeof el.parentElement?.closest === "function" && el.parentElement.closest("[data-agy-light-fix]"));
            if (!hasFixedAncestor) {
                let anc = el.parentElement;
                while (anc && anc.nodeType === 1) {
                    if (toTagSet.has(anc)) { hasFixedAncestor = true; break; }
                    anc = anc.parentElement;
                }
            }
            const nextFix = hasFixedAncestor ? "2" : "1";
            if (el.getAttribute("data-agy-light-fix") !== nextFix) el.setAttribute("data-agy-light-fix", nextFix);
            if (el.getAttribute("data-agy-pill-surface") !== surfaceKey) el.setAttribute("data-agy-pill-surface", surfaceKey);
            fixed++;
        } catch {}
    }
    return fixed;
}

function syncPanelSurfaces(docRef = document, roots = null) {
    if (!docRef || !docRef.querySelectorAll) return 0;
    let tagged = 0;
    const nextModal = new Set();
    const nextPopover = new Set();
    const nextBackdrop = new Set();
    const nextSticky = new Set();
    const nextLauncher = new Set();
    const nextClearBdRoot = new Set();
    const nextPosRel = new Set();
    const nextInnerClear = new Set();
    const nextCardClear = new Set();
    const nextNestedHost = new Set();
    const nextNestedZ = new Set();
    const nextSettingsHost = new Set();
    const nextAuthCards = new Set();
    const nextAuthScreens = new Set();
    const vw = typeof window !== "undefined" && Number(window.innerWidth) > 0 ? Number(window.innerWidth) : 1280;
    const vh = typeof window !== "undefined" && Number(window.innerHeight) > 0 ? Number(window.innerHeight) : 800;

    const MODAL_HOST_SEL = '[role="dialog"], [role="alertdialog"], [aria-modal="true"], .settings-modal-container, [data-testid="settings-modal"], [data-slot="dialog-content"], [data-slot="sheet-content"], [data-radix-dialog-content]';
    const POPUP_NON_PANEL_SEL = 'button, a, input, select, textarea, [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="option"], [role="tab"], [role="switch"], [role="slider"]';
    const POSITIONER_WRAPPER_SEL = '[data-radix-popper-content-wrapper], [data-radix-portal], [data-base-ui-portal], [data-floating-ui-portal], [data-headlessui-portal], [role="presentation"]';
    const POPUP_CHILD_SEL = '[role="menu"], [role="listbox"], [role="tooltip"], [data-radix-menu-content], [data-radix-popper-content-wrapper] > *, [data-slot="popover-content"], [data-slot="hover-card-content"], [data-slot="dropdown-menu-content"], [data-slot="dropdown-menu-sub-content"], [data-slot="context-menu-content"], [data-slot="select-content"], [data-slot="tooltip-content"], [data-slot="combobox-content"], [data-radix-popover-content], [data-radix-hover-card-content], [data-radix-select-content], [data-base-ui-focusable]';
    const FLOATING_HOST_SEL = MODAL_HOST_SEL + ', ' + POPUP_CHILD_SEL + ', [data-browser-occluder="true"], .bg-popover, .surface-glass, .surface-opaque, .agy-overlay, [cmdk-dialog], [cmdk-root], [data-slot="command"], .quick-input-widget, [data-agy-surface-panel]';
    const PREV_SURFACE_ATTR_SEL = '[data-agy-surface-panel], [data-agy-modal-backdrop="1"], [data-agy-sticky-header="1"], [data-agy-clear-bd-root="1"], [data-agy-pos-rel="1"], [data-agy-panel-inner-clear="1"], [data-agy-panel-card-clear="1"], [data-agy-nested-popup-host="1"], [data-agy-nested-z="1"], [data-agy-settings-host="1"], [data-agy-auth-card="1"], [data-agy-auth-screen="1"]';
    const rawScopes = normalizeSurfaceScopeRoots(docRef, roots);
    let scopeRoots = null;
    if (rawScopes) {
        const scSet = new Set();
        for (let i = 0; i < rawScopes.length; i++) {
            const sr = rawScopes[i];
            scSet.add(sr);
            const srIsTooltipOrLeafPopup = typeof sr.matches === "function" && sr.matches('[role="tooltip"], [data-slot="tooltip-content"]');
            if (srIsTooltipOrLeafPopup) continue;
            let anc = sr.parentElement;
            let topMatch = null;
            for (let d = 0; d < 8 && anc && anc.nodeType === 1; d++, anc = anc.parentElement) {
                if (anc === docRef.body || anc === docRef.documentElement || anc.id === "root" || anc.id === "app") break;
                if (typeof anc.matches === "function" && anc.matches('.agy-shell, .agy-inset-shell, [data-split-panes], [data-split-root="true"]')) break;
                if (typeof anc.matches === "function" && anc.matches(MODAL_HOST_SEL)) break;
                if (typeof anc.matches === "function" && anc.matches(FLOATING_HOST_SEL + ', [data-slot="dialog-overlay"], [data-radix-dialog-overlay], [data-agy-modal-backdrop="1"]')) {
                    topMatch = anc;
                }
            }
            if (topMatch) scSet.add(topMatch);
        }
        const allScopes = Array.from(scSet);
        scopeRoots = allScopes.filter((s, idx) => !allScopes.some((other, j) => j !== idx && typeof other.contains === "function" && other.contains(s)));
    }
    const scoped = Boolean(scopeRoots && scopeRoots.length > 0);
    if (!scoped) {
        checkedInnerNodes = new WeakMap();
        checkedSubmenuNodes = new WeakMap();
    }
    const queryScope = (sel) => (scoped ? queryUniqueInScopes(scopeRoots, sel) : docRef.querySelectorAll(sel));
    const isTransparentWrapperEl = (el) => {
        if (!el || el.nodeType !== 1 || typeof el.matches !== "function") return false;
        if (el.matches('[data-radix-popper-content-wrapper], [data-radix-portal], [data-base-ui-portal], [data-floating-ui-portal], [data-headlessui-portal]')) {
            return true;
        }
        if (el.matches('[role="presentation"]')) {
            if (el.hasAttribute("data-open") || el.hasAttribute("data-side") || el.hasAttribute("data-nested") || el.hasAttribute("data-align")) {
                return true;
            }
            if (typeof el.querySelector === "function" && el.querySelector(POPUP_CHILD_SEL)) {
                return true;
            }
        }
        return false;
    };

    // === PHASE 1: ALL DOM / STYLE / LAYOUT READS (ZERO WRITES!) ===
    try {
        const sidebars = queryScope('[data-testid="settings-sidebar"]');
        for (let i = 0; i < sidebars.length; i++) {
            const sb = sidebars[i];
            const explicitHost = sb && typeof sb.closest === "function" ? sb.closest(MODAL_HOST_SEL) : null;
            if (explicitHost) {
                // Already inside an explicit modal host ([role="dialog"], .settings-modal-container, etc.) — never double-tag an inner wrapper!
                nextSettingsHost.add(explicitHost);
                continue;
            }
            let cur = sb && sb.parentElement;
            let modalRoot = null;
            for (let d = 0; d < 12 && cur && cur.nodeType === 1; d++, cur = cur.parentElement) {
                if (cur === docRef.body || cur === docRef.documentElement || cur.id === "root" || cur.id === "app") break;
                if (typeof cur.matches === "function" && cur.matches('.agy-shell, .agy-inset-shell, [data-tiling-pane]')) break;
                if (typeof cur.matches === "function" && cur.matches(MODAL_HOST_SEL)) {
                    modalRoot = cur;
                    break;
                }
                let isCompact = true;
                if (typeof cur.getBoundingClientRect === "function") {
                    const r = cur.getBoundingClientRect();
                    if (r && r.width >= vw * 0.96 && r.height >= vh * 0.96) isCompact = false;
                }
                if (isCompact) modalRoot = cur;
            }
            if (modalRoot) {
                nextSettingsHost.add(modalRoot);
                if (typeof modalRoot.matches !== "function" || !modalRoot.matches(MODAL_HOST_SEL)) {
                    nextModal.add(modalRoot);
                }
            }
        }
    } catch {}

    const dialogNodes = [];
    try {
        const rawDialogs = queryScope('[role="dialog"], [role="alertdialog"], [aria-modal="true"], .settings-modal-container, [data-testid="settings-modal"], [data-slot="dialog-content"], [data-slot="sheet-content"], [data-radix-dialog-content]');
        for (let i = 0; i < rawDialogs.length; i++) {
            const dlg = rawDialogs[i];
            if (!dlg || dlg.nodeType !== 1) continue;
            if (typeof dlg.closest === "function" && dlg.closest("#agy-wp-shadow-host, #agy-extras-shadow-host")) continue;
            dialogNodes.push(dlg);
            let cur = dlg.parentElement;
            for (let d = 0; d < 3 && cur && cur.nodeType === 1; d++, cur = cur.parentElement) {
                if (cur === docRef.body || cur === docRef.documentElement || cur.id === "root" || cur.id === "app") break;
                if (typeof cur.matches === "function" && cur.matches('[data-slot="dialog-overlay"], [data-radix-dialog-overlay]')) {
                    nextBackdrop.add(cur);
                    continue;
                }
                if (typeof cur.getBoundingClientRect === "function") {
                    const pr = cur.getBoundingClientRect();
                    if (pr && pr.width >= vw * 0.88 && pr.height >= vh * 0.88) {
                        nextBackdrop.add(cur);
                    }
                }
            }
            const ovs = (dlg.parentElement || docRef).querySelectorAll('[data-slot="dialog-overlay"], [data-radix-dialog-overlay]');
            for (let j = 0; j < ovs.length; j++) nextBackdrop.add(ovs[j]);
        }
        for (const m of nextModal) {
            const p = m.parentElement;
            if (p && p.nodeType === 1 && p !== docRef.body && p !== docRef.documentElement && p.id !== "root" && p.id !== "app" && typeof p.getBoundingClientRect === "function") {
                const pr = p.getBoundingClientRect();
                if (pr && pr.width >= vw * 0.88 && pr.height >= vh * 0.88) nextBackdrop.add(p);
            }
        }
    } catch {}

    try {
        const modalCandidates = new Set(dialogNodes);
        for (const m of nextModal) modalCandidates.add(m);
        for (const m of modalCandidates) {
            if (!m || typeof m.querySelectorAll !== "function") continue;
            const hasSettingsSel = (typeof m.matches === "function" && m.matches('.settings-modal-container, [data-testid="settings-modal"]'))
                || Boolean(m.querySelector('[data-testid="settings-sidebar"], [data-main-content-body]'));
            let isSettingsModal = hasSettingsSel;
            if (!isSettingsModal && m.querySelector('.sticky, [class*="sticky"], [class*="overflow-y-auto"]')) {
                const mRect = typeof m.getBoundingClientRect === "function" ? m.getBoundingClientRect() : null;
                if (mRect && mRect.height >= 320) isSettingsModal = true;
            }
            if (isSettingsModal) {
                const hdrs = m.querySelectorAll('.sticky, [class*="sticky"]');
                for (let j = 0; j < hdrs.length; j++) {
                    if (hdrs[j] && hdrs[j].nodeType === 1) nextSticky.add(hdrs[j]);
                }
                const topHdr = m.querySelector('header');
                if (topHdr && topHdr.nodeType === 1 && m.querySelector('[data-testid="settings-sidebar"]')) {
                    nextSticky.add(topHdr);
                }
            }
        }
    } catch {}

    try {
        const skipLauncherScan = scoped && scopeRoots.every((sr) =>
            sr && typeof sr.closest === "function" && sr.closest(MODAL_HOST_SEL + ', ' + POPUP_CHILD_SEL + ', [role="tooltip"], [data-slot="tooltip-content"]')
        );
        const inputs = skipLauncherScan ? [] : queryScope("input:not([type='hidden']):not([type='checkbox']):not([type='radio']):not([type='range'])");
        for (let i = 0; i < inputs.length; i++) {
            const inp = inputs[i];
            if (!inp || inp.nodeType !== 1) continue;
            if (typeof inp.closest === "function" && inp.closest('[data-main-content-body], .surface-composer, [role="dialog"], [role="alertdialog"], .settings-modal-container, [data-testid="settings-modal"], [aria-label="Sidebar"], [data-testid="title-menu-bar"], #agy-wp-shadow-host, #agy-extras-shadow-host, .monaco-editor, .cm-editor, [cmdk-dialog], [cmdk-root], .quick-input-widget, [data-browser-hole], [data-agy-browser-chrome="1"], [data-agy-browser-bar], [data-agy-browser-omnibox="1"]')) {
                continue;
            }
            let cur = inp.parentElement;
            let best = null;
            for (let d = 0; d < 6 && cur && cur.nodeType === 1; d++, cur = cur.parentElement) {
                if (cur === docRef.body || cur === docRef.documentElement || cur.id === "root" || cur.id === "app") break;
                if (typeof cur.matches === "function" && cur.matches('[data-tiling-pane], [data-pane-id], [data-main-content-body], .agy-shell, .agy-sheet, .agy-inset-shell, [data-agy-browser-chrome="1"], [data-agy-browser-bar], [data-agy-browser-hole-anc="1"]')) break;
                if (typeof cur.querySelector === "function" && cur.querySelector('[data-agy-browser-hole-active="1"], [data-browser-hole]')) break;
                if (typeof cur.querySelectorAll === "function") {
                    const items = cur.querySelectorAll('button, a, [role="option"], [role="menuitem"], [cmdk-item]');
                    if (items && items.length >= 2) {
                        if (typeof cur.getBoundingClientRect === "function") {
                            const r = cur.getBoundingClientRect();
                            if (r && r.width > 0 && r.height > 0 && (r.width >= vw * 0.82 || r.height >= vh * 0.85)) break;
                        }
                        best = cur;
                        break;
                    }
                }
            }
            if (best) nextLauncher.add(best);
        }
    } catch {}

    try {
        if (typeof getComputedStyle === "function") {
            const panelSet = new Set(queryScope(FLOATING_HOST_SEL));
            for (const m of nextModal) panelSet.add(m);
            for (const l of nextLauncher) panelSet.add(l);
            const styleCache = new Map();
            const getCachedStyle = (el) => {
                if (!el) return null;
                if (styleCache.has(el)) return styleCache.get(el);
                const cs = getComputedStyle(el);
                styleCache.set(el, cs);
                return cs;
            };
            const checkedAncestors = new Set();
            const isElHidden = (el) => {
                if (!el || el.nodeType !== 1) return true;
                if (el.hasAttribute?.("hidden") || el.getAttribute?.("aria-hidden") === "true") return true;
                const cs = getCachedStyle(el);
                return Boolean(cs && (cs.display === "none" || cs.visibility === "hidden"));
            };
            const isFloatingSubmenuCandidate = (child, parentPanel, getParentRect) => {
                if (!child || child.nodeType !== 1 || child === parentPanel) return false;
                if (!child.children || child.children.length === 0) return false;
                let subSig = "";
                if (scoped) {
                    subSig = (typeof child.className === "string" ? child.className : "") + "|" + (child.style && typeof child.style.cssText === "string" ? child.style.cssText : "");
                    if (checkedSubmenuNodes.get(child) === subSig) return false;
                }
                if (isTransparentWrapperEl(child)) {
                    if (scoped) checkedSubmenuNodes.set(child, subSig);
                    return false;
                }
                if (typeof child.matches === "function" && child.matches(MODAL_HOST_SEL + ', ' + POPUP_NON_PANEL_SEL)) {
                    if (scoped) checkedSubmenuNodes.set(child, subSig);
                    return false;
                }
                if (isElHidden(child)) return false;
                if (typeof child.matches === "function" && child.matches(POPUP_CHILD_SEL)) return true;
                // Anonymous layout/positioner wrappers containing a semantic popup child stay transparent
                if (typeof child.querySelector === "function" && child.querySelector(POPUP_CHILD_SEL)) return false;
                const ccs = getCachedStyle(child);
                if (!ccs) {
                    if (scoped) checkedSubmenuNodes.set(child, subSig);
                    return false;
                }
                const pos = ccs.position;
                if (pos !== "absolute" && pos !== "fixed") {
                    if (scoped) checkedSubmenuNodes.set(child, subSig);
                    return false;
                }
                const cr = typeof child.getBoundingClientRect === "function" ? child.getBoundingClientRect() : null;
                if (!cr || cr.width < 80 || cr.height < 36) return false;
                const parentRect = typeof getParentRect === "function" ? getParentRect() : null;
                const overflowsParent = Boolean(
                    parentRect &&
                    parentRect.width > 0 &&
                    parentRect.height > 0 &&
                    (
                        cr.right > parentRect.right + 4 ||
                        cr.left < parentRect.left - 4 ||
                        cr.bottom > parentRect.bottom + 4 ||
                        cr.top < parentRect.top - 4
                    )
                );
                const hasOverlayHint = Boolean(
                    (typeof child.matches === "function" && child.matches('.bg-popover, .surface-glass, .surface-opaque, .agy-overlay, [data-browser-occluder="true"], [data-radix-popper-content-wrapper] > *, [class*="shadow"]')) ||
                    (parseFloat(ccs.borderTopWidth || "0") > 0 && parseFloat(ccs.borderLeftWidth || "0") > 0)
                );
                const isSub = overflowsParent || (pos === "fixed" && hasOverlayHint) || (pos === "absolute" && hasOverlayHint && cr.width >= 120 && cr.height >= 48);
                if (!isSub && scoped) checkedSubmenuNodes.set(child, subSig);
                return isSub;
            };

            const hostContainers = new Set(nextModal);
            const HOST_CONTAINER_SEL = '[role="dialog"], [role="alertdialog"], .settings-modal-container, [data-testid="settings-modal"], [data-agy-surface-panel="modal"], [data-agy-surface-panel="popover"], [data-agy-surface-panel="launcher"], [role="menu"], [role="listbox"], [data-radix-menu-content], [data-radix-popper-content-wrapper] > *, [data-slot="hover-card-content"], [data-slot="dropdown-menu-sub-content"], [data-slot="dropdown-menu-content"], [data-slot="popover-content"], [data-slot="select-content"], [data-slot="combobox-content"], [data-base-ui-focusable], [data-browser-occluder="true"]';
            for (const panel of panelSet) {
                if (!panel || panel.nodeType !== 1) continue;
                if (typeof panel.matches === "function" && panel.matches(HOST_CONTAINER_SEL)) {
                    hostContainers.add(panel);
                }
                if (isTransparentWrapperEl(panel)) continue;
                if (typeof panel.matches === "function" && panel.matches(POPUP_NON_PANEL_SEL)) continue;
                if (typeof panel.closest === "function" && panel.closest("#agy-wp-shadow-host, #agy-extras-shadow-host, #agy-wallpaper-layer")) continue;
                if (isElHidden(panel)) continue;
                const isModalPanel = Boolean(nextModal.has(panel) || (typeof panel.matches === "function" && panel.matches(MODAL_HOST_SEL)));
                const pcs = getCachedStyle(panel);
                if (pcs && (pcs.position === "static" || panel.getAttribute("data-agy-pos-rel") === "1")) {
                    nextPosRel.add(panel);
                }
                if (isModalPanel && pcs && (pcs.zIndex === "auto" || panel.getAttribute("data-agy-nested-z") === "1")) {
                    nextNestedZ.add(panel);
                }
                let lazyPanelRect;
                const getPanelRect = () => {
                    if (lazyPanelRect === undefined) {
                        lazyPanelRect = typeof panel.getBoundingClientRect === "function" ? panel.getBoundingClientRect() : null;
                    }
                    return lazyPanelRect;
                };
                let hasNestedSubmenu = false;
                const isLeafTooltip = typeof panel.matches === "function" && panel.matches('[role="tooltip"], [data-slot="tooltip-content"]');
                if (!isLeafTooltip && typeof panel.querySelectorAll === "function") {
                    const explicitSubs = panel.querySelectorAll(POPUP_CHILD_SEL);
                    for (let eIdx = 0; eIdx < explicitSubs.length; eIdx++) {
                        const sub = explicitSubs[eIdx];
                        if (!sub || sub === panel) continue;
                        if (typeof sub.matches === "function" && (sub.matches(POPUP_NON_PANEL_SEL) || (isModalPanel && sub.matches(MODAL_HOST_SEL)))) continue;
                        if (!isElHidden(sub)) {
                            hasNestedSubmenu = true;
                            break;
                        }
                    }
                    const subCandidates = panel.querySelectorAll('div, section, aside, nav, ul');
                    for (let sIdx = 0; sIdx < subCandidates.length; sIdx++) {
                        const sub = subCandidates[sIdx];
                        if (isFloatingSubmenuCandidate(sub, panel, getPanelRect)) {
                            hasNestedSubmenu = true;
                            nextPopover.add(sub);
                            panelSet.add(sub);
                        }
                    }
                }
                if (hasNestedSubmenu && !isTransparentWrapperEl(panel)) {
                    if (!isModalPanel) {
                        nextNestedHost.add(panel);
                    }
                    if (pcs && (pcs.zIndex === "auto" || panel.getAttribute("data-agy-nested-z") === "1")) {
                        nextNestedZ.add(panel);
                    }
                }
                let anc = panel.parentElement;
                while (anc && anc.nodeType === 1 && anc !== docRef.body && anc !== docRef.documentElement) {
                    if (anc.id === "agy-wp-shadow-host" || anc.id === "agy-extras-shadow-host" || anc.id === "agy-wallpaper-layer") break;
                    const ancIsTransparentWrapper = isTransparentWrapperEl(anc);
                    const ancIsModal = typeof anc.matches === "function" && anc.matches(MODAL_HOST_SEL);
                    const ancIsSelfPanel = typeof anc.matches === "function" && anc.matches(FLOATING_HOST_SEL) && !ancIsTransparentWrapper && !anc.matches(POPUP_NON_PANEL_SEL);
                    if (ancIsSelfPanel && !ancIsModal && (nextPopover.has(panel) || (typeof panel.matches === "function" && panel.matches(POPUP_CHILD_SEL) && !panel.matches(POPUP_NON_PANEL_SEL)))) {
                        nextNestedHost.add(anc);
                        const ancCs = getCachedStyle(anc);
                        if (ancCs && (ancCs.zIndex === "auto" || anc.getAttribute("data-agy-nested-z") === "1")) nextNestedZ.add(anc);
                    }
                    if (!checkedAncestors.has(anc)) {
                        checkedAncestors.add(anc);
                        const ancIsSelfNoOcc = ancIsSelfPanel && !anc.matches('[data-browser-occluder="true"]');
                        const alreadyClearedBd = anc.getAttribute("data-agy-clear-bd-root") === "1";
                        if (alreadyClearedBd) {
                            nextClearBdRoot.add(anc);
                        } else {
                            const acs = getCachedStyle(anc);
                            if (acs) {
                                const hasIso = acs.isolation === "isolate";
                                const hasBd = (acs.backdropFilter && acs.backdropFilter !== "none") || (acs.webkitBackdropFilter && acs.webkitBackdropFilter !== "none");
                                const hasOp = acs.opacity && parseFloat(acs.opacity) < 0.999 && !anc.classList?.contains?.("animate-pulse");
                                const hasFlt = acs.filter && acs.filter !== "none";
                                const hasClip = (acs.clipPath && acs.clipPath !== "none") || (acs.maskImage && acs.maskImage !== "none");
                                const hasBlend = acs.mixBlendMode && acs.mixBlendMode !== "normal";
                                const hasContain = acs.contain && /(?:paint|strict|content)/.test(acs.contain);
                                const hasWillChange = acs.willChange && acs.willChange !== "auto" && /(?:backdrop-filter|filter|opacity|clip-path|mask|isolation)/.test(acs.willChange);
                                if ((!ancIsSelfNoOcc && (hasBd || hasOp || hasFlt || hasClip || hasBlend || hasIso || hasContain || hasWillChange)) || (ancIsSelfNoOcc && (hasIso || hasContain || hasWillChange))) {
                                    nextClearBdRoot.add(anc);
                                }
                            }
                        }
                    }
                    anc = anc.parentElement;
                }
            }

            const INNER_SKIP_SEL = FLOATING_HOST_SEL + ', ' + POSITIONER_WRAPPER_SEL + ', [data-testid="settings-sidebar"], button, a, input, select, textarea, [role="switch"], [role="button"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="option"], [cmdk-item], .bg-card, [data-diff-type], .monaco-editor, .cm-editor';
            for (const hc of hostContainers) {
                if (!hc || typeof hc.querySelectorAll !== "function") continue;
                if (typeof hc.closest === "function" && hc.closest("#agy-wp-shadow-host, #agy-extras-shadow-host")) continue;
                const inners = hc.querySelectorAll("div, section, main, aside, header, footer, ul, ol, nav");
                for (let j = 0; j < inners.length; j++) {
                    const el = inners[j];
                    if (!el || el.nodeType !== 1) continue;
                    if (nextSticky.has(el) || nextPopover.has(el) || nextNestedHost.has(el) || isTransparentWrapperEl(el)) continue;
                    if (!el.children || el.children.length === 0) continue;
                    // Preserve previously cleared inner/card surfaces across re-scans before expensive selector walks
                    if (el.getAttribute("data-agy-panel-inner-clear") === "1") {
                        nextInnerClear.add(el);
                        continue;
                    }
                    if (el.getAttribute("data-agy-panel-card-clear") === "1") {
                        nextCardClear.add(el);
                        continue;
                    }
                    let innerSig = "";
                    if (scoped) {
                        innerSig = (typeof el.className === "string" ? el.className : "") + "|" + (el.style && typeof el.style.cssText === "string" ? el.style.cssText : "");
                        if (checkedInnerNodes.get(el) === innerSig) continue;
                    }
                    if (typeof el.matches === "function" && el.matches(INNER_SKIP_SEL)) {
                        if (scoped) checkedInnerNodes.set(el, innerSig);
                        continue;
                    }
                    if (typeof el.closest === "function" && el.closest('button, [role="switch"], [role="menuitem"], [role="option"], [cmdk-item], [data-diff-type], .monaco-editor, .cm-editor')) {
                        if (scoped) checkedInnerNodes.set(el, innerSig);
                        continue;
                    }
                    const cs = getCachedStyle(el);
                    const parsed = cs ? parseCssColorWithAlpha(cs.backgroundColor, docRef) : null;
                    if (scoped) checkedInnerNodes.set(el, innerSig);
                    if (!parsed || !Number.isFinite(parsed.a) || parsed.a < 0.22) continue;
                    const rgb = parsed.rgb;
                    const chroma = Math.max(rgb[0], rgb[1], rgb[2]) - Math.min(rgb[0], rgb[1], rgb[2]);
                    if (chroma > 45) continue;
                    const lum = relativeLuminance(rgb);
                    if (lum > 0.72 || lum < 0.14) {
                        const hasBorder = cs && (parseFloat(cs.borderTopWidth || "0") > 0 || parseFloat(cs.borderLeftWidth || "0") > 0);
                        if (hasBorder && el.parentElement !== hc) {
                            nextCardClear.add(el);
                        } else {
                            nextInnerClear.add(el);
                        }
                    }
                }
            }
        }
    } catch {}

    try {
        if (!scoped && !docRef.querySelector('[aria-label="Sidebar"], [data-testid="sidebar"]')) {
            const authButtons = docRef.querySelectorAll('button');
            let googleBtn = null;
            let bizBtn = null;
            for (let i = 0; i < authButtons.length; i++) {
                const b = authButtons[i];
                if (!b || (typeof b.closest === "function" && b.closest('#agy-wp-shadow-host, #agy-extras-shadow-host'))) continue;
                const txt = String(b.textContent || "").trim();
                if (/continue with google|sign in with google|войти через google/i.test(txt)) googleBtn = b;
                else if (/business account|корпоративный аккаунт/i.test(txt)) bizBtn = b;
            }
            const anchorBtn = googleBtn || bizBtn;
            if (anchorBtn) {
                let cardEl = anchorBtn.parentElement;
                for (let d = 0; d < 4 && cardEl && cardEl.nodeType === 1; d++) {
                    if (cardEl === docRef.body || cardEl === docRef.documentElement || cardEl.id === "root" || cardEl.id === "app") break;
                    const btnsInside = typeof cardEl.querySelectorAll === "function" ? cardEl.querySelectorAll("button") : [];
                    if (btnsInside.length >= 2) {
                        nextAuthCards.add(cardEl);
                        if (cardEl.parentElement && cardEl.parentElement.nodeType === 1 && cardEl.parentElement !== docRef.body && cardEl.parentElement !== docRef.documentElement) {
                            nextAuthScreens.add(cardEl.parentElement);
                        }
                        break;
                    }
                    cardEl = cardEl.parentElement;
                }
            }
        }
    } catch {}

    // === PHASE 2: ALL DOM WRITES BATCHED & DIFF-CHECKED (SINGLE CLEANUP SWEEP!) ===
    const setAttrIfDiff = (el, attr, val) => {
        if (el.getAttribute(attr) !== val) el.setAttribute(attr, val);
    };
    const prevAll = Array.from(queryScope(PREV_SURFACE_ATTR_SEL));
    for (let i = 0; i < prevAll.length; i++) {
        const el = prevAll[i];
        const curVal = el.getAttribute("data-agy-surface-panel");
        if (
            (curVal === "modal" && !nextModal.has(el)) ||
            (curVal === "launcher" && !nextLauncher.has(el)) ||
            (curVal === "popover" && !nextPopover.has(el))
        ) {
            el.removeAttribute("data-agy-surface-panel");
        }
        if (el.getAttribute("data-agy-modal-backdrop") === "1" && !nextBackdrop.has(el)) el.removeAttribute("data-agy-modal-backdrop");
        if (el.getAttribute("data-agy-sticky-header") === "1" && !nextSticky.has(el)) el.removeAttribute("data-agy-sticky-header");
        if (el.getAttribute("data-agy-clear-bd-root") === "1" && !nextClearBdRoot.has(el)) el.removeAttribute("data-agy-clear-bd-root");
        if (el.getAttribute("data-agy-pos-rel") === "1" && !nextPosRel.has(el)) el.removeAttribute("data-agy-pos-rel");
        if (el.getAttribute("data-agy-panel-inner-clear") === "1" && !nextInnerClear.has(el)) el.removeAttribute("data-agy-panel-inner-clear");
        if (el.getAttribute("data-agy-panel-card-clear") === "1" && !nextCardClear.has(el)) el.removeAttribute("data-agy-panel-card-clear");
        if (el.getAttribute("data-agy-nested-popup-host") === "1" && !nextNestedHost.has(el)) el.removeAttribute("data-agy-nested-popup-host");
        if (el.getAttribute("data-agy-nested-z") === "1" && !nextNestedZ.has(el)) el.removeAttribute("data-agy-nested-z");
        if (el.getAttribute("data-agy-settings-host") === "1" && !nextSettingsHost.has(el)) el.removeAttribute("data-agy-settings-host");
        if (el.getAttribute("data-agy-auth-card") === "1" && !nextAuthCards.has(el)) el.removeAttribute("data-agy-auth-card");
        if (el.getAttribute("data-agy-auth-screen") === "1" && !nextAuthScreens.has(el)) el.removeAttribute("data-agy-auth-screen");
    }

    for (const el of nextModal) { setAttrIfDiff(el, "data-agy-surface-panel", "modal"); tagged++; }
    for (const el of nextPopover) { if (!nextModal.has(el)) { setAttrIfDiff(el, "data-agy-surface-panel", "popover"); tagged++; } }
    for (const el of nextBackdrop) { setAttrIfDiff(el, "data-agy-modal-backdrop", "1"); tagged++; }
    for (const el of nextSticky) { setAttrIfDiff(el, "data-agy-sticky-header", "1"); tagged++; }
    for (const el of nextLauncher) { setAttrIfDiff(el, "data-agy-surface-panel", "launcher"); tagged++; }
    for (const el of nextClearBdRoot) { setAttrIfDiff(el, "data-agy-clear-bd-root", "1"); tagged++; }
    for (const el of nextPosRel) { setAttrIfDiff(el, "data-agy-pos-rel", "1"); tagged++; }
    for (const el of nextInnerClear) { setAttrIfDiff(el, "data-agy-panel-inner-clear", "1"); tagged++; }
    for (const el of nextCardClear) { setAttrIfDiff(el, "data-agy-panel-card-clear", "1"); tagged++; }
    for (const el of nextNestedHost) { setAttrIfDiff(el, "data-agy-nested-popup-host", "1"); tagged++; }
    for (const el of nextNestedZ) { setAttrIfDiff(el, "data-agy-nested-z", "1"); tagged++; }
    for (const el of nextSettingsHost) { setAttrIfDiff(el, "data-agy-settings-host", "1"); tagged++; }
    for (const el of nextAuthCards) { setAttrIfDiff(el, "data-agy-auth-card", "1"); tagged++; }
    for (const el of nextAuthScreens) { setAttrIfDiff(el, "data-agy-auth-screen", "1"); tagged++; }
    return tagged;
}

function inspectBackdropChain(targetOrSelector) {
    const el = typeof targetOrSelector === "string"
        ? document.querySelector(targetOrSelector)
        : targetOrSelector;
    if (!el || typeof getComputedStyle !== "function") return [];
    const chain = [];
    let cur = el;
    while (cur && cur.nodeType === 1) {
        const cs = getComputedStyle(cur);
        const bf = cs.backdropFilter || cs.webkitBackdropFilter || "none";
        const op = parseFloat(cs.opacity || "1");
        const flt = cs.filter || "none";
        const clip = cs.clipPath || "none";
        const mask = cs.maskImage || "none";
        const blend = cs.mixBlendMode || "normal";
        const iso = cs.isolation || "auto";
        const cnt = cs.contain || "none";
        const wc = cs.willChange || "auto";
        const blocks = cur !== el && (
            bf !== "none" ||
            op < 0.999 ||
            flt !== "none" ||
            clip !== "none" ||
            mask !== "none" ||
            blend !== "normal" ||
            iso === "isolate" ||
            /(?:paint|strict|content)/.test(cnt) ||
            (wc !== "auto" && /(?:backdrop-filter|filter|opacity|clip-path|mask|isolation)/.test(wc))
        );
        chain.push({
            tag: cur.tagName.toLowerCase(),
            id: cur.id || "",
            role: cur.getAttribute("role") || "",
            slot: cur.getAttribute("data-slot") || "",
            className: typeof cur.className === "string" ? cur.className.slice(0, 80) : "",
            styles: {
                backgroundColor: cs.backgroundColor,
                backdropFilter: bf,
                opacity: cs.opacity,
                transform: cs.transform,
                filter: flt,
                isolation: cs.isolation,
                contain: cs.contain,
                overflow: cs.overflow,
                clipPath: clip,
                maskImage: mask,
                willChange: cs.willChange,
                position: cs.position,
                zIndex: cs.zIndex,
            },
            blocksBackdropFilter: blocks,
        });
        cur = cur.parentElement;
    }
    return chain;
}
