// Built-in Chromium browser hole punch-out and chrome styling tracker
let lastWallpaperClipPath = "";
function syncBrowserHole(docRef = document) {
    if (!docRef || !docRef.querySelectorAll) return 0;
    const holes = [];
    const nextHoleEls = new Set();
    const nextAncEls = new Set();
    const rawHoles = docRef.querySelectorAll("[data-browser-hole]");
    for (let i = 0; i < rawHoles.length; i++) {
        const hole = rawHoles[i];
        const box = isBrowserElementVisible(hole, docRef);
        if (!box) continue;
        holes.push(box);
        nextHoleEls.add(hole);
        let cur = hole.parentElement;
        for (let d = 0; d < 8 && cur && cur.nodeType === 1; d++, cur = cur.parentElement) {
            if (cur === docRef.body || cur === docRef.documentElement || cur.id === "root" || cur.id === "app") break;
            if (typeof cur.matches === "function" && cur.matches('[data-split-panes], [data-split-root="true"], .agy-shell, [data-main-content-body], [aria-label="Sidebar"], [data-testid="title-menu-bar"]')) break;
            if (typeof cur.querySelector === "function" && cur.querySelector('[data-main-content-body], [aria-label="Sidebar"], [data-testid="title-menu-bar"], .surface-composer')) break;
            nextAncEls.add(cur);
        }
    }
    const prevHoles = docRef.querySelectorAll('[data-agy-browser-hole-active="1"]');
    for (let i = 0; i < prevHoles.length; i++) {
        if (!nextHoleEls.has(prevHoles[i])) prevHoles[i].removeAttribute("data-agy-browser-hole-active");
    }
    for (const h of nextHoleEls) {
        if (h.getAttribute("data-agy-browser-hole-active") !== "1") h.setAttribute("data-agy-browser-hole-active", "1");
    }
    const prevAncs = docRef.querySelectorAll('[data-agy-browser-hole-anc="1"]');
    for (let i = 0; i < prevAncs.length; i++) {
        if (!nextAncEls.has(prevAncs[i])) prevAncs[i].removeAttribute("data-agy-browser-hole-anc");
    }
    for (const anc of nextAncEls) {
        if (anc.getAttribute("data-agy-browser-hole-anc") !== "1") anc.setAttribute("data-agy-browser-hole-anc", "1");
    }
    const layer = docRef.getElementById ? docRef.getElementById("agy-wallpaper-layer") : null;
    if (layer && layer.style) {
        const clipVal = buildWallpaperClipPath(holes);
        const curClip = (typeof layer.style.getPropertyValue === "function" ? (layer.style.getPropertyValue("clip-path") || "") : (layer.style.clipPath || "")).trim();
        if (clipVal === "none") {
            if (curClip || lastWallpaperClipPath) {
                layer.style.removeProperty("clip-path");
                lastWallpaperClipPath = "";
            }
        } else if (lastWallpaperClipPath !== clipVal || !curClip) {
            layer.style.setProperty("clip-path", clipVal, "important");
            lastWallpaperClipPath = clipVal;
        }
    }
    return holes.length;
}

function syncAttrSet(docRef, sel, attr, nextMap) {
    const prev = docRef.querySelectorAll("[" + attr + "]");
    for (let i = 0; i < prev.length; i++) {
        const el = prev[i];
        if (!nextMap.has(el)) el.removeAttribute(attr);
    }
    for (const [el, val] of nextMap.entries()) {
        if (el.getAttribute(attr) !== val) el.setAttribute(attr, val);
    }
}

