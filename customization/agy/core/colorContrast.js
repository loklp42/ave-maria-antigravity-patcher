// Pure UMD color contrast & WCAG/OKLab design tokens (CommonJS + window.__AgyContrast)
(function (root, factory) {
    var api = factory();
    if (typeof module !== "undefined" && module.exports) {
        module.exports = api;
    }
    if (root && typeof root === "object") {
        root.__AgyContrast = api;
    }
    if (typeof window !== "undefined" && window) {
        window.__AgyContrast = api;
    }
})(typeof globalThis !== "undefined" ? globalThis : (typeof window !== "undefined" ? window : this), function () {
    "use strict";


    function parseRgb(input, fallback = [18, 20, 25]) {
        let channels = [];
        if (Array.isArray(input)) {
            channels = input.slice(0, 3).map(Number);
        } else {
            const source = String(input || "");
            const hex = source.match(/#([0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{4}|[0-9a-f]{3})\b/i);
            if (hex) {
                const rawHex = hex[1];
                const value = (rawHex.length === 3 || rawHex.length === 4)
                    ? rawHex.slice(0, 3).split("").map((part) => part + part).join("")
                    : rawHex.slice(0, 6);
                channels = [0, 2, 4].map((offset) => parseInt(value.slice(offset, offset + 2), 16));
            } else {
                channels = (source.match(/-?\d*\.?\d+/g) || []).slice(0, 3).map(Number);
            }
        }
        if (channels.length < 3 || channels.some((value) => !Number.isFinite(value))) {
            return fallback.slice(0, 3);
        }
        return channels.map((value) => Math.max(0, Math.min(255, Math.round(value))));
    }

    function relativeLuminance(rgb) {
        const [r, g, b] = parseRgb(rgb).map((v) => v / 255);
        const toLinear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
        return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
    }

    function contrastRatio(a, b) {
        const la = typeof a === "number" ? a : relativeLuminance(a);
        const lb = typeof b === "number" ? b : relativeLuminance(b);
        return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
    }

    function blendRgbOver(fgInput, alpha, bgInput) {
        const fg = parseRgb(fgInput, [96, 165, 250]);
        const bg = parseRgb(bgInput, [14, 17, 24]);
        const a = Math.max(0, Math.min(1, Number(alpha) || 0));
        return [
            Math.round(fg[0] * a + bg[0] * (1 - a)),
            Math.round(fg[1] * a + bg[1] * (1 - a)),
            Math.round(fg[2] * a + bg[2] * (1 - a)),
        ];
    }

    function rgbToHex(rgb) {
        const [r, g, b] = parseRgb(rgb);
        return "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("");
    }

    function getAccessibleTextPalette(input) {
        const rgb = parseRgb(input, [18, 20, 25]);
        const cache = getAccessibleTextPalette._cache || (getAccessibleTextPalette._cache = new Map());
        const cacheKey = rgb[0] + "," + rgb[1] + "," + rgb[2];
        const hit = cache.get(cacheKey);
        if (hit) return hit;

        const backgroundLuminance = relativeLuminance(rgb);
        const contrast = (luminance) => contrastRatio(luminance, backgroundLuminance);
        const lightLuminance = 1;
        const darkLuminance = 0;
        const useLightInk = contrast(lightLuminance) >= contrast(darkLuminance);
        const primary = useLightInk ? "#ffffff" : "#000000";
        const maxContrast = Math.max(contrast(lightLuminance), contrast(darkLuminance));
        const secondaryTarget = Math.max(4.5, Math.min(7, maxContrast * 0.72));
        const subtleTarget = Math.max(3, Math.min(4.5, maxContrast * 0.6));

        const toHex = (value) => Math.round(Math.max(0, Math.min(1, value)) * 255).toString(16).padStart(2, "0");
        const grayForRatio = (target) => {
            const targetLuminance = useLightInk
                ? target * (backgroundLuminance + 0.05) - 0.05
                : (backgroundLuminance + 0.05) / target - 0.05;
            const linear = Math.max(0, Math.min(1, targetLuminance));
            const srgb = linear <= 0.0031308 ? 12.92 * linear : 1.055 * (linear ** (1 / 2.4)) - 0.055;
            const channel = toHex(srgb);
            return "#" + channel + channel + channel;
        };

        const result = {
            primary,
            secondary: grayForRatio(secondaryTarget),
            subtle: grayForRatio(subtleTarget),
            border: useLightInk ? "rgba(248,250,252,0.14)" : "rgba(17,24,39,0.16)",
            ringTrack: useLightInk ? "rgba(248,250,252,0.24)" : "rgba(17,24,39,0.22)",
        };
        if (cache.size >= 64) cache.clear();
        cache.set(cacheKey, result);
        return result;
    }

    function ensureReadableAccentOnSurface(accentInput, surfaceInput, minRatio = 4.5) {
        const acc = parseRgb(accentInput, [96, 165, 250]);
        const surf = parseRgb(surfaceInput, [14, 17, 24]);
        const cache = ensureReadableAccentOnSurface._cache || (ensureReadableAccentOnSurface._cache = new Map());
        const cacheKey = acc[0] + "," + acc[1] + "," + acc[2] + "|" + surf[0] + "," + surf[1] + "," + surf[2] + "|" + minRatio;
        const hit = cache.get(cacheKey);
        if (hit !== undefined) return hit;
        const store = (val) => {
            if (cache.size >= 256) cache.clear();
            cache.set(cacheKey, val);
            return val;
        };

        const surfLum = relativeLuminance(surf);
        if (contrastRatio(acc, surfLum) >= minRatio) return store(rgbToHex(acc));
        const target = surfLum < 0.45 ? [255, 255, 255] : [15, 23, 42];
        let lo = 0;
        let hi = 1;
        for (let step = 0; step < 10; step++) {
            const mid = (lo + hi) * 0.5;
            const mixed = [
                Math.round(acc[0] + (target[0] - acc[0]) * mid),
                Math.round(acc[1] + (target[1] - acc[1]) * mid),
                Math.round(acc[2] + (target[2] - acc[2]) * mid),
            ];
            if (contrastRatio(mixed, surfLum) >= minRatio) hi = mid;
            else lo = mid;
        }
        const finalRgb = [
            Math.round(acc[0] + (target[0] - acc[0]) * hi),
            Math.round(acc[1] + (target[1] - acc[1]) * hi),
            Math.round(acc[2] + (target[2] - acc[2]) * hi),
        ];
        return store(rgbToHex(finalRgb));
    }

    function normalizeAdaptiveAccent(input) {
        let [r, g, b] = parseRgb(input, [96, 165, 250]);
        const rawMax = Math.max(r, g, b);
        if (rawMax < 16) {
            return [148, 163, 184];
        }
        const maxC = rawMax;
        const minC = Math.min(r, g, b);
        const sat = (maxC - minC) / maxC;
        if (sat < 0.14) {
            return [148, 163, 184];
        }
        if (maxC < 175) {
            const k = 175 / maxC;
            r = Math.min(255, Math.round(r * k));
            g = Math.min(255, Math.round(g * k));
            b = Math.min(255, Math.round(b * k));
        }
        let lum = relativeLuminance([r, g, b]);
        if (lum < 0.16) {
            const lift = 0.24;
            r = Math.min(255, Math.round(r + (255 - r) * lift));
            g = Math.min(255, Math.round(g + (255 - g) * lift));
            b = Math.min(255, Math.round(b + (255 - b) * lift));
            lum = relativeLuminance([r, g, b]);
        }
        if (lum > 0.72) {
            const k = 0.84;
            r = Math.round(r * k);
            g = Math.round(g * k);
            b = Math.round(b * k);
        }
        return [r, g, b];
    }

    function getAdaptiveThemeTokens(tintInput, accentInput, tintAlpha = 0.24) {
        const tint = parseRgb(tintInput, [14, 17, 24]);
        const accent = parseRgb(accentInput, [96, 165, 250]);
        const surface = getAccessibleTextPalette(tint);
        const onSolidAccent = getAccessibleTextPalette(accent).primary;
        const tintedBg = blendRgbOver(accent, tintAlpha, tint);
        const onTintedAccent = getAccessibleTextPalette(tintedBg).primary;
        const accentText = ensureReadableAccentOnSurface(accent, tint, 4.8);
        return {
            surface,
            onSolidAccent,
            onTintedAccent,
            accentText,
        };
    }

    function getContrastBoost(wallpaperLuma, baseDim = 0) {
        const luma = Math.max(0, Math.min(255, Number(wallpaperLuma) || 0));
        const dim = Math.max(0, Math.min(0.92, Number(baseDim) || 0));
        if (luma <= 42) return 0;

        const pressure = (luma - 42) / (255 - 42);
        const maxExtra = Math.max(0, 0.90 - dim);
        const desiredLift = (0.04 + 0.34 * Math.pow(pressure, 0.85)) * Math.max(0.25, 1 - dim * 0.65);
        return Number(Math.min(maxExtra, Math.max(0, desiredLift)).toFixed(3));
    }

    function computeSurfaceLayers(panelAlpha = 0.68, highContrast = false) {
        const num = Number(panelAlpha);
        const p = Math.max(0, Math.min(1, Number.isFinite(num) ? num : 0.68));
        const lerp = (minVal, maxVal) => Number((minVal + (maxVal - minVal) * p).toFixed(3));
        if (highContrast) {
            return {
                panelAlpha: Number(p.toFixed(3)),
                baseAlpha: lerp(0.02, 0.78),
                sidebarAlpha: lerp(0.04, 0.965),
                cardAlpha: lerp(0.055, 0.98),
                composerAlpha: lerp(0.065, 0.99),
                editorAlpha: lerp(0.065, 0.995),
                modalAlpha: lerp(0.07, 1.0),
                hcScrimLift: 0.12,
            };
        }
        return {
            panelAlpha: Number(p.toFixed(3)),
            baseAlpha: lerp(0.00, 0.72),
            sidebarAlpha: lerp(0.02, 0.95),
            cardAlpha: lerp(0.04, 0.97),
            composerAlpha: lerp(0.05, 0.985),
            editorAlpha: lerp(0.05, 0.99),
            modalAlpha: lerp(0.06, 1.0),
            hcScrimLift: 0,
        };
    }

    function ensureReadableSyntaxColor(colorInput, surfaceInput, minRatio = 4.8) {
        const raw = String(colorInput || "").trim();
        if (!raw || raw === "inherit" || raw === "transparent" || raw === "currentColor") return null;
        if (!/^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(raw) && !/^rgba?\(/i.test(raw)) return null;

        const cache = ensureReadableSyntaxColor._cache || (ensureReadableSyntaxColor._cache = new Map());
        const cacheKey = raw + "|" + (Array.isArray(surfaceInput) ? surfaceInput.join(",") : String(surfaceInput || "")) + "|" + minRatio;
        if (cache.has(cacheKey)) {
            return cache.get(cacheKey);
        }
        const storeCache = (val) => {
            if (cache.size >= 512) cache.clear();
            cache.set(cacheKey, val);
            return val;
        };

        let alphaVal = 1;
        let alphaSuffix = "";
        const rgbaMatch = /^rgba?\(\s*(-?\d*\.?\d+)\s*[,\s]\s*(-?\d*\.?\d+)\s*[,\s]\s*(-?\d*\.?\d+)(?:\s*[,/]\s*(-?\d*\.?\d+%?))?\s*\)$/i.exec(raw);
        if (rgbaMatch && rgbaMatch[4] !== undefined) {
            const rawA = String(rgbaMatch[4]).trim();
            const aNum = rawA.endsWith("%") ? parseFloat(rawA) / 100 : parseFloat(rawA);
            if (!Number.isFinite(aNum) || aNum <= 0.05) return storeCache(null);
            if (aNum < 0.995) {
                alphaVal = Math.max(0.1, Math.min(1, Number(aNum.toFixed(3))));
                alphaSuffix = String(alphaVal);
            }
        } else if (/^#[0-9a-f]{4}$/i.test(raw) || /^#[0-9a-f]{8}$/i.test(raw)) {
            const hexBody = raw.slice(1);
            const alphaByte = hexBody.length === 4 ? parseInt(hexBody[3] + hexBody[3], 16) : parseInt(hexBody.slice(6, 8), 16);
            const aNum = alphaByte / 255;
            if (!Number.isFinite(aNum) || aNum <= 0.05) return storeCache(null);
            if (aNum < 0.995) {
                alphaVal = Math.max(0.1, Math.min(1, Number(aNum.toFixed(3))));
                alphaSuffix = String(alphaVal);
            }
        }

        const rgb = parseRgb(raw, [128, 128, 128]);
        const surf = parseRgb(surfaceInput, [12, 14, 20]);
        const surfLum = relativeLuminance(surf);
        const hasAlpha = alphaVal < 0.995;
        const effectiveRgb = hasAlpha ? blendRgbOver(rgb, alphaVal, surf) : rgb;
        if (contrastRatio(effectiveRgb, surfLum) >= minRatio) return storeCache(null);

        // Convert RGB to HSL so lightness moves toward readable ink while preserving hue & saturation
        let r = rgb[0] / 255;
        let g = rgb[1] / 255;
        let b = rgb[2] / 255;
        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);
        let h = 0;
        let s = 0;
        const origL = (max + min) / 2;
        if (max !== min) {
            const d = max - min;
            s = origL > 0.5 ? d / (2 - max - min) : d / (max + min);
            if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
            else if (max === g) h = (b - r) / d + 2;
            else h = (r - g) / d + 4;
            h /= 6;
        }
        const needDarker = surfLum >= 0.45;
        const boostedS = s > 0.08 ? Math.min(0.92, Math.max(s, needDarker ? 0.46 : 0.42)) : s;
        const hslToRgbArr = (hh, ss, ll) => {
            if (ss === 0) {
                const v = Math.round(ll * 255);
                return [v, v, v];
            }
            const hue2rgb = (p, q, t) => {
                let tt = t;
                if (tt < 0) tt += 1;
                if (tt > 1) tt -= 1;
                if (tt < 1 / 6) return p + (q - p) * 6 * tt;
                if (tt < 1 / 2) return q;
                if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
                return p;
            };
            const q = ll < 0.5 ? ll * (1 + ss) : ll + ss - ll * ss;
            const p = 2 * ll - q;
            return [
                Math.round(hue2rgb(p, q, hh + 1 / 3) * 255),
                Math.round(hue2rgb(p, q, hh) * 255),
                Math.round(hue2rgb(p, q, hh - 1 / 3) * 255),
            ];
        };

        let lo = needDarker ? 0.04 : origL;
        let hi = needDarker ? origL : 0.96;
        let best = needDarker ? [15, 23, 42] : [248, 250, 252];
        for (let step = 0; step < 12; step++) {
            const mid = (lo + hi) * 0.5;
            const cand = hslToRgbArr(h, boostedS, mid);
            const effCand = hasAlpha ? blendRgbOver(cand, alphaVal, surf) : cand;
            const ok = contrastRatio(effCand, surfLum) >= minRatio;
            if (needDarker) {
                if (ok) { best = cand; lo = mid; }
                else { hi = mid; }
            } else {
                if (ok) { best = cand; hi = mid; }
                else { lo = mid; }
            }
        }
        if (alphaSuffix) {
            return storeCache(`rgba(${best[0]}, ${best[1]}, ${best[2]}, ${alphaSuffix})`);
        }
        return storeCache(rgbToHex(best));
    }

    function computeEffectiveScrimOpacity(baseDim = 0.36, lumaBoost = 0, highContrast = false) {
        const dimNum = Number(baseDim);
        const dim = Math.max(0, Math.min(0.92, Number.isFinite(dimNum) ? dimNum : 0.36));
        const boostNum = Number(lumaBoost);
        const boost = Math.max(0, Math.min(0.92, Number.isFinite(boostNum) ? boostNum : 0));
        if (!highContrast) {
            return Number(Math.min(0.92, dim + boost).toFixed(3));
        }
        const hcLift = 0.12 * Math.max(0.25, 1 - dim);
        const extra = boost > 0 ? Math.max(boost, hcLift) + hcLift * 0.25 : hcLift;
        return Number(Math.min(0.90, dim + extra).toFixed(3));
    }

    function buildUiDesignTokens(opts = {}) {
        const effectiveMode = opts.effectiveMode === "light" ? "light" : "dark";
        const highContrast = opts.uiContrast === "high";
        const noBlur = Boolean(opts.reduceBackdropBlur);
        const fallbackTint = effectiveMode === "light" ? [250, 251, 254] : [12, 14, 20];
        const tintArr = parseRgb(opts.tintRgb, fallbackTint);
        const tintRgb = tintArr.join(", ");
        const isLightSurface = relativeLuminance(tintArr) >= 0.45;
        const fallbackAccent = isLightSurface ? [37, 99, 235] : [96, 165, 250];
        const accentArr = parseRgb(opts.accentRgb, fallbackAccent);
        const accentRgb = accentArr.join(", ");

        const layers = computeSurfaceLayers(opts.panelAlpha, highContrast);
        const g = layers.panelAlpha;
        const effAlpha = Math.min(1, g + (highContrast ? 0.04 * (1 - g) : 0));
        const scrimOpacity = computeEffectiveScrimOpacity(opts.dim, opts.lumaBoost, highContrast);
        const glassRgba = (r, gr, b, aMin, aMax) => "rgba(" + r + ", " + gr + ", " + b + ", " + (aMin + (aMax - aMin) * g).toFixed(3) + ")";

        let fg, fgSecondary, fgMuted, fgSubtle;
        const rawCustomHex = typeof opts.customTextHex === "string" ? opts.customTextHex.trim() : "";
        if (opts.useCustomText && /^#[0-9a-fA-F]{6}$/.test(rawCustomHex)) {
            const customFgRgb = parseRgb(rawCustomHex, isLightSurface ? [17, 24, 39] : [248, 250, 252]);
            const minFgRatio = highContrast ? 7.0 : 4.5;
            const minSecRatio = highContrast ? 6.0 : 4.5;
            const minMutRatio = highContrast ? 5.0 : 4.5;
            const minSubRatio = highContrast ? 4.5 : 3.2;

            fg = contrastRatio(customFgRgb, tintArr) >= minFgRatio
                ? rgbToHex(customFgRgb)
                : ensureReadableAccentOnSurface(customFgRgb, tintArr, minFgRatio);
            const safeFgRgb = parseRgb(fg, customFgRgb);
            fgSecondary = ensureReadableAccentOnSurface(blendRgbOver(safeFgRgb, highContrast ? 0.94 : 0.88, tintArr), tintArr, minSecRatio);
            fgMuted = ensureReadableAccentOnSurface(blendRgbOver(safeFgRgb, highContrast ? 0.84 : 0.76, tintArr), tintArr, minMutRatio);
            fgSubtle = ensureReadableAccentOnSurface(blendRgbOver(safeFgRgb, highContrast ? 0.72 : 0.62, tintArr), tintArr, minSubRatio);
        } else if (isLightSurface) {
            fg = highContrast ? "#000000" : "#111827";
            fgSecondary = highContrast ? "#0f172a" : "#1f2937";
            fgMuted = highContrast ? "#1e293b" : "#475569";
            fgSubtle = highContrast ? "#334155" : "#64748b";
        } else {
            fg = highContrast ? "#ffffff" : "#f8fafc";
            fgSecondary = highContrast ? "#f8fafc" : "#e2e8f0";
            fgMuted = highContrast ? "#e2e8f0" : "#b8c4d4";
            fgSubtle = highContrast ? "#cbd5e1" : "#8b9bb0";
        }

        const border = isLightSurface
            ? (highContrast ? "rgba(15, 23, 42, 0.46)" : "rgba(15, 23, 42, 0.16)")
            : (highContrast ? "rgba(255, 255, 255, 0.44)" : "rgba(255, 255, 255, 0.15)");
        const borderStrong = isLightSurface
            ? (highContrast ? "rgba(15, 23, 42, 0.72)" : "rgba(15, 23, 42, 0.28)")
            : (highContrast ? "rgba(255, 255, 255, 0.68)" : "rgba(255, 255, 255, 0.26)");
        const divider = isLightSurface
            ? (highContrast ? "rgba(15, 23, 42, 0.34)" : "rgba(15, 23, 42, 0.12)")
            : (highContrast ? "rgba(255, 255, 255, 0.32)" : "rgba(255, 255, 255, 0.11)");
        const hoverBg = isLightSurface
            ? (noBlur
                ? (highContrast ? "rgba(15, 23, 42, 0.10)" : "rgba(15, 23, 42, 0.055)")
                : (highContrast ? glassRgba(255, 255, 255, 0.14, 0.74) : glassRgba(255, 255, 255, 0.10, 0.54)))
            : (highContrast ? "rgba(255, 255, 255, 0.15)" : "rgba(255, 255, 255, 0.08)");
        const subtleBg = isLightSurface
            ? (noBlur
                ? (highContrast ? "rgba(226, 232, 240, 0.90)" : "rgba(241, 245, 249, 0.88)")
                : (highContrast ? glassRgba(241, 245, 249, 0.06, 0.72) : glassRgba(248, 250, 252, 0.04, 0.56)))
            : (highContrast ? glassRgba(255, 255, 255, 0.03, 0.12) : glassRgba(255, 255, 255, 0.02, 0.07));
        const subtleBgStrong = isLightSurface
            ? (noBlur
                ? (highContrast ? "rgba(203, 213, 225, 0.94)" : "rgba(226, 232, 240, 0.90)")
                : (highContrast ? glassRgba(226, 232, 240, 0.10, 0.86) : glassRgba(241, 245, 249, 0.07, 0.74)))
            : (highContrast ? glassRgba(255, 255, 255, 0.06, 0.25) : glassRgba(255, 255, 255, 0.04, 0.15));
        const ringTrack = isLightSurface
            ? (highContrast ? "rgba(15, 23, 42, 0.34)" : "rgba(17, 24, 39, 0.22)")
            : (highContrast ? "rgba(255, 255, 255, 0.36)" : "rgba(248, 250, 252, 0.24)");

        const scrimColor = isLightSurface
            ? ("rgba(" + tintRgb + ", 0.92)")
            : (opts.useCustomBg ? ("rgba(" + tintRgb + ", 0.88)") : "rgba(6, 8, 14, 0.88)");
        const scrollbarThumb = isLightSurface
            ? (highContrast ? "rgba(15, 23, 42, 0.36)" : "rgba(15, 23, 42, 0.20)")
            : (highContrast ? "rgba(255, 255, 255, 0.34)" : "rgba(255, 255, 255, 0.16)");
        const scrollbarThumbHover = isLightSurface
            ? (highContrast ? "rgba(15, 23, 42, 0.56)" : "rgba(15, 23, 42, 0.36)")
            : (highContrast ? "rgba(255, 255, 255, 0.52)" : "rgba(255, 255, 255, 0.30)");

        const shadowPanel = isLightSurface ? "0 16px 40px rgba(15, 23, 42, 0.14)" : "0 18px 46px rgba(0, 0, 0, 0.42)";
        const shadowCard = isLightSurface ? "0 8px 24px rgba(15, 23, 42, 0.09)" : "0 10px 30px rgba(0, 0, 0, 0.36)";
        const shadowCardFocus = isLightSurface ? "0 10px 28px rgba(15, 23, 42, 0.15)" : "0 12px 34px rgba(0, 0, 0, 0.44)";

        const backdropBg = isLightSurface
            ? (noBlur ? "rgba(241, 245, 249, 0.34)" : glassRgba(241, 245, 249, 0.02, 0.20))
            : (noBlur ? "rgba(4, 6, 10, 0.56)" : glassRgba(4, 6, 10, 0.05, 0.42));
        const backdropNoBlurBg = isLightSurface ? "rgba(241, 245, 249, 0.34)" : "rgba(4, 6, 10, 0.66)";
        const listBoxBg = isLightSurface
            ? (noBlur
                ? (highContrast ? "rgba(226, 232, 240, 0.88)" : "rgba(241, 245, 249, 0.86)")
                : (highContrast ? glassRgba(248, 250, 252, 0.04, 0.68) : glassRgba(255, 255, 255, 0.03, 0.50)))
            : (highContrast ? glassRgba(0, 0, 0, 0.05, 0.44) : glassRgba(0, 0, 0, 0.03, 0.32));
        const navBg = isLightSurface
            ? (noBlur
                ? (highContrast ? "rgba(241, 245, 249, 0.90)" : "rgba(248, 250, 252, 0.86)")
                : (highContrast ? glassRgba(248, 250, 252, 0.03, 0.56) : glassRgba(255, 255, 255, 0.02, 0.38)))
            : (highContrast ? glassRgba(255, 255, 255, 0.015, 0.05) : glassRgba(255, 255, 255, 0.01, 0.03));
        const cardBg = isLightSurface
            ? (noBlur
                ? (highContrast ? "rgba(241, 245, 249, 0.92)" : "rgba(248, 250, 252, 0.88)")
                : (highContrast ? glassRgba(255, 255, 255, 0.04, 0.66) : glassRgba(255, 255, 255, 0.025, 0.50)))
            : (highContrast ? glassRgba(255, 255, 255, 0.02, 0.075) : glassRgba(255, 255, 255, 0.015, 0.045));

        const tintedAlpha = highContrast ? 0.28 : 0.24;
        const baseAccentTokens = getAdaptiveThemeTokens(tintRgb, accentRgb, tintedAlpha);
        const onSolidAccent = baseAccentTokens.onSolidAccent;
        const onTintedAccent = baseAccentTokens.onTintedAccent;
        const accentText = ensureReadableAccentOnSurface(accentArr, tintArr, highContrast ? 7.0 : 4.8);
        const codeFg = ensureReadableAccentOnSurface(blendRgbOver(accentArr, 0.42, parseRgb(fg)), tintArr, highContrast ? 7.0 : 5.0);

        const panelBlurPx = noBlur
            ? 0
            : (Number.isFinite(Number(opts.panelBlurPx)) ? Math.max(0, Math.min(32, Math.round(Number(opts.panelBlurPx)))) : 20);
        const popoverAlpha = noBlur
            ? Number(Math.max(Math.min(1, layers.modalAlpha + 0.02), highContrast ? 0.97 : 0.94).toFixed(3))
            : Number(Math.min(1, layers.modalAlpha + 0.01 * (1 - layers.modalAlpha)).toFixed(3));
        const dialogAlpha = noBlur
            ? Number(Math.max(layers.modalAlpha, highContrast ? 0.96 : 0.92).toFixed(3))
            : layers.modalAlpha;
        const titlebarAlpha = noBlur
            ? Number(Math.max(dialogAlpha, highContrast ? 0.96 : 0.92).toFixed(3))
            : Number(((highContrast ? 0.22 : 0.16) + ((highContrast ? 0.995 : 0.99) - (highContrast ? 0.22 : 0.16)) * layers.panelAlpha).toFixed(3));
        const stickyAlpha = noBlur
            ? Number(Math.min(1, Math.max(popoverAlpha, dialogAlpha + 0.02)).toFixed(3))
            : Number(Math.min(1, dialogAlpha + 0.01 * (1 - dialogAlpha)).toFixed(3));
        const surfaceBase = "rgba(" + tintRgb + ", " + layers.baseAlpha.toFixed(3) + ")";
        const surfaceSidebar = "rgba(" + tintRgb + ", " + layers.sidebarAlpha.toFixed(3) + ")";
        const surfaceCard = "rgba(" + tintRgb + ", " + layers.cardAlpha.toFixed(3) + ")";
        const surfaceComposer = "rgba(" + tintRgb + ", " + layers.composerAlpha.toFixed(3) + ")";
        const surfaceEditor = "rgba(" + tintRgb + ", " + layers.editorAlpha.toFixed(3) + ")";
        const surfaceModal = "rgba(" + tintRgb + ", " + layers.modalAlpha.toFixed(3) + ")";
        const surfacePopover = "rgba(" + tintRgb + ", " + popoverAlpha.toFixed(3) + ")";
        const surfaceDialog = "rgba(" + tintRgb + ", " + dialogAlpha.toFixed(3) + ")";
        const surfaceTitlebar = "rgba(" + tintRgb + ", " + titlebarAlpha.toFixed(3) + ")";
        const surfaceSticky = "rgba(" + tintRgb + ", " + stickyAlpha.toFixed(3) + ")";

        const dangerFg = ensureReadableAccentOnSurface(isLightSurface ? [185, 28, 28] : [252, 165, 165], tintArr, highContrast ? 7.0 : 4.8);
        const warnFg = ensureReadableAccentOnSurface(isLightSurface ? [180, 83, 9] : [252, 211, 77], tintArr, highContrast ? 7.0 : 4.8);
        const okFg = ensureReadableAccentOnSurface(isLightSurface ? [21, 128, 61] : [134, 239, 172], tintArr, highContrast ? 7.0 : 4.8);

        const diffAddBg = isLightSurface ? (highContrast ? "rgba(22, 163, 74, 0.22)" : "rgba(22, 163, 74, 0.14)") : (highContrast ? "rgba(34, 197, 94, 0.24)" : "rgba(34, 197, 94, 0.16)");
        const diffAddWordBg = isLightSurface ? "rgba(22, 163, 74, 0.30)" : "rgba(34, 197, 94, 0.34)";
        const diffAddBorder = isLightSurface ? "#15803d" : (highContrast ? "#4ade80" : "rgba(74, 222, 128, 0.72)");
        const diffAddFg = okFg;
        const diffDelBg = isLightSurface ? (highContrast ? "rgba(220, 38, 38, 0.20)" : "rgba(220, 38, 38, 0.13)") : (highContrast ? "rgba(239, 68, 68, 0.24)" : "rgba(239, 68, 68, 0.16)");
        const diffDelWordBg = isLightSurface ? "rgba(220, 38, 38, 0.28)" : "rgba(239, 68, 68, 0.34)";
        const diffDelBorder = isLightSurface ? "#b91c1c" : (highContrast ? "#f87171" : "rgba(248, 113, 113, 0.72)");
        const diffDelFg = dangerFg;

        const sliderThumbBg = isLightSurface ? "#0f172a" : "#ffffff";
        const sliderThumbShadow = isLightSurface
            ? (highContrast ? "0 1px 4px rgba(15, 23, 42, 0.45)" : "0 1px 3px rgba(15, 23, 42, 0.30)")
            : "0 1px 4px rgba(0, 0, 0, 0.55)";

        const fsBg = rgbToHex(tintArr);
        const fsBgFilter = isLightSurface
            ? "blur(64px) brightness(1.06) saturate(1.15) opacity(0.30)"
            : "blur(64px) brightness(0.30) saturate(1.30)";
        const fsLyricsIdle = isLightSurface
            ? (highContrast ? "rgba(15, 23, 42, 0.56)" : "rgba(15, 23, 42, 0.38)")
            : (highContrast ? "rgba(255, 255, 255, 0.50)" : "rgba(255, 255, 255, 0.28)");
        const fsLyricsPast = isLightSurface
            ? (highContrast ? "rgba(15, 23, 42, 0.72)" : "rgba(15, 23, 42, 0.56)")
            : (highContrast ? "rgba(255, 255, 255, 0.68)" : "rgba(255, 255, 255, 0.46)");
        const fsLyricsActive = fg;

        return {
            effectiveMode,
            highContrast,
            noBlur,
            panelBlurPx,
            tintRgb,
            accentRgb,
            isLightSurface,
            layers,
            effAlpha,
            scrimOpacity,
            fg,
            fgSecondary,
            fgMuted,
            fgSubtle,
            border,
            borderStrong,
            divider,
            hoverBg,
            subtleBg,
            subtleBgStrong,
            ringTrack,
            scrimColor,
            scrollbarThumb,
            scrollbarThumbHover,
            shadowPanel,
            shadowCard,
            shadowCardFocus,
            backdropBg,
            backdropNoBlurBg,
            listBoxBg,
            navBg,
            cardBg,
            surfaceBase,
            surfaceSidebar,
            surfaceCard,
            surfaceComposer,
            surfaceEditor,
            surfaceModal,
            surfacePopover,
            surfaceDialog,
            surfaceTitlebar,
            surfaceSticky,
            onSolidAccent,
            onTintedAccent,
            accentText,
            codeFg,
            dangerFg,
            warnFg,
            okFg,
            diffAddBg,
            diffAddWordBg,
            diffAddBorder,
            diffAddFg,
            diffDelBg,
            diffDelWordBg,
            diffDelBorder,
            diffDelFg,
            sliderThumbBg,
            sliderThumbShadow,
            fsBg,
            fsBgFilter,
            fsLyricsIdle,
            fsLyricsPast,
            fsLyricsActive,
        };
    }

    const MAX_SHADER_CODE_BYTES = 32768;

    const SHADER_PRESETS = Object.freeze([
        Object.freeze({
            id: "liquid-chrome",
            nameRu: "Жидкий шёлк",
            nameEn: "Liquid Silk",
            descRu: "Плавные переливы света и ткани в цветах вашей темы",
            descEn: "Smooth studio silk waves flowing with your theme colors",
            previewGradient: "linear-gradient(135deg, #0d1321 0%, #274060 45%, #7ea8d8 82%, #1d2d44 100%)",
            code: `void mainImage(out vec4 fragColor, in vec2 fragCoord) {
    float sc = max(0.3, min(2.5, u_scale));
    vec2 uv = (fragCoord - 0.5 * u_resolution) / max(1.0, min(u_resolution.x, u_resolution.y));
    vec2 m = (u_mouse - 0.5) * 0.28;
    vec2 p = (uv + m) * (1.25 / sc);
    float t = u_time * 0.28;
    float w1 = sin(p.x * 1.45 + cos(p.y * 1.15 - t * 0.9) + t * 0.55);
    float w2 = cos(p.y * 1.35 + sin(p.x * 1.05 + t * 0.7) - t * 0.45);
    float fold = 0.5 + 0.5 * sin((w1 + w2) * 1.15 + u_audio_bass * 0.8);
    float sheen = pow(clamp(0.5 + 0.5 * cos(p.x * 2.1 - p.y * 1.6 + w1), 0.0, 1.0), 3.0);
    vec3 tintDark = mix(vec3(0.05, 0.06, 0.09), u_tint_rgb, 0.72);
    vec3 tintLight = mix(vec3(0.96, 0.97, 0.99), u_tint_rgb, 0.38);
    vec3 base = mix(tintDark, tintLight, step(0.5, u_is_light));
    vec3 acc = u_accent_rgb;
    vec3 accSoft = mix(acc, vec3(acc.g * 0.65 + 0.25, acc.b * 0.75 + 0.15, acc.r * 0.55 + 0.35), 0.42);
    float waveAmt = u_is_light > 0.5 ? 0.24 : 0.44;
    vec3 col = mix(base, acc, fold * waveAmt * (0.85 + u_audio_energy * 0.35));
    col = mix(col, accSoft, sheen * (u_is_light > 0.5 ? 0.16 : 0.30) * (1.0 + u_typing_pulse * 0.45 + u_agent_busy * 0.25));
    col += (u_is_light > 0.5 ? -0.02 : 0.04) * acc * u_ctx_ratio;
    fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`,
        }),
        Object.freeze({
            id: "aurora-mesh",
            nameRu: "Северное сияние",
            nameEn: "Aurora Mesh",
            descRu: "Большие цветные облака и плавный градиент без ряби",
            descEn: "Soft multi-color ambient mesh glowing smoothly behind panels",
            previewGradient: "linear-gradient(135deg, #0b1424 0%, #1d4ed8 38%, #0d9488 72%, #7c3aed 100%)",
            code: `void mainImage(out vec4 fragColor, in vec2 fragCoord) {
    float sc = max(0.3, min(2.5, u_scale));
    vec2 res = max(vec2(1.0), u_resolution);
    vec2 uv = (fragCoord / res - 0.5) / max(0.45, sc * 0.85) + 0.5;
    float t = u_time * 0.26;
    vec2 m = (u_mouse - 0.5) * 0.18;
    vec2 c1 = vec2(0.28 + 0.18 * sin(t * 0.9), 0.32 + 0.16 * cos(t * 0.7)) + m;
    vec2 c2 = vec2(0.74 + 0.16 * cos(t * 0.8), 0.68 + 0.18 * sin(t * 0.65)) - m * 0.7;
    vec2 c3 = vec2(0.52 + 0.22 * sin(t * 0.5 + 1.4), 0.24 + 0.14 * sin(t * 0.95));
    float d1 = exp(-dot(uv - c1, uv - c1) * (2.6 - u_audio_bass * 0.65));
    float d2 = exp(-dot(uv - c2, uv - c2) * (2.9 - u_audio_energy * 0.55));
    float d3 = exp(-dot(uv - c3, uv - c3) * 3.4);
    vec3 colDark = mix(vec3(0.04, 0.05, 0.08), u_tint_rgb, 0.78);
    vec3 colLight = mix(vec3(0.97, 0.98, 1.0), u_tint_rgb, 0.35);
    vec3 col = mix(colDark, colLight, step(0.5, u_is_light));
    vec3 lobe2 = vec3(u_accent_rgb.b * 0.75 + 0.15, u_accent_rgb.r * 0.55 + 0.25, u_accent_rgb.g * 0.85 + 0.1);
    vec3 lobe3 = vec3(u_accent_rgb.g * 0.5 + 0.35, u_accent_rgb.b * 0.8 + 0.15, u_accent_rgb.r * 0.6 + 0.3);
    float s = u_is_light > 0.5 ? 0.28 : 0.56;
    col = mix(col, u_accent_rgb, clamp(d1 * s * (1.0 + u_typing_pulse * 0.35), 0.0, 0.72));
    col = mix(col, lobe2, clamp(d2 * s * 0.82 * (1.0 + u_agent_busy * 0.3), 0.0, 0.65));
    col = mix(col, lobe3, clamp(d3 * s * 0.65 * (1.0 + u_ctx_ratio * 0.25), 0.0, 0.55));
    fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`,
        }),
        Object.freeze({
            id: "cyber-grid",
            nameRu: "Закат на горизонте",
            nameEn: "Synth Horizon",
            descRu: "Тёплое свечение горизонта и мягкие атмосферные волны",
            descEn: "Smooth horizon glow with calm atmospheric twilight waves",
            previewGradient: "linear-gradient(180deg, #0d1220 0%, #2b1d42 52%, #6366f1 100%)",
            code: `void mainImage(out vec4 fragColor, in vec2 fragCoord) {
    float sc = max(0.3, min(2.5, u_scale));
    vec2 res = max(vec2(1.0), u_resolution);
    vec2 uv = (fragCoord - 0.5 * res) / max(1.0, min(res.x, res.y));
    vec2 m = (u_mouse - 0.5) * 0.16;
    float t = u_time * 0.32;
    float hy = -0.08 + m.y * 0.28;
    vec3 bgDark = mix(vec3(0.04, 0.05, 0.08), u_tint_rgb, 0.74);
    vec3 bgLight = mix(vec3(0.96, 0.97, 0.99), u_tint_rgb, 0.35);
    vec3 base = mix(bgDark, bgLight, step(0.5, u_is_light));
    float sunDist = length((uv - vec2(m.x * 0.6, hy + 0.14)) / max(0.55, sc * 0.85));
    float sunGlow = exp(-sunDist * sunDist * 2.4) * (u_is_light > 0.5 ? 0.30 : 0.52);
    float bandY = (uv.y - hy) / max(0.5, sc * 0.75);
    float w = sin(uv.x * (2.6 / sc) + t) * 0.045 + cos(uv.x * (1.7 / sc) - t * 0.7) * 0.03;
    float mist = smoothstep(0.35, -0.35, bandY + w);
    float horizonRim = exp(-abs(bandY + w) * (5.5 - u_audio_bass * 1.4));
    vec3 warmAccent = mix(u_accent_rgb, vec3(0.96, 0.56, 0.78), 0.32);
    vec3 col = mix(base, mix(base, u_accent_rgb, u_is_light > 0.5 ? 0.16 : 0.28), mist);
    col = mix(col, warmAccent, clamp(sunGlow * (1.0 + u_audio_energy * 0.35), 0.0, 0.65));
    col += u_accent_rgb * horizonRim * (u_is_light > 0.5 ? 0.16 : 0.34) * (1.0 + u_typing_pulse * 0.4 + u_agent_busy * 0.2);
    fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`,
        }),
        Object.freeze({
            id: "bioluminescent-waves",
            nameRu: "Океанские волны",
            nameEn: "Ocean Waves",
            descRu: "Глубокие плавные волны с откликом на музыку и ввод",
            descEn: "Calm luminous wave ribbons pulsing smoothly with audio & typing",
            previewGradient: "linear-gradient(135deg, #061826 0%, #0e4f73 50%, #38bdf8 100%)",
            code: `void mainImage(out vec4 fragColor, in vec2 fragCoord) {
    float sc = max(0.3, min(2.5, u_scale));
    vec2 res = max(vec2(1.0), u_resolution);
    vec2 uv = (fragCoord - 0.5 * res) / max(1.0, min(res.x, res.y));
    vec2 m = (u_mouse - 0.5) * 0.22;
    float t = u_time * 0.34;
    vec3 bgDark = mix(vec3(0.03, 0.06, 0.09), u_tint_rgb, 0.68);
    vec3 bgLight = mix(vec3(0.95, 0.98, 0.99), u_tint_rgb, 0.32);
    vec3 col = mix(bgDark, bgLight, step(0.5, u_is_light));
    vec3 glowCol = mix(u_accent_rgb, vec3(0.18, 0.85, 0.82), 0.38);
    float energy = 0.42 + u_audio_energy * 0.38 + u_typing_pulse * 0.3 + u_agent_busy * 0.2;
    for (int i = 0; i < 3; i++) {
        float fi = float(i);
        float curve = sin(uv.x * ((1.5 + fi * 0.45) / sc) + t * (0.7 + fi * 0.16) + m.x * 1.6 + fi * 1.7) * (0.14 + u_audio_bass * 0.07);
        float d = (uv.y - curve - (fi - 1.0) * 0.22 + m.y * 0.5) / max(0.55, sc * 0.8);
        float ribbon = exp(-d * d * (7.5 - u_audio_bass * 1.8));
        float str = (u_is_light > 0.5 ? 0.22 : 0.46) * (1.0 - fi * 0.18) * energy;
        col = mix(col, glowCol, clamp(ribbon * str, 0.0, 0.68));
    }
    fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`,
        }),
        Object.freeze({
            id: "obsidian-flow",
            nameRu: "Спокойный шёлк",
            nameEn: "Studio Satin",
            descRu: "Мягкий минималистичный фон, не отвлекает от текста и кода",
            descEn: "Minimal matte gradient folds designed for effortless code readability",
            previewGradient: "linear-gradient(135deg, #0b0d13 0%, #1d2230 55%, #3b4459 100%)",
            code: `void mainImage(out vec4 fragColor, in vec2 fragCoord) {
    float sc = max(0.3, min(2.5, u_scale));
    vec2 res = max(vec2(1.0), u_resolution);
    vec2 uv = (fragCoord - 0.5 * res) / max(1.0, min(res.x, res.y));
    vec2 m = (u_mouse - 0.5) * 0.20;
    float t = u_time * 0.22;
    vec2 p = (uv + m) * (1.0 / sc);
    float diag = sin((p.x * 1.3 + p.y * 0.9) + t * 0.6) * cos((p.x * 0.8 - p.y * 1.2) - t * 0.45);
    float fold = smoothstep(-0.6, 0.85, diag);
    float rim = exp(-abs(diag - 0.15) * 5.0);
    vec3 baseDark = mix(vec3(0.04, 0.045, 0.06), u_tint_rgb, 0.78);
    vec3 baseLight = mix(vec3(0.95, 0.96, 0.98), u_tint_rgb, 0.42);
    vec3 base = mix(baseDark, baseLight, step(0.5, u_is_light));
    vec3 foldCol = mix(base, u_accent_rgb, u_is_light > 0.5 ? 0.10 : 0.22);
    vec3 col = mix(base, foldCol, fold);
    float rimAmt = (u_is_light > 0.5 ? 0.08 : 0.18) + u_audio_bass * 0.14 + u_typing_pulse * 0.14;
    col = mix(col, u_accent_rgb, clamp(rim * rimAmt, 0.0, 0.36));
    fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`,
        }),
        Object.freeze({
            id: "starlight-drift",
            nameRu: "Мягкий космос",
            nameEn: "Nebula Bokeh",
            descRu: "Туманность и мягкие огни с глубиной в светлой и тёмной теме",
            descEn: "Atmospheric nebula glow and soft out-of-focus light particles",
            previewGradient: "linear-gradient(135deg, #060914 0%, #1a1840 50%, #6366f1 100%)",
            code: `float agyHash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
    float sc = max(0.3, min(2.5, u_scale));
    vec2 res = max(vec2(1.0), u_resolution);
    vec2 uv = (fragCoord - 0.5 * res) / max(1.0, min(res.x, res.y));
    vec2 m = (u_mouse - 0.5) * 0.22;
    float t = u_time * 0.18;
    vec3 bgDark = mix(vec3(0.03, 0.035, 0.07), u_tint_rgb, 0.72);
    vec3 bgLight = mix(vec3(0.95, 0.96, 0.99), u_tint_rgb, 0.35);
    vec3 bg = mix(bgDark, bgLight, step(0.5, u_is_light));
    float nebWave = 0.5 + 0.5 * sin(uv.x * (1.7 / sc) + t + cos(uv.y * (1.9 / sc) - t * 0.7));
    vec3 col = mix(bg, u_accent_rgb, nebWave * (u_is_light > 0.5 ? 0.13 : 0.24) * (1.0 + u_ctx_ratio * 0.3));
    float bokeh = 0.0;
    for (int lyr = 0; lyr < 2; lyr++) {
        float fl = float(lyr) + 1.0;
        vec2 stUv = (uv / sc) * (2.6 + fl * 1.9) + vec2(t * fl * 0.22, -t * fl * 0.12) + m * fl * 0.6;
        vec2 gv = fract(stUv) - 0.5;
        vec2 id = floor(stUv);
        float rnd = agyHash21(id + fl * 19.3);
        if (rnd > 0.32) {
            vec2 ofs = vec2(rnd - 0.5, fract(rnd * 27.9) - 0.5) * 0.55;
            float d = length(gv - ofs);
            float rad = (0.09 + 0.08 * fract(rnd * 53.7)) * (1.0 + u_audio_bass * 0.35);
            float tw = 0.55 + 0.45 * sin(u_time * (1.2 + rnd * 1.6) + rnd * 12.0);
            float glow = exp(-d * d / max(0.001, rad * rad * 0.45)) * tw;
            bokeh += glow * (0.42 / fl);
        }
    }
    vec3 lightCol = mix(u_accent_rgb, u_is_light > 0.5 ? vec3(0.95, 0.68, 0.45) : vec3(0.95, 0.97, 1.0), 0.38);
    col = mix(col, lightCol, clamp(bokeh * (u_is_light > 0.5 ? 0.32 : 0.58) * (1.0 + u_typing_pulse * 0.35), 0.0, 0.75));
    fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`,
        }),
    ]);

    const SHADER_PRESET_IDS = Object.freeze(SHADER_PRESETS.map((p) => p.id));

    function getShaderPresetById(id) {
        const clean = String(id || "").trim();
        for (let i = 0; i < SHADER_PRESETS.length; i++) {
            if (SHADER_PRESETS[i].id === clean) return SHADER_PRESETS[i];
        }
        return SHADER_PRESETS[0];
    }

    const SHADER_HEADER_LINES = [
        "#version 300 es",
        "precision highp float;",
        "uniform float u_time;",
        "uniform vec2 u_resolution;",
        "uniform vec2 u_mouse;",
        "uniform vec3 u_tint_rgb;",
        "uniform vec3 u_accent_rgb;",
        "uniform float u_is_light;",
        "uniform float u_typing_pulse;",
        "uniform float u_ctx_ratio;",
        "uniform float u_agent_busy;",
        "uniform float u_audio_bass;",
        "uniform float u_audio_energy;",
        "uniform float u_scale;",
        "#define iTime u_time",
        "#define iResolution vec3(u_resolution, 1.0)",
        "#define iMouse vec4(u_mouse * u_resolution, 0.0, 0.0)",
        "out vec4 _agyFragOut;",
    ];
    const SHADER_HEADER_LINE_COUNT = SHADER_HEADER_LINES.length;

    function wrapShadertoyFragment(userCode) {
        const raw = typeof userCode === "string" ? userCode : "";
        if (!raw.trim()) {
            return { ok: false, error: "Empty GLSL shader code", line: 1 };
        }
        if (raw.indexOf("\0") !== -1) {
            return { ok: false, error: "Null byte is not allowed in shader code", line: 1 };
        }
        let byteLen = raw.length;
        try {
            if (typeof TextEncoder !== "undefined") {
                byteLen = new TextEncoder().encode(raw).length;
            } else if (typeof Buffer !== "undefined") {
                byteLen = Buffer.byteLength(raw, "utf8");
            }
        } catch {}
        if (byteLen > MAX_SHADER_CODE_BYTES) {
            return { ok: false, error: "Shader code exceeds 32768 bytes limit", line: 1 };
        }
        const source =
            SHADER_HEADER_LINES.join("\n") +
            "\n" +
            raw +
            "\nvoid main() {\n    vec4 fc = vec4(0.0);\n    mainImage(fc, gl_FragCoord.xy);\n    _agyFragOut = vec4(clamp(fc.rgb, 0.0, 1.0), 1.0);\n}\n";
        return { ok: true, source, headerLines: SHADER_HEADER_LINE_COUNT };
    }

    function parseGlslErrorLine(logText, headerLines) {
        const txt = String(logText || "");
        const m = txt.match(/ERROR:\s*\d+:(\d+)/i) || txt.match(/(\d+):(\d+)\s*:/);
        if (!m) return 1;
        const rawLine = Number(m[m.length - 1]);
        if (!Number.isFinite(rawLine)) return 1;
        return Math.max(1, rawLine - (Number(headerLines) || 0));
    }

    function createWebglShaderEngine(canvas, opts) {
        const cfg = opts || {};
        if (!canvas || typeof canvas.getContext !== "function") {
            return {
                supported: false,
                compile: () => ({ ok: false, error: "WebGL2 canvas unavailable", line: 1 }),
                setActive: () => {},
                setUniformState: () => {},
                renderFrame: () => {},
                dispose: () => {},
            };
        }

        let gl = null;
        let program = null;
        let vbo = null;
        let uniforms = {};
        let rafId = 0;
        let active = false;
        let contextLost = false;
        let lastTickMs = 0;
        let lastCode = "";
        let lastCompiledOk = false;
        let pausedElapsedSec = 0;
        let cachedCssW = Number(canvas.clientWidth) || Number(canvas.width) || 960;
        let cachedCssH = Number(canvas.clientHeight) || Number(canvas.height) || 540;
        let dirtySize = true;
        let resizeObs = null;

        function measureCanvasBox() {
            const cw = Number(canvas.clientWidth) || (typeof window !== "undefined" ? Number(window.innerWidth) : 0) || cachedCssW || 960;
            const ch = Number(canvas.clientHeight) || (typeof window !== "undefined" ? Number(window.innerHeight) : 0) || cachedCssH || 540;
            if (cw > 1 && ch > 1 && (cw !== cachedCssW || ch !== cachedCssH)) {
                cachedCssW = cw;
                cachedCssH = ch;
                dirtySize = true;
            }
        }
        const onWindowResize = () => { dirtySize = true; measureCanvasBox(); };
        if (typeof ResizeObserver === "function") {
            try {
                resizeObs = new ResizeObserver((entries) => {
                    const rect = entries && entries[0] && entries[0].contentRect;
                    if (rect && rect.width > 1 && rect.height > 1) {
                        cachedCssW = rect.width;
                        cachedCssH = rect.height;
                        dirtySize = true;
                    }
                });
                resizeObs.observe(canvas);
            } catch {
                resizeObs = null;
            }
        }
        if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
            window.addEventListener("resize", onWindowResize, { passive: true });
        }

        const uState = {
            speed: 1.0,
            scale: 1.0,
            reactivity: 0.75,
            mouseX: 0.5,
            mouseY: 0.5,
            tintRgb: [16 / 255, 18 / 255, 24 / 255],
            accentRgb: [96 / 255, 165 / 255, 250 / 255],
            isLight: 0,
            typingPulse: 0,
            ctxRatio: 0,
            agentBusy: 0,
            audioBass: 0,
            audioEnergy: 0,
        };

        const VS_SRC = "#version 300 es\nin vec2 a_pos;\nvoid main(){gl_Position=vec4(a_pos,0.0,1.0);}\n";

        function ensureContext() {
            if (contextLost) return null;
            if (gl) return gl;
            try {
                gl = canvas.getContext("webgl2", {
                    alpha: false,
                    antialias: false,
                    depth: false,
                    stencil: false,
                    preserveDrawingBuffer: false,
                    powerPreference: "low-power",
                });
            } catch {
                gl = null;
            }
            if (!gl) return null;
            try {
                vbo = gl.createBuffer();
                gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
                gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
            } catch {}
            return gl;
        }

        function cacheUniforms(ctx, prog) {
            return {
                a_pos: ctx.getAttribLocation(prog, "a_pos"),
                u_time: ctx.getUniformLocation(prog, "u_time"),
                u_resolution: ctx.getUniformLocation(prog, "u_resolution"),
                u_mouse: ctx.getUniformLocation(prog, "u_mouse"),
                u_tint_rgb: ctx.getUniformLocation(prog, "u_tint_rgb"),
                u_accent_rgb: ctx.getUniformLocation(prog, "u_accent_rgb"),
                u_is_light: ctx.getUniformLocation(prog, "u_is_light"),
                u_typing_pulse: ctx.getUniformLocation(prog, "u_typing_pulse"),
                u_ctx_ratio: ctx.getUniformLocation(prog, "u_ctx_ratio"),
                u_agent_busy: ctx.getUniformLocation(prog, "u_agent_busy"),
                u_audio_bass: ctx.getUniformLocation(prog, "u_audio_bass"),
                u_audio_energy: ctx.getUniformLocation(prog, "u_audio_energy"),
                u_scale: ctx.getUniformLocation(prog, "u_scale"),
            };
        }

        function compile(userCode) {
            const wrapped = wrapShadertoyFragment(userCode);
            if (!wrapped.ok) return wrapped;
            const ctx = ensureContext();
            if (!ctx) return { ok: false, error: "WebGL2 context unavailable", line: 1 };

            const vs = ctx.createShader(ctx.VERTEX_SHADER);
            const fs = ctx.createShader(ctx.FRAGMENT_SHADER);
            if (!vs || !fs) {
                if (vs) ctx.deleteShader(vs);
                if (fs) ctx.deleteShader(fs);
                return { ok: false, error: "Shader allocation failed", line: 1 };
            }
            ctx.shaderSource(vs, VS_SRC);
            ctx.compileShader(vs);
            ctx.shaderSource(fs, wrapped.source);
            ctx.compileShader(fs);
            if (!ctx.getShaderParameter(fs, ctx.COMPILE_STATUS)) {
                const log = String(ctx.getShaderInfoLog(fs) || "GLSL compile error");
                const line = parseGlslErrorLine(log, wrapped.headerLines);
                ctx.deleteShader(vs);
                ctx.deleteShader(fs);
                return { ok: false, error: log.trim(), line };
            }
            const nextProg = ctx.createProgram();
            if (!nextProg) {
                ctx.deleteShader(vs);
                ctx.deleteShader(fs);
                return { ok: false, error: "Program allocation failed", line: 1 };
            }
            ctx.attachShader(nextProg, vs);
            ctx.attachShader(nextProg, fs);
            ctx.linkProgram(nextProg);
            ctx.deleteShader(vs);
            ctx.deleteShader(fs);
            if (!ctx.getProgramParameter(nextProg, ctx.LINK_STATUS)) {
                const log = String(ctx.getProgramInfoLog(nextProg) || "Program link error");
                ctx.deleteProgram(nextProg);
                return { ok: false, error: log.trim(), line: parseGlslErrorLine(log, wrapped.headerLines) };
            }
            const prevProg = program;
            program = nextProg;
            uniforms = cacheUniforms(ctx, program);
            lastCode = userCode;
            lastCompiledOk = true;
            if (prevProg && prevProg !== program) {
                try { ctx.deleteProgram(prevProg); } catch {}
            }
            if (active && !rafId) scheduleTick();
            return { ok: true, error: "", line: 0 };
        }

        function syncCanvasSize() {
            if (!dirtySize) return;
            dirtySize = false;
            const cssW = Math.max(1, cachedCssW || 960);
            const cssH = Math.max(1, cachedCssH || 540);
            // Smooth ambient shaders scale cleanly via CSS bilinear filtering at <= 1280px longest edge (saves ~4-6x GPU fill-rate)
            const maxDim = Math.max(cssW, cssH);
            const renderScale = maxDim > 1280 ? (1280 / maxDim) : 1.0;
            const targetW = Math.max(320, Math.min(1280, Math.round(cssW * renderScale)));
            const targetH = Math.max(180, Math.min(960, Math.round(cssH * renderScale)));
            if (canvas.width !== targetW) canvas.width = targetW;
            if (canvas.height !== targetH) canvas.height = targetH;
        }

        function renderFrame(nowMs) {
            if (!active || contextLost || !gl || !program) return;
            syncCanvasSize();
            const now = Number.isFinite(nowMs) ? nowMs : ((typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now());
            const speedVal = Math.max(0.1, Math.min(3.0, Number(uState.speed) || 1));
            if (lastTickMs > 0) {
                const dtSec = Math.max(0, Math.min(0.1, (now - lastTickMs) * 0.001));
                pausedElapsedSec += dtSec * speedVal;
            }
            lastTickMs = now;
            const elapsed = pausedElapsedSec;
            const react = Math.max(0, Math.min(1, Number(uState.reactivity)));
            const scaleVal = Math.max(0.3, Math.min(3.0, Number(uState.scale) || 1));
            gl.viewport(0, 0, canvas.width || 1, canvas.height || 1);
            gl.useProgram(program);
            if (vbo && uniforms.a_pos >= 0) {
                gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
                gl.enableVertexAttribArray(uniforms.a_pos);
                gl.vertexAttribPointer(uniforms.a_pos, 2, gl.FLOAT, false, 0, 0);
            }
            if (uniforms.u_time) gl.uniform1f(uniforms.u_time, elapsed);
            if (uniforms.u_resolution) gl.uniform2f(uniforms.u_resolution, canvas.width || 1, canvas.height || 1);
            if (uniforms.u_mouse) gl.uniform2f(uniforms.u_mouse, uState.mouseX, uState.mouseY);
            if (uniforms.u_tint_rgb) gl.uniform3f(uniforms.u_tint_rgb, uState.tintRgb[0], uState.tintRgb[1], uState.tintRgb[2]);
            if (uniforms.u_accent_rgb) gl.uniform3f(uniforms.u_accent_rgb, uState.accentRgb[0], uState.accentRgb[1], uState.accentRgb[2]);
            if (uniforms.u_is_light) gl.uniform1f(uniforms.u_is_light, uState.isLight ? 1 : 0);
            if (uniforms.u_typing_pulse) gl.uniform1f(uniforms.u_typing_pulse, uState.typingPulse * react);
            if (uniforms.u_ctx_ratio) gl.uniform1f(uniforms.u_ctx_ratio, uState.ctxRatio * react);
            if (uniforms.u_agent_busy) gl.uniform1f(uniforms.u_agent_busy, uState.agentBusy * react);
            if (uniforms.u_audio_bass) gl.uniform1f(uniforms.u_audio_bass, uState.audioBass * react);
            if (uniforms.u_audio_energy) gl.uniform1f(uniforms.u_audio_energy, uState.audioEnergy * react);
            if (uniforms.u_scale) gl.uniform1f(uniforms.u_scale, scaleVal);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }

        let lastDrawMs = 0;
        function isDocHidden() {
            return typeof document !== "undefined" && Boolean(document.hidden || document.visibilityState === "hidden");
        }
        function tick(nowMs) {
            rafId = 0;
            if (!active || contextLost || isDocHidden()) return;
            const now = Number.isFinite(nowMs) ? nowMs : ((typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now());
            // Cap live shader loop cleanly at ~60fps so high-refresh displays don't waste 2-4x GPU fill-rate
            if (!lastDrawMs || (now - lastDrawMs) >= 13.5) {
                lastDrawMs = now;
                renderFrame(now);
            }
            scheduleTick();
        }

        function scheduleTick() {
            if (rafId || !active || contextLost || isDocHidden()) return;
            if (typeof requestAnimationFrame === "function") {
                rafId = requestAnimationFrame(tick);
            }
        }

        function stopRaf() {
            if (rafId && typeof cancelAnimationFrame === "function") {
                cancelAnimationFrame(rafId);
            }
            rafId = 0;
            lastTickMs = 0;
            lastDrawMs = 0;
        }

        function setActive(on) {
            const next = Boolean(on) && !isDocHidden();
            if (active === next) {
                if (active && !rafId && program && !contextLost) scheduleTick();
                return;
            }
            active = next;
            if (!active) {
                stopRaf();
                return;
            }
            lastTickMs = 0;
            measureCanvasBox();
            dirtySize = true;
            if (!program && lastCode) compile(lastCode);
            if (program && !contextLost) scheduleTick();
        }

        function setUniformState(partial) {
            if (!partial || typeof partial !== "object") return;
            if (Number.isFinite(Number(partial.speed))) uState.speed = Number(partial.speed);
            if (Number.isFinite(Number(partial.scale))) uState.scale = Number(partial.scale);
            if (Number.isFinite(Number(partial.reactivity))) uState.reactivity = Number(partial.reactivity);
            if (Number.isFinite(Number(partial.mouseX))) uState.mouseX = Math.max(0, Math.min(1, Number(partial.mouseX)));
            if (Number.isFinite(Number(partial.mouseY))) uState.mouseY = Math.max(0, Math.min(1, Number(partial.mouseY)));
            if (Array.isArray(partial.tintRgb) && partial.tintRgb.length >= 3) {
                uState.tintRgb = partial.tintRgb.slice(0, 3).map((v) => (Number(v) > 1 ? Number(v) / 255 : Number(v) || 0));
            }
            if (Array.isArray(partial.accentRgb) && partial.accentRgb.length >= 3) {
                uState.accentRgb = partial.accentRgb.slice(0, 3).map((v) => (Number(v) > 1 ? Number(v) / 255 : Number(v) || 0));
            }
            if (partial.isLight !== undefined) uState.isLight = partial.isLight ? 1 : 0;
            if (Number.isFinite(Number(partial.typingPulse))) uState.typingPulse = Math.max(0, Math.min(1, Number(partial.typingPulse)));
            if (Number.isFinite(Number(partial.ctxRatio))) uState.ctxRatio = Math.max(0, Math.min(1, Number(partial.ctxRatio)));
            if (Number.isFinite(Number(partial.agentBusy))) uState.agentBusy = Math.max(0, Math.min(1, Number(partial.agentBusy)));
            if (Number.isFinite(Number(partial.audioBass))) uState.audioBass = Math.max(0, Math.min(1, Number(partial.audioBass)));
            if (Number.isFinite(Number(partial.audioEnergy))) uState.audioEnergy = Math.max(0, Math.min(1, Number(partial.audioEnergy)));
        }

        const onContextLost = (e) => {
            if (e && typeof e.preventDefault === "function") e.preventDefault();
            contextLost = true;
            stopRaf();
            program = null;
            vbo = null;
            if (typeof cfg.onContextLost === "function") cfg.onContextLost();
        };

        const onContextRestored = () => {
            contextLost = false;
            gl = null;
            if (lastCode) compile(lastCode);
            if (active && program) scheduleTick();
            if (typeof cfg.onContextRestored === "function") cfg.onContextRestored();
        };

        if (typeof canvas.addEventListener === "function") {
            canvas.addEventListener("webglcontextlost", onContextLost, false);
            canvas.addEventListener("webglcontextrestored", onContextRestored, false);
        }

        return {
            get supported() {
                return Boolean(ensureContext());
            },
            get hasProgram() {
                return Boolean(program && lastCompiledOk);
            },
            get lastElapsedSec() {
                return pausedElapsedSec;
            },
            compile,
            setActive,
            setUniformState,
            renderFrame,
            dispose: () => {
                active = false;
                stopRaf();
                if (resizeObs) {
                    try { resizeObs.disconnect(); } catch {}
                    resizeObs = null;
                }
                if (typeof window !== "undefined" && typeof window.removeEventListener === "function") {
                    window.removeEventListener("resize", onWindowResize);
                }
                if (typeof canvas.removeEventListener === "function") {
                    canvas.removeEventListener("webglcontextlost", onContextLost, false);
                    canvas.removeEventListener("webglcontextrestored", onContextRestored, false);
                }
                if (gl) {
                    try { if (program) gl.deleteProgram(program); } catch {}
                    try { if (vbo) gl.deleteBuffer(vbo); } catch {}
                }
                program = null;
                vbo = null;
                gl = null;
            },
        };
    }

    const HTML_VOID_TAGS = new Set([
        "area", "base", "br", "col", "embed", "hr", "img", "input",
        "link", "meta", "param", "source", "track", "wbr",
    ]);
    const SVG_CAMEL_TAGS = {
        lineargradient: "linearGradient",
        radialgradient: "radialGradient",
        clippath: "clipPath",
        foreignobject: "foreignObject",
        textpath: "textPath",
        fegaussianblur: "feGaussianBlur",
        fecolormatrix: "feColorMatrix",
        femerge: "feMerge",
        femergenode: "feMergeNode",
    };
    const SVG_CAMEL_ATTRS = {
        viewbox: "viewBox",
        preserveaspectratio: "preserveAspectRatio",
        gradientunits: "gradientUnits",
        gradienttransform: "gradientTransform",
        spreadmethod: "spreadMethod",
        patternunits: "patternUnits",
        clippathunits: "clipPathUnits",
        stddeviation: "stdDeviation",
        basefrequency: "baseFrequency",
        numoctaves: "numOctaves",
        markerwidth: "markerWidth",
        markerheight: "markerHeight",
        refx: "refX",
        refy: "refY",
        textlength: "textLength",
        lengthadjust: "lengthAdjust",
        startoffset: "startOffset",
    };
    const NAMED_HTML_ENTITIES = {
        amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00A0",
        times: "\u00D7", ndash: "\u2013", mdash: "\u2014", hellip: "\u2026",
        rarr: "\u2192", larr: "\u2190", middot: "\u00B7", copy: "\u00A9",
        bull: "\u2022", deg: "\u00B0", laquo: "\u00AB", raquo: "\u00BB",
        ge: "\u2265", le: "\u2264", check: "\u2713",
    };

    function decodeHtmlEntities(str) {
        if (!str || str.indexOf("&") === -1) return str || "";
        return String(str).replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (m, code) => {
            if (code[0] === "#") {
                const cp = (code[1] === "x" || code[1] === "X")
                    ? parseInt(code.slice(2), 16)
                    : parseInt(code.slice(1), 10);
                return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m;
            }
            return Object.prototype.hasOwnProperty.call(NAMED_HTML_ENTITIES, code)
                ? NAMED_HTML_ENTITIES[code]
                : m;
        });
    }

    function parseHtmlToFragment(html, docRef) {
        const doc = docRef || (typeof document !== "undefined" ? document : null);
        if (!doc || typeof doc.createDocumentFragment !== "function") return null;
        const frag = doc.createDocumentFragment();
        const src = String(html || "");
        if (!src) return frag;

        const stack = [{ node: frag, tag: "", svg: false }];
        let i = 0;
        const n = src.length;
        const appendText = (txt) => {
            if (!txt) return;
            const decoded = decodeHtmlEntities(txt);
            if (!decoded) return;
            stack[stack.length - 1].node.appendChild(doc.createTextNode(decoded));
        };

        while (i < n) {
            const lt = src.indexOf("<", i);
            if (lt === -1) {
                appendText(src.slice(i));
                break;
            }
            if (lt > i) appendText(src.slice(i, lt));

            if (src.startsWith("<!--", lt)) {
                const endC = src.indexOf("-->", lt + 4);
                i = endC === -1 ? n : endC + 3;
                continue;
            }
            if (src[lt + 1] === "/") {
                const gt = src.indexOf(">", lt + 2);
                if (gt === -1) { i = n; break; }
                const closeTag = src.slice(lt + 2, gt).trim().toLowerCase();
                for (let s = stack.length - 1; s >= 1; s--) {
                    if (stack[s].tag === closeTag) {
                        stack.length = s;
                        break;
                    }
                }
                i = gt + 1;
                continue;
            }
            const tagStart = src.slice(lt + 1);
            const nameMatch = /^([a-zA-Z][a-zA-Z0-9:-]*)/.exec(tagStart);
            if (!nameMatch) {
                appendText("<");
                i = lt + 1;
                continue;
            }
            const rawTag = nameMatch[1];
            const tagLower = rawTag.toLowerCase();
            let j = lt + 1 + rawTag.length;
            let quote = "";
            let gt = -1;
            while (j < n) {
                const ch = src[j];
                if (quote) {
                    if (ch === quote) quote = "";
                } else {
                    if (ch === '"' || ch === "'") quote = ch;
                    else if (ch === ">") { gt = j; break; }
                }
                j++;
            }
            if (gt === -1) { i = n; break; }

            let attrChunk = src.slice(lt + 1 + rawTag.length, gt);
            const selfClose = /\/\s*$/.test(attrChunk);
            if (selfClose) attrChunk = attrChunk.replace(/\/\s*$/, "");

            const parentFrame = stack[stack.length - 1];
            const inSvg = parentFrame.svg || tagLower === "svg";
            const el = inSvg && typeof doc.createElementNS === "function"
                ? doc.createElementNS("http://www.w3.org/2000/svg", SVG_CAMEL_TAGS[tagLower] || rawTag)
                : doc.createElement(tagLower);

            const attrRe = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
            let am;
            while ((am = attrRe.exec(attrChunk)) !== null) {
                const rawAttr = am[1];
                if (!rawAttr) continue;
                const aLow = rawAttr.toLowerCase();
                const attrName = inSvg ? (SVG_CAMEL_ATTRS[aLow] || rawAttr) : aLow;
                const attrVal = am[2] !== undefined ? am[2]
                    : (am[3] !== undefined ? am[3]
                    : (am[4] !== undefined ? am[4] : ""));
                try {
                    el.setAttribute(attrName, decodeHtmlEntities(attrVal));
                } catch {}
            }

            parentFrame.node.appendChild(el);
            i = gt + 1;

            if (tagLower === "textarea" || tagLower === "style") {
                const closeRe = new RegExp("</" + tagLower + "\\s*>", "i");
                const cm = closeRe.exec(src.slice(i));
                if (cm) {
                    const innerRaw = src.slice(i, i + cm.index);
                    el.textContent = tagLower === "textarea" ? decodeHtmlEntities(innerRaw) : innerRaw;
                    i = i + cm.index + cm[0].length;
                }
                continue;
            }

            const keepOpen = !selfClose && (inSvg ? true : !HTML_VOID_TAGS.has(tagLower));
            if (keepOpen) {
                stack.push({ node: el, tag: tagLower, svg: inSvg });
            }
        }
        return frag;
    }

    function safeSetHtml(el, html) {
        if (!el) return;
        const raw = String(html || "");
        if (!raw) {
            if (typeof el.replaceChildren === "function") el.replaceChildren();
            else el.textContent = "";
            return;
        }
        const doc = el.ownerDocument || (typeof document !== "undefined" ? document : null);
        try {
            const g = typeof window !== "undefined" ? window : globalThis;
            const tt = g && g.trustedTypes;
            if (!tt || typeof tt.createPolicy !== "function") {
                el.innerHTML = raw;
                return;
            }
            if (!g.__agyTrustedHtmlPolicy && !g.__agyTrustedHtmlBlocked) {
                try {
                    g.__agyTrustedHtmlPolicy = tt.createPolicy("agy-wp-html", { createHTML: (s) => s });
                } catch {
                    g.__agyTrustedHtmlBlocked = true;
                }
            }
            if (g.__agyTrustedHtmlPolicy && typeof g.__agyTrustedHtmlPolicy.createHTML === "function") {
                el.innerHTML = g.__agyTrustedHtmlPolicy.createHTML(raw);
                return;
            }
        } catch {}
        const frag = parseHtmlToFragment(raw, doc);
        if (frag) {
            if (typeof el.replaceChildren === "function") el.replaceChildren(frag);
            else { el.textContent = ""; el.appendChild(frag); }
        } else {
            el.textContent = "";
        }
    }

    return {
        parseRgb,
        relativeLuminance,
        contrastRatio,
        blendRgbOver,
        rgbToHex,
        getAccessibleTextPalette,
        ensureReadableAccentOnSurface,
        normalizeAdaptiveAccent,
        getAdaptiveThemeTokens,
        getContrastBoost,
        computeSurfaceLayers,
        computeEffectiveScrimOpacity,
        ensureReadableSyntaxColor,
        buildUiDesignTokens,
        decodeHtmlEntities,
        parseHtmlToFragment,
        safeSetHtml,
        MAX_SHADER_CODE_BYTES,
        SHADER_PRESETS,
        SHADER_PRESET_IDS,
        getShaderPresetById,
        wrapShadertoyFragment,
        parseGlslErrorLine,
        createWebglShaderEngine,
    };
});
