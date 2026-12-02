// DOM tree i18n observer with zero-overhead English disconnect mode
const SKIP_TEXT_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "PRE", "CODE", "KBD", "SAMP", "SVG", "PATH", "CIRCLE", "RECT", "LINE", "POLYGON", "POLYLINE", "CANVAS", "TEXTAREA", "INPUT", "VIDEO", "AUDIO", "IMG", "BR", "HR"]);
const SKIP_ATTR_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "PRE", "CODE", "SVG", "PATH", "CIRCLE", "RECT", "LINE", "POLYGON", "POLYLINE", "CANVAS", "VIDEO", "AUDIO", "BR", "HR"]);
const SKIP_IDS = new Set(["agy-extras-shadow-host", "agy-wp-shadow-host", "agy-sidebar-extras", "agy-ctx-ring"]);
const SLASH_CMD_NAMES = new Set(["btw", "goal", "compact", "schedule", "browser", "plan", "grill-me", "teamwork", "learn", "boost"]);
const ATTR_SELECTOR = "[placeholder], [data-placeholder], [title], [aria-label]";
const TRACKED_ATTRS = ["placeholder", "data-placeholder", "title", "aria-label"];

const origTextMap = new WeakMap();
const lastRuTextMap = new WeakMap();
const origAttrMap = new WeakMap();
const lastRuAttrMap = new WeakMap();

function detectInitialLang() {
    try {
        const initLang = (typeof window !== "undefined" && window.__AGY_I18N_INIT_LANG__) || globalThis.__AGY_I18N_INIT_LANG__;
        if (initLang === "en" || initLang === "ru") return initLang;
    } catch {}
    try {
        const wp = JSON.parse(localStorage.getItem("agy_wp_v11") || "{}");
        if (wp && (wp.lang === "en" || wp.lang === "ru")) return wp.lang;
    } catch {}
    try {
        const ex = JSON.parse(localStorage.getItem("agy_extras_v4") || "{}");
        if (ex && (ex.lang === "en" || ex.lang === "ru")) return ex.lang;
    } catch {}
    return "ru";
}

let currentLang = detectInitialLang();
let observer = null;
let isMutating = false;
let i18nTabVisible = true;
let pendingHiddenI18nRefresh = false;
const MAX_PENDING_HIDDEN_I18N_ROOTS = 24;
const pendingHiddenI18nRoots = new Set();
let pendingHiddenI18nFull = false;
function queueHiddenI18nNode(node) {
    if (!node || pendingHiddenI18nFull) return;
    const elNode = node.nodeType === 1 ? node : node.parentElement;
    if (!elNode || elNode.nodeType !== 1) return;
    if (elNode === document.body || elNode === document.documentElement) {
        pendingHiddenI18nFull = true;
        pendingHiddenI18nRoots.clear();
        return;
    }
    pendingHiddenI18nRoots.add(elNode);
    if (pendingHiddenI18nRoots.size > MAX_PENDING_HIDDEN_I18N_ROOTS) {
        pendingHiddenI18nRoots.clear();
        pendingHiddenI18nFull = true;
    }
}
const SKIP_CONTEXT_CLS_RE = /(?:^|\s)(?:monaco-editor|cm-editor|monaco-diff-editor|code-line|line-content|code-block|xterm|terminal|agy-user-bubble)(?=\s|$)/;
const CHAT_MD_CONTAINER_SEL = ".prose, [data-markdown-root], [data-testid=\"markdown-code-block-preview\"], [class*=\"markdown\"], [data-testid*=\"markdown\"]";
const CHAT_MD_ALLOW_SEL = "[data-testid=\"markdown-table-menu\"], button, [role=\"button\"], [role=\"menu\"], [role=\"menuitem\"], [role=\"tab\"], [role=\"dialog\"], [role=\"alertdialog\"], [role=\"tooltip\"]";

function hasAncestorMatching(el, pred) {
    let cur = el;
    while (cur && cur.nodeType === 1) {
        if (pred(cur)) return true;
        cur = cur.parentElement;
    }
    return false;
}

