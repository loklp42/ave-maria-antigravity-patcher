"use strict";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");
const Module = require("module");
const { EventEmitter } = require("events");

const ROOT = path.resolve(__dirname, "../..");

async function run() {
    const origLoad = Module._load;
    const prevEnvDns = process.env.AGY_DISABLE_AUTO_DNS_WARM;
    const prevWin = global.window;
    const prevLs = global.localStorage;
    const prevDoc = global.document;
    const prevMo = global.MutationObserver;
    process.env.AGY_DISABLE_AUTO_DNS_WARM = "1";
    Module._load = function (request, parent, isMain) {
        if (request === "./paths") {
            return {
                getSharedConfigDir: () => os.tmpdir(),
                getActiveProfileName: () => "",
            };
        }
        if (request === "electron") {
            return {
                app: { getPath: () => os.tmpdir(), getVersion: () => "2.34.0", isPackaged: false },
                protocol: { registerSchemesAsPrivileged() {}, handle() {} },
                dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
                shell: { openPath() {} },
            };
        }
        return origLoad.apply(this, arguments);
    };
    try {
        console.log("=== Suite: Extras, Privacy Mode & i18n ===");
        const pathsMock = {
            getSharedConfigDir: () => os.tmpdir(),
            getActiveProfileName: () => "",
        };
        const pluginHost = require(path.join(ROOT, "customization/agy/core/pluginHost.js"));
        const bootstrap = require(path.join(ROOT, "customization/agy/core/bootstrap.js"));
        const mediaScanner = require(path.join(ROOT, "customization/agy/services/mediaScanner.js"));
        const wallpaperPlugin = require(path.join(ROOT, "customization/agy/plugins/wallpaperPlugin.js"));
        const extrasMod = require(path.join(ROOT, "customization/agy/plugins/extrasPlugin.js"));
        const i18nPlugin = require(path.join(ROOT, "customization/agy/plugins/i18nPlugin.js"));
        mediaScanner.setPathsProvider(pathsMock);
        extrasMod.setPathsProvider(pathsMock);
        bootstrap.registerService("paths", pathsMock);
        bootstrap.registerService("readExtrasConfigSync", extrasMod.readExtrasConfigSync);
        for (const p of [i18nPlugin, extrasMod, wallpaperPlugin]) {
            pluginHost.registerPlugin(p);
        }
        pluginHost.initEnabledPlugins(bootstrap);
        const wp = { ...mediaScanner, ...bootstrap, ...wallpaperPlugin };
        const wpCode = [
            "customization/agy/core/bootstrap.js",
            "customization/agy/services/mediaScanner.js",
            "customization/agy/plugins/wallpaperPlugin.js",
        ].map((rel) => fs.readFileSync(path.join(ROOT, rel), "utf8")).join("\n");
        const { buildExtrasClientJs } = extrasMod;
        const extrasBundle = buildExtrasClientJs("default", 12345);
        const exWithTok = buildExtrasClientJs("default", 12345, "tok_test_999");
        new vm.Script(extrasBundle, { filename: "agyExtras.client.js" });
        assert(extrasBundle.includes("hoverOpenPlayer"), "hoverOpenPlayer missing in client bundle");
        assert(extrasBundle.includes("resolveEffectivePlayerPlacement"), "resolveEffectivePlayerPlacement missing in client bundle");
        assert(extrasBundle.includes("card-lyrics-preview"), "card-lyrics-preview missing in client bundle");
        assert(extrasBundle.includes("fs-tune-bar"), "fs-tune-bar missing in client bundle");
        assert(extrasBundle.includes("shouldSnapProgressAnchor"), "shouldSnapProgressAnchor missing in client bundle");

        // Runtime smoke test: execute buildExtrasClientJs in a minimal DOM sandbox to catch TDZ / ReferenceError bugs!
        console.log("[1b/4] Runtime smoke-testing agyExtras client bundle...");
        (() => {
            const mkClassList = () => {
                const s = new Set();
                return {
                    add: (...a) => a.forEach((x) => s.add(x)),
                    remove: (...a) => a.forEach((x) => s.delete(x)),
                    toggle: (x, f) => (f === undefined ? (s.has(x) ? (s.delete(x), false) : (s.add(x), true)) : (f ? (s.add(x), true) : (s.delete(x), false))),
                    contains: (x) => s.has(x),
                };
            };
            const mkEl = (tag = "div") => {
                const attrs = new Map();
                const styleMap = new Map();
                const el = {
                    tagName: tag.toUpperCase(),
                    nodeType: 1,
                    id: "",
                    innerHTML: "",
                    textContent: "",
                    isConnected: true,
                    classList: mkClassList(),
                    style: {
                        setProperty: (k, v) => styleMap.set(k, String(v)),
                        getPropertyValue: (k) => styleMap.get(k) || "",
                    },
                    dataset: {},
                    setAttribute: (k, v) => attrs.set(k, String(v)),
                    getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
                    removeAttribute: (k) => attrs.delete(k),
                    hasAttribute: (k) => attrs.has(k),
                    addEventListener() {},
                    removeEventListener() {},
                    appendChild(c) { return c; },
                    append() {},
                    remove() {},
                    contains: () => false,
                    matches: () => false,
                    closest: () => null,
                    getBoundingClientRect: () => ({ top: 0, bottom: 32, left: 0, right: 300, width: 300, height: 32 }),
                    querySelector: () => mkEl("div"),
                    querySelectorAll: () => [],
                    attachShadow: () => mkEl("shadow"),
                };
                return el;
            };
            const docEl = mkEl("html");
            const bodyEl = mkEl("body");
            const sandbox = {
                window: {
                    innerWidth: 1280,
                    innerHeight: 800,
                    addEventListener() {},
                    removeEventListener() {},
                    dispatchEvent() {},
                    CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
                },
                document: {
                    documentElement: docEl,
                    body: bodyEl,
                    visibilityState: "visible",
                    createElement: (t) => mkEl(t),
                    createTreeWalker: () => ({ nextNode: () => null }),
                    getElementById: () => null,
                    querySelector: () => null,
                    querySelectorAll: () => [],
                    addEventListener() {},
                    removeEventListener() {},
                },
                NodeFilter: { SHOW_TEXT: 4 },
                WeakMap,
                localStorage: { getItem: () => null, setItem() {} },
                getComputedStyle: () => ({ getPropertyValue: () => "" }),
                MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } },
                fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) }),
                performance: { now: () => 0 },
                requestAnimationFrame: () => 1,
                cancelAnimationFrame() {},
                setTimeout: () => 1,
                clearTimeout() {},
                setInterval: () => 1,
                clearInterval() {},
                console,
                Math, Date, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, Promise, parseInt, parseFloat, isFinite, encodeURIComponent,
            };
            sandbox.window.window = sandbox.window;
            sandbox.window.document = sandbox.document;
            sandbox.globalThis = sandbox;
            vm.runInNewContext(extrasBundle, sandbox, { filename: "agyExtras.runtime.test.js" });
        })();

        console.log("[3/4] Testing i18n translations & project-header protection...");
        const { buildI18nClientJs } = require(path.join(ROOT, "customization/agy/plugins/i18nPlugin.js"));
        global.window = { dispatchEvent() {}, addEventListener() {} };
        global.localStorage = { getItem() { return null; } };
        global.document = { documentElement: null, body: null };
        global.MutationObserver = class { observe() {} takeRecords() {} };
        eval(buildI18nClientJs());

        const expectedI18n = {
            "Welcome back, Alex. Where should we pick up?": "С возвращением, Alex. На чём мы остановились?",
            "Group By": "Группировка",
            "Sort Conversations": "Сортировка диалогов",
            "Sort Projects": "Сортировка проектов",
            "Custom Order": "Свой порядок",
            "Auto Pin": "Автозакрепление",
            "Archived Only": "Только архив",
            "Copy Content": "Копировать содержимое",
            "Download File": "Скачать файл",
            "Diff": "Дифф",
            "Open Diff": "Открыть дифф",
            "Fork": "Форк",
            "Standalone": "Автономный",
            "Worktree Name": "Имя Worktree",
            "Zoom in (+)": "Увеличить (+)",
            "Commit": "Коммит",
            "Repository": "Репозиторий",
            "2m": "2м",
            "45s": "45с",
            "The original Gemini 4 model for advanced workflows. Leaving on Nov 30.": "Оригинальная модель Gemini 4 для сложных рабочих процессов. Будет отключена 30 ноября.",
            "Leaving on Nov 30.": "Будет отключена 30 ноября.",
            "Leaving on Dec 15": "Будет отключена 15 декабря.",
            "Use Hydrogen for better quality with lower quota usage. Leaving on Nov 30.": "Используйте Hydrogen для лучшего качества при меньшем расходе квоты. Будет отключена 30 ноября.",
            "Gemini 4 Hydrogen is currently available to paid Pro and Ultra subscribers.": "Gemini 4 Hydrogen сейчас доступна подписчикам тарифов платного Pro и Ultra.",
            "Gemini 4 Argon is currently available to Ultra and paid Pro subscribers.": "Gemini 4 Argon сейчас доступна подписчикам тарифов Ultra и платного Pro.",
            "Gemini 4 Carbon is currently available to Ultra and paid Pro plan subscribers.": "Gemini 4 Carbon сейчас доступна подписчикам тарифов Ultra и платного Pro.",
            "Opus 5.5 is now available on paid Pro and Ultra plans. Third-party model access will no longer be available on your current plan starting on November 30, 2026.": "Opus 5.5 доступна на платных тарифах Pro и Ultra. Доступ к сторонним моделям на вашем текущем тарифе прекратится с 30 ноября 2026 г.",
            "Sonnet 4.6 is now available on Pro plans. Third-party model access will no longer be available on your current plan starting on Dec 31, 2026.": "Sonnet 4.6 доступна на платном тарифе Pro. Доступ к сторонним моделям на вашем текущем тарифе прекратится с 31 декабря 2026 г.",
            "Gemini 4 Custom is currently available to paid Pro subscribers.": "Gemini 4 Custom сейчас доступна подписчикам тарифа платного Pro.",
            "Leaving Soon": "Скоро устареет",
            "Gemini 4 Carbon now available!": "Gemini 4 Carbon теперь доступна!",
            "Both Carbon and Argon are now included as part of the entire Gemini entitlement, so you can use them for much longer.": "И Carbon, и Argon теперь включены в общий лимит Gemini, поэтому вы сможете использовать их намного дольше.",
            "For your hardest, long-horizon tasks": "Для самых сложных и масштабных задач",
            "Are you sure you want to delete this conversation?": "Вы уверены, что хотите удалить этот диалог?",
            "This action cannot be undone.": "Это действие нельзя отменить.",
            "Are you sure you want to delete the Project Ave Maria Patcher AG?": "Вы уверены, что хотите удалить Project Ave Maria Patcher AG?",
            "This will permanently delete 3 active conversations within it.": "Это безвозвратно удалит 3 активных диалогов внутри.",
            "Runs on this machine": "Запускается на этом компьютере",
            "Open File": "Открыть файл",
            "Search or enter a URL": "Поиск или введите URL",
            "Model cannot be changed while the agent is running": "Нельзя сменить модель, пока агент работает",
            "Full View": "Полный вид",
            "full view": "Полный вид",
            "Drive": "Диск",
            "Google Drive": "Google Диск",
            "Set up": "Настроить",
            "Set up authentication": "Настроить авторизацию",
            "Setup required": "Требуется настройка",
            "Main Agent": "Основной агент",
            "Parent Agent": "Родительский агент",
            "Message from Parent Agent": "Сообщение от родительского агента",
            "Message to Parent Agent": "Сообщение родительскому агенту",
            "Message from Subagent": "Сообщение от субагента",
            "Message to Subagent": "Сообщение субагенту",
            "Message from Coordinator": "Сообщение от координатора",
            "Message from Orchestrator": "Сообщение от оркестратора",
            "Only the conversation will be rewound; your files will be left as-is.": "Откат затронет только диалог; ваши файлы останутся без изменений.",
            "Expand Diffs": "Развернуть диффы",
            "Collapse Diffs": "Свернуть диффы",
            "Expand Diff": "Развернуть дифф",
            "Collapse Diff": "Свернуть дифф",
            "Expand All Diffs": "Развернуть все диффы",
            "Collapse All Diffs": "Свернуть все диффы",
            "(single edit)": "(одна правка)",
            "single edit": "одна правка",
            "(1 edit)": "(1 правка)",
            "(2 edits)": "(2 правки)",
            "(5 edits)": "(5 правок)",
            "3 edits": "3 правки",
            "Are you sure you want to delete this conversation?\nThis action cannot be undone.": "Вы уверены, что хотите удалить этот диалог?\nЭто действие нельзя отменить.",
            "Are you sure you want to delete this conversation? This action cannot be undone.": "Вы уверены, что хотите удалить этот диалог? Это действие нельзя отменить.",
            "Are you sure you want to delete this project?\nThis action cannot be undone.": "Вы уверены, что хотите удалить этот проект?\nЭто действие нельзя отменить.",
            "Are you sure you want to delete the MyRepo?\nThis will permanently delete 2 active conversations within it.": "Вы уверены, что хотите удалить MyRepo?\nЭто безвозвратно удалит 2 активных диалогов внутри.",
        };
        for (const [en, ru] of Object.entries(expectedI18n)) {
            assert.strictEqual(window.__agyI18n._translateTextForTest(en), ru, `Mismatch for "${en}"`);
        }
        assert.strictEqual(window.__agyI18n._translateTextForTest("and"), null, "'and' keyword must not be translated in DOM");
        assert.strictEqual(window.__agyI18n._translateTextForTest("None"), null, "'None' python literal must not be translated");
        assert.strictEqual(window.__agyI18n._translateTextForTest("Cancel\nCustom untranslated payload"), null, "Multi-line block must not half-translate when any line is unknown");

        // Verify protection against translating code in diffs, terminals, and editors
        const makeMockNode = (tag, className = "", attrs = {}, parent = null) => {
            const node = {
                nodeType: 1,
                tagName: tag.toUpperCase(),
                className,
                parentElement: parent,
                getAttribute: (k) => attrs[k] || null,
                hasAttribute: (k) => k in attrs,
                closest: function(sel) {
                    let cur = this;
                    const parts = sel.split(",").map((s) => s.trim());
                    while (cur) {
                        for (const p of parts) {
                            if (p.startsWith(".")) {
                                const cls = p.slice(1);
                                if (cur.className && cur.className.split(" ").includes(cls)) return cur;
                            } else if (p.startsWith("[")) {
                                const inner = p.slice(1, -1);
                                const [k, v] = inner.split("=");
                                if (v) {
                                    const cleanV = v.replace(/['"]/g, "");
                                    if (cur.getAttribute && cur.getAttribute(k) === cleanV) return cur;
                                } else if (cur.hasAttribute && cur.hasAttribute(k)) {
                                    return cur;
                                }
                            } else if (cur.tagName && cur.tagName.toLowerCase() === p.toLowerCase()) {
                                return cur;
                            }
                        }
                        cur = cur.parentElement;
                    }
                    return null;
                },
            };
            return node;
        };

        // 1. Code line in diff viewer MUST be skipped
        const diffRoot = makeMockNode("div", "file-viewer-root");
        const diffLine = makeMockNode("div", "code-line", { "data-diff-type": "0", "data-file-uri": "src/app.ts" }, diffRoot);
        const diffContent = makeMockNode("div", "line-content", {}, diffLine);
        const diffToken = makeMockNode("span", "token keyword", {}, diffContent);
        assert.strictEqual(window.__agyI18n._shouldSkipElementForTest(diffToken), true, "Diff line code tokens must be skipped");

        // 2. Terminal output MUST be skipped
        const termPanel = makeMockNode("div", "bottom-terminal-panel");
        const xtermNode = makeMockNode("div", "xterm", {}, termPanel);
        const termSpan = makeMockNode("span", "", {}, xtermNode);
        assert.strictEqual(window.__agyI18n._shouldSkipElementForTest(termSpan), true, "Terminal output must be skipped");

        // 3. Toolbar button on diff / file viewer MUST NOT be skipped (should be translated)
        const toolbarBtn = makeMockNode("button", "btn-copy", {}, diffRoot);
        const btnLabel = makeMockNode("span", "btn-label", {}, toolbarBtn);
        assert.strictEqual(window.__agyI18n._shouldSkipElementForTest(btnLabel), false, "Diff toolbar buttons must not be skipped");

        // 4. Regular UI element in sidebar / dialog MUST NOT be skipped
        const sidebarItem = makeMockNode("div", "sidebar-item");
        assert.strictEqual(window.__agyI18n._shouldSkipElementForTest(sidebarItem), false, "Standard UI elements must not be skipped");

        // 5. Fenced code/markdown <pre> card header controls (Preview/Raw/@/Copy) & table menu MUST translate,
        // while language badge, bare <pre>, <code>, and prose/file-mention buttons inside [data-markdown-root] stay skipped
        assert.strictEqual(window.__agyI18n._translateTextForTest("Copy code"), "Копировать код");
        assert.strictEqual(window.__agyI18n._translateTextForTest("Copy Code"), "Копировать код");
        assert.strictEqual(window.__agyI18n._translateTextForTest("At Mention Code Block"), "Упомянуть блок кода (@)");
        assert.strictEqual(window.__agyI18n._translateAttrForTest("aria-label", "At mention code block"), "Упомянуть блок кода (@)");
        assert.strictEqual(window.__agyI18n._translateAttrForTest("aria-label", "Markdown view mode"), "Режим просмотра Markdown");
        assert.strictEqual(window.__agyI18n._translateTextForTest("Preview"), "Предпросмотр");
        assert.strictEqual(window.__agyI18n._translateTextForTest("Raw"), "Исходник");

        const barePre = makeMockNode("pre");
        const barePreCode = makeMockNode("code", "", {}, barePre);
        assert.strictEqual(window.__agyI18n._shouldSkipElementForTest(barePre, false), true, "Bare <pre> must stay skipped");
        assert.strictEqual(window.__agyI18n._shouldSkipElementForTest(barePreCode, false), true, "<code> inside <pre> must stay skipped");

        const mdCardRoot = makeMockNode("div", "", { "data-markdown-root": "" });
        const cardPre = makeMockNode("pre", "", {}, mdCardRoot);
        const cardBox = makeMockNode("div", "relative rounded-xl bg-muted border", {}, cardPre);
        const cardHeader = makeMockNode("div", "min-h-7", {}, cardBox);
        const langBadge = makeMockNode("div", "text-muted-foreground", {}, cardHeader);
        const toggleGrp = makeMockNode("div", "inline-flex", { "role": "group", "data-slot": "toggle-group", "data-testid": "code-block-preview-toggle", "aria-label": "Markdown view mode" }, cardHeader);
        const prevBtn = makeMockNode("button", "", { "data-testid": "code-block-preview-button" }, toggleGrp);
        const rawBtn = makeMockNode("button", "", { "data-testid": "code-block-raw-button" }, toggleGrp);
        const mentionBtn = makeMockNode("button", "", { "aria-label": "At mention code block" }, cardHeader);
        const copyBtn = makeMockNode("button", "", { "aria-label": "Copy code" }, cardHeader);
        const cardBody = makeMockNode("div", "p-3", {}, cardBox);
        const previewWrap = makeMockNode("div", "", { "data-testid": "markdown-code-block-preview" }, cardBody);
        const innerMd = makeMockNode("div", "", { "data-markdown-root": "" }, previewWrap);
        const innerMentionBtn = makeMockNode("button", "", {}, innerMd);
        const innerTableMenuBtn = makeMockNode("button", "", { "data-testid": "markdown-table-menu", "aria-label": "Table options" }, innerMd);
        const nestedJsPre = makeMockNode("pre", "", {}, innerMd);
        const nestedJsCopyBtn = makeMockNode("button", "", { "aria-label": "Copy code" }, nestedJsPre);

        assert.strictEqual(window.__agyI18n._shouldSkipElementForTest(langBadge, false), true, "Card language badge (markdown/js/diff) must NOT be translated");
        assert.strictEqual(window.__agyI18n._shouldSkipElementForTest(prevBtn, false), false, "Preview button inside <pre> header must be translated");
        assert.strictEqual(window.__agyI18n._shouldSkipElementForTest(rawBtn, false), false, "Raw button inside <pre> header must be translated");
        assert.strictEqual(window.__agyI18n._shouldSkipElementForTest(toggleGrp, true), false, "Preview/Raw toggle group aria-label inside <pre> must be translated");
        assert.strictEqual(window.__agyI18n._shouldSkipElementForTest(mentionBtn, true), false, "At-mention button aria-label inside <pre> must be translated");
        assert.strictEqual(window.__agyI18n._shouldSkipElementForTest(copyBtn, true), false, "Copy code button aria-label inside <pre> must be translated");
        assert.strictEqual(window.__agyI18n._shouldSkipElementForTest(innerMentionBtn, false), true, "Inline file mention <button> inside Preview markdown body must stay skipped");
        assert.strictEqual(window.__agyI18n._shouldSkipElementForTest(innerTableMenuBtn, true), false, "Table options button inside Preview markdown must be translated");
        assert.strictEqual(window.__agyI18n._shouldSkipElementForTest(nestedJsCopyBtn, true), false, "Nested fenced code card header Copy button inside Preview must be translated");

        // End-to-end MutationObserver / refresh DOM pass over a mounted <pre> markdown card (RU & revert to EN)
        (() => {
            const mkDomEl = (tag, attrs = {}, cls = "", text = null) => {
                const el = {
                    nodeType: 1,
                    tagName: tag.toUpperCase(),
                    className: cls,
                    attrs: { ...attrs },
                    children: [],
                    childNodes: [],
                    parentElement: null,
                    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
                    setAttribute(k, v) { this.attrs[k] = String(v); },
                    hasAttribute(k) { return k in this.attrs; },
                    get textContent() { return this.childNodes.map((c) => (c.nodeType === 3 ? c.nodeValue : c.textContent)).join(""); },
                    matches(sel) {
                        return sel.split(",").some((part) => {
                            const p = part.trim();
                            if (p === "button") return this.tagName === "BUTTON";
                            const am = /^\[([^=\]]+)(?:="([^"]*)")?\]$/.exec(p);
                            if (am) return am[2] !== undefined ? this.attrs[am[1]] === am[2] : (am[1] in this.attrs);
                            return false;
                        });
                    },
                    querySelectorAll(sel) {
                        const out = [];
                        const walk = (n) => {
                            for (const ch of n.children) {
                                if (ch.matches(sel)) out.push(ch);
                                walk(ch);
                            }
                        };
                        walk(this);
                        return out;
                    },
                    closest(sel) { return makeMockNode("div").closest.call(this, sel); },
                };
                if (text !== null) {
                    const tn = { nodeType: 3, nodeValue: text, parentElement: el };
                    el.childNodes.push(tn);
                }
                return el;
            };
            const append = (p, c) => { c.parentElement = p; p.children.push(c); p.childNodes.push(c); return c; };

            const sbBody = mkDomEl("div");
            const preEl = append(sbBody, mkDomEl("pre"));
            const boxEl = append(preEl, mkDomEl("div", {}, "relative rounded-xl bg-muted border"));
            const hdrEl = append(boxEl, mkDomEl("div", {}, "min-h-7"));
            const badgeEl = append(hdrEl, mkDomEl("div", {}, "text-muted-foreground", "diff"));
            const tglEl = append(hdrEl, mkDomEl("div", { role: "group", "data-slot": "toggle-group", "data-testid": "code-block-preview-toggle", "aria-label": "Markdown view mode" }));
            const pBtn = append(tglEl, mkDomEl("button", { "data-testid": "code-block-preview-button" }, "", "Preview"));
            const rBtn = append(tglEl, mkDomEl("button", { "data-testid": "code-block-raw-button" }, "", "Raw"));
            const atBtn = append(hdrEl, mkDomEl("button", { "aria-label": "At mention code block" }));
            const cpBtn = append(hdrEl, mkDomEl("button", { "aria-label": "Copy code" }));
            const bodyEl = append(boxEl, mkDomEl("div", {}, "p-3"));
            const pvEl = append(bodyEl, mkDomEl("div", { "data-testid": "markdown-code-block-preview" }));
            const innerMdEl = append(pvEl, mkDomEl("div", { "data-markdown-root": "" }));
            const tblBtn = append(innerMdEl, mkDomEl("button", { "data-testid": "markdown-table-menu", "aria-label": "Table options" }));
            const mentionFileBtn = append(innerMdEl, mkDomEl("button", {}, "", "Preview"));

            const sandboxPre = {
                window: {},
                dispatchEvent() { return true; },
                document: {
                    body: sbBody,
                    documentElement: sbBody,
                    createTreeWalker(root) {
                        const nodes = [];
                        const walk = (n) => {
                            for (const ch of (n.childNodes || [])) {
                                if (ch.nodeType === 3) nodes.push(ch);
                                else if (ch.nodeType === 1) walk(ch);
                            }
                        };
                        walk(root);
                        let idx = 0;
                        return { nextNode: () => (idx < nodes.length ? nodes[idx++] : null) };
                    },
                },
                NodeFilter: { SHOW_TEXT: 4 },
                CustomEvent: function(n, o) { this.type = n; this.detail = o && o.detail; },
                localStorage: { getItem: () => null },
                MutationObserver: function(cb) {
                    sandboxPre._moCb = cb;
                    return { observe() {}, disconnect() {}, takeRecords() { return []; } };
                },
            };
            sandboxPre.window = sandboxPre;
            sandboxPre.globalThis = sandboxPre;
            vm.runInNewContext(buildI18nClientJs(), sandboxPre, { filename: "agyI18n.precard.test.js" });

            assert.strictEqual(pBtn.childNodes[0].nodeValue, "Предпросмотр", "Preview button inside <pre> must translate on scan");
            assert.strictEqual(rBtn.childNodes[0].nodeValue, "Исходник", "Raw button inside <pre> must translate on scan");
            assert.strictEqual(tglEl.getAttribute("aria-label"), "Режим просмотра Markdown");
            assert.strictEqual(atBtn.getAttribute("aria-label"), "Упомянуть блок кода (@)");
            assert.strictEqual(cpBtn.getAttribute("aria-label"), "Копировать код");
            assert.strictEqual(tblBtn.getAttribute("aria-label"), "Параметры таблицы");
            assert.strictEqual(badgeEl.childNodes[0].nodeValue, "diff", "Language badge 'diff' in card header must NOT translate to 'Дифф'");
            assert.strictEqual(mentionFileBtn.childNodes[0].nodeValue, "Preview", "Inline button text inside markdown prose body must NOT translate");

            sandboxPre.window.__agyI18n.setLang("en");
            assert.strictEqual(pBtn.childNodes[0].nodeValue, "Preview", "Switching to EN must restore original Preview label");
            assert.strictEqual(cpBtn.getAttribute("aria-label"), "Copy code", "Switching to EN must restore original Copy code aria-label");

            // Verify dynamic MutationObserver insertion of <pre> directly triggers selective translation
            sandboxPre.window.__agyI18n.setLang("ru");
            const dynPre = mkDomEl("pre");
            const dynBox = append(dynPre, mkDomEl("div", {}, "relative rounded-xl"));
            const dynBadge = append(dynBox, mkDomEl("div", {}, "text-muted-foreground", "diff"));
            const dynBtn = append(dynBox, mkDomEl("button", { "data-testid": "code-block-raw-button" }, "", "Raw"));
            const dynCp = append(dynBox, mkDomEl("button", { "aria-label": "Copy code" }));
            const dynTooltip = mkDomEl("div", { role: "tooltip" }, "", "At Mention Code Block");
            sandboxPre._moCb([{ type: "childList", addedNodes: [dynPre, dynTooltip] }]);
            assert.strictEqual(dynBtn.childNodes[0].nodeValue, "Исходник", "Dynamically inserted <pre> card Raw button must translate");
            assert.strictEqual(dynCp.getAttribute("aria-label"), "Копировать код", "Dynamically inserted <pre> Copy code aria-label must translate");
            assert.strictEqual(dynBadge.childNodes[0].nodeValue, "diff", "Dynamically inserted <pre> diff badge must stay untranslated");
            assert.strictEqual(dynTooltip.childNodes[0].nodeValue, "Упомянуть блок кода (@)", "Portal tooltip 'At Mention Code Block' must translate");

            // Verify dynamic MutationObserver insertion of diff file header translates (single edit), split React nodes & Expand Diffs while protecting filename
            const dynDiffRoot = mkDomEl("div", { "data-file-path": "work-engine.md", "data-file-uri": "file:///work-engine.md" }, "file-viewer-root diff-view-mode-detail");
            const dynFileName = append(dynDiffRoot, mkDomEl("span", {}, "file-name", "Open"));
            const dynSingleEdit = append(dynDiffRoot, mkDomEl("span", {}, "edit-badge", "(single edit)"));
            const dynSplitEdit = append(dynDiffRoot, mkDomEl("span", {}, "edit-badge"));
            dynSplitEdit.childNodes.push(
                { nodeType: 3, nodeValue: "(", parentElement: dynSplitEdit },
                { nodeType: 3, nodeValue: "single edit", parentElement: dynSplitEdit },
                { nodeType: 3, nodeValue: ")", parentElement: dynSplitEdit }
            );
            const dynMoreBtn = append(dynDiffRoot, mkDomEl("button", { "aria-label": "More actions" }));
            const dynMenu = mkDomEl("div", { role: "menu" });
            const dynMenuItem = append(dynMenu, mkDomEl("div", { role: "menuitem" }, "", "Expand Diffs"));
            sandboxPre._moCb([{ type: "childList", addedNodes: [dynDiffRoot, dynMenu] }]);
            assert.strictEqual(dynFileName.childNodes[0].nodeValue, "Open", "Filename inside [data-file-path]/.file-viewer-root must stay untranslated");
            assert.strictEqual(dynSingleEdit.childNodes[0].nodeValue, "(одна правка)", "(single edit) badge inside diff header must translate");
            assert.strictEqual(dynSplitEdit.textContent, "(одна правка)", "Split React text nodes '(' + 'single edit' + ')' must translate");
            assert.strictEqual(dynMoreBtn.getAttribute("aria-label"), "Другие действия", "More actions button aria-label inside diff header must translate");
            assert.strictEqual(dynMenuItem.childNodes[0].nodeValue, "Развернуть диффы", "Expand Diffs menu item must translate");
        })();

        console.log("[8/23] Testing real agyExtras privacy spoiler engine (DOM TreeWalker, >160 chars, attrs scrub, reuse cleanup)...");
        (() => {
            const mkClassList = () => {
                const s = new Set();
                return {
                    add: (...a) => a.forEach((x) => s.add(x)),
                    remove: (...a) => a.forEach((x) => s.delete(x)),
                    toggle: (x, f) => (f === undefined ? (s.has(x) ? (s.delete(x), false) : (s.add(x), true)) : (f ? (s.add(x), true) : (s.delete(x), false))),
                    contains: (x) => s.has(x),
                };
            };
            const allElements = [];
            const mkEl = (tag = "div", opts = {}) => {
                const attrs = new Map(Object.entries(opts.attrs || {}));
                const styleMap = new Map();
                const el = {
                    tagName: tag.toUpperCase(),
                    nodeType: 1,
                    id: opts.id || "",
                    innerHTML: "",
                    textContent: opts.text || "",
                    isConnected: true,
                    _isCode: Boolean(opts.isCode),
                    classList: mkClassList(),
                    style: {
                        setProperty: (k, v) => styleMap.set(k, String(v)),
                        getPropertyValue: (k) => styleMap.get(k) || "",
                    },
                    dataset: {},
                    setAttribute: (k, v) => attrs.set(k, String(v)),
                    getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
                    removeAttribute: (k) => attrs.delete(k),
                    hasAttribute: (k) => attrs.has(k),
                    addEventListener() {},
                    removeEventListener() {},
                    appendChild(c) { return c; },
                    append() {},
                    remove() {},
                    contains: () => false,
                    matches: () => false,
                    closest: (sel) => (el._isCode && /code|monaco|pre/.test(sel) ? el : null),
                    getBoundingClientRect: () => ({ top: 0, bottom: 32, left: 0, right: 300, width: 300, height: 32 }),
                    querySelector: () => mkEl("div"),
                    querySelectorAll(sel) {
                        if (sel === '[data-agy-spoiler="1"]') return allElements.filter((n) => n.getAttribute("data-agy-spoiler") === "1");
                        if (sel === "[title], [aria-label], [data-agy-tip]") return allElements.filter((n) => n.hasAttribute("title") || n.hasAttribute("aria-label") || n.hasAttribute("data-agy-tip"));
                        const m = /^\[([a-z0-9-]+)\]$/.exec(sel);
                        if (m) return allElements.filter((n) => n.hasAttribute(m[1]));
                        return [];
                    },
                    attachShadow: () => mkEl("shadow"),
                };
                if (opts.track) allElements.push(el);
                return el;
            };

            const normalSpan = mkEl("span", { track: true, text: "developer@example.com" });
            const longSpan = mkEl("p", { track: true, text: "A".repeat(250) + " long.user@example.org " + "B".repeat(200) });
            const codeSpan = mkEl("span", { track: true, text: "code@example.com", isCode: true });
            const tipBtn = mkEl("button", { track: true, text: "Profile", attrs: { title: "Signed in as secret@example.com", "aria-label": "Account secret@example.com", "data-agy-tip": "secret@example.com" } });
            const reusedSpan = mkEl("span", { track: true, text: "Plain text without email", attrs: { "data-agy-spoiler": "1" } });

            const textNodes = [
                { nodeType: 3, nodeValue: normalSpan.textContent, parentElement: normalSpan },
                { nodeType: 3, nodeValue: longSpan.textContent, parentElement: longSpan },
                { nodeType: 3, nodeValue: codeSpan.textContent, parentElement: codeSpan },
            ];
            const docEl = mkEl("html");
            docEl.dataset.agyPrivacy = "1";
            const bodyEl = mkEl("body");
            const winListeners = new Map();
            const sandbox = {
                window: {
                    innerWidth: 1280,
                    innerHeight: 800,
                    addEventListener(ev, fn) {
                        if (!winListeners.has(ev)) winListeners.set(ev, []);
                        winListeners.get(ev).push(fn);
                    },
                    removeEventListener() {},
                    dispatchEvent(ev) {
                        for (const fn of winListeners.get(ev.type) || []) fn(ev);
                    },
                    CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
                },
                document: {
                    documentElement: docEl,
                    body: bodyEl,
                    readyState: "complete",
                    visibilityState: "visible",
                    createElement: (t) => mkEl(t),
                    createTreeWalker: (root) => {
                        const list = (root && root !== bodyEl && root !== docEl && Array.isArray(root._walkTextNodes)) ? root._walkTextNodes : textNodes;
                        let idx = 0;
                        return { nextNode: () => (idx < list.length ? list[idx++] : null) };
                    },
                    getElementById: () => null,
                    querySelector: () => null,
                    querySelectorAll: () => [],
                    addEventListener() {},
                    removeEventListener() {},
                },
                NodeFilter: { SHOW_TEXT: 4 },
                WeakMap,
                localStorage: { getItem: () => null, setItem() {} },
                getComputedStyle: () => ({ getPropertyValue: () => "" }),
                MutationObserver: class {
                    constructor(cb) { this._cb = cb; }
                    observe() { sandbox._obsCbs.push(this._cb); }
                    disconnect() {}
                    takeRecords() { return []; }
                },
                _obsCbs: [],
                fetch: (u) => {
                    if (String(u || "").includes("/accounts/list")) {
                        return Promise.resolve({ ok: true, json: () => Promise.resolve({ accounts: [{ id: "default", displayName: "Alice Demo", email: "alice.demo@example.com" }] }) });
                    }
                    return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
                },
                performance: { now: () => 0 },
                requestAnimationFrame: () => 1,
                cancelAnimationFrame() {},
                setTimeout: () => 1,
                clearTimeout() {},
                setInterval: () => 1,
                clearInterval() {},
                console,
                Math, Date, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, Promise, parseInt, parseFloat, isFinite, encodeURIComponent,
            };
            sandbox.window.window = sandbox.window;
            sandbox.window.document = sandbox.document;
            sandbox.globalThis = sandbox;
            vm.runInNewContext(extrasBundle, sandbox, { filename: "agyExtras.privacy.test.js" });

            assert.strictEqual(normalSpan.getAttribute("data-agy-spoiler"), "1", "Real scanPrivacySpoilers must tag email span");
            assert.strictEqual(longSpan.getAttribute("data-agy-spoiler"), null, "Long paragraph with an email inside must NOT be blurred as a whole (token-only wrapping)");
            assert.strictEqual(codeSpan.getAttribute("data-agy-spoiler"), null, "Emails inside code editors must NOT be spoiled");
            assert.strictEqual(reusedSpan.getAttribute("data-agy-spoiler"), null, "P1-5: stale data-agy-spoiler on reused React node must be removed");
            assert(!tipBtn.getAttribute("title").includes("secret@example.com"), "P1-5: title attribute email must be scrubbed");
            assert(!tipBtn.getAttribute("aria-label").includes("secret@example.com"), "P1-5: aria-label attribute email must be scrubbed");
            assert(!tipBtn.getAttribute("data-agy-tip").includes("secret@example.com"), "P1-5: data-agy-tip attribute email must be scrubbed");

            // Large dynamically mounted modal (>2000 chars, e.g. Settings [data-base-ui-portal]) MUST still be scanned
            const bigModal = mkEl("div");
            const bigPad = mkEl("div");
            bigPad.textContent = "Settings ".repeat(320); // > 2500 chars
            const modalEmailEl = mkEl("div");
            const modalEmailTn = { nodeType: 3, nodeValue: "alice.demo@example.com", parentElement: modalEmailEl };
            modalEmailEl.childNodes = [modalEmailTn];
            const truncEmailEl = mkEl("div");
            const truncEmailTn = { nodeType: 3, nodeValue: "alice.demo@example.c...", parentElement: truncEmailEl };
            truncEmailEl.childNodes = [truncEmailTn];
            const winFwdPathStr = ["C:", "Users", "Demo User", "Desktop", "secret.txt"].join("/");
            const winBackPathStr = ["C:", "Users", "Demo User", "Docs", "file.md"].join("\\");
            const winFwdPathEl = mkEl("div");
            const winFwdPathTn = { nodeType: 3, nodeValue: winFwdPathStr, parentElement: winFwdPathEl };
            winFwdPathEl.childNodes = [winFwdPathTn];
            const winBackPathEl = mkEl("div");
            const winBackPathTn = { nodeType: 3, nodeValue: winBackPathStr, parentElement: winBackPathEl };
            winBackPathEl.childNodes = [winBackPathTn];
            bigModal.children = [bigPad, modalEmailEl, truncEmailEl, winFwdPathEl, winBackPathEl];
            bigModal.textContent = bigPad.textContent + " alice.demo@example.com alice.demo@example.c... " + winFwdPathStr;
            bigModal._walkTextNodes = [modalEmailTn, truncEmailTn, winFwdPathTn, winBackPathTn];
            sandbox._obsCbs.forEach((cb) => cb([{ type: "childList", target: bodyEl, addedNodes: [bigModal] }]));
            assert.strictEqual(modalEmailEl.getAttribute("data-agy-spoiler"), "1", "Large mounted modal (>2000 chars) MUST still spoil email inside");
            assert.strictEqual(truncEmailEl.getAttribute("data-agy-spoiler"), "1", "Truncated email (...@example.c...) MUST be spoiled");
            assert.strictEqual(winFwdPathEl.getAttribute("data-agy-spoiler"), "1", "Windows forward-slash path with spaces MUST be spoiled");
            assert.strictEqual(winBackPathEl.getAttribute("data-agy-spoiler"), "1", "Windows backslash path with spaces MUST be spoiled");

            // Mask mode must replace full Windows username with spaces (including forward slashes)
            docEl.dataset.agyPrivacyStyle = "mask";
            sandbox._obsCbs.forEach((cb) => cb([{ type: "childList", target: bodyEl, addedNodes: [bigModal] }]));
            assert.strictEqual(winFwdPathTn.nodeValue, "~/Desktop/secret.txt", "Forward-slash Windows path with space in username must mask to ~/...");
            assert.strictEqual(winBackPathTn.nodeValue, "~\\Docs\\file.md", "Backslash Windows path with space in username must mask to ~\\...");
            docEl.dataset.agyPrivacyStyle = "blur";
            assert(
                extrasBundle.includes(':host([data-agy-privacy="1"][data-agy-privacy-reveal="modifier"][data-agy-mod-held="1"]:not([data-agy-privacy-style="mask"]))'),
                "agyExtras Shadow DOM must include :host modifier reveal CSS for [data-agy-spoiler=1]"
            );
            const shellViewsSrc = fs.readFileSync(path.join(ROOT, "customization/agy/shell/sharedTheme.js"), "utf8");
            assert(
                shellViewsSrc.includes('window.addEventListener("pointermove", onPtrMod') &&
                shellViewsSrc.includes('window.addEventListener("mousemove", onPtrMod'),
                "agyShellViews must track Alt/Ctrl via pointermove/mousemove across unfocused WebContentsViews"
            );

            // Disable privacy mode -> original tooltip attributes must be restored and spoilers cleared
            docEl.dataset.agyPrivacy = "0";
            sandbox.window.dispatchEvent(new sandbox.window.CustomEvent("agy-privacy-sync", { detail: { privacyMode: false } }));
            assert.strictEqual(tipBtn.getAttribute("title"), "Signed in as secret@example.com", "Disabling privacy mode must restore original title");
            assert.strictEqual(normalSpan.getAttribute("data-agy-spoiler"), null, "Disabling privacy mode must clear data-agy-spoiler");
        })();

        console.log("[11/11] Testing widget animations, transitions, and micro-interactions...");
        (() => {
            const extrasCode = [
                "playerWidget.js",
                "contextAndSidebar.js",
            ].map((f) => fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts", f), "utf8")).join("\n");
            const shellViewsCode = fs.readFileSync(path.join(ROOT, "customization/agy/shell/shell.css"), "utf8");

            // 1. agyExtras widget animations
            assert(extrasCode.includes("@keyframes cardGlideIn"), "cardGlideIn keyframes missing");
            assert(extrasCode.includes("@keyframes ctxGlideIn"), "ctxGlideIn keyframes missing");
            assert(extrasCode.includes("@keyframes agyPulseGlow"), "agyPulseGlow keyframes missing in agyExtras");
            assert(extrasCode.includes("cubic-bezier(0.16, 1, 0.3, 1)"), "Smooth cubic-bezier deceleration missing in agyExtras");
            assert(extrasCode.includes("stroke-dashoffset 0.4s"), "Context ring arc transition missing");

        })();

        new vm.Script(exWithTok, { filename: "agyExtras.client.tok.js" });
        assert(exWithTok.includes("tok_test_999"), "Extras client bundle must embed token");
        assert(exWithTok.includes("X-Agy-Token"), "Extras client bundle must send X-Agy-Token header");
        assert(!exWithTok.includes("fetch(BASE_URL +"), "Extras client bundle must not use raw unauthenticated fetch(BASE_URL +");

        // P0-12: Context ring must NOT attach document mousedown inside createContextRingElement
        const ringFnMatch = exWithTok.match(/function createContextRingElement\(\)[\s\S]*?return ring;\s*\}/);
        assert(ringFnMatch && !ringFnMatch[0].includes('document.addEventListener("mousedown"'), "createContextRingElement must not leak document mousedown listener");

        {
    console.log("[24/25] Testing P2-1/P2-2/P2-3/P2-7 runtime optimizations (background tab pause, i18n EN disconnect, shell rename guard, port-0 guard)...");
        // P2-1: Background tabs stop polling /media/rich, 250ms karaoke timer, and wallpaper rotation; SSE closes on pagehide
        assert(exWithTok.includes("if (!exState.showPlayer || !isTabVisible || document.visibilityState === \"hidden\") return;"), "refreshMedia must pause in hidden tabs");
        assert(exWithTok.includes("if (reqSeq !== mediaReqSeq) return;"), "refreshMedia must drop out-of-order responses");
        assert(exWithTok.includes("function needLiveProgressAnimation()") && exWithTok.includes("stopProgressRaf()"), "Progress rAF animation must pause in hidden tabs");
        assert(exWithTok.includes("if (!r || !r.ok) return null;"), "syncRealUserToServer must commit lastSyncTs only after r.ok");
        assert(exWithTok.includes('window.addEventListener("pagehide"'), "agyExtras must close shared EventSource on pagehide");
        const wpModalCode = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/settingsModal.js"), "utf8");
        assert(wpModalCode.includes("if (!state.paused && tabVisible && document.visibilityState !== \"hidden\")"), "wallpaperEngine rotation timer must pause in hidden tabs");

        // P2-2: agyI18n disconnects MutationObserver in EN mode and fast-paths Cyrillic/numeric text
        let disconnectCalls = 0;
        let observeCalls = 0;
        const MockCustomEvent = class { constructor(t, o) { this.type = t; this.detail = o?.detail; } };
        const i18nSandbox = {
            window: {
                addEventListener() {},
                dispatchEvent() {},
                CustomEvent: MockCustomEvent,
            },
            CustomEvent: MockCustomEvent,
            localStorage: { getItem: () => null },
            document: {
                documentElement: { nodeType: 1, tagName: "HTML", matches: () => false, querySelectorAll: () => [], getAttribute: () => null, closest: () => null },
                body: { nodeType: 1, tagName: "BODY", matches: () => false, querySelectorAll: () => [], getAttribute: () => null, closest: () => null },
                createTreeWalker: () => ({ nextNode: () => null }),
            },
            NodeFilter: { SHOW_TEXT: 4 },
            MutationObserver: class {
                observe() { observeCalls++; }
                disconnect() { disconnectCalls++; }
                takeRecords() { return []; }
            },
            WeakMap, Map, Set, Object, Array, String, Number, Boolean, RegExp, JSON,
        };
        i18nSandbox.globalThis = i18nSandbox;
        vm.runInNewContext(buildI18nClientJs(), i18nSandbox, { filename: "agyI18n.p2.test.js" });
        assert.strictEqual(i18nSandbox.window.__agyI18n._isObserverActiveForTest(), true, "Observer should be active in default RU mode");
        assert(observeCalls >= 1, "Observer must start in RU mode");
        i18nSandbox.window.__agyI18n.setLang("en");
        assert.strictEqual(i18nSandbox.window.__agyI18n._isObserverActiveForTest(), false, "P2-2: Observer must disconnect in EN mode");
        assert(disconnectCalls >= 1, "disconnect() must be called when switching to EN");
        i18nSandbox.window.__agyI18n.setLang("ru");
        assert.strictEqual(i18nSandbox.window.__agyI18n._isObserverActiveForTest(), true, "Observer must re-activate when switching back to RU");
        assert.strictEqual(i18nSandbox.window.__agyI18n._translateTextForTest("Уже переведённый текст"), null, "Fast-path must skip Cyrillic text");
        assert.strictEqual(i18nSandbox.window.__agyI18n._translateTextForTest("123456"), null, "Fast-path must skip pure digits");
        assert.strictEqual(i18nSandbox.window.__agyI18n._translateTextForTest("2m"), "2м", "Fast-path must NOT break short duration regexes");

        }

        // 3. agyI18n: conversation rows, non-tree file/branch lists, non-duration trailing text, short branch/status labels, and setLang unchanged
        const convRow = makeMockNode("div", "", { "data-testid": "conversation-row-sidebar" });
        const convTitle = makeMockNode("span", "", {}, convRow);
        assert.strictEqual(window.__agyI18n._shouldSkipElementForTest(convTitle), true, "Sidebar conversation row must be skipped");
        const branchList = makeMockNode("div", "", { "data-testid": "branch-list" });
        const branchSpan = makeMockNode("span", "", {}, branchList);
        assert.strictEqual(window.__agyI18n._shouldSkipElementForTest(branchSpan), true, "Branch list item must be skipped");
        assert.strictEqual(window.__agyI18n._translateTextForTest("Updated main.rs"), null, "Non-duration after Updated must not match");
        assert.strictEqual(window.__agyI18n._translateTextForTest("Created feature_1m"), null, "Non-duration after Created must not corrupt token");
        assert.strictEqual(window.__agyI18n._translateTextForTest("Updated 5m ago"), "Обновлено 5 мин назад");
        assert.strictEqual(window.__agyI18n._translateTextForTest("Restart to Update →"), "Перезапустить для обновления →");
        assert.strictEqual(window.__agyI18n._translateTextForTest("Raw"), "Исходник");
        assert.strictEqual(window.__agyI18n._translateTextForTest("Switch to RTL text direction"), "Переключить направление текста (RTL)");
        assert.strictEqual(window.__agyI18n._translateTextForTest("View Diff"), "Показать отличия");
        assert.strictEqual(window.__agyI18n._translateTextForTest("Open in Antigravity IDE"), "Открыть в Antigravity IDE");
        assert.strictEqual(window.__agyI18n._translateTextForTest("Updated 0:30"), "Обновлено 0:30");


        {
        const extrasSrcCheck = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/playerWidget.js"), "utf8");
        assert(extrasSrcCheck.includes("function syncAdaptiveTextColors(evt)") && extrasSrcCheck.includes("evt.detail.panelBlurPx"), "agyExtras must sync --agy-extras-panel-blur from agy-visual-sync event details as fallback");
        const i18nMod = require(path.join(ROOT, "customization/agy/plugins/i18nPlugin.js"));
        const i18nSandbox = vm.createContext({
            window: {},
            localStorage: { getItem: () => JSON.stringify({ lang: "en" }) },
            document: { querySelectorAll: () => [], documentElement: { nodeType: 1 }, createTreeWalker: () => ({ nextNode: () => null }) },
            MutationObserver: function() { return { observe() {}, disconnect() {} }; },
        });
        vm.runInContext(i18nMod.buildI18nClientJs(), i18nSandbox);
        assert.strictEqual(
            i18nSandbox.window.__agyI18n._translateTextForTest("Так должно быть? (4 image attachments)"),
            "Так должно быть? (4 вложенных изображения)",
            "Mixed Cyrillic prompt + trailing English image attachment count must translate cleanly"
        );
        assert.strictEqual(
            i18nSandbox.window.__agyI18n._translateTextForTest("(1 image attachment)"),
            "(1 вложенное изображение)"
        );
        assert.strictEqual(
            i18nSandbox.window.__agyI18n._translateTextForTest("5 file attachments"),
            "5 вложенных файлов"
        );
        assert.strictEqual(
            i18nSandbox.window.__agyI18n._translateTextForTest("Available on paid Google AI Pro and Ultra plans. Not included with your current plan."),
            "Доступно на платных тарифах Google AI Pro и Ultra. Не входит в ваш текущий тариф."
        );
        assert.strictEqual(i18nSandbox.window.__agyI18n._translateTextForTest("View Split Diff"), "Раздельный дифф");
        assert.strictEqual(i18nSandbox.window.__agyI18n._translateTextForTest("Hide Whitespace Changes"), "Скрыть изменения пробелов");
        assert.strictEqual(i18nSandbox.window.__agyI18n._translateTextForTest("Collapse All"), "Свернуть все");
        assert.strictEqual(i18nSandbox.window.__agyI18n._translateTextForTest("No Results"), "Нет результатов");
        assert.strictEqual(i18nSandbox.window.__agyI18n._translateTextForTest("Match Whole Word (ab)"), "Слово целиком (ab)");
        assert.strictEqual(i18nSandbox.window.__agyI18n._translateTextForTest("Match Case (Aa)"), "Учитывать регистр (Aa)");
        assert.strictEqual(i18nSandbox.window.__agyI18n._translateTextForTest("Use Regular Expression (.*)"), "Регулярное выражение (.*)");
        assert.strictEqual(i18nSandbox.window.__agyI18n._translateTextForTest("Previous Match (Shift+Enter)"), "Предыдущее совпадение (Shift+Enter)");
        assert.strictEqual(i18nSandbox.window.__agyI18n._translateTextForTest("Next Match (Enter)"), "Следующее совпадение (Enter)");
        assert.strictEqual(i18nSandbox.window.__agyI18n._translateTextForTest("Close (Escape)"), "Закрыть (Escape)");
        assert.strictEqual(
            i18nSandbox.window.__agyI18n._translateTextForTest("Applies to /btw and messages sent after this turn"),
            "Применяется к /btw и сообщениям, отправленным после этого шага"
        );
        assert.strictEqual(
            i18nSandbox.window.__agyI18n._translateTextForTest("Permissions cannot be changed while the agent is running"),
            "Нельзя изменить разрешения, пока агент работает"
        );
        // Antigravity 2.37.0 updater & restart warning translations
        assert.strictEqual(i18nSandbox.window.__agyI18n._translateTextForTest("Updating…"), "Обновление...");
        assert.strictEqual(i18nSandbox.window.__agyI18n._translateTextForTest("Updating..."), "Обновление...");
        assert.strictEqual(i18nSandbox.window.__agyI18n._translateTextForTest("Update Anyway"), "Обновить всё равно");
        assert.strictEqual(i18nSandbox.window.__agyI18n._translateTextForTest("Active Tasks & Conversations"), "Активные задачи и диалоги");
        assert.strictEqual(i18nSandbox.window.__agyI18n._translateTextForTest("No updates available"), "Обновлений нет");
        assert.strictEqual(i18nSandbox.window.__agyI18n._translateTextForTest("Already up to date"), "Уже последняя версия");
        assert.strictEqual(i18nSandbox.window.__agyI18n._translateTextForTest("You're already on the latest version."), "У вас уже установлена последняя версия.");
        assert.strictEqual(
            i18nSandbox.window.__agyI18n._translateTextForTest("Updating will restart the server and apply the latest changes."),
            "Обновление перезапустит сервер и применит последние изменения."
        );
        assert.strictEqual(
            i18nSandbox.window.__agyI18n._translateTextForTest("You have 1 conversation in progress. Updating will interrupt it, and it will automatically resume once the update completes."),
            "У вас 1 активный диалог. Обновление прервёт его, и он автоматически продолжится после завершения."
        );
        assert.strictEqual(
            i18nSandbox.window.__agyI18n._translateTextForTest("You have 2 conversations in progress. Updating will interrupt them, and they will automatically resume once the update completes."),
            "У вас 2 активных диалога. Обновление прервёт их, и они автоматически продолжатся после завершения."
        );
        assert.strictEqual(
            i18nSandbox.window.__agyI18n._translateTextForTest("You have 5 conversations in progress. Updating will cancel them and you'll need to manually restart them."),
            "У вас 5 активных диалогов. Обновление отменит их, и вам придётся запустить их вручную."
        );
        assert.strictEqual(i18nSandbox.window.__agyI18n._translateTextForTest("2 conversations in progress"), "2 активных диалога");
        }

        {
        // 3. Questionnaire i18n translations (exact, regex, split React sibling Asking + 1 question)
        const i18nSb33 = {
            window: { addEventListener() {}, dispatchEvent() {} },
            document: { documentElement: null, body: null },
            localStorage: { getItem: () => JSON.stringify({ lang: "ru" }), setItem() {} },
            MutationObserver: function () { return { observe() {}, disconnect() {} }; },
            NodeFilter: { SHOW_TEXT: 4 },
            CustomEvent: function (t, o) { this.type = t; this.detail = o && o.detail; },
            Object, Set, Map, Array, String, Number, Boolean, Math, RegExp, JSON,
        };
        i18nSb33.globalThis = i18nSb33;
        vm.runInNewContext(buildI18nClientJs(), i18nSb33, { filename: "agyI18n.q.test.js" });
        const tr33 = i18nSb33.window.__agyI18n;
        assert.strictEqual(tr33._translateTextForTest("Other (write your answer)"), "Другое (напишите свой ответ)");
        assert.strictEqual(tr33._translateTextForTest("Collapse Questionnaire"), "Свернуть опросник");
        assert.strictEqual(tr33._translateTextForTest("Cancel Questionnaire and Stop the Agent (Ctrl+D)"), "Отменить опросник и остановить агента (Ctrl+D)");
        assert.strictEqual(tr33._translateTextForTest("Cancel Questionnaire and Stop the Agent (Cmd+D)"), "Отменить опросник и остановить агента (Cmd+D)");
        assert.strictEqual(tr33._translateTextForTest("Waiting for user input.."), "Ожидание ответа пользователя...");
        assert.strictEqual(tr33._translateTextForTest("Waiting for user input..."), "Ожидание ответа пользователя...");
        assert.strictEqual(tr33._translateTextForTest("Asking 1 question"), "Задаёт 1 вопрос");
        assert.strictEqual(tr33._translateTextForTest("Asking 2 questions"), "Задаёт 2 вопроса");
        assert.strictEqual(tr33._translateTextForTest("Asking 5 questions"), "Задаёт 5 вопросов");
        assert.strictEqual(tr33._translateTextForTest("Asking"), "Задаёт вопрос", "Standalone 'Asking' must stay 'Задаёт вопрос'");

        // Test split React text nodes: <div><span>Asking</span><span> 1 question</span></div> -> "Задаёт 1 вопрос"
        const wrapQ = {
            nodeType: 1, tagName: "DIV", parentElement: null, children: [], childNodes: [],
            closest: () => null, matches: () => false, querySelectorAll: () => [],
            get textContent() { return this.children.map((c) => c.textContent).join(""); },
        };
        const sp1 = {
            nodeType: 1, tagName: "SPAN", parentElement: wrapQ, children: [], childNodes: [],
            closest: () => null, matches: () => false, querySelectorAll: () => [],
            get textContent() { return this.childNodes[0]?.nodeValue || ""; },
        };
        const tx1 = { nodeType: 3, nodeValue: "Asking", parentElement: sp1 };
        sp1.childNodes.push(tx1);
        const sp2 = {
            nodeType: 1, tagName: "SPAN", parentElement: wrapQ, children: [], childNodes: [],
            closest: () => null, matches: () => false, querySelectorAll: () => [],
            get textContent() { return this.childNodes[0]?.nodeValue || ""; },
        };
        const tx2 = { nodeType: 3, nodeValue: " 1 question", parentElement: sp2 };
        sp2.childNodes.push(tx2);
        wrapQ.children.push(sp1, sp2);
        wrapQ.childNodes.push(sp1, sp2);
        const i18nDom33 = {
            window: { addEventListener() {}, dispatchEvent() {} },
            document: {
                documentElement: null,
                body: wrapQ,
                createTreeWalker(root) {
                    const list = [];
                    const walk = (n) => {
                        for (const ch of n.childNodes || []) {
                            if (ch.nodeType === 3) list.push(ch);
                            else walk(ch);
                        }
                    };
                    walk(root);
                    let idx = 0;
                    return { nextNode: () => (idx < list.length ? list[idx++] : null) };
                },
            },
            localStorage: { getItem: () => JSON.stringify({ lang: "ru" }), setItem() {} },
            MutationObserver: function () { return { observe() {}, disconnect() {} }; },
            NodeFilter: { SHOW_TEXT: 4 },
            CustomEvent: function (t, o) { this.type = t; this.detail = o && o.detail; },
            Object, Set, Map, Array, String, Number, Boolean, Math, RegExp, JSON,
        };
        i18nDom33.globalThis = i18nDom33;
        vm.runInNewContext(buildI18nClientJs(), i18nDom33, { filename: "agyI18n.split.test.js" });
        assert.strictEqual(wrapQ.textContent, "Задаёт 1 вопрос", "Split React sibling 'Asking' + ' 1 question' must translate to 'Задаёт 1 вопрос'");
        }

        {
            const extras34 = extrasMod;
        // 3. Sidebar Button Metrics Sync & Composer Action Bar Equal Spacing (real agyExtras client bundle in VM)
        const exJs34 = extras34.buildExtrasClientJs("default", 55999, "tok34");
        const mkEl34 = (tag, opts = {}) => {
            const attrs = new Map(Object.entries(opts.attrs || {}));
            const styleMap = new Map();
            const listeners = new Map();
            const el = {
                nodeType: 1,
                tagName: String(tag).toUpperCase(),
                id: opts.id || attrs.get("id") || "",
                className: opts.className || "",
                parentElement: null,
                get parentNode() { return this.parentElement; },
            getContext() { return null; },
            play() { return Promise.resolve(); },
            pause() {},
                children: [],
                get childNodes() { return this.children; },
                dataset: {},
                isConnected: true,
                _text: opts.text || "",
                get textContent() { return this._text || this.children.map((c) => c.textContent || "").join(""); },
                set textContent(v) { this._text = String(v ?? ""); this.children = []; },
                _innerHTML: "",
                get innerHTML() { return this._innerHTML; },
                set innerHTML(v) { this._innerHTML = String(v ?? ""); },
                _computed: Object.assign({
                    gap: "8px",
                    columnGap: "6px",
                    minHeight: "34px",
                    height: "34px",
                    padding: "6px 10px",
                    borderRadius: "7px",
                    fontSize: "14px",
                    lineHeight: "20px",
                    fontWeight: "500",
                    fontFamily: "Inter, sans-serif",
                    letterSpacing: "normal",
                    marginLeft: "0px",
                    marginRight: "0px",
                }, opts.computed || {}),
                _rect: Object.assign({ width: 140, height: 34, top: 100, left: 10, right: 150, bottom: 134 }, opts.rect || {}),
                getBoundingClientRect() { return this._rect; },
                getAttribute(k) { return k === "id" ? (this.id || null) : (attrs.has(k) ? attrs.get(k) : null); },
                setAttribute(k, v) { attrs.set(k, String(v)); if (k === "id") this.id = String(v); },
                removeAttribute(k) { attrs.delete(k); },
                hasAttribute(k) { return attrs.has(k); },
                appendChild(c) { c.parentElement = this; this.children.push(c); return c; },
                append(...cs) { cs.forEach((c) => this.appendChild(c)); },
                insertBefore(c, ref) {
                    c.parentElement = this;
                    const idx = this.children.indexOf(ref);
                    if (idx >= 0) this.children.splice(idx, 0, c);
                    else this.children.push(c);
                    return c;
                },
                remove() {
                    if (this.parentElement) {
                        const i = this.parentElement.children.indexOf(this);
                        if (i >= 0) this.parentElement.children.splice(i, 1);
                        this.parentElement = null;
                    }
                    this.isConnected = false;
                },
                addEventListener(t, fn) {
                    if (!listeners.has(t)) listeners.set(t, []);
                    listeners.get(t).push(fn);
                },
                removeEventListener() {},
                closest(sel) { let cur = this; while (cur) { if (cur.matches(sel)) return cur; cur = cur.parentElement; } return null; },
                matches(sel) {
                    for (const p of String(sel || "").split(",").map((s) => s.trim())) {
                        if (!p) continue;
                        if (p.startsWith("#") && this.id === p.slice(1)) return true;
                        if (p.startsWith(".") && this.className.split(/\s+/).includes(p.slice(1))) return true;
                        if (p === '[aria-label="Sidebar"]' && attrs.get("aria-label") === "Sidebar") return true;
                        if (p === '[data-testid="voice-live-pill"]' && attrs.get("data-testid") === "voice-live-pill") return true;
                        if (p === 'button[data-testid="send-button"]' && this.tagName === "BUTTON" && attrs.get("data-testid") === "send-button") return true;
                        if (p.toUpperCase() === this.tagName) return true;
                    }
                    return false;
                },
                querySelectorAll(sel) {
                    const out = [];
                    const walk = (n) => {
                        for (const ch of n.children || []) {
                            if (sel.includes(" ")) {
                                const [anc, desc] = sel.split(/\s+/, 2);
                                if (ch.matches(desc) && ch.parentElement?.closest(anc)) out.push(ch);
                            } else if (ch.matches(sel)) {
                                out.push(ch);
                            }
                            walk(ch);
                        }
                    };
                    walk(this);
                    return out;
                },
                querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
                classList: {
                    add() {}, remove() {}, toggle() {}, contains() { return false; },
                },
                style: new Proxy({}, {
                    get(_t, prop) {
                        if (prop === "setProperty") return (k, v) => styleMap.set(k, String(v));
                        if (prop === "getPropertyValue") return (k) => styleMap.get(k) || "";
                        if (prop === "cssText") return styleMap.get("cssText") || "";
                        return styleMap.get(String(prop)) || "";
                    },
                    set(_t, prop, val) {
                        styleMap.set(String(prop), String(val));
                        if (prop === "cssText") {
                            for (const decl of String(val || "").split(";")) {
                                const idx = decl.indexOf(":");
                                if (idx > 0) {
                                    const k = decl.slice(0, idx).trim();
                                    const v = decl.slice(idx + 1).trim();
                                    styleMap.set(k, v);
                                    const camel = k.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
                                    styleMap.set(camel, v);
                                }
                            }
                        }
                        return true;
                    },
                }),
                attachShadow() {
                    const sr = mkEl34("shadow-root");
                    const byId = new Map();
                    sr.getElementById = (id) => byId.get(id) || mkEl34("div", { id });
                    sr.querySelector = (sel) => (sel.startsWith("#") ? (byId.get(sel.slice(1)) || mkEl34("div", { id: sel.slice(1) })) : null);
                    sr.querySelectorAll = () => [];
                    sr.appendChild = (c) => {
                        if (c && typeof c._innerHTML === "string") {
                            for (const m of c._innerHTML.matchAll(/id="([^"]+)"/g)) {
                                if (!byId.has(m[1])) byId.set(m[1], mkEl34("div", { id: m[1] }));
                            }
                        }
                        return c;
                    };
                    this.shadowRoot = sr;
                    return sr;
                },
            };
            return el;
        };

        const root34 = mkEl34("html");
        const body34 = mkEl34("body");
        root34.appendChild(body34);

        const sidebar34 = mkEl34("aside", { attrs: { "aria-label": "Sidebar" } });
        const settingsWrap34 = mkEl34("div");
        const settingsBtn34 = mkEl34("button", {
            text: "Настройки",
            computed: { fontSize: "14px", height: "34px", minHeight: "34px", padding: "6px 10px", gap: "8px", lineHeight: "20px" },
            rect: { height: 34, width: 180 },
        });
        settingsWrap34.appendChild(settingsBtn34);
        sidebar34.appendChild(settingsWrap34);
        body34.appendChild(sidebar34);

        const composerActions34 = mkEl34("div", { computed: { columnGap: "6px", gap: "6px" } });
        const turboBtn34 = mkEl34("button", { text: "Турбо", computed: { marginLeft: "0px", marginRight: "8px" } });
        const voicePill34 = mkEl34("button", { attrs: { "data-testid": "voice-live-pill" }, rect: { height: 30, width: 30 } });
        const sendBtn34 = mkEl34("button", { attrs: { "data-testid": "send-button" }, rect: { height: 30, width: 30 } });
        composerActions34.append(turboBtn34, voicePill34, sendBtn34);
        body34.appendChild(composerActions34);

        const winListeners34 = new Map();
        const sb34 = vm.createContext({
            window: {
                addEventListener(t, fn) {
                    if (!winListeners34.has(t)) winListeners34.set(t, []);
                    winListeners34.get(t).push(fn);
                },
                dispatchEvent(ev) {
                    const list = winListeners34.get(ev?.type) || [];
                    for (const fn of list) fn(ev);
                },
                innerWidth: 1280,
                innerHeight: 800,
                matchMedia: () => ({ matches: false, addEventListener() {} }),
            },
            document: {
                documentElement: root34,
                body: body34,
                hidden: false,
                createElement: (t) => mkEl34(t),
                getElementById: (id) => body34.querySelector("#" + id) || root34.querySelector("#" + id),
                querySelectorAll: (s) => {
                    if (s.includes(",")) {
                        const out = [];
                        for (const p of s.split(",")) out.push(...root34.querySelectorAll(p.trim()));
                        return out;
                    }
                    return root34.querySelectorAll(s);
                },
                querySelector: (s) => root34.querySelector(s),
                addEventListener() {},
                removeEventListener() {},
                createTreeWalker: () => ({ nextNode: () => null }),
            },
            getComputedStyle: (el) => Object.assign({
                getPropertyValue: (k) => String((el && el._computed && el._computed[k]) || ""),
            }, (el && el._computed) || {}),
            localStorage: { getItem: () => null, setItem() {} },
            fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({ accounts: [] }) }),
            EventSource: function () { return { addEventListener() {}, close() {} }; },
            MutationObserver: function () { return { observe() {}, disconnect() {} }; },
            NodeFilter: { SHOW_TEXT: 4 },
            CustomEvent: function (t, o) { this.type = t; this.detail = o && o.detail; },
            setTimeout: () => 1,
            clearTimeout() {},
            setInterval: () => 1,
            clearInterval() {},
            requestAnimationFrame: (fn) => { fn(); return 1; },
            cancelAnimationFrame() {},
            Date, Math, Number, String, Boolean, Array, Object, Set, Map, WeakMap, JSON, Promise, RegExp, encodeURIComponent, parseInt, parseFloat,
        });
        sb34.window.document = sb34.document;
        sb34.self = sb34.window;
        vm.runInContext(exJs34, sb34);

        const styleSideBtn34 = sb34.document.getElementById("agy-style-side-btn");
        const accSideBtn34 = sb34.document.getElementById("agy-accounts-side-btn");
        const skillsSideBtn34 = sb34.document.getElementById("agy-skills-side-btn");
        assert(styleSideBtn34 && accSideBtn34 && skillsSideBtn34, "Sidebar buttons (Style, Accounts, Skills) must be mounted");
        assert.strictEqual(styleSideBtn34.style.height, "34px", "Initial Personalization button height must match Settings");
        assert.strictEqual(skillsSideBtn34.style.height, "34px", "Initial Skills & Projects button height must match Settings");
        assert.strictEqual(styleSideBtn34.style.fontSize, "14px", "Initial Personalization button fontSize must match Settings");

        // Simulate reset / typography change on Settings button and verify automatic resync
        settingsBtn34._computed.fontSize = "17px";
        settingsBtn34._computed.height = "42px";
        settingsBtn34._computed.minHeight = "42px";
        settingsBtn34._rect.height = 42;
        sb34.window.dispatchEvent(new sb34.CustomEvent("agy-extras-reset"));
        assert.strictEqual(styleSideBtn34.style.height, "42px", "After reset, Personalization button height must resync to Settings");
        assert.strictEqual(styleSideBtn34.style.fontSize, "17px", "After reset, Personalization button fontSize must resync to Settings");
        assert.strictEqual(accSideBtn34.style.height, "42px", "After reset, Accounts button height must resync to Settings");
        assert.strictEqual(skillsSideBtn34.style.height, "42px", "After reset, Skills & Projects button height must resync to Settings");
        assert.strictEqual(skillsSideBtn34.style.fontSize, "17px", "After reset, Skills & Projects button fontSize must resync to Settings");
        assert.strictEqual(accSideBtn34.style.fontSize, "17px", "After reset, Accounts button fontSize must resync to Settings");

        // Verify composer equal spacing around #agy-ctx-ring
        const ring34 = sb34.document.getElementById("agy-ctx-ring");
        assert(ring34, "#agy-ctx-ring must be mounted in composer actions");
        assert.strictEqual(ring34.style.margin, "0", "#agy-ctx-ring must not add extra asymmetric margin-right");
        assert.strictEqual(composerActions34.dataset.agyComposerActions, "1", "Composer action container must be normalized");
        assert.strictEqual(composerActions34.style.getPropertyValue("gap"), "6px", "Composer action container must enforce uniform gap");
        assert.strictEqual(turboBtn34.style.getPropertyValue("margin-right"), "0px", "Asymmetric margin-right on sibling Turbo button must be cleared for uniform gap");

        // Real Antigravity composer DOM regression: unwrap transient wrappers, ignore floating pill, handle voice/send/cancel/ChatComposer states
        {
            const testAnchorState = (buildComposerTree, checkFn, label) => {
                const mkN = (tag = "div", o = {}) => {
                    const cl = new Set(o.classes || []);
                    const attrs = new Map(Object.entries(o.attrs || {}));
                    const st = new Map();
                    const kids = [];
                    const n = {
                        tagName: tag.toUpperCase(),
                        nodeType: 1,
                        _id: o.id || "",
                        get id() { return this._id; },
                        set id(v) { this._id = String(v || ""); },
                        get className() { return [...cl].join(" "); },
                        set className(v) { cl.clear(); String(v || "").split(/\s+/).filter(Boolean).forEach((x) => cl.add(x)); },
                        children: kids,
                        parentElement: null,
                        textContent: o.text || "",
                        innerHTML: "",
                        isConnected: true,
                        dataset: {},
                        classList: { add: (...a) => a.forEach((x) => cl.add(x)), remove: (...a) => a.forEach((x) => cl.delete(x)), toggle: (x, f) => (f === undefined ? (cl.has(x) ? (cl.delete(x), false) : (cl.add(x), true)) : (f ? (cl.add(x), true) : (cl.delete(x), false))), contains: (x) => cl.has(x) },
                        style: { setProperty: (k, v) => st.set(k, String(v)), getPropertyValue: (k) => st.get(k) || "", get margin() { return st.get("margin") || ""; }, set margin(v) { st.set("margin", String(v)); }, get width() { return st.get("width") || ""; }, set width(v) { st.set("width", String(v)); }, get height() { return st.get("height") || ""; }, set height(v) { st.set("height", String(v)); }, get display() { return st.get("display") || ""; }, set display(v) { st.set("display", String(v)); } },
                        setAttribute: (k, v) => { attrs.set(k, String(v)); if (k === "id") n._id = String(v); },
                        getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
                        hasAttribute: (k) => attrs.has(k),
                        removeAttribute: (k) => attrs.delete(k),
                        addEventListener() {}, removeEventListener() {},
                        append(...a) { a.forEach((c) => { c.parentElement = n; kids.push(c); }); },
                        appendChild(c) { c.parentElement = n; kids.push(c); return c; },
                        insertBefore(c, ref) {
                            if (c.parentElement) { const oldIdx = c.parentElement.children.indexOf(c); if (oldIdx >= 0) c.parentElement.children.splice(oldIdx, 1); }
                            c.parentElement = n;
                            const idx = kids.indexOf(ref);
                            if (idx >= 0) kids.splice(idx, 0, c);
                            else kids.push(c);
                            return c;
                        },
                        remove() { if (this.parentElement) { const idx = this.parentElement.children.indexOf(this); if (idx >= 0) this.parentElement.children.splice(idx, 1); } this.isConnected = false; },
                        matches: (sel) => sel.split(",").some((p) => {
                            p = p.trim();
                            if (p === ".surface-composer") return cl.has("surface-composer");
                            if (p === ".agy-composer-footer") return cl.has("agy-composer-footer");
                            const mTid = /^([a-z]+)?\[data-testid="([^"]+)"\]$/.exec(p);
                            if (mTid) return (!mTid[1] || n.tagName === mTid[1].toUpperCase()) && attrs.get("data-testid") === mTid[2];
                            if (p === '.surface-composer button[type="submit"]') return n.tagName === "BUTTON" && attrs.get("type") === "submit";
                            return false;
                        }),
                        closest: (sel) => { let cur = n; while (cur) { if (cur.matches && cur.matches(sel)) return cur; cur = cur.parentElement; } return null; },
                        querySelector: (s) => { const all = n.querySelectorAll(s); return all[0] || null; },
                        querySelectorAll: (s) => {
                            const out = [];
                            const walk = (node) => { for (const ch of node.children || []) { if (ch.matches && ch.matches(s)) out.push(ch); walk(ch); } };
                            walk(n);
                            return out;
                        },
                        getBoundingClientRect: () => o.rect || { height: 28, width: 28, top: 100, right: 400 },
                        attachShadow: () => {
                            const shEl = mkN("shadow");
                            shEl.querySelector = () => mkN("div");
                            return shEl;
                        },
                    };
                    return n;
                };
                const rootN = mkN("html");
                const bodyN = mkN("body");
                rootN.appendChild(bodyN);
                buildComposerTree(mkN, bodyN);
                const findById = (id) => {
                    let res = null;
                    const walk = (node) => { if (node._id === id) { res = node; return; } for (const ch of node.children || []) walk(ch); };
                    walk(rootN);
                    return res;
                };
                const ctxSb = vm.createContext({
                    window: { addEventListener() {}, removeEventListener() {}, dispatchEvent() {}, innerWidth: 1280, innerHeight: 800, matchMedia: () => ({ matches: false, addEventListener() {} }) },
                    document: {
                        documentElement: rootN, body: bodyN, hidden: false, readyState: "complete", visibilityState: "visible",
                        createElement: (t) => mkN(t),
                        createTextNode: (t) => ({ nodeType: 3, nodeValue: t }),
                        createTreeWalker: () => ({ nextNode: () => null }),
                        getElementById: findById,
                        querySelector: (s) => rootN.querySelector(s),
                        querySelectorAll: (s) => rootN.querySelectorAll(s),
                        addEventListener() {}, removeEventListener() {},
                    },
                    getComputedStyle: () => ({ getPropertyValue: () => "", columnGap: "6px", gap: "6px", marginLeft: "0px", marginRight: "0px" }),
                    localStorage: { getItem: () => null, setItem() {} },
                    fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({ showContextRing: true }) }),
                    EventSource: function () { return { addEventListener() {}, close() {} }; },
                    MutationObserver: function () { return { observe() {}, disconnect() {}, takeRecords: () => [] }; },
                    NodeFilter: { SHOW_TEXT: 4 },
                    CustomEvent: function (t, o) { this.type = t; this.detail = o && o.detail; },
                    setTimeout: () => 1, clearTimeout() {}, setInterval: () => 1, clearInterval() {},
                    requestAnimationFrame: (fn) => { fn(); return 1; }, cancelAnimationFrame() {},
                    WeakMap, Set, Map, Date, Math, Number, String, Boolean, Array, Object, JSON, Promise, RegExp, encodeURIComponent, parseInt, parseFloat, isFinite,
                });
                ctxSb.window.document = ctxSb.document;
                ctxSb.self = ctxSb.window;
                vm.runInContext(exJs34, ctxSb);
                const ringMounted = findById("agy-ctx-ring");
                assert(ringMounted, label + ": #agy-ctx-ring must mount");
                checkFn(ringMounted);
            };

            // 1. Real AgentInputBox empty composer: ignores floating pill & unwraps voice-live-pill's transient <span> into persistent gap-1.5 cluster
            testAnchorState((mkN, body) => {
                const floatingPill = mkN("div", { classes: ["agy-floating-composer-pill", "surface-composer"] });
                floatingPill.appendChild(mkN("button", { attrs: { "data-testid": "aux-pane-floating-composer-trigger" } }));
                const composer = mkN("div", { classes: ["surface-composer"] });
                const footer = mkN("div", { classes: ["agy-composer-footer", "flex", "items-center", "justify-between"] });
                const rightCluster = mkN("div", { classes: ["flex", "items-center", "gap-1.5"] });
                const micWrap = mkN("div", { classes: ["flex", "items-center"] });
                const voiceOuterSpan = mkN("span", { classes: ["relative", "flex"] });
                const voiceInnerPill = mkN("span", { attrs: { "data-testid": "voice-live-pill" } });
                voiceOuterSpan.appendChild(voiceInnerPill);
                rightCluster.append(micWrap, voiceOuterSpan);
                footer.appendChild(rightCluster);
                composer.appendChild(footer);
                body.append(floatingPill, composer);
            }, (ring) => {
                assert(ring.parentElement.classList.contains("gap-1.5"), "Empty state must mount #agy-ctx-ring inside persistent xld gap-1.5 row, not transient <span>");
                assert.strictEqual(ring.parentElement.children[2].getAttribute("data-testid"), null, "#agy-ctx-ring sits directly before voice-live-pill outer span");
            }, "AgentInputBox empty + voice-live-pill");

            // 2. Real AgentInputBox typing state: unwraps DK wrapper around send-button into gap-1.5 row
            testAnchorState((mkN, body) => {
                const composer = mkN("div", { classes: ["surface-composer"] });
                const footer = mkN("div", { classes: ["agy-composer-footer", "flex", "items-center", "justify-between"] });
                const rightCluster = mkN("div", { classes: ["flex", "items-center", "gap-1.5"] });
                const dkWrap = mkN("div", { classes: ["flex"] });
                const sendBtn = mkN("button", { attrs: { "data-testid": "send-button" } });
                dkWrap.appendChild(sendBtn);
                rightCluster.appendChild(dkWrap);
                footer.appendChild(rightCluster);
                composer.appendChild(footer);
                body.appendChild(composer);
            }, (ring) => {
                assert(ring.parentElement.classList.contains("gap-1.5"), "Typing state must unwrap single-child DK wrapper into persistent gap-1.5 container");
            }, "AgentInputBox typing + send-button");

            // 3. Real AgentInputBox generating state: mounts cleanly next to input-cancel-button
            testAnchorState((mkN, body) => {
                const composer = mkN("div", { classes: ["surface-composer"] });
                const footer = mkN("div", { classes: ["agy-composer-footer", "flex", "items-center", "justify-between"] });
                const rightCluster = mkN("div", { classes: ["flex", "items-center", "gap-1.5"] });
                rightCluster.appendChild(mkN("button", { attrs: { "data-testid": "input-cancel-button" } }));
                footer.appendChild(rightCluster);
                composer.appendChild(footer);
                body.appendChild(composer);
            }, (ring) => {
                assert(ring.parentElement.classList.contains("gap-1.5"), "Generating state must mount #agy-ctx-ring beside input-cancel-button");
            }, "AgentInputBox generating + cancel");

            // 4. ChatComposer: keeps ring inside chat-composer-send-wrapper instead of splitting justify-between footer
            testAnchorState((mkN, body) => {
                const composer = mkN("div", { classes: ["surface-composer"] });
                const footer = mkN("div", { classes: ["agy-composer-footer", "flex", "items-center", "justify-between"] });
                const leftTools = mkN("div", { classes: ["flex", "items-center", "gap-1"] });
                const sendWrap = mkN("span", { attrs: { "data-testid": "chat-composer-send-wrapper" } });
                sendWrap.appendChild(mkN("button", { attrs: { "data-testid": "send-button" } }));
                footer.append(leftTools, sendWrap);
                composer.appendChild(footer);
                body.appendChild(composer);
            }, (ring) => {
                assert.strictEqual(ring.parentElement.getAttribute("data-testid"), "chat-composer-send-wrapper", "ChatComposer must mount #agy-ctx-ring inside send-wrapper so justify-between stays right-aligned");
            }, "ChatComposer justify-between guard");

            // 5. Hidden / 0x0 background composer preceding visible composer must NEVER steal #agy-ctx-ring
            testAnchorState((mkN, body) => {
                const hiddenComposer = mkN("div", { classes: ["surface-composer"], attrs: { hidden: "" }, rect: { width: 0, height: 0, top: 0, right: 0 } });
                const hiddenFooter = mkN("div", { classes: ["agy-composer-footer"], rect: { width: 0, height: 0, top: 0, right: 0 } });
                const hiddenWrap = mkN("span", { classes: ["relative", "flex"], rect: { width: 0, height: 0, top: 0, right: 0 } });
                hiddenWrap.appendChild(mkN("span", { attrs: { "data-testid": "voice-live-pill" }, rect: { width: 0, height: 0, top: 0, right: 0 } }));
                hiddenFooter.appendChild(hiddenWrap);
                hiddenComposer.appendChild(hiddenFooter);

                const zeroComposer = mkN("div", { classes: ["surface-composer"], rect: { width: 0, height: 0, top: 0, right: 0 } });
                const zeroFooter = mkN("div", { classes: ["agy-composer-footer"], rect: { width: 0, height: 0, top: 0, right: 0 } });
                const zeroWrap = mkN("span", { classes: ["relative", "flex"], rect: { width: 0, height: 0, top: 0, right: 0 } });
                zeroWrap.appendChild(mkN("span", { attrs: { "data-testid": "voice-live-pill" }, rect: { width: 0, height: 0, top: 0, right: 0 } }));
                zeroFooter.appendChild(zeroWrap);
                zeroComposer.appendChild(zeroFooter);

                const visComposer = mkN("div", { classes: ["surface-composer"], id: "visible-composer", rect: { width: 520, height: 110, top: 600, right: 800 } });
                const visFooter = mkN("div", { classes: ["agy-composer-footer", "flex", "items-center", "justify-between"], rect: { width: 500, height: 34, top: 670, right: 790 } });
                const visCluster = mkN("div", { classes: ["flex", "items-center", "gap-1.5"], id: "visible-cluster", rect: { width: 90, height: 30, top: 670, right: 790 } });
                const visPillWrap = mkN("span", { classes: ["relative", "flex"], rect: { width: 28, height: 28, top: 670, right: 790 } });
                visPillWrap.appendChild(mkN("span", { attrs: { "data-testid": "voice-live-pill" }, rect: { width: 28, height: 28, top: 670, right: 790 } }));
                visCluster.appendChild(visPillWrap);
                visFooter.appendChild(visCluster);
                visComposer.appendChild(visFooter);

                body.append(hiddenComposer, zeroComposer, visComposer);
            }, (ring) => {
                assert.strictEqual(ring.parentElement._id, "visible-cluster", "#agy-ctx-ring must skip hidden/0x0 background composers and mount inside visible composer cluster");
            }, "Visible composer wins over hidden/0x0 composers");

            // 6. Deep (>16 ancestor levels) hidden wrapper must NOT pass depth limit & steal ring from active composer;
            //    and partial .agy-composer-footer without send-button still falls back to .surface-composer root.
            testAnchorState((mkN, body) => {
                const deepHiddenRoot = mkN("div", { attrs: { hidden: "" }, rect: { width: 0, height: 0, top: 0, right: 0 } });
                let cur = deepHiddenRoot;
                for (let d = 0; d < 18; d++) {
                    const nxt = mkN("div");
                    cur.appendChild(nxt);
                    cur = nxt;
                }
                const deepComposer = mkN("div", { classes: ["surface-composer"] });
                const deepCluster = mkN("div", { classes: ["flex", "items-center", "gap-1.5"] });
                deepCluster.appendChild(mkN("span", { attrs: { "data-testid": "voice-live-pill" } }));
                deepComposer.appendChild(deepCluster);
                cur.appendChild(deepComposer);

                const visComposer = mkN("div", { classes: ["surface-composer"], rect: { width: 520, height: 110, top: 600, right: 800 } });
                const partialFooter = mkN("div", { classes: ["agy-composer-footer"], rect: { width: 200, height: 30, top: 670, right: 500 } });
                const outerActionRow = mkN("div", { classes: ["flex", "items-center", "gap-1.5"], id: "outer-visible-cluster", rect: { width: 90, height: 30, top: 670, right: 790 } });
                outerActionRow.appendChild(mkN("button", { attrs: { "data-testid": "send-button" }, rect: { width: 28, height: 28, top: 670, right: 790 } }));
                visComposer.append(partialFooter, outerActionRow);

                body.append(deepHiddenRoot, visComposer);
            }, (ring) => {
                assert.strictEqual(ring.parentElement._id, "outer-visible-cluster", "Deep >14 hidden composer must be skipped and partial .agy-composer-footer must fall back to .surface-composer root");
                assert.strictEqual(ring.style.display, "inline-flex", "Mounted context ring must be explicitly visible when showContextRing=true");
            }, "Deep hidden ancestor guard + root scope fallback");
        }
        }

        {
        console.log("[PRIV] Testing Privacy Mode engine: token-only wrapping, contenteditable safety, displayName hiding (agyExtras mini-DOM + shell helpers)...");

        // ---- Minimal but faithful DOM (splitText / insertBefore / normalize / closest) ----
        class TextN {
            constructor(v) { this.nodeType = 3; this.nodeValue = v; this.parentNode = null; }
            get parentElement() { return this.parentNode; }
            get textContent() { return this.nodeValue; }
            splitText(off) {
                const tail = new TextN(this.nodeValue.slice(off));
                this.nodeValue = this.nodeValue.slice(0, off);
                const p = this.parentNode;
                if (p) { p.childNodes.splice(p.childNodes.indexOf(this) + 1, 0, tail); tail.parentNode = p; }
                return tail;
            }
        }
        const matchSimple = (el, rawSel) => {
            const sel = rawSel.trim();
            if (sel.startsWith("[")) {
                const m = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(sel);
                if (!m || !el.attrs.has(m[1])) return false;
                return m[2] === undefined || el.attrs.get(m[1]) === m[2];
            }
            if (sel.startsWith(".")) return (el.attrs.get("class") || "").split(/\s+/).includes(sel.slice(1));
            return /^[a-z][a-z0-9]*$/i.test(sel) && el.tagName === sel.toUpperCase();
        };
        class El {
            constructor(tag, attrs = {}) {
                this.nodeType = 1;
                this.tagName = String(tag).toUpperCase();
                this.attrs = new Map(Object.entries(attrs));
                this.childNodes = [];
                this.parentNode = null;
                this.dataset = {};
                this.id = attrs.id || "";
                this.style = { setProperty() {}, getPropertyValue: () => "", cssText: "" };
                this.classList = { add() {}, remove() {}, toggle() {}, contains: () => false };
                this.innerHTML = "";
                this.isConnected = true;
            }
            get children() { return this.childNodes.filter((n) => n.nodeType === 1); }
            get parentElement() { return this.parentNode; }
            get firstChild() { return this.childNodes[0] || null; }
            get textContent() { return this.childNodes.map((c) => c.textContent).join(""); }
            set textContent(v) {
                this.childNodes.forEach((c) => { c.parentNode = null; });
                this.childNodes = [];
                if (v) this.appendChild(new TextN(String(v)));
            }
            setAttribute(k, v) { this.attrs.set(k, String(v)); }
            getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
            removeAttribute(k) { this.attrs.delete(k); }
            hasAttribute(k) { return this.attrs.has(k); }
            _detach(n) {
                if (n.parentNode) {
                    const i = n.parentNode.childNodes.indexOf(n);
                    if (i >= 0) n.parentNode.childNodes.splice(i, 1);
                }
                n.parentNode = null;
            }
            appendChild(n) { this._detach(n); n.parentNode = this; this.childNodes.push(n); return n; }
            append(...ns) { ns.forEach((n) => this.appendChild(typeof n === "string" ? new TextN(n) : n)); }
            prepend(n) { return this.insertBefore(n, this.childNodes[0] || null); }
            insertBefore(n, ref) {
                this._detach(n);
                n.parentNode = this;
                const i = ref ? this.childNodes.indexOf(ref) : -1;
                if (i < 0) this.childNodes.push(n); else this.childNodes.splice(i, 0, n);
                return n;
            }
            removeChild(n) { this._detach(n); return n; }
            replaceChild(n, o) {
                this._detach(n);
                const i = this.childNodes.indexOf(o);
                this.childNodes.splice(i, 1, n);
                n.parentNode = this;
                o.parentNode = null;
                return o;
            }
            normalize() {
                const out = [];
                for (const c of this.childNodes) {
                    if (c.nodeType === 3) {
                        if (!c.nodeValue) { c.parentNode = null; continue; }
                        const prev = out[out.length - 1];
                        if (prev && prev.nodeType === 3) { prev.nodeValue += c.nodeValue; c.parentNode = null; continue; }
                    }
                    out.push(c);
                }
                this.childNodes = out;
            }
            remove() { this._detach(this); }
            contains(o) { for (let c = o; c; c = c.parentNode) if (c === this) return true; return false; }
            matches(sel) { return sel.split(",").some((s) => matchSimple(this, s)); }
            closest(sel) { for (let c = this; c && c.nodeType === 1; c = c.parentNode) if (c.matches(sel)) return c; return null; }
            querySelectorAll(sel) {
                const out = [];
                const walk = (n) => { for (const c of n.childNodes) if (c.nodeType === 1) { if (c.matches(sel)) out.push(c); walk(c); } };
                walk(this);
                return out;
            }
            querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
            addEventListener() {}
            removeEventListener() {}
            getBoundingClientRect() { return { top: 0, bottom: 32, left: 0, right: 300, width: 300, height: 32 }; }
            attachShadow() {
                const sh = new El("shadow");
                sh.querySelector = () => new El("div");
                sh.getElementById = () => new El("div");
                return sh;
            }
        }
        const textNodesOf = (root) => {
            const list = [];
            const walk = (n) => { for (const c of n.childNodes) { if (c.nodeType === 3) list.push(c); else walk(c); } };
            walk(root);
            return list;
        };
        const mkP = (tag, text, attrs) => { const e = new El(tag, attrs); if (text) e.appendChild(new TextN(text)); return e; };
        const wrapsIn = (root) => root.querySelectorAll('[data-agy-spoiler-wrap="1"]');
        const insideSpoiler = (tn) => { for (let c = tn.parentNode; c && c.nodeType === 1; c = c.parentNode) if (c.getAttribute("data-agy-spoiler") === "1") return true; return false; };

        // ---- DOM fixture ----
        const WIN_PATH = "C:\\Users\\Bob\\Desktop\\a.txt";
        const docEl = new El("html");
        docEl.dataset = { agyPrivacy: "1", agyPrivacyStyle: "blur", agyPrivacyReveal: "modifier", agyPrivacyPaths: "1" };
        const body = new El("body");
        const chatMsg = mkP("p", "Contact user@gmail.com or open " + WIN_PATH + " now and keep reading text.");
        const chatName = mkP("p", "Sent by Alice Demo, thanks");
        const leafOnly = mkP("span", "alice.demo@example.com");
        const longPara = mkP("p", "A".repeat(2500) + " long.user@example.org " + "B".repeat(120));
        const editor = mkP("div", "my mail is typed@gmail.com at C:\\Users\\Bob\\x", { contenteditable: "true" });
        const editorChild = mkP("span", "child@gmail.com");
        editor.appendChild(editorChild);
        const roleBox = mkP("div", "role@gmail.com", { role: "textbox" });
        const inputLike = mkP("textarea", "area@gmail.com");
        const streaming = mkP("p", "streaming ");
        body.append(chatMsg, chatName, leafOnly, longPara, editor, roleBox, inputLike, streaming);
        const editorTextNode = editor.childNodes[0];
        const editorOriginal = editorTextNode.nodeValue;

        const winListeners = new Map();
        const obsCbs = [];
        const sandbox = {
            window: {
                innerWidth: 1280,
                innerHeight: 800,
                addEventListener(ev, fn) { if (!winListeners.has(ev)) winListeners.set(ev, []); winListeners.get(ev).push(fn); },
                removeEventListener() {},
                dispatchEvent(ev) { for (const fn of winListeners.get(ev.type) || []) fn(ev); },
                CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
            },
            document: {
                documentElement: docEl,
                body,
                readyState: "complete",
                visibilityState: "visible",
                createElement: (t) => new El(t),
                createTextNode: (v) => new TextN(v),
                createTreeWalker: (root) => {
                    const list = textNodesOf(root);
                    let i = 0;
                    return { nextNode: () => (i < list.length ? list[i++] : null) };
                },
                getElementById: () => null,
                querySelector: () => null,
                querySelectorAll: () => [],
                addEventListener() {},
                removeEventListener() {},
            },
            NodeFilter: { SHOW_TEXT: 4 },
            WeakMap,
            localStorage: { getItem: () => null, setItem() {} },
            getComputedStyle: () => ({ getPropertyValue: () => "" }),
            MutationObserver: class { constructor(cb) { this._cb = cb; } observe() { obsCbs.push(this._cb); } disconnect() {} takeRecords() { return []; } },
            fetch: (u) => {
                if (String(u || "").includes("/accounts/list")) {
                    return Promise.resolve({ ok: true, json: () => Promise.resolve({ accounts: [{ id: "default", displayName: "Alice Demo", email: "alice.demo@example.com" }] }) });
                }
                return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
            },
            performance: { now: () => 0 },
            requestAnimationFrame: () => 1,
            cancelAnimationFrame() {},
            setTimeout: () => 1,
            clearTimeout() {},
            setInterval: () => 1,
            clearInterval() {},
            console,
            Math, Date, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, Promise, parseInt, parseFloat, isFinite, encodeURIComponent,
        };
        sandbox.window.window = sandbox.window;
        sandbox.window.document = sandbox.document;
        sandbox.globalThis = sandbox;
        vm.runInNewContext(extrasBundle, sandbox, { filename: "agyExtras.privacyEngine.test.js" });
        for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r)); // let /accounts/list resolve -> known displayName
        const fireObs = (records) => obsCbs.forEach((cb) => cb(records));

        // 1. Chat sentence: ONLY e-mail and path are wrapped; surrounding text stays crisp
        assert.strictEqual(chatMsg.getAttribute("data-agy-spoiler"), null, "Chat paragraph must never be blurred as a whole");
        const chatWraps = wrapsIn(chatMsg);
        assert.deepStrictEqual(chatWraps.map((w) => w.textContent), ["user@gmail.com", WIN_PATH], "Only the e-mail and the path must be wrapped, nothing else");
        assert.strictEqual(chatMsg.textContent, "Contact user@gmail.com or open " + WIN_PATH + " now and keep reading text.", "Wrapping must not alter the visible text");
        const plainChat = textNodesOf(chatMsg).filter((t) => !insideSpoiler(t)).map((t) => t.nodeValue);
        assert.deepStrictEqual(plainChat, ["Contact ", " or open ", " now and keep reading text."], "Surrounding sentence text must stay outside any spoiler");

        // 2. Display name inside a sentence (main DOM)
        assert.strictEqual(chatName.getAttribute("data-agy-spoiler"), null);
        assert.deepStrictEqual(wrapsIn(chatName).map((w) => w.textContent), ["Alice Demo"], "Account displayName must be wrapped (and nothing else)");
        assert.strictEqual(textNodesOf(chatName).filter((t) => !insideSpoiler(t)).map((t) => t.nodeValue).join(""), "Sent by , thanks");

        // 3. Leaf element whose entire content is one token is blurred directly; very long paragraphs wrap the token only
        assert.strictEqual(leafOnly.getAttribute("data-agy-spoiler"), "1");
        assert.strictEqual(wrapsIn(leafOnly).length, 0);
        assert.strictEqual(longPara.getAttribute("data-agy-spoiler"), null);
        assert.deepStrictEqual(wrapsIn(longPara).map((w) => w.textContent), ["long.user@example.org"], "Paragraphs > 2000 chars must still hide the token (and only the token)");

        // 4. contenteditable / role=textbox / textarea: NEVER touched (caret + editor state safety)
        const editorKinds = [[editor, "contenteditable"], [roleBox, "role=textbox"], [inputLike, "textarea"]];
        for (const [el, label] of editorKinds) {
            assert.strictEqual(el.getAttribute("data-agy-spoiler"), null, label + " must never get data-agy-spoiler");
            assert.strictEqual(wrapsIn(el).length, 0, label + " must never get spoiler wrappers");
        }
        assert.strictEqual(editorChild.getAttribute("data-agy-spoiler"), null, "Nested nodes of a contenteditable must never be blurred");
        assert.strictEqual(editor.childNodes[0], editorTextNode, "Editor text node identity must be preserved (no replaceChild)");
        assert.strictEqual(editorTextNode.nodeValue, editorOriginal, "Editor text must not be mutated");
        // Typing an e-mail / path in the composer (characterData + childList mutations)
        editorTextNode.nodeValue = "typed.new@gmail.com";
        fireObs([{ type: "characterData", target: editorTextNode }]);
        const typedNode = new TextN("another@gmail.com C:\\Users\\Bob\\y");
        editor.appendChild(typedNode);
        fireObs([{ type: "childList", target: editor, addedNodes: [typedNode] }]);
        fireObs([{ type: "childList", target: body, addedNodes: [editor] }]);
        assert.strictEqual(wrapsIn(editor).length, 0, "Typing inside contenteditable must never create wrappers");
        assert.strictEqual(editor.getAttribute("data-agy-spoiler"), null);
        assert.strictEqual(editorTextNode.nodeValue, "typed.new@gmail.com");
        assert.strictEqual(typedNode.nodeValue, "another@gmail.com C:\\Users\\Bob\\y");
        // Stale blur already present inside an editor is cleared on rescan
        editorChild.setAttribute("data-agy-spoiler", "1");
        sandbox.window.dispatchEvent(new sandbox.window.CustomEvent("agy-privacy-sync", { detail: { privacyMode: true, force: true } }));
        assert.strictEqual(editorChild.getAttribute("data-agy-spoiler"), null, "Stale spoiler inside contenteditable must be removed");

        // 5. Streaming chat: a text node that later receives an e-mail is wrapped at the token (memoized clean nodes are re-checked on value change)
        const streamTn = streaming.childNodes[0];
        fireObs([{ type: "characterData", target: streamTn }]);
        assert.strictEqual(wrapsIn(streaming).length, 0);
        streamTn.nodeValue = "streaming reply to stream.user@gmail.com and more";
        fireObs([{ type: "characterData", target: streamTn }]);
        assert.deepStrictEqual(wrapsIn(streaming).map((w) => w.textContent), ["stream.user@gmail.com"]);
        assert.strictEqual(streamTn.parentNode, streaming, "Original text node must stay attached (React keeps updating it)");
        assert.strictEqual(streamTn.nodeValue, "streaming reply to ", "Original node keeps the crisp prefix");

        // 6. Mask mode: tokens (incl. displayName) masked in normal text, editor still untouched
        docEl.dataset.agyPrivacyStyle = "mask";
        sandbox.window.dispatchEvent(new sandbox.window.CustomEvent("agy-privacy-sync", { detail: { privacyMode: true, privacyHideStyle: "mask" } }));
        assert.strictEqual(wrapsIn(chatMsg).length, 0, "Switching to mask must unwrap blur wrappers");
        const maskedChat = chatMsg.textContent;
        assert(!maskedChat.includes("user@gmail.com") && !maskedChat.includes("Bob"), "Mask mode must hide e-mail and path user: " + maskedChat);
        assert(maskedChat.includes("u••••@••••.com") && maskedChat.includes("~\\Desktop\\a.txt"), "Mask format: " + maskedChat);
        assert(maskedChat.startsWith("Contact ") && maskedChat.endsWith(" now and keep reading text."), "Mask must keep surrounding text intact");
        assert.strictEqual(chatName.textContent, "Sent by A•••• D••••, thanks", "displayName must be masked as A•••• D••••");
        assert.strictEqual(editorTextNode.nodeValue, "typed.new@gmail.com", "Mask mode must not touch contenteditable text");
        assert.strictEqual(typedNode.nodeValue, "another@gmail.com C:\\Users\\Bob\\y", "Mask mode must not touch contenteditable text");
        assert.strictEqual(roleBox.textContent, "role@gmail.com");

        // 7. Disabling Privacy Mode restores the exact original text nodes (normalize)
        docEl.dataset.agyPrivacy = "0";
        sandbox.window.dispatchEvent(new sandbox.window.CustomEvent("agy-privacy-sync", { detail: { privacyMode: false } }));
        assert.strictEqual(chatMsg.textContent, "Contact user@gmail.com or open " + WIN_PATH + " now and keep reading text.");
        assert.strictEqual(chatName.textContent, "Sent by Alice Demo, thanks");
        docEl.dataset.agyPrivacy = "1";
        docEl.dataset.agyPrivacyStyle = "blur";
        sandbox.window.dispatchEvent(new sandbox.window.CustomEvent("agy-privacy-sync", { detail: { privacyMode: true, privacyHideStyle: "blur" } }));
        assert.strictEqual(wrapsIn(chatMsg).length, 2, "Re-enabling blur must wrap tokens again");
        docEl.dataset.agyPrivacy = "0";
        sandbox.window.dispatchEvent(new sandbox.window.CustomEvent("agy-privacy-sync", { detail: { privacyMode: false } }));
        for (const el of [chatMsg, chatName, longPara, streaming]) {
            assert.strictEqual(wrapsIn(el).length, 0, "Disabling privacy must unwrap every spoiler wrapper");
            assert.strictEqual(el.childNodes.length, 1, "unwrap must normalize() back to a single text node");
        }
        assert.strictEqual(leafOnly.getAttribute("data-agy-spoiler"), null);

        // ---- displayName hiding in Shadow DOM (Personalization) & single source of truth ----
        const wpSrc = [
            fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/settingsModal.js"), "utf8"),
            fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/settingsModal.css"), "utf8"),
            fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/modalsAndPopovers.css"), "utf8"),
        ].join("\n");
        assert(/if \(disp\) return maskPrivacyName\(disp\);/.test(wpSrc), "Personalization primary-account option must mask displayName");
        assert(wpSrc.includes('[data-agy-spoiler="1"]') && wpSrc.includes('[data-agy-spoiler-wrap="1"]'), "wallpaperEngine Shadow DOM must style spoiler + wrap");
        assert(extrasBundle.includes("applyElementPrivacyText(titleDiv, primTitle, priv)"), "agyExtras account menu must run displayName through the privacy engine");
        assert(extrasBundle.includes("if (a && a.customLabel) pushName(a.customLabel)"), "agyExtras privacy spoiler engine must track renamed customLabel accounts");
        assert(extrasBundle.includes('[contenteditable="true"]') && extrasBundle.includes('[role="textbox"]'), "agyExtras privacy engine must exclude editors");
        }

        // ---- [AGENT-PULSE & SFX] Agent Pulse composer state machine & Web Audio SFX ----
        {
        console.log("[AGENT-PULSE & SFX] Testing Agent Pulse transitions & Web Audio SFX...");
        const contrastAp = require(path.join(ROOT, "customization/agy/core/colorContrast.js"));
        const sanitizedEx = extrasMod.sanitizeExtrasConfig({
            agentPulse: false,
            sfxEnabled: true,
            sfxVolume: 1.8,
            sfxProfile: "glass",
            sfxTyping: false,
            sfxUiClicks: true,
            sfxAgentEvents: true,
        });
        assert.strictEqual(sanitizedEx.agentPulse, false);
        assert.strictEqual(sanitizedEx.sfxEnabled, true);
        assert.strictEqual(sanitizedEx.sfxVolume, 1, "sfxVolume must clamp to <= 1");
        assert.strictEqual(sanitizedEx.sfxProfile, "glass");
        assert.strictEqual(sanitizedEx.sfxTyping, false);

        const badEx = extrasMod.sanitizeExtrasConfig({ sfxProfile: "airhorn", sfxVolume: "nope", agentPulse: "yes" });
        assert.strictEqual(badEx.sfxProfile, undefined, "Invalid sfxProfile must be dropped by sanitizeExtrasConfig");
        assert.strictEqual(badEx.sfxVolume, undefined, "Non-numeric sfxVolume must be dropped");
        assert.strictEqual(badEx.agentPulse, undefined, "Non-boolean agentPulse must be dropped");

        // Verify real embedded mechanical & CC0/MIT OGG audio samples route (/extras/sfx/:profile/:key)
        assert.strictEqual(typeof extrasMod.handleExtrasSfxRoute, "function", "handleExtrasSfxRoute must be exported");
        let sfxRouteCode = 0, sfxRouteHeaders = null, sfxRouteBody = null;
        const mockSfxRes = {
            writeHead(code, hdrs) { sfxRouteCode = code; sfxRouteHeaders = hdrs || {}; },
            end(body) { sfxRouteBody = body; },
        };
        const sfxProfiles = ["soft", "glass", "minimal"];
        const sfxKeys = ["type", "type2", "type3", "space", "enter", "ui", "send", "agentWait", "agentDone"];
        const sfxDigests = new Set();
        const cryptoSfx = require("crypto");
        for (const prof of sfxProfiles) {
            for (const key of sfxKeys) {
                sfxRouteCode = 0; sfxRouteHeaders = null; sfxRouteBody = null;
                assert.strictEqual(
                    extrasMod.handleExtrasSfxRoute({ reqUrl: new URL(`http://127.0.0.1/extras/sfx/${prof}/${key}`), req: { method: "GET" }, res: mockSfxRes }),
                    true,
                    `Route /extras/sfx/${prof}/${key} must be handled`
                );
                assert.strictEqual(sfxRouteCode, 200, `${prof}/${key} must return 200`);
                assert.strictEqual(sfxRouteHeaders["Content-Type"], "audio/ogg", `${prof}/${key} must serve audio/ogg`);
                assert(Buffer.isBuffer(sfxRouteBody) && sfxRouteBody.length > 512 && sfxRouteBody.slice(0, 4).toString("ascii") === "OggS", `${prof}/${key} must be a valid OGG Vorbis sample`);
                sfxDigests.add(cryptoSfx.createHash("sha256").update(sfxRouteBody).digest("hex"));
            }
        }
        assert.strictEqual(sfxDigests.size, 27, "All 27 SFX samples across 3 profiles must be unique real recordings");
        assert.strictEqual(extrasMod.handleExtrasSfxRoute({ reqUrl: new URL("http://127.0.0.1/extras/sfx/bad/key"), req: { method: "GET" }, res: mockSfxRes }), true);
        assert.strictEqual(sfxRouteCode, 404);

        // Verify removed SFX "Test" button & clean profile-click preview
        const modalHtmlSfx = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/views/settingsModal.html"), "utf8");
        const modalJsSfx = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/settingsModal.js"), "utf8");
        assert(!modalHtmlSfx.includes("btn-w-sfx-test") && !modalHtmlSfx.includes("lbl-w-sfx-test"), "Settings modal HTML must NOT contain removed #btn-w-sfx-test button");
        assert(!modalJsSfx.includes("btn-w-sfx-test") && !modalJsSfx.includes("lbl-w-sfx-test"), "Settings modal JS must NOT reference removed #btn-w-sfx-test button");
        assert(modalJsSfx.includes('new CustomEvent("agy-sfx-test", { detail: { profile: prof, kind: "profile" } })'), "Clicking profile segment must trigger single profile preview");

        // VM behavioral test for Agent Pulse + SFX
        const sfxOps = { ctxCreated: 0, oscStarted: 0, bufStarted: 0, decoded: 0, createBufCalls: 0, fetches: [] };
        class MockSfxAudioCtx {
            constructor() { this.state = "running"; this.sampleRate = 44100; this.currentTime = 0; this.destination = {}; sfxOps.ctxCreated++; }
            createBuffer(ch, len) { sfxOps.createBufCalls++; return { getChannelData: () => new Float32Array(len) }; }
            decodeAudioData() { sfxOps.decoded++; return Promise.resolve({ duration: 0.08, getChannelData: () => new Float32Array(128) }); }
            createOscillator() {
                return {
                    type: "", frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
                    connect() {}, start() { sfxOps.oscStarted++; }, stop() {}, disconnect() {}, onended: null,
                };
            }
            createBufferSource() { return { buffer: null, playbackRate: { setValueAtTime() {} }, connect() {}, start() { sfxOps.bufStarted++; }, stop() {}, disconnect() {}, onended: null }; }
            createBiquadFilter() { return { type: "", frequency: { setValueAtTime() {} }, Q: { setValueAtTime() {} }, connect() {}, disconnect() {} }; }
            createGain() { return { gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {}, disconnect() {} }; }
            resume() { return Promise.resolve(); }
            close() { this.state = "closed"; return Promise.resolve(); }
        }
        const matchSimplePulse = (el, s) => {
            if (!el || el.nodeType !== 1) return false;
            s = s.trim();
            if (!s) return false;
            if (s === "aside") return el.tagName === "ASIDE";
            if (s === "nav") return el.tagName === "NAV";
            if (s === "main") return el.tagName === "MAIN";
            if (s === "section") return el.tagName === "SECTION";
            if (s === "button") return el.tagName === "BUTTON";
            if (s === "#agy-wp-shadow-host") return el.id === "agy-wp-shadow-host";
            if (s === "#seg-w-sfx-profile") return el.id === "seg-w-sfx-profile";
            if (s === "[data-sfxprofile]") return el.hasAttribute("data-sfxprofile");
            if (s === ".surface-composer") return (el.className || "").split(/\s+/).includes("surface-composer");
            if (s === ".surface-composer[data-agent-busy=\"true\"]") return matchSimplePulse(el, ".surface-composer") && el._attrs["data-agent-busy"] === "true";
            if (s === ".surface-composer[aria-busy=\"true\"]") return matchSimplePulse(el, ".surface-composer") && el._attrs["aria-busy"] === "true";
            if (s === '[data-testid*="composer"]') return String(el._attrs["data-testid"] || "").includes("composer");
            if (s === 'button[data-testid="input-cancel-button"]') return el.tagName === "BUTTON" && el._attrs["data-testid"] === "input-cancel-button";
            if (s === 'button[data-tooltip-id="input-send-button-cancel-tooltip"]') return el.tagName === "BUTTON" && el._attrs["data-tooltip-id"] === "input-send-button-cancel-tooltip";
            if (s === '[data-testid="agent-loading"]') return el._attrs["data-testid"] === "agent-loading";
            if (s === '[data-testid="send-button-pending"]') return el._attrs["data-testid"] === "send-button-pending";
            if (s === '[data-testid="cancel-button"]' || s === 'button[data-testid="cancel-button"]') return el._attrs["data-testid"] === "cancel-button";
            if (s === '[data-testid*="cancel"]') return String(el._attrs["data-testid"] || "").includes("cancel");
            if (s === 'button[data-testid="approve-command"]') return el.tagName === "BUTTON" && el._attrs["data-testid"] === "approve-command";
            if (s === 'button[data-testid="approve-button"]') return el.tagName === "BUTTON" && el._attrs["data-testid"] === "approve-button";
            if (s === 'button[data-testid^="approve-"]') return el.tagName === "BUTTON" && String(el._attrs["data-testid"] || "").startsWith("approve-");
            if (s === 'button[data-testid="subagent-approve"]') return el.tagName === "BUTTON" && el._attrs["data-testid"] === "subagent-approve";
            if (s === 'button[data-testid*="approve"]' || s === '[data-testid*="approve"]') return el.tagName === "BUTTON" && String(el._attrs["data-testid"] || "").includes("approve");
            if (s === 'button[data-testid*="allow"]') return el.tagName === "BUTTON" && String(el._attrs["data-testid"] || "").includes("allow");
            if (s === '[data-main-content-body]') return el.hasAttribute("data-main-content-body");
            if (s === '[data-tiling-pane]') return el.hasAttribute("data-tiling-pane");
            if (s === '[data-pane-id]') return el.hasAttribute("data-pane-id");
            if (s === "[data-testid='settings-sidebar']" || s === '[data-testid="settings-sidebar"]') return el._attrs["data-testid"] === "settings-sidebar";
            if (s === "[data-testid='declared-permissions-modal']" || s === '[data-testid="declared-permissions-modal"]') return el._attrs["data-testid"] === "declared-permissions-modal";
            if (s === "[data-testid='permission-details-toggle']" || s === '[data-testid="permission-details-toggle"]') return el._attrs["data-testid"] === "permission-details-toggle";
            if (s === "[data-testid='sidecar-action-manage-permissions']" || s === '[data-testid="sidecar-action-manage-permissions"]') return el._attrs["data-testid"] === "sidecar-action-manage-permissions";
            if (s === "[data-testid='agent-sidebar']" || s === '[data-testid="agent-sidebar"]') return el._attrs["data-testid"] === "agent-sidebar";
            if (s === '[data-testid*="settings"]') return String(el._attrs["data-testid"] || "").includes("settings");
            if (s === '[data-testid*="sidebar"]') return String(el._attrs["data-testid"] || "").includes("sidebar");
            if (s === '[data-testid*="chat-pane"]' || s === '[data-testid*="conversation"]') return String(el._attrs["data-testid"] || "").includes("chat-pane") || String(el._attrs["data-testid"] || "").includes("conversation");
            if (s === ".seg-btn") return (el.className || "").split(/\s+/).includes("seg-btn");
            if (s === '[data-agy-agent-error="1"]') return el._attrs["data-agy-agent-error"] === "1";
            if (s === '[data-agy-agent-busy="1"]') return el._attrs["data-agy-agent-busy"] === "1";
            if (s === '[role="textbox"][contenteditable="true"]') return el._attrs.role === "textbox" && el._attrs.contenteditable === "true";
            return false;
        };
        const matchCls = (el, sel) => {
            if (!el || el.nodeType !== 1 || !sel) return false;
            return sel.split(",").map((s) => s.trim()).filter(Boolean).some((chain) => {
                const parts = chain.split(/\s+/).filter(Boolean);
                if (!parts.length) return false;
                if (!matchSimplePulse(el, parts[parts.length - 1])) return false;
                let cur = el.parentElement;
                for (let i = parts.length - 2; i >= 0; i--) {
                    while (cur && !matchSimplePulse(cur, parts[i])) cur = cur.parentElement;
                    if (!cur) return false;
                    cur = cur.parentElement;
                }
                return true;
            });
        };
        const mkPulseEl = (tag, opts = {}) => {
            const attrs = Object.assign({}, opts.attrs || {});
            const stMap = new Map();
            const el = {
                nodeType: 1, tagName: tag.toUpperCase(), id: opts.id || "", className: (opts.classes || []).join(" "),
                children: [], childNodes: [], parentElement: null, parentNode: null, _attrs: attrs,
                innerHTML: "", textContent: "", isConnected: true,
                disabled: false, hidden: false,
                style: {
                    setProperty(k, v) { stMap.set(k, String(v)); },
                    getPropertyValue(k) { return stMap.get(k) || ""; },
                    removeProperty(k) { stMap.delete(k); },
                },
                classList: { contains: (c) => (el.className || "").split(/\s+/).includes(c), toggle() {}, add() {}, remove() {} },
                setAttribute(k, v) { this._attrs[k] = String(v); if (k === "class") this.className = String(v); if (k === "id") this.id = String(v); },
                getAttribute(k) { return Object.prototype.hasOwnProperty.call(this._attrs, k) ? this._attrs[k] : null; },
                removeAttribute(k) { delete this._attrs[k]; },
                hasAttribute(k) { return Object.prototype.hasOwnProperty.call(this._attrs, k); },
                appendChild(c) { if (c && typeof c === "object") { c.parentElement = this; c.parentNode = this; this.children.push(c); this.childNodes.push(c); } return c; },
                append(...ns) { for (const n of ns) if (n && typeof n === "object") this.appendChild(n); },
                prepend(...ns) { for (let i = ns.length - 1; i >= 0; i--) { const n = ns[i]; if (n && typeof n === "object") { n.parentElement = this; n.parentNode = this; this.children.unshift(n); this.childNodes.unshift(n); } } },
                insertBefore(n, ref) {
                    if (!n || typeof n !== "object") return n;
                    n.parentElement = this;
                    n.parentNode = this;
                    const idx = ref ? this.children.indexOf(ref) : -1;
                    if (idx < 0) { this.children.push(n); this.childNodes.push(n); }
                    else { this.children.splice(idx, 0, n); this.childNodes.splice(idx, 0, n); }
                    return n;
                },
                get previousElementSibling() {
                    if (!this.parentElement) return null;
                    const idx = this.parentElement.children.indexOf(this);
                    return idx > 0 ? this.parentElement.children[idx - 1] : null;
                },
                remove() { if (this.parentElement) { this.parentElement.children = this.parentElement.children.filter((x) => x !== this); this.parentElement = null; } },
                contains(n) { for (let p = n; p; p = p.parentElement) if (p === this) return true; return false; },
                closest(sel) { for (let p = this; p && p.nodeType === 1; p = p.parentElement) { if (matchCls(p, sel)) return p; } return null; },
                matches(sel) { return matchCls(this, sel); },
                querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
                querySelectorAll(sel) {
                    const out = [];
                    const walk = (n) => {
                        for (const c of n.children || []) {
                            if (matchCls(c, sel)) out.push(c);
                            walk(c);
                        }
                    };
                    walk(this);
                    return out;
                },
                addEventListener() {},
                removeEventListener() {},
                getBoundingClientRect: () => ({ top: 0, bottom: 32, left: 0, right: 300, width: 300, height: 32 }),
                attachShadow() {
                    const sr = mkPulseEl("shadow");
                    sr.querySelector = () => mkPulseEl("div");
                    sr.getElementById = () => mkPulseEl("div");
                    sr.querySelectorAll = () => [];
                    this.shadowRoot = sr;
                    return sr;
                },
            };
            if (opts.id) el._attrs.id = opts.id;
            return el;
        };
        const htmlAp = mkPulseEl("html");
        const headAp = mkPulseEl("head");
        const bodyAp = mkPulseEl("body");
        htmlAp.appendChild(headAp);
        htmlAp.appendChild(bodyAp);
        const rootAp = mkPulseEl("div", { id: "root" });
        const activePaneAp = mkPulseEl("main", { attrs: { "data-main-content-body": "1", "data-testid": "chat-pane-active" } });
        const composerAp = mkPulseEl("div", { classes: ["surface-composer"] });
        const editorAp = mkPulseEl("div", { attrs: { contenteditable: "true", role: "textbox" } });
        const segBtnAp = mkPulseEl("button", { classes: ["seg-btn"] });
        composerAp.appendChild(editorAp);
        activePaneAp.appendChild(composerAp);
        rootAp.appendChild(activePaneAp);
        bodyAp.appendChild(rootAp);
        bodyAp.appendChild(segBtnAp);

        const winEvsAp = new Map();
        const timersAp = [];
        const extrasBundleAp = buildExtrasClientJs("default", 12345, "tok_ap");
        const sbAp = {
            window: {
                innerWidth: 1280, innerHeight: 800,
                AudioContext: MockSfxAudioCtx,
                addEventListener(t, fn) { if (!winEvsAp.has(t)) winEvsAp.set(t, []); winEvsAp.get(t).push(fn); },
                removeEventListener() {},
                dispatchEvent(e) { (winEvsAp.get(e.type) || []).forEach((fn) => fn(e)); },
                CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
            },
            CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
            AudioContext: MockSfxAudioCtx,
            document: {
                documentElement: htmlAp, head: headAp, body: bodyAp, hidden: false, visibilityState: "visible",
                createElement: (t) => mkPulseEl(t),
                getElementById: (id) => {
                    const walk = (n) => {
                        if (n.id === id) return n;
                        for (const c of n.children || []) { const f = walk(c); if (f) return f; }
                        return null;
                    };
                    return walk(htmlAp);
                },
                querySelector: (sel) => htmlAp.querySelector(sel),
                querySelectorAll: (sel) => htmlAp.querySelectorAll(sel),
                addEventListener() {},
                createTreeWalker: () => ({ nextNode: () => null }),
            },
            __AgyContrast: contrastAp,
            NodeFilter: { SHOW_TEXT: 4 },
            WeakMap,
            getComputedStyle: (el) => ({
                display: el?.style?.display || "block",
                visibility: el?.style?.visibility || "visible",
                opacity: el?.style?.opacity || "1",
                getPropertyValue: (k) => (el?.style?.getPropertyValue ? el.style.getPropertyValue(k) : ""),
            }),
            performance: { now: () => 0 },
            localStorage: { getItem: () => null, setItem() {} },
            MutationObserver: class { observe() {} takeRecords() { return []; } },
            EventSource: class { addEventListener() {} close() {} },
            fetch: (url) => {
                sfxOps.fetches.push(String(url));
                if (String(url).includes("/extras/sfx/")) {
                    return Promise.resolve({
                        ok: true,
                        arrayBuffer: () => Promise.resolve(new Uint8Array([0x4f, 0x67, 0x67, 0x53]).buffer),
                    });
                }
                return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
            },
            requestAnimationFrame: (fn) => { fn(); return 1; },
            setTimeout: (fn, ms) => { timersAp.push({ fn, ms, cleared: false }); return timersAp.length; },
            clearTimeout(id) { if (timersAp[id - 1]) timersAp[id - 1].cleared = true; },
            setInterval: () => 1, clearInterval() {},
            console, Math, Date, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, Promise, Float32Array, parseInt, parseFloat, isFinite, encodeURIComponent,
        };
        sbAp.window.window = sbAp.window;
        sbAp.window.document = sbAp.document;
        sbAp.window.getComputedStyle = sbAp.getComputedStyle;
        sbAp.globalThis = sbAp;
        vm.runInNewContext(extrasBundleAp, sbAp, { filename: "agyExtras.pulseAndSfx.test.js" });

        const exApi = sbAp.window.__agyExtrasApi;
        assert(exApi && typeof exApi.syncAgentPulseState === "function", "__agyExtrasApi must be exposed");
        assert.strictEqual(typeof exApi.isNodeVisibleQuick, "function", "isNodeVisibleQuick must be exposed for testing");
        assert.strictEqual(composerAp.getAttribute("data-agy-agent-pulse"), "1", "Agent Pulse must be enabled by default");
        assert.strictEqual(composerAp.getAttribute("data-agy-agent-state"), "idle");
        assert(sbAp.document.getElementById("agy-agent-pulse-fallback-css"), "Fallback Agent Pulse CSS must inject cleanly");

        // Verify isNodeVisibleQuick checks ancestor hidden/aria-hidden, computed display/visibility, and 0x0 rect
        const visParent = mkPulseEl("div");
        const visChild = mkPulseEl("button");
        visParent.appendChild(visChild);
        bodyAp.appendChild(visParent);
        assert.strictEqual(exApi.isNodeVisibleQuick(visChild), true, "Connected visible element must return true");
        visParent.setAttribute("aria-hidden", "true");
        assert.strictEqual(exApi.isNodeVisibleQuick(visChild), false, "Descendant of aria-hidden=true must NOT be visible");
        visParent.removeAttribute("aria-hidden");
        visParent.style.display = "none";
        assert.strictEqual(exApi.isNodeVisibleQuick(visChild), false, "Descendant of display:none must NOT be visible");
        visParent.style.display = "";
        visChild.getBoundingClientRect = () => ({ top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 });
        assert.strictEqual(exApi.isNodeVisibleQuick(visChild), false, "Zero-sized element must NOT be visible");
        visParent.remove();

        // False-positive isolation: settings / permissions / sidebar / hidden / inactive-pane buttons MUST NOT trigger waiting!
        const settingsWrap = mkPulseEl("div", { attrs: { "data-testid": "settings-sidebar" } });
        const permToggle = mkPulseEl("button", { attrs: { "data-testid": "permission-details-toggle" } });
        permToggle.textContent = "Allow";
        settingsWrap.appendChild(permToggle);
        const sidebarWrap = mkPulseEl("aside", { attrs: { "data-testid": "agent-sidebar" } });
        const subagentApprove = mkPulseEl("button", { attrs: { "data-testid": "subagent-approve" } });
        subagentApprove.textContent = "Approve";
        sidebarWrap.appendChild(subagentApprove);
        const hiddenApproveWrap = mkPulseEl("div", { attrs: { "aria-hidden": "true" } });
        const hiddenApproveBtn = mkPulseEl("button", { attrs: { "data-testid": "approve-command" } });
        hiddenApproveWrap.appendChild(hiddenApproveBtn);
        const otherPane = mkPulseEl("section", { attrs: { "data-testid": "chat-pane-other" } });
        const otherApproveBtn = mkPulseEl("button", { attrs: { "data-testid": "approve-command" } });
        otherPane.appendChild(otherApproveBtn);
        bodyAp.append(settingsWrap, sidebarWrap, otherPane);
        activePaneAp.appendChild(hiddenApproveWrap);
        assert.strictEqual(exApi.syncAgentPulseState(), "idle", "Settings/sidebar/hidden/other-pane approve buttons must NEVER stick Agent Pulse in waiting");
        assert.strictEqual(composerAp.getAttribute("data-agy-agent-state"), "idle");
        settingsWrap.remove();
        sidebarWrap.remove();
        hiddenApproveWrap.remove();
        otherPane.remove();

        // Real active-chat cancel button -> working
        const cancelBtn = mkPulseEl("button", { attrs: { "data-testid": "input-cancel-button", "data-tooltip-id": "input-send-button-cancel-tooltip" } });
        composerAp.appendChild(cancelBtn);
        assert.strictEqual(exApi.syncAgentPulseState(), "working", "Active cancel button in composer must transition Agent Pulse to working");
        assert.strictEqual(composerAp.getAttribute("data-agy-agent-state"), "working");

        // Real active-chat approval button inside active pane -> waiting
        const approveBtn = mkPulseEl("button", { attrs: { "data-testid": "approve-command" } });
        activePaneAp.appendChild(approveBtn);
        assert.strictEqual(exApi.syncAgentPulseState(), "waiting", "Visible approval button in active pane must transition Agent Pulse to waiting");
        assert.strictEqual(composerAp.getAttribute("data-agy-agent-state"), "waiting");

        approveBtn.remove();
        cancelBtn.remove();
        assert.strictEqual(exApi.syncAgentPulseState(), "complete", "Finishing working/waiting must enter 1.2s complete pulse");
        assert.strictEqual(composerAp.getAttribute("data-agy-agent-state"), "complete");
        const finishTimer = timersAp.find((t) => t.ms === 1200 && !t.cleared);
        assert(finishTimer, "Completion pulse must schedule 1200ms timer back to idle");
        finishTimer.fn();
        assert.strictEqual(exApi.getAgentPulseState(), "idle");
        assert.strictEqual(composerAp.getAttribute("data-agy-agent-state"), "idle");

        // Store-driven state via React fiber (CascadeContext + Redux store) + chat switch reset (must NOT false-fire complete/agentDone on chat switch)
        let mockAgentState = { conversationId: "conv-alpha", status: 2 };
        let mockReduxState = {
            trajectorySummaries: { summaries: { "conv-alpha": { status: 2, waitingSteps: [] } } },
        };
        const mockCascadeVal = {
            cascadeContext: { state: { agentStateProvider: { getState: () => mockAgentState } } },
        };
        composerAp.__reactFiber$test = { return: { memoizedProps: { value: mockCascadeVal } } };
        rootAp.__reactFiber$test = { memoizedProps: { store: { getState: () => mockReduxState } } };
        assert.strictEqual(exApi.syncAgentPulseState(), "working", "Redux/Cascade status=2 (RUNNING) must set working");
        mockReduxState = {
            trajectorySummaries: { summaries: { "conv-alpha": { status: 2, waitingSteps: [{ id: "w1" }] } } },
        };
        assert.strictEqual(exApi.syncAgentPulseState(), "waiting", "Active conversation waitingSteps must set waiting");
        // Switch to empty/new chat -> must reset straight to idle (NO complete pulse!)
        mockAgentState = { conversationId: "conv-beta", status: 1 };
        mockReduxState = {
            trajectorySummaries: { summaries: { "conv-alpha": { status: 2, waitingSteps: [{ id: "w1" }] }, "conv-beta": { status: 1, waitingSteps: [] } } },
        };
        assert.strictEqual(exApi.syncAgentPulseState(), "idle", "Switching to idle chat must reset straight to idle without sticking on conv-alpha waitingSteps or firing complete");
        assert.strictEqual(composerAp.getAttribute("data-agy-agent-state"), "idle");
        delete composerAp.__reactFiber$test;
        delete rootAp.__reactFiber$test;

        // Wallpaper/visual sync must clear transient complete/error state cleanly
        const cancelBtn2 = mkPulseEl("button", { attrs: { "data-testid": "input-cancel-button" } });
        composerAp.appendChild(cancelBtn2);
        assert.strictEqual(exApi.syncAgentPulseState(), "working");
        cancelBtn2.remove();
        assert.strictEqual(exApi.syncAgentPulseState(), "complete");
        sbAp.window.dispatchEvent(new sbAp.window.CustomEvent("agy-visual-sync", { detail: {} }));
        assert.strictEqual(exApi.getAgentPulseState(), "idle", "agy-visual-sync must reset transient pulse timers cleanly");
        assert.strictEqual(composerAp.getAttribute("data-agy-agent-state"), "idle");

        sbAp.window.dispatchEvent(new sbAp.window.CustomEvent("agy-extras-pref", { detail: { agentPulse: false } }));
        assert.strictEqual(composerAp.getAttribute("data-agy-agent-pulse"), null, "Disabling agentPulse must remove composer pulse attribute");

        // Enable SFX and test typing throttling, UI clicks, send, sample preloading, single profile preview & inactive-tab mute
        sbAp.window.dispatchEvent(new sbAp.window.CustomEvent("agy-extras-pref", {
            detail: { agentPulse: true, sfxEnabled: true, sfxProfile: "soft", sfxVolume: 0.6 },
        }));
        for (let i = 0; i < 6; i++) await Promise.resolve();
        exApi.resetSfxStats();
        const emitWin = (t, ev) => (winEvsAp.get(t) || []).forEach((fn) => fn(ev));
        emitWin("keydown", { key: "a", composedPath: () => [editorAp, composerAp, activePaneAp, bodyAp] });
        emitWin("keydown", { key: "b", composedPath: () => [editorAp, composerAp, activePaneAp, bodyAp] });
        assert.strictEqual(exApi.getSfxStats().byKind.type, 1, "Rapid burst typing must throttle to max 1 sound per 24ms");
        emitWin("keydown", { key: "Enter", composedPath: () => [editorAp, composerAp, activePaneAp, bodyAp] });
        assert.strictEqual(exApi.getSfxStats().byKind.send, 1, "Enter in composer must play send cue");
        emitWin("pointerdown", { button: 0, composedPath: () => [segBtnAp, bodyAp] });
        assert.strictEqual(exApi.getSfxStats().byKind.ui, 1, "Clicking interactive UI control must play ui click cue");
        // Clicking SFX profile segment button must NOT double-trigger generic pointer ui sound
        const profBtnAp = mkPulseEl("button", { classes: ["seg-btn"], attrs: { "data-sfxprofile": "glass" } });
        const profSegAp = mkPulseEl("div", { id: "seg-w-sfx-profile" });
        profSegAp.appendChild(profBtnAp);
        emitWin("pointerdown", { button: 0, composedPath: () => [profBtnAp, profSegAp, bodyAp] });
        assert.strictEqual(exApi.getSfxStats().byKind.ui, 1, "Clicking #seg-w-sfx-profile must not double-trigger generic ui click SFX");
        for (let i = 0; i < 6; i++) await Promise.resolve();
        assert.strictEqual(sfxOps.oscStarted, 0, "SFX must NEVER use 8-bit oscillator tones");
        assert.strictEqual(sfxOps.createBufCalls, 0, "SFX must NEVER play synthetic noise fallback buffer");
        assert(sfxOps.ctxCreated === 1 && sfxOps.bufStarted >= 2 && sfxOps.decoded >= 1 && sfxOps.fetches.some((u) => u.includes("/extras/sfx/soft/")), "SFX must preload & play decoded audio samples via shared AudioContext");

        // Profile preview must play EXACTLY ONE clean sample (no 4-sound timeout cascade)
        const bufBeforeTest = sfxOps.bufStarted;
        const timersBeforeTest = timersAp.length;
        sbAp.window.dispatchEvent(new sbAp.window.CustomEvent("agy-sfx-test", { detail: { profile: "glass", kind: "profile" } }));
        await new Promise((r) => setImmediate(r));
        assert.strictEqual(sfxOps.bufStarted - bufBeforeTest, 1, "agy-sfx-test must play exactly 1 clean keystroke sample");
        assert.strictEqual(timersAp.length, timersBeforeTest, "agy-sfx-test must NOT schedule multi-sound timeout cascades");
        assert.strictEqual(sfxOps.oscStarted, 0, "SFX profile preview must use zero oscillators");

        // Background tab silence guard
        sbAp.window.dispatchEvent(new sbAp.window.CustomEvent("agy-tab-visibility", { detail: { visible: false } }));
        const totalBeforeBg = exApi.getSfxStats().total;
        emitWin("pointerdown", { button: 0, composedPath: () => [segBtnAp, bodyAp] });
        assert.strictEqual(exApi.getSfxStats().total, totalBeforeBg, "Inactive tab must NEVER play SFX sounds");

        // Context word count regex fix (/\s+/ instead of /s+/)
        const ctxSrcCheck = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/contextAndSidebar.js"), "utf8");
        assert(!ctxSrcCheck.includes("rawText.split(/s+/)") && ctxSrcCheck.includes("rawText.split(/\\s+/)"), "getLiveContextInfo must split words on /\\s+/ rather than literal 's'");
        assert(!ctxSrcCheck.includes(".replace(/s+/g,") && ctxSrcCheck.includes(".replace(/\\s+/g,"), "getLiveContextInfo modelLabel normalization must collapse whitespace with /\\s+/g");

        // [DEEP-AUDIT] contextAndSidebar lifecycle cleanup on pagehide, zero read-write thrashing in syncComposerActionSpacing & mid-await loopback cancellation
        {
            const exModA = require(path.join(ROOT, "customization/agy/plugins/extrasPlugin.js"));
            const clearedIntervals = [];
            const activeIntervals = [];
            const pageHideListeners = [];
            let styleOpLog = [];
            const mkCompEl = (tag, opts = {}) => {
                const smap = new Map(opts.styles || []);
                const ch = [];
                const el = {
                    nodeType: 1, tagName: tag.toUpperCase(), id: opts.id || "",
                    parentElement: null, children: ch, childNodes: ch, dataset: {}, isConnected: true,
                    style: {
                        setProperty(k, v) { styleOpLog.push(`write:${opts.id || tag}:${k}`); smap.set(k, String(v)); },
                        getPropertyValue(k) { return smap.get(k) || ""; },
                        removeProperty(k) { smap.delete(k); },
                    },
                    classList: { contains: () => false, toggle() {}, add() {}, remove() {} },
                    setAttribute() {}, getAttribute: () => null, removeAttribute() {}, hasAttribute: () => false,
                    appendChild(c) { c.parentElement = this; ch.push(c); return c; },
                    append(...items) { for (const c of items) { if (c && typeof c === "object") { c.parentElement = this; ch.push(c); } } },
                    prepend(...items) { for (const c of items) { if (c && typeof c === "object") { c.parentElement = this; ch.unshift(c); } } },
                    remove() {},
                    replaceChildren() { ch.length = 0; },
                    closest: () => null, matches: () => false, querySelector: () => mkCompEl("div"), querySelectorAll: () => [],
                    addEventListener() {}, removeEventListener() {},
                    getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 28 }),
                    attachShadow() { const sr = mkCompEl("sr"); this.shadowRoot = sr; return sr; },
                };
                return el;
            };
            const docRootA = mkCompEl("html");
            const bodyA = mkCompEl("body");
            const parentAct = mkCompEl("div", { id: "actions" });
            const child1 = mkCompEl("button", { id: "c1" });
            const child2 = mkCompEl("button", { id: "c2" });
            const ringA = mkCompEl("div", { id: "agy-ctx-ring" });
            parentAct.appendChild(child1);
            parentAct.appendChild(ringA);
            parentAct.appendChild(child2);

            const docA = {
                documentElement: docRootA, head: mkCompEl("head"), body: bodyA,
                hidden: false, visibilityState: "visible",
                createElement: (t) => mkCompEl(t),
                getElementById: (id) => (id === "agy-ctx-ring" ? ringA : null),
                querySelector: () => null, querySelectorAll: () => [], addEventListener() {},
            };
            let resolveResume = null;
            let ctxClosed = 0;
            let tracksStopped = 0;
            const winEvsA = new Map();
            const winA = {
                document: docA, innerWidth: 1280, innerHeight: 800,
                AudioContext: class {
                    constructor() { this.state = "suspended"; }
                    resume() { return new Promise((res) => { resolveResume = res; }); }
                    createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
                    createAnalyser() { return { fftSize: 256, frequencyBinCount: 128 }; }
                    close() { ctxClosed++; }
                },
                addEventListener(t, fn) {
                    if (!winEvsA.has(t)) winEvsA.set(t, []);
                    winEvsA.get(t).push(fn);
                    if (t === "pagehide") pageHideListeners.push(fn);
                },
                removeEventListener(t, fn) {
                    const arr = winEvsA.get(t);
                    if (arr) winEvsA.set(t, arr.filter((x) => x !== fn));
                },
                dispatchEvent(ev) {
                    for (const fn of winEvsA.get(ev?.type) || []) fn(ev);
                },
                CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
                __AGY_EXTRAS_BOOT__: { profile: "default", port: 0, apiToken: "", mediaEnabled: true, contextEnabled: true, accountsEnabled: true },
            };
            winA.window = winA;
            let moCreatedA = 0;
            let moDisconnectedA = 0;
            const sbA = vm.createContext({
                window: winA, document: docA,
                getComputedStyle: (el) => {
                    styleOpLog.push(`read:${el?.id || "el"}`);
                    return { columnGap: "6px", marginLeft: "4px", marginRight: "4px", getPropertyValue: () => "" };
                },
                performance: { now: () => Date.now() },
                localStorage: { getItem: () => null, setItem() {} },
                fetch: () => Promise.resolve({ json: () => Promise.resolve({}) }),
                EventSource: function () { return { addEventListener() {}, close() {} }; },
                MutationObserver: function () { moCreatedA++; return { observe() {}, disconnect() { moDisconnectedA++; }, takeRecords() { return []; } }; },
                CustomEvent: winA.CustomEvent,
                setTimeout: () => 0, clearTimeout() {},
                setInterval: () => { const id = activeIntervals.length + 1; activeIntervals.push(id); return id; },
                clearInterval: (id) => { clearedIntervals.push(id); },
                requestAnimationFrame: () => 1, cancelAnimationFrame() {},
                navigator: {
                    mediaDevices: {
                        getDisplayMedia: async () => ({
                            getVideoTracks: () => [],
                            getAudioTracks: () => [{ stop: () => { tracksStopped++; } }],
                            getTracks: () => [{ stop: () => { tracksStopped++; } }],
                        }),
                    },
                },
                Uint8Array, Float32Array, Math, Number, String, Boolean, Array, Object, Set, Map, WeakMap, JSON, Promise, RegExp, Date, Error, encodeURIComponent,
            });
            sbA.self = winA;
            const scriptA = exModA.buildExtrasClientJs("default", 0, "");
            vm.runInContext(scriptA, sbA);

            // 1) Batched reads before writes in syncComposerActionSpacing
            styleOpLog = [];
            sbA.window.__agyExtrasApi.syncComposerActionSpacing(ringA, null);
            const firstMarginWriteIdx = styleOpLog.findIndex((s) => s.startsWith("write:c"));
            const lastReadIdx = styleOpLog.map((s, i) => (s.startsWith("read:") ? i : -1)).reduce((a, b) => Math.max(a, b), -1);
            assert(firstMarginWriteIdx > lastReadIdx && firstMarginWriteIdx >= 0, `syncComposerActionSpacing must batch ALL reads before child margin writes (${JSON.stringify(styleOpLog)})`);

            // 2) Loopback capture mid-await cancellation + interval cleanup on pagehide
            sbA.window.__agyPlayerApi.applyIncomingMediaStatus({ title: "T", artist: "A", status: "Playing", dur: 100, pos: 1 });
            sbA.window.dispatchEvent(new sbA.window.CustomEvent("agy-audio-capture-owner", { detail: { allowed: true } }));
            await new Promise((r) => setTimeout(r, 20));
            assert(typeof resolveResume === "function", "startWindowsLoopbackCapture should reach ctx.resume()");
            pageHideListeners.forEach((fn) => fn());
            assert.deepStrictEqual(clearedIntervals.sort(), activeIntervals.sort(), "pagehide must clear ALL boot intervals (agentPulse + 2500ms sync)");
            if (moCreatedA > 0) assert(moDisconnectedA >= 1, "pagehide must disconnect active MutationObservers");
            resolveResume();
            await new Promise((r) => setTimeout(r, 20));
            assert.strictEqual(ctxClosed, 1, "ctx.resume() finishing after pagehide must close AudioContext immediately");
            assert(tracksStopped >= 1, "ctx.resume() finishing after pagehide must stop captured audio tracks");
            assert(scriptA.includes("else if (EXT_CONTEXT_ENABLED && exState.showContextRing && ringEl && ringEl.isConnected) updateContextRingUi();"), "2500ms sidebar interval must keep refreshing live context ring progress when ring is connected");

            // P1-03 & P1-20: lowercase c:\users path masking/spoilers, offset-0 React splitText safety, and initialPrivacy.privacyHidePaths -> agyPrivacyPaths
            const mkPrivNode = (tag) => {
                const classes = new Set();
                const attrs = new Map();
                const children = [];
                const el = {
                    nodeType: 1,
                    tagName: tag.toUpperCase(),
                    children,
                    parentNode: null,
                    parentElement: null,
                    dataset: {},
                    style: { setProperty() {}, getPropertyValue: () => "" },
                    classList: {
                        add: (...c) => c.forEach((x) => x && classes.add(x)),
                        remove: (...c) => c.forEach((x) => classes.delete(x)),
                        contains: (c) => classes.has(c),
                    },
                    setAttribute(k, v) { attrs.set(k, String(v)); if (k === "class") String(v).split(/\s+/).forEach((x) => classes.add(x)); },
                    getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
                    hasAttribute: (k) => attrs.has(k),
                    removeAttribute: (k) => { attrs.delete(k); },
                    get nextSibling() {
                        if (!el.parentNode) return null;
                        const idx = el.parentNode.children.indexOf(el);
                        return idx >= 0 && idx + 1 < el.parentNode.children.length ? el.parentNode.children[idx + 1] : null;
                    },
                    insertBefore(newNode, refNode) {
                        newNode.parentNode = el;
                        newNode.parentElement = el;
                        if (!refNode) { children.push(newNode); return newNode; }
                        const idx = children.indexOf(refNode);
                        if (idx >= 0) children.splice(idx, 0, newNode);
                        else children.push(newNode);
                        return newNode;
                    },
                    appendChild(n) { return el.insertBefore(n, null); },
                    append(...nodes) { for (const n of nodes) if (n && typeof n === "object") el.appendChild(n); },
                    prepend(...nodes) { for (let i = nodes.length - 1; i >= 0; i--) { const n = nodes[i]; if (n && typeof n === "object") el.insertBefore(n, el.children[0] || null); } },
                    remove() { if (el.parentNode) el.parentNode.removeChild(el); },
                    removeChild(n) { const i = children.indexOf(n); if (i >= 0) children.splice(i, 1); n.parentNode = null; n.parentElement = null; return n; },
                    normalize() {},
                    closest: () => null,
                    matches: () => false,
                    contains: () => false,
                    querySelector: () => null,
                    querySelectorAll: () => [],
                    getElementById: () => null,
                    attachShadow() {
                        const sr = mkPrivNode("shadow-root");
                        sr.querySelector = (s) => mkPrivNode("sh-" + String(s || "").replace(/[^a-z0-9]/gi, ""));
                        sr.getElementById = (id) => mkPrivNode(id || "sh-id");
                        el._shadow = sr;
                        return sr;
                    },
                    addEventListener() {},
                    removeEventListener() {},
                    get textContent() { return children.map((c) => (c.nodeType === 3 ? c.nodeValue : c.textContent)).join(""); },
                    set textContent(v) { children.length = 0; if (v !== "") el.appendChild(mkPrivText(v)); },
                };
                return el;
            };
            const mkPrivText = (val) => {
                const tn = {
                    nodeType: 3,
                    nodeValue: String(val),
                    parentNode: null,
                    parentElement: null,
                    get nextSibling() {
                        if (!tn.parentNode) return null;
                        const idx = tn.parentNode.children.indexOf(tn);
                        return idx >= 0 && idx + 1 < tn.parentNode.children.length ? tn.parentNode.children[idx + 1] : null;
                    },
                    splitText(offset) {
                        const tail = tn.nodeValue.slice(offset);
                        tn.nodeValue = tn.nodeValue.slice(0, offset);
                        const next = mkPrivText(tail);
                        if (tn.parentNode) tn.parentNode.insertBefore(next, tn.nextSibling);
                        return next;
                    },
                };
                return tn;
            };
            const docElP = mkPrivNode("html");
            docElP.dataset.agyPrivacy = "1";
            docElP.dataset.agyPrivacyPaths = "1";
            const bodyP = mkPrivNode("body");
            const prefixRow = mkPrivNode("span");
            const zeroText = mkPrivText("faith@example.com");
            prefixRow.appendChild(zeroText);
            const pathRow = mkPrivNode("span");
            const lowerPrivPath = ["c:", "users", "alice", "repo"].join("\\");
            const lowerPathText = mkPrivText("open " + lowerPrivPath);
            pathRow.appendChild(lowerPathText);
            bodyP.appendChild(prefixRow);
            bodyP.appendChild(pathRow);
            const walkNodesP = [zeroText, lowerPathText];
            const sbP = vm.createContext({
                window: {
                    innerWidth: 1280, innerHeight: 800,
                    document: null,
                    addEventListener() {}, removeEventListener() {},
                    __AGY_EXTRAS_BOOT__: {
                        profile: "default", port: 0, apiToken: "",
                        initialPrivacy: { privacyMode: true, privacyHidePaths: false, privacyHideStyle: "blur" },
                    },
                },
                document: {
                    documentElement: docElP,
                    body: bodyP,
                    readyState: "complete",
                    visibilityState: "visible",
                    createElement: (t) => mkPrivNode(t),
                    createTreeWalker: () => { let i = 0; return { nextNode: () => (i < walkNodesP.length ? walkNodesP[i++] : null) }; },
                    getElementById: () => null,
                    querySelector: () => null,
                    querySelectorAll: () => [],
                    addEventListener() {},
                    removeEventListener() {},
                },
                NodeFilter: { SHOW_TEXT: 4 },
                WeakMap,
                localStorage: { getItem: () => null, setItem() {} },
                getComputedStyle: () => ({ getPropertyValue: () => "" }),
                MutationObserver: function () { return { observe() {}, disconnect() {}, takeRecords() { return []; } }; },
                EventSource: function () { return { addEventListener() {}, close() {} }; },
                fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) }),
                CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
                performance: { now: () => 0 },
                requestAnimationFrame: () => 1, cancelAnimationFrame() {},
                setTimeout: () => 1, clearTimeout() {}, setInterval: () => 1, clearInterval() {},
                Math, Date, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, Promise, parseInt, parseFloat, isFinite, encodeURIComponent,
            });
            sbP.window.document = sbP.document;
            sbP.window.window = sbP.window;
            sbP.self = sbP.window;
            sbP.globalThis = sbP;
            const scriptP = exModA.buildExtrasClientJs("default", 0, "");
            vm.runInContext(scriptP, sbP);

            assert.strictEqual(zeroText.parentNode, prefixRow, "P1-20: original textNode at offset 0 must stay attached to parent (React DOM stability)");
            assert.strictEqual(prefixRow.children.filter((c) => c.getAttribute?.("data-agy-spoiler") === "1").length, 1, "P1-20: offset-0 sensitive token must still be wrapped in spoiler span");
            assert.strictEqual(pathRow.children.some((c) => c.getAttribute?.("data-agy-spoiler") === "1" && c.textContent.includes(lowerPrivPath)), true, "P1-03: lowercase c:\\users\\ path must be detected & spoiled");
            assert(scriptP.includes('html[data-agy-privacy-reveal="modifier"][data-agy-mod-held="1"] #agy-vault-modal .vm-priv { filter:none; }'), "P1-03: IDE Vault CSS must support modifier reveal on .vm-priv");

            // Check agyPrivacyPaths (not agyPrivacyHidePaths) when dataset wasn't initialized
            const tmpBootCfgP = fs.mkdtempSync(path.join(os.tmpdir(), "agy-p103-privboot-"));
            const pathsBootP = require(path.join(ROOT, "customization/agy/core/paths.js"));
            const msBootP = require(path.join(ROOT, "customization/agy/services/mediaScanner.js"));
            const prevCfgEnvBootP = process.env.AGY_CONFIG_DIR;
            process.env.AGY_CONFIG_DIR = tmpBootCfgP;
            pathsBootP.invalidatePathsCaches();
            msBootP.invalidateAppearanceConfigCache();
            let scriptBootP = "";
            try {
                msBootP.writeAppearanceConfig({ privacyMode: true, privacyHidePaths: false });
                scriptBootP = exModA.buildExtrasClientJs("default", 0, "");
            } finally {
                msBootP.invalidateAppearanceConfigCache();
                if (prevCfgEnvBootP === undefined) delete process.env.AGY_CONFIG_DIR;
                else process.env.AGY_CONFIG_DIR = prevCfgEnvBootP;
                pathsBootP.invalidatePathsCaches();
                fs.rmSync(tmpBootCfgP, { recursive: true, force: true });
            }
            const bootDocEl = mkPrivNode("html");
            const sbBootP = vm.createContext({
                window: {
                    innerWidth: 1280, innerHeight: 800,
                    addEventListener() {}, removeEventListener() {},
                },
                document: {
                    documentElement: bootDocEl, body: mkPrivNode("body"), readyState: "complete", visibilityState: "visible",
                    createElement: (t) => mkPrivNode(t),
                    createTreeWalker: () => ({ nextNode: () => null }),
                    getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
                    addEventListener() {}, removeEventListener() {},
                },
                NodeFilter: { SHOW_TEXT: 4 }, WeakMap,
                localStorage: { getItem: () => null, setItem() {} },
                getComputedStyle: () => ({ getPropertyValue: () => "" }),
                MutationObserver: function () { return { observe() {}, disconnect() {}, takeRecords() { return []; } }; },
                EventSource: function () { return { addEventListener() {}, close() {} }; },
                fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) }),
                CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
                performance: { now: () => 0 }, requestAnimationFrame: () => 1, cancelAnimationFrame() {},
                setTimeout: () => 1, clearTimeout() {}, setInterval: () => 1, clearInterval() {},
                Math, Date, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, Promise, parseInt, parseFloat, isFinite, encodeURIComponent,
            });
            sbBootP.window.document = sbBootP.document;
            sbBootP.window.window = sbBootP.window;
            sbBootP.self = sbBootP.window;
            sbBootP.globalThis = sbBootP;
            vm.runInContext(scriptBootP, sbBootP);
            assert.strictEqual(bootDocEl.dataset.agyPrivacyPaths, "0", "P1-03: initialPrivacy.privacyHidePaths=false must write dataset.agyPrivacyPaths='0' (not agyPrivacyHidePaths)");

            // Audit regression: themeRuntime re-injection guard preserves live dataset & blur resets agyModHeld
            const wpModReg = require(path.join(ROOT, "customization/agy/plugins/wallpaperPlugin.js"));
            const bsReg = require(path.join(ROOT, "customization/agy/core/bootstrap.js"));
            const wpScriptReg = wpModReg.buildInjectedJs("default", {}, 0, "");
            const regDocEl = mkPrivNode("html");
            regDocEl.dataset.agyThemeMode = "light";
            const regWinListeners = new Map();
            const sbReg = vm.createContext({
                window: {
                    innerWidth: 1280, innerHeight: 800,
                    __agyWallpaperInitialized: true,
                    addEventListener(ev, fn) { regWinListeners.set(ev, fn); },
                    removeEventListener() {},
                },
                document: {
                    documentElement: regDocEl, body: mkPrivNode("body"), readyState: "complete", visibilityState: "visible",
                    createElement: (t) => mkPrivNode(t), createTreeWalker: () => ({ nextNode: () => null }),
                    getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
                    addEventListener() {}, removeEventListener() {},
                },
                NodeFilter: { SHOW_TEXT: 4 }, WeakMap,
                localStorage: { getItem: () => null, setItem() {} },
                getComputedStyle: () => ({ getPropertyValue: () => "" }),
                MutationObserver: function () { return { observe() {}, disconnect() {}, takeRecords() { return []; } }; },
                EventSource: function () { return { addEventListener() {}, close() {} }; },
                fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) }),
                CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
                performance: { now: () => 0 }, requestAnimationFrame: () => 1, cancelAnimationFrame() {},
                setTimeout: () => 1, clearTimeout() {}, setInterval: () => 1, clearInterval() {},
                Math, Date, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, Promise, parseInt, parseFloat, isFinite, encodeURIComponent,
            });
            sbReg.window.document = sbReg.document;
            sbReg.window.window = sbReg.window;
            sbReg.self = sbReg.window;
            sbReg.globalThis = sbReg;
            vm.runInContext(wpScriptReg, sbReg);
            assert.strictEqual(regDocEl.dataset.agyThemeMode, "light", "Re-injection of themeRuntime.js must NOT overwrite live dataset before init guard");
            void bsReg;

            // Audit regression: privacySpoiler prunes >200 disconnected tracked text nodes
            {
                const psRoot = mkPrivNode("html");
                psRoot.dataset.agyPrivacy = "1";
                psRoot.dataset.agyPrivacyStyle = "mask";
                const psBody = mkPrivNode("body");
                psRoot.appendChild(psBody);
                const collectTextNodes = (node, out = []) => {
                    if (!node) return out;
                    if (node.nodeType === 3) { out.push(node); return out; }
                    for (const ch of (node.children || [])) collectTextNodes(ch, out);
                    return out;
                };
                const psSse = new Map();
                const psWinListeners = new Map();
                const psMoCbs = [];
                const psSb = vm.createContext({
                    window: {
                        __AGY_EXTRAS_BOOT__: {
                            profile: "default", port: 0, apiToken: "",
                            accountsEnabled: false, mediaEnabled: false, contextEnabled: false,
                            initialPrivacy: { privacyMode: true, privacyHideStyle: "mask", privacyHidePaths: false },
                        },
                        innerWidth: 1280, innerHeight: 800,
                        addEventListener(ev, fn) { psWinListeners.set(ev, fn); },
                        removeEventListener() {},
                        CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
                    },
                    document: {
                        documentElement: psRoot, body: psBody, head: mkPrivNode("head"), readyState: "complete", visibilityState: "visible", hidden: false,
                        createElement: (t) => mkPrivNode(t),
                        createTreeWalker: (rootNode) => {
                            const list = collectTextNodes(rootNode, []);
                            let idx = 0;
                            return { nextNode: () => (idx < list.length ? list[idx++] : null) };
                        },
                        getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
                        addEventListener() {}, removeEventListener() {},
                    },
                    localStorage: { getItem: () => null, setItem() {} },
                    getComputedStyle: () => ({ getPropertyValue: () => "" }),
                    MutationObserver: function (cb) { return { observe(_t, o) { psMoCbs.push({ cb, o }); }, disconnect() {}, takeRecords() { return []; } }; },
                    EventSource: function () { return { addEventListener(ev, fn) { psSse.set(ev, fn); }, close() {} }; },
                    fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) }),
                    performance: { now: () => 0 }, requestAnimationFrame: () => 1, cancelAnimationFrame() {},
                    NodeFilter: { SHOW_TEXT: 4 }, WeakMap, Set, Map, Math, JSON, RegExp, String, Boolean, Array, Object, Error, Promise, Date, Number, parseInt, parseFloat, isFinite, encodeURIComponent, console,
                    setTimeout: () => 1, clearTimeout() {}, setInterval: () => 1, clearInterval() {},
                });
                psSb.window.window = psSb.window;
                psSb.window.document = psSb.document;
                psSb.self = psSb.window;
                psSb.globalThis = psSb;
                const detachedNodes = [];
                for (let i = 0; i < 205; i++) {
                    const span = mkPrivNode("span");
                    const tn = mkPrivText(`leak${i}@example.com`);
                    tn.isConnected = true;
                    span.appendChild(tn);
                    psBody.appendChild(span);
                    detachedNodes.push({ span, tn, i });
                }
                const exModPrune = require(path.join(ROOT, "customization/agy/plugins/extrasPlugin.js"));
                vm.runInContext(exModPrune.buildExtrasClientJs("default", 0, ""), psSb);
                assert.strictEqual(detachedNodes[0].tn.nodeValue.includes("leak0@example.com"), false, "Initial mask pass must scrub connected text node");
                for (let i = 0; i < 203; i++) {
                    detachedNodes[i].span.remove();
                    detachedNodes[i].tn.isConnected = false;
                    detachedNodes[i].tn.parentNode = null;
                }
                const extraSp = mkPrivNode("span");
                const extraTn = mkPrivText("extra.trigger@example.com");
                extraTn.isConnected = true;
                extraSp.appendChild(extraTn);
                psBody.appendChild(extraSp);
                assert(psMoCbs.length >= 1, "privacyObserver must register MutationObserver callback");
                psMoCbs.forEach(({ cb }) => { try { cb([{ type: "childList", addedNodes: [extraSp] }]); } catch {} });
                psRoot.dataset.agyPrivacy = "0";
                psWinListeners.get("agy-privacy-sync")?.({ detail: { privacyMode: false, privacyHideStyle: "mask", privacyHidePaths: false, force: true } });
                assert.strictEqual(detachedNodes[0].tn.nodeValue.includes("leak0@example.com"), false, "Pruned disconnected text node must not stay retained for restore");
                assert.strictEqual(detachedNodes[204].tn.nodeValue, "leak204@example.com", "Still-connected text node must restore cleanly");
            }

            // Audit regression: renderAccountsMenu & getInitials hide <3-char names/labels and initials in mask & blur modes
            {
                const raRoot = mkPrivNode("html");
                raRoot.dataset.agyPrivacy = "1";
                raRoot.dataset.agyPrivacyStyle = "mask";
                const raBody = mkPrivNode("body");
                const accItemsEl = mkPrivNode("div");
                accItemsEl.id = "agy-acc-items";
                const raSse = new Map();
                const raWinListeners = new Map();
                const raEls = new Map([["agy-acc-items", accItemsEl]]);
                const collectHtmlText = (node) => {
                    if (!node) return "";
                    if (node.nodeType === 3) return node.nodeValue || "";
                    const spoiler = node.getAttribute?.("data-agy-spoiler") === "1";
                    const inner = (node.children || []).map(collectHtmlText).join("");
                    return spoiler ? `<SPOILER>${inner}</SPOILER>` : inner;
                };
                const raSb = vm.createContext({
                    window: {
                        __AGY_EXTRAS_BOOT__: {
                            profile: "default", port: 0, apiToken: "",
                            accountsEnabled: true, mediaEnabled: false, contextEnabled: false,
                            initialPrivacy: { privacyMode: true, privacyHideStyle: "mask", privacyHidePaths: false },
                        },
                        innerWidth: 1280, innerHeight: 800,
                        addEventListener(ev, fn) { raWinListeners.set(ev, fn); },
                        removeEventListener() {},
                        CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
                    },
                    document: {
                        documentElement: raRoot, body: raBody, head: mkPrivNode("head"), readyState: "complete", visibilityState: "visible", hidden: false,
                        createElement: (t) => mkPrivNode(t),
                        createTreeWalker: () => ({ nextNode: () => null }),
                        getElementById: (id) => raEls.get(id) || null,
                        querySelector: () => null, querySelectorAll: () => [],
                        addEventListener() {}, removeEventListener() {},
                    },
                    NodeFilter: { SHOW_TEXT: 4 }, WeakMap, Set, Map,
                    localStorage: { getItem: () => null, setItem() {} },
                    getComputedStyle: () => ({ getPropertyValue: () => "" }),
                    MutationObserver: function () { return { observe() {}, disconnect() {}, takeRecords() { return []; } }; },
                    EventSource: function () { return { addEventListener(ev, fn) { raSse.set(ev, fn); }, close() {} }; },
                    fetch: (url) => {
                        if (String(url).includes("/accounts/list")) {
                            return Promise.resolve({ json: () => Promise.resolve({ activeId: "acc_short", accounts: [{ id: "acc_short", displayName: "Li", customLabel: "AB", email: "li@x.com" }] }) });
                        }
                        return Promise.resolve({ json: () => Promise.resolve({}) });
                    },
                    performance: { now: () => 0 }, requestAnimationFrame: () => 1, cancelAnimationFrame() {},
                    setTimeout: () => 1, clearTimeout() {}, setInterval: () => 1, clearInterval() {},
                    console, Math, Date, Number, String, Boolean, Array, Object, JSON, RegExp, Error, Promise, parseInt, parseFloat, isFinite, encodeURIComponent,
                });
                raSb.window.document = raSb.document;
                raSb.window.window = raSb.window;
                raSb.self = raSb.window;
                raSb.globalThis = raSb;
                const exModMenu = require(path.join(ROOT, "customization/agy/plugins/extrasPlugin.js"));
                vm.runInContext(exModMenu.buildExtrasClientJs("default", 0, ""), raSb);
                await new Promise((r) => setTimeout(r, 20));
                raSse.get("accounts")?.({ data: JSON.stringify({ activeId: "acc_short", accounts: [{ id: "acc_short", displayName: "Li", customLabel: "AB", email: "li@x.com" }] }) });
                const maskText = collectHtmlText(accItemsEl);
                assert(!maskText.includes("Li") && !maskText.includes("LI") && !maskText.includes("AB"), `Mask mode must NOT reveal <3-char name, label or initials (got ${maskText})`);
                assert(maskText.includes("••"), `Mask mode must replace initials with •• (got ${maskText})`);

                raRoot.dataset.agyPrivacyStyle = "blur";
                raWinListeners.get("agy-privacy-sync")?.({ detail: { privacyMode: true, privacyHideStyle: "blur", privacyHidePaths: false, force: true } });
                const blurText = collectHtmlText(accItemsEl);
                assert(blurText.includes("<SPOILER>LI</SPOILER>"), `Blur mode must wrap initials in data-agy-spoiler (got ${blurText})`);
                assert(blurText.includes("<SPOILER>AB</SPOILER>"), `Blur mode must wrap <3-char customLabel in data-agy-spoiler (got ${blurText})`);
                assert(blurText.includes("<SPOILER>Li — li@x.com</SPOILER>"), `Blur mode must wrap subtitle with <3-char displayName in data-agy-spoiler (got ${blurText})`);
            }

            // Perf regressions: privacyObserver disconnect when OFF + hidden pause, i18nEngine hidden pause + prose TreeWalker skip
            {
                let privDisconnects = 0;
                let privObserves = 0;
                let privScans = 0;
                const pRoot = mkPrivNode("html");
                pRoot.dataset.agyPrivacy = "1";
                const pBody = mkPrivNode("body");
                const pWinLs = new Map();
                const addPWinL = (ev, fn) => {
                    if (!pWinLs.has(ev)) pWinLs.set(ev, []);
                    pWinLs.get(ev).push(fn);
                };
                const emitPWin = (ev, detail) => {
                    for (const fn of pWinLs.get(ev) || []) fn({ type: ev, detail });
                };
                const pMoCbs = [];
                const pSb = vm.createContext({
                    window: {
                        __AGY_EXTRAS_BOOT__: {
                            profile: "default", port: 0, apiToken: "",
                            accountsEnabled: false, mediaEnabled: false, contextEnabled: false,
                            initialPrivacy: { privacyMode: true, privacyHideStyle: "blur", privacyHidePaths: false },
                        },
                        innerWidth: 1280, innerHeight: 800,
                        addEventListener: addPWinL,
                        removeEventListener() {},
                        CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
                    },
                    document: {
                        documentElement: pRoot, body: pBody, head: mkPrivNode("head"), readyState: "complete", visibilityState: "visible", hidden: false,
                        createElement: (t) => mkPrivNode(t),
                        createTreeWalker: () => { privScans++; return { nextNode: () => null }; },
                        getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
                        addEventListener() {}, removeEventListener() {},
                    },
                    NodeFilter: { SHOW_TEXT: 4 }, WeakMap, Set, Map,
                    localStorage: { getItem: () => null, setItem() {} },
                    getComputedStyle: () => ({ getPropertyValue: () => "" }),
                    MutationObserver: function (cb) {
                        let isPrivObs = false;
                        return {
                            observe(_tgt, o) {
                                if (o && Array.isArray(o.attributeFilter) && o.attributeFilter.includes("data-agy-tip")) {
                                    isPrivObs = true;
                                    privObserves++;
                                    pMoCbs.push(cb);
                                }
                            },
                            disconnect() {
                                if (isPrivObs) privDisconnects++;
                            },
                            takeRecords() { return []; },
                        };
                    },
                    EventSource: function () { return { addEventListener() {}, close() {} }; },
                    fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) }),
                    performance: { now: () => 0 }, requestAnimationFrame: () => 1, cancelAnimationFrame() {},
                    setTimeout: () => 1, clearTimeout() {}, setInterval: () => 1, clearInterval() {},
                    console, Math, Date, Number, String, Boolean, Array, Object, JSON, RegExp, Error, Promise, parseInt, parseFloat, isFinite, encodeURIComponent,
                });
                pSb.window.document = pSb.document;
                pSb.window.window = pSb.window;
                pSb.self = pSb.window;
                pSb.globalThis = pSb;
                const exModPerf = require(path.join(ROOT, "customization/agy/plugins/extrasPlugin.js"));
                vm.runInContext(exModPerf.buildExtrasClientJs("default", 0, ""), pSb);
                assert.strictEqual(privObserves, 1, "privacyObserver must attach initially when privacyMode=true");

                // Hidden tab defers privacy scan until visible again
                emitPWin("agy-tab-visibility", { visible: false });
                const scansBeforeHidden = privScans;
                const hiddenSpan = mkPrivNode("span");
                hiddenSpan.appendChild(mkPrivText("secret@example.com"));
                pMoCbs.forEach((cb) => cb([{ type: "childList", target: pBody, addedNodes: [hiddenSpan] }]));
                assert.strictEqual(privScans, scansBeforeHidden, "Hidden tab must defer privacy scan");
                emitPWin("agy-tab-visibility", { visible: true });
                assert(privScans > scansBeforeHidden, "Returning to visible tab must flush deferred privacy scan");

                // Toggling privacyMode=false disconnects privacyObserver cleanly
                pRoot.dataset.agyPrivacy = "0";
                emitPWin("agy-privacy-sync", { privacyMode: false });
                assert.strictEqual(privDisconnects, 1, "Disabling Privacy Mode must disconnect privacyObserver");
                pRoot.dataset.agyPrivacy = "1";
                emitPWin("agy-privacy-sync", { privacyMode: true });
                assert.strictEqual(privObserves, 2, "Re-enabling Privacy Mode must re-attach privacyObserver");

                // i18nEngine skips TreeWalker on chat markdown prose while translating table menus, and pauses when hidden
                const { buildI18nClientJs } = require(path.join(ROOT, "customization/agy/plugins/i18nPlugin.js"));
                const i18nWalkedRoots = [];
                const iWinLs = new Map();
                const iMoCbs = [];
                const mkI18nEl = (tag, opts = {}) => {
                    const attrs = new Map(Object.entries(opts.attrs || {}));
                    const children = [];
                    const el = {
                        nodeType: 1, tagName: tag.toUpperCase(), id: opts.id || "",
                        parentElement: null, parentNode: null, children, childNodes: children,
                        className: (opts.classes || []).join(" "),
                        isContentEditable: false,
                        hasAttribute: (k) => attrs.has(k),
                        getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
                        setAttribute: (k, v) => attrs.set(k, String(v)),
                        appendChild(c) { c.parentElement = this; c.parentNode = this; children.push(c); return c; },
                        matches(sel) {
                            return sel.split(",").map((s) => s.trim()).some((p) => {
                                if (p === ".prose" && el.className.includes("prose")) return true;
                                if (p === "[data-main-content-body]" && el.hasAttribute("data-main-content-body")) return true;
                                if (p === "button" && el.tagName === "BUTTON") return true;
                                if (p === "[title]" && el.hasAttribute("title")) return true;
                                if (p === '[data-testid="markdown-table-menu"]' && el.getAttribute("data-testid") === "markdown-table-menu") return true;
                                return false;
                            });
                        },
                        closest(sel) {
                            let cur = el;
                            while (cur && cur.nodeType === 1) {
                                if (cur.matches && cur.matches(sel)) return cur;
                                cur = cur.parentElement;
                            }
                            return null;
                        },
                        querySelectorAll(sel) {
                            const out = [];
                            const walk = (n) => {
                                for (const c of n.children || []) {
                                    if (c.nodeType === 1) {
                                        if (c.matches(sel)) out.push(c);
                                        walk(c);
                                    }
                                }
                            };
                            walk(el);
                            return out;
                        },
                    };
                    return el;
                };
                const iBody = mkI18nEl("body");
                const iChat = mkI18nEl("div", { attrs: { "data-main-content-body": "1" } });
                const iProse = mkI18nEl("div", { classes: ["prose"] });
                const iTableBtn = mkI18nEl("button", { attrs: { "data-testid": "markdown-table-menu" } });
                const iBtnText = { nodeType: 3, nodeValue: "Copy table", parentElement: iTableBtn };
                iTableBtn.appendChild(iBtnText);
                iProse.appendChild(iTableBtn);
                iChat.appendChild(iProse);
                iBody.appendChild(iChat);
                const iSb = vm.createContext({
                    window: {
                        __AGY_I18N_INIT_LANG__: "ru",
                        addEventListener(ev, fn) { iWinLs.set(ev, fn); },
                        removeEventListener() {},
                        dispatchEvent() {},
                        CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
                    },
                    document: {
                        documentElement: mkI18nEl("html"), body: iBody, hidden: false,
                        createTreeWalker: (r) => { i18nWalkedRoots.push(r); return { nextNode: () => null }; },
                        addEventListener() {}, removeEventListener() {},
                    },
                    NodeFilter: { SHOW_TEXT: 4 }, WeakMap, Set, Map,
                    localStorage: { getItem: () => null, setItem() {} },
                    MutationObserver: function (cb) { return { observe() { iMoCbs.push(cb); }, disconnect() {}, takeRecords() { return []; } }; },
                    RegExp, Math, Array, Object, String, Boolean, Number, JSON,
                });
                iSb.window.window = iSb.window;
                iSb.window.document = iSb.document;
                iSb.globalThis = iSb;
                vm.runInNewContext(buildI18nClientJs(), iSb, { filename: "i18n.perf.test.js" });

                i18nWalkedRoots.length = 0;
                const pStream = mkI18nEl("div", { classes: ["prose"] });
                const pPara = mkI18nEl("p");
                pStream.appendChild(pPara);
                const pMenuBtn = mkI18nEl("button", { attrs: { "data-testid": "markdown-table-menu", title: "Copy" } });
                pStream.appendChild(pMenuBtn);
                iChat.appendChild(pStream);
                iMoCbs.forEach((cb) => cb([{ type: "childList", target: iChat, addedNodes: [pStream] }]));
                assert(!i18nWalkedRoots.includes(pStream) && !i18nWalkedRoots.includes(pPara), "i18nEngine must NOT invoke createTreeWalker on chat .prose container or prose paragraphs");
                const titleBeforeHidden = pMenuBtn.getAttribute("title");
                assert.notStrictEqual(titleBeforeHidden, "Copy", "Table menu control inside chat .prose must still translate immediately when visible");

                iWinLs.get("agy-tab-visibility")?.({ detail: { visible: false } });
                pMenuBtn.setAttribute("title", "Refresh");
                iMoCbs.forEach((cb) => cb([{ type: "attributes", target: pMenuBtn }]));
                assert.strictEqual(pMenuBtn.getAttribute("title"), "Refresh", "Hidden tab must defer i18n mutation work");
                i18nWalkedRoots.length = 0;
                iWinLs.get("agy-tab-visibility")?.({ detail: { visible: true } });
                assert.notStrictEqual(pMenuBtn.getAttribute("title"), "Refresh", "Returning visible must flush deferred i18n mutation work");
                assert(!i18nWalkedRoots.includes(iBody), "Returning visible after 1 hidden mutation must NOT walk entire document.body");
            }
        }

        // [25/25] Context & Sidebar responsiveness regressions (instant cached accounts popover, zero-reflow EQ/Ring, player diffing, GPU fallback styles)
        {
            console.log("[25/25] Testing Context & Sidebar responsiveness regressions (cached popover, zero-reflow EQ/Ring, GPU fallback pulse)...");
            const ctxSrc25 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/contextAndSidebar.js"), "utf8");
            const plSrc25 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/playerWidget.js"), "utf8");
            assert(!/@keyframes\s+agySideEq[ABC]\s*\{[^}]*\bheight\s*:/.test(plSrc25), "playerWidget.js sidebar equalizer keyframes must use transform: scaleY instead of height");
            assert(!/agyAgentRimFlow\{[^}]*background-position/.test(ctxSrc25) && !/agyAgentPulseDone\{[^}]*background-position/.test(ctxSrc25), "contextAndSidebar.js fallback pulse animations must not animate background-position");

            const mkExEl25 = (tag, opts = {}) => {
                const attrs = new Map(Object.entries(opts.attrs || {}));
                const smap = new Map();
                const ch = [];
                const clsSet = new Set(opts.classes || []);
                const el = {
                    nodeType: 1,
                    tagName: String(tag || "div").toUpperCase(),
                    id: opts.id || attrs.get("id") || "",
                    parentElement: null,
                    children: ch,
                    childNodes: ch,
                    dataset: {},
                    isConnected: true,
                    hidden: false,
                    className: (opts.classes || []).join(" "),
                    textContent: opts.text || "",
                    innerHTML: "",
                    style: {
                        setProperty(k, v) { smap.set(k, String(v)); },
                        getPropertyValue(k) { return smap.get(k) || ""; },
                        removeProperty(k) { smap.delete(k); },
                        get display() { return smap.get("display") || ""; },
                        set display(v) { smap.set("display", String(v)); },
                        cssText: "",
                    },
                    classList: {
                        add(...c) { c.forEach((x) => clsSet.add(x)); },
                        remove(...c) { c.forEach((x) => clsSet.delete(x)); },
                        toggle(c, f) { const on = f !== undefined ? !!f : !clsSet.has(c); if (on) clsSet.add(c); else clsSet.delete(c); return on; },
                        contains: (c) => clsSet.has(c),
                    },
                    getBoundingClientRect: () => opts.rect || { left: 10, top: 700, width: 140, height: 32, right: 150, bottom: 732 },
                    setAttribute(k, v) { attrs.set(k, String(v)); },
                    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
                    removeAttribute(k) { attrs.delete(k); },
                    hasAttribute(k) { return attrs.has(k); },
                    appendChild(c) { if (c && typeof c === "object") { c.parentElement = this; ch.push(c); } return c; },
                    append(...ns) { for (const c of ns) this.appendChild(c); },
                    insertBefore(c, ref) {
                        if (!c) return c;
                        c.parentElement = this;
                        const idx = ch.indexOf(ref);
                        if (idx >= 0) ch.splice(idx, 0, c);
                        else ch.push(c);
                        return c;
                    },
                    remove() { if (this.parentElement) { const p = this.parentElement; const i = p.children.indexOf(this); if (i >= 0) p.children.splice(i, 1); this.parentElement = null; } },
                    get nextElementSibling() {
                        if (!this.parentElement) return null;
                        const pCh = this.parentElement.children;
                        const idx = pCh.indexOf(this);
                        return idx >= 0 && idx + 1 < pCh.length ? pCh[idx + 1] : null;
                    },
                    matches: () => false,
                    closest: () => null,
                    contains: (t) => t === el || ch.includes(t),
                    attachShadow() {
                        const srCh = [];
                        const srStubs = new Map();
                        const getStub = (key, tag = "div") => {
                            if (!srStubs.has(key)) srStubs.set(key, mkExEl25(tag, { id: String(key).replace(/^#/, "") }));
                            return srStubs.get(key);
                        };
                        this.shadowRoot = {
                            children: srCh, childNodes: srCh,
                            addEventListener() {}, removeEventListener() {},
                            appendChild(c) { if (c && typeof c === "object") srCh.push(c); return c; },
                            append(...ns) { for (const c of ns) this.appendChild(c); },
                            getElementById(id) {
                                const find = (n) => { if (!n || typeof n !== "object") return null; if (n.id === id) return n; for (const c of (n.children || [])) { const r = find(c); if (r) return r; } return null; };
                                for (const r of srCh) { const res = find(r); if (res) return res; }
                                return getStub(id);
                            },
                            querySelector(s) {
                                return this.querySelectorAll(s)[0] || getStub(s);
                            },
                            querySelectorAll(s) {
                                const out = [];
                                const parts = String(s || "").split(",").map((x) => x.trim()).filter(Boolean);
                                const walk = (n) => {
                                    if (!n || typeof n !== "object") return;
                                    if (parts.some((p) => (p.startsWith("#") ? n.id === p.slice(1) : n.tagName === p.toUpperCase()))) out.push(n);
                                    for (const c of (n.children || [])) walk(c);
                                };
                                for (const r of srCh) walk(r);
                                return out;
                            },
                        };
                        return this.shadowRoot;
                    },
                    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
                    querySelectorAll(sel) {
                        const out = [];
                        const parts = String(sel || "").split(",").map((x) => x.trim()).filter(Boolean);
                        const walk = (n) => {
                            for (const c of n.children) {
                                if (parts.some((p) => (p.startsWith("#") ? c.id === p.slice(1) : c.tagName === p.toUpperCase()))) out.push(c);
                                walk(c);
                            }
                        };
                        walk(this);
                        return out;
                    },
                    addEventListener() {},
                    removeEventListener() {},
                };
                return el;
            };
            const html25 = mkExEl25("html");
            const head25 = mkExEl25("head");
            const body25 = mkExEl25("body");
            const sidebar25 = mkExEl25("aside", { attrs: { "aria-label": "Sidebar" } });
            const settBtn25 = mkExEl25("button", { text: "Settings", attrs: { "aria-label": "Settings" } });
            sidebar25.appendChild(settBtn25);
            body25.appendChild(sidebar25);
            html25.append(head25, body25);
            const doc25 = {
                documentElement: html25, head: head25, body: body25,
                hidden: false, visibilityState: "visible",
                createElement: (t) => mkExEl25(t),
                createTextNode: (t) => ({ nodeType: 3, textContent: String(t || ""), nodeValue: String(t || "") }),
                createTreeWalker: () => ({ nextNode: () => null }),
                getElementById: (id) => {
                    const find = (n) => { if (n.id === id) return n; for (const c of n.children) { const r = find(c); if (r) return r; } return null; };
                    return find(html25);
                },
                querySelector: (s) => (s.includes("Settings") || s.includes('aria-label="Sidebar"')) ? sidebar25 : html25.querySelector(s),
                querySelectorAll: (s) => {
                    if (String(s).includes("Sidebar") || String(s).includes("aria-label")) return [settBtn25];
                    return html25.querySelectorAll(s);
                },
                addEventListener() {}, removeEventListener() {},
            };
            let resolveAccountsFetch25 = null;
            const timers25 = [];
            const intervals25 = [];
            const sb25 = {
                window: {
                    document: doc25, innerWidth: 1280, innerHeight: 800,
                    __agyShowTopTabBar: false,
                    addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
                    CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
                },
                CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
                NodeFilter: { SHOW_TEXT: 4 },
                Node: { ELEMENT_NODE: 1, TEXT_NODE: 3 },
                performance: { now: () => 0 },
                document: doc25,
                localStorage: { getItem: () => null, setItem() {} },
                EventSource: class { addEventListener() {} close() {} },
                fetch: (url) => {
                    const u = String(url);
                    if (u.includes("/accounts/list")) {
                        if (!resolveAccountsFetch25) {
                            return Promise.resolve({ json: () => Promise.resolve({ activeId: "default", accounts: [{ id: "default", displayName: "PrimaryUser" }, { id: "a2", displayName: "SecondUser" }] }) });
                        }
                        return new Promise((res) => { resolveAccountsFetch25 = () => res({ json: () => Promise.resolve({ activeId: "default", accounts: [{ id: "default", displayName: "PrimaryUser" }, { id: "a2", displayName: "SecondUser" }] }) }); });
                    }
                    return Promise.resolve({ json: () => Promise.resolve({}) });
                },
                MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } },
                ResizeObserver: class { observe() {} disconnect() {} },
                getComputedStyle: () => ({ getPropertyValue: () => "", display: "flex", visibility: "visible", opacity: "1" }),
                requestAnimationFrame: (cb) => { if (typeof cb === "function") cb(16); return 1; }, cancelAnimationFrame() {},
                setTimeout: (fn, ms) => { const h = setTimeout(fn, ms); timers25.push(h); return h; }, clearTimeout,
                setInterval: (fn, ms) => { const h = setInterval(fn, ms); intervals25.push(h); return h; }, clearInterval,
                Date, Math, Number, String, Boolean, Array, Object, Set, Map, WeakMap, JSON, Promise, RegExp, encodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
            };
            sb25.window.window = sb25.window;
            sb25.globalThis = sb25.window;
            vm.runInNewContext(buildExtrasClientJs("default", 12345, "tok25"), sb25, { filename: "extras.perf25.test.js" });
            await new Promise((r) => setTimeout(r, 15));
            const accSideBtn25 = doc25.getElementById("agy-accounts-side-btn");
            assert(accSideBtn25, "Sidebar Accounts button must mount");
            // Hang the click-time /accounts/list request cleanly to verify cached accountsList renders IMMEDIATELY on frame 1!
            resolveAccountsFetch25 = () => {};
            accSideBtn25.onclick({ stopPropagation() {} });
            const pop25 = doc25.getElementById("agy-acc-side-popover");
            assert(pop25, "Sidebar accounts popover must mount synchronously on click");
            const btnsInPop = pop25.querySelectorAll("button");
            assert(btnsInPop.length >= 4, "Cached accountsList must render account buttons synchronously BEFORE /accounts/list HTTP response resolves");
            timers25.forEach((h) => clearTimeout(h));
            intervals25.forEach((h) => clearInterval(h));
        }

        // [26/26] Context & Player responsiveness regressions: zero-reflow syncComposerActionSpacing, loadIdeVaultData dedup, openPlayerCard skips hidden #fs-modal
        {
            console.log("[26/26] Testing Context/Player responsiveness regressions (composer spacing read-before-write, vault dedup, player card fs-skip)...");
            const trace26 = [];
            const mkEl26 = (tag, opts = {}) => {
                const attrs = new Map(Object.entries(opts.attrs || {}));
                const smap = new Map();
                const ch = [];
                const clsSet = new Set(opts.classes || []);
                const el = {
                    nodeType: 1, tagName: String(tag || "div").toUpperCase(),
                    id: opts.id || attrs.get("id") || "",
                    parentElement: null, children: ch, childNodes: ch, dataset: {}, isConnected: true,
                    textContent: opts.text || "",
                    _html: "",
                    get innerHTML() { return this._html; },
                    set innerHTML(v) { if (el.id === "agy-vault-modal") trace26.push("vaultRender"); this._html = String(v); },
                    style: {
                        setProperty(k, v) { trace26.push(`write:${el.id || tag}:${k}`); smap.set(k, String(v)); },
                        getPropertyValue(k) { return smap.get(k) || ""; },
                        marginLeft: "", marginRight: "", margin: "", display: "",
                    },
                    classList: {
                        add(...c) { c.forEach((x) => clsSet.add(x)); },
                        remove(...c) { c.forEach((x) => clsSet.delete(x)); },
                        toggle(c, f) { const on = f !== undefined ? !!f : !clsSet.has(c); if (on) clsSet.add(c); else clsSet.delete(c); return on; },
                        contains: (c) => clsSet.has(c),
                    },
                    setAttribute(k, v) { attrs.set(k, String(v)); },
                    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
                    hasAttribute(k) { return attrs.has(k); },
                    removeAttribute(k) { attrs.delete(k); },
                    appendChild(c) { if (c && typeof c === "object") { c.parentElement = this; ch.push(c); } return c; },
                    insertBefore(c, ref) {
                        if (c && typeof c === "object") {
                            c.parentElement = this;
                            const idx = ref ? ch.indexOf(ref) : -1;
                            if (idx >= 0) ch.splice(idx, 0, c);
                            else ch.push(c);
                        }
                        return c;
                    },
                    prepend(c) { if (c && typeof c === "object") { c.parentElement = this; ch.unshift(c); } return c; },
                    append(...ns) { ns.forEach((c) => this.appendChild(c)); },
                    contains(other) { let c = other; while (c) { if (c === el) return true; c = c.parentElement; } return false; },
                    matches(sel) {
                        return String(sel).split(",").map((s) => s.trim()).filter(Boolean).some((s) => {
                            const toks = s.match(/(?:#[^.[\s]+|\.[^.[\s]+|\[[^\]]+\]|^[a-zA-Z0-9_-]+)/g) || [];
                            return toks.length > 0 && toks.every((tok) => {
                                if (tok.startsWith("#")) return el.id === tok.slice(1);
                                if (tok.startsWith(".")) return clsSet.has(tok.slice(1));
                                if (tok.startsWith("[")) {
                                    const m = tok.match(/^\[([a-zA-Z0-9_:-]+)(?:(\*?=)"([^"]*)")?\]$/);
                                    if (!m) return false;
                                    const av = attrs.get(m[1]);
                                    if (av === undefined) return false;
                                    if (!m[2]) return true;
                                    return m[2] === "*=" ? String(av).includes(m[3]) : String(av) === m[3];
                                }
                                return el.tagName === tok.toUpperCase();
                            });
                        });
                    },
                    closest(sel) { let c = el; while (c && c.nodeType === 1) { if (c.matches(sel)) return c; c = c.parentElement; } return null; },
                    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
                    querySelectorAll(sel) {
                        if (el.id === "fs-lyrics" && String(sel).includes("data-ly-idx")) trace26.push("queryFsLyrics");
                        const out = [];
                        const walk = (n) => { for (const c of n.children) { if (c.matches?.(sel)) out.push(c); walk(c); } };
                        walk(this);
                        return out;
                    },
                    addEventListener() {}, removeEventListener() {},
                    getBoundingClientRect: () => ({ left: 10, top: 10, right: 110, bottom: 34, width: 100, height: 24 }),
                    attachShadow() {
                        const srCh = [];
                        const srStubs = new Map();
                        const getStub = (key) => {
                            if (!srStubs.has(key)) srStubs.set(key, mkEl26("div", { id: String(key).replace(/^#/, "") }));
                            return srStubs.get(key);
                        };
                        const sr = {
                            children: srCh, childNodes: srCh,
                            appendChild(c) { srCh.push(c); return c; },
                            append(...ns) { ns.forEach((c) => this.appendChild(c)); },
                            addEventListener() {}, removeEventListener() {},
                            getElementById(id) {
                                const walkId = (n) => { if (!n || typeof n !== "object") return null; if (n.id === id) return n; for (const c of (n.children || [])) { const r = walkId(c); if (r) return r; } return null; };
                                for (const root of srCh) { const r = walkId(root); if (r) return r; }
                                return getStub(id);
                            },
                            querySelector(sel) {
                                const walkOne = (n) => { if (n.matches?.(sel)) return n; for (const c of n.children || []) { const r = walkOne(c); if (r) return r; } return null; };
                                for (const root of srCh) { const r = walkOne(root); if (r) return r; }
                                return getStub(sel);
                            },
                            querySelectorAll: () => [],
                        };
                        const card = mkEl26("div", { id: "player-card" });
                        const fsModal = mkEl26("div", { id: "fs-modal" });
                        const fsLyrics = mkEl26("div", { id: "fs-lyrics" });
                        const cProg = mkEl26("div", { id: "c-prog" });
                        const cPos = mkEl26("span", { id: "c-pos" });
                        const cDur = mkEl26("span", { id: "c-dur" });
                        const fsProg = mkEl26("div", { id: "fs-prog" });
                        const fsPos = mkEl26("span", { id: "fs-pos" });
                        const fsDur = mkEl26("span", { id: "fs-dur" });
                        fsModal.append(fsLyrics, fsProg, fsPos, fsDur);
                        card.append(cProg, cPos, cDur);
                        sr.append(card, fsModal);
                        this.shadowRoot = sr;
                        return sr;
                    },
                };
                return el;
            };
            const html26 = mkEl26("html");
            const head26 = mkEl26("head");
            const body26 = mkEl26("body");
            const comp26 = mkEl26("div", { id: "comp-26", classes: ["surface-composer"] });
            const actRow26 = mkEl26("div", { id: "act-row-26" });
            const childBtn26 = mkEl26("button", { id: "act-btn-26" });
            const sendBtn26 = mkEl26("button", { id: "send-26", attrs: { "data-testid": "send-button" } });
            actRow26.append(childBtn26, sendBtn26);
            comp26.appendChild(actRow26);
            const sidebar26 = mkEl26("aside", { attrs: { "aria-label": "Sidebar" } });
            const settBtn26 = mkEl26("button", { text: "Settings", attrs: { "aria-label": "Settings" } });
            sidebar26.appendChild(settBtn26);
            body26.append(comp26, sidebar26);
            html26.append(head26, body26);
            const doc26 = {
                documentElement: html26, head: head26, body: body26, hidden: false, visibilityState: "visible",
                createElement: (t) => mkEl26(t),
                createTextNode: (t) => ({ nodeType: 3, textContent: String(t || ""), nodeValue: String(t || "") }),
                createTreeWalker: () => ({ nextNode: () => null }),
                getElementById: (id) => { const walk = (n) => { if (n.id === id) return n; for (const c of n.children) { const r = walk(c); if (r) return r; } return null; }; return walk(html26); },
                querySelector: (s) => (s.includes("Settings") || s.includes('aria-label="Sidebar"')) ? sidebar26 : html26.querySelector(s),
                querySelectorAll: (s) => (String(s).includes("Sidebar") || String(s).includes("aria-label")) ? [settBtn26] : html26.querySelectorAll(s),
                addEventListener() {}, removeEventListener() {},
            };
            const timers26 = [];
            const intervals26 = [];
            const sse26 = new Map();
            const sb26 = {
                window: {
                    document: doc26, innerWidth: 1280, innerHeight: 800, __agyShowTopTabBar: true,
                    addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
                    CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
                },
                CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
                NodeFilter: { SHOW_TEXT: 4 }, Node: { ELEMENT_NODE: 1, TEXT_NODE: 3 },
                performance: { now: () => 0 }, document: doc26,
                localStorage: { getItem: () => null, setItem() {} },
                EventSource: class { addEventListener(ev, fn) { sse26.set(ev, fn); } close() {} },
                fetch: (url) => {
                    const u = String(url);
                    if (u.includes("/vault/tree")) return Promise.resolve({ json: () => Promise.resolve({ ok: true, shared: { skills: [], plugins: [], hooks: [], rules: [] }, profiles: {}, accounts: [{ id: "default" }] }) });
                    if (u.includes("/vault/projects")) return Promise.resolve({ json: () => Promise.resolve({ projects: [] }) });
                    if (u.includes("/media/lyrics")) return Promise.resolve({ json: () => Promise.resolve({ ok: true, synced: "[00:05.00] Hello\n[00:10.00] World" }) });
                    return Promise.resolve({ json: () => Promise.resolve({}) });
                },
                MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } },
                ResizeObserver: class { observe() {} disconnect() {} },
                getComputedStyle: (el) => {
                    if (el && (el.id === "act-row-26" || el.id === "act-btn-26")) trace26.push(`readCs:${el.id}`);
                    return { getPropertyValue: () => "", display: "flex", visibility: "visible", opacity: "1", columnGap: "6px", marginLeft: "4px", marginRight: "0px" };
                },
                requestAnimationFrame: () => 1, cancelAnimationFrame() {},
                setTimeout: (fn, ms) => { const h = setTimeout(fn, ms); timers26.push(h); return h; }, clearTimeout,
                setInterval: (fn, ms) => { const h = setInterval(fn, ms); intervals26.push(h); return h; }, clearInterval,
                Date, Math, Number, String, Boolean, Array, Object, Set, Map, WeakMap, JSON, Promise, RegExp, encodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
            };
            sb26.window.window = sb26.window;
            sb26.globalThis = sb26.window;
            vm.runInNewContext(buildExtrasClientJs("default", 12345, "tok26"), sb26, { filename: "extras.perf26.test.js" });
            await new Promise((r) => setTimeout(r, 15));

            // 1) syncComposerActionSpacing: all getComputedStyle reads must happen BEFORE style writes
            const lastReadIdx = Math.max(trace26.lastIndexOf("readCs:act-row-26"), trace26.lastIndexOf("readCs:act-btn-26"));
            const firstWriteIdx = trace26.findIndex((x) => x.startsWith("write:act-"));
            assert(lastReadIdx >= 0 && firstWriteIdx > lastReadIdx, `syncComposerActionSpacing must batch all getComputedStyle reads before writes (trace=${trace26.join(",")})`);

            // 2) openIdeVaultModal + loadIdeVaultData dedup: 2nd open with unchanged server response must render ONLY once (on open)
            const skillsBtn26 = doc26.getElementById("agy-skills-side-btn");
            assert(skillsBtn26, "Sidebar skills/vault button must mount");
            trace26.length = 0;
            skillsBtn26.onclick?.({ stopPropagation() {} });
            await new Promise((r) => setTimeout(r, 15));
            const firstOpenRenders = trace26.filter((x) => x === "vaultRender").length;
            assert.strictEqual(firstOpenRenders, 2, "First Vault open renders immediately + once after initial tree/projects load");
            trace26.length = 0;
            skillsBtn26.onclick?.({ stopPropagation() {} });
            await new Promise((r) => setTimeout(r, 15));
            assert.strictEqual(trace26.filter((x) => x === "vaultRender").length, 1, "Re-opening Vault with unchanged server tree/projects must NOT perform redundant 2nd full DOM rebuild");

            // 3) openPlayerCard must NOT query #fs-lyrics [data-ly-idx] when #fs-modal is closed
            sse26.get("media")?.({ data: JSON.stringify({ title: "Track", artist: "Art", status: "Playing", pos: 6, dur: 60 }) });
            await new Promise((r) => setTimeout(r, 15));
            trace26.length = 0;
            sb26.window.__agyPlayerApi?.onMediaUiSseEvent({ action: "toggle-card", source: "tabbar", anchorRightPx: 140 });
            assert(!trace26.includes("queryFsLyrics"), "Opening small player card must NOT query #fs-lyrics [data-ly-idx] while #fs-modal is closed");

            timers26.forEach((h) => clearTimeout(h));
            intervals26.forEach((h) => clearInterval(h));

            // [DIFF-OPT] Verify i18nEngine & privacySpoiler prune diff code lines and never serialize giant diff containers
            const i18nSrcDiff = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/i18nEngine.js"), "utf8");
            const privSrcDiff = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/privacySpoiler.js"), "utf8");
            const ctxSrcDiff = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/contextAndSidebar.js"), "utf8");
            assert(i18nSrcDiff.includes("el.children && el.children.length > 2") && i18nSrcDiff.includes(".view-lines"), "i18nEngine must prune diff code lines and skip reading textContent on multi-child diff containers");
            assert(privSrcDiff.includes(".monaco-diff-editor") && privSrcDiff.includes("[data-diff-type]") && privSrcDiff.includes("NodeFilter.FILTER_REJECT"), "privacySpoiler must skip & FILTER_REJECT diff/monaco code subtrees");
            assert(ctxSrcDiff.includes("DIFF_VIEWER_ROOT_SEL") && ctxSrcDiff.includes("[data-diff-type]"), "contextAndSidebar domMountObserver must fast-ignore diff viewer code rows");
        }
        {
            console.log("[27/27] Testing Antigravity 2.38.0 adaptation: native context indicator hide, unified strict click/hover popover engine, 2.38.0 RU i18n & WSL parity...");
            // 1. Native 2.38.0 context-usage-indicator hidden via CSS
            const ideCss27 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/styles/ideSurfaces.css"), "utf8");
            assert(/\[data-testid="context-usage-indicator"\][\s\S]*?display:\s*none\s*!important/.test(ideCss27), "ideSurfaces.css must hide native 2.38.0 [data-testid=\"context-usage-indicator\"]");

            // 2. Unified widgetOpenMode setting placement (outside player collapsible) & extrasPlugin normalization
            const modalHtml27 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/views/settingsModal.html"), "utf8");
            const idxPop27 = modalHtml27.indexOf('id="seg-w-pop"');
            const idxPlayerChildren27 = modalHtml27.indexOf('id="sec-w-player-children"');
            assert(idxPop27 > 0 && idxPlayerChildren27 > 0 && idxPop27 < idxPlayerChildren27, "Unified #seg-w-pop must live outside #sec-w-player-children so it works even when player is disabled");

            // 3. 2.38.0 RU translations via real i18n bundle
            const checkI18n27 = (input) => {
                const span = {
                    nodeType: 1, tagName: "SPAN", className: "", children: [], childNodes: [],
                    attributes: [], getAttribute: () => null, hasAttribute: () => false,
                    closest: () => null, matches: () => false, querySelectorAll: () => [],
                    get textContent() { return this.childNodes[0]?.nodeValue || ""; },
                };
                const tn = { nodeType: 3, nodeValue: input, parentElement: span };
                span.childNodes.push(tn);
                const ctx = {
                    window: { addEventListener() {}, dispatchEvent() {} },
                    document: {
                        documentElement: null,
                        body: span,
                        createTreeWalker() {
                            let done = false;
                            return { nextNode: () => (done ? null : ((done = true), tn)) };
                        },
                    },
                    localStorage: { getItem: () => JSON.stringify({ lang: "ru" }), setItem() {} },
                    MutationObserver: function () { return { observe() {}, disconnect() {} }; },
                    NodeFilter: { SHOW_TEXT: 4 },
                    CustomEvent: function (t, o) { this.type = t; this.detail = o && o.detail; },
                    Object, Set, Map, Array, String, Number, Boolean, Math, RegExp, JSON,
                };
                ctx.globalThis = ctx;
                vm.runInNewContext(buildI18nClientJs(), ctx, { filename: "agyI18n.238.test.js" });
                return tn.nodeValue;
            };
            assert.strictEqual(checkI18n27("Instructions and tools"), "Инструкции и инструменты");
            assert.strictEqual(checkI18n27("Documents"), "Документы");
            assert.strictEqual(checkI18n27("No documents"), "Нет документов");
            assert.strictEqual(checkI18n27("Hide whitespace"), "Скрыть пробелы");
            assert.strictEqual(checkI18n27("9% used"), "9% использовано");
            assert.strictEqual(checkI18n27("47K of 512K tokens"), "47K из 512K токенов");
            assert.strictEqual(checkI18n27("72% left"), "72% осталось");
            assert.strictEqual(checkI18n27("Import cookies from Chrome (Default)"), "Импортировать cookie из Chrome (Default)");
            assert.strictEqual(checkI18n27("Site data cleared for example.com."), "Данные сайта example.com очищены.");

            // 4. Real VM runtime verification of strict unified click/hover trigger contract on #agy-ctx-ring & #agy-accounts-side-btn
            const exJs27 = extrasMod.buildExtrasClientJs("default", 55998, "tok27", { mediaEnabled: false, accountsEnabled: true, contextEnabled: true });
            const timers27 = new Map();
            let nextTid27 = 1;
            const runAllTimers27 = () => {
                const pending = [...timers27.entries()];
                timers27.clear();
                for (const [, fn] of pending) fn();
            };
            const mkEl27 = (tag, opts = {}) => {
                const attrs = new Map(Object.entries(opts.attrs || {}));
                const styleMap = new Map();
                const listeners = new Map();
                const el = {
                    nodeType: 1, tagName: String(tag).toUpperCase(),
                    id: opts.id || attrs.get("id") || "",
                    className: opts.className || "",
                    parentElement: null, get parentNode() { return this.parentElement; },
                    children: [], get childNodes() { return this.children; },
                    dataset: {}, isConnected: true, _hovered: false,
                    _text: opts.text || "",
                    get textContent() { return this._text || this.children.map((c) => c.textContent || "").join(""); },
                    set textContent(v) { this._text = String(v ?? ""); this.children = []; },
                    _innerHTML: "", get innerHTML() { return this._innerHTML; }, set innerHTML(v) { this._innerHTML = String(v ?? ""); },
                    getBoundingClientRect: () => ({ width: 140, height: 34, top: 100, left: 10, right: 150, bottom: 134 }),
                    getAttribute(k) { return k === "id" ? (this.id || null) : (attrs.has(k) ? attrs.get(k) : null); },
                    setAttribute(k, v) { attrs.set(k, String(v)); if (k === "id") this.id = String(v); },
                    removeAttribute(k) { attrs.delete(k); },
                    hasAttribute(k) { return attrs.has(k); },
                    appendChild(c) { c.parentElement = this; c.isConnected = true; this.children.push(c); return c; },
                    append(...cs) { cs.forEach((c) => this.appendChild(c)); },
                    insertBefore(c, ref) {
                        c.parentElement = this; c.isConnected = true;
                        const i = this.children.indexOf(ref);
                        if (i >= 0) this.children.splice(i, 0, c); else this.children.push(c);
                        return c;
                    },
                    remove() {
                        if (this.parentElement) {
                            const i = this.parentElement.children.indexOf(this);
                            if (i >= 0) this.parentElement.children.splice(i, 1);
                            this.parentElement = null;
                        }
                        this.isConnected = false;
                    },
                    contains(t) { for (let c = t; c; c = c.parentElement) if (c === this) return true; return false; },
                    addEventListener(t, fn) { if (!listeners.has(t)) listeners.set(t, []); listeners.get(t).push(fn); },
                    removeEventListener() {},
                    fire(t, ev = {}) {
                        const e = Object.assign({ type: t, target: this, stopPropagation() {}, preventDefault() {} }, ev);
                        if (typeof this["on" + t] === "function") this["on" + t](e);
                        for (const fn of listeners.get(t) || []) fn(e);
                    },
                    closest(sel) { let cur = this; while (cur) { if (cur.matches(sel)) return cur; cur = cur.parentElement; } return null; },
                    matches(sel) {
                        for (const p of String(sel || "").split(",").map((s) => s.trim())) {
                            if (p === ":hover") return Boolean(this._hovered);
                            if (p.startsWith("#") && this.id === p.slice(1)) return true;
                            if (p.startsWith(".") && this.className.split(/\s+/).includes(p.slice(1))) return true;
                            if (p === '[aria-label="Sidebar"]' && attrs.get("aria-label") === "Sidebar") return true;
                            if (p === 'button[data-testid="send-button"]' && this.tagName === "BUTTON" && attrs.get("data-testid") === "send-button") return true;
                            if (p.toUpperCase() === this.tagName) return true;
                        }
                        return false;
                    },
                    querySelectorAll(sel) {
                        const out = [];
                        const walk = (n) => {
                            for (const ch of n.children || []) {
                                if (sel.includes(" ")) {
                                    const [anc, desc] = sel.split(/\s+/, 2);
                                    if (ch.matches(desc) && ch.parentElement?.closest(anc)) out.push(ch);
                                } else if (ch.matches(sel)) {
                                    out.push(ch);
                                }
                                walk(ch);
                            }
                        };
                        walk(this);
                        return out;
                    },
                    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
                    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
                    style: new Proxy({}, {
                        get(_t, prop) {
                            if (prop === "setProperty") return (k, v) => styleMap.set(k, String(v));
                            if (prop === "getPropertyValue") return (k) => styleMap.get(k) || "";
                            return styleMap.get(String(prop)) || "";
                        },
                        set(_t, prop, val) {
                            styleMap.set(String(prop), String(val));
                            if (prop === "cssText") {
                                for (const decl of String(val || "").split(";")) {
                                    const idx = decl.indexOf(":");
                                    if (idx > 0) {
                                        const k = decl.slice(0, idx).trim();
                                        const v = decl.slice(idx + 1).trim();
                                        styleMap.set(k, v);
                                        styleMap.set(k.replace(/-([a-z])/g, (_, c) => c.toUpperCase()), v);
                                    }
                                }
                            }
                            return true;
                        },
                    }),
                    attachShadow() {
                        const sr = mkEl27("shadow-root");
                        const byId = new Map();
                        sr.getElementById = (id) => byId.get(id) || mkEl27("div", { id });
                        sr.querySelector = (sel) => (sel.startsWith("#") ? (byId.get(sel.slice(1)) || mkEl27("div", { id: sel.slice(1) })) : null);
                        sr.querySelectorAll = () => [];
                        sr.appendChild = (c) => {
                            if (c && typeof c._innerHTML === "string") {
                                for (const m of c._innerHTML.matchAll(/id="([^"]+)"/g)) {
                                    if (!byId.has(m[1])) byId.set(m[1], mkEl27("div", { id: m[1] }));
                                }
                            }
                            return c;
                        };
                        this.shadowRoot = sr;
                        return sr;
                    },
                };
                return el;
            };
            const root27 = mkEl27("html");
            const body27 = mkEl27("body");
            root27.appendChild(body27);
            const sidebar27 = mkEl27("aside", { attrs: { "aria-label": "Sidebar" } });
            const sw27 = mkEl27("div");
            sw27.appendChild(mkEl27("button", { text: "Настройки" }));
            sidebar27.appendChild(sw27);
            const comp27 = mkEl27("div", { className: "surface-composer" });
            comp27.appendChild(mkEl27("button", { attrs: { "data-testid": "send-button" } }));
            body27.append(sidebar27, comp27);

            const winL27 = new Map();
            const docL27 = new Map();
            const sb27 = vm.createContext({
                window: {
                    __agyShowTopTabBar: false,
                    addEventListener(t, fn) { if (!winL27.has(t)) winL27.set(t, []); winL27.get(t).push(fn); },
                    dispatchEvent(ev) { for (const fn of winL27.get(ev?.type) || []) fn(ev); },
                    innerWidth: 1280, innerHeight: 800,
                    matchMedia: () => ({ matches: false, addEventListener() {} }),
                },
                document: {
                    documentElement: root27, body: body27, hidden: false, visibilityState: "visible",
                    createElement: (t) => mkEl27(t),
                    getElementById: (id) => body27.querySelector("#" + id) || root27.querySelector("#" + id),
                    querySelector: (s) => root27.querySelector(s),
                    querySelectorAll: (s) => s.split(",").flatMap((p) => root27.querySelectorAll(p.trim())),
                    addEventListener(t, fn) { if (!docL27.has(t)) docL27.set(t, []); docL27.get(t).push(fn); },
                    removeEventListener() {},
                    createTreeWalker: () => ({ nextNode: () => null }),
                },
                getComputedStyle: () => ({ getPropertyValue: () => "", columnGap: "6px", gap: "6px", marginLeft: "0px", marginRight: "0px" }),
                localStorage: { getItem: () => null, setItem() {} },
                fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({ accounts: [] }) }),
                EventSource: function () { return { addEventListener() {}, close() {} }; },
                MutationObserver: function () { return { observe() {}, disconnect() {} }; },
                NodeFilter: { SHOW_TEXT: 4 },
                CustomEvent: function (t, o) { this.type = t; this.detail = o && o.detail; },
                setTimeout: (fn) => { const id = nextTid27++; timers27.set(id, fn); return id; },
                clearTimeout: (id) => { timers27.delete(id); },
                setInterval: () => 1, clearInterval() {},
                requestAnimationFrame: (fn) => { fn(); return 1; }, cancelAnimationFrame() {},
                Date, Math, Number, String, Boolean, Array, Object, Set, Map, WeakMap, JSON, Promise, RegExp, encodeURIComponent, parseInt, parseFloat,
            });
            sb27.window.document = sb27.document;
            sb27.self = sb27.window;
            vm.runInContext(exJs27, sb27);
            timers27.clear();

            const ring27 = sb27.document.getElementById("agy-ctx-ring");
            const pop27 = sb27.document.getElementById("agy-ctx-pop");
            const accBtn27 = sb27.document.getElementById("agy-accounts-side-btn");
            assert(ring27 && pop27 && accBtn27, "#agy-ctx-ring, #agy-ctx-pop and #agy-accounts-side-btn must be mounted");

            // A) Default "click" mode: hover MUST NOT open; click toggles open/close
            ring27._hovered = true;
            ring27.fire("mouseenter");
            runAllTimers27();
            assert.strictEqual(pop27.style.display, "none", "In click mode, hovering #agy-ctx-ring MUST NOT open #agy-ctx-pop");
            ring27.fire("click");
            assert.strictEqual(pop27.style.display, "block", "In click mode, clicking #agy-ctx-ring must open #agy-ctx-pop");
            ring27._hovered = false;
            ring27.fire("mouseleave");
            runAllTimers27();
            assert.strictEqual(pop27.style.display, "block", "In click mode, mouseleave MUST NOT close #agy-ctx-pop");
            ring27.fire("click");
            assert.strictEqual(pop27.style.display, "none", "In click mode, second click must close #agy-ctx-pop");

            // Accounts button in click mode: hover must NOT open, click toggles
            accBtn27._hovered = true;
            accBtn27.fire("mouseenter");
            runAllTimers27();
            assert.strictEqual(sb27.document.getElementById("agy-acc-side-popover"), null, "In click mode, hovering #agy-accounts-side-btn MUST NOT open accounts popover");
            accBtn27.fire("click");
            assert(sb27.document.getElementById("agy-acc-side-popover"), "In click mode, clicking #agy-accounts-side-btn must open accounts popover");
            accBtn27.fire("click");
            assert.strictEqual(sb27.document.getElementById("agy-acc-side-popover"), null, "In click mode, second click must close accounts popover");

            // B) Switch live to unified "hover" mode: hover opens, click is a STRICT NO-OP (no pin, no close, no toggle!)
            sb27.window.dispatchEvent(new sb27.CustomEvent("agy-extras-pref", { detail: { widgetOpenMode: "hover" } }));
            ring27._hovered = true;
            ring27.fire("mouseenter");
            runAllTimers27();
            assert.strictEqual(pop27.style.display, "block", "In hover mode, hovering #agy-ctx-ring must open #agy-ctx-pop");
            ring27.fire("click");
            assert.strictEqual(pop27.style.display, "block", "In hover mode, clicking #agy-ctx-ring MUST NOT close/toggle #agy-ctx-pop");
            ring27._hovered = false;
            ring27.fire("mouseleave");
            runAllTimers27();
            assert.strictEqual(pop27.style.display, "none", "In hover mode, clicking MUST NOT have pinned #agy-ctx-pop — mouseleave must still close it");

            // Accounts button in hover mode: hover opens, click is strict no-op, mouseleave closes
            accBtn27._hovered = true;
            accBtn27.fire("mouseenter");
            runAllTimers27();
            assert(sb27.document.getElementById("agy-acc-side-popover"), "In hover mode, hovering #agy-accounts-side-btn must open accounts popover");
            accBtn27.fire("click");
            assert(sb27.document.getElementById("agy-acc-side-popover"), "In hover mode, clicking #agy-accounts-side-btn MUST NOT close/pin popover");
            accBtn27._hovered = false;
            accBtn27.fire("mouseleave");
            runAllTimers27();
            assert.strictEqual(sb27.document.getElementById("agy-acc-side-popover"), null, "In hover mode, mouseleave must close accounts popover even after click");

            // C) Live switch from hover -> click closes hover-open popover cleanly
            ring27._hovered = true;
            ring27.fire("mouseenter");
            runAllTimers27();
            assert.strictEqual(pop27.style.display, "block");
            sb27.window.dispatchEvent(new sb27.CustomEvent("agy-extras-pref", { detail: { widgetOpenMode: "click" } }));
            assert.strictEqual(pop27.style.display, "none", "Switching hover -> click must close unpinned hover-open popover");

            // 5. WSL 2.38.0 resolveWslServerEnvironment parity in lsPool.js
            const lsPoolSrc27 = fs.readFileSync(path.join(ROOT, "customization/agy/host/lsPool.js"), "utf8");
            assert(lsPoolSrc27.includes("resolveWslServerEnvironment") && lsPoolSrc27.includes("WSL_ENV_EXPORTS_VAR"), "lsPool.js must mirror Antigravity 2.38.0 WSL environment forwarding");
        }

        // [28/28] Host window blur pauses player progress rAF, audio reactive loop, agentPulse polling & fallback pulse animations
        {
            console.log("[28/28] Testing host-focus blur pause for player progress rAF, audio reactive capture & agentPulse animations...");
            const ctxSrc28 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/contextAndSidebar.js"), "utf8");
            assert(ctxSrc28.includes('html[data-agy-window-blurred="1"] .surface-composer[data-agy-agent-pulse="1"]') && ctxSrc28.includes("animation-play-state:paused !important"), "contextAndSidebar fallback CSS must pause Agent Pulse keyframes when window loses focus");

            const winEvs28 = new Map();
            const sse28 = new Map();
            const rafs28 = [];
            let nextRaf28 = 1;
            let intervalFn28 = null;
            let pollCalls28 = 0;
            const mkEl28 = (tag, opts = {}) => {
                const attrs = new Map(Object.entries(opts.attrs || {}));
                const ch = [];
                const cls = new Set(opts.classes || []);
                const smap = new Map();
                const el = {
                    nodeType: 1, tagName: String(tag || "div").toUpperCase(),
                    id: opts.id || attrs.get("id") || "",
                    parentElement: null, children: ch, childNodes: ch, dataset: {}, isConnected: true,
                    textContent: opts.text || "", innerHTML: "",
                    style: { setProperty(k, v) { smap.set(k, String(v)); }, getPropertyValue(k) { return smap.get(k) || ""; } },
                    classList: {
                        add(...c) { c.forEach((x) => cls.add(x)); },
                        remove(...c) { c.forEach((x) => cls.delete(x)); },
                        toggle(c, f) { const on = f !== undefined ? !!f : !cls.has(c); if (on) cls.add(c); else cls.delete(c); return on; },
                        contains: (c) => cls.has(c),
                    },
                    setAttribute(k, v) { attrs.set(k, String(v)); },
                    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
                    hasAttribute(k) { return attrs.has(k); },
                    removeAttribute(k) { attrs.delete(k); },
                    appendChild(c) { if (c && typeof c === "object") { c.parentElement = el; ch.push(c); } return c; },
                    insertBefore(c, ref) {
                        if (c && typeof c === "object") {
                            c.parentElement = el;
                            const idx = ref ? ch.indexOf(ref) : -1;
                            if (idx >= 0) ch.splice(idx, 0, c);
                            else ch.push(c);
                        }
                        return c;
                    },
                    prepend(c) { if (c && typeof c === "object") { c.parentElement = el; ch.unshift(c); } return c; },
                    append(...ns) { ns.forEach((c) => el.appendChild(c)); },
                    contains: (other) => { let c = other; while (c) { if (c === el) return true; c = c.parentElement; } return false; },
                    matches: (sel) => String(sel).split(",").some((s) => s.trim() === `#${el.id}` || (el.classList.contains("surface-composer") && s.trim() === ".surface-composer")),
                    closest: () => null,
                    querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
                    querySelectorAll(sel) {
                        const out = [];
                        const walk = (n) => {
                            for (const c of n.children || []) {
                                if (c.matches?.(sel)) out.push(c);
                                walk(c);
                            }
                        };
                        walk(el);
                        return out;
                    },
                    addEventListener() {}, removeEventListener() {},
                    getBoundingClientRect: () => ({ left: 10, top: 10, width: 100, height: 24, right: 110, bottom: 34 }),
                    attachShadow() {
                        const sr = {
                            children: [], childNodes: [],
                            appendChild(c) { this.children.push(c); return c; },
                            append(...ns) { ns.forEach((c) => this.appendChild(c)); },
                            getElementById(id) { return mkEl28("div", { id }); },
                            querySelector(s) { return mkEl28("div", { id: String(s).replace(/^#/, "") }); },
                            querySelectorAll: () => [], addEventListener() {}, removeEventListener() {},
                        };
                        this.shadowRoot = sr;
                        return sr;
                    },
                };
                return el;
            };
            const html28 = mkEl28("html");
            const head28 = mkEl28("head");
            const body28 = mkEl28("body");
            const comp28 = mkEl28("div", { id: "comp-28", classes: ["surface-composer"] });
            const origSetAttr28 = comp28.setAttribute.bind(comp28);
            comp28.setAttribute = (k, v) => { if (k === "data-agy-agent-pulse") pollCalls28++; origSetAttr28(k, v); };
            body28.appendChild(comp28);
            html28.append(head28, body28);
            const doc28 = {
                documentElement: html28, head: head28, body: body28, hidden: false, visibilityState: "visible",
                createElement: (t) => mkEl28(t),
                createTextNode: (t) => ({ nodeType: 3, textContent: String(t || ""), nodeValue: String(t || "") }),
                createTreeWalker: () => ({ nextNode: () => null }),
                getElementById: (id) => { const w = (n) => { if (n.id === id) return n; for (const c of n.children) { const r = w(c); if (r) return r; } return null; }; return w(html28); },
                querySelector: (s) => html28.querySelector(s),
                querySelectorAll: (s) => html28.querySelectorAll(s),
                addEventListener() {}, removeEventListener() {},
            };
            const timers28 = [];
            const intervals28 = [];
            const sb28 = {
                window: {
                    document: doc28, innerWidth: 1280, innerHeight: 800, __agyShowTopTabBar: true,
                    addEventListener(ev, fn) { if (!winEvs28.has(ev)) winEvs28.set(ev, []); winEvs28.get(ev).push(fn); },
                    removeEventListener() {}, dispatchEvent(ev) { for (const fn of [...(winEvs28.get(ev.type) || [])]) fn(ev); },
                    CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
                },
                CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
                NodeFilter: { SHOW_TEXT: 4 }, Node: { ELEMENT_NODE: 1, TEXT_NODE: 3 },
                performance: { now: () => 0 }, document: doc28,
                localStorage: { getItem: () => null, setItem() {} },
                EventSource: class { addEventListener(ev, fn) { sse28.set(ev, fn); } close() {} },
                fetch: (url) => {
                    const u = String(url);
                    if (u.includes("/extras/config")) return Promise.resolve({ json: () => Promise.resolve({ showPlayer: true, audioSpectrumEnabled: true, audioBorderPulseEnabled: true, agentPulse: true, lyricsBarMode: "composer" }) });
                    if (u.includes("/media/lyrics")) return Promise.resolve({ json: () => Promise.resolve({ ok: true, synced: "[00:05.00] Hello\n[00:10.00] World" }) });
                    return Promise.resolve({ json: () => Promise.resolve({}) });
                },
                MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } },
                ResizeObserver: class { observe() {} disconnect() {} },
                getComputedStyle: () => ({ getPropertyValue: () => "", display: "flex", visibility: "visible", opacity: "1", columnGap: "6px", marginLeft: "4px", marginRight: "0px" }),
                requestAnimationFrame: (fn) => { const id = nextRaf28++; rafs28.push({ id, fn, cancelled: false }); return id; },
                cancelAnimationFrame: (id) => { for (const r of rafs28) if (r.id === id) r.cancelled = true; },
                setTimeout: (fn, ms) => { const h = setTimeout(fn, ms); timers28.push(h); return h; }, clearTimeout,
                setInterval: (fn, ms) => {
                    if (ms === 800) intervalFn28 = fn;
                    const h = setInterval(fn, ms); intervals28.push(h); return h;
                },
                clearInterval,
                Date, Math, Number, String, Boolean, Array, Object, Set, Map, WeakMap, JSON, Promise, RegExp, encodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
            };
            sb28.window.window = sb28.window;
            sb28.globalThis = sb28.window;
            vm.runInNewContext(buildExtrasClientJs("default", 12345, "tok28"), sb28, { filename: "extras.blur28.test.js" });
            await new Promise((r) => setTimeout(r, 25));

            sse28.get("media")?.({ data: JSON.stringify({ title: "Track", artist: "Art", status: "Playing", pos: 6, dur: 60 }) });
            await new Promise((r) => setTimeout(r, 25));
            assert.strictEqual(sb28.window.__agyPlayerApi.getState().rafActive, true, "Playing synced media while focused must run progress rAF");

            // Host window blur must stop player progress rAF, move audioReactive to paused_hidden & skip 800ms agentPulse polling
            sb28.window.dispatchEvent(new sb28.window.CustomEvent("agy-host-focus", { detail: { focused: false, source: "host" } }));
            assert.strictEqual(sb28.window.__agyPlayerApi.getState().rafActive, false, "Host window blur must pause player progress rAF");
            assert.strictEqual(sb28.window.__agyExtrasApi.getAudioStatus().status, "paused_hidden", "Host window blur must pause audioReactive loop");
            pollCalls28 = 0;
            if (intervalFn28) intervalFn28();
            assert.strictEqual(pollCalls28, 0, "800ms agentPulse poll must skip DOM scan while host window is blurred");

            // Refocusing resumes player rAF
            sb28.window.dispatchEvent(new sb28.window.CustomEvent("agy-host-focus", { detail: { focused: true, source: "host" } }));
            assert.strictEqual(sb28.window.__agyPlayerApi.getState().rafActive, true, "Refocusing host window must resume player progress rAF");

            timers28.forEach((h) => clearTimeout(h));
            intervals28.forEach((h) => clearInterval(h));
        }
        // [29/29] Eliminate composer EQ per-span GPU layer explosion & fft-live CSS transition storm + blurred sidebar interval gating
        {
            console.log("[29/29] Testing composer EQ zero per-span will-change, zero fft-live CSS transition storm & blurred sidebar poll skip...");
            const ctxSrc29 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/contextAndSidebar.js"), "utf8");
            const plSrc29 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/playerWidget.js"), "utf8");
            assert(/#agy-composer-eq\s*\{[\s\S]*?contain:\s*layout style paint;/.test(ctxSrc29), "#agy-composer-eq container must isolate repaints via contain: layout style paint");
            assert(!/#agy-composer-eq\s+span\s*\{[^}]*will-change:\s*transform/.test(ctxSrc29), "#agy-composer-eq span must NOT set per-bar will-change: transform (avoids 150-260 VRAM layers)");
            assert(/#agy-composer-eq\.active\.fft-live\s+span\s*\{[^}]*transition:\s*none\s*!important/.test(ctxSrc29), "#agy-composer-eq.active.fft-live span must disable CSS transition so JS FFT loop does not spawn thousands of transitions/sec");
            assert(!/#agy-side-pl-eq\s+span\s*\{[^}]*will-change:\s*transform/.test(plSrc29), "#agy-side-pl-eq span must NOT lock permanent will-change: transform");
            assert(/sidebarSyncIntervalTimer\s*=\s*setInterval\(\(\)\s*=>\s*\{\s*if\s*\(!isTabVisible\s*\|\|\s*!isHostWindowFocused\(\)/.test(ctxSrc29), "sidebarSyncIntervalTimer must skip DOM checks while host window is blurred");
        }
        // [30/30] Runtime main-thread optimization: layout-free isNodeVisibleQuick fast-reject, idle agentPulse poll gating, DOM text estimate cache & i18n batch dedup
        {
            console.log("[30/30] Testing layout-free isNodeVisibleQuick, idle agentPulse dirty-gating, context text cache & i18n dedup...");
            const ctxSrc30 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/contextAndSidebar.js"), "utf8");
            const i18nSrc30 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/i18nEngine.js"), "utf8");
            assert(
                ctxSrc30.includes("cachedCascadeAnchorEl") &&
                ctxSrc30.includes("agentPulseDomDirty") &&
                ctxSrc30.includes("cachedDomTextEstimate"),
                "contextAndSidebar.js must cache cascade Fiber anchor, dirty-gate idle agentPulse polls, and cache chat text estimates"
            );
            assert(
                i18nSrc30.includes("root.children && root.children.length > 0 && root.querySelectorAll") &&
                i18nSrc30.includes("const pendingI18nAddedNodes = new Set();") &&
                i18nSrc30.includes("I18N_FRAME_BUDGET_MS"),
                "i18nEngine.js must skip querySelectorAll on leaf markdown nodes and deduplicate/batch mutations via rAF frame budget"
            );

            // Real VM verification of isNodeVisibleQuick zero-reflow fast-reject & getLiveContextInfo textContent caching
            const extrasMod30 = require(path.join(ROOT, "customization/agy/plugins/extrasPlugin.js"));
            let bcrCallsHidden = 0;
            let textContentReads = 0;
            let qsaCalls = 0;
            const intervalCallbacks30 = [];
            const makeMockEl30 = (opts = {}) => ({
                nodeType: 1,
                tagName: opts.tagName || "DIV",
                id: opts.id || "",
                hidden: Boolean(opts.hidden),
                isConnected: true,
                parentElement: opts.parentElement || null,
                style: { display: opts.display || "", visibility: "", opacity: "", setProperty() {}, getPropertyValue: () => "" },
                dataset: {},
                children: [],
                childNodes: [],
                childElementCount: 2,
                lastElementChild: { id: "last-msg" },
                classList: { contains: () => false, add() {}, remove() {}, toggle() {} },
                hasAttribute: (k) => k === "hidden" && Boolean(opts.hidden),
                getAttribute: (k) => (k === "aria-hidden" && opts.ariaHidden ? "true" : null),
                setAttribute() {},
                removeAttribute() {},
                addEventListener() {},
                removeEventListener() {},
                appendChild() {},
                querySelector: () => null,
                querySelectorAll: () => { qsaCalls++; return []; },
                closest: () => null,
                matches: () => false,
                getBoundingClientRect: () => {
                    if (opts.trackBcr) bcrCallsHidden++;
                    return { width: 100, height: 30, left: 0, top: 0, right: 100, bottom: 30 };
                },
            });
            const mainBody30 = makeMockEl30({ id: "main-chat" });
            Object.defineProperty(mainBody30, "textContent", {
                get() {
                    textContentReads++;
                    return "Hello world test conversation message";
                },
            });
            const docEl30 = makeMockEl30({ tagName: "HTML" });
            const bodyEl30 = makeMockEl30({ tagName: "BODY" });
            const doc30 = {
                documentElement: docEl30,
                body: bodyEl30,
                head: makeMockEl30({ tagName: "HEAD" }),
                hidden: false,
                visibilityState: "visible",
                readyState: "complete",
                createElement: (t) => makeMockEl30({ tagName: String(t || "DIV").toUpperCase() }),
                getElementById: (id) => (id === "root" ? bodyEl30 : null),
                querySelector: (sel) => (sel === "[data-main-content-body]" ? mainBody30 : null),
                querySelectorAll: () => { qsaCalls++; return []; },
                addEventListener() {},
                removeEventListener() {},
            };
            const win30 = {
                document: doc30,
                __agyHostWindowFocused: true,
                addEventListener() {},
                removeEventListener() {},
                dispatchEvent() {},
                getComputedStyle: () => ({ display: "block", visibility: "visible", opacity: "1" }),
                CustomEvent: function CustomEvent(t, o) { this.type = t; this.detail = o?.detail; },
            };
            const sb30 = {
                window: win30,
                document: doc30,
                console,
                Date,
                Math,
                Number,
                String,
                Boolean,
                Array,
                Object,
                Set,
                Map,
                WeakMap,
                WeakSet,
                RegExp,
                JSON,
                Promise,
                CustomEvent: win30.CustomEvent,
                getComputedStyle: win30.getComputedStyle,
                MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } },
                ResizeObserver: class { observe() {} disconnect() {} },
                setTimeout: () => 1,
                clearTimeout() {},
                setInterval: (fn, ms) => { intervalCallbacks30.push({ fn, ms }); return intervalCallbacks30.length; },
                clearInterval() {},
                requestAnimationFrame: () => 1,
                cancelAnimationFrame() {},
                fetch: async () => ({ ok: false, json: async () => ({}) }),
            };
            sb30.globalThis = sb30;
            const exJs30 = extrasMod30.buildExtrasClientJs("default", 0, "", {
                includeWallpaper: false,
                includeMedia: false,
                includeContext: true,
                includeAccounts: false,
                includePrivacy: false,
            });
            vm.runInNewContext(exJs30, sb30);
            const api30 = win30.__agyExtrasApi;
            assert(api30 && typeof api30.isNodeVisibleQuick === "function", "__agyExtrasApi.isNodeVisibleQuick must be available");

            // 1) Hidden / aria-hidden / display:none elements must fast-reject BEFORE calling getBoundingClientRect()
            const hiddenParent = makeMockEl30({ ariaHidden: true });
            const hiddenChild = makeMockEl30({ parentElement: hiddenParent, trackBcr: true });
            const inlineNoneChild = makeMockEl30({ display: "none", trackBcr: true });
            assert.strictEqual(api30.isNodeVisibleQuick(hiddenChild), false);
            assert.strictEqual(api30.isNodeVisibleQuick(inlineNoneChild), false);
            assert.strictEqual(bcrCallsHidden, 0, "isNodeVisibleQuick must reject aria-hidden / display:none elements BEFORE forcing layout via getBoundingClientRect()");

            // 2) getLiveContextInfo must reuse cached DOM text estimate on consecutive calls when chat did not mutate
            if (typeof api30.getLiveContextInfo === "function") {
                textContentReads = 0;
                const c1 = api30.getLiveContextInfo();
                const c2 = api30.getLiveContextInfo();
                assert.strictEqual(c1.chars, c2.chars);
                assert.strictEqual(textContentReads, 1, "getLiveContextInfo must cache main.textContent estimate while chat DOM is unchanged");
            }

            // 3) Idle 800ms agentPulsePollTimer must skip redundant querySelectorAll sweeps when nothing mutated
            const pulsePoll = intervalCallbacks30.find((x) => x.ms === 800);
            assert(pulsePoll, "800ms agentPulsePollTimer must be registered");
            pulsePoll.fn(); // initial dirty tick clears agentPulseDomDirty
            const qsaBeforeIdleTick = qsaCalls;
            pulsePoll.fn(); // second tick while idle & clean must skip heavy DOM querySelectorAll
            assert.strictEqual(qsaCalls, qsaBeforeIdleTick, "Idle agentPulsePollTimer tick without DOM mutations must skip full-DOM querySelectorAll scans");
        }

        // [31/31] i18nEngine.js rAF time-budget batching (~4ms/frame) prevents synchronous MO main-thread stalls
        {
            console.log("[31/31] Testing i18nEngine.js rAF time-budget batching across frames...");
            const i18nPlugin31 = require(path.join(ROOT, "customization/agy/plugins/i18nPlugin.js"));
            const i18nJs31 = i18nPlugin31.buildI18nClientJs("ru");
            let moCb31 = null;
            const rafQueue31 = [];
            let nowMs31 = 100;
            const mkNode31 = (tag, txt = "") => {
                const el = {
                    nodeType: 1, tagName: tag.toUpperCase(), id: "", className: "", isConnected: true,
                    childNodes: [], children: [], parentElement: null,
                    getAttribute: () => null, setAttribute() {}, hasAttribute: () => false,
                    matches: () => false, closest: () => null,
                    querySelectorAll: () => [],
                };
                if (txt) {
                    const tn = { nodeType: 3, nodeValue: txt, isConnected: true, parentElement: el };
                    el.childNodes.push(tn);
                }
                return el;
            };
            const root31 = mkNode31("html");
            const body31 = mkNode31("body");
            const sb31 = {
                document: {
                    documentElement: root31, body: body31, hidden: false,
                    addEventListener() {}, removeEventListener() {},
                    createTreeWalker(root) {
                        const list = [];
                        const walk = (n) => {
                            if (!n || !n.childNodes) return;
                            for (const c of n.childNodes) {
                                if (c.nodeType === 3) list.push(c);
                                else if (c.nodeType === 1) walk(c);
                            }
                        };
                        walk(root);
                        let i = 0;
                        return { nextNode: () => { nowMs31 += 3; return i < list.length ? list[i++] : null; } };
                    },
                },
                NodeFilter: { SHOW_TEXT: 4 },
                CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
                localStorage: { getItem: () => null, setItem() {} },
                performance: { now: () => nowMs31 },
                requestAnimationFrame: (fn) => { rafQueue31.push(fn); return rafQueue31.length; },
                cancelAnimationFrame() {},
                MutationObserver: function (cb) {
                    moCb31 = cb;
                    return { observe() {}, disconnect() {}, takeRecords: () => [] };
                },
                addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
                console, Math, Date, Number, String, Boolean, Array, Object, Set, Map, WeakMap, JSON, RegExp, Error, Promise,
            };
            sb31.window = sb31;
            sb31.globalThis = sb31;
            vm.runInNewContext(i18nJs31, sb31, { filename: "i18nEngine.rafBudget.test.js" });
            assert(typeof moCb31 === "function", "i18nEngine must register MutationObserver in RU mode");

            const batchNodes31 = [];
            for (let i = 0; i < 6; i++) {
                const wrap = mkNode31("div");
                const btn = mkNode31("button", "Copy code");
                btn.parentElement = wrap;
                wrap.childNodes.push(btn);
                wrap.children.push(btn);
                batchNodes31.push(wrap);
            }
            rafQueue31.length = 0;
            moCb31([{ type: "childList", target: body31, addedNodes: batchNodes31 }]);
            assert.strictEqual(batchNodes31[0].children[0].childNodes[0].nodeValue, "Copy code", "MO callback must defer translation to rAF instead of walking synchronously");
            assert.strictEqual(rafQueue31.length, 1, "MO batch must schedule exactly 1 rAF flush");

            // Frame 1 exceeds 4ms budget (3ms/walker.nextNode -> stops before finishing all 6 containers) and yields remainder to Frame 2!
            const frame1 = rafQueue31.shift();
            frame1();
            const translatedAfterF1 = batchNodes31.filter((w) => w.children[0].childNodes[0].nodeValue === "Копировать код").length;
            assert(translatedAfterF1 >= 1 && translatedAfterF1 < batchNodes31.length, `Frame 1 must yield after ~4ms budget (translated ${translatedAfterF1}/${batchNodes31.length})`);
            assert.strictEqual(rafQueue31.length, 1, "Remaining nodes must be scheduled into next rAF frame");

            // Drain remaining frames until all nodes are translated
            let safety31 = 0;
            while (rafQueue31.length > 0 && safety31++ < 20) {
                rafQueue31.shift()();
            }
            const translatedAll = batchNodes31.filter((w) => w.children[0].childNodes[0].nodeValue === "Копировать код").length;
            assert.strictEqual(translatedAll, batchNodes31.length, "All queued nodes must finish translating across yielded rAF frames");

            // Regression (Bug #5a): Single giant newly-mounted container yields mid-subtree after 4ms budget and resumes across frames
            const giantRoot31 = mkNode31("div");
            for (let i = 0; i < 40; i++) {
                const btn = mkNode31("button", "Copy code");
                btn.parentElement = giantRoot31;
                giantRoot31.childNodes.push(btn);
                giantRoot31.children.push(btn);
            }
            rafQueue31.length = 0;
            moCb31([{ type: "childList", target: body31, addedNodes: [giantRoot31] }]);
            assert.strictEqual(rafQueue31.length, 1);
            rafQueue31.shift()();
            const giantAfterF1 = giantRoot31.children.filter((b) => b.childNodes[0].nodeValue === "Копировать код").length;
            assert(giantAfterF1 >= 1 && giantAfterF1 < 40, `Single large container must yield mid-subtree after 4ms budget (translated ${giantAfterF1}/40)`);
            assert.strictEqual(rafQueue31.length, 1, "Unfinished TreeWalker must reschedule into next rAF frame");
            let gSafety = 0;
            while (rafQueue31.length > 0 && gSafety++ < 30) rafQueue31.shift()();
            const giantAll = giantRoot31.children.filter((b) => b.childNodes[0].nodeValue === "Копировать код").length;
            assert.strictEqual(giantAll, 40, "Yielded giant container must finish translating all 40 descendants across frames");

            // Regression (Bug #5b): Switching to EN clears pending rAF batch cleanly
            let cancelledRafCount31 = 0;
            sb31.cancelAnimationFrame = () => { cancelledRafCount31++; };
            const pendingWrap31 = mkNode31("div");
            const pendingBtn31 = mkNode31("button", "Copy code");
            pendingBtn31.parentElement = pendingWrap31;
            pendingWrap31.childNodes.push(pendingBtn31);
            pendingWrap31.children.push(pendingBtn31);
            rafQueue31.length = 0;
            moCb31([{ type: "childList", target: body31, addedNodes: [pendingWrap31] }]);
            assert.strictEqual(rafQueue31.length, 1);
            sb31.window.__agyI18n.setLang("en");
            assert.strictEqual(cancelledRafCount31, 1, "setLang('en') must cancel any pending rAF i18n batch");
        }

        // [32/32] Recording #4 regressions: Welcome/login screen RU i18n fixes + agyScrolling flush deferral in i18nEngine & privacySpoiler
        {
            console.log("[32/32] Testing Recording #4 i18n auth screen fixes & agyScrolling rAF flush deferral in i18nEngine + privacySpoiler...");
            const i18nPlugin32 = require(path.join(ROOT, "customization/agy/plugins/i18nPlugin.js"));
            const i18nJs32 = i18nPlugin32.buildI18nClientJs("ru");
            let moCb32 = null;
            const rafQueue32 = [];
            const mkNode32 = (tag, txt = "", attrs = {}) => {
                const a = new Map(Object.entries(attrs || {}));
                const el = {
                    nodeType: 1, tagName: tag.toUpperCase(), id: "", className: "", isConnected: true, dataset: {},
                    childNodes: [], children: [], parentElement: null,
                    getAttribute: (k) => (a.has(k) ? a.get(k) : null),
                    setAttribute: (k, v) => a.set(k, String(v)),
                    hasAttribute: (k) => a.has(k),
                    matches: (s) => String(s || "").split(",").some((p) => {
                        const t = p.trim();
                        return t === '[data-testid="conversation-list-sidebar"]' && el.getAttribute("data-testid") === "conversation-list-sidebar";
                    }),
                    closest: (s) => {
                        for (let cur = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
                            if (cur.getAttribute("data-testid") === "conversation-list-sidebar" && String(s).includes("conversation-list-sidebar")) return cur;
                        }
                        return null;
                    },
                    querySelectorAll: () => [],
                };
                if (txt) {
                    const tn = { nodeType: 3, nodeValue: txt, isConnected: true, parentElement: el };
                    el.childNodes.push(tn);
                }
                return el;
            };
            const root32 = mkNode32("html");
            const body32 = mkNode32("body");
            const sb32 = {
                document: {
                    documentElement: root32, body: body32, hidden: false,
                    addEventListener() {}, removeEventListener() {},
                    createTreeWalker(root) {
                        const list = [];
                        const walk = (n) => {
                            if (!n || !n.childNodes) return;
                            for (const c of n.childNodes) {
                                if (c.nodeType === 3) list.push(c);
                                else if (c.nodeType === 1) walk(c);
                            }
                        };
                        walk(root);
                        let i = 0;
                        return { nextNode: () => (i < list.length ? list[i++] : null) };
                    },
                },
                NodeFilter: { SHOW_TEXT: 4 },
                CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
                localStorage: { getItem: () => null, setItem() {} },
                performance: { now: () => 50 },
                requestAnimationFrame: (fn) => { rafQueue32.push(fn); return rafQueue32.length; },
                cancelAnimationFrame() {},
                MutationObserver: function (cb) { moCb32 = cb; return { observe() {}, disconnect() {}, takeRecords: () => [] }; },
                addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
                console, Math, Date, Number, String, Boolean, Array, Object, Set, Map, WeakMap, JSON, RegExp, Error, Promise,
            };
            sb32.window = sb32; sb32.globalThis = sb32;
            vm.runInNewContext(i18nJs32, sb32, { filename: "i18nLoginAndScroll32.test.js" });

            const authSamples32 = [
                ["Welcome to Antigravity!", "Добро пожаловать в Antigravity!"],
                ["Welcome to Antigravity", "Добро пожаловать в Antigravity"],
                ["Welcome, Alice!", "Добро пожаловать, Alice!"],
                ["Continue with Google", "Войти через Google"],
                ["Use Business Account", "Корпоративный аккаунт"],
                ["Having trouble signing in?", "Проблемы со входом?"],
            ];
            for (const [srcTxt, expTxt] of authSamples32) {
                const got32 = sb32.window.__agyI18n._translateTextForTest(srcTxt);
                assert.strictEqual(got32, expTxt, `RU i18n for '${srcTxt}' mismatch`);
                assert(!got32.includes("Добро пожаловать, to "), "Must never produce mixed 'Добро пожаловать, to Antigravity!'");
            }

            // While data-agy-scrolling="1", i18nEngine yields its batch rAF cleanly without touching DOM; draining resumes once cleared
            root32.dataset.agyScrolling = "1";
            const scrollDeferBtn = mkNode32("button", "Copy code");
            const deferWrap = mkNode32("div");
            scrollDeferBtn.parentElement = deferWrap;
            deferWrap.childNodes.push(scrollDeferBtn); deferWrap.children.push(scrollDeferBtn);
            rafQueue32.length = 0;
            moCb32([{ type: "childList", target: body32, addedNodes: [deferWrap] }]);
            assert.strictEqual(rafQueue32.length, 1);
            rafQueue32.shift()();
            assert.strictEqual(scrollDeferBtn.childNodes[0].nodeValue, "Copy code", "i18nEngine must defer batch translation during active data-agy-scrolling='1'");
            assert.strictEqual(rafQueue32.length, 1, "i18nEngine must re-schedule rAF while agyScrolling='1'");
            delete root32.dataset.agyScrolling;
            while (rafQueue32.length > 0) rafQueue32.shift()();
            assert.strictEqual(scrollDeferBtn.childNodes[0].nodeValue, "Копировать код", "After agyScrolling clears, deferred i18n batch must translate cleanly");

            // Also verify privacySpoiler defers flushDeferredPrivacyNodes during data-agy-scrolling="1"
            const privSrc32 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/privacySpoiler.js"), "utf8");
            const privRafQueue32 = [];
            let privObsCb32 = null;
            const privRoot32 = mkNode32("html");
            privRoot32.dataset = { agyPrivacy: "1", agyPrivacyStyle: "mask", agyPrivacyPaths: "1", agyScrolling: "1" };
            const privSidebar32 = mkNode32("div", "", { "data-testid": "conversation-list-sidebar" });
            const privRow32 = mkNode32("div", "", { "data-index": "7" });
            const privRowP32 = mkNode32("p", "leaked.user@gmail.com");
            privRow32.parentElement = privSidebar32; privSidebar32.childNodes.push(privRow32); privSidebar32.children.push(privRow32);
            privRowP32.parentElement = privRow32; privRow32.childNodes.push(privRowP32); privRow32.children.push(privRowP32);
            const privBody32 = mkNode32("body");
            privBody32.childNodes.push(privSidebar32); privBody32.children.push(privSidebar32);
            privRoot32.childNodes.push(privBody32);
            const privSb32 = {
                window: {
                    innerWidth: 1280, innerHeight: 800,
                    addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
                    CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
                },
                document: {
                    documentElement: privRoot32, body: privBody32, readyState: "complete", visibilityState: "visible", hidden: false,
                    createElement: (t) => mkNode32(t),
                    createTextNode: (v) => ({ nodeType: 3, nodeValue: v, isConnected: true, parentElement: null }),
                    createTreeWalker(r) {
                        const list = [];
                        const walk = (n) => { for (const c of n.childNodes) { if (c.nodeType === 3) list.push(c); else walk(c); } };
                        walk(r);
                        let i = 0;
                        return { nextNode: () => (i < list.length ? list[i++] : null) };
                    },
                    getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, removeEventListener() {},
                },
                NodeFilter: { SHOW_TEXT: 4 },
                localStorage: { getItem: () => null, setItem() {} },
                getComputedStyle: () => ({ getPropertyValue: () => "" }),
                requestAnimationFrame: (fn) => { privRafQueue32.push(fn); return privRafQueue32.length; },
                cancelAnimationFrame() {},
                setTimeout() { return 1; }, clearTimeout() {}, setInterval() { return 1; }, clearInterval() {},
                MutationObserver: function (cb) { privObsCb32 = cb; return { observe() {}, disconnect() {}, takeRecords: () => [] }; },
                fetch: async () => ({ ok: true, json: async () => ({ accounts: [] }) }),
                performance: { now: () => 50 },
                console, Math, Date, Number, String, Boolean, Array, Object, Set, Map, WeakMap, JSON, RegExp, Error, Promise,
            };
            privSb32.window.window = privSb32.window; privSb32.window.document = privSb32.document; privSb32.globalThis = privSb32;
            const privPrefix = `const state = { privacyMode: true, privacyHideStyle: "mask", privacyRevealMode: "modifier", privacyHidePaths: true };
                const BASE_THEME = {};
                function getThemeCfg() { return state; }
                let cachedKnownPrivacyNames = null;
                function invalidatePrivacyNameCache() { cachedKnownPrivacyNames = null; }
                function getPrivacyPrefs() { return { enabled: true, hideStyle: "mask", revealMode: "modifier", hidePaths: true }; }
                function syncPrivacySpoilerDom() {}
            `;
            vm.runInNewContext(privPrefix + "\n" + privSrc32, privSb32, { filename: "privacyScrolling32.test.js" });
            assert(typeof privObsCb32 === "function", "privacySpoiler must attach MutationObserver");
            privRafQueue32.length = 0;
            privObsCb32([{ type: "childList", target: privSidebar32, addedNodes: [privRow32] }]);
            assert(privRafQueue32.length >= 1, "Virtualized sidebar mutation must queue deferred rAF in privacySpoiler");
            privRafQueue32.shift()();
            assert.strictEqual(privRowP32.childNodes[0].nodeValue, "leaked.user@gmail.com", "While data-agy-scrolling='1', privacySpoiler must yield without mutating DOM");
            assert(privRafQueue32.length >= 1, "privacySpoiler must re-queue deferred flush until scroll stops");
        }

        // [33/33] Desktop recording audit: split greeting RU i18n, See all (N), virtualized sidebar row/heading i18n & Privacy PII token/email/greeting closure
        {
            console.log("[33/33] Testing split greeting RU i18n, sidebar virtualizer headings/buttons & multi-token/email Privacy closure (blur + mask)...");
            const i18nPlugin33 = require(path.join(ROOT, "customization/agy/plugins/i18nPlugin.js"));
            const i18nJs33 = i18nPlugin33.buildI18nClientJs("ru");
            let i18nMoCb33 = null;
            const i18nRafQ33 = [];
            const mkEl33 = (tag, txt = "", attrs = {}) => {
                const a = new Map(Object.entries(attrs || {}));
                const ch = [];
                const el = {
                    nodeType: 1, tagName: String(tag || "DIV").toUpperCase(), id: a.get("id") || "", className: "", isConnected: true, dataset: {},
                    childNodes: ch,
                    get children() { return ch.filter((c) => c && c.nodeType === 1); },
                    parentElement: null, parentNode: null,
                    getAttribute: (k) => (a.has(k) ? a.get(k) : null),
                    setAttribute: (k, v) => a.set(k, String(v)),
                    hasAttribute: (k) => a.has(k),
                    removeAttribute: (k) => a.delete(k),
                    appendChild(c) {
                        if (c) {
                            if (c.parentNode && c.parentNode.childNodes) {
                                const oldIdx = c.parentNode.childNodes.indexOf(c);
                                if (oldIdx >= 0) c.parentNode.childNodes.splice(oldIdx, 1);
                            }
                            c.parentElement = el;
                            c.parentNode = el;
                            ch.push(c);
                        }
                        return c;
                    },
                    insertBefore(newNode, refNode) {
                        if (!newNode) return newNode;
                        if (newNode.parentNode && newNode.parentNode.childNodes) {
                            const oldIdx = newNode.parentNode.childNodes.indexOf(newNode);
                            if (oldIdx >= 0) newNode.parentNode.childNodes.splice(oldIdx, 1);
                        }
                        newNode.parentElement = el;
                        newNode.parentNode = el;
                        const idx = refNode ? ch.indexOf(refNode) : -1;
                        if (idx >= 0) ch.splice(idx, 0, newNode);
                        else ch.push(newNode);
                        return newNode;
                    },
                    replaceChild(newNode, oldNode) {
                        const idx = ch.indexOf(oldNode);
                        if (idx >= 0) {
                            newNode.parentElement = el;
                            newNode.parentNode = el;
                            ch[idx] = newNode;
                        }
                        return oldNode;
                    },
                    normalize() {
                        for (let i = ch.length - 1; i > 0; i--) {
                            if (ch[i].nodeType === 3 && ch[i - 1].nodeType === 3) {
                                ch[i - 1].nodeValue += ch[i].nodeValue;
                                ch.splice(i, 1);
                            }
                        }
                    },
                    get previousSibling() {
                        if (!el.parentNode) return null;
                        const arr = el.parentNode.childNodes;
                        const i = arr.indexOf(el);
                        return i > 0 ? arr[i - 1] : null;
                    },
                    get previousElementSibling() {
                        if (!el.parentNode) return null;
                        const arr = el.parentNode.childNodes;
                        for (let i = arr.indexOf(el) - 1; i >= 0; i--) {
                            if (arr[i].nodeType === 1) return arr[i];
                        }
                        return null;
                    },
                    get textContent() {
                        return ch.map((c) => (c.nodeType === 3 ? c.nodeValue : c.textContent)).join("");
                    },
                    set textContent(v) {
                        ch.length = 0;
                        if (v !== "") el.appendChild(mkText33(String(v)));
                    },
                    matches: (s) => String(s || "").split(",").some((p) => {
                        const t = p.trim();
                        if (!t) return false;
                        const tl = t.toLowerCase();
                        if (tl === "button") return el.tagName === "BUTTON";
                        if (t.startsWith("[") && t.endsWith("]")) {
                            const inner = t.slice(1, -1).trim();
                            const eq = inner.indexOf("=");
                            if (eq === -1) return el.hasAttribute(inner);
                            const k = inner.slice(0, eq).trim();
                            const v = inner.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
                            return el.getAttribute(k) === v;
                        }
                        return false;
                    }),
                    closest: (s) => {
                        const rawParts = String(s || "").split(",").map((x) => x.trim());
                        for (let cur = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
                            for (const p of rawParts) {
                                if (p === '[data-testid="conversation-list-sidebar"] [data-index]') {
                                    if (cur.hasAttribute("data-index") && cur.parentElement?.getAttribute("data-testid") === "conversation-list-sidebar") return cur;
                                } else if (cur.matches(p)) {
                                    return cur;
                                }
                            }
                        }
                        return null;
                    },
                    querySelectorAll: (s) => {
                        const out = [];
                        const walk = (node) => {
                            for (const c of (node.children || [])) {
                                if (c.nodeType === 1) {
                                    if (c.matches(s)) out.push(c);
                                    walk(c);
                                }
                            }
                        };
                        walk(el);
                        return out;
                    },
                };
                if (txt) el.appendChild(mkText33(txt));
                return el;
            };
            const mkText33 = (v) => {
                const tn = {
                    nodeType: 3, nodeValue: String(v), isConnected: true, parentElement: null, parentNode: null,
                    get previousSibling() {
                        if (!tn.parentNode) return null;
                        const arr = tn.parentNode.childNodes;
                        const i = arr.indexOf(tn);
                        return i > 0 ? arr[i - 1] : null;
                    },
                    splitText(offset) {
                        const head = tn.nodeValue.slice(0, offset);
                        const tail = tn.nodeValue.slice(offset);
                        tn.nodeValue = head;
                        const next = mkText33(tail);
                        if (tn.parentNode) {
                            const idx = tn.parentNode.childNodes.indexOf(tn);
                            next.parentNode = tn.parentNode;
                            next.parentElement = tn.parentElement;
                            tn.parentNode.childNodes.splice(idx + 1, 0, next);
                        }
                        return next;
                    },
                };
                return tn;
            };

            const iRoot33 = mkEl33("html");
            const iBody33 = mkEl33("body");
            const iH1 = mkEl33("h1");
            const iGreetPre = mkText33("Good morning, ");
            const iPrivSpan = mkEl33("span", "Faith", { "data-agy-spoiler-wrap": "1", "data-agy-spoiler": "1" });
            const iGreetTail = mkText33(", what should we build today?");
            iH1.appendChild(iGreetPre);
            iH1.appendChild(iPrivSpan);
            iH1.appendChild(iGreetTail);
            const iH2 = mkEl33("h2", ". Where should we pick up?");
            iBody33.appendChild(iH1);
            iBody33.appendChild(iH2);

            const iSb33 = {
                document: {
                    documentElement: iRoot33, body: iBody33, hidden: false,
                    addEventListener() {}, removeEventListener() {},
                    createTextNode: (v) => mkText33(v),
                    createElement: (t) => mkEl33(t),
                    createTreeWalker(root, _what, filter) {
                        const list = [];
                        const walk = (n) => {
                            if (!n || !n.childNodes) return;
                            for (const c of n.childNodes) {
                                if (c.nodeType === 1) {
                                    const dec = filter && typeof filter.acceptNode === "function" ? filter.acceptNode(c) : 3;
                                    if (dec === 2) continue;
                                    walk(c);
                                } else if (c.nodeType === 3) {
                                    list.push(c);
                                }
                            }
                        };
                        walk(root);
                        let idx = 0;
                        return { nextNode: () => (idx < list.length ? list[idx++] : null) };
                    },
                },
                NodeFilter: { SHOW_ELEMENT: 1, SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2, FILTER_SKIP: 3 },
                CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
                localStorage: { getItem: () => null, setItem() {} },
                performance: { now: () => 50 },
                requestAnimationFrame: (fn) => { i18nRafQ33.push(fn); return i18nRafQ33.length; },
                cancelAnimationFrame() {},
                MutationObserver: function (cb) { i18nMoCb33 = cb; return { observe() {}, disconnect() {}, takeRecords: () => [] }; },
                addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
                console, Math, Date, Number, String, Boolean, Array, Object, Set, Map, WeakMap, JSON, RegExp, Error, Promise,
            };
            iSb33.window = iSb33; iSb33.globalThis = iSb33;
            vm.runInNewContext(i18nJs33, iSb33, { filename: "i18nSplitAndSidebar33.test.js" });

            assert.strictEqual(iSb33.window.__agyI18n._translateTextForTest("Good morning, Faith, what should we build today?"), "Доброе утро, Faith, что будем создавать сегодня?");
            assert.strictEqual(iSb33.window.__agyI18n._translateTextForTest("See all (14)"), "Показать все (14)");
            assert.strictEqual(iSb33.window.__agyI18n._translateTextForTest("Show 18 More"), "Показать ещё 18");
            assert.strictEqual(iGreetPre.nodeValue, "Доброе утро, ", "Split greeting prefix must translate cleanly");
            assert.strictEqual(iGreetTail.nodeValue, ", что будем создавать сегодня?", "Split comma-leading React greeting tail must translate cleanly");
            assert.strictEqual(iH2.textContent, ". На чём мы остановились?", "Split period-leading greeting tail must translate cleanly");

            // Sidebar virtualizer mutation: Projects + See all + Show N More MUST translate while user project/chat titles stay EN
            const convList33 = mkEl33("div", "", { "data-testid": "conversation-list-sidebar" });
            const vRow33 = mkEl33("div", "", { "data-index": "0" });
            const secHdr33 = mkEl33("span", "Projects");
            const seeAllBtn33 = mkEl33("button", "See all (12)");
            const show18Btn33 = mkEl33("button", "Show 18 More");
            const convRow33 = mkEl33("div", "", { "data-testid": "conversation-row-sidebar" });
            const convTitle33 = mkEl33("span", "Projects"); // user chat named "Projects" must stay protected
            convRow33.appendChild(convTitle33);
            const projHdr33 = mkEl33("div", "", { "data-testid": "project-header" });
            const projTitle33 = mkEl33("span", "Projects"); // project named "Projects" must stay protected
            const projMore33 = mkEl33("button", "Show 3 More");
            projHdr33.appendChild(projTitle33);
            projHdr33.appendChild(projMore33);
            vRow33.appendChild(secHdr33);
            vRow33.appendChild(seeAllBtn33);
            vRow33.appendChild(show18Btn33);
            vRow33.appendChild(convRow33);
            vRow33.appendChild(projHdr33);
            convList33.appendChild(vRow33);
            iBody33.appendChild(convList33);
            i18nRafQ33.length = 0;
            i18nMoCb33([{ type: "childList", target: convList33, addedNodes: [vRow33] }]);
            while (i18nRafQ33.length > 0) i18nRafQ33.shift()();
            assert.strictEqual(secHdr33.textContent, "Проекты", "Sidebar section heading 'Projects' inside virtualizer [data-index] must translate");
            assert.strictEqual(seeAllBtn33.textContent, "Показать все (12)", "Sidebar 'See all (12)' inside [data-index] must translate");
            assert.strictEqual(show18Btn33.textContent, "Показать ещё 18", "Sidebar 'Show 18 More' inside [data-index] must translate");
            assert.strictEqual(projMore33.textContent, "Показать ещё 3", "Project 'Show 3 More' button must translate");
            assert.strictEqual(convTitle33.textContent, "Projects", "User conversation title inside conversation-row-sidebar must remain protected");
            assert.strictEqual(projTitle33.textContent, "Projects", "User project folder name inside project-header must remain protected");

            // Privacy Mode: multi-word displayName ('Faith Chapman'), email local-part ('chapman.work@company.com'), split greeting nodes, blur + mask + __agyPrivacy.refresh()
            const privSrc33 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/privacySpoiler.js"), "utf8");
            const pRoot33 = mkEl33("html");
            pRoot33.dataset = { agyPrivacy: "1", agyPrivacyStyle: "blur", agyPrivacyReveal: "modifier", agyPrivacyPaths: "1" };
            const pBody33 = mkEl33("body");
            const pHomeGreet33 = mkEl33("h1", "Доброе утро, Faith, что будем создавать сегодня?");
            const pSplitGreet33 = mkEl33("div");
            pSplitGreet33.appendChild(mkEl33("span", "Good morning, "));
            const pSplitNameSpan33 = mkEl33("span", "Faith");
            pSplitGreet33.appendChild(pSplitNameSpan33);
            pSplitGreet33.appendChild(mkEl33("span", ", ready to work"));
            const pLocalEl33 = mkEl33("div", "Signed in as chapman on workstation");
            const pWelcomeApp33 = mkEl33("div", "Welcome to Antigravity!");
            pBody33.appendChild(pHomeGreet33);
            pBody33.appendChild(pSplitGreet33);
            pBody33.appendChild(pLocalEl33);
            pBody33.appendChild(pWelcomeApp33);
            pRoot33.appendChild(pBody33);
            const pListeners33 = new Map();
            const pWin33 = {
                innerWidth: 1280, innerHeight: 800,
                addEventListener(ev, fn) { if (!pListeners33.has(ev)) pListeners33.set(ev, []); pListeners33.get(ev).push(fn); },
                removeEventListener() {},
                dispatchEvent(ev) { for (const fn of (pListeners33.get(ev?.type) || []).slice()) fn(ev); },
                CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
            };
            const pSb33 = {
                window: pWin33,
                document: {
                    documentElement: pRoot33, body: pBody33, readyState: "complete", visibilityState: "visible", hidden: false,
                    createElement: (t) => mkEl33(t),
                    createTextNode: (v) => mkText33(v),
                    createTreeWalker(root, _what, filter) {
                        const list = [];
                        const walk = (n) => {
                            for (const c of (n.childNodes || [])) {
                                if (c.nodeType === 1) {
                                    const dec = filter && typeof filter.acceptNode === "function" ? filter.acceptNode(c) : 3;
                                    if (dec === 2) continue;
                                    walk(c);
                                } else if (c.nodeType === 3) list.push(c);
                            }
                        };
                        walk(root);
                        let idx = 0;
                        return { nextNode: () => (idx < list.length ? list[idx++] : null) };
                    },
                    getElementById: () => null, querySelector: () => null,
                    querySelectorAll: (s) => pBody33.querySelectorAll(s),
                    addEventListener() {}, removeEventListener() {},
                },
                NodeFilter: { SHOW_ELEMENT: 1, SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2, FILTER_SKIP: 3 },
                localStorage: { getItem: () => null, setItem() {} },
                getComputedStyle: () => ({ getPropertyValue: () => "" }),
                requestAnimationFrame: () => 1, cancelAnimationFrame() {},
                setTimeout: () => 1, clearTimeout() {}, setInterval: () => 1, clearInterval() {},
                MutationObserver: function () { return { observe() {}, disconnect() {}, takeRecords: () => [] }; },
                fetch: async () => ({ ok: true, json: async () => ({ accounts: [] }) }),
                performance: { now: () => 50 },
                console, Math, Date, Number, String, Boolean, Array, Object, Set, Map, WeakMap, JSON, RegExp, Error, Promise,
            };
            pWin33.document = pSb33.document; pSb33.globalThis = pSb33;
            const privPrefix33 = `
                const accountsList = [{ id: "acc1", displayName: "Faith Chapman", email: "chapman.dev@example.com" }];
                function updateAccountButtonUi() {}
                function renderAccountsMenu() {}
                function bootExtrasRuntime() {}
            `;
            vm.runInNewContext(privPrefix33 + "\n" + privSrc33, pSb33, { filename: "privacyClosure33.test.js" });
            assert(pWin33.__agyPrivacy && typeof pWin33.__agyPrivacy.refresh === "function", "privacySpoiler must expose window.__agyPrivacy.refresh for zero-frame pre-reveal masking");
            pWin33.__agyPrivacy.refresh();
            const homeBlurWraps = pHomeGreet33.querySelectorAll('[data-agy-spoiler="1"]');
            assert.strictEqual(homeBlurWraps.length, 1, "Blur mode must isolate & blur ONLY first name token 'Faith' in greeting");
            assert.strictEqual(homeBlurWraps[0].textContent, "Faith");
            assert.strictEqual(pSplitNameSpan33.getAttribute("data-agy-spoiler"), "1", "Split React greeting span 'Faith' must be blurred");
            const chapmanBlurs = pLocalEl33.querySelectorAll('[data-agy-spoiler="1"]');
            assert.strictEqual(chapmanBlurs.length, 1, "Email local-part token 'chapman' must be isolated & blurred in body text");
            assert.strictEqual(chapmanBlurs[0].textContent, "chapman");
            assert.strictEqual(pWelcomeApp33.querySelectorAll('[data-agy-spoiler="1"]').length, 0, "'Welcome to Antigravity!' must not trigger greeting name privacy false positive");

            // Mask mode via agy-privacy-sync on existing blurred DOM -> unwraps blur spans and masks inline!
            pRoot33.dataset.agyPrivacyStyle = "mask";
            pWin33.dispatchEvent(new pSb33.window.CustomEvent("agy-privacy-sync", { detail: { privacyMode: true, privacyHideStyle: "mask", force: true } }));
            assert.strictEqual(pHomeGreet33.textContent, "Доброе утро, F••••, что будем создавать сегодня?", "Switching blur->mask via agy-privacy-sync must unwrap blur & apply text masking");
            assert.strictEqual(pLocalEl33.textContent, "Signed in as c•••• on workstation", "Switching blur->mask must mask email local-part token 'chapman'");

            // Fresh VM run directly in mask mode with EMPTY accountsList (proving frame-0 greeting mask before /accounts/list resolves!)
            const pMaskListeners33 = new Map();
            const pMaskWin33 = { ...pWin33, addEventListener(ev, fn) { if (!pMaskListeners33.has(ev)) pMaskListeners33.set(ev, []); pMaskListeners33.get(ev).push(fn); }, dispatchEvent() {} };
            const pMaskSb33 = { ...pSb33, window: pMaskWin33 };
            pMaskSb33.document = { ...pSb33.document };
            pMaskWin33.document = pMaskSb33.document;
            pMaskSb33.globalThis = pMaskSb33;
            pRoot33.dataset.agyPrivacyStyle = "mask";
            const pHomeMask33 = mkEl33("h1", "Доброе утро, Faith, что будем создавать сегодня?");
            const pSplitMask33 = mkEl33("div");
            pSplitMask33.appendChild(mkEl33("span", "Welcome back, "));
            const pSplitMaskName33 = mkEl33("span", "Chapman");
            pSplitMask33.appendChild(pSplitMaskName33);
            pBody33.childNodes.length = 0;
            pBody33.appendChild(pHomeMask33);
            pBody33.appendChild(pSplitMask33);
            vm.runInNewContext(`
                const accountsList = [];
                function updateAccountButtonUi() {}
                function renderAccountsMenu() {}
                function bootExtrasRuntime() {}
            ` + "\n" + privSrc33, pMaskSb33, { filename: "privacyMaskCold33.test.js" });
            assert.strictEqual(pHomeMask33.textContent, "Доброе утро, F••••, что будем создавать сегодня?", "Mask mode must mask greeting name BEFORE accountsList finishes loading");
            assert.strictEqual(pSplitMask33.textContent, "Welcome back, C••••", "Mask mode must mask split React greeting span before accountsList loads");
        }

        // ---- [34/34] Recording audit #1/#5/#6: i18n missing keys + wakeup flush, Comment/sibling greeting privacy + popover blur-skip ----
        {
            console.log("[34/34] Testing Select branch/Orchestrator/Show less i18n, Comment-node & comma-tail greeting privacy, and popover blur-skip...");
            const dictJs34 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/i18nDict.js"), "utf8");
            const engJs34 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/i18nEngine.js"), "utf8");
            const i18nJs34 = dictJs34 + "\n" + engJs34;
            const privSrc34 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/privacySpoiler.js"), "utf8");
            const ctxSrc34 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/contextAndSidebar.js"), "utf8");

            const mkNode34 = (nodeType, tagOrVal, attrsInit = {}) => {
                const n = {
                    nodeType,
                    tagName: nodeType === 1 ? String(tagOrVal || "DIV").toUpperCase() : undefined,
                    nodeValue: nodeType === 3 || nodeType === 8 ? String(tagOrVal || "") : undefined,
                    childNodes: [],
                    children: [],
                    parentElement: null,
                    parentNode: null,
                    style: { cssText: "", backdropFilter: "", setProperty() {} },
                    attrs: {},
                    dataset: {},
                    get previousSibling() {
                        if (!this.parentNode) return null;
                        const idx = this.parentNode.childNodes.indexOf(this);
                        return idx > 0 ? this.parentNode.childNodes[idx - 1] : null;
                    },
                    get nextSibling() {
                        if (!this.parentNode) return null;
                        const idx = this.parentNode.childNodes.indexOf(this);
                        return idx >= 0 && idx + 1 < this.parentNode.childNodes.length ? this.parentNode.childNodes[idx + 1] : null;
                    },
                    get firstChild() { return this.childNodes[0] || null; },
                    splitText(offset) {
                        if (this.nodeType !== 3) return null;
                        const s = String(this.nodeValue || "");
                        const idx = Math.max(0, Math.min(s.length, Number(offset) || 0));
                        this.nodeValue = s.slice(0, idx);
                        const tail = mkNode34(3, s.slice(idx));
                        if (this.parentNode) {
                            const ref = this.nextSibling;
                            if (ref) this.parentNode.insertBefore(tail, ref);
                            else this.parentNode.appendChild(tail);
                        }
                        return tail;
                    },
                    normalize() {
                        const out = [];
                        for (const c of this.childNodes) {
                            if (c.nodeType === 3 && (!c.nodeValue || c.nodeValue.length === 0)) continue;
                            if (c.nodeType === 3 && out.length > 0 && out[out.length - 1].nodeType === 3) {
                                out[out.length - 1].nodeValue += c.nodeValue;
                                c.parentNode = null; c.parentElement = null;
                            } else {
                                out.push(c);
                            }
                        }
                        this.childNodes = out;
                        this.children = out.filter((c) => c.nodeType === 1);
                    },
                    get textContent() { return this.nodeType === 3 ? this.nodeValue : (this.nodeType === 8 ? "" : this.childNodes.map((c) => c.textContent).join("")); },
                    set textContent(v) {
                        if (this.nodeType === 3) { this.nodeValue = String(v); return; }
                        this.childNodes.length = 0; this.children.length = 0;
                        if (v !== "" && v != null) this.appendChild(mkNode34(3, String(v)));
                    },
                    setAttribute(k, v) {
                        this.attrs[k] = String(v);
                        if (k.startsWith("data-")) {
                            const ck = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
                            this.dataset[ck] = String(v);
                        }
                    },
                    getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; },
                    hasAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k); },
                    removeAttribute(k) {
                        delete this.attrs[k];
                        if (k.startsWith("data-")) delete this.dataset[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())];
                    },
                    appendChild(c) {
                        if (c.parentNode && Array.isArray(c.parentNode.childNodes)) {
                            const oldP = c.parentNode;
                            const oIdx = oldP.childNodes.indexOf(c);
                            if (oIdx >= 0) oldP.childNodes.splice(oIdx, 1);
                            oldP.children = oldP.childNodes.filter((ch) => ch.nodeType === 1);
                        }
                        c.parentNode = this;
                        c.parentElement = this.nodeType === 1 ? this : this.parentElement;
                        this.childNodes.push(c);
                        if (c.nodeType === 1) this.children.push(c);
                        return c;
                    },
                    insertBefore(newN, refN) {
                        if (!refN) return this.appendChild(newN);
                        if (newN.parentNode && Array.isArray(newN.parentNode.childNodes)) {
                            const oldP = newN.parentNode;
                            const oIdx = oldP.childNodes.indexOf(newN);
                            if (oIdx >= 0) oldP.childNodes.splice(oIdx, 1);
                            oldP.children = oldP.childNodes.filter((ch) => ch.nodeType === 1);
                        }
                        const idx = this.childNodes.indexOf(refN);
                        if (idx < 0) return this.appendChild(newN);
                        newN.parentNode = this;
                        newN.parentElement = this;
                        this.childNodes.splice(idx, 0, newN);
                        if (newN.nodeType === 1) {
                            this.children.length = 0;
                            for (const c of this.childNodes) if (c.nodeType === 1) this.children.push(c);
                        }
                        return newN;
                    },
                    replaceChild(newN, oldN) {
                        const idx = this.childNodes.indexOf(oldN);
                        if (idx >= 0) {
                            newN.parentNode = this; newN.parentElement = this;
                            this.childNodes[idx] = newN;
                            oldN.parentNode = null; oldN.parentElement = null;
                        }
                        this.children.length = 0;
                        for (const c of this.childNodes) if (c.nodeType === 1) this.children.push(c);
                        return oldN;
                    },
                    matches(sel) {
                        return sel.split(",").map((s) => s.trim()).some((p) => {
                            const am = p.match(/^\[([^\]=]+)="([^"]+)"\]$/);
                            if (am) return this.getAttribute(am[1]) === am[2];
                            const am2 = p.match(/^\[([^\]]+)\]$/);
                            if (am2) return this.hasAttribute(am2[1]);
                            return this.tagName === p.toUpperCase();
                        });
                    },
                    closest(sel) { let cur = this; while (cur && cur.nodeType === 1) { if (cur.matches(sel)) return cur; cur = cur.parentElement; } return null; },
                    querySelectorAll(sel) {
                        const out = [];
                        const walk = (root) => { for (const c of root.childNodes) { if (c.nodeType === 1) { if (c.matches(sel)) out.push(c); walk(c); } } };
                        walk(this);
                        return out;
                    },
                    addEventListener() {}, removeEventListener() {},
                };
                for (const [k, v] of Object.entries(attrsInit || {})) n.setAttribute(k, v);
                return n;
            };
            const mkEl34 = (t, txt, attrs) => { const e = mkNode34(1, t, attrs); if (txt != null) e.appendChild(mkNode34(3, txt)); return e; };

            // 1. i18n keys + Sidebar "Show less" + agy-tab-visibility queued batch flush
            const iRoot34 = mkEl34("html");
            const iBody34 = mkEl34("body");
            const sbAside34 = mkEl34("aside", null, { "aria-label": "Sidebar" });
            const showLessBtn34 = mkEl34("button", "Show less");
            sbAside34.appendChild(showLessBtn34);
            iBody34.appendChild(sbAside34);
            iRoot34.appendChild(iBody34);
            const iListeners34 = new Map();
            let iMoCb34 = null;
            const iRafQ34 = [];
            const iWin34 = {
                addEventListener(ev, fn) { if (!iListeners34.has(ev)) iListeners34.set(ev, []); iListeners34.get(ev).push(fn); },
                removeEventListener() {},
                dispatchEvent(ev) { for (const fn of (iListeners34.get(ev?.type) || []).slice()) fn(ev); },
                CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
            };
            const iSb34 = {
                window: iWin34,
                document: {
                    documentElement: iRoot34, body: iBody34, hidden: false,
                    addEventListener() {}, removeEventListener() {},
                    createTreeWalker(root, _w, filter) {
                        const list = [];
                        const walk = (n) => {
                            for (const c of (n.childNodes || [])) {
                                if (c.nodeType === 1) {
                                    const dec = filter && typeof filter.acceptNode === "function" ? filter.acceptNode(c) : 3;
                                    if (dec === 2) continue;
                                    walk(c);
                                } else if (c.nodeType === 3) list.push(c);
                            }
                        };
                        walk(root);
                        let idx = 0;
                        return { nextNode: () => (idx < list.length ? list[idx++] : null) };
                    },
                },
                NodeFilter: { SHOW_ELEMENT: 1, SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2, FILTER_SKIP: 3 },
                localStorage: { getItem: () => null, setItem() {} },
                performance: { now: () => 50 },
                requestAnimationFrame: (fn) => { iRafQ34.push(fn); return iRafQ34.length; },
                cancelAnimationFrame() {},
                MutationObserver: function (cb) { iMoCb34 = cb; return { observe() {}, disconnect() {}, takeRecords: () => [] }; },
                console, Math, Date, Number, String, Boolean, Array, Object, Set, Map, WeakMap, JSON, RegExp, Error, Promise,
            };
            iWin34.document = iSb34.document; iSb34.globalThis = iSb34;
            vm.runInNewContext(i18nJs34, iSb34, { filename: "i18nAudit34.test.js" });
            assert.strictEqual(iWin34.__agyI18n._translateTextForTest("Select branch"), "Выбрать ветку");
            assert.strictEqual(iWin34.__agyI18n._translateTextForTest("Orchestrator (Neon)"), "Оркестратор (Неон)");
            assert.strictEqual(iWin34.__agyI18n._translateTextForTest("Hey"), "Привет");
            assert.strictEqual(iWin34.__agyI18n._translateTextForTest("Hey,"), "Привет,");
            assert.strictEqual(showLessBtn34.textContent, "Свернуть", "Sidebar toggle button 'Show less' must translate inside [aria-label=\"Sidebar\"]");

            const lazyBranchBtn34 = mkEl34("button", "Select branch");
            iBody34.appendChild(lazyBranchBtn34);
            iRafQ34.length = 0;
            iMoCb34([{ type: "childList", target: iBody34, addedNodes: [lazyBranchBtn34] }]);
            assert.strictEqual(lazyBranchBtn34.textContent, "Select branch", "MutationObserver queues into rAF batch initially");
            iWin34.dispatchEvent(new iWin34.CustomEvent("agy-tab-visibility", { detail: { visible: true } }));
            assert.strictEqual(lazyBranchBtn34.textContent, "Выбрать ветку", "agy-tab-visibility(visible:true) must flush queued pending batches without waiting another rAF");

            // 2. privacySpoiler: Comment-separated greeting + leading comma sentence + delayed sibling greeting invalidation + 3-char email token + Unicode path
            const pRoot34 = mkEl34("html");
            pRoot34.dataset = { agyPrivacy: "1", agyPrivacyStyle: "blur", agyPrivacyReveal: "modifier", agyPrivacyPaths: "1" };
            const pBody34 = mkEl34("body");
            pRoot34.appendChild(pBody34);
            const greetCommentBox34 = mkEl34("div");
            greetCommentBox34.appendChild(mkEl34("span", "Привет, "));
            greetCommentBox34.appendChild(mkNode34(8, "react-empty"));
            const greetTailTn34 = mkNode34(3, "Faith, what should we build today?");
            greetCommentBox34.appendChild(greetTailTn34);
            const lateSibGreet34 = mkEl34("div");
            const lateNameSpan34 = mkEl34("span", "Faith");
            lateSibGreet34.appendChild(lateNameSpan34); // mounted BEFORE greeting prefix!
            const shortTokenEl34 = mkEl34("div", "Signed in as ali (ivan_k)");
            const uniPathEl34 = mkEl34("div", "Open C:\\Users\\Иван Иванов\\work\\secret.ts");
            pBody34.appendChild(greetCommentBox34);
            pBody34.appendChild(lateSibGreet34);
            pBody34.appendChild(shortTokenEl34);
            pBody34.appendChild(uniPathEl34);

            let pMoCb34 = null;
            const pWin34 = { addEventListener() {}, removeEventListener() {}, dispatchEvent() {}, CustomEvent: iWin34.CustomEvent };
            const pSb34 = {
                window: pWin34,
                document: {
                    documentElement: pRoot34, body: pBody34, readyState: "complete", visibilityState: "visible", hidden: false,
                    createElement: (t) => mkNode34(1, t),
                    createTextNode: (v) => mkNode34(3, v),
                    createTreeWalker: iSb34.document.createTreeWalker,
                    getElementById: () => null, querySelector: () => null, querySelectorAll: (s) => pBody34.querySelectorAll(s),
                    addEventListener() {}, removeEventListener() {},
                },
                NodeFilter: iSb34.NodeFilter, localStorage: iSb34.localStorage, getComputedStyle: () => ({ getPropertyValue: () => "" }),
                requestAnimationFrame: () => 1, cancelAnimationFrame() {}, setTimeout: () => 1, clearTimeout() {}, setInterval: () => 1, clearInterval() {},
                MutationObserver: function (cb) { pMoCb34 = cb; return { observe() {}, disconnect() {}, takeRecords: () => [] }; },
                fetch: async () => ({ ok: true, json: async () => ({ accounts: [] }) }),
                performance: { now: () => 50 },
                console, Math, Date, Number, String, Boolean, Array, Object, Set, Map, WeakMap, JSON, RegExp, Error, Promise,
            };
            pWin34.document = pSb34.document; pSb34.globalThis = pSb34;
            vm.runInNewContext(`
                const accountsList = [{ id: "a34", winUser: "ivan_k", email: "ali.xu@corp.io" }];
                function updateAccountButtonUi() {}
                function renderAccountsMenu() {}
                function bootExtrasRuntime() {}
            ` + "\n" + privSrc34, pSb34, { filename: "privacyAudit34.test.js" });

            const wrappedFaith34 = greetCommentBox34.querySelectorAll('[data-agy-spoiler-wrap="1"]');
            assert.strictEqual(wrappedFaith34.length, 1, "Comment-separated React greeting must blur ONLY 'Faith' before comma tail");
            assert.strictEqual(wrappedFaith34[0].textContent, "Faith");
            assert.strictEqual(greetCommentBox34.textContent, "Привет, Faith, what should we build today?");
            pWin34.__agyPrivacy.refresh();
            assert.strictEqual(greetCommentBox34.querySelectorAll('[data-agy-spoiler="1"]').length, 1, "Re-scanning greeting container must NOT strip spoiler from wrapped 'Faith' when accountsList lacks 'Faith'");
            assert.strictEqual(lateNameSpan34.getAttribute("data-agy-spoiler"), null, "Isolated 'Faith' before prefix arrives must not falsely blur");

            const prePrefixSpan34 = mkEl34("span", "Welcome back, ");
            lateSibGreet34.insertBefore(prePrefixSpan34, lateNameSpan34);
            pMoCb34([{ type: "childList", target: lateSibGreet34, addedNodes: [prePrefixSpan34] }]);
            assert.strictEqual(lateNameSpan34.getAttribute("data-agy-spoiler"), "1", "Sibling greeting arrival must invalidate stale PRIVACY_CLEAN and blur 'Faith'");

            const shortBlur34 = shortTokenEl34.querySelectorAll('[data-agy-spoiler="1"]').map((n) => n.textContent);
            assert(shortBlur34.includes("ali") && shortBlur34.includes("ivan_k"), "Must blur 3-char email token & non-synthetic winUser (" + JSON.stringify(shortBlur34) + ")");
            pRoot34.dataset.agyPrivacyStyle = "mask";
            pWin34.__agyPrivacy.refresh();
            assert(uniPathEl34.textContent.includes("~\\work\\secret.ts"), "Unicode Windows user folder must mask cleanly: " + uniPathEl34.textContent);

            // 3. contextAndSidebar popover blur-skip check
            assert(ctxSrc34.includes('getAttribute("data-agy-blur-skip") === "1"'), "Context & sidebar account popovers must respect data-agy-blur-skip");
        }
        }

        // ---- [35/35] 60 FPS Context/Sidebar/Vault Motion: Popover Closing Lifecycles, Vault scaleX Meter, EQ Zero-Height Transition & Hybrid Chat/Sidebar Enter ----
        {
            console.log("[35/35] Testing Context popover closing lifecycles, Vault Backdrop Root & meter scaleX, EQ height removal & Hybrid chat/sidebar enter...");
            const ctxSrc35 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/contextAndSidebar.js"), "utf8");
            assert(!/#agy-vault-modal\s*\{[^}]*backdrop-filter\s*:\s*blur\(/i.test(ctxSrc35), "#agy-vault-modal must NOT blur outer backdrop (zero Backdrop Root)");
            assert(/#agy-composer-eq\s*\{[^}]*contain:\s*layout style paint;/.test(ctxSrc35) && !/#agy-composer-eq\s*\{[^}]*transition:[^;\n]*\bheight\b/.test(ctxSrc35), "#agy-composer-eq must not animate layout height");

            const timers35 = [];
            let tid35 = 1;
            const winL35 = new Map();
            const docL35 = new Map();
            const mkEl35 = (tag, opts = {}) => {
                const attrs = new Map(Object.entries(opts.attrs || {}));
                const cls = new Set();
                const styleProps = new Map();
                const ch = [];
                const el = {
                    nodeType: 1, tagName: String(tag).toUpperCase(),
                    get id() { return attrs.get("id") || ""; },
                    set id(v) { if (v) attrs.set("id", String(v)); else attrs.delete("id"); },
                    children: ch, childNodes: ch, parentElement: null, parentNode: null, isConnected: true, dataset: {},
                    style: {
                        display: "", left: "", bottom: "", right: "", opacity: "", transform: "",
                        setProperty: (k, v) => styleProps.set(String(k), String(v)),
                        getPropertyValue: (k) => styleProps.get(String(k)) || "",
                        removeProperty: (k) => styleProps.delete(String(k)),
                    },
                    get className() { return Array.from(cls).join(" "); },
                    set className(v) { cls.clear(); String(v || "").split(/\s+/).filter(Boolean).forEach((x) => cls.add(x)); },
                    classList: {
                        add: (...a) => a.forEach((x) => cls.add(x)),
                        remove: (...a) => a.forEach((x) => cls.delete(x)),
                        toggle: (c, f) => { const on = f === undefined ? !cls.has(c) : Boolean(f); if (on) cls.add(c); else cls.delete(c); return on; },
                        contains: (c) => cls.has(c),
                    },
                    setAttribute: (k, v) => attrs.set(k, String(v)),
                    getAttribute: (k) => attrs.get(k) ?? null,
                    hasAttribute: (k) => attrs.has(k),
                    removeAttribute: (k) => attrs.delete(k),
                    appendChild(c) { c.parentElement = el; c.parentNode = el; ch.push(c); return c; },
                    append(...ns) { ns.forEach((n) => el.appendChild(n)); },
                    remove() { if (el.parentElement) { const idx = el.parentElement.children.indexOf(el); if (idx >= 0) el.parentElement.children.splice(idx, 1); el.parentElement = null; } },
                    addEventListener(t, fn) { if (!el._ev) el._ev = new Map(); if (!el._ev.has(t)) el._ev.set(t, []); el._ev.get(t).push(fn); },
                    attachShadow() { const sh = mkEl35("shadow"); sh.append = (...ns) => { ns.forEach((n) => sh.appendChild(n)); }; el.shadowRoot = sh; return sh; },
                    fire(t) { const ev = { target: el, stopPropagation() {}, preventDefault() {} }; if (typeof el["on" + t] === "function") el["on" + t](ev); for (const fn of (el._ev?.get(t) || []).slice()) fn(ev); },
                    getBoundingClientRect: () => ({ left: 12, top: 700, right: 180, bottom: 730, width: 168, height: 30 }),
                    matches: (sel) => String(sel || "").split(",").some((s) => {
                        const t = s.trim();
                        if (!t) return false;
                        if (t.startsWith("#")) return el.id === t.slice(1);
                        if (t.startsWith(".")) return cls.has(t.slice(1));
                        if (t === ".surface-composer") return cls.has("surface-composer");
                        if (t === "[data-main-content-body]") return attrs.has("data-main-content-body");
                        if (t.includes('[aria-label="Sidebar"]')) return attrs.get("aria-label") === "Sidebar";
                        if (t === 'button[data-testid="send-button"]') return el.tagName === "BUTTON" && attrs.get("data-testid") === "send-button";
                        if (t.includes("conversation-row-sidebar")) return attrs.get("data-testid") === "conversation-row-sidebar";
                        if (t.includes("agy-user-bubble") && cls.has("agy-user-bubble")) return true;
                        if (t.includes("data-message-id") && attrs.has("data-message-id")) return true;
                        if (t.toUpperCase() === el.tagName) return true;
                        return false;
                    }),
                    closest: (sel) => {
                        let c = el;
                        while (c && c.nodeType === 1) { if (c.matches(sel)) return c; c = c.parentElement; }
                        return null;
                    },
                    insertBefore(node, ref) {
                        node.parentElement = el; node.parentNode = el;
                        const prev = ch.indexOf(node); if (prev >= 0) ch.splice(prev, 1);
                        const idx = ref ? ch.indexOf(ref) : -1;
                        if (idx >= 0) ch.splice(idx, 0, node); else ch.push(node);
                        return node;
                    },
                    querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
                    querySelectorAll(sel) {
                        const out = [];
                        const parts = String(sel || "").split(",").map((s) => s.trim()).filter(Boolean);
                        const walk = (n) => {
                            for (const c of n.children || []) {
                                for (const p of parts) {
                                    if (p.includes(" ")) {
                                        const [anc, desc] = p.split(/\s+/, 2);
                                        if (c.matches(desc) && c.parentElement?.closest(anc)) { out.push(c); break; }
                                    } else if (c.matches(p)) {
                                        out.push(c); break;
                                    }
                                }
                                walk(c);
                            }
                        };
                        walk(el);
                        return out;
                    },
                };
                if (opts.id) el.id = opts.id;
                if (opts.text) el.textContent = opts.text;
                return el;
            };
            const root35 = mkEl35("html");
            root35.setAttribute("data-agy-boot", "ready");
            const head35 = mkEl35("head");
            const body35 = mkEl35("body");
            const sidebar35 = mkEl35("aside", { attrs: { "aria-label": "Sidebar" } });
            const sw35 = mkEl35("div");
            sw35.appendChild(mkEl35("button", { text: "Настройки" }));
            sidebar35.appendChild(sw35);
            const main35 = mkEl35("div", { attrs: { "data-main-content-body": "1" } });
            const comp35 = mkEl35("div");
            comp35.className = "surface-composer";
            comp35.appendChild(mkEl35("button", { attrs: { "data-testid": "send-button" } }));
            body35.append(sidebar35, main35, comp35);
            let moCb35 = null;
            const sb35 = vm.createContext({
                window: {
                    __agyShowTopTabBar: false,
                    innerWidth: 1280, innerHeight: 800,
                    addEventListener(t, fn) { if (!winL35.has(t)) winL35.set(t, []); winL35.get(t).push(fn); },
                    dispatchEvent(ev) { for (const fn of winL35.get(ev?.type) || []) fn(ev); },
                    matchMedia: () => ({ matches: false, addEventListener() {} }),
                },
                document: {
                    documentElement: root35, head: head35, body: body35, hidden: false, visibilityState: "visible",
                    createElement: (t) => mkEl35(t),
                    getElementById: (id) => body35.querySelector("#" + id) || head35.querySelector("#" + id) || root35.querySelector("#" + id),
                    querySelector: (s) => (s === "[data-main-content-body]" ? main35 : (s === ".surface-composer" ? comp35 : body35.querySelector(s))),
                    querySelectorAll: (s) => s.split(",").flatMap((p) => body35.querySelectorAll(p.trim())),
                    addEventListener(t, fn) { if (!docL35.has(t)) docL35.set(t, []); docL35.get(t).push(fn); },
                    removeEventListener() {}, createTreeWalker: () => ({ nextNode: () => null }),
                },
                getComputedStyle: () => ({ getPropertyValue: () => "", columnGap: "6px", gap: "6px", marginLeft: "0px", marginRight: "0px" }),
                localStorage: { getItem: () => null, setItem() {} },
                fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({ accounts: [] }) }),
                EventSource: function () { return { addEventListener() {}, close() {} }; },
                MutationObserver: function (cb) { moCb35 = cb; return { observe() {}, disconnect() {}, takeRecords() { return []; } }; },
                NodeFilter: { SHOW_TEXT: 4 },
                CustomEvent: function (t, o) { this.type = t; this.detail = o && o.detail; },
                setTimeout: (fn, ms) => { const e = { id: tid35++, fn, ms, cleared: false }; timers35.push(e); return e.id; },
                clearTimeout: (id) => { const f = timers35.find((x) => x.id === id); if (f) f.cleared = true; },
                setInterval: () => 1, clearInterval() {},
                requestAnimationFrame: (fn) => { fn(); return 1; }, cancelAnimationFrame() {},
                Date, Math, Number, String, Boolean, Array, Object, Set, Map, WeakMap, JSON, Promise, RegExp, encodeURIComponent, parseInt, parseFloat,
            });
            sb35.window.document = sb35.document;
            sb35.self = sb35.window;
            const exJs35 = extrasMod.buildExtrasClientJs("default", 19035, "tok_35", { includeWallpaper: false, includeMedia: false, includeAccounts: true, includeContext: true, includePrivacy: true });
            vm.runInNewContext(exJs35, sb35, { filename: "context.motion35.test.js" });
            timers35.splice(0, timers35.length);

            const ring35 = sb35.document.getElementById("agy-ctx-ring");
            const ctxPop35 = sb35.document.getElementById("agy-ctx-pop");
            ring35.fire("click");
            assert.strictEqual(ctxPop35.style.display, "block");
            ring35.fire("click");
            assert.strictEqual(ctxPop35.style.display, "none", "#agy-ctx-pop must set display:none synchronously on close");
            assert.strictEqual(ctxPop35.getAttribute("data-agy-closing"), "1", "#agy-ctx-pop must keep transient data-agy-closing='1' for exit transition");

            const accBtn35 = sb35.document.getElementById("agy-accounts-side-btn");
            accBtn35.fire("click");
            const accPop35 = sb35.document.getElementById("agy-acc-side-popover");
            assert(accPop35 && accPop35.classList.contains("agy-acc-side-popover"), "Accounts popover must mount with .agy-acc-side-popover class");
            accBtn35.fire("click");
            assert.strictEqual(sb35.document.getElementById("agy-acc-side-popover"), null, "Closing accounts popover must clear ID immediately synchronously");
            assert(accPop35.classList.contains("closing") && body35.children.includes(accPop35), "Accounts popover must hold .closing node transiently until exit finishes");
            for (const t of timers35) if (!t.cleared) t.fn();
            assert(!body35.children.includes(accPop35) && ctxPop35.getAttribute("data-agy-closing") === null, "Exit timers must clean up popover nodes and closing attributes");

            // Chat/Sidebar observer regression: must NOT attach bounce/enter animation markers to chat messages or sidebar rows
            const newMsg35 = mkEl35("div", { attrs: { "data-message-id": "m1" } });
            const newRow35 = mkEl35("div", { attrs: { "data-testid": "conversation-row-sidebar" } });
            main35.appendChild(newMsg35);
            sidebar35.appendChild(newRow35);
            moCb35([
                { type: "childList", target: main35, addedNodes: [newMsg35], removedNodes: [] },
                { type: "childList", target: sidebar35, addedNodes: [newRow35], removedNodes: [] },
            ]);
            assert.strictEqual(newMsg35.getAttribute("data-agy-msg-enter"), null, "Chat message must NOT get data-agy-msg-enter animation attribute");
            assert.strictEqual(newRow35.getAttribute("data-agy-row-enter"), null, "Sidebar row must NOT get data-agy-row-enter animation attribute");
            assert.strictEqual(newMsg35.getAttribute("data-agy-seen"), null, "Chat message must NOT be tagged with data-agy-seen");
        }

        // [36/36] i18nEngine boot-veil budget escalation (14ms while agyBootVeil='1'), lastRuTextMap early exit before .closest() & .markdown vs .prose button skipping
        {
            console.log("[36/36] Testing i18nEngine boot-veil 14ms budget, already-RU .closest() bypass & markdown/prose skipping...");
            const i18nPlugin36 = require(path.join(ROOT, "customization/agy/plugins/i18nPlugin.js"));
            const i18nJs36 = i18nPlugin36.buildI18nClientJs("ru");
            let moCb36 = null;
            let nowMs36 = 100;
            let closestCalls36 = 0;
            const rafQueue36 = [];
            const mkNode36 = (tag, txt = "", className = "", attrs = {}) => {
                const a = new Map(Object.entries(attrs || {}));
                const el = {
                    nodeType: 1, tagName: tag.toUpperCase(), id: "", className, isConnected: true, dataset: {},
                    childNodes: [], children: [], parentElement: null,
                    getAttribute: (k) => (a.has(k) ? a.get(k) : null),
                    setAttribute: (k, v) => a.set(k, String(v)),
                    hasAttribute: (k) => a.has(k),
                    matches: (s) => {
                        const clsSet = new Set(String(el.className || "").split(/\s+/).filter(Boolean));
                        return String(s || "").split(",").some((part) => {
                            const p = part.trim();
                            if (!p) return false;
                            if (p === "pre" || p === "code" || p === "button") return el.tagName === p.toUpperCase();
                            if (p.startsWith(".")) return clsSet.has(p.slice(1));
                            const am = p.match(/^\[([^\]=]+)(?:="([^"]*)")?\]$/);
                            if (am) return am[2] === undefined ? el.hasAttribute(am[1]) : el.getAttribute(am[1]) === am[2];
                            return false;
                        });
                    },
                    closest: (s) => {
                        closestCalls36++;
                        for (let cur = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
                            if (cur.matches(s)) return cur;
                        }
                        return null;
                    },
                    querySelectorAll: () => [],
                };
                if (txt !== "") {
                    const tn = { nodeType: 3, nodeValue: txt, isConnected: true, parentElement: el };
                    el.childNodes.push(tn);
                }
                return el;
            };
            const html36 = mkNode36("html");
            html36.dataset.agyBoot = "ready";
            html36.dataset.agyBootVeil = "1";
            const body36 = mkNode36("body");
            const sb36 = {
                document: {
                    documentElement: html36, body: body36, hidden: false,
                    addEventListener() {}, removeEventListener() {},
                    createTreeWalker(root) {
                        const list = [];
                        const walk = (n) => {
                            if (!n || !n.childNodes) return;
                            for (const c of n.childNodes) {
                                if (c.nodeType === 3) list.push(c);
                                else if (c.nodeType === 1) walk(c);
                            }
                        };
                        walk(root);
                        let i = 0;
                        return { nextNode: () => { nowMs36 += 3; return i < list.length ? list[i++] : null; } };
                    },
                },
                NodeFilter: { SHOW_TEXT: 4 },
                CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
                localStorage: { getItem: () => null, setItem() {} },
                performance: { now: () => nowMs36 },
                requestAnimationFrame: (fn) => { rafQueue36.push(fn); return rafQueue36.length; },
                cancelAnimationFrame() {},
                MutationObserver: function (cb) { moCb36 = cb; return { observe() {}, disconnect() {}, takeRecords: () => [] }; },
                addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
                console, Math, Date, Number, String, Boolean, Array, Object, Set, Map, WeakMap, JSON, RegExp, Error, Promise,
            };
            sb36.window = sb36; sb36.globalThis = sb36;
            vm.runInNewContext(i18nJs36, sb36, { filename: "i18nBootVeil36.test.js" });

            const panel36 = mkNode36("div");
            panel36.parentElement = body36;
            body36.childNodes.push(panel36); body36.children.push(panel36);
            const btnLabels36 = ["Settings", "Plugins", "Conversations", "Automations"];
            const btns36 = btnLabels36.map((lbl) => {
                const b = mkNode36("button", lbl);
                b.parentElement = panel36; panel36.childNodes.push(b); panel36.children.push(b);
                return b;
            });
            const mdBox36 = mkNode36("div", "", "", { "data-markdown-root": "" });
            const mdBtn36 = mkNode36("button", "Settings");
            mdBtn36.parentElement = mdBox36; mdBox36.parentElement = panel36;
            mdBox36.childNodes.push(mdBtn36); mdBox36.children.push(mdBtn36);
            panel36.childNodes.push(mdBox36); panel36.children.push(mdBox36);

            const proseBox36 = mkNode36("div", "", "prose");
            const proseBtn36 = mkNode36("button", "Copy code");
            proseBtn36.parentElement = proseBox36; proseBox36.parentElement = panel36;
            proseBox36.childNodes.push(proseBtn36); proseBox36.children.push(proseBtn36);
            panel36.childNodes.push(proseBox36); panel36.children.push(proseBox36);

            const extraBtns36 = [];
            for (let k = 0; k < 26; k++) {
                const eb = mkNode36("button", "Settings");
                eb.parentElement = panel36; panel36.childNodes.push(eb); panel36.children.push(eb);
                extraBtns36.push(eb);
            }

            while (rafQueue36.length > 0) rafQueue36.shift()();
            nowMs36 = 200;
            // Under data-agy-boot-veil="1", isBootPendingI18n() is active -> MO synchronously translates first chunk under 14ms boot budget and yields remainder cleanly to rAF!
            moCb36([{ type: "childList", target: body36, addedNodes: [panel36] }]);
            assert.strictEqual(btns36[0].childNodes[0].nodeValue, "Настройки");
            assert.strictEqual(btns36[1].childNodes[0].nodeValue, "Плагины");
            assert.strictEqual(btns36[2].childNodes[0].nodeValue, "Диалоги");
            assert.strictEqual(btns36[3].childNodes[0].nodeValue, "Автоматизации", "data-agy-boot-veil='1' must flush core sidebar/titlebar buttons cleanly on first pass");
            const syncedExtrasVeil = extraBtns36.filter((b) => b.childNodes[0].nodeValue === "Настройки").length;
            assert(syncedExtrasVeil < extraBtns36.length, `Boot-veil flush must still stay time-budgeted and yield large batches (translated ${syncedExtrasVeil}/${extraBtns36.length} extras synchronously)`);
            assert.strictEqual(rafQueue36.length, 1, "Remaining boot-veil batch must queue next rAF frame");
            let guard36 = 0;
            while (rafQueue36.length > 0 && guard36++ < 30) rafQueue36.shift()();
            assert.strictEqual(mdBtn36.childNodes[0].nodeValue, "Settings", "Prose/mention elements inside [data-markdown-root] must remain untranslated after skip unification");
            assert.strictEqual(proseBtn36.childNodes[0].nodeValue, "Копировать код", "UI <button> inside .prose must still translate to Russian");
            assert(extraBtns36.every((b) => b.childNodes[0].nodeValue === "Настройки"), "Yielded buttons must finish translating cleanly");

            // Once boot veil clears, warm MO calls defer to rAF instead of running synchronously in MO
            delete html36.dataset.agyBootVeil;
            const warmBtn36 = mkNode36("button", "Plugins");
            warmBtn36.parentElement = panel36; panel36.childNodes.push(warmBtn36); panel36.children.push(warmBtn36);
            moCb36([{ type: "childList", target: panel36, addedNodes: [warmBtn36] }]);
            assert.strictEqual(warmBtn36.childNodes[0].nodeValue, "Plugins", "After boot veil drops, warm mutations must defer back to rAF");
            assert.strictEqual(rafQueue36.length, 1);
            while (rafQueue36.length > 0) rafQueue36.shift()();
            assert.strictEqual(warmBtn36.childNodes[0].nodeValue, "Плагины");

            // Already-translated RU nodes & whitespace nodes inside TreeWalker must add ZERO marginal .closest() walks (early exit before shouldSkipElement)
            const ruSpanOne36 = mkNode36("span", "Plugins");
            const tnRuSeed36 = ruSpanOne36.childNodes[0];
            ruSpanOne36.parentElement = panel36; panel36.childNodes.push(ruSpanOne36);
            moCb36([{ type: "childList", target: panel36, addedNodes: [ruSpanOne36] }]);
            while (rafQueue36.length > 0) rafQueue36.shift()();
            assert.strictEqual(tnRuSeed36.nodeValue, "Плагины");

            const wsOne36 = mkNode36("div", "   ");
            wsOne36.parentElement = panel36;
            closestCalls36 = 0;
            moCb36([{ type: "childList", target: panel36, addedNodes: [wsOne36] }]);
            while (rafQueue36.length > 0) rafQueue36.shift()();
            const baseClosest36 = closestCalls36;

            const wsMany36 = mkNode36("div");
            wsMany36.parentElement = panel36;
            for (let m = 0; m < 25; m++) {
                wsMany36.childNodes.push({ nodeType: 3, nodeValue: "   \n  ", isConnected: true, parentElement: wsMany36 });
            }
            // Also re-attach 15 already-translated RU text nodes inside wsMany36
            const ruBtn36 = mkNode36("button", "Settings");
            ruBtn36.parentElement = panel36; panel36.childNodes.push(ruBtn36);
            moCb36([{ type: "childList", target: panel36, addedNodes: [ruBtn36] }]);
            while (rafQueue36.length > 0) rafQueue36.shift()();
            assert.strictEqual(ruBtn36.childNodes[0].nodeValue, "Настройки");
            wsMany36.childNodes.push(ruBtn36.childNodes[0], tnRuSeed36);

            closestCalls36 = 0;
            moCb36([{ type: "childList", target: panel36, addedNodes: [wsMany36] }]);
            while (rafQueue36.length > 0) rafQueue36.shift()();
            assert.strictEqual(
                closestCalls36,
                baseClosest36,
                `25 blank whitespace + already-RU text nodes must incur 0 extra .closest() calls (base=${baseClosest36}, many=${closestCalls36})`
            );

            // "Good to see you" RU greeting (compound with tail, name-only, standalone)
            assert.strictEqual(
                sb36.window.__agyI18n._translateTextForTest("Good to see you, Alice. What's next?"),
                "Рады видеть вас, Alice. Что дальше?"
            );
            assert.strictEqual(
                sb36.window.__agyI18n._translateTextForTest("Good to see you, Bob!"),
                "Рады видеть вас, Bob!"
            );
            assert.strictEqual(
                sb36.window.__agyI18n._translateTextForTest("Good to see you."),
                "Рады видеть вас."
            );
        }
    } finally {
        Module._load = origLoad;
        if (prevWin === undefined) delete global.window;
        else global.window = prevWin;
        if (prevLs === undefined) delete global.localStorage;
        else global.localStorage = prevLs;
        if (prevDoc === undefined) delete global.document;
        else global.document = prevDoc;
        if (prevMo === undefined) delete global.MutationObserver;
        else global.MutationObserver = prevMo;
        if (prevEnvDns === undefined) delete process.env.AGY_DISABLE_AUTO_DNS_WARM;
        else process.env.AGY_DISABLE_AUTO_DNS_WARM = prevEnvDns;
    }
}

module.exports = { run };

if (require.main === module) {
    run().catch((err) => {
        console.error("TEST FAILURE:", err);
        process.exit(1);
    });
}
