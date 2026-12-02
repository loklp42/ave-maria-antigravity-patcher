// Token-level TreeWalker privacy spoiler engine & attribute scrubber
const EMAIL_SPOILER_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+(?:\.[A-Za-z]{2,}|\.[A-Za-z]?(?:\.\.\.|…))/;
const EMAIL_SPOILER_RE_G = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+(?:\.[A-Za-z]{2,}|\.[A-Za-z]?(?:\.\.\.|…))/g;
const SENSITIVE_PATH_RE = /(?:[A-Za-z]:[\\/]Users[\\/](?:[^\\/"'<>|:*?\r\n]+(?=[\\/])|[^\s\\/"'<>|:*?]+)|\/(?:Users|home)\/[^/\s"'<>|]+)(?:[\\/][^\\/"'<>|:*?\r\n]*(?=[\\/]))*(?:[\\/][^\s\\/"'<>|:*?]*)?/gi;
const SENSITIVE_PATH_TEST_RE = /(?:[A-Za-z]:[\\/]Users[\\/][^\\/"'<>|:*?\r\n]+|\/(?:Users|home)\/[^/\s"'<>|]+)/i;
const PRIVACY_MAX_TEXT_LEN = 2000;
const PRIVACY_SCRUB_ATTRS = ["title", "aria-label", "data-agy-tip"];
const PRIVACY_ATTR_ORIGINALS = new WeakMap();
const PRIVACY_TEXT_ORIGINALS = new WeakMap();
const PRIVACY_LAST_MASKED = new WeakMap();
const PRIVACY_TRACKED_TEXT = new Set();
const PRIVACY_MAX_NODE_LEN = 50000;
// Editors / code surfaces must never be mutated: caret, IME and React/editor state would break.
const PRIVACY_SKIP_SEL = 'pre, code, .monaco-editor, .monaco-diff-editor, .cm-editor, .xterm, .view-lines, .view-line, .line-content, .code-line, [data-diff-type], [data-testid="diff-gutter-strip"], [data-testid="code-gutter-diff"], .ProseMirror, textarea, input, [contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"], [role="textbox"]';
// Memo of text nodes already proven clean (value-keyed). Reset on prefs / known-names change.
let PRIVACY_CLEAN = new WeakMap();
let PRIVACY_NAME_RE = null;
let PRIVACY_NAME_RE_SIG = "";
let livePrivacyDisplayName = (typeof window !== "undefined" && typeof window.__agyLivePrivacyDisplayName === "string")
    ? window.__agyLivePrivacyDisplayName
    : "";
let lastPrivacyNamesSig = "";

function setLivePrivacyDisplayName(name) {
    livePrivacyDisplayName = String(name || "").trim();
}

function getKnownAccountNames() {
    const out = [];
    const seen = new Set();
    const pushName = (raw) => {
        const s = String(raw || "").trim();
        if (s.length < 3 || s.length > 80) return;
        const low = s.toLowerCase();
        if (low === "primary account" || low === "основной аккаунт" || low === "new profile" || low === "новый профиль") return;
        if (!seen.has(low)) {
            seen.add(low);
            out.push(s);
        }
    };
    if (livePrivacyDisplayName) pushName(livePrivacyDisplayName);
    if (Array.isArray(accountsList)) {
        for (let i = 0; i < accountsList.length; i++) {
            const a = accountsList[i];
            if (a && a.displayName) pushName(a.displayName);
            if (a && a.customLabel) pushName(a.customLabel);
        }
    }
    return out;
}

function refreshPrivacyForKnownNames() {
    const names = getKnownAccountNames();
    const sig = names.join("|");
    if (sig === lastPrivacyNamesSig) return;
    lastPrivacyNamesSig = sig;
    if (names.length > 0 && getPrivacyPrefs().enabled) {
        scanPrivacySpoilers();
    }
}

function getPrivacyPrefs() {
    const ds = document.documentElement?.dataset || {};
    return {
        enabled: ds.agyPrivacy === "1",
        revealMode: ds.agyPrivacyReveal === "never" || ds.agyPrivacyReveal === "hover" ? ds.agyPrivacyReveal : "modifier",
        hideStyle: ds.agyPrivacyStyle === "mask" ? "mask" : "blur",
        hidePaths: ds.agyPrivacyPaths !== "0",
    };
}

function maskEmailString(email) {
    const s = String(email || "");
    const at = s.indexOf("@");
    if (at === -1) return "••••";
    const local = s.slice(0, at);
    const domain = s.slice(at + 1);
    const dot = domain.lastIndexOf(".");
    const tld = dot > 0 ? domain.slice(dot) : "";
    const prefix = local.length > 1 ? local[0] : "•";
    return prefix + "••••@••••" + tld;
}

function maskPathString(rawPath) {
    const p = String(rawPath || "");
    if (/^[A-Za-z]:[\\/]Users[\\/]/i.test(p)) {
        return p.replace(/^[A-Za-z]:[\\/]Users[\\/][^\\/"'<>|:*?\r\n]+/i, "~");
    }
    return p.replace(/^\/(?:Users|home)\/[^/\s"'<>|]+/, "~");
}

function maskDisplayNameString(name) {
    const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return "••••";
    return parts.map((w) => (w.length > 0 ? w[0] + "••••" : "••••")).join(" ");
}

function getNameRegex() {
    const names = getKnownAccountNames();
    const sig = names.join("|");
    if (sig === PRIVACY_NAME_RE_SIG) return PRIVACY_NAME_RE;
    PRIVACY_NAME_RE_SIG = sig;
    PRIVACY_CLEAN = new WeakMap();
    if (!names.length) {
        PRIVACY_NAME_RE = null;
        return null;
    }
    const parts = names
        .slice()
        .sort((a, b) => b.length - a.length)
        .map((nm) => nm.replace(/[.*+?^$(){}|[\]\\]/g, "\\$&"));
    try {
        PRIVACY_NAME_RE = new RegExp("(?<![\\p{L}\\p{N}_])(?:" + parts.join("|") + ")(?![\\p{L}\\p{N}_])", "giu");
    } catch {
        PRIVACY_NAME_RE = null;
    }
    return PRIVACY_NAME_RE;
}

// Returns sorted, non-overlapping [{start, end, kind}] of sensitive tokens (email / path / account name).
function findSensitiveRanges(rawText, hidePaths = true) {
    const str = String(rawText || "");
    if (!str) return [];
    const found = [];
    const collect = (re, kind) => {
        re.lastIndex = 0;
        let m;
        while ((m = re.exec(str))) {
            if (!m[0]) {
                re.lastIndex++;
                continue;
            }
            found.push({ start: m.index, end: m.index + m[0].length, kind });
        }
    };
    if (str.indexOf("@") !== -1) collect(EMAIL_SPOILER_RE_G, "email");
    if (hidePaths) {
        const lowerStr = str.toLowerCase();
        if (lowerStr.includes("users") || lowerStr.includes("/home/")) collect(SENSITIVE_PATH_RE, "path");
    }
    const nre = getNameRegex();
    if (nre) collect(nre, "name");
    if (found.length < 2) return found;
    found.sort((a, b) => a.start - b.start || b.end - a.end);
    const merged = [found[0]];
    for (let i = 1; i < found.length; i++) {
        const last = merged[merged.length - 1];
        const r = found[i];
        if (r.start < last.end) {
            if (r.end > last.end) last.end = r.end;
        } else {
            merged.push(r);
        }
    }
    return merged;
}

function maskSensitiveText(rawText, hidePaths = true) {
    const s = String(rawText || "");
    const ranges = findSensitiveRanges(s, hidePaths);
    if (!ranges.length) return s;
    let out = "";
    let pos = 0;
    for (let i = 0; i < ranges.length; i++) {
        const r = ranges[i];
        const tok = s.slice(r.start, r.end);
        out += s.slice(pos, r.start);
        out += r.kind === "email" ? maskEmailString(tok) : r.kind === "path" ? maskPathString(tok) : maskDisplayNameString(tok);
        pos = r.end;
    }
    return out + s.slice(pos);
}

function textHasSensitiveInfo(str, hidePaths = true) {
    const s = String(str || "");
    if (!s || s.length > PRIVACY_MAX_TEXT_LEN) return false;
    return findSensitiveRanges(s, hidePaths).length > 0;
}

function scrubPrivacyAttrsOnElement(el) {
    if (!el || el.nodeType !== 1) return;
    const priv = getPrivacyPrefs();
    if (!priv.enabled) return;
    let origMap = PRIVACY_ATTR_ORIGINALS.get(el);
    let hasAnyScrubbed = false;
    for (let i = 0; i < PRIVACY_SCRUB_ATTRS.length; i++) {
        const attr = PRIVACY_SCRUB_ATTRS[i];
        const val = el.getAttribute(attr);
        if (val && textHasSensitiveInfo(val, priv.hidePaths)) {
            if (!origMap) {
                origMap = {};
                PRIVACY_ATTR_ORIGINALS.set(el, origMap);
            }
            origMap[attr] = val;
            const masked = maskSensitiveText(val, priv.hidePaths);
            if (val !== masked) el.setAttribute(attr, masked);
            hasAnyScrubbed = true;
        } else if (origMap && origMap[attr] !== undefined) {
            const prevMasked = maskSensitiveText(origMap[attr], priv.hidePaths);
            if (val === prevMasked) {
                hasAnyScrubbed = true;
            } else {
                delete origMap[attr];
            }
        }
    }
    if (hasAnyScrubbed) {
        el.setAttribute("data-agy-priv-attr", "1");
    } else if (el.hasAttribute("data-agy-priv-attr")) {
        el.removeAttribute("data-agy-priv-attr");
    }
}

function restorePrivacyAttrs(targetRoot) {
    const root = targetRoot || document.body || document.documentElement;
    if (!root) return;
    try {
        // 0. Prefs changed / privacy toggled: previously "clean" text may now be sensitive
        PRIVACY_CLEAN = new WeakMap();
        // 1. Restore in-memory scrubbed text nodes (mask mode)
        for (const tn of Array.from(PRIVACY_TRACKED_TEXT)) {
            try {
                const origVal = PRIVACY_TEXT_ORIGINALS.get(tn);
                if (origVal !== undefined) tn.nodeValue = origVal;
                PRIVACY_TEXT_ORIGINALS.delete(tn);
                PRIVACY_LAST_MASKED.delete(tn);
            } catch {}
            PRIVACY_TRACKED_TEXT.delete(tn);
        }
        if (!root.querySelectorAll) return;
        // 2. Unwrap inline spoiler spans created inside mixed containers
        const wraps = root.querySelectorAll('[data-agy-spoiler-wrap="1"]');
        for (let j = 0; j < wraps.length; j++) {
            unwrapSpoilerWrap(wraps[j]);
        }
        // 3. Restore attributes from WeakMap without leaving sensitive strings in DOM
        const attrNodes = root.querySelectorAll("[data-agy-priv-attr]");
        for (let j = 0; j < attrNodes.length; j++) {
            const el = attrNodes[j];
            const origMap = PRIVACY_ATTR_ORIGINALS.get(el);
            if (origMap) {
                for (const [attr, origVal] of Object.entries(origMap)) {
                    if (origVal !== undefined) el.setAttribute(attr, origVal);
                }
                PRIVACY_ATTR_ORIGINALS.delete(el);
            }
            el.removeAttribute("data-agy-priv-attr");
        }
        // 4. Clear spoiler / mask markers
        const spoilers = root.querySelectorAll('[data-agy-spoiler="1"]');
        for (let j = 0; j < spoilers.length; j++) {
            spoilers[j].removeAttribute("data-agy-spoiler");
        }
        const maskedEls = root.querySelectorAll("[data-agy-privacy-masked]");
        for (let j = 0; j < maskedEls.length; j++) {
            maskedEls[j].removeAttribute("data-agy-privacy-masked");
        }
    } catch {}
}

function isPrivacySkipContext(el) {
    if (!el) return true;
    try {
        return Boolean(el.closest && el.closest(PRIVACY_SKIP_SEL));
    } catch {
        return false;
    }
}

function unwrapSpoilerWrap(w) {
    const parent = w && w.parentNode;
    if (!parent) return;
    try {
        parent.replaceChild(document.createTextNode(w.textContent || ""), w);
        if (parent.normalize) parent.normalize();
    } catch {}
}

// Wraps ONLY the matched substrings in <span data-agy-spoiler data-agy-spoiler-wrap>.
// splitText keeps the original text node attached (prefix), so framework references stay valid.
function wrapSensitiveRanges(textNode, ranges) {
    const parent = textNode.parentNode;
    if (!parent || typeof textNode.splitText !== "function" || !document.createElement) return false;
    for (let i = ranges.length - 1; i >= 0; i--) {
        const r = ranges[i];
        const mid = textNode.splitText(r.start);
        if (r.end - r.start < mid.nodeValue.length) mid.splitText(r.end - r.start);
        const wrap = document.createElement("span");
        wrap.setAttribute("data-agy-spoiler", "1");
        wrap.setAttribute("data-agy-spoiler-wrap", "1");
        parent.insertBefore(wrap, mid);
        wrap.appendChild(mid);
    }
    return true;
}

function pruneDisconnectedTrackedText() {
    if (PRIVACY_TRACKED_TEXT.size <= 200) return;
    for (const tn of Array.from(PRIVACY_TRACKED_TEXT)) {
        if (!tn || tn.isConnected === false || !tn.parentNode) {
            PRIVACY_TRACKED_TEXT.delete(tn);
            PRIVACY_TEXT_ORIGINALS.delete(tn);
            PRIVACY_LAST_MASKED.delete(tn);
        }
    }
}

function applyTextNodePrivacy(textNode, priv) {
    if (!textNode || textNode.nodeType !== 3) return;
    const val = textNode.nodeValue;
    if (!val || val.length > PRIVACY_MAX_NODE_LEN) return;
    if (PRIVACY_CLEAN.get(textNode) === val) return;
    const p = textNode.parentElement;
    if (!p) return;
    if (isPrivacySkipContext(p)) return;
    if (p.getAttribute && p.getAttribute("data-agy-spoiler-wrap") === "1") return;

    const ranges = findSensitiveRanges(val, priv.hidePaths);

    if (priv.hideStyle === "mask") {
        if (PRIVACY_LAST_MASKED.get(textNode) === val) return;
        if (!ranges.length) {
            PRIVACY_CLEAN.set(textNode, val);
            return;
        }
        pruneDisconnectedTrackedText();
        PRIVACY_TEXT_ORIGINALS.set(textNode, val);
        PRIVACY_TRACKED_TEXT.add(textNode);
        const masked = maskSensitiveText(val, priv.hidePaths);
        PRIVACY_LAST_MASKED.set(textNode, masked);
        textNode.nodeValue = masked;
        p.removeAttribute("data-agy-spoiler");
        p.setAttribute("data-agy-privacy-masked", "1");
        return;
    }

    if (!ranges.length) {
        PRIVACY_CLEAN.set(textNode, val);
        const hasKids = Boolean(p.children && p.children.length > 0);
        if (!hasKids && p.getAttribute("data-agy-spoiler") === "1" && !findSensitiveRanges(p.textContent || "", priv.hidePaths).length) {
            p.removeAttribute("data-agy-spoiler");
        }
        return;
    }

    // Blur: a leaf element whose whole content is a single token is blurred directly;
    // otherwise only the matched substring is wrapped so surrounding text stays crisp.
    const hasChildEls = Boolean(p.children && p.children.length > 0);
    const siblingCount = p.childNodes ? p.childNodes.length : 1;
    const r0 = ranges[0];
    const wholeToken = ranges.length === 1 && !val.slice(0, r0.start).trim() && !val.slice(r0.end).trim();
    if (wholeToken && !hasChildEls && siblingCount <= 1) {
        p.setAttribute("data-agy-spoiler", "1");
        return;
    }
    if (p.getAttribute("data-agy-spoiler") === "1") p.removeAttribute("data-agy-spoiler");
    wrapSensitiveRanges(textNode, ranges);
}

function scanPrivacySpoilers(targetRoot) {
    const priv = getPrivacyPrefs();
    if (!priv.enabled) return;
    const root = targetRoot || document.body || document.documentElement;
    if (!root) return;
    const target = root.nodeType === 1 ? root : root.parentElement;
    if (!target) return;
    try {
        scrubPrivacyAttrsOnElement(target);
        const isDocRoot = target === document.body || target === document.documentElement;
        const hasChildren = Boolean(target.children && target.children.length > 0);
        if (!isDocRoot && !hasChildren && target.childNodes && target.childNodes.length <= 2) {
            if (target.getAttribute && target.getAttribute("data-agy-spoiler") === "1") {
                if (!textHasSensitiveInfo(target.textContent || "", priv.hidePaths)) {
                    target.removeAttribute("data-agy-spoiler");
                }
            }
            for (let i = 0; i < target.childNodes.length; i++) {
                const cn = target.childNodes[i];
                if (cn && cn.nodeType === 3) applyTextNodePrivacy(cn, priv);
            }
            return;
        }
        // Clear stale spoilers on elements reused by React for non-sensitive text
        if (target.querySelectorAll) {
            const existing = target.querySelectorAll('[data-agy-spoiler="1"]');
            for (let i = 0; i < existing.length; i++) {
                const ex = existing[i];
                if (isPrivacySkipContext(ex)) {
                    if (ex.getAttribute("data-agy-spoiler-wrap") === "1") unwrapSpoilerWrap(ex);
                    else ex.removeAttribute("data-agy-spoiler");
                    continue;
                }
                if (!findSensitiveRanges(ex.textContent || "", priv.hidePaths).length) {
                    ex.removeAttribute("data-agy-spoiler");
                }
            }
            const tipNodes = target.querySelectorAll("[title], [aria-label], [data-agy-tip]");
            for (let i = 0; i < tipNodes.length; i++) {
                scrubPrivacyAttrsOnElement(tipNodes[i]);
            }
        }
        const hasNativeFilter = typeof NodeFilter !== "undefined" && typeof NodeFilter.SHOW_ELEMENT === "number" && typeof NodeFilter.FILTER_REJECT === "number";
        const walker = hasNativeFilter
            ? document.createTreeWalker(target, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
                acceptNode(n) {
                    if (n.nodeType === 1) {
                        if (n.id === "agy-wp-shadow-host" || n.id === "agy-extras-shadow-host" || n.id === "agy-wallpaper-layer") {
                            return NodeFilter.FILTER_REJECT;
                        }
                        if (n.getAttribute && n.getAttribute("data-agy-spoiler-wrap") === "1") {
                            return NodeFilter.FILTER_REJECT;
                        }
                        if (typeof n.matches === "function" && n.matches(PRIVACY_SKIP_SEL)) {
                            return NodeFilter.FILTER_REJECT;
                        }
                        return NodeFilter.FILTER_SKIP;
                    }
                    return NodeFilter.FILTER_ACCEPT;
                },
            })
            : document.createTreeWalker(target, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walker.nextNode())) {
            if (node.nodeType === 3) applyTextNodePrivacy(node, priv);
        }
    } catch {}
}

function applyElementPrivacyText(el, rawText, priv, forcePrivate = false) {
    if (!el) return;
    const text = String(rawText || "");
    const hasSens = Boolean(forcePrivate && text.trim()) || textHasSensitiveInfo(text, priv.hidePaths);
    if (!priv.enabled || !hasSens) {
        el.removeAttribute("data-agy-spoiler");
        el.removeAttribute("data-agy-privacy-masked");
        el.textContent = text;
        return;
    }
    if (priv.hideStyle === "mask") {
        el.removeAttribute("data-agy-spoiler");
        el.setAttribute("data-agy-privacy-masked", "1");
        const masked = maskSensitiveText(text, priv.hidePaths);
        el.textContent = (forcePrivate && masked === text) ? maskDisplayNameString(text) : masked;
    } else {
        el.removeAttribute("data-agy-privacy-masked");
        el.setAttribute("data-agy-spoiler", "1");
        el.textContent = text;
    }
}


let privacyObserverRef = null;
let privacyObserverAttached = false;
let privacyTabVisible = true;
let pendingHiddenPrivacyScan = false;
const PRIVACY_OBSERVER_OPTS = {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ["title", "aria-label", "data-agy-tip"],
};
function syncPrivacyObserverState(enabled) {
    if (!privacyObserverRef) return;
    const root = document.documentElement;
    if (enabled && root && !privacyObserverAttached) {
        try {
            privacyObserverRef.observe(root, PRIVACY_OBSERVER_OPTS);
            privacyObserverAttached = true;
        } catch {}
    } else if (!enabled && privacyObserverAttached) {
        try { privacyObserverRef.disconnect(); } catch {}
        privacyObserverAttached = false;
        pendingHiddenPrivacyScan = false;
    }
}
try {
    const privacyObserver = new MutationObserver((mutations) => {
        const priv = getPrivacyPrefs();
        if (!priv.enabled) return;
        if (!privacyTabVisible || (typeof document !== "undefined" && document.hidden)) {
            pendingHiddenPrivacyScan = true;
            return;
        }
        for (let mIdx = 0; mIdx < mutations.length; mIdx++) {
            const m = mutations[mIdx];
            const tgtEl = m.target && (m.target.nodeType === 1 ? m.target : m.target.parentElement);
            if (tgtEl) {
                const tid = tgtEl.id || "";
                if (tid === "agy-wp-shadow-host" || tid === "agy-extras-shadow-host" || tid === "agy-wallpaper-layer") continue;
                if (isPrivacySkipContext(tgtEl)) continue;
            }
            if (m.type === "characterData") {
                const node = m.target;
                applyTextNodePrivacy(node, priv);
            } else if (m.type === "attributes") {
                scrubPrivacyAttrsOnElement(m.target);
            } else if (m.type === "childList") {
                const added = m.addedNodes || [];
                for (let i = 0; i < added.length; i++) {
                    const n = added[i];
                    if (n.nodeType === 3) {
                        applyTextNodePrivacy(n, priv);
                    } else if (n.nodeType === 1) {
                        if (n.id === "agy-wp-shadow-host" || n.id === "agy-extras-shadow-host" || n.id === "agy-wallpaper-layer") continue;
                        if (n.getAttribute && n.getAttribute("data-agy-spoiler-wrap") === "1") continue;
                        if (isPrivacySkipContext(n)) continue;
                        scrubPrivacyAttrsOnElement(n);
                        if ((!n.children || n.children.length === 0) && n.firstChild && n.firstChild.nodeType === 3 && n.childNodes.length === 1) {
                            applyTextNodePrivacy(n.firstChild, priv);
                        } else if (!n.children || n.children.length <= 2) {
                            const txt = n.textContent || "";
                            if (textHasSensitiveInfo(txt, priv.hidePaths)) {
                                scanPrivacySpoilers(n);
                            }
                        } else {
                            // Never serialize large newly-mounted containers via n.textContent; walk leaves cleanly
                            scanPrivacySpoilers(n);
                        }
                    }
                }
            }
        }
    });
    privacyObserverRef = privacyObserver;
    syncPrivacyObserverState(getPrivacyPrefs().enabled);
} catch {}

const getPrivacySyncSig = (evDetail = null) => {
    const cur = getPrivacyPrefs();
    const enabled = evDetail && typeof evDetail.privacyMode === "boolean" ? evDetail.privacyMode : cur.enabled;
    const reveal = evDetail && typeof evDetail.privacyRevealMode === "string" ? evDetail.privacyRevealMode : cur.revealMode;
    const style = evDetail && typeof evDetail.privacyHideStyle === "string" ? evDetail.privacyHideStyle : cur.hideStyle;
    const paths = evDetail && typeof evDetail.privacyHidePaths === "boolean" ? evDetail.privacyHidePaths : cur.hidePaths;
    return (enabled ? "1" : "0") + "|" + reveal + "|" + style + "|" + (paths ? "1" : "0");
};
let lastPrivacySyncSig = getPrivacySyncSig();

scanPrivacySpoilers();
if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => scanPrivacySpoilers(), { once: true });
}
window.addEventListener("agy-tab-visibility", (e) => {
    privacyTabVisible = e?.detail?.visible !== false;
    if (privacyTabVisible && !(typeof document !== "undefined" && document.hidden) && pendingHiddenPrivacyScan) {
        pendingHiddenPrivacyScan = false;
        if (getPrivacyPrefs().enabled) scanPrivacySpoilers();
    }
});
if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
    document.addEventListener("visibilitychange", () => {
        if (!document.hidden && privacyTabVisible && pendingHiddenPrivacyScan) {
            pendingHiddenPrivacyScan = false;
            if (getPrivacyPrefs().enabled) scanPrivacySpoilers();
        }
    });
}
window.addEventListener("agy-privacy-sync", (ev) => {
    const nextSig = getPrivacySyncSig(ev?.detail);
    if (nextSig === lastPrivacySyncSig && !ev?.detail?.force) return;
    lastPrivacySyncSig = nextSig;
    const isPriv = ev?.detail?.privacyMode ?? getPrivacyPrefs().enabled;
    syncPrivacyObserverState(Boolean(isPriv));
    restorePrivacyAttrs();
    if (isPriv) scanPrivacySpoilers();
    updateAccountButtonUi();
    renderAccountsMenu();
});
if (typeof bootExtrasRuntime === "function") bootExtrasRuntime();