function isBranchOrFileContext(node) {
    const el = node && (node.nodeType === 1 ? node : node.parentElement);
    if (!el) return false;
    return hasAncestorMatching(el, (cur) => {
        const tid = (typeof cur.getAttribute === "function" ? cur.getAttribute("data-testid") : "") || "";
        const cls = typeof cur.className === "string" ? cur.className : "";
        const role = (typeof cur.getAttribute === "function" ? cur.getAttribute("role") : "") || "";
        if (
            (typeof cur.hasAttribute === "function" && (cur.hasAttribute("data-branch") || cur.hasAttribute("data-branch-name") || cur.hasAttribute("data-file-path") || cur.hasAttribute("data-file-uri"))) ||
            /(?:branch|git|file-tree|file-list|changed-files|source-control|worktree)/i.test(tid) ||
            /(?:branch|git-ref|file-tree|file-list)/i.test(cls)
        ) {
            return true;
        }
        if ((role === "option" || role === "treeitem") && /(?:branch|file|ref|git)/i.test(tid + " " + cls)) {
            return true;
        }
        return false;
    });
}

function classifyPreAndMarkdownContext(el) {
    let cur = el;
    let sawUiControl = false;
    let sawTableUi = false;
    while (cur && cur.nodeType === 1) {
        const tag = cur.tagName;
        const cls = typeof cur.className === "string" ? cur.className : "";
        const tid = (typeof cur.getAttribute === "function" ? cur.getAttribute("data-testid") : "") || "";
        const role = (typeof cur.getAttribute === "function" ? cur.getAttribute("role") : "") || "";
        const slot = (typeof cur.getAttribute === "function" ? cur.getAttribute("data-slot") : "") || "";
        const hasAttr = (name) => typeof cur.hasAttribute === "function" && cur.hasAttribute(name);

        // Always skip literal code, inline code, syntax tokens, editors, terminals, user bubbles, and explicitly opted-out trees
        if (
            tag === "CODE" || tag === "KBD" || tag === "SAMP" ||
            tid === "code-gutter-diff" || tid === "diff-gutter-strip" ||
            hasAttr("data-agy-no-i18n") ||
            (cls && SKIP_CONTEXT_CLS_RE.test(cls))
        ) {
            return "skip";
        }

        if (tid === "markdown-table-menu" || role === "tooltip" || role === "menu" || role === "menuitem") {
            sawTableUi = true;
        }
        if (
            tag === "BUTTON" ||
            role === "button" || role === "group" ||
            slot === "toggle-group" ||
            tid === "code-block-preview-toggle" ||
            tid === "code-block-preview-button" ||
            tid === "code-block-raw-button"
        ) {
            sawUiControl = true;
        }

        // Inside markdown document/Preview body: allow only table menu / tooltip / menu; protect prose & inline <bdi><button> mentions
        if (hasAttr("data-markdown-root") || tid === "markdown-code-block-preview") {
            return sawTableUi ? "allow" : "skip";
        }

        // Inside <pre> header outside [data-markdown-root] & .code-block: allow header controls (Preview/Raw/@/Copy), protect language badge & bare <pre>
        if (tag === "PRE") {
            return (sawUiControl || sawTableUi) ? "allow" : "skip";
        }

        cur = cur.parentElement;
    }
    return "none";
}

const DIFF_UI_LABEL_RE = /^(?:\+\d+\s+more\s+lines?|No Results|\d+\s+of\s+\d+|\(?(?:single edit|\d+\s+edits?)\)?)$/i;

function isHardSkipContainer(el, forAttr = false) {
    if (!el || el.nodeType !== 1) return true;
    if (forAttr ? SKIP_ATTR_TAGS.has(el.tagName) : SKIP_TEXT_TAGS.has(el.tagName)) return true;
    if (el.id && SKIP_IDS.has(el.id)) return true;
    if (!forAttr && el.isContentEditable) return true;
    return classifyPreAndMarkdownContext(el) === "skip";
}