function syncBrowserChrome(docRef = document) {
    if (!docRef || !docRef.querySelectorAll) return 0;
    const winRef = docRef.defaultView || (typeof window !== "undefined" ? window : null);
    const SKIP_SCOPE_SEL = '#agy-wp-shadow-host, #agy-extras-shadow-host, #agy-wallpaper-layer, [data-main-content-body], .surface-composer, [aria-label="Sidebar"], [data-testid="settings-sidebar"], [data-testid="title-menu-bar"], [role="dialog"], [role="alertdialog"], .settings-modal-container, [data-testid="settings-modal"], .monaco-editor, .cm-editor, [cmdk-dialog], [cmdk-root], .quick-input-widget';
    const POPUP_FILTER_SEL = '[role="menu"], [role="listbox"], [role="tooltip"], [data-radix-popper-content-wrapper], [data-radix-portal], [data-base-ui-portal], [data-floating-ui-portal], [data-browser-occluder="true"]';
    const nextChromes = new Map();
    const nextBars = new Map();
    const nextOmnibox = new Map();
    const nextTabs = new Map();

    const isDisqualifiedBar = (el) => {
        if (!el || el.nodeType !== 1) return true;
        if (el === docRef.body || el === docRef.documentElement || el.id === "root" || el.id === "app") return true;
        if (typeof el.closest === "function" && el.closest(SKIP_SCOPE_SEL + ", " + POPUP_FILTER_SEL)) return true;
        if (typeof el.querySelector === "function" && el.querySelector('[data-main-content-body], [aria-label="Sidebar"], [data-testid="title-menu-bar"], [data-browser-hole]')) return true;
        return false;
    };

    const addStripsFromBand = (bandEl, bandBox, targetW, collected) => {
        if (isDisqualifiedBar(bandEl) || !bandBox) return;
        if (bandBox.r.height >= 60 && bandEl.children && bandEl.children.length > 0) {
            const subRows = [];
            const inspectChildren = (parent) => {
                const ch = parent.children;
                if (!ch) return;
                for (let i = 0; i < ch.length; i++) {
                    const c = ch[i];
                    if (isDisqualifiedBar(c)) continue;
                    const cBox = isBrowserElementVisible(c, docRef);
                    if (!cBox) continue;
                    if (cBox.r.width >= targetW * 0.70 && cBox.r.height >= 20 && cBox.r.height <= 64) {
                        subRows.push({ el: c, box: cBox });
                    } else if (cBox.r.height >= 58 && c.children && c.children.length >= 2) {
                        for (let j = 0; j < c.children.length; j++) {
                            const gc = c.children[j];
                            if (isDisqualifiedBar(gc)) continue;
                            const gcBox = isBrowserElementVisible(gc, docRef);
                            if (gcBox && gcBox.r.width >= targetW * 0.70 && gcBox.r.height >= 20 && gcBox.r.height <= 64) {
                                subRows.push({ el: gc, box: gcBox });
                            }
                        }
                    }
                }
            };
            inspectChildren(bandEl);
            subRows.sort((a, b) => a.box.r.top - b.box.r.top);
            if (subRows.length >= 2) {
                nextChromes.set(bandEl, "1");
                for (let i = 0; i < subRows.length; i++) collected.push(subRows[i]);
                return;
            }
        }
        if (bandBox.r.height >= 20 && bandBox.r.height <= 72) {
            collected.push({ el: bandEl, box: bandBox });
        }
    };

    const holeBarsAll = [];
    const rawHoles = docRef.querySelectorAll("[data-browser-hole]");
    for (let hi = 0; hi < rawHoles.length; hi++) {
        const hole = rawHoles[hi];
        const holeBox = isBrowserElementVisible(hole, docRef);
        if (!holeBox || holeBox.r.width < 120 || holeBox.r.height < 40) continue;
        const holeR = holeBox.r;
        const bands = [];
        let childRef = hole;
        let cur = hole.parentElement;
        for (let d = 0; d < 7 && cur && cur.nodeType === 1; d++) {
            if (cur === docRef.body || cur === docRef.documentElement || cur.id === "root" || cur.id === "app") break;
            if (typeof cur.matches === "function" && cur.matches('[data-split-panes], [data-split-root="true"], [data-main-content-body], [aria-label="Sidebar"], [data-testid="title-menu-bar"]')) break;
            if (typeof cur.querySelector === "function" && cur.querySelector('[data-main-content-body], [aria-label="Sidebar"], [data-testid="title-menu-bar"]')) break;
            const sibs = cur.children;
            if (sibs) {
                for (let si = 0; si < sibs.length; si++) {
                    const sib = sibs[si];
                    if (sib === childRef || isDisqualifiedBar(sib)) continue;
                    const sBox = isBrowserElementVisible(sib, docRef);
                    if (!sBox) continue;
                    const sR = sBox.r;
                    if (sR.height >= 22 && sR.height <= 135 && sR.width >= holeR.width * 0.72 && sR.bottom <= holeR.top + 12 && Math.abs(sR.left - holeR.left) <= 32 && Math.abs(sR.right - holeR.right) <= 32) {
                        bands.push({ el: sib, box: sBox });
                    }
                }
            }
            childRef = cur;
            cur = cur.parentElement;
        }
        const paneStrips = [];
        for (let bi = 0; bi < bands.length; bi++) {
            addStripsFromBand(bands[bi].el, bands[bi].box, holeR.width, paneStrips);
        }
        if (paneStrips.length > 0) {
            paneStrips.sort((a, b) => a.box.r.top - b.box.r.top);
            // Deduplicate ancestor/descendant strips keeping innermost rows
            const deduped = paneStrips.filter((item, idx) => !paneStrips.some((other, j) => j !== idx && item.el.contains(other.el)));
            const navIdx = deduped.length - 1;
            for (let i = 0; i < deduped.length; i++) {
                const barEl = deduped[i].el;
                const barType = (deduped.length >= 2 && i < navIdx) ? "tabs" : (deduped.length === 1 && barEl.querySelector && barEl.querySelector('[role="tab"], [data-testid*="browser-tab"]')) ? "tabs" : "nav";
                nextBars.set(barEl, barType);
                holeBarsAll.push({ el: barEl, type: barType, box: deduped[i].box });
            }
        }
    }

    // Structural / testid fallback if hole was collapsed or not found for an active browser toolbar
    const hasNavBtn = (barEl) => {
        if (!barEl || typeof barEl.querySelectorAll !== "function") return 0;
        const btns = barEl.querySelectorAll('button, [role="button"]');
        let count = 0;
        for (let i = 0; i < btns.length; i++) {
            const label = ((btns[i].getAttribute("aria-label") || "") + " " + (btns[i].getAttribute("title") || "")).trim();
            if (label && BROWSER_NAV_BTN_RE.test(label)) count++;
        }
        return count;
    };
    const fallbackCandidates = [];
    const testidEls = docRef.querySelectorAll('[data-testid*="browser-toolbar"], [data-testid*="browser-header"], [data-testid*="address-bar"], [data-testid*="url-bar"], [data-testid*="omnibox"]');
    for (let i = 0; i < testidEls.length; i++) {
        const el = testidEls[i];
        if (isDisqualifiedBar(el)) continue;
        if (nextBars.has(el) || (typeof el.closest === "function" && Array.from(nextBars.keys()).some((b) => b.contains(el) || el.contains(b)))) continue;
        let row = el;
        for (let d = 0; d < 3 && row && row.nodeType === 1; d++) {
            const box = isBrowserElementVisible(row, docRef);
            if (box && box.r.height >= 22 && box.r.height <= 72 && (box.r.width >= 240 || hasNavBtn(row) >= 1)) {
                fallbackCandidates.push({ el: row, box });
                break;
            }
            row = row.parentElement;
            if (isDisqualifiedBar(row)) break;
        }
    }
    let hasPotentialBrowserNav = rawHoles.length > 0 || testidEls.length > 0 || nextBars.size > 0;
    const hasTaggedChrome = Boolean(typeof docRef.querySelector === "function" && docRef.querySelector('[data-agy-browser-bar], [data-agy-browser-chrome="1"]'));
    const nowProbeTs = Date.now();
    if (!hasPotentialBrowserNav && hasTaggedChrome) {
        hasPotentialBrowserNav = true;
    } else if (!hasPotentialBrowserNav && typeof docRef.querySelectorAll === "function" && (nowProbeTs - (docRef._agyLastBrowserNavProbeTs || 0)) >= 1500) {
        docRef._agyLastBrowserNavProbeTs = nowProbeTs;
        const labeledBtns = docRef.querySelectorAll('button[aria-label], button[title], [role="button"][aria-label], [role="button"][title]');
        let navBtnHits = 0;
        for (let bi = 0; bi < labeledBtns.length; bi++) {
            const lbl = ((labeledBtns[bi].getAttribute("aria-label") || "") + " " + (labeledBtns[bi].getAttribute("title") || "")).trim();
            if (lbl && BROWSER_NAV_BTN_RE.test(lbl)) {
                navBtnHits++;
                if (navBtnHits >= 2) {
                    hasPotentialBrowserNav = true;
                    break;
                }
            }
        }
    }
    const rawInputs = hasPotentialBrowserNav
        ? docRef.querySelectorAll('input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]), [role="textbox"]')
        : [];
    for (let i = 0; i < rawInputs.length; i++) {
        const inp = rawInputs[i];
        if (typeof inp.closest === "function" && inp.closest(SKIP_SCOPE_SEL + ", " + POPUP_FILTER_SEL)) continue;
        if (Array.from(nextBars.keys()).some((b) => b.contains(inp))) continue;
        let cur = inp.parentElement;
        for (let d = 0; d < 5 && cur && cur.nodeType === 1; d++, cur = cur.parentElement) {
            if (isDisqualifiedBar(cur)) break;
            const box = isBrowserElementVisible(cur, docRef);
            if (!box) continue;
            if (box.r.height >= 24 && box.r.height <= 64 && hasNavBtn(cur) >= 2) {
                fallbackCandidates.push({ el: cur, box });
                break;
            }
        }
    }
    for (let i = 0; i < fallbackCandidates.length; i++) {
        const navEl = fallbackCandidates[i].el;
        if (isDisqualifiedBar(navEl)) continue;
        if (Array.from(nextBars.keys()).some((b) => b === navEl || b.contains(navEl) || navEl.contains(b))) continue;
        nextBars.set(navEl, "nav");
        holeBarsAll.push({ el: navEl, type: "nav", box: fallbackCandidates[i].box });
        const prevSib = navEl.previousElementSibling;
        if (prevSib && !isDisqualifiedBar(prevSib) && !nextBars.has(prevSib)) {
            const pBox = isBrowserElementVisible(prevSib, docRef);
            if (pBox && pBox.r.height >= 22 && pBox.r.height <= 56 && Math.abs(pBox.r.width - fallbackCandidates[i].box.r.width) <= 32) {
                nextBars.set(prevSib, "tabs");
                holeBarsAll.push({ el: prevSib, type: "tabs", box: pBox });
                if (navEl.parentElement && !isDisqualifiedBar(navEl.parentElement)) {
                    nextChromes.set(navEl.parentElement, "1");
                }
            }
        }
    }

    // Identify omnibox pill inside nav bars & tabs inside tabs bars
    for (const [barEl, barType] of nextBars.entries()) {
        const barBox = isBrowserElementVisible(barEl, docRef);
        const barW = barBox ? barBox.r.width : 0;
        if (barType === "nav") {
            let pillEl = null;
            const urlInputs = barEl.querySelectorAll('input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]), [role="textbox"], [role="combobox"], [data-testid*="omnibox"], [data-testid*="address-bar"], [data-testid*="url-bar"]');
            if (urlInputs && urlInputs.length > 0) {
                const targetInp = urlInputs[0];
                let bestClsPill = null;
                let bestGeoPill = null;
                let cur = targetInp;
                while (cur && cur !== barEl && cur.nodeType === 1) {
                    const cBox = isBrowserElementVisible(cur, docRef);
                    if (cBox && cBox.r.height >= 18 && cBox.r.height <= 48 && cBox.r.width >= Math.max(96, barW * 0.20) && (barW <= 0 || cBox.r.width < barW * 0.94)) {
                        const hasNavChild = hasNavBtn(cur) >= 2;
                        if (!hasNavChild) {
                            const cls = typeof cur.className === "string" ? cur.className : "";
                            const tid = typeof cur.getAttribute === "function" ? (cur.getAttribute("data-testid") || "") : "";
                            if (tid && /omnibox|address-bar|url-bar/i.test(tid)) {
                                bestClsPill = cur;
                                break;
                            }
                            if (cls && BROWSER_PILL_CLS_RE.test(cls) && !bestClsPill) {
                                bestClsPill = cur;
                            }
                            bestGeoPill = cur;
                        }
                    }
                    cur = cur.parentElement;
                }
                pillEl = bestClsPill || bestGeoPill || targetInp;
            } else {
                const urlCands = barEl.querySelectorAll('div, span, button, a, form');
                for (let ui = 0; ui < urlCands.length; ui++) {
                    const cand = urlCands[ui];
                    if (cand === barEl || hasNavBtn(cand) >= 1) continue;
                    const cBox = isBrowserElementVisible(cand, docRef);
                    if (!cBox || cBox.r.height < 20 || cBox.r.height > 48 || cBox.r.width < Math.max(110, barW * 0.25) || (barW > 0 && cBox.r.width >= barW * 0.94)) continue;
                    const txt = (cand.textContent || "").trim();
                    if (txt && txt.length <= 240 && BROWSER_URL_TEXT_RE.test(txt)) {
                        pillEl = cand;
                        if (typeof cand.className === "string" && BROWSER_PILL_CLS_RE.test(cand.className)) break;
                    }
                }
            }
            if (pillEl && pillEl !== barEl) {
                nextOmnibox.set(pillEl, "1");
            }
        } else if (barType === "tabs") {
            let cands = Array.from(barEl.querySelectorAll('[role="tab"], [data-testid*="browser-tab"]')).filter((t) => !nextOmnibox.has(t));
            if (cands.length === 0) {
                const rawBtns = barEl.querySelectorAll('button, [role="button"], a, div[tabindex]');
                for (let ti = 0; ti < rawBtns.length; ti++) {
                    const btn = rawBtns[ti];
                    if (btn === barEl || nextOmnibox.has(btn)) continue;
                    const bBox = isBrowserElementVisible(btn, docRef);
                    if (!bBox || bBox.r.height < 18 || bBox.r.height > 48 || bBox.r.width < 52 || bBox.r.width > 380) continue;
                    const label = ((btn.getAttribute("aria-label") || "") + " " + (btn.getAttribute("title") || "")).trim();
                    if (label && BROWSER_AUX_BTN_RE.test(label) && !btn.querySelector('span, div')) continue;
                    const txt = (btn.textContent || "").trim();
                    if (!txt || txt.length < 2) continue;
                    cands.push(btn);
                }
                cands = cands.filter((c) => !cands.some((other) => other !== c && other.contains(c)));
            }
            for (let ti = 0; ti < cands.length; ti++) {
                const tEl = cands[ti];
                let isActive = tEl.getAttribute("aria-selected") === "true" ||
                    tEl.hasAttribute("aria-current") ||
                    tEl.getAttribute("data-selected") === "true" ||
                    tEl.getAttribute("data-active") === "true" ||
                    tEl.getAttribute("data-state") === "active";
                if (!isActive && winRef && typeof winRef.getComputedStyle === "function") {
                    try {
                        const cs = winRef.getComputedStyle(tEl);
                        const rgb = cs ? parseCssColorRgba(cs.backgroundColor) : null;
                        if (rgb && rgb.a >= 0.04) isActive = true;
                    } catch {}
                }
                if (!isActive && cands.length === 1) isActive = true;
                nextTabs.set(tEl, isActive ? "active" : "inactive");
            }
        }
    }

    syncAttrSet(docRef, "[data-agy-browser-chrome]", "data-agy-browser-chrome", nextChromes);
    syncAttrSet(docRef, "[data-agy-browser-bar]", "data-agy-browser-bar", nextBars);
    syncAttrSet(docRef, "[data-agy-browser-omnibox]", "data-agy-browser-omnibox", nextOmnibox);
    const reduced = Boolean(docRef.documentElement?.getAttribute?.("data-agy-reduce-motion") === "1");
    let enteredTabs = 0;
    for (const [tEl] of nextTabs.entries()) {
        if (!tEl || typeof tEl.hasAttribute !== "function") continue;
        if (!tEl.hasAttribute("data-agy-btab-seen")) {
            tEl.setAttribute("data-agy-btab-seen", "1");
            if (!reduced && enteredTabs < 4 && typeof setTimeout === "function") {
                enteredTabs++;
                tEl.setAttribute("data-agy-btab-enter", "1");
                setTimeout(() => { try { tEl.removeAttribute("data-agy-btab-enter"); } catch {} }, 175);
            }
        }
    }
    syncAttrSet(docRef, "[data-agy-browser-tab]", "data-agy-browser-tab", nextTabs);
    return nextBars.size;
}

function syncBrowserUi(docRef = document) {
    const holeCount = syncBrowserHole(docRef);
    const chromeCount = syncBrowserChrome(docRef);
    return { holeCount, chromeCount };
}