function shouldSkipElement(el, forAttr = false) {
    if (isHardSkipContainer(el, forAttr)) return true;

    // 1. Allow header UI controls / table menus already whitelisted by classifyPreAndMarkdownContext
    if (classifyPreAndMarkdownContext(el) === "allow") return false;

    // 2. Diff viewer and code block containers: allow toolbar/search UI & hunk/edit labels, skip actual code/diff text
    if (el.closest(".file-viewer-root, .code-block, .diff-view-mode-detail, [data-file-uri], [data-diff-type], .bottom-terminal-panel")) {
        if (!el.closest("button, [role='button'], [role='menuitem'], [role='tab'], [role='dialog'], [role='alertdialog'], [role='tooltip'], [role='search'], [role='status']")) {
            // Never serialize multi-line diff containers just to test short badge regexes
            if (forAttr || (el.children && el.children.length > 2)) return true;
            const rawHint = String(el.textContent || "").trim();
            if (!rawHint || rawHint.length > 48 || !DIFF_UI_LABEL_RE.test(rawHint)) return true;
        }
    }

    // 3. User project header, conversation rows, file trees, and non-tree file/branch lists: protect titles/paths/branches
    if (!forAttr && (
        el.closest('[data-testid="project-header"], [data-testid="conversation-row-sidebar"], [data-testid="conversation-row-history"], [data-testid="tab-file-tree-sidebar"] [role="treeitem"], [data-testid="tab-file-tree-sidebar"] [role="listitem"], [data-testid="tab-file-tree-sidebar"] [role="row"], [data-testid="branch-list"], [data-testid="file-list"], [data-file-path], [data-branch-name]') ||
        hasAncestorMatching(el, (cur) => {
            const tid = (typeof cur.getAttribute === "function" ? cur.getAttribute("data-testid") : "") || "";
            const cls = typeof cur.className === "string" ? cur.className : "";
            return /(?:^|[-_])(?:branch-list|file-list|changed-files-list)(?:$|[-_])|tab-file-tree-sidebar/i.test(tid) || /\b(?:branch-list|file-list)\b/i.test(cls);
        })
    )) {
        if (!el.closest('[role="menu"], [role="menuitem"], [role="tooltip"], [role="dialog"], [role="alertdialog"]')) {
            const inLockedTree = el.closest('[data-testid="tab-file-tree-sidebar"], [data-testid="branch-list"], [data-branch-name]');
            const rawTreeHint = (!el.children || el.children.length <= 2) ? String(el.textContent || "").trim() : "";
            const isDiffLabelInList = rawTreeHint.length <= 48 && DIFF_UI_LABEL_RE.test(rawTreeHint);
            if (!isDiffLabelInList || inLockedTree) return true;
        }
    }

    // 4. Markdown body in assistant response: protect prose / code from accidental word mutations
    if (el.closest("[data-main-content-body]")) {
        if (el.closest(".prose, [class*='markdown'], [data-testid*='markdown']")) {
            if (!el.closest("button, [role='button'], [role='menuitem'], [role='tab'], [role='dialog'], [role='alertdialog']")) return true;
        }
    }
    return false;
}

function preserveOuterSpaces(raw, translatedCore) {
    let start = 0;
    let end = raw.length;
    while (start < end && /\s/.test(raw[start])) start++;
    while (end > start && /\s/.test(raw[end - 1])) end--;
    return raw.slice(0, start) + translatedCore + raw.slice(end);
}

function normalizeText(str) {
    return str
        .replace(/[\u2018\u2019]/g, "'")
        .replace(/[\u201C\u201D]/g, '"')
        .replace(/\u2026/g, "...")
        .replace(/\s+/g, " ");
}

function translateNormalizedCore(norm, node, allowRegex = true) {
    if (!norm) return null;
    if (SLASH_CMD_NAMES.has(norm)) return null;
    if (EXACT_RU[norm]) {
        if ((norm === "Branch" || norm === "Status") && isBranchOrFileContext(node)) return null;
        return EXACT_RU[norm];
    }
    const low = norm.toLowerCase();
    if (EXACT_LOWER_RU[low]) {
        if ((low === "branch" || low === "status") && isBranchOrFileContext(node)) return null;
        return EXACT_LOWER_RU[low];
    }
    if (!allowRegex) return null;
    // Mixed user text + trailing English attachment count suffix e.g. "... (4 image attachments)"
    const trailingAttach = /^(.+?)\s*\(\s*(\d+)\s+(?:(image|file|media|video|audio)\s+)?attachments?\s*\)$/i.exec(norm);
    if (trailingAttach) {
        return trailingAttach[1] + " (" + formatAttachmentCountRu(trailingAttach[2], trailingAttach[3]) + ")";
    }
    // Fast-path: skip ~100 regexes for pure digits/punctuation or already-Cyrillic text
    if (!/[A-Za-z]/.test(norm) || /[\u0400-\u04FF]/.test(norm)) return null;
    for (let i = 0; i < REGEX_RU.length; i++) {
        const pair = REGEX_RU[i];
        if (pair[0].test(norm)) {
            return norm.replace(pair[0], pair[1]);
        }
    }
    return null;
}

function translateText(raw, node) {
    if (!raw) return null;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > 480) return null;
    const norm = normalizeText(trimmed);

    // Keep literal lowercase slash-command names untranslated (e.g. /plan, /compact, /browser, /goal)
    if (SLASH_CMD_NAMES.has(norm)) return null;

    // Context-aware split React text fragments (preserves sibling DOM nodes for React reconciliation)
    if (norm === "says." && node && node.parentElement) {
        const pTxt = node.parentElement.textContent || "";
        if (pTxt.includes("рекламодател") || pTxt.includes("advertisers")) {
            return ".";
        }
        return null;
    }
    if (norm === "documentation" && node && node.parentElement) {
        const pTxt = (node.parentElement.parentElement || node.parentElement).textContent || "";
        if (pTxt.includes("Business") || pTxt.includes("consumption")) {
            return preserveOuterSpaces(raw, "документации");
        }
    }
    if (norm === "Use" && node && node.parentElement && node.parentElement.closest && node.parentElement.closest('[data-testid="voice-picker"]')) {
        return preserveOuterSpaces(raw, "Выбрать");
    }
    if (norm === "Terms of Service" && node && node.parentElement && node.parentElement.tagName === "A") {
        const aTxt = node.parentElement.textContent || "";
        if (aTxt.startsWith("Google ")) {
            return preserveOuterSpaces(raw, "— Условия использования");
        }
    }
    if (norm === "Enter" && node && node.parentElement) {
        const pTxt = node.parentElement.textContent || "";
        if (pTxt.includes("SSH config") || pTxt.includes("конфигурации SSH")) {
            return preserveOuterSpaces(raw, "Введите");
        }
    }
    if (norm === "No hosts in" && node && node.parentElement) {
        const pTxt = node.parentElement.textContent || "";
        if (pTxt.includes("Type one above") || pTxt.includes("пока нет хостов")) {
            return preserveOuterSpaces(raw, "В");
        }
    }
    if (norm === "Asking" && node && node.parentElement) {
        const pTxt = (node.parentElement.parentElement || node.parentElement).textContent || "";
        if (/\b\d+\s+(?:questions?|вопрос)/i.test(pTxt)) {
            return preserveOuterSpaces(raw, "Задаёт");
        }
    }

    const exactDirect = translateNormalizedCore(norm, node, false);
    if (exactDirect) return preserveOuterSpaces(raw, exactDirect);

    // Multi-line whitespace-pre-line blocks (e.g. "Are you sure...?\nThis action cannot be undone.")
    if (/[\r\n]/.test(trimmed)) {
        const lines = trimmed.split(/\r?\n/);
        const outLines = [];
        let allOk = true;
        let translatedCount = 0;
        for (let i = 0; i < lines.length; i++) {
            const lineTrim = lines[i].trim();
            if (!lineTrim) {
                outLines.push("");
                continue;
            }
            const trLine = translateNormalizedCore(normalizeText(lineTrim), node, true);
            if (!trLine) {
                allOk = false;
                break;
            }
            translatedCount++;
            outLines.push(trLine);
        }
        if (allOk && translatedCount > 0) {
            return preserveOuterSpaces(raw, outLines.join("\n"));
        }
    }

    const regexDirect = translateNormalizedCore(norm, node, true);
    if (regexDirect) return preserveOuterSpaces(raw, regexDirect);
    return null;
}

function translateAttr(attrName, val) {
    if (!val || typeof val !== "string") return null;
    const t = val.trim();
    if (!t || t.length > 480) return null;
    if (attrName === "placeholder" || attrName === "data-placeholder") {
        for (let i = 0; i < PLACEHOLDER_RU.length; i++) {
            if (PLACEHOLDER_RU[i][0].test(t)) return PLACEHOLDER_RU[i][1];
        }
        return EXACT_RU[t] || EXACT_LOWER_RU[t.toLowerCase()] || translateText(t, null);
    }
    return translateText(t, null);
}

function applyToTextNode(node, isRu) {
    const parent = node.parentElement;
    if (!parent || shouldSkipElement(parent, false)) return;
    const cur = node.nodeValue || "";
    if (isRu) {
        if (!cur.trim()) return;
        if (lastRuTextMap.get(node) === cur) return;
        const tr = translateText(cur, node);
        if (tr && tr !== cur) {
            origTextMap.set(node, cur);
            lastRuTextMap.set(node, tr);
            node.nodeValue = tr;
        } else if (origTextMap.has(node)) {
            origTextMap.delete(node);
            lastRuTextMap.delete(node);
        }
    } else if (origTextMap.has(node)) {
        const orig = origTextMap.get(node);
        const expectedRu = lastRuTextMap.get(node);
        if (cur === expectedRu && cur !== orig) {
            node.nodeValue = orig;
        }
        origTextMap.delete(node);
        lastRuTextMap.delete(node);
    }
}

function applyAttrsToElement(el, isRu) {
    if (shouldSkipElement(el, true)) return;
    let saved = origAttrMap.get(el);
    let applied = lastRuAttrMap.get(el);
    for (let i = 0; i < TRACKED_ATTRS.length; i++) {
        const attr = TRACKED_ATTRS[i];
        if (!el.hasAttribute(attr)) continue;
        const cur = el.getAttribute(attr) || "";
        if (isRu) {
            if (applied && applied[attr] === cur) continue;
            const tr = translateAttr(attr, cur);
            if (tr && tr !== cur) {
                if (!saved) { saved = {}; origAttrMap.set(el, saved); }
                if (!applied) { applied = {}; lastRuAttrMap.set(el, applied); }
                saved[attr] = cur;
                applied[attr] = tr;
                el.setAttribute(attr, tr);
            } else if (saved && attr in saved) {
                delete saved[attr];
                if (applied) delete applied[attr];
            }
        } else if (saved && attr in saved) {
            if (!applied || cur === applied[attr]) {
                el.setAttribute(attr, saved[attr]);
            }
            delete saved[attr];
            if (applied) delete applied[attr];
        }
    }
    if (!isRu) {
        if (saved && Object.keys(saved).length === 0) origAttrMap.delete(el);
        if (applied && Object.keys(applied).length === 0) lastRuAttrMap.delete(el);
    }
}

function translateAllowedControlNode(el, isRu) {
    if (!el) return;
    if (el.matches && el.matches(ATTR_SELECTOR)) {
        applyAttrsToElement(el, isRu);
    }
    if (el.querySelectorAll) {
        const subAttrs = el.querySelectorAll(ATTR_SELECTOR);
        for (let j = 0; j < subAttrs.length; j++) applyAttrsToElement(subAttrs[j], isRu);
    }
    if (!shouldSkipElement(el, false)) {
        if (typeof document.createTreeWalker === "function") {
            const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
            let tn;
            while ((tn = walker.nextNode())) applyToTextNode(tn, isRu);
        } else if (el.childNodes && el.childNodes.length) {
            for (let j = 0; j < el.childNodes.length; j++) {
                const cn = el.childNodes[j];
                if (cn && cn.nodeType === 3) applyToTextNode(cn, isRu);
            }
        }
    }
}

function applyUiControlsInsidePre(root, isRu) {
    if (!root || typeof root.querySelectorAll !== "function") return;
    const controlSel = '[data-testid="code-block-preview-toggle"], [data-testid="code-block-preview-button"], [data-testid="code-block-raw-button"], [data-testid="markdown-table-menu"], [role="group"], [data-slot="toggle-group"], button, [role="button"]';
    if (root.matches && root.matches(controlSel)) {
        translateAllowedControlNode(root, isRu);
        return;
    }
    const controls = root.querySelectorAll(controlSel);
    for (let i = 0; i < controls.length; i++) {
        translateAllowedControlNode(controls[i], isRu);
    }
}

function walkAndApply(root, isRu) {
    if (!root || (root.nodeType !== 1 && root.nodeType !== 3)) return;
    if (root.nodeType === 3) {
        applyToTextNode(root, isRu);
        return;
    }
    // Fenced code / markdown cards are wrapped in <pre>: selectively translate card header controls & table menu
    // without walking prose/code text nodes inside the card.
    if (root.tagName === "PRE" || (root.closest && root.closest("pre"))) {
        if (root.closest && root.closest(".monaco-editor, .cm-editor, .monaco-diff-editor, .xterm, .terminal, .agy-user-bubble, [data-agy-no-i18n], code, .code-block")) {
            return;
        }
        applyUiControlsInsidePre(root, isRu);
        if (!shouldSkipElement(root, false)) translateAllowedControlNode(root, isRu);
        else if (!shouldSkipElement(root, true) && root.matches && root.matches(ATTR_SELECTOR)) applyAttrsToElement(root, isRu);
        return;
    }
    if (isHardSkipContainer(root, true)) return;

    // Assistant markdown / prose streaming container: translate ONLY embedded interactive UI controls / table menus,
    // without walking thousands of prose text nodes with createTreeWalker.
    if (
        root.closest &&
        root.closest("[data-main-content-body]") &&
        ((root.matches && root.matches(CHAT_MD_CONTAINER_SEL)) || root.closest(CHAT_MD_CONTAINER_SEL)) &&
        !(root.matches && root.matches(CHAT_MD_ALLOW_SEL)) &&
        !root.closest(CHAT_MD_ALLOW_SEL)
    ) {
        if (root.querySelectorAll) {
            const controls = root.querySelectorAll(CHAT_MD_ALLOW_SEL);
            for (let i = 0; i < controls.length; i++) {
                translateAllowedControlNode(controls[i], isRu);
            }
        }
        return;
    }

    if (root.matches && root.matches(ATTR_SELECTOR)) {
        applyAttrsToElement(root, isRu);
    }
    const isDocRoot = root === document.body || root === document.documentElement;
    if (!isDocRoot && (!root.children || root.children.length === 0)) {
        if (!shouldSkipElement(root, false) && root.childNodes && root.childNodes.length) {
            for (let i = 0; i < root.childNodes.length; i++) {
                const cn = root.childNodes[i];
                if (cn && cn.nodeType === 3) applyToTextNode(cn, isRu);
            }
        }
        return;
    }
    if (root.querySelectorAll) {
        const list = root.querySelectorAll(ATTR_SELECTOR);
        for (let i = 0; i < list.length; i++) {
            applyAttrsToElement(list[i], isRu);
        }
    }

    if (!isHardSkipContainer(root, false)) {
        const hasNativeFilter = typeof NodeFilter !== "undefined" && typeof NodeFilter.SHOW_ELEMENT === "number" && typeof NodeFilter.FILTER_REJECT === "number";
        const walker = hasNativeFilter
            ? document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
                acceptNode(n) {
                    if (n.nodeType === 1) {
                        if (isHardSkipContainer(n, false)) return NodeFilter.FILTER_REJECT;
                        if (
                            typeof n.matches === "function" &&
                            n.matches('.view-lines, .view-line, .line-content, .code-line, [data-diff-type], [data-testid="diff-gutter-strip"], [data-testid="code-gutter-diff"]') &&
                            (!n.querySelector || !n.querySelector("button, [role='button'], [role='menuitem'], [role='tooltip']"))
                        ) {
                            return NodeFilter.FILTER_REJECT;
                        }
                        return NodeFilter.FILTER_SKIP;
                    }
                    return NodeFilter.FILTER_ACCEPT;
                },
            })
            : document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walker.nextNode())) {
            if (node.nodeType === 3) applyToTextNode(node, isRu);
        }
    }
}

function applyToSubtree(root) {
    if (!root) return;
    const isRu = currentLang === "ru";
    isMutating = true;
    try {
        walkAndApply(root, isRu);
    } finally {
        if (observer) {
            try { observer.takeRecords(); } catch {}
        }
        isMutating = false;
    }
}

function isFastIgnoredMutationTarget(node) {
    if (!node) return false;
    const el = node.nodeType === 1 ? node : node.parentElement;
    if (!el || el.nodeType !== 1) return false;
    if (el.id && SKIP_IDS.has(el.id)) return true;
    if (typeof el.closest === "function") {
        if (el.closest("#agy-wp-shadow-host, #agy-extras-shadow-host, #agy-wallpaper-layer, #agy-composer-eq, #agy-composer-media-stage, .monaco-editor, .monaco-diff-editor, .cm-editor, .xterm, .view-lines, .view-line, .line-content, [data-testid='diff-gutter-strip'], [data-testid='code-gutter-diff']")) {
            return true;
        }
        if (el.closest("[data-diff-type]") && !el.closest("button, [role='button'], [role='menuitem'], [role='tooltip']")) {
            return true;
        }
    }
    return false;
}

function startObserver() {
    const target = document.documentElement || document.body;
    if (observer || !target) return;
    observer = new MutationObserver((mutations) => {
        if (isMutating || currentLang !== "ru") return;
        const hiddenNow = !i18nTabVisible || (typeof document !== "undefined" && document.hidden);
        if (hiddenNow) {
            for (let i = 0; i < mutations.length; i++) {
                const m = mutations[i];
                if (isFastIgnoredMutationTarget(m.target)) continue;
                if (m.type === "characterData") {
                    const pe = m.target && m.target.nodeType === 3 ? m.target.parentElement : null;
                    if (pe && pe.closest && pe.closest("[data-main-content-body]") && pe.closest(CHAT_MD_CONTAINER_SEL) && !pe.closest(CHAT_MD_ALLOW_SEL)) {
                        continue;
                    }
                    pendingHiddenI18nRefresh = true;
                    queueHiddenI18nNode(m.target);
                } else if (m.type === "attributes") {
                    pendingHiddenI18nRefresh = true;
                    queueHiddenI18nNode(m.target);
                } else if (m.type === "childList") {
                    for (let j = 0; j < m.addedNodes.length; j++) {
                        const n = m.addedNodes[j];
                        if (isFastIgnoredMutationTarget(n)) continue;
                        if (n.nodeType === 3) {
                            const pe = n.parentElement;
                            if (pe && pe.closest && pe.closest("[data-main-content-body]") && pe.closest(CHAT_MD_CONTAINER_SEL) && !pe.closest(CHAT_MD_ALLOW_SEL)) {
                                continue;
                            }
                        }
                        pendingHiddenI18nRefresh = true;
                        queueHiddenI18nNode(n);
                    }
                }
            }
            return;
        }
        isMutating = true;
        try {
            for (let i = 0; i < mutations.length; i++) {
                const m = mutations[i];
                if (isFastIgnoredMutationTarget(m.target)) continue;
                if (m.type === "characterData") {
                    if (m.target && m.target.nodeType === 3) {
                        const pe = m.target.parentElement;
                        if (pe && pe.closest && pe.closest("[data-main-content-body]") && pe.closest(CHAT_MD_CONTAINER_SEL) && !pe.closest(CHAT_MD_ALLOW_SEL)) {
                            continue;
                        }
                        applyToTextNode(m.target, true);
                    }
                    continue;
                }
                if (m.type === "attributes") {
                    if (m.target && m.target.nodeType === 1) {
                        applyAttrsToElement(m.target, true);
                    }
                    continue;
                }
                if (m.type === "childList") {
                    for (let j = 0; j < m.addedNodes.length; j++) {
                        const n = m.addedNodes[j];
                        if (isFastIgnoredMutationTarget(n)) continue;
                        if (n.nodeType === 3) {
                            const pe = n.parentElement;
                            if (pe && pe.closest && pe.closest("[data-main-content-body]") && pe.closest(CHAT_MD_CONTAINER_SEL) && !pe.closest(CHAT_MD_ALLOW_SEL)) {
                                continue;
                            }
                            applyToTextNode(n, true);
                        } else if (n.nodeType === 1) {
                            walkAndApply(n, true);
                        }
                    }
                }
            }
        } finally {
            try { observer.takeRecords(); } catch {}
            isMutating = false;
        }
    });
    observer.observe(target, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: TRACKED_ATTRS,
    });
}

(function bindI18nVisibilityHooks() {
    const flushIfVisible = () => {
        if (!i18nTabVisible || (typeof document !== "undefined" && document.hidden)) return;
        if (!pendingHiddenI18nRefresh) return;
        pendingHiddenI18nRefresh = false;
        const doFull = pendingHiddenI18nFull;
        const roots = Array.from(pendingHiddenI18nRoots);
        pendingHiddenI18nFull = false;
        pendingHiddenI18nRoots.clear();
        if (currentLang !== "ru") return;
        if (doFull || roots.length === 0) {
            applyToSubtree(document.body || document.documentElement);
        } else {
            for (let i = 0; i < roots.length; i++) {
                const r = roots[i];
                if (r && r.isConnected !== false) applyToSubtree(r);
            }
        }
    };
    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
        window.addEventListener("agy-tab-visibility", (e) => {
            i18nTabVisible = e?.detail?.visible !== false;
            flushIfVisible();
        });
    }
    if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
        document.addEventListener("visibilitychange", flushIfVisible);
    }
})();

window.__agyI18n = {
    getLang() { return currentLang; },
    setLang(lang) {
        const next = lang === "en" ? "en" : "ru";
        const changed = next !== currentLang;
        currentLang = next;
        if (changed) {
            applyToSubtree(document.body || document.documentElement);
        }
        if (currentLang === "ru") {
            startObserver();
        } else if (observer) {
            try { observer.disconnect(); } catch {}
            observer = null;
        }
        if (changed) {
            window.dispatchEvent(new CustomEvent("agy-lang-changed", { detail: { lang: next } }));
        }
    },
    refresh() {
        applyToSubtree(document.body || document.documentElement);
    },
    _translateTextForTest(raw) {
        return translateText(raw, null);
    },
    _translateAttrForTest(attr, raw) {
        return translateAttr(attr, raw);
    },
    _shouldSkipElementForTest(el, forAttr = false) {
        return shouldSkipElement(el, forAttr);
    },
    _isObserverActiveForTest() {
        return Boolean(observer);
    },
};

// Translate entire document.body (including Radix/Floating-UI portals outside #root) immediately
if (currentLang === "ru") {
    applyToSubtree(document.body || document.documentElement);
    startObserver();
}
