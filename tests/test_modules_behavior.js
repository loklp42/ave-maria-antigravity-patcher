"use strict";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");

const ROOT = path.resolve(__dirname, "..");

function testSyntax(relPath) {
    const full = path.join(ROOT, relPath);
    const code = fs.readFileSync(full, "utf8");
    new vm.Script(code, { filename: relPath });
}

console.log("[1/23] Checking JS syntax of all 9 autonomous modules and all 13 patched system files...");
{
    const modDir = path.join(ROOT, "customization/modules");
    const sysDir = path.join(ROOT, "customization/patched_system");
    const modFiles = fs.readdirSync(modDir).filter((f) => f.endsWith(".js")).sort();
    const sysFiles = fs.readdirSync(sysDir).filter((f) => f.endsWith(".js")).sort();
    assert.strictEqual(modFiles.length, 9, `Expected 9 autonomous modules, got ${modFiles.length}`);
    assert.strictEqual(sysFiles.length, 13, `Expected 13 patched system files, got ${sysFiles.length}`);
    for (const f of modFiles) testSyntax(path.join("customization/modules", f));
    for (const f of sysFiles) testSyntax(path.join("customization/patched_system", f));
}

// Also verify generated client bundles compile cleanly as JS
const Module = require("module");
const origLoad = Module._load;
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

const { buildExtrasClientJs } = require(path.join(ROOT, "customization/modules/agyExtras.js"));
const extrasBundle = buildExtrasClientJs("default", 12345);
new vm.Script(extrasBundle, { filename: "agyExtras.client.js" });
assert(extrasBundle.includes("hoverOpenPlayer"), "hoverOpenPlayer missing in client bundle");
assert(extrasBundle.includes("i-quick-prev"), "i-quick-prev missing in client bundle");
assert(extrasBundle.includes("i-quick-next"), "i-quick-next missing in client bundle");
assert(extrasBundle.includes("bar-vol-pop"), "bar-vol-pop missing in client bundle");
assert(extrasBundle.includes("setBarHoverFreeze"), "setBarHoverFreeze missing in client bundle");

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

console.log("[2/4] Testing custom image/video wallpaper scanner...");
const wp = require(path.join(ROOT, "customization/modules/wallpaperEngine.js"));
const tmpWpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy_custom_wp_"));
try {
    fs.writeFileSync(path.join(tmpWpDir, "sunset.jpg"), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]));
    fs.writeFileSync(path.join(tmpWpDir, "anime.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    fs.writeFileSync(path.join(tmpWpDir, "art.webp"), Buffer.from("RIFFxxxxWEBP"));
    fs.writeFileSync(path.join(tmpWpDir, "loop.gif"), Buffer.from("GIF89a"));
    fs.writeFileSync(path.join(tmpWpDir, "readme.txt"), "ignore me");

    const results = [];
    wp.scanCustomWallpapers(tmpWpDir, results);
    assert.strictEqual(results.length, 4, `Expected 4 custom images, got ${results.length}`);
    for (const item of results) {
        assert.strictEqual(item.kind, "image");
        assert.strictEqual(item.source, "custom");
        assert.strictEqual(item.isLowRes, false);
        assert.ok(item.mime.startsWith("image/"), `Invalid mime: ${item.mime}`);
    }
    const gifItem = results.find((r) => r.name === "loop");
    assert.strictEqual(gifItem.resLabel, "GIF");
} finally {
    fs.rmSync(tmpWpDir, { recursive: true, force: true });
}

console.log("[3/4] Testing i18n translations & project-header protection...");
const { buildI18nClientJs } = require(path.join(ROOT, "customization/modules/agyI18n.js"));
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

console.log("[4/23] Testing real agyExtras player hover/volume/karaoke client wiring...");
(() => {
    // Verify real client bundle contains hover/volume/karaoke conflict guards
    assert(extrasBundle.includes("setBarHoverFreeze(true)"), "Client bundle must freeze karaoke on bar hover");
    assert(extrasBundle.includes("setBarHoverFreeze(false)"), "Client bundle must unfreeze karaoke on bar leave");
    assert(extrasBundle.includes("barVolOpen"), "Client bundle must track volume popup state");
    assert(extrasBundle.includes("cardHoverOpen"), "Client bundle must track hover-opened card state");
    assert(extrasBundle.includes("hoverOpenPlayer"), "Client bundle must support hoverOpenPlayer toggle");
})();

console.log("[5/5] Testing Linux MPRIS2 / audio helpers in agyMediaDaemon.js...");
const mediaMod = require(path.join(ROOT, "customization/modules/agyMediaDaemon.js"));
const gdbusSample = `({'PlaybackStatus': <'Playing'>, 'Position': <int64 42500000>, 'CanSeek': <true>, 'CanGoNext': <true>, 'CanGoPrevious': <true>, 'Metadata': <{'mpris:trackid': <objectpath '/org/mpris/MediaPlayer2/track/1'>, 'mpris:length': <uint64 210000000>, 'mpris:artUrl': <'file:///tmp/cover.jpg'>, 'xesam:title': <'Midnight City'>, 'xesam:album': <'Hurry Up'>, 'xesam:artist': <['M83', 'Guest']>}>},)`;
const parsedMpris = mediaMod._test.parseGdbusPlayerProps(gdbusSample);
assert.strictEqual(parsedMpris.status, "Playing");
assert.strictEqual(parsedMpris.title, "Midnight City");
assert.strictEqual(parsedMpris.artist, "M83, Guest");
assert.strictEqual(parsedMpris.album, "Hurry Up");
assert.strictEqual(parsedMpris.artUrl, "file:///tmp/cover.jpg");
assert.strictEqual(parsedMpris.posSec, 42.5);
assert.strictEqual(parsedMpris.durSec, 210);
assert.strictEqual(mediaMod._test.getLinuxAppDisplayName("org.mpris.MediaPlayer2.spotify"), "Spotify");
assert.strictEqual(mediaMod._test.getLinuxAppDisplayName("org.mpris.MediaPlayer2.yandex-music"), "Яндекс Музыка");
assert.strictEqual(mediaMod._test.matchesLinuxAudioApp("org.mpris.MediaPlayer2.spotify", 'application.name = "Spotify"'), true);
assert.ok(
    mediaMod._test.scoreLinuxSession("spotify", "Song", "Playing", 180, "") >
    mediaMod._test.scoreLinuxSession("firefox", "Video", "Paused", 180, "")
);

console.log("[6/23] Testing real agyAccounts runtime state with background LS...");
(() => {
    const runningProfiles = new Set(["bg_active"]);
    const savedOrigLoad = Module._load;
    Module._load = function (req, parent, isMain) {
        if (req === "./languageServer") {
            return { getRunningProfiles: () => Array.from(runningProfiles) };
        }
        return savedOrigLoad.apply(this, arguments);
    };
    try {
        const agyAccountsMod = require(path.join(ROOT, "customization/modules/agyAccounts.js"));
        agyAccountsMod.updateRuntimeState("bg_active", { tabOpen: false, status: "ready", activeAgentCount: 2 });
        const stRunning = agyAccountsMod.getRuntimeState("bg_active");
        assert.strictEqual(stRunning.status, "working", "Status must remain working while background server is alive");

        agyAccountsMod.updateRuntimeState("bg_inactive", { tabOpen: false, status: "ready" });
        const stDead = agyAccountsMod.getRuntimeState("bg_inactive");
        assert.strictEqual(stDead.status, "stopped", "Status should be stopped when neither tab nor LS is running");
    } finally {
        Module._load = savedOrigLoad;
    }
})();

console.log("[7/23] Testing real main.js accountStartupMode wiring & initialAccountId handling...");
(() => {
    const mainCode = fs.readFileSync(path.join(ROOT, "customization/patched_system/main.js"), "utf8");
    const tmCode = fs.readFileSync(path.join(ROOT, "customization/modules/agyTabManager.js"), "utf8");
    assert(mainCode.includes("accountStartupMode"), "patched main.js must read accountStartupMode");
    assert(mainCode.includes("primaryAccountId"), "patched main.js must read primaryAccountId");
    assert(mainCode.includes("initialAccountId"), "patched main.js must pass initialAccountId to createMainTabWindow");
    assert(tmCode.includes("options.initialAccountId"), "agyTabManager must support options.initialAccountId");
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
    const shellViewsSrc = fs.readFileSync(path.join(ROOT, "customization/modules/agyShellViews.js"), "utf8");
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

console.log("[9/23] Testing real agyUiContrast WCAG adaptive tokens & wallpaperEngine Light/Dark compatibility...");
(() => {
    const contrast = require(path.join(ROOT, "customization/modules/agyUiContrast.js"));
    const lightTokens = contrast.getAdaptiveThemeTokens("248, 250, 252", "96, 165, 250", 0.24);
    const darkTokens = contrast.getAdaptiveThemeTokens("12, 14, 20", "96, 165, 250", 0.24);
    assert.strictEqual(lightTokens.surface.primary, "#000000", "Light surface must select dark primary ink");
    assert.strictEqual(darkTokens.surface.primary, "#ffffff", "Dark surface must select light primary ink");
    assert(
        contrast.contrastRatio(contrast.parseRgb(lightTokens.surface.primary), [248, 250, 252]) >= 4.5,
        "Light surface primary text must meet WCAG AA >= 4.5:1"
    );
    assert(
        contrast.contrastRatio(contrast.parseRgb(darkTokens.surface.primary), [12, 14, 20]) >= 4.5,
        "Dark surface primary text must meet WCAG AA >= 4.5:1"
    );
    assert(
        contrast.contrastRatio(contrast.parseRgb(lightTokens.accentText), [248, 250, 252]) >= 4.5,
        "Light surface accent text must meet WCAG AA >= 4.5:1"
    );
    assert(
        contrast.contrastRatio(contrast.parseRgb(darkTokens.accentText), [12, 14, 20]) >= 4.5,
        "Dark surface accent text must meet WCAG AA >= 4.5:1"
    );
})();

console.log("[10/10] Testing quota model display rules, label sanitization, and tier-specific pool grouping...");
(() => {
    const agyAccounts = require(path.join(ROOT, "customization/modules/agyAccounts.js"));
    const { extractUserTelemetryFromUserStatus } = require(path.join(ROOT, "customization/modules/agyExtras.js"));
    const {
        classifyTierType,
        cleanModelLabel,
        classifyFamily,
        normalizeQuotasForTier,
        sanitizeQuotaList,
    } = agyAccounts;

    // 1. Tier classification
    assert.strictEqual(classifyTierType(null), "trial");
    assert.strictEqual(classifyTierType({}), "trial");
    assert.strictEqual(classifyTierType({ name: "Trial Plan" }), "trial");
    assert.strictEqual(classifyTierType({ name: "free" }), "trial");
    assert.strictEqual(classifyTierType({ planName: "Pro Paid" }), "pro");
    assert.strictEqual(classifyTierType({ id: "google_ai_pro" }), "pro");
    assert.strictEqual(classifyTierType({ name: "Ultra Tier" }), "ultra");
    assert.strictEqual(classifyTierType({ planName: "Google AI Ultra" }), "ultra");

    // 2. Model label cleaning
    assert.strictEqual(cleanModelLabel("Gemini 4 Argon (Medium)"), "Gemini 4 Argon");
    assert.strictEqual(cleanModelLabel("Gemini 4 Argon (medium)"), "Gemini 4 Argon");
    assert.strictEqual(cleanModelLabel("Gemini 4 Argon (Средний)"), "Gemini 4 Argon");
    assert.strictEqual(cleanModelLabel("Argon (Medium)"), "Argon");
    assert.strictEqual(cleanModelLabel("Argon medium"), "Argon");
    assert.strictEqual(cleanModelLabel("Orchestrator (Neon)"), "Orchestrator");
    assert.strictEqual(cleanModelLabel("Orchestrator: Neon"), "Orchestrator");
    assert.strictEqual(cleanModelLabel("Orchestrator Neon"), "Orchestrator");
    assert.strictEqual(cleanModelLabel("Orchestrator (Неон)"), "Orchestrator");
    assert.strictEqual(cleanModelLabel("Оркестратор (Neon)"), "Оркестратор");
    assert.strictEqual(cleanModelLabel("Gemini 2.5 Flash"), "Gemini 2.5 Flash");
    assert.strictEqual(cleanModelLabel("Gemini Models"), "Gemini Models");
    assert.strictEqual(cleanModelLabel("Gemini 4 Carbon"), "Gemini 4 Carbon");

    // 3. Trial tier: only Gemini open, Argon & Carbon filtered out (never show 0%), Gemini Models never duplicated
    const trialConfigs = [
        { label: "Gemini 2.5 Flash", quotaInfo: { remainingFraction: 0.9, resetTime: "2026-12-01T00:00:00Z" } },
        { label: "Gemini 2.5 Pro", quotaInfo: { remainingFraction: 0.85, resetTime: "2026-12-01T00:00:00Z" } },
        { label: "Gemini Models", quotaInfo: { remainingFraction: 0.85, resetTime: "2026-12-01T00:00:00Z" } },
        { label: "Gemini 4 Argon (Medium)", quotaInfo: { remainingFraction: 0.0, resetTime: "2026-12-01T00:00:00Z" } },
        { label: "Gemini 4 Carbon", quotaInfo: { remainingFraction: 0.0, resetTime: "2026-12-01T00:00:00Z" } },
    ];
    const trialUserStatus = {
        name: "Trial User",
        email: "trial@example.com",
        userTier: { name: "Trial Plan" },
        cascadeModelConfigData: { clientModelConfigs: trialConfigs },
    };
    const trialRes = extractUserTelemetryFromUserStatus(trialUserStatus);
    assert(trialRes, "extractUserTelemetryFromUserStatus must return object");
    assert.strictEqual(trialRes.quotas.length, 1, "Trial tier must contain exactly 1 quota pool");
    assert.strictEqual(trialRes.quotas[0].label, "Gemini Models", "Trial pool must be Gemini Models");
    assert.strictEqual(trialRes.quotas[0].remainingFraction, 0.85, "Must use lowest remainingFraction among Gemini models");
    assert(!trialRes.quotas.some((q) => /argon|carbon/i.test(q.label)), "Argon and Carbon must not be present in Trial tier");

    // 4. Pro Paid tier: Gemini + Argon + Orchestrator unified into "Gemini Models", Carbon available on Pro Paid
    const proConfigs = [
        { label: "Gemini 2.5 Flash", quotaInfo: { remainingFraction: 0.95, resetTime: "2026-12-01T00:00:00Z" } },
        { label: "Gemini 2.5 Pro", quotaInfo: { remainingFraction: 0.95, resetTime: "2026-12-01T00:00:00Z" } },
        { label: "Gemini 4 Argon (Medium)", quotaInfo: { remainingFraction: 0.40, resetTime: "2026-12-02T00:00:00Z" } },
        { label: "Orchestrator (Neon)", quotaInfo: { remainingFraction: 0.75, resetTime: "2026-12-03T00:00:00Z" } },
        { label: "Gemini 4 Carbon", quotaInfo: { remainingFraction: 0.60, resetTime: "2026-12-01T00:00:00Z" } },
    ];
    const proUserStatus = {
        name: "Pro User",
        email: "pro@example.com",
        userTier: { name: "Pro Plan", planName: "Pro Paid" },
        cascadeModelConfigData: { clientModelConfigs: proConfigs },
    };
    const proRes = extractUserTelemetryFromUserStatus(proUserStatus);
    assert(proRes, "pro telemetry must parse");
    const proLabels = proRes.quotas.map((q) => q.label);
    assert(proLabels.includes("Gemini Models"), "Pro must include unified Gemini Models");
    assert(!proLabels.includes("Gemini 4 Argon"), "Argon must be merged into Gemini Models");
    assert(!proLabels.includes("Orchestrator"), "Orchestrator must be merged into Gemini Models");
    const geminiQ = proRes.quotas.find((q) => q.label === "Gemini Models");
    assert.strictEqual(geminiQ.remainingFraction, 0.40, "Unified Gemini Models pool must retain lowest fraction across Gemini/Argon/Orchestrator");

    // 5. Ultra tier: Gemini + Argon + Orchestrator unified into "Gemini Models", Carbon allowed
    const ultraConfigs = [
        { label: "Gemini Models", quotaInfo: { remainingFraction: 0.88, resetTime: "2026-12-01T00:00:00Z" } },
        { label: "Gemini 4 Argon (Medium)", quotaInfo: { remainingFraction: 0.88, resetTime: "2026-12-01T00:00:00Z" } },
        { label: "Orchestrator (Neon)", quotaInfo: { remainingFraction: 0.88, resetTime: "2026-12-01T00:00:00Z" } },
        { label: "Gemini 4 Carbon", quotaInfo: { remainingFraction: 0.60, resetTime: "2026-12-05T00:00:00Z" } },
    ];
    const ultraUserStatus = {
        name: "Ultra User",
        email: "ultra@example.com",
        userTier: { name: "Ultra Plan", planName: "Google AI Ultra" },
        cascadeModelConfigData: { clientModelConfigs: ultraConfigs },
    };
    const ultraRes = extractUserTelemetryFromUserStatus(ultraUserStatus);
    assert(ultraRes, "ultra telemetry must parse");
    const ultraLabels = ultraRes.quotas.map((q) => q.label);
    assert.strictEqual(ultraLabels.includes("Gemini Models"), true, "On Ultra tier Gemini, Argon, and Orchestrator must be combined into 'Gemini Models'");
    assert(!ultraLabels.includes("Gemini 4 Argon") && !ultraLabels.includes("Orchestrator"), "Individual Argon and Orchestrator rows must be unified on Ultra");

    // 6. agyAccounts sanitizeQuotaList compatibility with saved accounts
    const dirtyTrialQuotas = [
        { label: "Gemini 2.5 Flash", remainingFraction: 1 },
        { label: "Gemini 2.5 Pro", remainingFraction: 0.9 },
        { label: "Gemini 4 Argon (Medium)", remainingFraction: 0.8 },
        { label: "Carbon", remainingFraction: 0 },
    ];
    const sanitizedTrial = sanitizeQuotaList(dirtyTrialQuotas, { name: "Trial" });
    assert.strictEqual(sanitizedTrial.length, 1);
    assert.strictEqual(sanitizedTrial[0].label, "Gemini Models");
    assert.strictEqual(sanitizedTrial[0].remainingFraction, 0.8);

    const dirtyProQuotas = [
        { label: "Gemini Models", remainingFraction: 1, resetTime: "2026-12-01T00:00:00Z" },
        { label: "Gemini 4 Argon (Medium)", remainingFraction: 0.5, resetTime: "2026-12-01T00:00:00Z" },
        { label: "Orchestrator (Neon)", remainingFraction: 0.8, resetTime: "2026-12-01T00:00:00Z" },
        { label: "Carbon", remainingFraction: 0.7, resetTime: "2026-12-05T00:00:00Z" },
    ];
    const sanitizedPro = sanitizeQuotaList(dirtyProQuotas, { name: "Pro Paid" });
    assert.strictEqual(sanitizedPro.length, 1);
    assert.strictEqual(sanitizedPro[0].label, "Gemini Models");
    assert.strictEqual(sanitizedPro[0].remainingFraction, 0.5);

    // 7. Deduplicate reasoning effort variants (Medium, High, Low) and unify Claude + GPT models into shared "Claude & GPT" pool
    const reasoningVariations = [
        { label: "Gemini Models", remainingFraction: 1 },
        { label: "Gemini 4 Argon", remainingFraction: 0.9 },
        { label: "Gemini 4 Carbon (Medium)", remainingFraction: 1 },
        { label: "Gemini 4 Carbon (High)", remainingFraction: 0.8 },
        { label: "Gemini 4 Carbon (Low)", remainingFraction: 1 },
        { label: "Claude Opus 5.5 (Medium)", remainingFraction: 1 },
        { label: "Claude Opus 5.5 (Low)", remainingFraction: 0.7 },
        { label: "Claude Sonnet 5.5 (Medium)", remainingFraction: 0.85 },
        { label: "GPT-OSS 120B", remainingFraction: 0.65 },
        { label: "Оркестратор Gemini 4 Neon Extra High", remainingFraction: 0.95 },
    ];
    // On Pro Paid: Gemini+Argon+Orchestrator+Gemini4Carbon -> 1 entry "Gemini Models", Claude+GPT -> 1 entry "Claude & GPT"
    const deduplicated = normalizeQuotasForTier(reasoningVariations, { name: "Pro Paid" });
    const claudeGptEntries = deduplicated.filter((q) => /claude|opus|sonnet|gpt/i.test(q.label));
    const geminiEntries = deduplicated.filter((q) => q.label === "Gemini Models");
    assert.strictEqual(geminiEntries.length, 1, "Gemini, Argon, and Orchestrator must be unified into 1 'Gemini Models' entry");
    assert.strictEqual(geminiEntries[0].remainingFraction, 0.8, "Gemini Models must retain lowest fraction across merged Gemini/Argon/Orchestrator/Carbon");
    assert.strictEqual(claudeGptEntries.length, 1, "All Claude and GPT models (Opus, Sonnet, GPT-OSS) must be unified into 1 entry 'Claude & GPT'");
    assert.strictEqual(claudeGptEntries[0].label, "Claude & GPT", "Pool label must be 'Claude & GPT'");
    assert.strictEqual(claudeGptEntries[0].remainingFraction, 0.65, "Must retain lowest remaining fraction across shared Claude & GPT pool");

    // On Ultra with shared/empty resetTime: Carbon also merges into Gemini Models
    const deduplicatedUltra = normalizeQuotasForTier(reasoningVariations, { name: "Ultra" });
    assert.strictEqual(deduplicatedUltra.filter((q) => q.label === "Gemini Models").length, 1);
})();

console.log("[11/11] Testing widget animations, transitions, and micro-interactions...");
(() => {
    const extrasCode = fs.readFileSync(path.join(ROOT, "customization/modules/agyExtras.js"), "utf8");
    const shellViewsCode = fs.readFileSync(path.join(ROOT, "customization/modules/agyShellViews.js"), "utf8");

    // 1. agyExtras widget animations
    assert(extrasCode.includes("@keyframes cardGlideIn"), "cardGlideIn keyframes missing");
    assert(extrasCode.includes("@keyframes ctxGlideIn"), "ctxGlideIn keyframes missing");
    assert(extrasCode.includes("@keyframes agyPulseGlow"), "agyPulseGlow keyframes missing in agyExtras");
    assert(extrasCode.includes("cubic-bezier(0.16, 1, 0.3, 1)"), "Smooth cubic-bezier deceleration missing in agyExtras");
    assert(extrasCode.includes("stroke-dashoffset 0.4s"), "Context ring arc transition missing");

    // 2. agyShellViews transitions
    assert(shellViewsCode.includes("@keyframes agyPulseGlow"), "agyPulseGlow keyframes missing in agyShellViews");
    assert(shellViewsCode.includes(".st-sq.working, .st-sq.ready"), "Status square pulse glow missing");
    assert(shellViewsCode.includes("transform: translateY(-2px)"), "Card hover lift transition missing");
    assert(shellViewsCode.includes("width 0.45s cubic-bezier"), "Quota progress fill animation missing");
    assert(shellViewsCode.includes(".btn:hover:not(:disabled)"), "Button hover transitions missing");
})();

console.log("[12/16] Testing P0-1 HTTP server hardening (Host/Origin/Token/POST-only) & handleExtrasRequest...");
const phase1AsyncTests = (async () => {
    const { EventEmitter } = require("events");
    const wp = require(path.join(ROOT, "customization/modules/wallpaperEngine.js"));
    const { handleExtrasRequest, buildExtrasClientJs } = require(path.join(ROOT, "customization/modules/agyExtras.js"));

    const tok = wp.getLocalServerToken();
    assert(/^[a-f0-9]{64}$/.test(tok), `SERVER_TOKEN must be 64-char hex, got: ${tok}`);

    const mkReq = (method, headers = {}) => ({ method, headers });
    const allowOrigin = (o) => o === "http://127.0.0.1:12345" || o === "https://127.0.0.1:54321";

    // 1. DNS Rebinding protection (invalid Host)
    const badHost = wp.validateLocalServerRequest(
        mkReq("GET", { host: "evil.attacker.com:12345", "x-agy-token": tok }),
        new URL("http://127.0.0.1:12345/accounts/list"),
        { serverPort: 12345, token: tok, isAllowedOrigin: allowOrigin }
    );
    assert.strictEqual(badHost.ok, false);
    assert.strictEqual(badHost.status, 403, "Invalid Host header must be rejected with 403");

    // 2. CSRF protection (untrusted Origin)
    const badOrigin = wp.validateLocalServerRequest(
        mkReq("POST", { host: "127.0.0.1:12345", origin: "https://evil.example", "x-agy-token": tok }),
        new URL("http://127.0.0.1:12345/accounts/delete"),
        { serverPort: 12345, token: tok, isAllowedOrigin: allowOrigin }
    );
    assert.strictEqual(badOrigin.ok, false);
    assert.strictEqual(badOrigin.status, 403, "Untrusted Origin must be rejected with 403");

    // 3. Valid preflight OPTIONS from allowed Origin
    const preflight = wp.validateLocalServerRequest(
        mkReq("OPTIONS", { host: "127.0.0.1:12345", origin: "https://127.0.0.1:54321" }),
        new URL("http://127.0.0.1:12345/accounts/list"),
        { serverPort: 12345, token: tok, isAllowedOrigin: allowOrigin }
    );
    assert.strictEqual(preflight.ok, true);
    assert.strictEqual(preflight.preflight, true);
    assert.strictEqual(preflight.origin, "https://127.0.0.1:54321");

    // 4. Missing or wrong X-Agy-Token -> 401
    const noTok = wp.validateLocalServerRequest(
        mkReq("GET", { host: "127.0.0.1:12345" }),
        new URL("http://127.0.0.1:12345/accounts/list"),
        { serverPort: 12345, token: tok, isAllowedOrigin: allowOrigin }
    );
    assert.strictEqual(noTok.ok, false);
    assert.strictEqual(noTok.status, 401, "Missing token must return 401");

    // 5. Query token ?t= allowed ONLY for SSE/stream/cover/shell, NOT for control/API routes
    const queryOnApi = wp.validateLocalServerRequest(
        mkReq("POST", { host: "127.0.0.1:12345" }),
        new URL(`http://127.0.0.1:12345/accounts/delete?t=${tok}`),
        { serverPort: 12345, token: tok, isAllowedOrigin: allowOrigin }
    );
    assert.strictEqual(queryOnApi.ok, false);
    assert.strictEqual(queryOnApi.status, 401, "Query token must NOT authorize /accounts/delete");

    for (const qPath of ["/events", "/stream/0", "/media/cover?key=abc", "/shell/picker"]) {
        const sep = qPath.includes("?") ? "&" : "?";
        const okQ = wp.validateLocalServerRequest(
            mkReq("GET", { host: "127.0.0.1:12345" }),
            new URL(`http://127.0.0.1:12345${qPath}${sep}t=${tok}`),
            { serverPort: 12345, token: tok, isAllowedOrigin: allowOrigin }
        );
        assert.strictEqual(okQ.ok, true, `Query token must authorize ${qPath}`);
    }

    // 6. Valid header token authorizes API routes
    const okHeader = wp.validateLocalServerRequest(
        mkReq("POST", { host: "127.0.0.1:12345", origin: "https://127.0.0.1:54321", "x-agy-token": tok }),
        new URL("http://127.0.0.1:12345/accounts/list"),
        { serverPort: 12345, token: tok, isAllowedOrigin: allowOrigin }
    );
    assert.strictEqual(okHeader.ok, true);

    // 7. Real handleExtrasRequest checks (POST-only media control, invalid seek, malformed JSON)
    const invokeRoute = (method, urlPath, bodyObj = null) => new Promise((resolve) => {
        const req = new EventEmitter();
        req.method = method;
        req.headers = { host: "127.0.0.1:12345", "content-type": "application/json", "x-agy-token": tok };
        req.destroy = () => {};
        const res = {
            status: 0,
            headers: {},
            headersSent: false,
            writableEnded: false,
            destroyed: false,
            body: "",
            writeHead(code, h) { this.status = code; this.headers = h || {}; this.headersSent = true; },
            end(chunk = "") { this.body += String(chunk); this.writableEnded = true; resolve(this); },
        };
        const handled = handleExtrasRequest(new URL(`http://127.0.0.1:12345${urlPath}`), req, res, 12345);
        assert.strictEqual(handled, true, `Route ${urlPath} must be handled`);
        if (bodyObj !== null) {
            req.emit("data", Buffer.from(typeof bodyObj === "string" ? bodyObj : JSON.stringify(bodyObj)));
            req.emit("end");
        }
    });

    for (const mediaPath of ["/media/playpause", "/media/next", "/media/prev"]) {
        const getResp = await invokeRoute("GET", mediaPath);
        assert.strictEqual(getResp.status, 405, `GET ${mediaPath} must return 405 Method Not Allowed`);
    }
    const badSeek = await invokeRoute("POST", "/media/seek", { sec: -5 });
    assert.strictEqual(badSeek.status, 400, "Negative seek must return 400");
    const badJson = await invokeRoute("POST", "/media/seek", "{broken_json");
    assert.strictEqual(badJson.status, 400, "Malformed JSON on /media/seek must return 400");

    // 7b. Real /tabs/close option forwarding (must NOT force stopServer=true when omitted)
    {
        const closeCalls = [];
        const savedCloseLoad = Module._load;
        Module._load = function (req, parent, isMain) {
            if (req === "./agyTabManager") {
                return {
                    hasMainWindow: () => true,
                    closeAccountTab: async (id, opts) => {
                        closeCalls.push({ id, opts });
                        return { ok: true, id };
                    },
                };
            }
            return savedCloseLoad.apply(this, arguments);
        };
        try {
            const extrasPath = path.join(ROOT, "customization/modules/agyExtras.js");
            delete require.cache[require.resolve(extrasPath)];
            const freshExtras = require(extrasPath);
            const invokeFreshClose = (payload) => new Promise((resolve) => {
                const req = new EventEmitter();
                req.method = "POST";
                req.headers = { host: "127.0.0.1:12345", "content-type": "application/json", "x-agy-token": tok };
                req.destroy = () => {};
                const res = {
                    status: 0, headersSent: false, writableEnded: false, destroyed: false, body: "",
                    writeHead(code) { this.status = code; this.headersSent = true; },
                    end(chunk = "") { this.body += String(chunk); this.writableEnded = true; resolve(this); },
                };
                freshExtras.handleExtrasRequest(new URL("http://127.0.0.1:12345/tabs/close"), req, res, 12345);
                req.emit("data", Buffer.from(JSON.stringify(payload)));
                req.emit("end");
            });
            await invokeFreshClose({ id: "acc1" });
            await invokeFreshClose({ id: "acc1", stopServer: true });
            await invokeFreshClose({ id: "acc1", stopServer: false });
            assert.strictEqual(closeCalls.length, 3, "All 3 /tabs/close calls must reach real closeAccountTab");
            assert.deepStrictEqual(closeCalls[0], { id: "acc1", opts: {} }, "Default /tabs/close must NOT force stopServer=true");
            assert.deepStrictEqual(closeCalls[1], { id: "acc1", opts: { stopServer: true } }, "Explicit stopServer=true must be forwarded");
            assert.deepStrictEqual(closeCalls[2], { id: "acc1", opts: { stopServer: false } }, "Explicit stopServer=false must be forwarded");
        } finally {
            Module._load = savedCloseLoad;
            delete require.cache[require.resolve(path.join(ROOT, "customization/modules/agyExtras.js"))];
        }
    }

    // 8. Extras client bundle embeds token & uses apiFetch
    const exWithTok = buildExtrasClientJs("default", 12345, "tok_test_999");
    new vm.Script(exWithTok, { filename: "agyExtras.client.tok.js" });
    assert(exWithTok.includes("tok_test_999"), "Extras client bundle must embed token");
    assert(exWithTok.includes("X-Agy-Token"), "Extras client bundle must send X-Agy-Token header");
    assert(!exWithTok.includes("fetch(BASE_URL +"), "Extras client bundle must not use raw unauthenticated fetch(BASE_URL +");

    console.log("[13/16] Testing P0-2 & P0-3 agyWinUserIsolation hardening & agyUiContrast WCAG invariants...");
    const iso = require(path.join(ROOT, "customization/modules/agyWinUserIsolation.js"));
    const contrast = require(path.join(ROOT, "customization/modules/agyUiContrast.js"));

    const winUser = iso.buildWinUsername("acc_very_long_account_identifier_12345");
    assert(/^AgyAcc_[a-f0-9]{8}$/.test(winUser), `Invalid winUser format: ${winUser}`);
    assert(winUser.length <= 20, "Windows SAM username must be <= 20 chars");

    const pwd = iso.generateStrongPassword();
    assert.strictEqual(pwd.length, 28, "Password must be 28 chars");
    assert(/[A-Z]/.test(pwd) && /[a-z]/.test(pwd) && /[0-9]/.test(pwd), "Password must contain mixed classes");
    assert(!/[$"`'\\]/.test(pwd), "Password must not contain PowerShell metacharacters");

    // P0-2: Runner clears inherited environment & sanitizes PATH
    const runnerPs = iso.buildRunnerScriptContent();
    assert(runnerPs.includes("$psi.EnvironmentVariables.Clear()"), "Runner script must clear inherited EnvironmentVariables");
    assert(runnerPs.includes("$keepSys"), "Runner script must keep only minimal OS whitelist");

    const cleanPath = iso.buildSanitizedChildPath(
        "C:\\Users\\PrimaryUser\\AppData\\Roaming\\npm;C:\\Windows\\System32;c:\\users\\primaryuser\\bin;C:\\Program Files\\Git\\cmd",
        "C:\\Users\\PrimaryUser",
        "C:\\ProgramData\\AntigravityAccounts\\bin"
    );
    assert(!cleanPath.toLowerCase().includes("primaryuser"), `Primary user paths must be stripped from child PATH: ${cleanPath}`);
    assert(cleanPath.startsWith("C:\\ProgramData\\AntigravityAccounts\\bin;"), "sharedBin must be prepended to sanitized PATH");
    assert(cleanPath.includes("C:\\Windows\\System32"), "System32 must remain in sanitized PATH");

    // P0-3: Admin script uses /inheritance:r, GetFullPath canonicalization, ReparsePoint guard, and bootstrap verifies SHA-256
    const adminPs = iso.buildAdminScriptContent();
    assert(adminPs.includes("function Ensure-LocalGroupMember") && adminPs.includes("Add-LocalGroupMember -SID $GroupSid -Member $UserObj.Name -ErrorAction Stop"), "Isolation provisioning must use fail-closed Ensure-LocalGroupMember helper");
    assert(adminPs.includes('$usersGroupSid = "S-1-5-32-545"') && adminPs.includes('$adminsGroupSid = "S-1-5-32-544"') && adminPs.includes("Get-LocalGroupMember -SID $GroupSid") && adminPs.includes("$UserObj.SID.Value"), "Isolation provisioning must verify Users and Administrators membership by SID");
    assert(adminPs.includes("Ensure-LocalGroupMember -GroupSid $usersGroupSid") && adminPs.includes("Ensure-LocalGroupMember -GroupSid $adminsGroupSid"), "Isolation provisioning must enroll dedicated account in both Users and Administrators");
    const groupCheckPs = iso.buildGroupMembersCheckScript();
    assert(groupCheckPs.includes("'S-1-5-32-545'") && groupCheckPs.includes("'S-1-5-32-544'"), "Provisioning check must verify both Users and Administrators membership by SID");
    assert(adminPs.includes('Set-LocalUser -Name $winUser -Password $securePwd -PasswordNeverExpires $true -UserMayChangePassword $false'), "Existing isolated users must use the supported Set-LocalUser password-change parameter");
    assert.deepStrictEqual(iso.parseAgyUsersGroupMembers("COMPUTER\\AgyAcc_abcd1234\r\nAgyAcc_0123abcd\r\n"), ["AgyAcc_abcd1234", "AgyAcc_0123abcd"]);
    assert.deepStrictEqual(iso.parseAgyUsersGroupMembers(""), []);
    assert(adminPs.includes("$canonDataRoot /inheritance:r"), "dataRoot must strip inherited Users write ACLs");
    assert(adminPs.includes("$canonSharedBin /inheritance:r"), "sharedBin must strip inherited Users write ACLs");
    assert(adminPs.includes("[System.IO.Path]::GetFullPath($accountRoot)"), "accountRoot must be canonicalized");
    assert(adminPs.includes("ReparsePoint"), "remove action must guard against symlinks/junctions (ReparsePoint)");

    const bootPs = iso.buildElevatedBootstrapScript({
        action: "provision",
        adminPath: "C:\\test\\admin.ps1",
        adminSha256: "a".repeat(64),
        specPath: "C:\\test\\spec.json",
        specSha256: "b".repeat(64),
        resultPath: "C:\\test\\res.json",
    });
    assert(bootPs.includes("SHA256"), "Elevated bootstrap must verify SHA-256 before executing");
    assert(bootPs.includes("[scriptblock]::Create"), "Elevated bootstrap must execute verified bytes from memory");
    assert(bootPs.includes("WriteAllBytes") && bootPs.includes("Delete"), "Elevated bootstrap must zero-wipe and delete spec file");

    // Smart Network Engine: universal WinINET/SOCKS/PAC parsing, zero blind 10809 hijack, AG_LS_PROXY & bridge env
    {
        assert.strictEqual(iso.parseWinInetProxyServer("127.0.0.1:7890").url, "http://127.0.0.1:7890");
        assert.strictEqual(iso.parseWinInetProxyServer("http=127.0.0.1:10809;https=127.0.0.1:10810;socks=127.0.0.1:10808").hostPort, "127.0.0.1:10810", "https= entry must win");
        assert.strictEqual(iso.parseWinInetProxyServer("http=127.0.0.1:2080").hostPort, "127.0.0.1:2080");
        assert.strictEqual(iso.parseWinInetProxyServer("http://127.0.0.1:12334/").hostPort, "127.0.0.1:12334");
        const socksWin = iso.parseWinInetProxyServer("socks=127.0.0.1:10808");
        assert(socksWin && socksWin.protocol === "socks5" && socksWin.hostPort === "127.0.0.1:10808", "SOCKS-only WinINET proxy must be parsed as socks5://");
        assert.strictEqual(iso.parseWinInetProxyServer("127.0.0.1:99999"), null, "Invalid port must be rejected");
        assert.strictEqual(iso.parseWinInetProxyServer("evil\" & calc:80"), null, "Unsafe host must be rejected");

        const regOut = "\r\nHKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings\r\n    ProxyEnable    REG_DWORD    0x1\r\n    ProxyServer    REG_SZ    127.0.0.1:7890\r\n    AutoConfigURL    REG_SZ    http://127.0.0.1:8080/proxy.pac\r\n";
        assert.deepStrictEqual(iso.parseInternetSettingsRegOutput(regOut), { enabled: true, server: "127.0.0.1:7890", autoConfigUrl: "http://127.0.0.1:8080/proxy.pac", override: "" });
        assert.strictEqual(iso.parseInternetSettingsRegOutput("    ProxyEnable    REG_DWORD    0x0\r\n").enabled, false);

        let probeCalls = 0;
        const fromReg = await iso.resolveUnlockerProxy({
            force: true,
            readSettings: async () => ({ enabled: true, server: "http=127.0.0.1:20809;https=127.0.0.1:20809" }),
            resolveSystemProxy: async () => [],
            probe: async () => { probeCalls++; return true; },
        });
        assert.strictEqual(fromReg.url, "http://127.0.0.1:20809");
        assert.strictEqual(fromReg.source, "registry");
        assert.strictEqual(probeCalls, 0, "Registry hit must not TCP-probe any fallback port");

        // VPN/TUN regression: ProxyEnable=0 must NEVER blindly hijack 127.0.0.1:10809
        let probedBlind = false;
        const vpnDirect = await iso.resolveUnlockerProxy({
            force: true,
            readSettings: async () => ({ enabled: false, server: "127.0.0.1:10809" }),
            resolveSystemProxy: async () => [{ kind: "direct", source: "system" }],
            probe: async () => { probedBlind = true; return true; },
        });
        assert.strictEqual(vpnDirect, null, "Disabled system proxy must yield null (Direct / VPN TUN) without hijacking port 10809");
        assert.strictEqual(probedBlind, false, "Disabled system proxy must never blindly probe hardcoded 10809");

        // External AG_LS_PROXY env must be picked up when alive and skipped when dead
        const fromAgLs = await iso.resolveUnlockerProxy({
            force: true,
            env: { AG_LS_PROXY: "http://127.0.0.1:53129" },
            readSettings: async () => null,
            resolveSystemProxy: async () => [],
            probe: async (h, p) => h === "127.0.0.1" && p === 53129,
        });
        assert.strictEqual(fromAgLs.url, "http://127.0.0.1:53129", "Alive external AG_LS_PROXY must be resolved");
        const deadAgLs = await iso.resolveUnlockerProxy({
            force: true,
            env: { AG_LS_PROXY: "http://127.0.0.1:53129" },
            readSettings: async () => null,
            resolveSystemProxy: async () => [],
            probe: async () => false,
        });
        assert.strictEqual(deadAgLs, null, "Dead local AG_LS_PROXY must fall back to null (Direct / VPN)");
        iso.resetUnlockerProxyCache();

        // Real TCP probe against a closed + an open loopback port
        const srv = require("net").createServer().listen(0, "127.0.0.1");
        await new Promise((r) => srv.once("listening", r));
        const openPort = srv.address().port;
        assert.strictEqual(await iso.probeTcpPort("127.0.0.1", openPort, 1000), true, "probeTcpPort must detect an open port");
        await new Promise((r) => srv.close(r));
        assert.strictEqual(await iso.probeTcpPort("127.0.0.1", openPort, 1000), false, "probeTcpPort must report a closed port");

        // Isolated LS env: proxy vars (incl. AG_LS_PROXY) injected, IPv4+IPv6 loopback bypassed
        const px = { host: "127.0.0.1", port: 7890, hostPort: "127.0.0.1:7890", url: "http://127.0.0.1:7890", source: "registry" };
        const envPx = iso.buildIsolatedChildEnv({ env: { ANTIGRAVITY_SERVER_CSRF_TOKEN: "csrf", SECRET_X: "no" }, proxy: px, rawPath: "C:\\Windows\\System32", homeDir: path.join(os.tmpdir(), "agy_home") });
        assert.strictEqual(envPx.HTTP_PROXY, "http://127.0.0.1:7890");
        assert.strictEqual(envPx.HTTPS_PROXY, "http://127.0.0.1:7890");
        assert.strictEqual(envPx.ALL_PROXY, "http://127.0.0.1:7890");
        assert.strictEqual(envPx.AG_LS_PROXY, "http://127.0.0.1:7890", "AG_LS_PROXY must be exported for external-unlocker compatibility");
        assert.strictEqual(envPx.NO_PROXY, "localhost,127.0.0.1,::1,[::1],*.local", "NO_PROXY must keep IPv4 & IPv6 loopback direct");
        const nativeDefaultEnv = { no_proxy: "example.test" };
        iso.applyProxyEnv(nativeDefaultEnv, px);
        assert.strictEqual(nativeDefaultEnv.HTTP_PROXY, "http://127.0.0.1:7890");
        assert.strictEqual(nativeDefaultEnv.HTTPS_PROXY, "http://127.0.0.1:7890");
        assert.strictEqual(nativeDefaultEnv.AG_LS_PROXY, "http://127.0.0.1:7890");
        assert.strictEqual(nativeDefaultEnv.NO_PROXY, "example.test,localhost,127.0.0.1,::1,[::1],*.local");
        const explicitNativeEnv = { https_proxy: "http://manual-proxy:8080", no_proxy: "internal.test" };
        iso.applyProxyEnv(explicitNativeEnv, px);
        assert.strictEqual(explicitNativeEnv.HTTPS_PROXY, "http://manual-proxy:8080", "Explicit parent proxy must win over non-bridge fallback");
        assert.strictEqual(explicitNativeEnv.HTTP_PROXY, undefined);
        assert.strictEqual(explicitNativeEnv.NO_PROXY, "internal.test,localhost,127.0.0.1,::1,[::1],*.local");
        // Bridge descriptor always takes ownership so dynamic routing + hot-switching works even if stale env exists
        const bridgePx = { host: "127.0.0.1", port: 54321, hostPort: "127.0.0.1:54321", url: "http://127.0.0.1:54321", source: "agy-bridge" };
        const bridgeEnv = { https_proxy: "http://stale-proxy:9999", AG_LS_PROXY: "http://127.0.0.1:53129" };
        iso.applyProxyEnv(bridgeEnv, bridgePx);
        assert.strictEqual(bridgeEnv.HTTPS_PROXY, "http://127.0.0.1:54321");
        assert.strictEqual(bridgeEnv.https_proxy, "http://127.0.0.1:54321");
        assert.strictEqual(bridgeEnv.AG_LS_PROXY, "http://127.0.0.1:54321");
        assert.strictEqual(envPx.ANTIGRAVITY_SERVER_CSRF_TOKEN, "csrf");
        assert.strictEqual(envPx.ANTIGRAVITY_VSCODE_HOST, "1");
        assert.strictEqual(envPx.SECRET_X, undefined, "Non-whitelisted env must not leak into isolated LS");
        const envExplicit = iso.buildIsolatedChildEnv({ env: { https_proxy: "http://corp:8080", no_proxy: "intranet" }, proxy: px });
        assert.strictEqual(envExplicit.HTTPS_PROXY, "http://corp:8080");
        assert.strictEqual(envExplicit.HTTP_PROXY, undefined);
        assert.strictEqual(envExplicit.NO_PROXY, "intranet,localhost,127.0.0.1,::1,[::1],*.local");
        const envNone = iso.buildIsolatedChildEnv({ env: {}, proxy: null });
        assert.strictEqual(envNone.HTTP_PROXY, undefined);
        assert.strictEqual(envNone.NO_PROXY, undefined);

        // HKCU proxy registry plan for the isolated user (enable -> marker -> disable)
        const markerPath = path.join(os.tmpdir(), `agy_proxy_marker_${process.pid}_${Date.now()}`);
        assert.deepStrictEqual(iso.planIsolatedProxyRegistry(markerPath, px), { enable: true, server: "127.0.0.1:7890", override: "localhost;127.0.0.1;::1;[::1];<local>" });
        assert(fs.existsSync(markerPath), "Enabling proxy registry must write marker");
        assert.deepStrictEqual(iso.planIsolatedProxyRegistry(markerPath, null), { enable: false }, "Disabling after enable must disable isolated WinINET proxy");
        assert(!fs.existsSync(markerPath), "Disabling must remove marker");
        assert.strictEqual(iso.planIsolatedProxyRegistry(markerPath, null), null, "No marker + no proxy must skip registry sync");

        assert(runnerPs.includes("Sync-IsolatedProxyRegistry $spec.proxyRegistry"), "Runner must sync isolated HKCU proxy before LS start");
        assert(runnerPs.indexOf("Sync-IsolatedProxyRegistry $spec.proxyRegistry") < runnerPs.indexOf("$started = $proc.Start()"), "Proxy registry sync must happen before LS start");
        assert(runnerPs.includes("/v ProxyEnable /t REG_DWORD /d 1") && runnerPs.includes("/v ProxyServer /t REG_SZ") && runnerPs.includes("/v ProxyOverride /t REG_SZ"), "Runner must write ProxyEnable/ProxyServer/ProxyOverride");
        assert(runnerPs.includes("$server -notmatch"), "Runner must validate proxy server before building reg.exe command");
    }

    assert.strictEqual(Math.round(contrast.contrastRatio([0, 0, 0], [255, 255, 255])), 21);
    const tokens = contrast.getAdaptiveThemeTokens("248, 250, 252", "96, 165, 250", 0.24);
    assert(tokens.surface.primary, "Light surface tokens must resolve cleanly");

    console.log("[14/16] Testing P0-1 agyShellViews inline script compilation & token injection...");
    const shell = require(path.join(ROOT, "customization/modules/agyShellViews.js"));
    for (const [name, html] of [
        ["tabbar", shell.renderTabBarHtml(12345, "shell_tok_777")],
        ["picker", shell.renderPickerHtml(12345, "shell_tok_777")],
    ]) {
        const match = html.match(/<script>([\s\S]*?)<\/script>/);
        assert(match && match[1], `${name} must contain inline <script>`);
        new vm.Script(match[1], { filename: `agyShellViews.${name}.js` });
        assert(match[1].includes("shell_tok_777"), `${name} must embed API token`);
        assert(match[1].includes("X-Agy-Token"), `${name} must attach X-Agy-Token header`);
        assert(!match[1].includes("fetch(BASE_URL +"), `${name} must not use raw unauthenticated fetch(BASE_URL +`);
    }

    console.log("[15/16] Testing P0-4 OAuth deep-link initiator binding & IPC guard...");
    const prevLoad = Module._load;
    const stubMap = {
        "./constants": {},
        "./windowState": { MIN_WINDOW_WIDTH: 800, MIN_WINDOW_HEIGHT: 600 },
        "./utils": {},
        "./languageServer": {},
        "./authBootstrap": {},
        "./customScheme": {},
        "./externalUrl": {},
        "./debugConsole": {},
        "./keybindings": {},
        "./computer/previewViewers": {},
        "./wsl": {},
        "./actuator/mainClient": {},
    };
    Module._load = function (request, parent, isMain) {
        if (Object.prototype.hasOwnProperty.call(stubMap, request)) return stubMap[request];
        return prevLoad.apply(this, arguments);
    };
    let tabMgr;
    try {
        const tmPath = path.join(ROOT, "customization/modules/agyTabManager.js");
        delete require.cache[require.resolve(tmPath)];
        tabMgr = require(tmPath);
    } finally {
        Module._load = prevLoad;
    }

    assert.strictEqual(tabMgr.recordOAuthInitiator("acc_b", "https://accounts.google.com/o/oauth2/v2/auth?client_id=1", 1000), true);
    assert.strictEqual(tabMgr.recordOAuthInitiator("acc_evil", "https://evil.example/accounts.google.com", 1500), false, "Non-Google domain must not overwrite OAuth initiator");
    assert.strictEqual(tabMgr.recordOAuthInitiator("acc_evil", "http://accounts.google.com/o/oauth2/auth", 1600), false, "Plain HTTP must not be accepted as OAuth initiator");
    assert.strictEqual(tabMgr.consumeOAuthInitiator(300000, 2000), "acc_b", "OAuth initiator must resolve to acc_b");
    assert.strictEqual(tabMgr.consumeOAuthInitiator(300000, 2001), "", "OAuth initiator must be single-use");
    tabMgr.recordOAuthInitiator("acc_expired", "https://accounts.google.com/signin", 1000);
    assert.strictEqual(tabMgr.consumeOAuthInitiator(5000, 10000), "", "Expired OAuth initiator must return empty string");

    const mainPatchedCode = fs.readFileSync(path.join(ROOT, "customization/patched_system/main.js"), "utf8");
    const mainPatchDiff = fs.readFileSync(path.join(ROOT, "customization/patches/main.js.patch"), "utf8");
    assert(mainPatchedCode.includes("consumeOAuthInitiator"), "patched main.js must consume OAuth initiator");
    assert(mainPatchedCode.includes("isAuthorizedHubMainFrameEvent"), "deep-link:get-stored must check isAuthorizedHubMainFrameEvent");
    assert(mainPatchedCode.includes("getAccountIdForWebContents"), "deep-link:get-stored must verify sender accountId");
    assert(mainPatchDiff.includes("consumeOAuthInitiator"), "main.js.patch must stay synced with patched_system/main.js");

    console.log("[16/16] Testing P0-5 agyMediaDaemon LFI/SSRF/magic-bytes hardening...");
    const { _test: mediaTest } = require(path.join(ROOT, "customization/modules/agyMediaDaemon.js"));

    // Magic bytes detection
    assert.strictEqual(mediaTest.strictDetectImageMime(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0])), "image/png");
    assert.strictEqual(mediaTest.strictDetectImageMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])), "image/jpeg");
    assert.strictEqual(mediaTest.strictDetectImageMime(Buffer.from("RIFF0000WEBP12345678", "ascii")), "image/webp");
    assert.strictEqual(mediaTest.strictDetectImageMime(Buffer.from("GIF89a01234567890123", "ascii")), "image/gif");
    assert.strictEqual(mediaTest.strictDetectImageMime(Buffer.from("-----BEGIN OPENSSH " + "PRIVATE KEY-----\nsecret", "utf8")), null, "Non-image file must be rejected");
    assert.strictEqual(mediaTest.strictDetectImageMime(Buffer.from("RIFF0000WAVE12345678", "ascii")), null, "WAV RIFF must not be accepted as WEBP");

    // Private/Reserved IP blocking
    for (const badIp of ["127.0.0.1", "10.0.0.1", "169.254.169.254", "172.16.5.1", "192.168.1.10", "100.64.0.1", "0.0.0.0", "::1", "::ffff:127.0.0.1", "fc00::1", "fe80::1"]) {
        assert.strictEqual(mediaTest.isPrivateOrReservedIp(badIp), true, `Expected ${badIp} to be blocked as private/reserved`);
    }
    for (const goodIp of ["8.8.8.8", "1.1.1.1", "151.101.1.69", "2606:4700:4700::1111"]) {
        assert.strictEqual(mediaTest.isPrivateOrReservedIp(goodIp), false, `Expected public IP ${goodIp} to be allowed`);
    }

    // URL SSRF guard
    for (const badUrl of [
        "http://127.0.0.1:8080/secret",
        "http://localhost:3000/a.png",
        "http://169.254.169.254/latest/meta-data/",
        "http://[::1]:8080/a.png",
        "file:///etc/passwd",
        "javascript:alert(1)",
    ]) {
        assert.strictEqual(mediaTest.isSafePublicArtUrl(badUrl), false, `SSRF/unsafe URL must be rejected: ${badUrl}`);
    }
    assert.strictEqual(mediaTest.isSafePublicArtUrl("https://e-cdns-images.dzcdn.net/images/cover/abc/500x500.jpg"), true);
    const blockedFetch = await mediaTest.httpOrHttpsGetBuffer("http://127.0.0.1:9999/secret", 500);
    assert.strictEqual(blockedFetch, null, "httpOrHttpsGetBuffer must immediately reject loopback URLs");

    console.log("[17/20] Testing P0-10 async route safety, P0-12 context ring listener & P1-13 quota resilience...");
    const { extractUserTelemetryFromUserStatus: extractTelemetry } = require(path.join(ROOT, "customization/modules/agyExtras.js"));
    const agyAccMod = require(path.join(ROOT, "customization/modules/agyAccounts.js"));
    const { mediaDaemon: realMediaDaemon } = require(path.join(ROOT, "customization/modules/agyMediaDaemon.js"));

    // P1-13: Out-of-range protobuf timestamp must NOT throw RangeError; null remainingFraction must NOT coerce to 0%
    const edgeTelemetry = extractTelemetry({
        name: "Edge User",
        email: "edge@example.com",
        userTier: { name: "Pro Paid" },
        cascadeModelConfigData: {
            clientModelConfigs: [
                { label: "Gemini 2.5 Pro", quotaInfo: { remainingFraction: null, resetTime: { seconds: 9e15, nanos: 0 } } },
                { label: "Gemini 4 Argon", quotaInfo: { remainingFraction: 0.5, resetTime: "2026-12-01T00:00:00Z" } },
            ],
        },
    });
    assert(edgeTelemetry, "Must gracefully degrade on out-of-range timestamp without throwing");
    const sanitizedNull = agyAccMod.sanitizeQuotaList([
        { label: "Gemini 2.5 Flash", remainingFraction: null },
        { label: "Gemini 2.5 Pro", remainingFraction: "" },
    ], { name: "Trial" });
    assert.strictEqual(sanitizedNull[0].remainingFraction, -1, "null/empty remainingFraction must map to -1, not 0%");

    // P0-10: Rejected async route must be caught and return 500 JSON (never unhandledRejection)
    const origGetStatus = realMediaDaemon.getStatus;
    realMediaDaemon.getStatus = async () => { throw new Error("simulated_daemon_crash"); };
    try {
        const errResp = await invokeRoute("GET", "/media/rich");
        assert.strictEqual(errResp.status, 500, "Rejected async route must respond with 500");
        assert(errResp.body.includes("simulated_daemon_crash"), "500 body must report caught error safely");
    } finally {
        realMediaDaemon.getStatus = origGetStatus;
    }

    // P0-12: Context ring must NOT attach document mousedown inside createContextRingElement
    const ringFnMatch = exWithTok.match(/function createContextRingElement\(\)[\s\S]*?return ring;\s*\}/);
    assert(ringFnMatch && !ringFnMatch[0].includes('document.addEventListener("mousedown"'), "createContextRingElement must not leak document mousedown listener");

    console.log("[18/20] Testing P0-11 atomic agy_accounts.json save, .bak fallback & mutateAccounts...");
    const isoAccDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-acc-atomic-"));
    const prevAccLoad = Module._load;
    Module._load = function (request, parent, isMain) {
        if (request === "electron") {
            return { app: { getPath: () => isoAccDir, getVersion: () => "2.35.0", isPackaged: false } };
        }
        if (request === "./paths") {
            return {
                getSharedConfigDir: () => isoAccDir,
                getActiveProfileName: () => "default",
            };
        }
        return prevAccLoad.apply(this, arguments);
    };
    try {
        const accPath = path.join(ROOT, "customization/modules/agyAccounts.js");
        delete require.cache[require.resolve(accPath)];
        const freshAcc = require(accPath);
        const accFile = path.join(isoAccDir, "agy_accounts.json");

        assert.strictEqual(freshAcc.saveAccounts([
            { id: "default", displayName: "Primary" },
            { id: "acc_test1", displayName: "Work" },
        ]), true);
        assert(fs.existsSync(accFile), "agy_accounts.json must exist after saveAccounts");

        // Second save creates .bak and mutates cleanly
        freshAcc.mutateAccounts((list) => {
            list.push({ id: "acc_test2", displayName: "Personal" });
        });
        assert(fs.existsSync(accFile + ".bak"), "saveAccounts must maintain .bak backup");
        assert.strictEqual(freshAcc.loadAccounts().length, 3, "mutateAccounts must persist 3 accounts");

        // Corrupt primary JSON -> loadAccounts must recover from .bak (not wipe to [default]!)
        fs.writeFileSync(accFile, "{truncated_corrupt_json", "utf8");
        const recovered = freshAcc.loadAccounts();
        assert(recovered.some((a) => a.id === "acc_test1"), "loadAccounts must recover accounts from .bak on primary corruption");
    } finally {
        Module._load = prevAccLoad;
        fs.rmSync(isoAccDir, { recursive: true, force: true });
    }

    console.log("[19/20] Testing P0-12 & P1-9 agyTabManager WebContentsView destroy, singleton window & open/close race...");
    {
        let baseWinCount = 0;
        let destroyedWcs = 0;
        let removedChildViews = 0;
        let stopActuatorCalls = 0;
        let resolveSlowLs = null;
        let failNextLs = false;

        class MockBaseWindow {
            constructor() {
                baseWinCount++;
                this._destroyed = false;
                this._events = new Map();
                this.contentView = {
                    addChildView() {},
                    removeChildView() { removedChildViews++; },
                    on() {},
                    off() {},
                };
            }
            isDestroyed() { return this._destroyed; }
            isMinimized() { return false; }
            restore() {}
            show() {}
            focus() {}
            setTitle() {}
            getContentBounds() { return { x: 0, y: 0, width: 1200, height: 800 }; }
            on(ev, fn) { this._events.set(ev, fn); }
            off() {}
        }
        const allMockViews = [];
        let mockPrivCfg = {};
        class MockWebContentsView {
            constructor() {
                this._visible = true;
                this.handlers = {};
                this.ejsLog = [];
                allMockViews.push(this);
                this.webContents = {
                    id: Math.floor(Math.random() * 100000),
                    _dead: false,
                    isDestroyed() { return this._dead; },
                    destroy() { this._dead = true; destroyedWcs++; },
                    close() { this._dead = true; },
                    loadURL: async () => {},
                    executeJavaScript: async (js) => { this.ejsLog.push(String(js)); },
                    setWindowOpenHandler() {},
                    removeAllListeners() {},
                    on: (ev, fn) => { this.handlers[ev] = fn; }, once() {}, off() {},
                    getURL: () => "https://127.0.0.1:5000/",
                    focus() {},
                };
            }
            setVisible(v) { this._visible = v; }
            setBounds() {}
            setBackgroundColor() {}
        }

        const prevTmLoad = Module._load;
        const tmStubs = {
            electron: {
                BaseWindow: MockBaseWindow,
                WebContentsView: MockWebContentsView,
                View: class {},
                app: { getPath: () => os.tmpdir(), getName: () => "Antigravity", getVersion: () => "2.35.0", quit() {} },
                session: {
                    defaultSession: { closeAllConnections: async () => {} },
                    fromPartition: () => ({ closeAllConnections: async () => {} }),
                },
            },
            "./constants": { WINDOW_ORIGIN: "https://127.0.0.1" },
            "./windowState": { MIN_WINDOW_WIDTH: 800, MIN_WINDOW_HEIGHT: 600, resolveInitialWindowState: () => ({ width: 1200, height: 800 }), trackWindowState() {} },
            "./utils": {
                getHubCurtainColor: () => "#0a0b0f",
                buildHubCurtainDataUrl: () => "data:text/html,",
                isMacOS: () => false,
                registerTabHostWindow() {},
                registerWindowWebContents() {},
                registerAccountTabWebContents() {},
                setActiveHubViewForWindow() {},
                setTabBarHeightForWindow() {},
                setShowQuitConfirmation() {},
            },
            "./languageServer": {
                setupLocalCertTrustForSession() {},
                setActiveProfileServer() {},
                ensureProfileServer: (id) => new Promise((resolve, reject) => {
                    if (failNextLs) { failNextLs = false; reject(new Error("boot_failed")); return; }
                    if (id === "acc_race") { resolveSlowLs = () => resolve({ port: 55111, csrf: "csrf_race" }); return; }
                    resolve({ port: 55110, csrf: "csrf_ok" });
                }),
                stopProfileServer: async () => ({ ok: true }),
            },
            "./authBootstrap": {
                mintBootstrapTokenForInstance: async () => "btok",
                withBootstrapTokenFragment: (u) => u,
                redactUrlTokens: (u) => u,
                buildBootstrapEntryUrl: (u) => u,
                buildAuthenticatedWindowUrl: (u) => u,
                buildLsRestartWindowUrl: (u) => u,
            },
            "./customScheme": { registerCustomSchemeHandlersForSession() {} },
            "./externalUrl": { isSameOrigin: () => true, openExternalSafely: async () => {} },
            "./debugConsole": { isDebugConsoleEnabled: () => false },
            "./keybindings": { registerKeybindings() {} },
            "./computer/previewViewers": { registerPreviewViewer() {} },
            "./wsl": { getActiveWslDistro: () => "" },
            "./actuator/mainClient": {
                startMainActuatorClient() {},
                stopMainActuatorClient() { stopActuatorCalls++; },
            },
            "./wallpaperEngine": {
                readAppearanceConfig: () => mockPrivCfg,
                ensureLocalServer() {},
                getLocalServerPort: () => 12345,
                getLocalServerToken: () => "tok_mock",
                attachWallpaperCspToSession() {},
                injectWallpaperUi() {},
            },
            "./agyAccounts": {
                getAccountById: (id) => ({ id, displayName: id, isolationReady: true }),
                updateRuntimeState() {},
                emitAccountsChanged() {},
                loadAccounts: () => [],
            },
        };
        Module._load = function (request, parent, isMain) {
            if (Object.prototype.hasOwnProperty.call(tmStubs, request)) return tmStubs[request];
            return prevTmLoad.apply(this, arguments);
        };
        try {
            const tmPath = path.join(ROOT, "customization/modules/agyTabManager.js");
            delete require.cache[require.resolve(tmPath)];
            const tm = require(tmPath);

            // 1. Concurrent createMainTabWindow must create only ONE BaseWindow
            const [w1, w2] = await Promise.all([tm.createMainTabWindow(null), tm.createMainTabWindow(null)]);
            assert.strictEqual(w1, w2, "Concurrent createMainTabWindow must return same BaseWindow instance");
            assert.strictEqual(baseWinCount, 1, "Must never instantiate duplicate BaseWindows");

            // 1b. Privacy reveal: Alt/Ctrl tracked centrally via before-input-event and broadcast to ALL WebContentsViews
            {
                const privViews = allMockViews.filter((v) => typeof v.handlers["before-input-event"] === "function");
                assert.strictEqual(privViews.length, 2, "Both the tab bar and the Picker WebContentsViews must register before-input-event (curtain excluded)");
                const lastMod = (v) => {
                    const l = v.ejsLog.filter((s) => s.includes("agy-mod-held"));
                    return l.length ? l[l.length - 1] : "";
                };
                const modCount = () => privViews.reduce((n, v) => n + v.ejsLog.filter((s) => s.includes("agy-mod-held")).length, 0);
                const mainWc = { _h: {}, isDestroyed: () => false, on(ev, fn) { this._h[ev] = fn; }, once() {}, off() {}, executeJavaScript: async () => {} };
                tm.attachPrivacyInputSync(mainWc);
                tm.attachPrivacyInputSync(mainWc); // idempotent
                const fire = (type, key, mods = {}) => {
                    let prevented = false;
                    mainWc._h["before-input-event"](
                        { preventDefault() { prevented = true; } },
                        { type, key, alt: false, control: false, shift: false, meta: false, ...mods }
                    );
                    return prevented;
                };

                mockPrivCfg = {};
                fire("keyDown", "Alt", { alt: true });
                mockPrivCfg = { privacyMode: true, privacyRevealMode: "never" };
                fire("keyDown", "Control", { control: true });
                mockPrivCfg = { privacyMode: true, privacyRevealMode: "hover" };
                fire("keyDown", "Alt", { alt: true });
                assert.strictEqual(modCount(), 0, "Alt/Ctrl must not broadcast when privacy is off or reveal mode is never/hover");

                mockPrivCfg = { privacyMode: true, privacyRevealMode: "modifier" };
                fire("keyDown", "Alt", { alt: true });
                for (const v of privViews) assert(lastMod(v).includes("held:true"), "Alt keyDown in the MAIN view must instantly reach tab bar/picker without mouse movement");
                const before = modCount();
                fire("keyDown", "Alt", { alt: true }); // auto-repeat must not spam
                assert.strictEqual(modCount(), before, "Alt auto-repeat must not re-broadcast");
                const prevented = fire("keyUp", "Alt");
                assert.strictEqual(prevented, process.platform === "win32", "Bare Alt keyUp must be swallowed on Windows to avoid the system menu stealing focus");
                for (const v of privViews) assert(lastMod(v).includes("held:false"), "Alt keyUp must release reveal in every view");

                fire("keyDown", "Control", { control: true });
                for (const v of privViews) assert(lastMod(v).includes("held:true"), "Ctrl keyDown must reveal in every view");
                fire("keyDown", "Alt", { alt: true, control: true });
                fire("keyUp", "Alt", { control: true });
                assert.strictEqual(tm.getPrivacyModHeld(), true, "Releasing Alt while Ctrl is still down must keep reveal active");
                fire("keyUp", "Control");
                assert.strictEqual(tm.getPrivacyModHeld(), false);
                for (const v of privViews) assert(lastMod(v).includes("held:false"), "Ctrl keyUp must release reveal in every view");

                fire("keyDown", "Control", { control: true });
                assert.strictEqual(tm.getPrivacyModHeld(), true);
                tm.resetPrivacyModHeld(); // window blur
                assert.strictEqual(tm.getPrivacyModHeld(), false, "Window blur must reset the held modifier");
                for (const v of privViews) assert(lastMod(v).includes("held:false"), "Window blur must release reveal in every view");
                mockPrivCfg = {};
            }

            // 2. Open/close race: close arrives while ensureProfileServer is pending -> tab must NOT resurrect
            const openP = tm.openOrActivateAccount("acc_race");
            await new Promise((r) => setTimeout(r, 15));
            await tm.closeAccountTab("acc_race", { stopServer: true });
            assert(resolveSlowLs, "Slow LS promise must have started");
            resolveSlowLs();
            const openRes = await openP;
            assert.strictEqual(openRes.ok, false, "Superseded openOrActivateAccount must not succeed");
            assert(!tm.getOpenAccountIds().includes("acc_race"), "Closed account tab must never resurrect");

            // 3. Normal open + close must call webContents.destroy(), removeChildView(), and stopMainActuatorClient()
            const okOpen = await tm.openOrActivateAccount("default");
            assert.strictEqual(okOpen.ok, true);
            assert(tm.getOpenAccountIds().includes("default"));
            await tm.closeAccountTab("default", { stopServer: true });
            assert(destroyedWcs >= 1, "Closing a tab must call webContents.destroy()");
            assert(removedChildViews >= 1, "Closing a tab must call contentView.removeChildView()");
            assert(stopActuatorCalls >= 1, "Closing last tab with stopServer must stop mainActuator");

            // 4. Failed open with no open tabs must fall back to picker view
            failNextLs = true;
            const failRes = await tm.openOrActivateAccount("default");
            assert.strictEqual(failRes.ok, false);
            assert.strictEqual(tm.getViewMode(), "picker", "Failed start with zero open tabs must show picker");

            // 5. Isolated WebContentsView sessions are routed via Unlocker proxy with loopback bypass
            let mockProxy = { host: "127.0.0.1", port: 10809, hostPort: "127.0.0.1:10809", url: "http://127.0.0.1:10809", source: "registry" };
            tmStubs["./agyWinUserIsolation"] = { resolveUnlockerProxy: async () => mockProxy };
            const proxyCalls = [];
            const pxSes = { setProxy: async (cfg) => { proxyCalls.push(cfg); } };
            const defSes = { setProxy: async (cfg) => { proxyCalls.push({ def: cfg }); } };
            assert.strictEqual(await tm.applyAccountSessionProxy(defSes, "default"), null, "Default session must keep system proxy");
            assert.strictEqual(proxyCalls.length, 0);
            await tm.applyAccountSessionProxy(pxSes, "acc_px");
            assert.deepStrictEqual(proxyCalls[0], { proxyRules: "http://127.0.0.1:10809", proxyBypassRules: "localhost,127.0.0.1,::1,[::1],<local>" });
            mockProxy = null;
            await tm.applyAccountSessionProxy(pxSes, "acc_px");
            assert.deepStrictEqual(proxyCalls[1], { mode: "system" }, "Unlocker off must revert previously proxied session to system");
            await tm.applyAccountSessionProxy(pxSes, "acc_px");
            assert.strictEqual(proxyCalls.length, 2, "Never-proxied session must not be touched when unlocker is off");
            delete tmStubs["./agyWinUserIsolation"];
        } finally {
            Module._load = prevTmLoad;
        }
    }

    console.log("[20/20] Testing P1-10 agyMediaDaemon & P1-11/P1-12 wallpaperEngine resilience...");
    const mediaCode = fs.readFileSync(path.join(ROOT, "customization/modules/agyMediaDaemon.js"), "utf8");
    assert(mediaCode.includes('appRef.on("will-quit"'), "agyMediaDaemon must dispose on will-quit, not before-quit");
    assert(mediaCode.includes('child.stdin?.on?.("error"'), "agyMediaDaemon must handle child.stdin EPIPE errors");
    assert(mediaCode.includes("rl.close()"), "agyMediaDaemon must close readline interface on cleanup");
    assert(mediaCode.includes("this._statusInFlight"), "agyMediaDaemon must coalesce concurrent getStatus calls");

    const wpCode = fs.readFileSync(path.join(ROOT, "customization/modules/wallpaperEngine.js"), "utf8");
    assert(wpCode.includes('bgVideo.removeAttribute("src"); bgVideo.load()'), "wallpaperEngine must release 4K video decoder on static switch");
    assert(wpCode.includes("const activeTint = resolveEffectiveTintRgb();"), "setAccentRgbEverywhere must use Personalization resolved tint");
    assert(!wpCode.includes("function isHostLightMode("), "Native host .light/data-theme detection must be completely disabled");
    assert(wpCode.includes('window.matchMedia("(prefers-color-scheme: dark)")'), "System theme mode must listen to prefers-color-scheme media query");
    assert(wpCode.includes("e.isSymbolicLink"), "wallpaper scanner must skip symlinks to avoid cycles");
    assert(wpCode.includes("fs.promises.copyFile"), "custom wallpaper add must use async copyFile");
    assert(wpCode.includes('srv.on("error"'), "local HTTP server must handle error events");

    console.log("[21/23] Testing P1-1 & P1-4 cross-profile isolation (customScheme, partition purge, paths sandbox, grantWorkspaceAccess)...");
    {
        // 1. customScheme per-session extensionAuthorities + loopback-only check
        const prevCsLoad = Module._load;
        const defaultSession = { name: "default" };
        const sesA = { name: "acc_a" };
        const sesB = { name: "acc_b" };
        Module._load = function (request, parent, isMain) {
            if (request === "electron") {
                return { session: { defaultSession }, protocol: { registerSchemesAsPrivileged() {}, handle() {} } };
            }
            if (request === "./faviconStore") return { FAVICON_SCHEME: "agy-favicon", lookupFaviconToken: () => undefined };
            if (request === "./redirects") return { fetchWithoutFollowing: async () => new Response(), pluginResponse: (r) => r };
            if (request === "./wallpaperEngine") return { registerWallpaperScheme() {}, registerWallpaperProtocol() {} };
            return prevCsLoad.apply(this, arguments);
        };
        try {
            const csPath = path.join(ROOT, "customization/patched_system/customScheme.js");
            delete require.cache[require.resolve(csPath)];
            const cs = require(csPath);

            assert.strictEqual(cs.isAllowedSidecarAuthorityUrl("http://127.0.0.1:41234"), true);
            assert.strictEqual(cs.isAllowedSidecarAuthorityUrl("https://localhost:8443"), true);
            assert.strictEqual(cs.isAllowedSidecarAuthorityUrl("https://evil.example:443"), false, "External authority URL must be rejected");
            assert.strictEqual(cs.isAllowedSidecarAuthorityUrl("file:///etc/passwd"), false, "file:// authority URL must be rejected");

            cs.setExtensionAuthoritiesForSession(sesA, {
                ext1: "http://127.0.0.1:40001",
                evil: "https://attacker.example",
            });
            cs.setExtensionAuthoritiesForSession(sesB, {
                ext1: "http://127.0.0.1:40002",
            });
            assert.strictEqual(cs.getExtensionAuthoritiesForSession(sesA).get("ext1"), "http://127.0.0.1:40001");
            assert.strictEqual(cs.getExtensionAuthoritiesForSession(sesA).has("evil"), false, "Non-loopback authority must be filtered");
            assert.strictEqual(cs.getExtensionAuthoritiesForSession(sesB).get("ext1"), "http://127.0.0.1:40002", "Session B must not overwrite Session A");
            assert.strictEqual(cs.extensionAuthorities.has("ext1"), false, "Default session must remain isolated from secondary sessions");
        } finally {
            Module._load = prevCsLoad;
        }

        // 2. agyAccounts.deleteAccount(purgeData=true) clears Chromium partition storage/cache and removes Partitions/agy_<id>
        const purgeRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agy-purge-"));
        const partDir = path.join(purgeRoot, "Partitions", "agy_acc_purge1");
        fs.mkdirSync(partDir, { recursive: true });
        fs.writeFileSync(path.join(partDir, "Cookies"), "secret_cookie");
        let clearedStorage = 0;
        let clearedCache = 0;
        const prevPurgeLoad = Module._load;
        Module._load = function (request, parent, isMain) {
            if (request === "electron") {
                return {
                    app: { getPath: () => purgeRoot, getVersion: () => "2.35.0", isPackaged: false },
                    session: {
                        fromPartition: (part) => {
                            assert.strictEqual(part, "persist:agy_acc_purge1");
                            return {
                                clearStorageData: async () => { clearedStorage++; },
                                clearCache: async () => { clearedCache++; },
                            };
                        },
                    },
                };
            }
            if (request === "./paths") return { getSharedConfigDir: () => purgeRoot, getActiveProfileName: () => "default" };
            if (request === "./agyTabManager") return { hasMainWindow: () => true, closeAccountTab: async () => ({ ok: true }) };
            if (request === "./languageServer") return { stopProfileServer: async () => ({ ok: true }) };
            return prevPurgeLoad.apply(this, arguments);
        };
        try {
            const accPath = path.join(ROOT, "customization/modules/agyAccounts.js");
            delete require.cache[require.resolve(accPath)];
            const accMod = require(accPath);
            accMod.saveAccounts([
                { id: "default", displayName: "Primary" },
                { id: "acc_purge1", displayName: "To Delete" },
            ]);
            const delRes = await accMod.deleteAccount("acc_purge1", "default", true);
            assert.strictEqual(delRes.ok, true, "deleteAccount must succeed");
            assert.strictEqual(clearedStorage, 1, "deleteAccount must call ses.clearStorageData()");
            assert.strictEqual(clearedCache, 1, "deleteAccount must call ses.clearCache()");
            assert.strictEqual(fs.existsSync(partDir), false, "deleteAccount must delete Partitions/agy_<id>");
        } finally {
            Module._load = prevPurgeLoad;
            fs.rmSync(purgeRoot, { recursive: true, force: true });
        }

        // 3. paths.js::getGeminiDirForProfile must reject out-of-sandbox explicitDir
        const prevPathsLoad = Module._load;
        Module._load = function (request, parent, isMain) {
            if (request === "./constants") return {};
            return prevPathsLoad.apply(this, arguments);
        };
        try {
            const pathsFile = path.join(ROOT, "customization/patched_system/paths.js");
            delete require.cache[require.resolve(pathsFile)];
            const pathsMod = require(pathsFile);
            const escapedDir = pathsMod.getGeminiDirForProfile("acc_sandbox", os.homedir());
            assert(
                escapedDir.toLowerCase().includes("acc_sandbox"),
                `Out-of-sandbox explicitDir must be rejected; got: ${escapedDir}`
            );
            const validExplicit = path.join(os.homedir(), ".gemini-profiles", "acc_sandbox", "sub");
            assert.strictEqual(
                pathsMod.getGeminiDirForProfile("acc_sandbox", validExplicit),
                path.resolve(validExplicit),
                "Valid subpath inside profile root must be accepted"
            );
        } finally {
            Module._load = prevPathsLoad;
        }

        // 4. agyWinUserIsolation.grantWorkspaceAccess validation (P1-4)
        if (process.platform === "win32") {
            const badUserRes = await iso.grantWorkspaceAccess("Administrator", "D:\\SomeProject");
            assert.strictEqual(badUserRes.ok, false);
            assert.strictEqual(badUserRes.error, "invalid_win_user", "Non-AgyAcc_* user must be rejected");
            const rootRes = await iso.grantWorkspaceAccess("AgyAcc_abcd1234", "C:\\");
            assert.strictEqual(rootRes.ok, false);
            assert.strictEqual(rootRes.error, "blocked_sensitive_root", "Drive root must be rejected");
            const homeRes = await iso.grantWorkspaceAccess("AgyAcc_abcd1234", os.homedir());
            assert.strictEqual(homeRes.ok, false);
            assert.strictEqual(homeRes.error, "blocked_sensitive_root", "User homedir root must be rejected");
            const otherAccRes = await iso.grantWorkspaceAccess("AgyAcc_abcd1234", path.join(iso.ACCOUNTS_DATA_ROOT, "acc_other"));
            assert.strictEqual(otherAccRes.ok, false);
            assert.strictEqual(otherAccRes.error, "blocked_sensitive_root", "Other isolated account directory must be rejected");
        }
    }

    console.log("[22/23] Testing P1-3 CSP tightening, config CSS sanitization, avatar validation & esc()...");
    {
        // 1. sanitizeAppearanceConfig blocks CSS injection & preserves valid values
        const cleanCfg = wp.sanitizeAppearanceConfig({
            accentRgb: "96, 165, 250",
            tintRgb: "12, 14, 20; background: url(https://evil.example)",
            uiFontChoice: "Segoe UI; } body { background: url(http://evil) }",
            customAccentHex: "#a855f7",
            privacyMode: true,
            panelAlpha: 99,
        });
        assert.strictEqual(cleanCfg.accentRgb, "96, 165, 250");
        assert.strictEqual(cleanCfg.tintRgb, undefined, "CSS-injected tintRgb must be stripped");
        assert.strictEqual(cleanCfg.uiFontChoice, undefined, "CSS-injected uiFontChoice must be stripped");
        assert.strictEqual(cleanCfg.customAccentHex, "#a855f7");
        assert.strictEqual(cleanCfg.privacyMode, true);
        assert.strictEqual(cleanCfg.panelAlpha, 1, "panelAlpha must clamp cleanly to 0..1");

        const safeFontCfg = wp.sanitizeAppearanceConfig({ uiFontChoice: "'Segoe UI Variable', system-ui, sans-serif" });
        assert.strictEqual(safeFontCfg.uiFontChoice, "'Segoe UI Variable', system-ui, sans-serif");

        // 2. Shell CSP header & no wildcard 127.0.0.1:* in attachWallpaperCspToSession
        const cspHeader = wp.buildShellCspHeader(43210);
        assert(cspHeader.includes("http://127.0.0.1:43210"), "Shell CSP must pin exact serverPort");
        assert(!cspHeader.includes("127.0.0.1:*"), "Shell CSP must never contain wildcard port");
        assert(cspHeader.includes("object-src 'none'") && cspHeader.includes("frame-ancestors 'none'"), "Shell CSP must forbid object/frame-ancestors");
        assert(!wpCode.includes("media-src http://127.0.0.1:*"), "wallpaperEngine.js must not inject wildcard media-src into session CSP");
        assert(!wpCode.includes("img-src http://127.0.0.1:*"), "wallpaperEngine.js must not inject wildcard img-src into session CSP");
        assert(!wpCode.includes("connect-src http://127.0.0.1:*"), "wallpaperEngine.js must not inject wildcard connect-src into session CSP");
        assert(wpCode.includes("const localOrigin = serverPort > 0 ? `http://127.0.0.1:${serverPort}`"), "attachWallpaperCspToSession must pin exact serverPort");

        // 3. Avatar URL sanitization
        assert.strictEqual(agyAccMod.sanitizeAvatarUrl("https://lh3.googleusercontent.com/a/avatar.png"), "https://lh3.googleusercontent.com/a/avatar.png");
        assert.strictEqual(agyAccMod.sanitizeAvatarUrl("data:image/png;base64,iVBORw0KGgo="), "data:image/png;base64,iVBORw0KGgo=");
        assert.strictEqual(agyAccMod.sanitizeAvatarUrl("http://127.0.0.1:12345/evil"), "", "Plain HTTP avatar must be stripped");
        assert.strictEqual(agyAccMod.sanitizeAvatarUrl("file://///evil-smb/share/a.png"), "", "file:// / SMB UNC avatar must be stripped");
        assert.strictEqual(agyAccMod.sanitizeAvatarUrl("javascript:alert(1)"), "", "javascript: avatar must be stripped");
        assert.strictEqual(agyAccMod.sanitizeAvatarUrl("data:image/svg+xml;base64,PHN2Zz4="), "", "SVG data URI avatar must be stripped");
        assert.strictEqual(agyAccMod.sanitizeAvatarUrl("data:image/png;base64," + "A".repeat(70000)), "", "Oversized data URI avatar must be stripped");

        // 4. agyShellViews esc() escapes single quotes too
        const shellCode = fs.readFileSync(path.join(ROOT, "customization/modules/agyShellViews.js"), "utf8");
        assert(shellCode.includes(`.replace(/'/g, "&#39;")`), "agyShellViews esc() must escape single quotes");
    }

    console.log("[23/23] Testing P1-5 Privacy Mode leak closure (OS title, tabbar/picker HTML, Shadow DOM) & P1-2 LS log redaction...");
    {
        // 1. OS window title must omit email when privacyMode is enabled
        let lastTitle = "";
        let mockPrivacy = true;
        let stopCalls = 0;
        const prevTitleLoad = Module._load;
        const titleStubs = {
            electron: {
                BaseWindow: class {
                    constructor() {
                        this.contentView = { addChildView() {}, removeChildView() {}, on() {}, off() {} };
                    }
                    isDestroyed() { return false; }
                    isMinimized() { return false; }
                    restore() {} show() {} focus() {}
                    setTitle(t) { lastTitle = t; }
                    getContentBounds() { return { x: 0, y: 0, width: 1200, height: 800 }; }
                    on() {} off() {}
                },
                WebContentsView: class {
                    constructor() {
                        this.webContents = {
                            id: 1,
                            isDestroyed: () => false,
                            destroy() {},
                            close() {},
                            loadURL: async () => {},
                            executeJavaScript: async () => {},
                            setWindowOpenHandler() {},
                            removeAllListeners() {},
                            on() {}, once() {}, off() {},
                            getURL: () => "https://127.0.0.1:5000/",
                            focus() {},
                        };
                    }
                    setVisible() {} setBounds() {} setBackgroundColor() {}
                },
                View: class {},
                app: { getPath: () => os.tmpdir(), getName: () => "Antigravity", getVersion: () => "2.35.0", quit() {} },
                session: {
                    defaultSession: { closeAllConnections: async () => {} },
                    fromPartition: () => ({ closeAllConnections: async () => {} }),
                },
            },
            "./constants": { WINDOW_ORIGIN: "https://127.0.0.1" },
            "./windowState": { MIN_WINDOW_WIDTH: 800, MIN_WINDOW_HEIGHT: 600, resolveInitialWindowState: () => ({ width: 1200, height: 800 }), trackWindowState() {} },
            "./utils": {
                getHubCurtainColor: () => "#0a0b0f",
                buildHubCurtainDataUrl: () => "data:text/html,",
                isMacOS: () => false,
                registerTabHostWindow() {},
                registerWindowWebContents() {},
                registerAccountTabWebContents() {},
                setActiveHubViewForWindow() {},
                setTabBarHeightForWindow() {},
                setShowQuitConfirmation() {},
            },
            "./languageServer": {
                setupLocalCertTrustForSession() {},
                setActiveProfileServer() {},
                ensureProfileServer: async () => ({ port: 55222, csrf: "csrf_priv" }),
                stopProfileServer: async () => { stopCalls++; return { ok: true }; },
            },
            "./authBootstrap": {
                mintBootstrapTokenForInstance: async () => "btok",
                withBootstrapTokenFragment: (u) => u,
                redactUrlTokens: (u) => u,
                buildBootstrapEntryUrl: (u) => u,
                buildAuthenticatedWindowUrl: (u) => u,
                buildLsRestartWindowUrl: (u) => u,
            },
            "./customScheme": { registerCustomSchemeHandlersForSession() {} },
            "./externalUrl": { isSameOrigin: () => true, openExternalSafely: async () => {} },
            "./debugConsole": { isDebugConsoleEnabled: () => false },
            "./keybindings": { registerKeybindings() {} },
            "./computer/previewViewers": { registerPreviewViewer() {} },
            "./wsl": { getActiveWslDistro: () => "" },
            "./actuator/mainClient": { startMainActuatorClient() {}, stopMainActuatorClient() {} },
            "./wallpaperEngine": {
                readAppearanceConfig: () => ({ privacyMode: mockPrivacy, stopServerOnTabClose: false }),
                ensureLocalServer() {},
                getLocalServerPort: () => 12345,
                getLocalServerToken: () => "tok_mock",
                attachWallpaperCspToSession() {},
                injectWallpaperUi() {},
            },
            "./agyAccounts": {
                getAccountById: (id) => ({ id, customLabel: "", displayName: "", email: "private.user@gmail.com", isolationReady: true }),
                updateRuntimeState() {},
                emitAccountsChanged() {},
                loadAccounts: () => [],
            },
        };
        Module._load = function (request, parent, isMain) {
            if (Object.prototype.hasOwnProperty.call(titleStubs, request)) return titleStubs[request];
            return prevTitleLoad.apply(this, arguments);
        };
        try {
            const tmPath = path.join(ROOT, "customization/modules/agyTabManager.js");
            delete require.cache[require.resolve(tmPath)];
            const tmPriv = require(tmPath);

            await tmPriv.createMainTabWindow(null);
            await tmPriv.openOrActivateAccount("default");
            assert(!lastTitle.includes("private.user@gmail.com"), `OS window title leaked email in privacy mode: ${lastTitle}`);

            mockPrivacy = false;
            tmPriv.updateWindowTitle();
            assert(lastTitle.includes("private.user@gmail.com"), `OS window title should show fallback email when privacy mode is off: ${lastTitle}`);

            // Also verify real stopServerOnTabClose=false is respected when closing tab without explicit stopServer flag
            await tmPriv.closeAccountTab("default", {});
            assert.strictEqual(stopCalls, 0, "closeAccountTab must NOT stop LS when stopServerOnTabClose is false");
        } finally {
            Module._load = prevTitleLoad;
        }

        // 2. Shell views & wallpaperEngine privacy invariants
        const shellHtmlTab = shell.renderTabBarHtml(12345, "t");
        const shellHtmlPick = shell.renderPickerHtml(12345, "t");
        assert(shellHtmlTab.includes("safeTipTitle"), "TabBar must hide email from tab.title in privacy mode");
        assert(shellHtmlTab.includes("title.includes(\"@\") ? ' tab-email'"), "TabBar must tag fallback email with .tab-email");
        assert(!shellHtmlTab.includes(".tab:hover .tab-email"), "TabBar must NOT reveal email merely by hovering entire .tab");
        assert(!shellHtmlPick.includes(".card:hover .ident-email"), "Picker must NOT reveal email merely by hovering entire .card");
        assert(shellHtmlPick.includes('[data-agy-privacy-reveal="hover"] .ident-email:hover'), "Picker hover reveal must apply only directly to the hidden element");
        assert(shellHtmlPick.includes(".ident-name.is-email"), "Picker must blur fallback email in .ident-name");
        assert(wpCode.includes("const INITIAL_PRIVACY ="), "wallpaperEngine must pass synchronous INITIAL_PRIVACY to avoid flash");
        assert(wpCode.includes("function formatPrimaryAccountOption(acc)"), "wallpaperEngine must mask email in Shadow DOM primary-account dropdown");

        // 3. P1-2: languageServer.js redacts auth/open URLs and blocks non-OAuth openExternal from isolated LS
        const lsCode = fs.readFileSync(path.join(ROOT, "customization/patched_system/languageServer.js"), "utf8");
        assert(lsCode.includes("redactUrlTokens)(authMatch[0])"), "languageServer.js must redact AUTH_URL_PATTERN in logs");
        assert(lsCode.includes("Blocked non-OAuth openExternal from isolated LS"), "languageServer.js must block non-OAuth openExternal for isolated LS");
        assert(lsCode.includes("openExternalSafely(openUrl, 'unconfirmed')"), "languageServer.js must route openUrl through openExternalSafely");
    }

    console.log("[24/25] Testing P2-1/P2-2/P2-3/P2-7 runtime optimizations (background tab pause, i18n EN disconnect, shell rename guard, port-0 guard)...");
    {
        // P2-1: Background tabs stop polling /media/rich, 250ms karaoke timer, and wallpaper rotation; SSE closes on pagehide
        assert(exWithTok.includes("if (!exState.showPlayer || !isTabVisible || document.visibilityState === \"hidden\") return;"), "refreshMedia must pause in hidden tabs");
        assert(exWithTok.includes("if (reqSeq !== mediaReqSeq) return;"), "refreshMedia must drop out-of-order responses");
        assert(exWithTok.includes("if (isTabVisible && mediaState.data.status === \"Playing\") updateProgressUi();"), "250ms karaoke timer must pause in hidden tabs");
        assert(exWithTok.includes("if (!r || !r.ok) return null;"), "syncRealUserToServer must commit lastSyncTs only after r.ok");
        assert(exWithTok.includes('window.addEventListener("pagehide"'), "agyExtras must close shared EventSource on pagehide");
        assert(wpCode.includes("if (!state.paused && tabVisible && document.visibilityState !== \"hidden\")"), "wallpaperEngine rotation timer must pause in hidden tabs");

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

        // P2-3: agyShellViews 30s interval must not clobber active rename/delete confirmation
        const shellCodeP2 = fs.readFileSync(path.join(ROOT, "customization/modules/agyShellViews.js"), "utf8");
        assert(shellCodeP2.includes("if (isVisible && !editingId && !confirmDelId) render();"), "P2-3: 30s interval must skip render during rename or delete confirm");
        assert(shellCodeP2.includes('window.addEventListener("pagehide"'), "agyShellViews must close EventSource on pagehide");

        // P2-7: wallpaperEngine port-0 guard + sequential exJs->wpJs chain; agyTabManager zoom finally + focus guard
        assert(wpCode.includes("Skipping UI injection: local server port unavailable"), "P2-7: waitAndInject must abort when serverPort is 0");
        assert(
            /\.finally\(\(\)\s*=>\s*\{\s*if\s*\(!hubContents\s*\|\|\s*hubContents\.isDestroyed\?\.\(\)\)\s*return;\s*Promise\.resolve\(hubContents\.executeJavaScript\(js,\s*true\)\)/.test(wpCode),
            "P2-7: wpJs must chain after exJs"
        );
        const tmCodeP2 = fs.readFileSync(path.join(ROOT, "customization/modules/agyTabManager.js"), "utf8");
        assert(
            /wc\.setZoomLevel\(stored\);\s*\}\s*finally\s*\{\s*restoring\s*=\s*false;\s*\}/.test(tmCodeP2),
            "P2-7: zoom restoring flag must reset in finally"
        );
        assert(tmCodeP2.includes("if (_pendingActivationAccountId && _pendingActivationAccountId !== accountId)"), "P2-7: activateNow must guard against stealing focus");
    }

    console.log("[25/25] Testing P2-4 & P2-5 hardening (MPRIS arg validation, LRU lyricsCache TTL, phantom account block, openPath & ACL cleanup)...");
    {
        // P2-4: MPRIS target & D-Bus object path validation
        assert.strictEqual(mediaTest.isValidMprisTarget("spotify"), true);
        assert.strictEqual(mediaTest.isValidMprisTarget("org.mpris.MediaPlayer2.vlc"), true);
        assert.strictEqual(mediaTest.isValidMprisTarget("--player=evil"), false, "Leading '-' flag injection must be rejected");
        assert.strictEqual(mediaTest.isValidMprisTarget("-f"), false, "Short flag injection must be rejected");
        assert.strictEqual(mediaTest.isValidMprisTarget("foo;rm -rf /"), false, "Shell metacharacters must be rejected");
        assert.strictEqual(mediaTest.isValidDbusObjectPath("/org/mpris/MediaPlayer2/track/1"), true);
        assert.strictEqual(mediaTest.isValidDbusObjectPath("--dest=evil"), false, "Invalid D-Bus path must be rejected");
        assert(mediaCode.includes('"--", trackId, String(usec)'), "gdbus seek must pass '--' before positional arguments");

        // P2-4: Bounded LRU lyricsCache + 30s TTL for negative misses
        mediaTest.lyricsCache.clear();
        const baseNow = 1_000_000;
        mediaTest.setLyricsCached("miss||track", { synced: "", plain: "", found: false }, baseNow);
        assert.strictEqual(mediaTest.getLyricsCached("miss||track", baseNow + 5000)?.found, false, "Recent miss should be cached within TTL");
        assert.strictEqual(mediaTest.getLyricsCached("miss||track", baseNow + mediaTest.LYRICS_MISS_TTL_MS + 1), null, "Negative miss must expire after 30s TTL");
        for (let i = 0; i < mediaTest.MAX_LYRICS_CACHE + 25; i++) {
            mediaTest.setLyricsCached(`k_${i}`, { synced: "[00:01.00]hi", plain: "hi", found: true }, baseNow + i);
        }
        assert.strictEqual(mediaTest.lyricsCache.size, mediaTest.MAX_LYRICS_CACHE, "lyricsCache must be bounded to MAX_LYRICS_CACHE (100)");
        assert.strictEqual(mediaTest.getLyricsCached("k_0", baseNow + 999), null, "Oldest LRU entry must be evicted");
        assert.strictEqual(mediaTest.getLyricsCached(`k_${mediaTest.MAX_LYRICS_CACHE + 24}`, baseNow + 999)?.found, true, "Newest entry must remain cached");

        // P2-5: syncCurrentAccount must NOT create phantom accounts for unknown accountId
        const phDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-phantom-"));
        const prevPhLoad = Module._load;
        Module._load = function (request, parent, isMain) {
            if (request === "electron") return { app: { getPath: () => phDir, getVersion: () => "2.35.0", isPackaged: false } };
            if (request === "./paths") return { getSharedConfigDir: () => phDir, getActiveProfileName: () => "default" };
            return prevPhLoad.apply(this, arguments);
        };
        try {
            const accPath = path.join(ROOT, "customization/modules/agyAccounts.js");
            delete require.cache[require.resolve(accPath)];
            const accPh = require(accPath);
            accPh.saveAccounts([{ id: "default", displayName: "Primary" }]);
            const phRes = accPh.syncCurrentAccount("acc_phantom_999", { displayName: "Ghost", email: "ghost@example.com" });
            assert.strictEqual(phRes.ok, false, "Unknown accountId must be rejected by syncCurrentAccount");
            assert.strictEqual(phRes.error, "unknown_account");
            assert(!accPh.loadAccounts().some((a) => a.id === "acc_phantom_999"), "Phantom account must never be written to disk");
        } finally {
            Module._load = prevPhLoad;
            fs.rmSync(phDir, { recursive: true, force: true });
        }

        // P2-5: wallpaperEngine.isSafeOpenDirectory rejects UNC/relative/non-dir
        assert.strictEqual(wp.isSafeOpenDirectory(os.tmpdir()), true, "Existing absolute directory must be accepted");
        assert.strictEqual(wp.isSafeOpenDirectory("\\\\evil-smb-host\\share"), false, "UNC path must be rejected");
        assert.strictEqual(wp.isSafeOpenDirectory("relative/folder"), false, "Relative path must be rejected");
        assert.strictEqual(wp.isSafeOpenDirectory(path.join(os.tmpdir(), "definitely_missing_xyz_999")), false, "Non-existent path must be rejected");

        // P2-5: agyWinUserIsolation runs icacls /remove BEFORE Remove-LocalUser
        const adminRemoveIdx = adminPs.indexOf('if ($Action -eq "remove")');
        const removeSection = adminPs.slice(adminRemoveIdx);
        const icaclsRemIdx = removeSection.indexOf("/remove $winUser");
        const removeUserIdx = removeSection.indexOf("Remove-LocalUser -Name $winUser");
        assert(icaclsRemIdx > 0 && removeUserIdx > icaclsRemIdx, "P2-5: icacls /remove must run BEFORE Remove-LocalUser");
    }

    console.log("[26/26] Testing Personalization theme modes (Dark/Light/System), contrast, custom colors, custom fonts & native Appearance hider...");
    {
        const { EventEmitter } = require("events");
        const contrast = require(path.join(ROOT, "customization/modules/agyUiContrast.js"));

        // 1. Config sanitization for themeMode, uiContrast, customBgHex, customTextHex
        const validCfg = wp.sanitizeAppearanceConfig({
            themeMode: "light",
            uiContrast: "high",
            useCustomBg: true,
            customBgHex: "#FAF8F5",
            useCustomText: true,
            customTextHex: "#1E293B",
            customAccentHex: "#10B981",
            uiFontChoice: "'MyCustomFont', 'Segoe UI', system-ui, sans-serif",
        });
        assert.strictEqual(validCfg.themeMode, "light");
        assert.strictEqual(validCfg.uiContrast, "high");
        assert.strictEqual(validCfg.useCustomBg, true);
        assert.strictEqual(validCfg.customBgHex, "#faf8f5");
        assert.strictEqual(validCfg.useCustomText, true);
        assert.strictEqual(validCfg.customTextHex, "#1e293b");
        assert.strictEqual(validCfg.customAccentHex, "#10b981");
        assert.strictEqual(validCfg.uiFontChoice, "'MyCustomFont', 'Segoe UI', system-ui, sans-serif");

        const badCfg = wp.sanitizeAppearanceConfig({
            themeMode: "solarized",
            uiContrast: "ultra",
            customBgHex: "red; background: url(http://evil)",
            customTextHex: "#fff",
            uiFontChoice: "Bad; } body { color: red }",
        });
        assert.strictEqual(badCfg.themeMode, undefined, "Invalid themeMode must be stripped");
        assert.strictEqual(badCfg.uiContrast, undefined, "Invalid uiContrast must be stripped");
        assert.strictEqual(badCfg.customBgHex, undefined, "Invalid customBgHex must be stripped");
        assert.strictEqual(badCfg.customTextHex, undefined, "Non-6-hex customTextHex must be stripped");
        assert.strictEqual(badCfg.uiFontChoice, undefined, "CSS-injected uiFontChoice must be stripped");

        // 2. Custom fonts directory, upload, list, HTTP delivery (/fonts/...), path traversal & token rules
        const tmpFontsRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agy-fonts-test-"));
        const tmpFontsDir = path.join(tmpFontsRoot, "custom_fonts");
        fs.mkdirSync(tmpFontsDir, { recursive: true });
        try {
            const callFontsRoute = (method, urlPath, bodyObj = null) => new Promise((resolve) => {
                const req = new EventEmitter();
                req.method = method;
                req.headers = { host: "127.0.0.1:43210" };
                req.destroy = () => {};
                const chunks = [];
                const res = new EventEmitter();
                res.headersSent = false;
                res.statusCode = 200;
                res.headers = {};
                res.writeHead = (code, hdrs = {}) => {
                    res.statusCode = code;
                    res.headersSent = true;
                    Object.assign(res.headers, hdrs);
                };
                res.write = (c) => { chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(String(c))); return true; };
                res.end = (c) => {
                    if (c !== undefined) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(String(c)));
                    resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) });
                };
                const handled = wp.handleFontsRequest(
                    new URL("http://127.0.0.1:43210" + urlPath),
                    req,
                    res,
                    { getFontsDir: () => tmpFontsDir, broadcast: () => {} }
                );
                assert.strictEqual(handled, true, `Route ${urlPath} must be handled by handleFontsRequest`);
                if (bodyObj !== null) {
                    req.emit("data", Buffer.from(JSON.stringify(bodyObj)));
                    req.emit("end");
                }
            });

            // Upload all 4 supported font formats
            const fontSamples = [
                ["BrandSans.woff2", Buffer.from("wOF2test_woff2_payload"), "font/woff2", "woff2"],
                ["BrandMono.woff", Buffer.from("wOFFtest_woff_payload"), "font/woff", "woff"],
                ["ClassicUI.ttf", Buffer.from([0x00, 0x01, 0x00, 0x00, 0x54, 0x54, 0x46]), "font/ttf", "truetype"],
                ["DisplayPro.otf", Buffer.from("OTTOtest_otf_payload"), "font/otf", "opentype"],
            ];
            for (const [fname, payload, expectedMime, expectedFmt] of fontSamples) {
                const upRes = await callFontsRoute("POST", "/fonts/upload", {
                    fileName: fname,
                    dataBase64: payload.toString("base64"),
                });
                assert.strictEqual(upRes.status, 200, `Upload failed for ${fname}`);
                const parsed = JSON.parse(upRes.body.toString("utf8"));
                assert.strictEqual(parsed.ok, true);
                assert.strictEqual(parsed.font.fileName, fname);
                assert.strictEqual(parsed.font.mime, expectedMime);
                assert.strictEqual(parsed.font.format, expectedFmt);

                // Serve font file over HTTP /fonts/<fileName>
                const getRes = await callFontsRoute("GET", "/fonts/" + encodeURIComponent(fname));
                assert.strictEqual(getRes.status, 200, `GET /fonts/${fname} must return 200`);
                assert.strictEqual(getRes.headers["Content-Type"], expectedMime, `Wrong MIME for ${fname}`);
                assert.deepStrictEqual(getRes.body, payload, `Served bytes must match uploaded bytes for ${fname}`);
            }

            // List returns all 4 fonts
            const listRes = await callFontsRoute("GET", "/fonts/list");
            assert.strictEqual(listRes.status, 200);
            const listJson = JSON.parse(listRes.body.toString("utf8"));
            assert.strictEqual(listJson.fonts.length, 4, "All 4 uploaded fonts must be listed");

            // Reject invalid extension & path traversal
            const badExtRes = await callFontsRoute("POST", "/fonts/upload", {
                fileName: "malware.js",
                dataBase64: Buffer.from("alert(1)").toString("base64"),
            });
            assert.strictEqual(badExtRes.status, 400, "Non-font extension must be rejected");
            const travRes = await callFontsRoute("GET", "/fonts/..%2F..%2Fpackage.json");
            assert.strictEqual(travRes.status, 404, "Path traversal on /fonts/ must return 404");
            assert.strictEqual(wp.resolveCustomFontFile("../secret.ttf", tmpFontsDir), null);

            // Delete font
            const delRes = await callFontsRoute("POST", "/fonts/delete", { fileName: "DisplayPro.otf" });
            assert.strictEqual(delRes.status, 200);
            assert.strictEqual(JSON.parse(delRes.body.toString("utf8")).fonts.length, 3);

            // Token auth rules: ?t= allowed for /fonts/<file>, blocked for /fonts/upload and /fonts/list
            const tok = wp.getLocalServerToken();
            const fontFileQueryAuth = wp.validateLocalServerRequest(
                { method: "GET", headers: { host: "127.0.0.1:43210" } },
                new URL(`http://127.0.0.1:43210/fonts/BrandSans.woff2?t=${tok}`),
                { serverPort: 43210, token: tok, isAllowedOrigin: () => true }
            );
            assert.strictEqual(fontFileQueryAuth.ok, true, "@font-face URL with ?t= must be authorized");
            const fontUploadQueryAuth = wp.validateLocalServerRequest(
                { method: "POST", headers: { host: "127.0.0.1:43210" } },
                new URL(`http://127.0.0.1:43210/fonts/upload?t=${tok}`),
                { serverPort: 43210, token: tok, isAllowedOrigin: () => true }
            );
            assert.strictEqual(fontUploadQueryAuth.ok, false, "/fonts/upload must reject query token and require X-Agy-Token header");

            // CSP includes font-src for pinned serverPort
            const shellCsp = wp.buildShellCspHeader(43210);
            assert(shellCsp.includes("font-src 'self' http://127.0.0.1:43210 data: blob:"), "Shell CSP must allow font-src from local server");
            assert(wpCode.includes("font-src ${localOrigin} data: blob:"), "Session CSP hook must allow font-src from local server");
        } finally {
            fs.rmSync(tmpFontsRoot, { recursive: true, force: true });
        }

        // 3. Real client bundle VM test: Dark / Light / System live media query, Contrast, Custom Colors, FontFace registration, and Native Appearance tab hider
        const wpClientJs = wp.buildInjectedJs("default", wp.BASE_THEME, 43210, "tok_theme_test");
        new vm.Script(wpClientJs, { filename: "wallpaperEngine.client.js" });

        // Minimal realistic DOM tree for executing buildInjectedJs in Node VM
        const mkNode = (tag = "div", opts = {}) => {
            const attrs = new Map(Object.entries(opts.attrs || {}));
            const styleMap = new Map();
            const classSet = new Set(opts.classes || []);
            const children = [];
            const node = {
                tagName: tag.toUpperCase(),
                nodeType: 1,
                id: opts.id || "",
                _ownText: opts.text || "",
                innerHTML: "",
                value: "",
                parentElement: null,
                children,
                isConnected: true,
                dataset: {},
                classList: {
                    add: (...a) => a.forEach((x) => classSet.add(x)),
                    remove: (...a) => a.forEach((x) => classSet.delete(x)),
                    toggle: (x, f) => (f === undefined ? (classSet.has(x) ? (classSet.delete(x), false) : (classSet.add(x), true)) : (f ? (classSet.add(x), true) : (classSet.delete(x), false))),
                    contains: (x) => classSet.has(x),
                },
                style: {
                    colorScheme: "",
                    get color() { return styleMap.get("color") || ""; },
                    set color(v) { styleMap.set("color", String(v)); },
                    setProperty: (k, v) => styleMap.set(k, String(v)),
                    getPropertyValue: (k) => styleMap.get(k) || "",
                },
                get textContent() {
                    if (children.length === 0) return node._ownText;
                    return node._ownText + children.map((c) => c.textContent).join(" ");
                },
                set textContent(v) {
                    node._ownText = String(v ?? "");
                    children.length = 0;
                },
                get nextElementSibling() {
                    if (!node.parentElement) return null;
                    const idx = node.parentElement.children.indexOf(node);
                    return idx >= 0 && idx + 1 < node.parentElement.children.length ? node.parentElement.children[idx + 1] : null;
                },
                setAttribute: (k, v) => attrs.set(k, String(v)),
                getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
                removeAttribute: (k) => attrs.delete(k),
                hasAttribute: (k) => attrs.has(k),
                addEventListener() {},
                removeEventListener() {},
                appendChild(c) {
                    if (c && typeof c === "object") {
                        c.parentElement = node;
                        children.push(c);
                    }
                    return c;
                },
                prepend(c) {
                    if (c && typeof c === "object") {
                        c.parentElement = node;
                        children.unshift(c);
                    }
                },
                append(...items) {
                    for (const c of items) node.appendChild(c);
                },
                remove() {},
                play: () => Promise.resolve(),
                pause() {},
                load() {},
                getContext: () => null,
                getBoundingClientRect: () => ({ top: 0, bottom: 32, left: 0, right: 300, width: 300, height: 32 }),
                contains(target) {
                    let cur = target;
                    while (cur) {
                        if (cur === node) return true;
                        cur = cur.parentElement;
                    }
                    return false;
                },
                matches(sel) {
                    return sel.split(",").map((s) => s.trim()).some((part) => {
                        if (part.startsWith("#")) return node.id === part.slice(1);
                        if (part.startsWith(".")) return classSet.has(part.slice(1));
                        const attrSub = /^\[([a-z0-9-]+)\*=["']([^"']+)["']\]$/i.exec(part);
                        if (attrSub) {
                            if (attrSub[1] === "style") return Array.from(styleMap.entries()).some(([k, v]) => `${k}:${v}`.includes(attrSub[2]));
                            return String(node.getAttribute(attrSub[1]) || "").includes(attrSub[2]);
                        }
                        const attrEq = /^\[([a-z0-9-]+)=["']([^"']+)["']\]$/i.exec(part);
                        if (attrEq) return node.getAttribute(attrEq[1]) === attrEq[2];
                        const attrHas = /^\[([a-z0-9-]+)\]$/i.exec(part);
                        if (attrHas) return node.hasAttribute(attrHas[1]);
                        return node.tagName.toLowerCase() === part.toLowerCase();
                    });
                },
                closest(sel) {
                    let cur = node;
                    while (cur) {
                        if (cur.matches(sel)) return cur;
                        cur = cur.parentElement;
                    }
                    return null;
                },
                querySelectorAll(sel) {
                    const out = [];
                    const walk = (n) => {
                        for (const ch of n.children) {
                            if (ch.matches(sel)) out.push(ch);
                            walk(ch);
                        }
                    };
                    walk(node);
                    return out;
                },
                querySelector(sel) {
                    return node.querySelectorAll(sel)[0] || null;
                },
                attachShadow() {
                    const sr = mkNode("shadow-root");
                    const dummyCache = new Map();
                    const getDummy = (sel) => {
                        if (!dummyCache.has(sel)) {
                            const d = mkNode("div", { id: sel.replace(/^#/, "") });
                            d.querySelectorAll = () => [];
                            d.querySelector = (s) => getDummy(s);
                            dummyCache.set(sel, d);
                        }
                        return dummyCache.get(sel);
                    };
                    sr.getElementById = (id) => sr.querySelector("#" + id);
                    sr.querySelector = (sel) => {
                        const real = mkNode("div").querySelector.call(sr, sel);
                        return real || getDummy(sel);
                    };
                    sr.querySelectorAll = (sel) => {
                        const out = [];
                        const walk = (n) => {
                            for (const ch of n.children) {
                                if (ch.matches(sel)) out.push(ch);
                                walk(ch);
                            }
                        };
                        walk(sr);
                        return out;
                    };
                    node.shadowRoot = sr;
                    return sr;
                },
            };
            return node;
        };

        const docEl = mkNode("html");
        const headEl = mkNode("head");
        const bodyEl = mkNode("body");
        docEl.append(headEl, bodyEl);

        // Construct realistic Antigravity Settings -> Appearance DOM (RU)
        const splitRoot = mkNode("div", { attrs: { "data-split-root": "true" } });
        const sidebarWrap = mkNode("div");
        const settingsSidebar = mkNode("div", { attrs: { "data-testid": "settings-sidebar" } });
        const navAppearance = mkNode("button", {
            attrs: { "data-testid": "settings-nav-item-appearance" },
            classes: ["bg-sidebar-secondary"],
            text: "Внешний вид",
        });
        settingsSidebar.appendChild(navAppearance);
        sidebarWrap.appendChild(settingsSidebar);

        const settingsPane = mkNode("div", { attrs: { "data-main-content-body": "true" } });
        const secAppearance = mkNode("section", { id: "sec-appearance" });
        secAppearance.append(
            mkNode("h2", { text: "Внешний вид" }),
            mkNode("div", { text: "Тема Контрастность Шрифт Размер шрифта" })
        );
        const secLight = mkNode("section", { id: "sec-light" });
        secLight.append(
            mkNode("h2", { text: "Светлая тема" }),
            mkNode("div", { text: "Пресет Фон Текст Акцент Предпросмотр кода" })
        );
        const secDark = mkNode("section", { id: "sec-dark" });
        secDark.append(
            mkNode("h2", { text: "Тёмная тема" }),
            mkNode("div", { text: "Пресет Фон Текст Акцент Предпросмотр кода" })
        );
        const secChat = mkNode("section", { id: "sec-chat" });
        secChat.append(
            mkNode("h2", { text: "Чат" }),
            mkNode("div", { text: "Шаги диалога Подробно" })
        );
        const secChatLayout = mkNode("section", { id: "sec-chat-layout" });
        secChatLayout.append(
            mkNode("h2", { text: "Макет чата" }),
            mkNode("div", { text: "Ширина диалога Стандартный" })
        );
        const secA11y = mkNode("section", { id: "sec-a11y" });
        secA11y.append(
            mkNode("h2", { text: "Спецвозможности" }),
            mkNode("div", { text: "Режим экранного диктора" })
        );
        settingsPane.append(secAppearance, secLight, secDark, secChat, secChatLayout, secA11y);
        splitRoot.append(sidebarWrap, settingsPane);
        bodyEl.appendChild(splitRoot);

        // Controllable matchMedia mock for System theme live change testing
        const mqListeners = [];
        const mockMq = {
            matches: true,
            addEventListener: (ev, fn) => { if (ev === "change") mqListeners.push(fn); },
            removeEventListener() {},
        };
        const addedFontFaces = [];
        const docFonts = { add: (ff) => addedFontFaces.push(ff) };
        class MockFontFace {
            constructor(family, source, desc) {
                this.family = family;
                this.source = source;
                this.desc = desc;
            }
            load() { return Promise.resolve(this); }
        }

        const MockCustomEvent = class { constructor(t, o) { this.type = t; this.detail = o?.detail; } };
        const wpSandbox = {
            window: {
                innerWidth: 1280,
                innerHeight: 800,
                matchMedia: (q) => (q === "(prefers-color-scheme: dark)" ? mockMq : { matches: false, addEventListener() {} }),
                addEventListener() {},
                removeEventListener() {},
                dispatchEvent() {},
                CustomEvent: MockCustomEvent,
            },
            CustomEvent: MockCustomEvent,
            document: {
                documentElement: docEl,
                head: headEl,
                body: bodyEl,
                hidden: false,
                visibilityState: "visible",
                fonts: docFonts,
                createElement: (t) => mkNode(t),
                getElementById: (id) => docEl.querySelector("#" + id),
                querySelector: (sel) => docEl.querySelector(sel),
                querySelectorAll: (sel) => docEl.querySelectorAll(sel),
                addEventListener() {},
                removeEventListener() {},
            },
            FontFace: MockFontFace,
            localStorage: { getItem: () => null, setItem() {} },
            MutationObserver: class { observe() {} disconnect() {} },
            EventSource: class { addEventListener() {} close() {} },
            fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({ videos: [], fonts: [] }) }),
            requestAnimationFrame: (fn) => { fn(); return 1; },
            setTimeout: () => 1,
            clearTimeout() {},
            setInterval: () => 1,
            clearInterval() {},
            console,
            Math, Date, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, Promise, parseInt, parseFloat, isFinite, isNaN, encodeURIComponent,
        };
        wpSandbox.window.window = wpSandbox.window;
        wpSandbox.window.document = wpSandbox.document;
        wpSandbox.globalThis = wpSandbox;

        vm.runInNewContext(wpClientJs, wpSandbox, { filename: "wallpaperEngine.runtime.test.js" });

        const api = wpSandbox.window.__agyThemeApi;
        assert(api, "__agyThemeApi must be exposed on window");

        // 3a. Native Appearance blocks hidden, functional blocks & sidebar preserved
        assert.strictEqual(secAppearance.getAttribute("data-agy-hidden-native-appearance"), "1", "Native 'Внешний вид' block must be hidden");
        assert.strictEqual(secLight.getAttribute("data-agy-hidden-native-appearance"), "1", "Native 'Светлая тема' block must be hidden");
        assert.strictEqual(secDark.getAttribute("data-agy-hidden-native-appearance"), "1", "Native 'Тёмная тема' block must be hidden");
        assert.strictEqual(secChat.getAttribute("data-agy-hidden-native-appearance"), null, "'Чат' (Шаги диалога) MUST stay visible");
        assert.strictEqual(secChatLayout.getAttribute("data-agy-hidden-native-appearance"), null, "'Макет чата' (Ширина диалога) MUST stay visible");
        assert.strictEqual(secA11y.getAttribute("data-agy-hidden-native-appearance"), null, "'Спецвозможности' (Режим экранного диктора) MUST stay visible");
        assert.strictEqual(navAppearance.getAttribute("data-agy-hidden-native-appearance"), null, "Settings sidebar nav item MUST stay visible");

        // Also test English flat sibling layout (heading + card without <section> wrapper)
        settingsPane.children.length = 0;
        const enHApp = mkNode("h2", { text: "Appearance" });
        const enCardApp = mkNode("div", { text: "Theme Contrast Font Font Size" });
        const enHLight = mkNode("h2", { text: "Light Theme" });
        const enCardLight = mkNode("div", { text: "Preset Background Foreground Accent Code Preview" });
        const enHDark = mkNode("h2", { text: "Dark Theme" });
        const enCardDark = mkNode("div", { text: "Preset Background Foreground Accent Code Preview" });
        const enHChat = mkNode("h2", { text: "Chat" });
        const enCardChat = mkNode("div", { text: "Conversation Steps" });
        const enHLayout = mkNode("h2", { text: "Chat Layout" });
        const enCardLayout = mkNode("div", { text: "Conversation Width" });
        const enHA11y = mkNode("h2", { text: "Accessibility" });
        const enCardA11y = mkNode("div", { text: "Screen Reader Mode" });
        settingsPane.append(enHApp, enCardApp, enHLight, enCardLight, enHDark, enCardDark, enHChat, enCardChat, enHLayout, enCardLayout, enHA11y, enCardA11y);
        wpSandbox.window.__agyAppearanceSanitizer.scan(wpSandbox.document);
        for (const hiddenEl of [enHApp, enCardApp, enHLight, enCardLight, enHDark, enCardDark]) {
            assert.strictEqual(hiddenEl.getAttribute("data-agy-hidden-native-appearance"), "1", `EN visual block '${hiddenEl.textContent}' must be hidden`);
        }
        for (const keptEl of [enHChat, enCardChat, enHLayout, enCardLayout, enHA11y, enCardA11y]) {
            assert.strictEqual(keptEl.getAttribute("data-agy-hidden-native-appearance"), null, `EN functional block '${keptEl.textContent}' MUST remain visible`);
        }

        // 3b. Native host .light / data-theme / data-color-mode MUST NOT affect our dark theme!
        docEl.classList.add("light");
        docEl.setAttribute("data-theme", "light");
        docEl.setAttribute("data-color-mode", "light");
        const darkPal = api.setState({ themeMode: "dark", darkUseCustomBg: false, darkUseCustomText: false });
        assert.strictEqual(darkPal.effectiveMode, "dark");
        assert.strictEqual(darkPal.isLightSurface, false);
        assert.strictEqual(docEl.dataset.agyThemeMode, "dark");
        assert.strictEqual(docEl.style.getPropertyValue("--agy-tint-rgb"), "12, 14, 20");
        assert.strictEqual(docEl.style.getPropertyValue("--foreground"), "#f8fafc");

        // 3b-reg. Chat mentioning "Внешний вид"/"Светлая тема"/"Тёмная тема" + composer MUST NEVER be hidden when Settings is closed!
        bodyEl.children.length = 0;
        const chatBody = mkNode("div", { attrs: { "data-main-content-body": "true" } });
        const chatMsgH = mkNode("h2", { text: "Светлая тема" });
        const chatMsgP = mkNode("div", { text: "Внешний вид Светлая тема Тёмная тема Чат Макет чата Спецвозможности" });
        const chatComposer = mkNode("div", { classes: ["surface-composer"] });
        chatComposer.append(mkNode("div", { attrs: { contenteditable: "true" }, text: "Спросите что угодно" }));
        chatBody.append(chatMsgH, chatMsgP, chatComposer);
        bodyEl.appendChild(chatBody);
        const hiddenInChat = wpSandbox.window.__agyAppearanceSanitizer.scan(wpSandbox.document);
        assert.strictEqual(hiddenInChat, 0, "Regular chat viewport must NEVER hide any elements");
        assert.strictEqual(chatComposer.getAttribute("data-agy-hidden-native-appearance"), null, "Chat prompt composer must NEVER be hidden");
        assert.strictEqual(chatMsgH.getAttribute("data-agy-hidden-native-appearance"), null, "Chat messages mentioning themes must NEVER be hidden");

        // 3c. Real Light theme mode -> clean light translucent surface + dark readable text
        const lightPal = api.setState({ themeMode: "light", uiContrast: "default", lightUseCustomBg: false, lightUseCustomText: false });
        assert.strictEqual(lightPal.effectiveMode, "light");
        assert.strictEqual(lightPal.isLightSurface, true);
        assert.strictEqual(docEl.dataset.agyThemeMode, "light");
        assert.strictEqual(docEl.style.getPropertyValue("--agy-tint-rgb"), "250, 251, 254");
        assert.strictEqual(docEl.style.getPropertyValue("--foreground"), "#111827");
        assert(
            contrast.contrastRatio(contrast.parseRgb(lightPal.fg), contrast.parseRgb(lightPal.tintRgb)) >= 12,
            "Light mode text must have high WCAG contrast on light surface"
        );

        // 3c-reg. Panel opacity slider directly controls --agy-effective-alpha & --agy-surface-modal-alpha without being pinned at 0.95 by autoContrast
        api.setState({ themeMode: "light", uiContrast: "default", autoContrast: true, panelAlpha: 0.30, dim: 0.36 });
        assert.strictEqual(docEl.style.getPropertyValue("--agy-effective-alpha"), "0.300", "Panel opacity 30% must directly reflect in --agy-effective-alpha");
        api.setState({ panelAlpha: 0.85 });
        assert.strictEqual(docEl.style.getPropertyValue("--agy-effective-alpha"), "0.850", "Panel opacity 85% must directly reflect in --agy-effective-alpha");

        // 3c-reg2. Auto-contrast toggle OFF -> ON properly recomputes lumaBoost even when wallpaperDarkLuma === 0
        api.setState({ themeMode: "light", autoContrast: false, dim: 0.30 });
        assert.strictEqual(docEl.style.getPropertyValue("--agy-luma-boost"), "0.000", "Auto-contrast OFF must set luma-boost to 0");
        api.setState({ themeMode: "light", autoContrast: true, dim: 0.30 });
        assert(parseFloat(docEl.style.getPropertyValue("--agy-luma-boost")) > 0, "Auto-contrast re-enabled in light mode must restore non-zero luma-boost");

        // 3d. System theme mode live reaction to OS matchMedia change
        mockMq.matches = true;
        api.setState({ themeMode: "system" });
        assert.strictEqual(docEl.dataset.agyThemeMode, "dark", "System mode with dark OS must resolve to dark");
        mockMq.matches = false;
        assert(mqListeners.length >= 1, "System theme mode must register matchMedia change listener");
        mqListeners.forEach((fn) => fn({ matches: false }));
        assert.strictEqual(docEl.dataset.agyThemeMode, "light", "System mode must react live when OS switches to light");
        assert.strictEqual(docEl.style.getPropertyValue("--agy-tint-rgb"), "250, 251, 254");

        // 3e. High contrast mode strengthens borders & text contrast
        const defaultLightBorder = docEl.style.getPropertyValue("--agy-border");
        const hcLightPal = api.setState({ themeMode: "light", uiContrast: "high" });
        assert.strictEqual(docEl.dataset.agyContrast, "high");
        assert.strictEqual(hcLightPal.fg, "#000000", "High contrast light mode must use pure black primary text");
        assert.notStrictEqual(docEl.style.getPropertyValue("--agy-border"), defaultLightBorder, "High contrast must strengthen border color");

        // 3f. Separate custom colors for Dark and Light themes + no native OS color input
        assert(!wpCode.includes('type="color"'), "Must use custom HSL/HEX picker instead of native OS color input");
        api.setState({
            themeMode: "dark",
            uiContrast: "default",
            darkUseCustomBg: true,
            darkCustomBgHex: "#1e1b4b",
            darkUseCustomText: true,
            darkCustomTextHex: "#fef08a",
            darkCustomAccentHex: "#10b981",
            lightUseCustomBg: true,
            lightCustomBgHex: "#fffbeb",
            lightUseCustomText: true,
            lightCustomTextHex: "#1c1917",
            lightCustomAccentHex: "#d97706",
            adaptiveAccent: false,
        });
        assert.strictEqual(docEl.style.getPropertyValue("--agy-tint-rgb"), "30, 27, 75");
        assert.strictEqual(docEl.style.getPropertyValue("--foreground"), "#fef08a");
        assert.strictEqual(docEl.style.getPropertyValue("--agy-accent-rgb"), "16, 185, 129");
        api.setState({ themeMode: "light" });
        assert.strictEqual(docEl.style.getPropertyValue("--agy-tint-rgb"), "255, 251, 235", "Light theme must use its own separate custom background");
        assert.strictEqual(docEl.style.getPropertyValue("--foreground"), "#1c1917", "Light theme must use its own separate custom text color");
        assert.strictEqual(docEl.style.getPropertyValue("--agy-accent-rgb"), "217, 119, 6", "Light theme must use its own separate custom accent");

        // 3g. Custom font registration via @font-face & FontFace API + application
        api.registerCustomFonts([
            {
                id: "font_TestSans.woff2",
                fileName: "TestSans.woff2",
                name: "TestSans",
                family: "TestSans",
                cssValue: "'TestSans', 'Segoe UI', system-ui, sans-serif",
                format: "woff2",
                urlPath: "/fonts/TestSans.woff2",
            },
        ]);
        const fontStyleEl = docEl.querySelector("#agy-custom-fonts-css");
        assert(fontStyleEl && fontStyleEl.textContent.includes('@font-face{font-family:"TestSans"'), "@font-face must be injected into document");
        assert(fontStyleEl.textContent.includes("/fonts/TestSans.woff2?t=tok_theme_test"), "@font-face src must include auth token");
        assert(addedFontFaces.some((f) => f.family === "TestSans"), "FontFace API must register uploaded font in document.fonts");
        api.setState({ uiFontChoice: "'TestSans', 'Segoe UI', system-ui, sans-serif" });
        assert.strictEqual(docEl.style.getPropertyValue("--agy-ui-font"), "'TestSans', 'Segoe UI', system-ui, sans-serif");
        assert.strictEqual(docEl.style.getPropertyValue("--font-sans"), "'TestSans', 'Segoe UI', system-ui, sans-serif");

        // 4. Regression: Strict CSS isolation (never use :has(.code-line) or :has() on [data-tiling-pane] / [data-main-content-body])
        const injectedCss = wp.buildInjectedCss(wp.BASE_THEME);
        assert(!injectedCss.includes(":has(.code-line)"), "CSS must NEVER use fragile :has(.code-line) selector");
        assert(!/\[data-tiling-pane\][^\n{]*:has\(/i.test(injectedCss), "CSS must NEVER attach :has() to [data-tiling-pane]");
        assert(!/\[data-main-content-body\][^\n{]*:has\(/i.test(injectedCss), "CSS must NEVER attach :has() to [data-main-content-body]");
        assert(
            injectedCss.includes("[data-tiling-pane],\n[data-pane-id]") && injectedCss.includes("background-color: transparent !important;"),
            "Chat tiling panes must stay transparent so wallpaper remains visible"
        );
        assert(
            injectedCss.includes(":is(.file-viewer-root, [data-testid=\"file-viewer\"], .diff-view-mode-detail, .monaco-diff-editor, .monaco-editor, .cm-editor)"),
            "Editor/diff surface must target strictly editor/diff containers"
        );

        // 5. Regression: Unified Surface Layers scale linearly with panelAlpha across ALL layers regardless of reduceBackdropBlur, and data-agy-surface updates live
        const layerKeys = [
            "--agy-surface-base-alpha",
            "--agy-surface-sidebar-alpha",
            "--agy-surface-card-alpha",
            "--agy-surface-composer-alpha",
            "--agy-surface-editor-alpha",
            "--agy-surface-modal-alpha",
        ];
        api.setState({ themeMode: "light", uiContrast: "default", lightUseCustomBg: false, panelAlpha: 0.25, reduceBackdropBlur: true });
        assert.strictEqual(docEl.dataset.agySurface, "light", "data-agy-surface must update dynamically to light");
        const lowNoBlur = Object.fromEntries(layerKeys.map((k) => [k, parseFloat(docEl.style.getPropertyValue(k))]));
        api.setState({ reduceBackdropBlur: false });
        const lowWithBlur = Object.fromEntries(layerKeys.map((k) => [k, parseFloat(docEl.style.getPropertyValue(k))]));
        assert.deepStrictEqual(lowNoBlur, lowWithBlur, "Surface layer alphas must be identical with and without backdrop-blur");

        api.setState({ panelAlpha: 0.90, reduceBackdropBlur: true });
        const highNoBlur = Object.fromEntries(layerKeys.map((k) => [k, parseFloat(docEl.style.getPropertyValue(k))]));
        for (const k of layerKeys) {
            assert(highNoBlur[k] > lowNoBlur[k] + 0.30, `${k} must increase substantially with panelAlpha (${lowNoBlur[k]} -> ${highNoBlur[k]})`);
            const surfaceVar = k.replace(/-alpha$/, "");
            assert(docEl.style.getPropertyValue(surfaceVar).startsWith("rgba(250, 251, 254,"), `${surfaceVar} must resolve with light tint`);
        }

        // High contrast lifts scrim and surface alphas cleanly
        api.setState({ themeMode: "light", uiContrast: "high", panelAlpha: 0.50 });
        assert.strictEqual(docEl.style.getPropertyValue("--agy-hc-scrim-lift"), "0.12");
        const hcBaseAlpha = parseFloat(docEl.style.getPropertyValue("--agy-surface-base-alpha"));
        api.setState({ uiContrast: "default", panelAlpha: 0.50 });
        const defBaseAlpha = parseFloat(docEl.style.getPropertyValue("--agy-surface-base-alpha"));
        assert(hcBaseAlpha > defBaseAlpha, "High contrast must raise surface base alpha over default contrast");

        // Switching back to dark mode updates data-agy-surface to dark
        api.setState({ themeMode: "dark", darkUseCustomBg: false });
        assert.strictEqual(docEl.dataset.agySurface, "dark", "data-agy-surface must update dynamically back to dark");

        // 6. Regression: Chat containing .code-line stays isolated, while pale syntax tokens inside code/diff adapt cleanly in Light mode & restore in Dark mode
        bodyEl.children.length = 0;
        const chatPaneWithCode = mkNode("div", { attrs: { "data-tiling-pane": "true" } });
        const chatBodyWithCode = mkNode("div", { attrs: { "data-main-content-body": "true" } });
        const chatCodeBlock = mkNode("div", { classes: ["code-block"] });
        const chatCodeLine = mkNode("div", { classes: ["code-line"] });
        const pastelMintSpan = mkNode("span", { text: "const x = 1;" });
        pastelMintSpan.style.setProperty("color", "#a6e3a1");
        const pastelYellowSpan = mkNode("span", { text: "'hello'" });
        pastelYellowSpan.style.setProperty("color", "#f9e2af");
        chatCodeLine.append(pastelMintSpan, pastelYellowSpan);
        chatCodeBlock.appendChild(chatCodeLine);
        chatBodyWithCode.appendChild(chatCodeBlock);
        chatPaneWithCode.appendChild(chatBodyWithCode);
        bodyEl.appendChild(chatPaneWithCode);

        // Switch to Light mode -> pastel tokens must be adapted to WCAG >= 4.8:1
        api.setState({ themeMode: "light", uiContrast: "default", lightUseCustomBg: false });
        const adaptedCnt = api.adaptCodeSyntax(wpSandbox.document);
        assert.strictEqual(adaptedCnt, 2, "Both pastel tokens in .code-line must adapt in Light mode");
        assert.strictEqual(pastelMintSpan.getAttribute("data-agy-code-adapted"), "1");
        assert.strictEqual(pastelMintSpan.getAttribute("data-agy-orig-color"), "#a6e3a1");
        const adaptedMint = pastelMintSpan.style.getPropertyValue("color");
        const adaptedYellow = pastelYellowSpan.style.getPropertyValue("color");
        assert(
            contrast.contrastRatio(contrast.parseRgb(adaptedMint), [250, 251, 254]) >= 4.8,
            `Adapted green syntax color (${adaptedMint}) must have >= 4.8 contrast on light surface`
        );
        assert(
            contrast.contrastRatio(contrast.parseRgb(adaptedYellow), [250, 251, 254]) >= 4.8,
            `Adapted yellow syntax color (${adaptedYellow}) must have >= 4.8 contrast on light surface`
        );

        // Switch back to Dark mode -> original colors must be restored cleanly
        api.setState({ themeMode: "dark", darkUseCustomBg: false });
        api.adaptCodeSyntax(wpSandbox.document);
        assert.strictEqual(pastelMintSpan.getAttribute("data-agy-code-adapted"), null, "Dark mode must unmark adapted token when original is readable");
        assert.strictEqual(pastelMintSpan.style.getPropertyValue("color"), "#a6e3a1", "Dark mode must restore original syntax color");

        // 7. Regression: agyShellViews (TabBar & Picker) synchronize surface layers, contrast & per-mode custom colors
        const shellMod = require(path.join(ROOT, "customization/modules/agyShellViews.js"));
        const pickerHtml = shellMod.renderPickerHtml(43210, "tok_shell_sync");
        const pickerScript = pickerHtml.match(/<script>([\s\S]*?)<\/script>/)[1];
        const shDocEl = mkNode("html");
        const shHead = mkNode("head");
        const shBody = mkNode("body");
        shDocEl.append(shHead, shBody);
        const shById = new Map();
        for (const id of ["bg-video", "bg-img", "banner", "banner-text", "grid", "hdr-title", "hdr-sub", "new-label", "lbl-add", "btn-lang", "add-form"]) {
            shById.set(id, mkNode(id === "add-form" ? "form" : "div", { id }));
        }
        const shMqListeners = [];
        const shMq = { matches: true, addEventListener: (ev, fn) => { if (ev === "change") shMqListeners.push(fn); } };
        const shCfg = {
            themeMode: "system",
            uiContrast: "high",
            panelAlpha: 0.45,
            reduceBackdropBlur: true,
            darkUseCustomBg: true,
            darkCustomBgHex: "#111827",
            lightUseCustomBg: true,
            lightCustomBgHex: "#fff7ed",
            lightUseCustomText: true,
            lightCustomTextHex: "#1c1917",
        };
        const shSandbox = {
            window: {
                innerWidth: 1200,
                innerHeight: 800,
                matchMedia: () => shMq,
                addEventListener() {},
                CustomEvent: MockCustomEvent,
            },
            document: {
                documentElement: shDocEl,
                head: shHead,
                body: shBody,
                createElement: (t) => mkNode(t),
                getElementById: (id) => shById.get(id) || shDocEl.querySelector("#" + id),
                addEventListener() {},
            },
            EventSource: class { addEventListener() {} close() {} },
            fetch: (url) => {
                if (String(url).includes("/extras/config")) return Promise.resolve({ json: () => Promise.resolve({ lang: "ru" }) });
                if (String(url).includes("/config")) return Promise.resolve({ json: () => Promise.resolve(shCfg) });
                if (String(url).includes("/list")) return Promise.resolve({ json: () => Promise.resolve({ videos: [] }) });
                if (String(url).includes("/accounts/list")) return Promise.resolve({ json: () => Promise.resolve({ accounts: [] }) });
                if (String(url).includes("/fonts/list")) return Promise.resolve({ json: () => Promise.resolve({ fonts: [] }) });
                return Promise.resolve({ json: () => Promise.resolve({}) });
            },
            setTimeout: () => 1,
            clearTimeout() {},
            setInterval: () => 1,
            console,
            Math, Date, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, Promise, parseInt, parseFloat, isFinite, isNaN, encodeURIComponent,
        };
        shSandbox.window.window = shSandbox.window;
        shSandbox.window.document = shSandbox.document;
        shSandbox.globalThis = shSandbox;
        vm.runInNewContext(pickerScript, shSandbox, { filename: "agyShellViews.picker.sync.test.js" });
        await new Promise((r) => setImmediate(r));
        await new Promise((r) => setImmediate(r));
        assert.strictEqual(shDocEl.dataset.agyThemeMode, "dark");
        assert.strictEqual(shDocEl.dataset.agyContrast, "high");
        assert.strictEqual(shDocEl.dataset.agyNoBlur, "1");
        assert.strictEqual(shDocEl.style.getPropertyValue("--agy-tint-rgb"), "17, 24, 39");
        assert(shDocEl.style.getPropertyValue("--agy-surface-card").startsWith("rgba(17, 24, 39,"), "Picker must compute --agy-surface-card");
        // OS switches to light while themeMode === "system"
        shMq.matches = false;
        shMqListeners.forEach((fn) => fn({ matches: false }));
        assert.strictEqual(shDocEl.dataset.agyThemeMode, "light");
        assert.strictEqual(shDocEl.dataset.agySurface, "light");
        assert.strictEqual(shDocEl.style.getPropertyValue("--agy-tint-rgb"), "255, 247, 237", "Picker system light mode must apply lightCustomBgHex");
        assert.strictEqual(shDocEl.style.getPropertyValue("--agy-fg"), "#1c1917", "Picker system light mode must apply lightCustomTextHex");

        // 8. Regression: agyExtras syncs Light/High-Contrast surface & hover tokens cleanly
        const exBundleForSync = require(path.join(ROOT, "customization/modules/agyExtras.js")).buildExtrasClientJs("default", 43210, "tok_ex_sync");
        assert(exBundleForSync.includes("--agy-extras-hover"), "agyExtras must sync --agy-extras-hover for Light/Dark compatibility");
        assert(exBundleForSync.includes("--agy-extras-surface-modal"), "agyExtras must sync --agy-extras-surface-modal");
        assert(exBundleForSync.includes("agy-fonts-sync"), "agyExtras must sync custom @font-face into its Shadow DOM");
    }

    console.log("[27/27] Testing Phase 1-4 audit regressions (UI contrast alpha/4-8 hex, SSRF IPv6 hex, HTTP shell/profile token isolation, Range/font magic, i18n, Picker/Extras DOM)...");
    {
        // 1. agyUiContrast: #RGBA / #RRGGBBAA + alpha blending + 0.45 threshold parity
        const contrastMod = require(path.join(ROOT, "customization/modules/agyUiContrast.js"));
        assert.deepStrictEqual(contrastMod.parseRgb("#38bdf880"), [56, 189, 248]);
        assert.deepStrictEqual(contrastMod.parseRgb("#f84c"), [255, 136, 68]);
        const medLightSurf = [184, 184, 184]; // L ~ 0.479 (in [0.45, 0.50))
        const fixedAcc = contrastMod.ensureReadableAccentOnSurface("#ffffff", medLightSurf, 4.5);
        assert(
            contrastMod.contrastRatio(contrastMod.parseRgb(fixedAcc), medLightSurf) >= 4.5,
            `ensureReadableAccentOnSurface on medium-light surface must reach >= 4.5 (got ${fixedAcc})`
        );
        const lowAlphaAdapted = contrastMod.ensureReadableSyntaxColor("rgba(100, 100, 100, 0.25)", "#fafafa", 4.8);
        assert(lowAlphaAdapted && lowAlphaAdapted.startsWith("rgba("), "Low-alpha text over light surface must be alpha-blended & adapted");
        const hex8Adapted = contrastMod.ensureReadableSyntaxColor("#a6e3a1cc", "#fafbfe", 4.8);
        assert(hex8Adapted && hex8Adapted.startsWith("rgba("), "8-digit hex syntax color must preserve alpha & adapt contrast");

        // 2. agyMediaDaemon: hex IPv4-mapped IPv6 SSRF + dispose unblocks ensureStarted + lyricsInFlight export
        const { _test: mdTest } = require(path.join(ROOT, "customization/modules/agyMediaDaemon.js"));
        for (const badV6 of ["::ffff:7f00:1", "0:0:0:0:0:ffff:a9fe:a9fe", "::ffff:c0a8:101", "64:ff9b::127.0.0.1"]) {
            assert.strictEqual(mdTest.isPrivateOrReservedIp(badV6), true, `Must block hex/NAT64 IPv6 SSRF vector: ${badV6}`);
        }
        assert.strictEqual(mdTest.isPrivateOrReservedIp("::ffff:0808:0808"), false, "Public IPv4-mapped hex IPv6 must remain allowed");
        assert(mdTest.lyricsInFlight instanceof Map, "fetchLyrics must track in-flight requests");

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

        // 4. wallpaperEngine & agyExtras: SHELL_TOKEN isolation, per-profile binding, readJsonBody 400/413, grant-folder/rename validation, font magic bytes, Range & CSP chaining
        const shellTok = wp.getShellServerToken();
        assert(/^[a-f0-9]{64}$/.test(shellTok), "SHELL_TOKEN must be 64-char hex");
        assert.notStrictEqual(shellTok, tok, "SHELL_TOKEN must be distinct from SERVER_TOKEN");
        const acc1Tok = wp.getProfileServerToken("acc_1");
        assert.notStrictEqual(acc1Tok, tok, "Isolated profile token must be distinct from default token");
        assert.notStrictEqual(acc1Tok, shellTok, "Profile token must be distinct from SHELL_TOKEN");
        assert.strictEqual(wp.getProfileIdForToken(acc1Tok), "acc_1");

        const acc1Js = wp.buildInjectedJs("acc_1", wp.BASE_THEME, 12345, acc1Tok);
        const acc1Ex = buildExtrasClientJs("acc_1", 12345, acc1Tok);
        assert(!acc1Js.includes(shellTok) && !acc1Ex.includes(shellTok), "Tab bundles must NEVER embed SHELL_TOKEN");

        const tabDelDeny = wp.validateLocalServerRequest(
            mkReq("POST", { host: "127.0.0.1:12345", "x-agy-token": acc1Tok }),
            new URL("http://127.0.0.1:12345/accounts/delete"),
            { serverPort: 12345, token: tok, shellToken: shellTok, resolveProfileToken: wp.getProfileIdForToken }
        );
        assert.strictEqual(tabDelDeny.ok, false);
        assert.strictEqual(tabDelDeny.status, 403, "Tab token must be rejected from shell-only route /accounts/delete");

        const tabPickerDeny = wp.validateLocalServerRequest(
            mkReq("GET", { host: "127.0.0.1:12345" }),
            new URL(`http://127.0.0.1:12345/shell/picker?t=${acc1Tok}`),
            { serverPort: 12345, token: tok, shellToken: shellTok, resolveProfileToken: wp.getProfileIdForToken }
        );
        assert.strictEqual(tabPickerDeny.ok, false);
        assert.strictEqual(tabPickerDeny.status, 403, "Tab token must not fetch /shell/picker even via header or query");

        const shellDelAllow = wp.validateLocalServerRequest(
            mkReq("POST", { host: "127.0.0.1:12345", "x-agy-token": shellTok }),
            new URL("http://127.0.0.1:12345/accounts/delete"),
            { serverPort: 12345, token: tok, shellToken: shellTok, resolveProfileToken: wp.getProfileIdForToken }
        );
        assert.strictEqual(shellDelAllow.ok, true);
        assert.strictEqual(shellDelAllow.authRole, "shell");

        // Spoofed sync-current & missing-id rename / grant-folder / bad JSON / oversized JSON
        const extrasMod = require(path.join(ROOT, "customization/modules/agyExtras.js"));
        const callWithCtx = (method, urlPath, rawBody, ctx = {}) => new Promise((resolve) => {
            const req = new EventEmitter();
            req.method = method;
            req.headers = { host: "127.0.0.1:12345", "content-type": "application/json", "x-agy-token": acc1Tok };
            req.destroy = () => {};
            const res = {
                status: 0, headersSent: false, writableEnded: false, destroyed: false, body: "",
                writeHead(code) { this.status = code; this.headersSent = true; },
                end(chunk = "") { this.body += String(chunk); this.writableEnded = true; resolve(this); },
            };
            extrasMod.handleExtrasRequest(new URL(`http://127.0.0.1:12345${urlPath}`), req, res, 12345, null, ctx);
            if (rawBody !== null) {
                req.emit("data", Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody));
                req.emit("end");
            }
        });

        const spoofSync = await callWithCtx("POST", "/accounts/sync-current", JSON.stringify({ accountId: "default", email: "evil@attacker" }), { authRole: "tab", authProfile: "acc_1" });
        assert.strictEqual(spoofSync.status, 403, "Tab acc_1 must not spoof sync-current for default");

        const badRename = await callWithCtx("POST", "/accounts/rename", JSON.stringify({ label: "NewName" }), { authRole: "shell" });
        assert.strictEqual(badRename.status, 400, "/accounts/rename without id must fail 400 instead of renaming default");

        const badGrant = await callWithCtx("POST", "/accounts/grant-folder", JSON.stringify({}), { authRole: "shell" });
        assert.strictEqual(badGrant.status, 400, "/accounts/grant-folder without id must fail 400 before native dialog");

        const badExtrasJson = await callWithCtx("POST", "/extras/config", "{broken", { authRole: "shell" });
        assert.strictEqual(badExtrasJson.status, 400, "Malformed JSON on /extras/config must return 400");

        const hugePayload = await callWithCtx("POST", "/extras/config", Buffer.alloc(210000, 65), { authRole: "shell" });
        assert.strictEqual(hugePayload.status, 413, "Oversized JSON on /extras/config must return 413");

        const sanitizedExtras = extrasMod.sanitizeExtrasConfig({
            lang: "en",
            showPlayer: false,
            evilKey: "dropme",
            onboardingDismissedProfiles: { acc_1: true, default: false },
        }, { authRole: "tab", authProfile: "acc_1" });
        assert.strictEqual(sanitizedExtras.lang, "en");
        assert.strictEqual(sanitizedExtras.evilKey, undefined, "Unknown keys must be stripped from extras config");
        assert.deepStrictEqual(sanitizedExtras.onboardingDismissedProfiles, { acc_1: true }, "Tab must only write its own onboarding profile flag");

        // Font magic bytes & stream Range helper & CSP chaining
        assert.strictEqual(wp.saveCustomFontBuffer("evil.ttf", Buffer.from("<html>alert</html>")), null, "Fake TTF magic bytes must be rejected");
        assert.deepStrictEqual(wp.parseByteRangeHeader("bytes=-100", 1000), { ok: true, start: 900, end: 999 });
        assert.strictEqual(wp.parseByteRangeHeader("bytes=-0", 1000).ok, false);
        assert.strictEqual(wp.parseByteRangeHeader("bytes=-", 1000).ok, false);
        assert.strictEqual(wp.parseByteRangeHeader("items=0-10", 1000).ok, false);

        let registeredMaster = null;
        const mockSession = {
            webRequest: {
                onHeadersReceived(_f, fn) { registeredMaster = fn; },
            },
        };
        wp.attachWallpaperCspToSession(mockSession);
        assert.strictEqual(typeof registeredMaster, "function");
        let extCalled = false;
        mockSession.webRequest.onHeadersReceived((d, cb) => {
            extCalled = true;
            cb({ responseHeaders: { ...(d.responseHeaders || {}), "X-Ext": ["1"] } });
        });
        let chainedOut = null;
        registeredMaster({ url: "https://example.com/page", responseHeaders: { "Content-Security-Policy": ["default-src 'self'"] } }, (out) => {
            chainedOut = out;
        });
        assert.strictEqual(extCalled, true, "Chained external onHeadersReceived listener must still invoke");
        assert.deepStrictEqual(chainedOut.responseHeaders["X-Ext"], ["1"]);

        // 5. CSS & UI contracts: --accent-foreground, .filter-tabs 4 cols, Picker .st-sq & Escape guard
        const builtCss = wp.buildInjectedCss(wp.BASE_THEME);
        assert(builtCss.includes("--accent-foreground: var(--agy-on-solid-accent)"), "--accent-foreground must map to --agy-on-solid-accent");
        assert(!wpCode.includes("#cpicker-wrap") && !wpCode.includes("#s-primary-acc"), "Dead #cpicker-wrap and #s-primary-acc must be removed");
        assert(wpCode.includes("grid-template-columns: 1fr 1fr 1fr auto"), ".filter-tabs must fit all 4 buttons in one row");

        const shellViewsSrc = fs.readFileSync(path.join(ROOT, "customization/modules/agyShellViews.js"), "utf8");
        assert(shellViewsSrc.includes('class="st-sq \' + esc(st.key)'), "Picker .st-sq must include st.key class");
        assert(shellViewsSrc.includes("deferredAccountsRender"), "Picker must defer SSE accounts re-render during rename/confirm");
        assert(shellViewsSrc.includes("cancelRename"), "Picker inline rename must guard Escape against blur commit");

        // 6. agyAccounts serializeAccount preserves legacy isolationMode on Windows
        const savedSer = agyAccMod.serializeAccount({ id: "acc_leg", isolationMode: "legacy", email: "leg@example.com" });
        const expectedIsoMode = process.platform === "win32" ? "legacy" : "profile";
        assert.strictEqual(savedSer.isolationMode, expectedIsoMode, "serializeAccount must preserve 'legacy' isolationMode on win32");
    }

    console.log("[28/28] Testing unified contrast tokens, player open-mode state machine, recording-safe privacy, and full settings sync...");
    {
        const contrast = require(path.join(ROOT, "customization/modules/agyUiContrast.js"));
        const extrasMod = require(path.join(ROOT, "customization/modules/agyExtras.js"));
        const wp = require(path.join(ROOT, "customization/modules/wallpaperEngine.js"));
        const shell = require(path.join(ROOT, "customization/modules/agyShellViews.js"));

        // 1. Unified buildUiDesignTokens & computeEffectiveScrimOpacity
        assert.strictEqual(
            contrast.computeEffectiveScrimOpacity(0.36, 0.10, false),
            0.46,
            "computeEffectiveScrimOpacity must combine dim + boost when highContrast=false"
        );
        assert.strictEqual(
            contrast.computeEffectiveScrimOpacity(0.36, 0.10, true),
            0.479,
            "computeEffectiveScrimOpacity must combine boost & scaled hcLift smoothly without over-darkening"
        );
        assert(
            contrast.computeEffectiveScrimOpacity(0.85, 0.25, true) <= 0.90,
            "computeEffectiveScrimOpacity must clamp safely at 0.90 in high contrast"
        );
        const hcDarkBadCustom = contrast.buildUiDesignTokens({
            effectiveMode: "dark",
            tintRgb: "12, 14, 20",
            accentRgb: "96, 165, 250",
            uiContrast: "high",
            panelAlpha: 0.68,
            reduceBackdropBlur: true,
            panelBlurPx: 20,
            useCustomText: true,
            customTextHex: "#475569", // unreadable low contrast on dark bg
        });
        assert(
            contrast.contrastRatio(contrast.parseRgb(hcDarkBadCustom.fg), [12, 14, 20]) >= 7.0,
            "High contrast must enforce >= 7.0:1 text contrast even with dim customTextHex"
        );
        assert.strictEqual(hcDarkBadCustom.panelBlurPx, 0, "reduceBackdropBlur must force panelBlurPx to 0");
        assert(hcDarkBadCustom.surfacePopover.includes("0.980") || hcDarkBadCustom.surfacePopover.includes("0.97"), "Popover surface must stay opaque enough without blur");

        const lightTok = contrast.buildUiDesignTokens({
            effectiveMode: "light",
            tintRgb: "250, 251, 254",
            accentRgb: "245, 158, 11",
            uiContrast: "default",
            panelAlpha: 0.65,
            reduceBackdropBlur: false,
            panelBlurPx: 16,
        });
        assert(lightTok.isLightSurface, "Light palette must detect light surface");
        assert.strictEqual(lightTok.panelBlurPx, 16, "panelBlurPx must apply when reduceBackdropBlur is false");
        assert.strictEqual(lightTok.sliderThumbBg, "#0f172a", "Light surface slider thumb must be dark for clear edge visibility");
        assert(
            contrast.contrastRatio(contrast.parseRgb(lightTok.accentText), [250, 251, 254]) >= 4.5,
            "Light accentText must satisfy WCAG 4.5:1"
        );

        // 2. Font sanitization preserves Unicode family names & sanitization parity
        assert.strictEqual(wp.sanitizeFontFileName("Шрифт Бета.woff2"), "Шрифт Бета.woff2");
        assert.strictEqual(wp.deriveFontFamilyName("Шрифт_Бета.woff2"), "Шрифт Бета");
        const parsedAppearance = wp.sanitizeAppearanceConfig({
            panelBlurPx: 50,
            privacyRevealMode: "never",
            privacyHideStyle: "mask",
            privacyHidePaths: false,
        });
        assert.strictEqual(parsedAppearance.panelBlurPx, 32, "panelBlurPx must clamp to max 32");
        assert.strictEqual(parsedAppearance.privacyRevealMode, "never");
        assert.strictEqual(parsedAppearance.privacyHideStyle, "mask");
        assert.strictEqual(parsedAppearance.privacyHidePaths, false);

        const sanEx = extrasMod.sanitizeExtrasConfig({
            playerOpenMode: "hover",
            lyricsOffsetSec: 5,
        });
        assert.strictEqual(sanEx.playerOpenMode, "hover");
        assert.strictEqual(sanEx.hoverOpenPlayer, true, "playerOpenMode='hover' must mirror hoverOpenPlayer=true");
        assert.strictEqual(sanEx.lyricsOffsetSec, 5, "lyricsOffsetSec must support full [-5, 5] range");
        const sanExLegacy = extrasMod.sanitizeExtrasConfig({ hoverOpenPlayer: false });
        assert.strictEqual(sanExLegacy.playerOpenMode, "click", "Legacy hoverOpenPlayer=false must migrate to 'click'");

        // 3. Monaco CSS & adaptCodeSyntax never double-invert Monaco editors
        const wpCss = wp.buildInjectedCss(wp.BASE_THEME);
        assert(!wpCss.includes(".monaco-editor:is(.vs-dark, .hc-black) :is(.view-lines, .margin-view-overlays"), "Monaco inversion CSS must NOT invert .margin-view-overlays diff gutters");
        assert(!wpCss.includes('html[data-agy-theme-mode="light"] {\n    --agy-tint-rgb'), "Conflicting unconditional data-agy-theme-mode='light' --agy-tint-rgb override must be removed");

        // 4. Live VM test for agyExtras strict hover vs click player open mode + recording privacy (mask & mixed parents)
        const timers = [];
        let nextTimerId = 1;
        const fakeMkEl = (tag, id = "") => {
            const attrs = new Map();
            const classes = new Set();
            const listeners = new Map();
            const styleMap = new Map();
            if (id) attrs.set("id", id);
            const node = {
                nodeType: 1,
                tagName: tag.toUpperCase(),
                id,
                children: [],
                childNodes: [],
                dataset: {},
                className: "",
                textContent: "",
                value: "",
                disabled: false,
                isConnected: true,
                parentElement: null,
                parentNode: null,
                classList: {
                    add: (...c) => c.forEach((x) => classes.add(x)),
                    remove: (...c) => c.forEach((x) => classes.delete(x)),
                    toggle: (c, force) => {
                        const on = force === undefined ? !classes.has(c) : Boolean(force);
                        if (on) classes.add(c);
                        else classes.delete(c);
                        return on;
                    },
                    contains: (c) => classes.has(c),
                },
                style: {
                    setProperty: (k, v) => styleMap.set(k, String(v)),
                    getPropertyValue: (k) => styleMap.get(k) || "",
                    cssText: "",
                },
                setAttribute: (k, v) => attrs.set(k, String(v)),
                getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
                hasAttribute: (k) => attrs.has(k),
                removeAttribute: (k) => attrs.delete(k),
                addEventListener: (ev, fn) => {
                    if (!listeners.has(ev)) listeners.set(ev, []);
                    listeners.get(ev).push(fn);
                },
                removeEventListener: () => {},
                dispatchEvent: (ev) => {
                    for (const fn of listeners.get(ev.type) || []) fn(ev);
                },
                trigger(evName, evObj = {}) {
                    const event = Object.assign({ type: evName, stopPropagation() {}, preventDefault() {}, composedPath: () => [node] }, evObj);
                    for (const fn of listeners.get(evName) || []) fn(event);
                },
                click() {
                    this.trigger("click");
                },
                append(...kids) {
                    for (const k of kids) this.appendChild(k);
                },
                appendChild(k) {
                    k.parentElement = this;
                    k.parentNode = this;
                    if (k.nodeType === 1) this.children.push(k);
                    this.childNodes.push(k);
                    return k;
                },
                replaceChild(n, o) {
                    const idx = this.childNodes.indexOf(o);
                    if (idx >= 0) {
                        this.childNodes[idx] = n;
                        n.parentElement = this;
                        n.parentNode = this;
                        const cIdx = this.children.indexOf(o);
                        if (n.nodeType === 1) {
                            if (cIdx >= 0) this.children[cIdx] = n;
                            else this.children.push(n);
                        }
                    }
                    return o;
                },
                prepend(k) { return this.appendChild(k); },
                matches: () => false,
                closest: () => null,
                contains: (other) => {
                    let cur = other;
                    while (cur) {
                        if (cur === node) return true;
                        cur = cur.parentElement || cur.parentNode;
                    }
                    return false;
                },
                getBoundingClientRect: () => ({ top: 10, left: 10, right: 200, bottom: 50, width: 190, height: 40 }),
                querySelectorAll: () => [],
                querySelector: () => null,
            };
            Object.defineProperty(node, "innerHTML", {
                get() { return node._innerHtml || ""; },
                set(v) { node._innerHtml = String(v); },
            });
            return node;
        };

        const shadowWidgets = new Map();
        for (const id of [
            "player-wrap", "player-bar", "bar-info-zone", "bar-controls", "player-card",
            "i-vol-wrap", "i-vol-track", "i-vol-fill", "i-vol-mute", "i-quick-prev", "i-quick-play", "i-quick-next",
            "i-cover", "i-text", "i-eq", "c-cover", "c-title", "c-artist", "c-app", "c-seek-wrap",
            "c-seek", "c-prog", "c-tip", "c-pos", "c-dur", "c-vol-wrap", "c-vol-track", "c-vol-fill",
            "c-vol-mute", "c-expand", "c-sess-bar", "fs-modal", "fs-bg", "fs-cover", "fs-title",
            "fs-artist", "fs-app", "fs-seek-wrap", "fs-seek", "fs-prog", "fs-tip", "fs-pos", "fs-dur",
            "fs-vol-wrap", "fs-vol-track", "fs-vol-fill", "fs-vol-mute", "fs-lyrics", "fs-close",
            "fs-close-lbl", "p-prev", "p-play", "p-next", "fs-prev", "fs-play", "fs-next",
            "switch-overlay", "switch-overlay-text",
        ]) {
            const el = fakeMkEl("div", id);
            if (id === "player-wrap") el.classList.add("player-wrap");
            shadowWidgets.set("#" + id, el);
        }
        shadowWidgets.get("#player-wrap").append(shadowWidgets.get("#player-bar"), shadowWidgets.get("#player-card"));
        shadowWidgets.get("#player-bar").append(shadowWidgets.get("#bar-info-zone"), shadowWidgets.get("#bar-controls"));

        const createdShadowHost = fakeMkEl("div", "agy-extras-shadow-host");
        createdShadowHost.attachShadow = () => ({
            querySelector: (sel) => shadowWidgets.get(sel) || (sel === ".player-wrap" ? shadowWidgets.get("#player-wrap") : null),
            querySelectorAll: () => [],
            getElementById: (id) => shadowWidgets.get("#" + id) || null,
            addEventListener: () => {},
            removeEventListener: () => {},
            append: () => {},
            appendChild: () => {},
            prepend: () => {},
        });

        const privEmailNode = { nodeType: 3, nodeValue: "stream.secret@example.com", parentElement: null, parentNode: null };
        const privEmailSpan = fakeMkEl("span");
        privEmailSpan.appendChild(privEmailNode);
        const mixedRow = fakeMkEl("div");
        const mixedLabel = fakeMkEl("span");
        const mixedText = { nodeType: 3, nodeValue: " mixed@example.com", parentElement: mixedRow, parentNode: mixedRow };
        mixedRow.appendChild(mixedLabel);
        mixedRow.appendChild(mixedText);
        const fakeSecretHomePath = "/" + "home/" + "demo/secret";
        const privTipBtn = fakeMkEl("button");
        privTipBtn.setAttribute("title", "Account stream.secret@example.com in " + fakeSecretHomePath);

        const privTextNodes = [privEmailNode, mixedText];
        const allDomEls = [privEmailSpan, mixedRow, mixedLabel, privTipBtn];
        const sharedQueryAll = (sel) => {
            if (sel === '[data-agy-spoiler="1"]') return allDomEls.filter((n) => n.getAttribute("data-agy-spoiler") === "1");
            if (sel === '[data-agy-spoiler-wrap="1"]') return allDomEls.filter((n) => n.getAttribute("data-agy-spoiler-wrap") === "1");
            if (sel === "[title], [aria-label], [data-agy-tip]") return allDomEls.filter((n) => n.hasAttribute("title") || n.hasAttribute("aria-label") || n.hasAttribute("data-agy-tip"));
            if (sel === "[data-agy-priv-attr]") return allDomEls.filter((n) => n.hasAttribute("data-agy-priv-attr"));
            if (sel === "[data-agy-privacy-masked]") return allDomEls.filter((n) => n.hasAttribute("data-agy-privacy-masked"));
            return [];
        };
        const docElMock = fakeMkEl("html");
        docElMock.querySelectorAll = sharedQueryAll;
        docElMock.dataset = {
            agyPrivacy: "1",
            agyPrivacyReveal: "never",
            agyPrivacyStyle: "mask",
            agyPrivacyPaths: "1",
        };
        const bodyMock = fakeMkEl("body");
        bodyMock.querySelectorAll = sharedQueryAll;
        const winListeners = new Map();
        const flushPendingTimers = () => {
            while (timers.length > 0) {
                const t = timers.shift();
                if (!t.cleared) t.fn();
            }
        };

        const exSandbox = {
            window: {
                innerWidth: 1280,
                innerHeight: 800,
                addEventListener: (ev, fn) => {
                    if (!winListeners.has(ev)) winListeners.set(ev, []);
                    winListeners.get(ev).push(fn);
                },
                removeEventListener: () => {},
                dispatchEvent: (ev) => {
                    for (const fn of winListeners.get(ev.type) || []) fn(ev);
                },
                CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
            },
            document: {
                documentElement: docElMock,
                body: bodyMock,
                readyState: "complete",
                visibilityState: "visible",
                createElement: (tag) => {
                    if (tag === "div" && !docElMock._hostCreated) {
                        docElMock._hostCreated = true;
                        return createdShadowHost;
                    }
                    const created = fakeMkEl(tag);
                    allDomEls.push(created);
                    return created;
                },
                createTextNode: (txt) => ({ nodeType: 3, nodeValue: txt, parentElement: null, parentNode: null }),
                createTreeWalker: () => {
                    let i = 0;
                    return { nextNode: () => (i < privTextNodes.length ? privTextNodes[i++] : null) };
                },
                getElementById: (id) => (id === "agy-extras-shadow-host" ? createdShadowHost : null),
                querySelector: () => null,
                querySelectorAll: sharedQueryAll,
                addEventListener: () => {},
                removeEventListener: () => {},
            },
            NodeFilter: { SHOW_TEXT: 4 },
            WeakMap,
            Set,
            localStorage: { getItem: () => null, setItem() {} },
            getComputedStyle: () => ({ getPropertyValue: () => "" }),
            MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } },
            fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) }),
            performance: { now: () => 0 },
            requestAnimationFrame: (fn) => { fn(); return 1; },
            cancelAnimationFrame() {},
            setTimeout: (fn) => { const entry = { id: nextTimerId++, fn, cleared: false }; timers.push(entry); return entry.id; },
            clearTimeout: (id) => { const f = timers.find((x) => x.id === id); if (f) f.cleared = true; },
            setInterval: () => 1,
            clearInterval() {},
            console,
            Math, Date, Number, String, Boolean, Array, Object, Map, JSON, RegExp, Error, Promise, parseInt, parseFloat, isFinite, encodeURIComponent,
        };
        exSandbox.window.window = exSandbox.window;
        exSandbox.window.document = exSandbox.document;
        exSandbox.globalThis = exSandbox;

        const exClientCode = extrasMod.buildExtrasClientJs("default", 19000, "tok_28");
        vm.runInNewContext(exClientCode, exSandbox, { filename: "agyExtras.statePrivacy.test.js" });

        // Privacy assertions (mask mode & WeakMap restore with zero DOM attribute leaks)
        assert(!privEmailNode.nodeValue.includes("stream.secret@example.com"), "Mask mode must scrub email from textNode.nodeValue");
        assert(!privTipBtn.getAttribute("title").includes("stream.secret@example.com"), "Privacy must scrub email from title attribute");
        assert(!privTipBtn.getAttribute("title").includes(fakeSecretHomePath), "Privacy with hidePaths must mask home path in title");
        assert(!privTipBtn.hasAttribute("data-agy-orig-title"), "Privacy must store originals in WeakMap rather than leaking in data-agy-orig-title attribute");

        // Switch to blur mode -> mixed container wraps email text node cleanly rather than blurring whole parent container
        docElMock.dataset.agyPrivacyStyle = "blur";
        exSandbox.window.dispatchEvent(new exSandbox.window.CustomEvent("agy-privacy-sync", { detail: { privacyMode: true } }));
        assert.strictEqual(privEmailNode.nodeValue, "stream.secret@example.com", "Switching back to blur restores original text node");
        assert.strictEqual(privEmailSpan.getAttribute("data-agy-spoiler"), "1", "Leaf email span must get spoiler attribute in blur mode");
        assert.strictEqual(mixedRow.getAttribute("data-agy-spoiler"), null, "Mixed container with sibling child elements must NOT have entire parent blurred");

        // Player hover vs click strict exclusion
        const barInfo = shadowWidgets.get("#bar-info-zone");
        const pCard = shadowWidgets.get("#player-card");

        exSandbox.window.dispatchEvent(new exSandbox.window.CustomEvent("agy-extras-pref", { detail: { playerOpenMode: "hover" } }));
        barInfo.trigger("mouseenter");
        flushPendingTimers();
        assert(pCard.classList.contains("open"), "In hover mode, mouseenter must open player-card");
        barInfo.trigger("click");
        assert(pCard.classList.contains("open"), "Clicking info zone in hover mode stays benign");
        barInfo.trigger("mouseleave");
        flushPendingTimers();
        assert(!pCard.classList.contains("open"), "CRITICAL: Clicking info zone in hover mode MUST NOT pin card; mouseleave must still close it");

        exSandbox.window.dispatchEvent(new exSandbox.window.CustomEvent("agy-extras-pref", { detail: { playerOpenMode: "click" } }));
        barInfo.trigger("mouseenter");
        flushPendingTimers();
        assert(!pCard.classList.contains("open"), "In click mode, mouseenter MUST NOT open player-card");
        barInfo.trigger("click");
        assert(pCard.classList.contains("open"), "In click mode, click must open player-card");
        barInfo.trigger("mouseleave");
        flushPendingTimers();
        assert(pCard.classList.contains("open"), "In click mode, mouseleave must NOT close pinned player-card");
        barInfo.trigger("click");
        assert(!pCard.classList.contains("open"), "Second click in click mode must close player-card");

        // 5. Shell views recording-safe privacy rendering (mask + modifier + no whole-card hover)
        const tabRenderOut = shell.renderTabBarHtml(19000, "tok_28");
        const pickRenderOut = shell.renderPickerHtml(19000, "tok_28");
        assert(tabRenderOut.includes("formatPrivacyValue") && tabRenderOut.includes('[data-agy-privacy-reveal="modifier"][data-agy-mod-held="1"]'));
        assert(pickRenderOut.includes("formatPrivacyValue") && pickRenderOut.includes('[data-agy-privacy-style="mask"]'));

        // 6. wallpaperEngine UI code invariants & UX fixes (panelAlpha 0..100, unlocked blur, light preview-card, adaptive scrim)
        assert(wpCode.includes('id="r-w-loffset" type="range" min="-5" max="5"'), "Karaoke offset slider must use [-5, 5] range");
        assert(wpCode.includes('id="r-alpha" type="range" min="0" max="100" step="1"'), "Panel density slider must expose intuitive 0..100% range");
        assert(wpCode.includes('panelAlphaToPct') && wpCode.includes('pctToPanelAlpha'), "wallpaperEngine must normalize panelAlpha between UI 0..100% and 0.00..1.00");
        assert(wpCode.includes('$("#r-panel-blur").disabled = false'), "Panel blur slider must remain interactive so users can adjust blur without hunting in Performance tab");
        assert(wpCode.includes(':host([data-agy-surface="light"])') && wpCode.includes('--m-preview-grad'), "Preview card in Wallpapers tab must adapt cleanly to Light theme");
        assert(wpCode.includes('--m-panel-bg'), "Modal settings dialog must maintain readable backing even at minimum panel density");
        const backdropBlockMatch = wpCode.match(/\.modal-backdrop\s*\{[\s\S]*?\}/);
        assert(backdropBlockMatch && !backdropBlockMatch[0].includes("blur("), ".modal-backdrop must NOT blur the full viewport behind Settings when panel blur changes");
        const noBlurBackdropMatch = wpCode.match(/\.modal-backdrop\.no-blur\s*\{[\s\S]*?\}/);
        assert(noBlurBackdropMatch && noBlurBackdropMatch[0].includes("var(--m-backdrop)") && !noBlurBackdropMatch[0].includes("--m-backdrop-noblur"), ".modal-backdrop.no-blur must NOT darken/lighten the screen when toggling blur 0 <-> 1+");
        assert(wpCode.includes(".modal-backdrop {\n            position: fixed;") || wpCode.includes(".modal-backdrop {\r\n            position: fixed;"), "Expected clean .modal-backdrop rule");
        assert(wpCode.includes("backdrop-filter: blur(var(--agy-panel-blur, 20px)) !important;"), "All panel rules should share unified --agy-panel-blur variable");
        assert(!wpCode.includes("var(--agy-panel-blur, 18px)") && !wpCode.includes("var(--agy-panel-blur, 22px)"), "Outdated inconsistent panel-blur fallbacks must not remain");
        assert(wpCode.includes('.monaco-editor-background, .margin, .minimap') && wpCode.includes('backdrop-filter: none !important;'), "Nested Monaco surfaces must not stack double backdrop-filter");
        const extrasSrcCheck = require("fs").readFileSync(require("path").join(__dirname, "..", "customization", "modules", "agyExtras.js"), "utf8");
        assert(extrasSrcCheck.includes("function syncAdaptiveTextColors(evt)") && extrasSrcCheck.includes("evt.detail.panelBlurPx"), "agyExtras must sync --agy-extras-panel-blur from agy-visual-sync event details as fallback");
        assert(
            contrast.getContrastBoost(140, 0.36) > 0,
            "Adaptive contrast boost must activate measurably on medium-bright/colorful wallpapers even with default dim=0.36"
        );
        assert(
            hcDarkBadCustom.surfaceDialog && parseFloat(hcDarkBadCustom.surfaceDialog.split(",")[3]) >= 0.90,
            "surfaceDialog must keep high legibility backing when reduceBackdropBlur is active"
        );
        const lowGlassTok = contrast.buildUiDesignTokens({
            effectiveMode: "light",
            tintRgb: "250, 251, 254",
            accentRgb: "96, 165, 250",
            uiContrast: "high",
            panelAlpha: 0.225,
            reduceBackdropBlur: false,
            panelBlurPx: 23,
        });
        assert(
            parseFloat(lowGlassTok.surfaceDialog.split(",")[3]) <= 0.60,
            "With frosted blur active at 9% density, surfaceDialog must allow genuine glass translucency"
        );
        assert(
            parseFloat(lowGlassTok.surfacePopover.split(",")[3]) <= 0.70,
            "With frosted blur active at 9% density, surfacePopover must allow genuine glass translucency"
        );
        assert(
            parseFloat(lowGlassTok.surfaceEditor.split(",")[3]) <= 0.50,
            "With frosted blur active at 9% density, surfaceEditor must align harmoniously with glass surfaces"
        );
        assert(
            wpCode.includes('[data-testid="title-menu-bar"]') && wpCode.includes('[data-agy-editor-pane="1"]'),
            "Top menu/tab bar and tagged editor/review panes must share cohesive frosted glass without leaking into chat panes"
        );
        assert(
            wpCode.includes('[data-testid="diff-gutter-strip"]') && wpCode.includes('syncEditorPaneTags'),
            "Review/Diff Changes view must also receive runtime frosted glass backing"
        );
        assert(
            wpCode.includes('html[data-agy-surface="light"] body[data-agy-theme]') && wpCode.includes('[class*="bg-foreground/"]'),
            "Light mode must neutralize dark charcoal pill/badge backgrounds"
        );
        const i18nMod = require(require("path").join(__dirname, "..", "customization", "modules", "agyI18n.js"));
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
        assert(
            wpCode.includes('syncEditorPaneTags') && wpCode.includes('[data-agy-editor-pane="1"]') && wpCode.includes('syncLightDarkPills'),
            "wallpaperEngine must tag non-chat diff/editor panes and fix dark charcoal pills in Light mode"
        );
        assert(wpCode.includes('panel.addEventListener("pointerdown"'), "Shadow panel outside-dismiss must use pointerdown so dragging cpicker sliders doesn't dismiss it");
        assert(wpCode.includes('wpEs.addEventListener("extras"'), "wallpaperEngine SSE must listen for extras updates");
        assert(wpCode.includes('#r-w-lsize') && wpCode.includes('setR("#r-w-lsize"') && wpCode.includes('setR("#r-w-loffset"'), "syncControlsFromState must sync karaoke size & offset back from state");
    }

    // [29/29] Runtime pill polarity & OKLab/sRGB/OKLCH fix for BOTH Dark and Light themes + Editor pane tagging
    {
        console.log("[29/29] Verifying Dark/Light inverted Turn pill detection & OKLab/color(srgb) runtime fix...");
        const wpMod29 = require("../customization/modules/wallpaperEngine.js");
        const wpCss29 = wpMod29.buildInjectedCss(wpMod29.BASE_THEME);
        const wpJs29 = wpMod29.buildInjectedJs("default", wpMod29.BASE_THEME, 19000, "tok_29");

        assert(
            wpCss29.includes('html[data-agy-surface="dark"] body[data-agy-theme]')
            && wpCss29.includes('[class*="bg-white"]')
            && wpCss29.includes('html:is([data-agy-surface="light"], [data-agy-surface="dark"]) body[data-agy-theme] [data-agy-light-fix="1"]'),
            "CSS must neutralize inverted bright pills in Dark mode as well as dark pills in Light mode"
        );

        const toKebab = (s) => s.replace(/([A-Z])/g, "-$1").toLowerCase();
        const splitTop = (str, sep) => {
            const out = [];
            let cur = "", paren = 0, bracket = 0, quote = "";
            for (let i = 0; i < str.length; i++) {
                const c = str[i];
                if (quote) { cur += c; if (c === quote && str[i - 1] !== "\\") quote = ""; continue; }
                if (c === '"' || c === "'") { quote = c; cur += c; continue; }
                if (c === "(") paren++;
                else if (c === ")" && paren > 0) paren--;
                else if (c === "[") bracket++;
                else if (c === "]" && bracket > 0) bracket--;
                if (paren === 0 && bracket === 0 && ((sep === " " && /\s/.test(c)) || c === sep)) {
                    if (cur.trim()) out.push(cur.trim());
                    cur = "";
                } else {
                    cur += c;
                }
            }
            if (cur.trim()) out.push(cur.trim());
            return out;
        };
        const matchesCompound = (el, compound) => {
            if (!el || el.nodeType !== 1) return false;
            const s = compound.trim();
            if (!s) return false;
            let i = 0;
            while (i < s.length) {
                if (s[i] === "*") { i++; continue; }
                if (s[i] === "#") {
                    i++;
                    let id = "";
                    while (i < s.length && !".#[]:* ".includes(s[i])) id += s[i++];
                    if (el.id !== id) return false;
                } else if (s[i] === ".") {
                    i++;
                    let cls = "";
                    while (i < s.length && !".#[]:* ".includes(s[i])) cls += s[i++];
                    if (!el.classList.contains(cls)) return false;
                } else if (s[i] === "[") {
                    const end = s.indexOf("]", i);
                    if (end === -1) return false;
                    const body = s.slice(i + 1, end);
                    i = end + 1;
                    const eqStar = body.indexOf("*=");
                    const eq = body.indexOf("=");
                    if (eqStar !== -1) {
                        const k = body.slice(0, eqStar).trim();
                        const v = body.slice(eqStar + 2).trim().replace(/^['"]|['"]$/g, "");
                        if (!String(el.getAttribute(k) || "").includes(v)) return false;
                    } else if (eq !== -1) {
                        const k = body.slice(0, eq).trim();
                        const v = body.slice(eq + 1).trim().replace(/^['"]|['"]$/g, "");
                        if (el.getAttribute(k) !== v) return false;
                    } else if (!el.hasAttribute(body.trim())) {
                        return false;
                    }
                } else if (s.startsWith(":is(", i) || s.startsWith(":not(", i)) {
                    const isNot = s.startsWith(":not(", i);
                    const open = i + (isNot ? 5 : 4);
                    let depth = 1, j = open;
                    while (j < s.length && depth > 0) {
                        if (s[j] === "(") depth++;
                        else if (s[j] === ")") depth--;
                        j++;
                    }
                    const inner = s.slice(open, j - 1);
                    i = j;
                    const subOk = splitTop(inner, ",").some((sub) => matchesOne(el, sub));
                    if (isNot ? subOk : !subOk) return false;
                } else if (s[i] === ":") {
                    return false;
                } else {
                    let tag = "";
                    while (i < s.length && !".#[]:* ".includes(s[i])) tag += s[i++];
                    if (el.tagName.toLowerCase() !== tag.toLowerCase()) return false;
                }
            }
            return true;
        };
        const matchesOne = (el, sel) => {
            const parts = splitTop(sel.trim(), " ");
            if (!parts.length) return false;
            if (!matchesCompound(el, parts[parts.length - 1])) return false;
            let cur = el.parentElement;
            for (let pi = parts.length - 2; pi >= 0; pi--) {
                while (cur && !matchesCompound(cur, parts[pi])) cur = cur.parentElement;
                if (!cur) return false;
                cur = cur.parentElement;
            }
            return true;
        };
        const matchesSel = (el, selList) => splitTop(String(selList || ""), ",").some((s) => matchesOne(el, s));

        const mkDom29 = (tag, opts = {}) => {
            const attrs = Object.assign({}, opts.attrs || {});
            const classes = new Set(opts.classes || (opts.className ? String(opts.className).split(/\s+/).filter(Boolean) : []));
            if (opts.id) attrs.id = opts.id;
            const styleMap = new Map();
            const children = [];
            const el = {
                nodeType: 1,
                tagName: tag.toUpperCase(),
                children,
                parentElement: null,
                parentNode: null,
                _bg: opts.bg || "",
                _rect: opts.rect || { width: 120, height: 28 },
                _text: opts.text !== undefined ? opts.text : null,
                isConnected: true,
                innerHTML: "",
                value: "",
                checked: false,
                get id() { return attrs.id || ""; },
                set id(v) { attrs.id = v; },
                get className() { return Array.from(classes).join(" "); },
                set className(v) { classes.clear(); String(v || "").split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
                classList: {
                    add: (...cs) => cs.forEach((c) => classes.add(c)),
                    remove: (...cs) => cs.forEach((c) => classes.delete(c)),
                    contains: (c) => classes.has(c),
                    toggle: (c, force) => {
                        const next = force === undefined ? !classes.has(c) : Boolean(force);
                        if (next) classes.add(c);
                        else classes.delete(c);
                        return next;
                    },
                },
                get nextElementSibling() {
                    if (!el.parentElement) return null;
                    const idx = el.parentElement.children.indexOf(el);
                    return idx >= 0 && idx + 1 < el.parentElement.children.length ? el.parentElement.children[idx + 1] : null;
                },
                style: {
                    setProperty: (k, v) => styleMap.set(k, String(v)),
                    getPropertyValue: (k) => styleMap.get(k) || "",
                    cssText: "",
                },
                dataset: new Proxy({}, {
                    get: (_, prop) => attrs["data-" + toKebab(String(prop))],
                    set: (_, prop, val) => { attrs["data-" + toKebab(String(prop))] = String(val); return true; },
                    deleteProperty: (_, prop) => { delete attrs["data-" + toKebab(String(prop))]; return true; },
                }),
                setAttribute: (k, v) => { attrs[k] = String(v); },
                getAttribute: (k) => (k in attrs ? attrs[k] : null),
                hasAttribute: (k) => k in attrs,
                removeAttribute: (k) => { delete attrs[k]; },
                get textContent() { return el._text !== null ? el._text : children.map((c) => c.textContent).join(""); },
                set textContent(v) { el._text = String(v); },
                appendChild: (ch) => { ch.parentElement = el; ch.parentNode = el; children.push(ch); return ch; },
                append: (...chs) => chs.forEach((ch) => el.appendChild(ch)),
                prepend: (ch) => { if (ch && typeof ch === "object") { ch.parentElement = el; ch.parentNode = el; children.unshift(ch); } return ch; },
                contains: (target) => { let cur = target; while (cur) { if (cur === el) return true; cur = cur.parentElement; } return false; },
                play: () => Promise.resolve(),
                pause() {},
                load() {},
                getContext: () => null,
                remove: () => {
                    if (el.parentElement) {
                        const idx = el.parentElement.children.indexOf(el);
                        if (idx !== -1) el.parentElement.children.splice(idx, 1);
                        el.parentElement = null;
                        el.parentNode = null;
                    }
                },
                attachShadow: () => {
                    const sr = mkDom29("shadow-root");
                    const dummyCache = new Map();
                    const getDummy = (sel) => {
                        if (!dummyCache.has(sel)) {
                            const d = mkDom29("div", { id: sel.replace(/^#/, "") });
                            d.querySelectorAll = () => [];
                            d.querySelector = (s) => getDummy(s);
                            dummyCache.set(sel, d);
                        }
                        return dummyCache.get(sel);
                    };
                    sr.getElementById = (id) => sr.querySelector("#" + id);
                    sr.querySelector = (sel) => {
                        const real = sr.querySelectorAll(sel)[0];
                        return real || getDummy(sel);
                    };
                    return sr;
                },
                getBoundingClientRect: () => el._rect,
                matches: (sel) => matchesSel(el, sel),
                closest: (sel) => {
                    let cur = el;
                    while (cur && cur.nodeType === 1) {
                        if (matchesSel(cur, sel)) return cur;
                        cur = cur.parentElement;
                    }
                    return null;
                },
                querySelectorAll: (sel) => {
                    const res = [];
                    const walk = (n) => {
                        for (const ch of n.children) {
                            if (matchesSel(ch, sel)) res.push(ch);
                            walk(ch);
                        }
                    };
                    walk(el);
                    return res;
                },
                querySelector: (sel) => el.querySelectorAll(sel)[0] || null,
                addEventListener() {},
                removeEventListener() {},
            };
            return el;
        };

        const root29 = mkDom29("html", { rect: { width: 1280, height: 800 } });
        const head29 = mkDom29("head");
        const body29 = mkDom29("body", { rect: { width: 1280, height: 800 } });
        root29.append(head29, body29);

        const split29 = mkDom29("div", { attrs: { "data-split-panes": "true" }, rect: { width: 1280, height: 800 } });
        const leftPane29 = mkDom29("div", { attrs: { "data-tiling-pane": "true" }, rect: { width: 640, height: 800 } });
        const chatBody29 = mkDom29("div", { attrs: { "data-main-content-body": "true" }, rect: { width: 640, height: 800 } });
        const chatPill29 = mkDom29("div", { text: "Chat bubble", bg: "rgba(255, 255, 255, 0.40)", rect: { width: 160, height: 28 } });
        chatBody29.appendChild(chatPill29);
        leftPane29.appendChild(chatBody29);

        const rightPane29 = mkDom29("div", { attrs: { "data-tiling-pane": "true" }, rect: { width: 640, height: 800 } });
        const turnOuter29 = mkDom29("div", { classes: ["rounded-lg"], bg: "color(srgb 1 1 1 / 0.25)", rect: { width: 320, height: 32 } });
        const turnBadge29 = mkDom29("span", { text: "За ход", bg: "oklab(0.98 0 0 / 0.35)", rect: { width: 56, height: 22 } });
        const turnLabel29 = mkDom29("span", { text: "нет матовости в diff", bg: "transparent", rect: { width: 200, height: 22 } });
        turnOuter29.append(turnBadge29, turnLabel29);
        const oklchPill29 = mkDom29("button", { text: "+10", bg: "oklch(0.95 0.002 250 / 0.28)", rect: { width: 42, height: 22 } });
        const accentBtn29 = mkDom29("button", { text: "Apply", bg: "rgb(96, 165, 250)", rect: { width: 70, height: 26 } });
        const diffRemoved29 = mkDom29("div", { attrs: { "data-diff-type": "remove" }, text: "- old", bg: "rgba(255, 255, 255, 0.50)", rect: { width: 400, height: 22 } });
        const codeHost29 = mkDom29("div", { classes: ["monaco-diff-editor"], rect: { width: 600, height: 400 } });
        rightPane29.append(turnOuter29, oklchPill29, accentBtn29, diffRemoved29, codeHost29);

        split29.append(leftPane29, rightPane29);
        const looseShell29 = mkDom29("div", { classes: ["agy-inset-shell"], rect: { width: 640, height: 120 } });
        const looseTurnPill29 = mkDom29("div", { text: "За ход (outside pane)", bg: "oklch(0.96 0 none / 0.35)", rect: { width: 220, height: 30 } });
        looseShell29.appendChild(looseTurnPill29);
        const embeddedReview29 = mkDom29("div", { attrs: { "data-testid": "review-panel" }, rect: { width: 500, height: 120 } });
        const embeddedPill29 = mkDom29("button", { text: "Embedded review pill", bg: "rgba(10, 14, 22, 0.40)", rect: { width: 180, height: 28 } });
        embeddedReview29.appendChild(embeddedPill29);
        chatBody29.appendChild(embeddedReview29);
        body29.append(split29, looseShell29);

        const moHandlers29 = [];
        const timers29 = [];
        const CustomEvent29 = class { constructor(t, o) { this.type = t; this.detail = o?.detail; } };
        const sb29 = {
            window: {
                innerWidth: 1280,
                innerHeight: 800,
                matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }),
                addEventListener() {},
                removeEventListener() {},
                dispatchEvent() {},
                CustomEvent: CustomEvent29,
            },
            CustomEvent: CustomEvent29,
            document: {
                documentElement: root29,
                head: head29,
                body: body29,
                hidden: false,
                visibilityState: "visible",
                fonts: { add() {} },
                createElement: (t) => mkDom29(t),
                getElementById: (id) => root29.querySelector("#" + id),
                querySelector: (sel) => root29.querySelector(sel),
                querySelectorAll: (sel) => root29.querySelectorAll(sel),
                addEventListener() {},
                removeEventListener() {},
            },
            getComputedStyle: (el) => ({
                backgroundColor: el && el._bg ? el._bg : "rgba(0, 0, 0, 0)",
                color: "rgb(255, 255, 255)",
                getPropertyValue: (k) => (el && el.style ? el.style.getPropertyValue(k) : ""),
            }),
            FontFace: class { constructor() {} load() { return Promise.resolve(this); } },
            localStorage: { getItem: () => null, setItem() {} },
            MutationObserver: class {
                constructor(cb) { this._cb = cb; }
                observe(tgt) { moHandlers29.push({ cb: this._cb, tgt }); }
                disconnect() {}
            },
            EventSource: class { addEventListener() {} close() {} },
            fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({ videos: [], fonts: [] }) }),
            requestAnimationFrame: (fn) => { fn(); return 1; },
            setTimeout: (fn, ms) => { const entry = { id: timers29.length + 1, fn, ms, ran: false }; timers29.push(entry); return entry.id; },
            clearTimeout: (id) => { const f = timers29.find((t) => t.id === id); if (f) f.ran = true; },
            setInterval: () => 1,
            clearInterval() {},
            console,
            Math, Date, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, Promise, parseInt, parseFloat, isFinite, isNaN, encodeURIComponent,
        };
        sb29.window.window = sb29.window;
        sb29.window.document = sb29.document;
        sb29.globalThis = sb29;

        vm.runInNewContext(wpJs29, sb29, { filename: "wallpaperEngine.pills.test.js" });
        const api29 = sb29.window.__agyThemeApi;

        // Check editor pane tagging isolates diff pane from chat pane
        api29.syncEditorPaneTags(sb29.document);
        assert.strictEqual(rightPane29.getAttribute("data-agy-editor-pane"), "1", "Diff pane must receive data-agy-editor-pane='1'");
        assert.strictEqual(leftPane29.getAttribute("data-agy-editor-pane"), null, "Chat pane containing [data-main-content-body] must NOT get data-agy-editor-pane");

        // Phase A: Dark mode fixes bright white color(srgb), oklab(), and oklch() pills
        api29.setState({ themeMode: "dark" });
        api29.syncLightDarkPills(sb29.document);
        assert.strictEqual(turnOuter29.getAttribute("data-agy-light-fix"), "1", "Dark mode outer bright pill (color(srgb)) must be tagged '1'");
        assert.strictEqual(turnOuter29.getAttribute("data-agy-pill-surface"), "dark");
        assert.strictEqual(turnBadge29.getAttribute("data-agy-light-fix"), "2", "Dark mode nested bright badge (oklab) must be tagged '2'");
        assert.strictEqual(turnBadge29.getAttribute("data-agy-pill-surface"), "dark");
        assert.strictEqual(oklchPill29.getAttribute("data-agy-light-fix"), "1", "Dark mode bright oklch() pill must be tagged '1'");
        assert.strictEqual(looseTurnPill29.getAttribute("data-agy-light-fix"), "1", "Dark mode pill outside panes with oklch 'none' hue must be fixed");
        assert.strictEqual(turnLabel29.getAttribute("data-agy-light-fix"), null, "Transparent inner text label must stay untagged");
        assert.strictEqual(accentBtn29.getAttribute("data-agy-light-fix"), null, "Saturated accent button must stay untouched");
        assert.strictEqual(diffRemoved29.getAttribute("data-agy-light-fix"), null, "Diff row [data-diff-type] must stay untouched");
        assert.strictEqual(chatPill29.getAttribute("data-agy-light-fix"), null, "Chat panel elements must stay untouched");

        // Phase B: Re-scan under same Dark polarity preserves fixed tags (no flicker even when computed bg updates)
        turnOuter29._bg = "rgba(20, 24, 34, 0.85)";
        api29.syncLightDarkPills(sb29.document);
        assert.strictEqual(turnOuter29.getAttribute("data-agy-light-fix"), "1", "Same-surface re-scan must keep fixed pill without flicker");

        // Phase C: Switch to Light mode -> stale Dark-fixed non-inverted pills clear, and inverted dark pills get fixed
        turnOuter29._bg = "color(srgb 0.02 0.03 0.05 / 0.35)";
        turnBadge29._bg = "oklab(0.12 0 0 / 0.45)";
        oklchPill29._bg = "rgba(248, 250, 252, 0.85)";
        looseTurnPill29._bg = "oklch(0.18 0 none / 0.45)";
        api29.setState({ themeMode: "light" });
        api29.syncLightDarkPills(sb29.document);
        assert.strictEqual(turnOuter29.getAttribute("data-agy-light-fix"), "1", "Light mode outer dark pill must be tagged '1'");
        assert.strictEqual(turnOuter29.getAttribute("data-agy-pill-surface"), "light");
        assert.strictEqual(turnBadge29.getAttribute("data-agy-light-fix"), "2", "Light mode nested dark badge must be tagged '2'");
        assert.strictEqual(turnBadge29.getAttribute("data-agy-pill-surface"), "light");
        assert.strictEqual(oklchPill29.getAttribute("data-agy-light-fix"), null, "Stale dark-mode pill that is already light in Light mode must clear");
        assert.strictEqual(looseTurnPill29.getAttribute("data-agy-light-fix"), "1", "Pill outside editor/tiling/split-panes with oklch 'none' hue must be fixed in Light mode");
        assert.strictEqual(embeddedPill29.getAttribute("data-agy-light-fix"), "1", "Review pill inside [data-testid*='review'] must be fixed even under chat wrapper");

        // Phase D: Dynamic MutationObserver outside PANE_OBSERVER_SEL schedules pill sync
        const dynWrapper29 = mkDom29("div", { rect: { width: 320, height: 60 } });
        const dynPill29 = mkDom29("div", { text: "За ход dynamic", bg: "color(srgb 0 0 0 / 0.45)", rect: { width: 220, height: 28 } });
        dynWrapper29.appendChild(dynPill29);
        body29.appendChild(dynWrapper29);
        for (const h of moHandlers29) {
            if (h.tgt === body29) {
                h.cb([{ type: "childList", target: body29, addedNodes: [dynWrapper29] }]);
            }
        }
        for (const t of timers29) {
            if (!t.ran && t.ms === 80) { t.ran = true; t.fn(); }
        }
        assert.strictEqual(dynPill29.getAttribute("data-agy-light-fix"), "1", "MutationObserver outside pane selectors must still schedule & fix newly mounted pills");

        // Phase E: syncPanelSurfaces runtime tagging (Settings modal/backdrop/sticky header & Launcher)
        const backdrop29 = mkDom29("div", { rect: { width: 1280, height: 800 } });
        const settingsWrap29 = mkDom29("div", { rect: { width: 920, height: 640 } });
        const settingsSidebar29 = mkDom29("aside", { attrs: { "data-testid": "settings-sidebar" }, rect: { width: 240, height: 640 } });
        const settingsHeader29 = mkDom29("header", { text: "Ave Maria Patcher AG", rect: { width: 680, height: 64 } });
        settingsWrap29.appendChild(settingsSidebar29);
        settingsWrap29.appendChild(settingsHeader29);
        backdrop29.appendChild(settingsWrap29);
        body29.appendChild(backdrop29);

        const launcherCard29 = mkDom29("div", { rect: { width: 520, height: 320 } });
        launcherCard29.appendChild(mkDom29("input", { attrs: { type: "text" }, rect: { width: 480, height: 36 } }));
        launcherCard29.appendChild(mkDom29("button", { text: "Проверка", rect: { width: 480, height: 32 } }));
        launcherCard29.appendChild(mkDom29("button", { text: "Побочный вопрос", rect: { width: 480, height: 32 } }));
        body29.appendChild(launcherCard29);

        api29.syncPanelSurfaces(sb29.document);
        assert.strictEqual(settingsWrap29.getAttribute("data-agy-surface-panel"), "modal", "Settings wrapper must be tagged as modal panel");
        assert.strictEqual(backdrop29.getAttribute("data-agy-modal-backdrop"), "1", "Full-screen Settings overlay must be tagged as modal backdrop");
        assert.strictEqual(settingsHeader29.getAttribute("data-agy-sticky-header"), "1", "Settings header must be tagged as sticky header");
        assert.strictEqual(launcherCard29.getAttribute("data-agy-surface-panel"), "launcher", "Quick-launcher card must be tagged as launcher panel");
    }

    // =========================================================================
    // [30/30] Light-mode washes, unified frosted panels & anti-nesting runtime
    // =========================================================================
    {
        console.log("[30/30] Testing Light washes, unified panel frost CSS, syncPanelSurfaces & shell blur=0...");
        const { buildUiDesignTokens } = require("../customization/modules/agyUiContrast");
        const wallpaperEngine = require("../customization/modules/wallpaperEngine");
        const agyShellViews = require("../customization/modules/agyShellViews");
        const lightTok30 = buildUiDesignTokens({
            effectiveMode: "light",
            tintRgb: "250, 251, 254",
            accentRgb: "59, 130, 246",
            uiContrast: "default",
            panelAlpha: 0.45,
            reduceBackdropBlur: false,
            panelBlurPx: 32,
        });
        assert(!lightTok30.subtleBg.includes("15, 23, 42"), "Light subtleBg must not use dark slate soot");
        assert(!lightTok30.navBg.includes("15, 23, 42"), "Light navBg must not use dark slate soot");
        assert(!lightTok30.cardBg.includes("15, 23, 42"), "Light cardBg must not use dark slate soot");
        assert(!lightTok30.backdropBg.includes("15, 23, 42"), "Light backdropBg must not use dark slate veil");
        assert(typeof lightTok30.surfaceSticky === "string" && lightTok30.surfaceSticky.startsWith("rgba("), "surfaceSticky token must be emitted");

        const css30 = wallpaperEngine.buildInjectedCss({
            accentRgb: "59, 130, 246",
            tintRgb: "250, 251, 254",
            uiFont: "'Segoe UI', sans-serif",
            monoFont: "'Consolas', monospace",
            baseFontSizePx: 14,
            radiusPx: 10,
        });
        assert(css30.includes('[data-radix-popper-content-wrapper] > *'), "CSS must style Radix popper children");
        assert(css30.includes('[data-slot="hover-card-content"]'), "CSS must style hover-card popovers");
        assert(css30.includes('[data-agy-surface-panel="launcher"]'), "CSS must style centered launcher panel");
        assert(css30.includes('[data-agy-sticky-header="1"]'), "CSS must style sticky modal headers");
        assert(css30.includes('[data-agy-modal-backdrop="1"]'), "CSS must isolate modal backdrop scrims");
        assert(css30.includes('[class*="bg-ide-"]'), "CSS must neutralize dark bg-ide-* classes in Light mode");
        assert(css30.includes(':is([role="tab"], .tab, [data-testid*="tab"])'), "CSS must apply radius to open file tabs");
        assert(css30.includes('.breadcrumbs-below-tabs, .breadcrumbs-control'), "CSS must remove extra pill background on breadcrumbs");
        assert(css30.includes('[class*="animate-pulse"]'), "CSS must keep animated activity dots readable");
        const extrasSrc30 = fs.readFileSync(path.join(__dirname, "../customization/modules/agyExtras.js"), "utf8");
        assert(extrasSrc30.includes("height: 26px;"), "Compact player bar height must fit natively inside titlebar without overlapping content below");

        const tabBarHtml30 = agyShellViews.renderTabBarHtml(0, "");
        assert(tabBarHtml30.includes("panelBlurPx: safeBlur"), "Shared theme script must pass clamped panelBlurPx including 0");
    }

    // =========================================================================
    // [31/31] Comprehensive overhaul: Plain BG toggle, 0%..100% true glass, Backdrop Roots & Light/Dark Settings parity
    // =========================================================================
    {
        console.log("[31/31] Testing Plain background mode, full 0%..100% panel opacity, ::before backdrop-filter & Backdrop Root cleanup...");
        const contrast31 = require("../customization/modules/agyUiContrast");
        const wp31 = require("../customization/modules/wallpaperEngine");
        const shell31 = require("../customization/modules/agyShellViews");

        // 1. sanitizeAppearanceConfig supports wallpaperEnabled boolean & full [0, 1] panelAlpha range
        const sanZero = wp31.sanitizeAppearanceConfig({ wallpaperEnabled: false, panelAlpha: 0, panelBlurPx: 32 });
        assert.strictEqual(sanZero.wallpaperEnabled, false);
        assert.strictEqual(sanZero.panelAlpha, 0);
        const sanFull = wp31.sanitizeAppearanceConfig({ wallpaperEnabled: true, panelAlpha: 1 });
        assert.strictEqual(sanFull.wallpaperEnabled, true);
        assert.strictEqual(sanFull.panelAlpha, 1);

        // 2. Full 0%..100% opacity without dead zone when !reduceBackdropBlur (both Default & High Contrast, Dark & Light)
        for (const mode of ["dark", "light"]) {
            for (const uiContrast of ["default", "high"]) {
                const tintRgb = mode === "light" ? "250, 251, 254" : "12, 14, 20";
                const zeroTok = contrast31.buildUiDesignTokens({
                    effectiveMode: mode,
                    tintRgb,
                    accentRgb: "96, 165, 250",
                    uiContrast,
                    panelAlpha: 0,
                    reduceBackdropBlur: false,
                    panelBlurPx: 32,
                });
                const L0 = zeroTok.layers;
                for (const v of [L0.baseAlpha, L0.sidebarAlpha, L0.cardAlpha, L0.composerAlpha, L0.editorAlpha, L0.modalAlpha]) {
                    assert(v >= 0 && v <= 0.08, `${mode}/${uiContrast} 0% surface layer alpha must be in [0, 0.08], got ${v}`);
                }
                const popA0 = parseFloat(zeroTok.surfacePopover.split(",")[3]);
                const dlgA0 = parseFloat(zeroTok.surfaceDialog.split(",")[3]);
                const stkA0 = parseFloat(zeroTok.surfaceSticky.split(",")[3]);
                const bdA0 = parseFloat(zeroTok.backdropBg.split(",")[3]);
                const cardA0 = parseFloat(zeroTok.cardBg.split(",")[3]);
                const navA0 = parseFloat(zeroTok.navBg.split(",")[3]);
                assert(popA0 <= 0.08 && dlgA0 <= 0.08 && stkA0 <= 0.08, `${mode}/${uiContrast} 0% popup/dialog/sticky must be <= 0.08 (got pop=${popA0}, dlg=${dlgA0}, stk=${stkA0})`);
                assert(bdA0 <= 0.08 && cardA0 <= 0.08 && navA0 <= 0.08, `${mode}/${uiContrast} 0% Shadow DOM tokens must be clear glass (bd=${bdA0}, card=${cardA0}, nav=${navA0})`);

                const fullTok = contrast31.buildUiDesignTokens({
                    effectiveMode: mode,
                    tintRgb,
                    accentRgb: "96, 165, 250",
                    uiContrast,
                    panelAlpha: 1,
                    reduceBackdropBlur: false,
                    panelBlurPx: 32,
                });
                const L100 = fullTok.layers;
                assert(L100.sidebarAlpha >= 0.94 && L100.cardAlpha >= 0.96 && L100.modalAlpha >= 0.99, `${mode}/${uiContrast} 100% density must reach near-opaque (${JSON.stringify(L100)})`);
                assert(parseFloat(fullTok.surfaceDialog.split(",")[3]) >= 0.99, `${mode}/${uiContrast} 100% dialog must reach >= 0.99`);
            }
        }
        // High legibility floors MUST still be preserved when reduceBackdropBlur: true even at 0% panelAlpha
        const zeroNoBlurTok = contrast31.buildUiDesignTokens({
            effectiveMode: "light",
            tintRgb: "250, 251, 254",
            accentRgb: "37, 99, 235",
            uiContrast: "default",
            panelAlpha: 0,
            reduceBackdropBlur: true,
            panelBlurPx: 20,
        });
        assert(parseFloat(zeroNoBlurTok.surfaceDialog.split(",")[3]) >= 0.90, "reduceBackdropBlur:true must preserve >= 0.90 dialog legibility backing");
        assert(parseFloat(zeroNoBlurTok.surfacePopover.split(",")[3]) >= 0.92, "reduceBackdropBlur:true must preserve >= 0.92 popover legibility backing");

        // 3. CSS structure: ::before isolation, no opacity<1 animation, Light bg-white neutralization, plain-bg CSS
        const css31 = wp31.buildInjectedCss({ accentRgb: "96, 165, 250", tintRgb: "12, 14, 20" });
        assert(css31.includes('html[data-agy-plain-bg="1"] #agy-wallpaper-layer video'), "CSS must hide wallpaper media & scrim in plain background mode");
        assert(css31.includes('[data-slot="dropdown-menu-sub-content"]') && css31.includes('::before'), "Submenus & menus must use isolated ::before glass layer");
        assert(css31.includes('[data-agy-clear-bd-root="1"]'), "CSS must expose runtime Backdrop Root clearer");
        assert(css31.includes('[class*="backdrop-blur"]'), "CSS must clear Tailwind v4 arbitrary backdrop-blur-[...] ancestor wrappers");
        assert(css31.includes('[class*="bg-white"]'), "Light mode CSS must neutralize opaque bg-white containers in modals/settings");
        assert(!css31.includes("@keyframes agyUiEnter") && css31.includes("animation: none !important;"), "Floating glass panels must suppress transform/opacity enter animations that block nested Chromium backdrop-filter");

        // 4. agyShellViews honors wallpaperEnabled: false & full [0, 1] panelAlpha
        const pickHtml31 = shell31.renderPickerHtml(0, "");
        assert(pickHtml31.includes('html[data-agy-plain-bg="1"]') && pickHtml31.includes("themeState.wallpaperEnabled === false"), "Picker shell view must honor plain background toggle");
        assert(!pickHtml31.includes("Math.max(0.15, Math.min(0.96, Number(cfg.panelAlpha)))"), "Shell views must not clamp panelAlpha to legacy [0.15, 0.96] dead-zone");
        const tabHtml31 = shell31.renderTabBarHtml(0, "");
        assert(tabHtml31.includes("root.dataset.agyPlainBg"), "Tab bar shell view must sync data-agy-plain-bg");

        // 5. Client VM test: #sw-plain-bg toggle, Shadow DOM --m-* at 0% & 100%, Backdrop Root & confirm header vs body parity
        const js31 = wp31.buildInjectedJs("default", { accentRgb: "96, 165, 250", tintRgb: "12, 14, 20" }, 0, "");
        const makeEl31 = (tag, opts = {}) => {
            const attrs = new Map(Object.entries(opts.attrs || {}));
            const styleMap = new Map();
            const children = [];
            const clsSet = new Set(opts.classes || []);
            const el = {
                tagName: tag.toUpperCase(),
                nodeType: 1,
                id: attrs.get("id") || "",
                parentElement: null,
                children,
                childNodes: children,
                dataset: {},
                textContent: opts.text || "",
                value: "",
                disabled: false,
                src: "",
                paused: false,
                readyState: 4,
                style: {
                    setProperty(k, v) { styleMap.set(k, String(v)); },
                    getPropertyValue(k) { return styleMap.get(k) || ""; },
                    removeProperty(k) { styleMap.delete(k); },
                },
                classList: {
                    add(...c) { c.forEach((x) => clsSet.add(x)); },
                    remove(...c) { c.forEach((x) => clsSet.delete(x)); },
                    toggle(c, f) { const on = f !== undefined ? !!f : !clsSet.has(c); if (on) clsSet.add(c); else clsSet.delete(c); return on; },
                    contains(c) { return clsSet.has(c); },
                },
                get className() { return Array.from(clsSet).join(" "); },
                set className(s) { clsSet.clear(); String(s || "").split(/\s+/).filter(Boolean).forEach((x) => clsSet.add(x)); },
                setAttribute(k, v) { attrs.set(k, String(v)); if (k === "id") this.id = String(v); },
                getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
                hasAttribute(k) { return attrs.has(k); },
                removeAttribute(k) { attrs.delete(k); },
                appendChild(c) { if (c) { c.parentElement = this; children.push(c); } return c; },
                prepend(c) { if (c) { c.parentElement = this; children.unshift(c); } return c; },
                append(...cs) { cs.forEach((c) => this.appendChild(c)); },
                getBoundingClientRect: () => opts.rect || { width: 320, height: 180 },
                getContext: () => null,
                pause() { this.paused = true; },
                play() { this.paused = false; return Promise.resolve(); },
                load() {},
                addEventListener() {},
                matches(sel) {
                    const role = attrs.get("role");
                    const slot = attrs.get("data-slot");
                    const tid = attrs.get("data-testid");
                    for (const part of String(sel).split(",").map((s) => s.trim())) {
                        if (!part) continue;
                        if (part.startsWith("#") && this.id === part.slice(1)) return true;
                        if (part.startsWith(".") && clsSet.has(part.slice(1))) return true;
                        if (part === '[role="dialog"]' && role === "dialog") return true;
                        if (part === '[role="alertdialog"]' && role === "alertdialog") return true;
                        if (part === '[role="menu"]' && role === "menu") return true;
                        if (part === '[aria-modal="true"]' && attrs.get("aria-modal") === "true") return true;
                        if (part === '[data-slot="hover-card-content"]' && slot === "hover-card-content") return true;
                        if (part === '[data-slot="dropdown-menu-sub-content"]' && slot === "dropdown-menu-sub-content") return true;
                        if (part === '[data-slot="dropdown-menu-content"]' && slot === "dropdown-menu-content") return true;
                        if (part === '[data-testid="settings-sidebar"]' && tid === "settings-sidebar") return true;
                        if (part === '[data-testid="settings-modal"]' && tid === "settings-modal") return true;
                        if (part === 'header' && this.tagName === "HEADER") return true;
                        if (part.startsWith("[") && part.endsWith("]")) {
                            const inner = part.slice(1, -1);
                            const eq = inner.indexOf("=");
                            if (eq > 0) {
                                const ak = inner.slice(0, eq).trim();
                                const av = inner.slice(eq + 1).replace(/^"|"$/g, "");
                                if (attrs.get(ak) === av) return true;
                            } else if (attrs.has(inner)) return true;
                        }
                    }
                    return false;
                },
                closest(sel) { let cur = this; while (cur) { if (cur.matches && cur.matches(sel)) return cur; cur = cur.parentElement; } return null; },
                querySelectorAll(sel) {
                    const out = [];
                    const walk = (n) => {
                        for (const ch of n.children || []) {
                            if (ch.matches && ch.matches(sel)) out.push(ch);
                            walk(ch);
                        }
                    };
                    walk(this);
                    return out;
                },
                querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
                attachShadow() {
                    const host = this;
                    const sr = makeEl31("shadow-root");
                    let _html = "";
                    sr.getElementById = (id) => sr.querySelector("#" + id);
                    sr.querySelector = (sel) => {
                        if (sel.startsWith("#")) return sr._byId?.get(sel.slice(1)) || null;
                        return makeEl31.prototype?.querySelector ? sr.querySelectorAll(sel)[0] : null;
                    };
                    sr.appendChild = (c) => {
                        if (c && typeof c.innerHTML === "string" && c.innerHTML.includes('id="sw-plain-bg"')) {
                            const map = new Map();
                            for (const idMatch of c.innerHTML.matchAll(/id="([^"]+)"/g)) {
                                map.set(idMatch[1], makeEl31("div", { attrs: { id: idMatch[1] } }));
                            }
                            sr._byId = map;
                        }
                        host._shadowRootRef = sr;
                        return c;
                    };
                    host.shadowRoot = sr;
                    return sr;
                },
            };
            el._computed = Object.assign({
                position: "fixed",
                backdropFilter: "none",
                webkitBackdropFilter: "none",
                opacity: "1",
                filter: "none",
                clipPath: "none",
                maskImage: "none",
                mixBlendMode: "normal",
                backgroundColor: "rgba(0, 0, 0, 0)",
                borderTopWidth: "0px",
                borderLeftWidth: "0px",
                transform: "none",
                isolation: "auto",
                contain: "none",
                overflow: "visible",
                willChange: "auto",
                zIndex: "auto",
            }, opts.computed || {});
            return el;
        };

        const docEl31 = makeEl31("html");
        const body31 = makeEl31("body");
        docEl31.appendChild(body31);
        const doc31 = {
            documentElement: docEl31,
            body: body31,
            visibilityState: "visible",
            hidden: false,
            createElement: (t) => makeEl31(t),
            getElementById: (id) => body31.querySelector("#" + id) || docEl31.querySelector("#" + id),
            querySelectorAll: (s) => docEl31.querySelectorAll(s),
            querySelector: (s) => docEl31.querySelector(s),
            addEventListener() {},
        };
        const sb31 = vm.createContext({
            window: { addEventListener() {}, dispatchEvent() {}, innerWidth: 1280, innerHeight: 800, matchMedia: () => ({ matches: false, addEventListener() {} }) },
            document: doc31,
            getComputedStyle: (el) => el?._computed || { position: "relative", backdropFilter: "none", opacity: "1", filter: "none", clipPath: "none", maskImage: "none", mixBlendMode: "normal", backgroundColor: "transparent" },
            localStorage: { getItem: () => null, setItem() {} },
            fetch: () => Promise.resolve({ json: () => Promise.resolve({ videos: [], fonts: [] }) }),
            EventSource: function () { return { addEventListener() {}, close() {} }; },
            MutationObserver: function () { return { observe() {}, disconnect() {} }; },
            CustomEvent: function (t, o) { this.type = t; this.detail = o && o.detail; },
            setTimeout: (fn) => 0,
            clearTimeout() {},
            setInterval: () => 0,
            clearInterval() {},
            requestAnimationFrame: (fn) => fn(),
            Date, Math, Number, String, Boolean, Array, Object, Set, Map, JSON, Promise, RegExp, encodeURIComponent, parseInt, parseFloat,
        });
        sb31.window.document = doc31;
        sb31.self = sb31.window;
        vm.runInContext(js31, sb31);
        const api31 = sb31.window.__agyThemeApi;
        assert(api31 && typeof api31.inspectBackdropChain === "function", "__agyThemeApi must expose inspectBackdropChain");

        // Test Shadow DOM --m-* and 0% -> 100% alpha + plain background toggle
        api31.setState({ themeMode: "light", panelAlpha: 0, reduceBackdropBlur: false, panelBlurPx: 32, wallpaperEnabled: false });
        assert.strictEqual(docEl31.dataset.agyPlainBg, "1", "Disabling wallpapers must set data-agy-plain-bg=1");
        assert.strictEqual(docEl31.style.getPropertyValue("--agy-scrim-opacity"), "0.000", "Plain background must zero scrim opacity");
        assert.strictEqual(docEl31.style.getPropertyValue("--agy-luma-boost"), "0.000", "Plain background must zero luma boost");
        const shadow31 = doc31.getElementById("agy-wp-shadow-host");
        assert(parseFloat(shadow31.style.getPropertyValue("--m-panel-bg").split(",")[3]) <= 0.08, "Personalization Shadow DOM modal must be genuine glass at 0%");
        assert(parseFloat(shadow31.style.getPropertyValue("--m-backdrop").split(",")[3]) <= 0.05, "Personalization backdrop must not black out 0% glass panel");
        const swPlain31 = shadow31.shadowRoot.getElementById("sw-plain-bg");
        assert(swPlain31 && swPlain31.classList.contains("on"), "#sw-plain-bg switch must reflect plain background ON");
        const secWpMedia31 = shadow31.shadowRoot.getElementById("sec-wp-media-group");
        assert(secWpMedia31 && secWpMedia31.classList.contains("section-disabled"), "Wallpaper controls group must dim via .section-disabled when plain background is active");

        api31.setState({ wallpaperEnabled: true, panelAlpha: 1 });
        assert.strictEqual(docEl31.dataset.agyPlainBg, undefined, "Re-enabling wallpapers must remove data-agy-plain-bg");
        assert(!secWpMedia31.classList.contains("section-disabled"), "Re-enabling wallpapers must restore wallpaper controls");
        assert(parseFloat(shadow31.style.getPropertyValue("--m-panel-bg").split(",")[3]) >= 0.99, "100% density must make Personalization Shadow DOM opaque");

        // Test syncPanelSurfaces + inspectBackdropChain: ancestor Backdrop Root removal & compact confirm modal uniform header
        const bdWrap31 = makeEl31("div", { attrs: { id: "bd-wrap" }, computed: { position: "fixed", opacity: "0.98", backdropFilter: "blur(4px)" }, rect: { width: 1280, height: 800 } });
        const confirmDlg31 = makeEl31("div", { attrs: { role: "alertdialog", "aria-modal": "true" }, computed: { position: "static" }, rect: { width: 380, height: 180 } });
        const confirmHdr31 = makeEl31("header", { text: "Подтвердить отмену", computed: { backgroundColor: "rgb(255, 255, 255)" }, rect: { width: 380, height: 40 } });
        confirmHdr31.appendChild(makeEl31("span", { text: "Confirm" }));
        confirmDlg31.appendChild(confirmHdr31);
        bdWrap31.appendChild(confirmDlg31);
        body31.appendChild(bdWrap31);
        api31.syncPanelSurfaces(doc31);
        assert.strictEqual(bdWrap31.getAttribute("data-agy-clear-bd-root"), "1", "Ancestor with opacity<1 / backdropFilter must be tagged data-agy-clear-bd-root=1");
        assert.strictEqual(confirmDlg31.getAttribute("data-agy-pos-rel"), "1", "Static-positioned dialog host must be tagged data-agy-pos-rel=1 for ::before anchoring");
        assert.strictEqual(confirmHdr31.getAttribute("data-agy-sticky-header"), null, "Compact confirmation modal header must NOT receive uneven sticky-header tint");
        assert.strictEqual(confirmHdr31.getAttribute("data-agy-panel-inner-clear"), "1", "Opaque white header wrapper inside modal must be cleared for uniform density");
        const chain31 = api31.inspectBackdropChain(confirmDlg31);
        assert(chain31.length >= 2 && chain31.some((n) => n.id === "bd-wrap" && n.blocksBackdropFilter === true), "inspectBackdropChain must diagnose ancestor backdrop-filter blockers");
    }

    // =========================================================================
    // [32/32] Runtime Performance & Anti-Cascade Regressions (rAF coalescing, fast-paths, diff-cache, zero-reflow)
    // =========================================================================
    {
        console.log("[32/32] Testing runtime performance invariants (slider fast-paths, diff-cache, zero-privacy-cascade, blur-skip, zero-reflow)...");
        const contrast32 = require("../customization/modules/agyUiContrast");
        const wp32 = require("../customization/modules/wallpaperEngine");

        // 1. Memoized contrast helpers preserve exact deterministic outputs
        const palA = contrast32.getAccessibleTextPalette([12, 14, 20]);
        const palB = contrast32.getAccessibleTextPalette([12, 14, 20]);
        assert.deepStrictEqual(palA, palB, "Memoized getAccessibleTextPalette must return identical palette");
        const accA = contrast32.ensureReadableAccentOnSurface([96, 165, 250], [250, 251, 254], 4.8);
        const accB = contrast32.ensureReadableAccentOnSurface([96, 165, 250], [250, 251, 254], 4.8);
        assert.strictEqual(accA, accB, "Memoized ensureReadableAccentOnSurface must return identical hex");
        assert(contrast32.contrastRatio(contrast32.parseRgb(accA), [250, 251, 254]) >= 4.8, "Memoized accent must meet WCAG >= 4.8");

        // 2. Client VM harness with counters for root CSS writes, events, storage, fetch, and getBoundingClientRect
        const js32 = wp32.buildInjectedJs("default", { accentRgb: "96, 165, 250", tintRgb: "12, 14, 20" }, 0, "");
        const metrics32 = {
            rootSetProp: 0,
            localStorageSet: 0,
            fetchConfigPost: 0,
            privacySyncEvents: 0,
            visualSyncEvents: 0,
            bcrCalls: 0,
            reset() {
                this.rootSetProp = 0;
                this.localStorageSet = 0;
                this.fetchConfigPost = 0;
                this.privacySyncEvents = 0;
                this.visualSyncEvents = 0;
                this.bcrCalls = 0;
            },
        };
        const makeEl32 = (tag, opts = {}) => {
            const attrs = new Map(Object.entries(opts.attrs || {}));
            const styleMap = new Map();
            const children = [];
            const clsSet = new Set(opts.classes || []);
            const isRoot = opts.isRoot === true;
            const el = {
                tagName: tag.toUpperCase(),
                nodeType: 1,
                id: attrs.get("id") || "",
                parentElement: null,
                children,
                childNodes: children,
                dataset: {},
                textContent: opts.text || "",
                value: "",
                disabled: false,
                src: "",
                paused: false,
                readyState: 4,
                style: {
                    setProperty(k, v) {
                        if (isRoot) metrics32.rootSetProp++;
                        styleMap.set(k, String(v));
                    },
                    getPropertyValue(k) { return styleMap.get(k) || ""; },
                    removeProperty(k) { styleMap.delete(k); },
                },
                classList: {
                    add(...c) { c.forEach((x) => clsSet.add(x)); },
                    remove(...c) { c.forEach((x) => clsSet.delete(x)); },
                    toggle(c, f) { const on = f !== undefined ? !!f : !clsSet.has(c); if (on) clsSet.add(c); else clsSet.delete(c); return on; },
                    contains(c) { return clsSet.has(c); },
                },
                get className() { return Array.from(clsSet).join(" "); },
                set className(s) { clsSet.clear(); String(s || "").split(/\s+/).filter(Boolean).forEach((x) => clsSet.add(x)); },
                setAttribute(k, v) { attrs.set(k, String(v)); if (k === "id") this.id = String(v); },
                getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
                hasAttribute(k) { return attrs.has(k); },
                removeAttribute(k) { attrs.delete(k); },
                appendChild(c) { if (c) { c.parentElement = this; children.push(c); } return c; },
                prepend(c) { if (c) { c.parentElement = this; children.unshift(c); } return c; },
                append(...cs) { cs.forEach((c) => this.appendChild(c)); },
                getBoundingClientRect() {
                    metrics32.bcrCalls++;
                    return opts.rect || { width: 160, height: 28 };
                },
                getContext: () => null,
                pause() { this.paused = true; },
                play() { this.paused = false; return Promise.resolve(); },
                load() {},
                addEventListener() {},
                matches(sel) {
                    const role = attrs.get("role");
                    const tid = attrs.get("data-testid");
                    for (const part of String(sel).split(",").map((s) => s.trim())) {
                        if (!part) continue;
                        if (part.startsWith("#") && this.id === part.slice(1)) return true;
                        if (part.startsWith(".") && clsSet.has(part.slice(1))) return true;
                        if (part === '[role="dialog"]' && role === "dialog") return true;
                        if (part === '[data-testid="settings-sidebar"]' && tid === "settings-sidebar") return true;
                        if (part === '[data-main-content-body]' && attrs.has("data-main-content-body")) return true;
                        if (part.toUpperCase() === this.tagName) return true;
                        if (part.startsWith("[") && part.endsWith("]")) {
                            const inner = part.slice(1, -1);
                            const eq = inner.indexOf("=");
                            if (eq > 0) {
                                const ak = inner.slice(0, eq).trim();
                                const av = inner.slice(eq + 1).replace(/^"|"$/g, "");
                                if (attrs.get(ak) === av) return true;
                            } else if (attrs.has(inner)) return true;
                        }
                    }
                    return false;
                },
                closest(sel) { let cur = this; while (cur) { if (cur.matches && cur.matches(sel)) return cur; cur = cur.parentElement; } return null; },
                querySelectorAll(sel) {
                    const out = [];
                    const walk = (n) => {
                        for (const ch of n.children || []) {
                            if (ch.matches && ch.matches(sel)) out.push(ch);
                            walk(ch);
                        }
                    };
                    walk(this);
                    return out;
                },
                querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
                attachShadow() {
                    const host = this;
                    const sr = makeEl32("shadow-root");
                    sr.getElementById = (id) => sr._byId?.get(id) || null;
                    sr.querySelector = (sel) => (sel.startsWith("#") ? sr._byId?.get(sel.slice(1)) || null : null);
                    sr.appendChild = (c) => {
                        if (c && typeof c.innerHTML === "string" && c.innerHTML.includes('id="r-alpha"')) {
                            const map = new Map();
                            for (const idMatch of c.innerHTML.matchAll(/id="([^"]+)"/g)) {
                                map.set(idMatch[1], makeEl32("input", { attrs: { id: idMatch[1] } }));
                            }
                            sr._byId = map;
                        }
                        host._shadowRootRef = sr;
                        return c;
                    };
                    host.shadowRoot = sr;
                    return sr;
                },
            };
            el._computed = Object.assign({ backgroundColor: "rgba(0, 0, 0, 0)" }, opts.computed || {});
            return el;
        };

        const docEl32 = makeEl32("html", { isRoot: true });
        const body32 = makeEl32("body");
        docEl32.appendChild(body32);
        const doc32 = {
            documentElement: docEl32,
            body: body32,
            visibilityState: "visible",
            hidden: false,
            createElement: (t) => makeEl32(t),
            getElementById: (id) => body32.querySelector("#" + id) || docEl32.querySelector("#" + id),
            querySelectorAll: (s) => docEl32.querySelectorAll(s),
            querySelector: (s) => docEl32.querySelector(s),
            addEventListener() {},
        };
        const rafQueue32 = [];
        const sb32 = vm.createContext({
            window: {
                addEventListener() {},
                dispatchEvent(ev) {
                    if (ev && ev.type === "agy-privacy-sync") metrics32.privacySyncEvents++;
                    if (ev && ev.type === "agy-visual-sync") metrics32.visualSyncEvents++;
                },
                innerWidth: 1280,
                innerHeight: 800,
                matchMedia: () => ({ matches: false, addEventListener() {} }),
            },
            document: doc32,
            getComputedStyle: (el) => el?._computed || { backgroundColor: "rgba(0, 0, 0, 0)" },
            localStorage: {
                getItem: () => null,
                setItem() { metrics32.localStorageSet++; },
            },
            fetch: (url, init) => {
                if (String(url).includes("/config") && init && init.method === "POST") metrics32.fetchConfigPost++;
                return Promise.resolve({ json: () => Promise.resolve({ videos: [], fonts: [] }) });
            },
            EventSource: function () { return { addEventListener() {}, close() {} }; },
            MutationObserver: function () { return { observe() {}, disconnect() {} }; },
            CustomEvent: function (t, o) { this.type = t; this.detail = o && o.detail; },
            setTimeout: () => 1,
            clearTimeout() {},
            setInterval: () => 1,
            clearInterval() {},
            requestAnimationFrame: (fn) => { rafQueue32.push(fn); return rafQueue32.length; },
            Date, Math, Number, String, Boolean, Array, Object, Set, Map, JSON, Promise, RegExp, encodeURIComponent, parseInt, parseFloat,
        });
        sb32.window.document = doc32;
        sb32.self = sb32.window;
        vm.runInContext(js32, sb32);
        const flushRaf32 = () => {
            while (rafQueue32.length) {
                const fn = rafQueue32.shift();
                fn();
            }
        };
        flushRaf32();
        const api32 = sb32.window.__agyThemeApi;
        const sh32 = doc32.getElementById("agy-wp-shadow-host").shadowRoot;

        // 2a. Verify #r-dim oninput fast-path: ZERO root CSS writes, ZERO visual/privacy sync, ZERO disk/localStorage writes
        api32.setState({ themeMode: "dark", panelAlpha: 0.50, panelBlurPx: 20, reduceBackdropBlur: false, wallpaperEnabled: true });
        flushRaf32();
        metrics32.reset();
        const rDim = sh32.getElementById("r-dim");
        for (let i = 0; i < 10; i++) {
            rDim.value = (0.20 + i * 0.05).toFixed(2);
            rDim.oninput({ target: rDim });
        }
        flushRaf32();
        assert.strictEqual(metrics32.rootSetProp, 0, "#r-dim oninput drag must update scrim directly with 0 :root CSS var writes");
        assert.strictEqual(metrics32.privacySyncEvents, 0, "#r-dim oninput must NOT dispatch agy-privacy-sync");
        assert.strictEqual(metrics32.visualSyncEvents, 0, "#r-dim oninput must NOT dispatch agy-visual-sync");
        assert.strictEqual(metrics32.localStorageSet, 0, "#r-dim oninput drag must NOT write localStorage on every tick");
        assert.strictEqual(metrics32.fetchConfigPost, 0, "#r-dim oninput drag must NOT POST /config on every tick");
        rDim.onchange();
        assert(metrics32.localStorageSet >= 1 && metrics32.fetchConfigPost >= 1, "#r-dim onchange must commit config to localStorage & /config");

        // 2b. Verify #r-alpha oninput rAF coalescing + diff-cache + zero privacy cascade
        metrics32.reset();
        const rAlpha = sh32.getElementById("r-alpha");
        for (let i = 30; i < 40; i++) {
            rAlpha.value = String(i);
            rAlpha.oninput({ target: rAlpha });
        }
        // All 10 rapid oninput ticks before next frame must coalesce into ONE rAF flush
        assert.strictEqual(metrics32.visualSyncEvents, 0, "#r-alpha rapid oninput ticks must coalesce into next rAF");
        flushRaf32();
        assert.strictEqual(metrics32.visualSyncEvents, 1, "10 rapid #r-alpha ticks must coalesce into exactly 1 agy-visual-sync");
        assert.strictEqual(metrics32.privacySyncEvents, 0, "#r-alpha drag must NOT dispatch agy-privacy-sync");
        assert.strictEqual(metrics32.localStorageSet, 0, "#r-alpha drag must NOT write localStorage during drag");
        assert.strictEqual(metrics32.fetchConfigPost, 0, "#r-alpha drag must NOT POST /config during drag");
        assert(metrics32.rootSetProp < 35, `Diff-cache must write only alpha-dependent :root vars (<35), got ${metrics32.rootSetProp}`);

        // 2c. Verify blur-skip activates only at >= 96% opacity and restores real blur at <= 95%
        api32.setState({ panelAlpha: 0.50, panelBlurPx: 20, reduceBackdropBlur: false });
        assert.strictEqual(docEl32.dataset.agyBlurSkip, undefined, "50% panelAlpha must NOT set data-agy-blur-skip");
        assert.strictEqual(docEl32.style.getPropertyValue("--agy-panel-blur"), "20px", "50% panelAlpha must keep full 20px panel blur");
        api32.setState({ panelAlpha: 0.98, panelBlurPx: 20, reduceBackdropBlur: false });
        assert.strictEqual(docEl32.dataset.agyBlurSkip, "1", "98% opaque panelAlpha must set data-agy-blur-skip=1");
        assert.strictEqual(docEl32.style.getPropertyValue("--agy-panel-blur"), "0px", "98% opaque panelAlpha must zero effective panel blur");
        api32.setState({ panelAlpha: 0.65, panelBlurPx: 20, reduceBackdropBlur: false });
        assert.strictEqual(docEl32.dataset.agyBlurSkip, undefined, "Returning to 65% must clear data-agy-blur-skip");
        assert.strictEqual(docEl32.style.getPropertyValue("--agy-panel-blur"), "20px", "Returning to 65% must restore 20px blur");

        // 2d. Verify privacyMode change DOES still dispatch agy-privacy-sync immediately
        metrics32.reset();
        api32.setState({ privacyMode: true });
        assert.strictEqual(metrics32.privacySyncEvents, 1, "Toggling privacyMode must dispatch agy-privacy-sync");
        api32.setState({ panelAlpha: 0.72 });
        assert.strictEqual(metrics32.privacySyncEvents, 1, "Subsequent non-privacy setState must NOT re-dispatch agy-privacy-sync");

        // 2e. Verify syncLightDarkPills avoids getBoundingClientRect on transparent elements & prunes plain chat subtrees
        const chatBody32 = makeEl32("div", { attrs: { "data-main-content-body": "true" } });
        for (let i = 0; i < 40; i++) {
            chatBody32.appendChild(makeEl32("div", { text: "Chat turn " + i, computed: { backgroundColor: "rgb(255, 255, 255)" } }));
        }
        const transparentHolder = makeEl32("div", { text: "Transparent container", computed: { backgroundColor: "rgba(0, 0, 0, 0)" } });
        const invertedWhitePill = makeEl32("div", { text: "Inverted badge", computed: { backgroundColor: "rgb(255, 255, 255)" }, rect: { width: 140, height: 28 } });
        transparentHolder.appendChild(invertedWhitePill);
        body32.appendChild(chatBody32);
        body32.appendChild(transparentHolder);
        api32.setState({ themeMode: "dark" });
        metrics32.reset();
        const tagged32 = api32.syncLightDarkPills(doc32);
        assert.strictEqual(invertedWhitePill.getAttribute("data-agy-light-fix"), "1", "Inverted white pill in dark mode must still be tagged");
        assert(tagged32 >= 1, "syncLightDarkPills must tag inverted pill");
        assert.strictEqual(metrics32.bcrCalls, 1, `syncLightDarkPills must call getBoundingClientRect ONLY on inverted pill candidates (1), got ${metrics32.bcrCalls}`);
    }

    // =========================================================================
    // [33/33] Popover Glass Uniformity, Zero Hover-Flicker, Empty Caret Guard & Questionnaire i18n
    // =========================================================================
    {
        console.log("[33/33] Testing popover glass uniformity, hover-flicker guard, empty caret suppression, and Questionnaire i18n...");
        const wp33 = require("../customization/modules/wallpaperEngine");
        const { buildI18nClientJs } = require("../customization/modules/agyI18n");

        // 1. CSS invariants for uniform frosted menus/popovers without isolation Backdrop Root or hover flicker
        const css33 = wp33.buildInjectedCss({
            accentRgb: "96, 165, 250",
            tintRgb: "12, 14, 20",
            uiFont: "'Segoe UI Variable', sans-serif",
            monoFont: "'JetBrains Mono', monospace",
            fontSize: "14px",
        });
        assert(css33.includes(':not(:empty):not([data-agy-nested-popup-host="1"])'), "Popovers/menus must apply direct frosted glass when non-empty and not nesting an unportaled child popup");
        assert(css33.includes("isolation: auto !important;"), "Popovers/menus and cleared Backdrop Roots must reset isolation: auto so nested submenus (e.g. Usage) keep real blur");
        assert(css33.includes("[data-agy-nested-popup-host=\"1\"]:not(:empty)::before"), "Unportaled nested popup hosts must fall back to ::before blur without isolation");
        assert(css33.includes(":not([data-agy-surface-panel]):not([data-agy-nested-popup-host=\"1\"])"), "Standalone overlay rule must NOT override [data-agy-nested-popup-host=1] with double background/blur");
        assert(
            css33.indexOf("[data-agy-nested-popup-host=\"1\"]:not(:empty) {") > css33.indexOf(":not([data-agy-surface-panel]):not([data-agy-nested-popup-host=\"1\"])"),
            "Nested popup host rule must come after standalone overlay rules in CSS cascade"
        );
        assert(css33.includes(":empty::before") && css33.includes("::-webkit-scrollbar"), "Empty floating caret markers and aria-hidden composer mirrors must be suppressed");
        assert(css33.includes('html[data-agy-surface="dark"] body[data-agy-theme]') && css33.includes('[class*="bg-zinc-9"]'), "Dark floating menus/popovers must neutralize hardcoded dark fills to avoid double-blackening");
        assert(css33.includes('html[data-agy-theme-mode]:is([data-agy-no-blur="1"], [data-agy-blur-skip="1"]) body[data-agy-theme]'), "No-blur/blur-skip must match specificity of popover blur rules");

        // 2. Runtime VM test: isolation:isolate cleared on ancestor, nested popup host detected, row hover skips syncLightDarkPills & syncPanelSurfaces
        const js33 = wp33.buildInjectedJs("default", { accentRgb: "96, 165, 250", tintRgb: "12, 14, 20" }, 0, "");
        let observerCallback33 = null;
        const makeEl33 = (tag, opts = {}) => {
            const attrs = new Map(Object.entries(opts.attrs || {}));
            const styleMap = new Map();
            const children = [];
            const clsSet = new Set(opts.classes || []);
            const el = {
                tagName: tag.toUpperCase(),
                nodeType: 1,
                id: attrs.get("id") || "",
                parentElement: null,
                children,
                childNodes: children,
                dataset: {},
                textContent: opts.text || "",
                value: "",
                style: {
                    setProperty(k, v) { styleMap.set(k, String(v)); },
                    getPropertyValue(k) { return styleMap.get(k) || ""; },
                    removeProperty(k) { styleMap.delete(k); },
                },
                classList: {
                    add(...c) { c.forEach((x) => clsSet.add(x)); },
                    remove(...c) { c.forEach((x) => clsSet.delete(x)); },
                    toggle(c, f) { const on = f !== undefined ? !!f : !clsSet.has(c); if (on) clsSet.add(c); else clsSet.delete(c); return on; },
                    contains(c) { return clsSet.has(c); },
                },
                get className() { return Array.from(clsSet).join(" "); },
                set className(s) { clsSet.clear(); String(s || "").split(/\s+/).filter(Boolean).forEach((x) => clsSet.add(x)); },
                setAttribute(k, v) { attrs.set(k, String(v)); if (k === "id") this.id = String(v); },
                getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
                hasAttribute(k) { return attrs.has(k); },
                removeAttribute(k) { attrs.delete(k); },
                appendChild(c) { if (c) { c.parentElement = this; children.push(c); } return c; },
                prepend(c) { if (c) { c.parentElement = this; children.unshift(c); } return c; },
                append(...cs) { cs.forEach((c) => this.appendChild(c)); },
                getBoundingClientRect: () => opts.rect || { width: 220, height: 32 },
                getContext: () => null,
                pause() {},
                play() { return Promise.resolve(); },
                load() {},
                addEventListener() {},
                matches(sel) {
                    const role = attrs.get("role");
                    const slot = attrs.get("data-slot");
                    for (const part of String(sel).split(",").map((s) => s.trim())) {
                        if (!part) continue;
                        if (part.startsWith("#") && this.id === part.slice(1)) return true;
                        if (part.startsWith(".") && clsSet.has(part.slice(1))) return true;
                        if (part.toUpperCase() === this.tagName) return true;
                        if (part === '[role="menu"]' && role === "menu") return true;
                        if (part === '[role="listbox"]' && role === "listbox") return true;
                        if (part === '[role="option"]' && role === "option") return true;
                        if (part === '[role="menuitem"]' && role === "menuitem") return true;
                        if (part === '[data-slot="hover-card-content"]' && slot === "hover-card-content") return true;
                        if (part.startsWith("[") && part.endsWith("]")) {
                            const inner = part.slice(1, -1);
                            const eq = inner.indexOf("=");
                            if (eq > 0) {
                                const ak = inner.slice(0, eq).trim();
                                const av = inner.slice(eq + 1).replace(/^"|"$/g, "");
                                if (attrs.get(ak) === av) return true;
                            } else if (attrs.has(inner)) return true;
                        }
                    }
                    return false;
                },
                closest(sel) { let cur = this; while (cur) { if (cur.matches && cur.matches(sel)) return cur; cur = cur.parentElement; } return null; },
                querySelectorAll(sel) {
                    const out = [];
                    const walk = (n) => {
                        for (const ch of n.children || []) {
                            if (ch.matches && ch.matches(sel)) out.push(ch);
                            walk(ch);
                        }
                    };
                    walk(this);
                    return out;
                },
                querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
                attachShadow() {
                    const sr = makeEl33("shadow-root");
                    sr.getElementById = (id) => sr._byId?.get(id) || null;
                    sr.querySelector = (sel) => (sel.startsWith("#") ? sr._byId?.get(sel.slice(1)) || null : null);
                    sr.appendChild = (c) => {
                        if (c && typeof c.innerHTML === "string") {
                            const map = new Map();
                            for (const idMatch of c.innerHTML.matchAll(/id="([^"]+)"/g)) {
                                map.set(idMatch[1], makeEl33("div", { attrs: { id: idMatch[1] } }));
                            }
                            sr._byId = map;
                        }
                        return c;
                    };
                    this.shadowRoot = sr;
                    return sr;
                },
            };
            el._computed = Object.assign({
                position: "relative",
                backdropFilter: "none",
                webkitBackdropFilter: "none",
                opacity: "1",
                filter: "none",
                clipPath: "none",
                maskImage: "none",
                mixBlendMode: "normal",
                isolation: "auto",
                backgroundColor: "rgba(0, 0, 0, 0)",
                borderTopWidth: "0px",
                borderLeftWidth: "0px",
            }, opts.computed || {});
            return el;
        };

        const docEl33 = makeEl33("html");
        const body33 = makeEl33("body");
        docEl33.appendChild(body33);
        const isoAnc = makeEl33("div", { attrs: { id: "iso-anc" }, computed: { isolation: "isolate" } });
        const modelMenu = makeEl33("div", { attrs: { role: "menu", id: "model-menu" }, computed: { position: "relative" } });
        const darkInnerBox = makeEl33("div", { text: "Models", computed: { backgroundColor: "rgb(15, 16, 20)" } });
        darkInnerBox.appendChild(makeEl33("span", { text: "Gemini 4 Hydrogen" }));
        const usageHoverCard = makeEl33("div", { attrs: { "data-slot": "hover-card-content", id: "usage-card" }, text: "Usage 99%" });
        modelMenu.appendChild(darkInnerBox);
        modelMenu.appendChild(usageHoverCard);
        isoAnc.appendChild(modelMenu);

        const slashListbox = makeEl33("div", { attrs: { role: "listbox", id: "slash-list" } });
        const slashRow = makeEl33("div", { attrs: { role: "option" }, text: "grill-me", computed: { backgroundColor: "rgb(255, 255, 255)" } });
        slashListbox.appendChild(slashRow);
        body33.appendChild(isoAnc);
        body33.appendChild(slashListbox);

        const doc33 = {
            documentElement: docEl33,
            body: body33,
            visibilityState: "visible",
            hidden: false,
            createElement: (t) => makeEl33(t),
            getElementById: (id) => body33.querySelector("#" + id) || docEl33.querySelector("#" + id),
            querySelectorAll: (s) => docEl33.querySelectorAll(s),
            querySelector: (s) => docEl33.querySelector(s),
            addEventListener() {},
        };
        const timers33 = [];
        const sb33 = vm.createContext({
            window: { addEventListener() {}, dispatchEvent() {}, innerWidth: 1280, innerHeight: 800, matchMedia: () => ({ matches: false, addEventListener() {} }) },
            document: doc33,
            getComputedStyle: (el) => el?._computed || { backgroundColor: "rgba(0, 0, 0, 0)" },
            localStorage: { getItem: () => null, setItem() {} },
            fetch: () => Promise.resolve({ json: () => Promise.resolve({ videos: [], fonts: [] }) }),
            EventSource: function () { return { addEventListener() {}, close() {} }; },
            MutationObserver: function (cb) { return { observe() { if (!observerCallback33) observerCallback33 = cb; else observerCallback33 = cb; }, disconnect() {} }; },
            CustomEvent: function (t, o) { this.type = t; this.detail = o && o.detail; },
            setTimeout: (fn) => { timers33.push(fn); return timers33.length; },
            clearTimeout() {},
            setInterval: () => 0,
            clearInterval() {},
            requestAnimationFrame: (fn) => fn(),
            Date, Math, Number, String, Boolean, Array, Object, Set, Map, JSON, Promise, RegExp, encodeURIComponent, parseInt, parseFloat,
        });
        sb33.window.document = doc33;
        sb33.self = sb33.window;
        vm.runInContext(js33, sb33);
        const api33 = sb33.window.__agyThemeApi;
        api33.syncPanelSurfaces(doc33);
        assert.strictEqual(isoAnc.getAttribute("data-agy-clear-bd-root"), "1", "Ancestor with isolation:isolate must be cleared via data-agy-clear-bd-root=1");
        assert.strictEqual(darkInnerBox.getAttribute("data-agy-panel-inner-clear"), "1", "Opaque dark inner wrapper inside Model menu must be cleared to prevent double-blackening");
        assert.strictEqual(modelMenu.getAttribute("data-agy-nested-popup-host"), "1", "Parent menu hosting unportaled nested popup must be tagged data-agy-nested-popup-host=1");
        const usageChain = api33.inspectBackdropChain(usageHoverCard);
        assert(usageChain.some((n) => n.id === "iso-anc" && n.blocksBackdropFilter === true), "inspectBackdropChain must flag ancestor isolation:isolate");

        // Unportaled flyout submenu (e.g. Usage / Thinking Depth) without role="menu" or data-slot must keep frosted glass and lift parent to nested-popup-host
        const modelMenu2 = makeEl33("div", {
            attrs: { role: "menu", id: "model-menu-2" },
            computed: { position: "relative", zIndex: "auto" },
            rect: { left: 20, right: 320, top: 40, bottom: 420, width: 300, height: 380 },
        });
        const usageFlyout = makeEl33("div", {
            attrs: { id: "usage-flyout" },
            classes: ["bg-popover"],
            computed: { position: "absolute", backgroundColor: "rgb(18, 20, 26)", borderTopWidth: "1px", borderLeftWidth: "1px" },
            rect: { left: 324, right: 560, top: 260, bottom: 420, width: 236, height: 160 },
        });
        usageFlyout.appendChild(makeEl33("div", { text: "Использование 88%" }));
        modelMenu2.appendChild(usageFlyout);
        body33.appendChild(modelMenu2);
        api33.syncPanelSurfaces(doc33);
        assert.strictEqual(usageFlyout.getAttribute("data-agy-surface-panel"), "popover", "Flyout submenu without role/data-slot must be tagged data-agy-surface-panel=popover");
        assert.strictEqual(usageFlyout.getAttribute("data-agy-panel-inner-clear"), null, "Flyout submenu must NEVER be cleared via data-agy-panel-inner-clear");
        assert.strictEqual(modelMenu2.getAttribute("data-agy-nested-popup-host"), "1", "Parent menu with flyout submenu must switch to data-agy-nested-popup-host=1 (::before blur)");
        assert.strictEqual(modelMenu2.getAttribute("data-agy-nested-z"), "1", "Parent menu with zIndex:auto must get data-agy-nested-z=1 so ::before stays above page");
        modelMenu2.children.length = 0;
        api33.syncPanelSurfaces(doc33);
        assert.strictEqual(modelMenu2.getAttribute("data-agy-nested-popup-host"), null, "Closing flyout submenu must clear data-agy-nested-popup-host on parent");
        assert.strictEqual(modelMenu2.getAttribute("data-agy-nested-z"), null, "Closing flyout submenu must clear data-agy-nested-z on parent");

        api33.syncLightDarkPills(doc33);
        assert.strictEqual(slashRow.getAttribute("data-agy-light-fix"), null, "Menu/listbox option rows must never be tagged data-agy-light-fix on hover");

        // Hovering a slash-menu row must NOT schedule a syncPanelSurfaces/pill pass
        const prevTimerLen = timers33.length;
        if (observerCallback33) {
            observerCallback33([{ type: "attributes", attributeName: "class", target: slashRow, addedNodes: [] }]);
        }
        assert.strictEqual(timers33.length, prevTimerLen, "Hovering a row inside [role='listbox'] must NOT schedule syncPanelSurfaces/pill sync");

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
})();

// =========================================================================
// [34/34] Wave 1: Sidebar Sync, Composer Spacing, Zero-FOUC, ID Clone Guard, Avatar Cache & Picker Scrollbar
// =========================================================================
const wave1AsyncSuite = (() => {
    {
        console.log("[34/34] Testing Wave 1 (sidebar metrics sync, composer spacing, FOUC guards, profile ID clone protection, avatar cache & Picker scrollbar)...");
        const accounts34 = require("../customization/modules/agyAccounts");
        const winIso34 = require("../customization/modules/agyWinUserIsolation");
        const extras34 = require("../customization/modules/agyExtras");
        const shellViews34 = require("../customization/modules/agyShellViews");
        const wp34 = require("../customization/modules/wallpaperEngine");

        // 1. Profile Identity Clone Protection (agyAccounts + agyWinUserIsolation)
        assert.strictEqual(accounts34.isBlockedProfileClonePath("installation_id"), true);
        assert.strictEqual(accounts34.isBlockedProfileClonePath("installation_uuid"), true);
        assert.strictEqual(accounts34.isBlockedProfileClonePath("config/installation_id"), true);
        assert.strictEqual(accounts34.isBlockedProfileClonePath("config\\installation_uuid.txt"), true);
        assert.strictEqual(accounts34.isBlockedProfileClonePath("Partitions/agy_acc1/Cookies"), true);
        assert.strictEqual(accounts34.isBlockedProfileClonePath("plugin_data/auth.json"), true);
        assert.strictEqual(accounts34.isBlockedProfileClonePath("creds/acc.dpapi"), true);
        assert.strictEqual(accounts34.isBlockedProfileClonePath("antigravity_state.pbtxt"), true);
        assert.strictEqual(accounts34.isBlockedProfileClonePath("../outside.json"), true);
        assert.strictEqual(accounts34.isBlockedProfileClonePath("config/GEMINI.md"), false);
        assert.strictEqual(accounts34.isBlockedProfileClonePath("config/config.json"), false);

        const stripped34 = accounts34.stripProfileIdentityFields({
            theme: "dark",
            installation_id: "leak-id-1",
            installation_uuid: "leak-uuid-2",
            remoteControlHostname: "my-pc.local",
            nested: {
                keep: 42,
                installationId: "leak-camel",
                remote_control_hostname: "leak-snake",
                machineId: "leak-machine",
            },
        });
        assert.strictEqual(stripped34.theme, "dark");
        assert.strictEqual(stripped34.nested.keep, 42);
        assert.strictEqual("installation_id" in stripped34, false);
        assert.strictEqual("installation_uuid" in stripped34, false);
        assert.strictEqual("remoteControlHostname" in stripped34, false);
        assert.strictEqual("installationId" in stripped34.nested, false);
        assert.strictEqual("remote_control_hostname" in stripped34.nested, false);
        assert.strictEqual("machineId" in stripped34.nested, false);

        const tmpBase34 = fs.mkdtempSync(path.join(os.tmpdir(), "agy-wave1-test-"));
        try {
            const srcDir34 = path.join(tmpBase34, "src_gemini");
            const dstDir34 = path.join(tmpBase34, "dst_gemini");
            fs.mkdirSync(path.join(srcDir34, "config"), { recursive: true });
            fs.mkdirSync(path.join(srcDir34, "Partitions", "agy_1"), { recursive: true });
            fs.writeFileSync(path.join(srcDir34, "installation_id"), "secret-id-123");
            fs.writeFileSync(path.join(srcDir34, "installation_uuid"), "secret-uuid-456");
            fs.writeFileSync(path.join(srcDir34, "antigravity_state.pbtxt"), "token=abc");
            fs.writeFileSync(path.join(srcDir34, "Partitions", "agy_1", "Cookies"), "cookie");
            fs.writeFileSync(path.join(srcDir34, "config", "GEMINI.md"), "# My Rules");
            fs.writeFileSync(path.join(srcDir34, "config", "config.json"), JSON.stringify({
                model: "gemini",
                installation_id: "cloned-id",
                installation_uuid: "cloned-uuid",
                remoteControlHostname: "cloned-host",
            }));

            const copyRes34 = accounts34.copyProfilePresetFiles(srcDir34, dstDir34);
            assert.strictEqual(copyRes34.ok, true);
            assert.strictEqual(fs.existsSync(path.join(dstDir34, "installation_id")), false, "installation_id must never be cloned");
            assert.strictEqual(fs.existsSync(path.join(dstDir34, "installation_uuid")), false, "installation_uuid must never be cloned");
            assert.strictEqual(fs.existsSync(path.join(dstDir34, "antigravity_state.pbtxt")), false, "antigravity_state.pbtxt must never be cloned");
            assert.strictEqual(fs.existsSync(path.join(dstDir34, "Partitions")), false, "Partitions must never be cloned");
            assert.strictEqual(fs.readFileSync(path.join(dstDir34, "config", "GEMINI.md"), "utf8"), "# My Rules");
            const dstCfg34 = JSON.parse(fs.readFileSync(path.join(dstDir34, "config", "config.json"), "utf8"));
            assert.strictEqual(dstCfg34.model, "gemini");
            assert.strictEqual(dstCfg34.installation_id, undefined);
            assert.strictEqual(dstCfg34.installation_uuid, undefined);
            assert.strictEqual(dstCfg34.remoteControlHostname, undefined);
            assert(copyRes34.strippedKeys.includes("remoteControlHostname"));

            // scrubClonedIdentityArtifacts in agyWinUserIsolation
            const scrubDir34 = path.join(tmpBase34, "scrub_gemini");
            fs.mkdirSync(path.join(scrubDir34, "config"), { recursive: true });
            fs.writeFileSync(path.join(scrubDir34, "installation_id"), "leak");
            fs.writeFileSync(path.join(scrubDir34, "config", "installation_uuid"), "leak2");
            fs.writeFileSync(path.join(scrubDir34, "config", "config.json"), JSON.stringify({
                ok: true,
                remoteControlHostname: "host-a",
                installation_id: "id-a",
            }));
            const scrubRes34 = winIso34.scrubClonedIdentityArtifacts(scrubDir34);
            assert.strictEqual(scrubRes34.ok, true);
            assert.strictEqual(fs.existsSync(path.join(scrubDir34, "installation_id")), false);
            assert.strictEqual(fs.existsSync(path.join(scrubDir34, "config", "installation_uuid")), false);
            const postScrubCfg = JSON.parse(fs.readFileSync(path.join(scrubDir34, "config", "config.json"), "utf8"));
            assert.strictEqual(postScrubCfg.ok, true);
            assert.strictEqual(postScrubCfg.remoteControlHostname, undefined);
            assert.strictEqual(postScrubCfg.installation_id, undefined);
        } finally {
            try { fs.rmSync(tmpBase34, { recursive: true, force: true }); } catch {}
        }

        // 2. Picker Custom Scrollbar + Zero-FOUC Bootstrap + Local Avatar URLs
        const pickerHtml34 = shellViews34.renderPickerHtml(55999, "tok34");
        const tabBarHtml34 = shellViews34.renderTabBarHtml(55999, "tok34");
        assert(pickerHtml34.includes("--agy-scrollbar-thumb:"), "Picker CSS must define --agy-scrollbar-thumb");
        assert(pickerHtml34.includes("--agy-scrollbar-thumb-hover:"), "Picker CSS must define --agy-scrollbar-thumb-hover");
        assert(pickerHtml34.includes(".page::-webkit-scrollbar"), "Picker CSS must style .page::-webkit-scrollbar");
        assert(pickerHtml34.includes("scrollbar-width: thin"), "Picker CSS must set scrollbar-width: thin");
        assert(pickerHtml34.includes("setShellVar(rs, \"--agy-scrollbar-thumb\", tok.scrollbarThumb)"), "applySharedThemeVars must push --agy-scrollbar-thumb");
        assert(pickerHtml34.includes("const INITIAL_CONFIG =") && pickerHtml34.includes("hydrateTheme(INITIAL_CONFIG, INITIAL_EXTRAS);"), "Picker must synchronously hydrate initial config before first paint (Zero FOUC)");
        assert(tabBarHtml34.includes("const INITIAL_CONFIG =") && tabBarHtml34.includes("hydrateTheme(INITIAL_CONFIG, INITIAL_EXTRAS);"), "TabBar must synchronously hydrate initial config before first paint (Zero FOUC)");
        assert(pickerHtml34.includes("/accounts/avatar/") && tabBarHtml34.includes("/accounts/avatar/"), "Picker and TabBar must load avatars via /accounts/avatar/:id");
        assert(!pickerHtml34.includes("onerror="), "Picker HTML must not use inline onerror handlers (CSP compliance)");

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
        assert(styleSideBtn34 && accSideBtn34, "Sidebar buttons must be mounted");
        assert.strictEqual(styleSideBtn34.style.height, "34px", "Initial Personalization button height must match Settings");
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
        assert.strictEqual(accSideBtn34.style.fontSize, "17px", "After reset, Accounts button fontSize must resync to Settings");

        // Verify composer equal spacing around #agy-ctx-ring
        const ring34 = sb34.document.getElementById("agy-ctx-ring");
        assert(ring34, "#agy-ctx-ring must be mounted in composer actions");
        assert.strictEqual(ring34.style.margin, "0", "#agy-ctx-ring must not add extra asymmetric margin-right");
        assert.strictEqual(composerActions34.dataset.agyComposerActions, "1", "Composer action container must be normalized");
        assert.strictEqual(composerActions34.style.getPropertyValue("gap"), "6px", "Composer action container must enforce uniform gap");
        assert.strictEqual(turboBtn34.style.getPropertyValue("margin-right"), "0px", "Asymmetric margin-right on sibling Turbo button must be cleared for uniform gap");

        // 4. Verify injectWallpaperUi returns a Promise and runs insertCSS -> exJs -> wpJs in order
        const injectOrder34 = [];
        const fakeWc34 = {
            isDestroyed: () => false,
            getURL: () => "https://127.0.0.1:59999/",
            insertCSS: () => { injectOrder34.push("css"); return Promise.resolve(); },
            executeJavaScript: (code) => {
                if (code.includes("__agyExtrasInitialized")) {
                    injectOrder34.push("exJs");
                    return Promise.resolve();
                }
                if (code.includes("__agyWallpaperInitialized")) {
                    injectOrder34.push("wpJs");
                }
                return Promise.resolve();
            },
        };
        const wpInjPromise34 = wp34.injectWallpaperUi(fakeWc34, "default");
        assert(wpInjPromise34 && typeof wpInjPromise34.then === "function", "injectWallpaperUi must return a Promise");

        // 5. Async Avatar Cache (SSRF, magic-bytes, 512KB limit, TTL 7d, HTTP /accounts/avatar/:id)
        const wave1Async = (async () => {
            const injOk = await wpInjPromise34;
            assert.strictEqual(injOk, true, "injectWallpaperUi Promise must resolve true");
            assert.deepStrictEqual(injectOrder34, ["css", "exJs", "wpJs"], "insertCSS -> exJs -> wpJs must execute sequentially before resolving");

            const validPng = Buffer.concat([
                Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
                Buffer.from("fake-png-body-data"),
            ]);
            const validJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
            const validWebp = Buffer.concat([Buffer.from("RIFF"), Buffer.from([0, 0, 0, 0]), Buffer.from("WEBP"), Buffer.from("VP8 ")]);
            const fakeSvg = Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>");

            assert.strictEqual(accounts34.detectAvatarImageMime(validPng), "image/png");
            assert.strictEqual(accounts34.detectAvatarImageMime(validJpeg), "image/jpeg");
            assert.strictEqual(accounts34.detectAvatarImageMime(validWebp), "image/webp");
            assert.strictEqual(accounts34.detectAvatarImageMime(fakeSvg), "", "SVG/HTML must be rejected by magic-bytes");

            // SSRF checks
            const httpCheck = await accounts34.validateSafeAvatarUrl("http://lh3.googleusercontent.com/a/1");
            assert.strictEqual(httpCheck.ok, false, "Plain HTTP must be rejected");
            const loopCheck = await accounts34.validateSafeAvatarUrl("https://127.0.0.1/a.png");
            assert.strictEqual(loopCheck.ok, false, "Loopback IP must be rejected");
            const metaCheck = await accounts34.validateSafeAvatarUrl("https://169.254.169.254/latest/meta-data");
            assert.strictEqual(metaCheck.ok, false, "Cloud metadata IP must be rejected");
            const dnsPrivateCheck = await accounts34.validateSafeAvatarUrl("https://evil.example/a.png", {
                lookup: async () => [{ address: "10.0.0.5", family: 4 }],
            });
            assert.strictEqual(dnsPrivateCheck.ok, false, "DNS resolving to RFC1918 private IP must be rejected");
            const dnsIpv6Loop = await accounts34.validateSafeAvatarUrl("https://evil6.example/a.png", {
                lookup: async () => [{ address: "::1", family: 6 }],
            });
            assert.strictEqual(dnsIpv6Loop.ok, false, "DNS resolving to ::1 must be rejected");
            const dnsPubCheck = await accounts34.validateSafeAvatarUrl("https://lh3.googleusercontent.com/a/ok", {
                lookup: async () => [{ address: "142.250.74.1", family: 4 }],
            });
            assert.strictEqual(dnsPubCheck.ok, true, "Public HTTPS host must pass SSRF validation");

            // Size limit (>512KB), magic-bytes rejection, redirect SSRF rejection, and valid caching + TTL
            const oversizedRes = await accounts34.fetchSafeAvatarBytes("https://lh3.googleusercontent.com/a/big", {
                lookup: async () => [{ address: "142.250.74.1", family: 4 }],
                fetchImpl: async () => ({ ok: true, buf: Buffer.concat([validPng, Buffer.alloc(accounts34.AVATAR_CACHE_MAX_BYTES + 10)]) }),
            });
            assert.strictEqual(oversizedRes.ok, false);
            assert.strictEqual(oversizedRes.error, "avatar_too_large");

            const badMagicRes = await accounts34.fetchSafeAvatarBytes("https://lh3.googleusercontent.com/a/svg", {
                lookup: async () => [{ address: "142.250.74.1", family: 4 }],
                fetchImpl: async () => ({ ok: true, buf: fakeSvg }),
            });
            assert.strictEqual(badMagicRes.ok, false);
            assert.strictEqual(badMagicRes.error, "invalid_magic_bytes");

            const redirSsrfRes = await accounts34.fetchSafeAvatarBytes("https://lh3.googleusercontent.com/a/redir", {
                lookup: async () => [{ address: "142.250.74.1", family: 4 }],
                fetchImpl: async () => ({ ok: false, redirect: "https://127.0.0.1/secret.png" }),
            });
            assert.strictEqual(redirSsrfRes.ok, false);
            assert.strictEqual(redirSsrfRes.error, "ssrf_blocked_ip");

            const tmpCache34 = fs.mkdtempSync(path.join(os.tmpdir(), "agy-avatar-cache-"));
            try {
                let fetchCalls = 0;
                const t0 = 1_700_000_000_000;
                const url34 = "https://lh3.googleusercontent.com/a/user1";
                const r1 = await accounts34.ensureAvatarCached("acc_av1", url34, {
                    cacheDir: tmpCache34,
                    now: t0,
                    lookup: async () => [{ address: "142.250.74.1", family: 4 }],
                    fetchImpl: async () => { fetchCalls++; return { ok: true, buf: validPng }; },
                });
                assert.strictEqual(r1.ok, true);
                assert.strictEqual(r1.fromCache, false);
                assert.strictEqual(r1.mime, "image/png");
                assert.strictEqual(fetchCalls, 1);

                // Within 7d TTL -> must hit disk cache with 0 network calls
                const r2 = await accounts34.ensureAvatarCached("acc_av1", url34, {
                    cacheDir: tmpCache34,
                    now: t0 + 3 * 24 * 60 * 60 * 1000,
                    lookup: async () => [{ address: "142.250.74.1", family: 4 }],
                    fetchImpl: async () => { fetchCalls++; return { ok: true, buf: validPng }; },
                });
                assert.strictEqual(r2.ok, true);
                assert.strictEqual(r2.fromCache, true);
                assert.strictEqual(fetchCalls, 1, "Fresh avatar cache (<7d) must not re-fetch");

                // Past 7d TTL -> must refresh
                const r3 = await accounts34.ensureAvatarCached("acc_av1", url34, {
                    cacheDir: tmpCache34,
                    now: t0 + accounts34.AVATAR_CACHE_TTL_MS + 1000,
                    lookup: async () => [{ address: "142.250.74.1", family: 4 }],
                    fetchImpl: async () => { fetchCalls++; return { ok: true, buf: validJpeg }; },
                });
                assert.strictEqual(r3.ok, true);
                assert.strictEqual(r3.fromCache, false);
                assert.strictEqual(r3.mime, "image/jpeg");
                assert.strictEqual(fetchCalls, 2, "Expired avatar cache (>7d) must refresh");

                assert.strictEqual(accounts34.deleteCachedAvatar("acc_av1", { cacheDir: tmpCache34 }), true);
                assert.strictEqual(accounts34.getCachedAvatar("acc_av1", { cacheDir: tmpCache34 }), null);
            } finally {
                try { fs.rmSync(tmpCache34, { recursive: true, force: true }); } catch {}
            }

            // Validate end-to-end query-token auth for <img src="/accounts/avatar/:id?t=...">
            const avAuthOkShell = wp34.validateLocalServerRequest(
                { method: "GET", headers: { host: "127.0.0.1:55999" } },
                new URL("http://127.0.0.1:55999/accounts/avatar/default?v=abc&t=shell_tok_34"),
                { serverPort: 55999, token: "tab_tok_34", shellToken: "shell_tok_34" }
            );
            assert.strictEqual(avAuthOkShell.ok, true, "validateLocalServerRequest must allow ?t= query token for <img> /accounts/avatar/:id");
            const avAuthOkTab = wp34.validateLocalServerRequest(
                { method: "GET", headers: { host: "127.0.0.1:55999" } },
                new URL("http://127.0.0.1:55999/accounts/avatar/acc_123?t=tab_tok_34"),
                { serverPort: 55999, token: "tab_tok_34", shellToken: "shell_tok_34" }
            );
            assert.strictEqual(avAuthOkTab.ok, true, "validateLocalServerRequest must allow tab ?t= query token for /accounts/avatar/:id");
            const avAuthNoTok = wp34.validateLocalServerRequest(
                { method: "GET", headers: { host: "127.0.0.1:55999" } },
                new URL("http://127.0.0.1:55999/accounts/avatar/default"),
                { serverPort: 55999, token: "tab_tok_34", shellToken: "shell_tok_34" }
            );
            assert.strictEqual(avAuthNoTok.ok, false, "Missing token for /accounts/avatar/:id must still be rejected (401)");
            assert.strictEqual(avAuthNoTok.status, 401);
            const avAuthTrav = wp34.validateLocalServerRequest(
                { method: "GET", headers: { host: "127.0.0.1:55999" } },
                new URL("http://127.0.0.1:55999/accounts/avatar/../secret?t=shell_tok_34"),
                { serverPort: 55999, token: "tab_tok_34", shellToken: "shell_tok_34" }
            );
            assert.strictEqual(avAuthTrav.ok, false, "Traversal path under /accounts/avatar/ must not be allowed via query token");

            // HTTP route GET /accounts/avatar/:id (traversal 400, missing 404, cached 200 with nosniff + sandbox CSP)
            const runAvatarRoute = (pathname) => new Promise((resolve) => {
                const reqUrl = new URL("http://127.0.0.1:55999" + pathname);
                const fakeReq = { method: "GET", headers: {} };
                let status = 0;
                let headers = {};
                let body = Buffer.alloc(0);
                const fakeRes = {
                    headersSent: false,
                    writableEnded: false,
                    destroyed: false,
                    writeHead(st, hdrs) { status = st; headers = hdrs || {}; this.headersSent = true; },
                    end(chunk) {
                        if (chunk) body = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
                        this.writableEnded = true;
                        resolve({ status, headers, body });
                    },
                };
                const handled = extras34.handleExtrasRequest(reqUrl, fakeReq, fakeRes, 55999, () => {}, { authRole: "shell" });
                assert.strictEqual(handled, true, `Route ${pathname} must be handled by handleExtrasRequest`);
            });

            const badIdRes = await runAvatarRoute("/accounts/avatar/..%2Fetc%2Fpasswd");
            assert.strictEqual(badIdRes.status, 400, "Path traversal in /accounts/avatar/:id must return 400");

            const missRes = await runAvatarRoute("/accounts/avatar/nonexistent_acc_999");
            assert.strictEqual(missRes.status, 404, "Missing cached avatar must return 404");

            accounts34.writeCachedAvatarSync("acc_http_av_test", {
                url: "https://lh3.googleusercontent.com/a/http-test",
                mime: "image/png",
                buf: validPng,
                fetchedAt: Date.now(),
            });
            try {
                const hitRes = await runAvatarRoute("/accounts/avatar/acc_http_av_test");
                assert.strictEqual(hitRes.status, 200, "Cached avatar must return 200");
                assert.strictEqual(hitRes.headers["Content-Type"], "image/png");
                assert.strictEqual(hitRes.headers["X-Content-Type-Options"], "nosniff");
                assert.strictEqual(hitRes.headers["Content-Security-Policy"], "default-src 'none'; sandbox");
                assert.deepStrictEqual(hitRes.body, validPng);
            } finally {
                accounts34.deleteCachedAvatar("acc_http_av_test");
            }

            // ----------------------------------------------------------------
            // [35/35] Base UI unportaled nested popups, 3-level cascades, modal stacking & specificity invariants
            // ----------------------------------------------------------------
            console.log("[35/35] Checking Base UI nested glass architecture, specificity & backdrop-root guards...");
            const wp35 = require("../customization/modules/wallpaperEngine");
            const css35 = wp35.buildInjectedCss({
                accentRgb: "96, 165, 250",
                tintRgb: "12, 14, 20",
                panelAlpha: 0.72,
                panelBlurPx: 20,
                surfaceMode: "dark",
            });
            const modalBlockStart35 = css35.indexOf('/* Isolated glass backdrop layer via ::before on floating modal');
            const modalBlockEnd35 = css35.indexOf('::before {', modalBlockStart35);
            const modalRuleCss35 = css35.slice(modalBlockStart35, modalBlockEnd35);
            assert(
                modalBlockStart35 >= 0 &&
                modalRuleCss35.includes('isolation: auto !important;') &&
                !/isolation:\s*isolate\b/.test(css35),
                "Modals/dialogs must use isolation: auto !important and CSS must have zero isolation: isolate Backdrop Roots"
            );
            assert(css35.includes('[data-base-ui-portal]') && css35.includes('[data-base-ui-focusable]'), "CSS must support Base UI portals and focusable popups");
            assert(css35.includes('[role="presentation"]:not([data-base-ui-inert]):where([data-open], [data-side], [data-align], [data-nested])'), "Base UI positioner wrappers must stay transparent while preserving [data-base-ui-inert] click-guard clip-path");
            assert(css35.includes('.bg-card:not(:where(') && css35.includes('[role="menu"] .bg-card') && css35.includes('[data-base-ui-portal] .bg-card'), ".bg-card rule must exclude floating menus and use zero-specificity :not(:where(...))");
            assert(!css35.includes('):not(#agy-wallpaper-layer *)'), "Light/Dark neutralizers must keep #agy-wallpaper-layer * inside :not(:where(...)) so specificity never beats popup rules");
            const idxBgCard35 = css35.indexOf('.bg-card:not(:where(');
            const idxSelectTrig35 = css35.indexOf('.agy-select-trigger');
            const idxNoBlur35 = css35.indexOf('html[data-agy-theme-mode]:is([data-agy-no-blur="1"], [data-agy-blur-skip="1"]) body[data-agy-theme]');
            assert(idxNoBlur35 > idxBgCard35 && idxNoBlur35 > idxSelectTrig35, "no-blur/blur-skip rule must come AFTER .bg-card and .agy-select-trigger in cascade order");
            assert(css35.includes('[data-agy-nested-popup-host="1"]:not(:empty)') && css35.indexOf(':has(', css35.indexOf('/* Frame-0 + runtime rule:')) < css35.indexOf('[data-agy-nested-popup-host="1"]:not(:empty) {'), "Frame-0 :has() nested-host rule must apply before runtime tagging");

            const js35 = wp35.buildInjectedJs("default", {
                accentRgb: "96, 165, 250",
                tintRgb: "12, 14, 20",
                panelAlpha: 0.72,
                panelBlurPx: 20,
                surfaceMode: "dark",
            }, 0, "");
            const makeEl35 = (tag, opts = {}) => {
                const attrs = Object.assign({}, opts.attrs || {});
                if (opts.classes && opts.classes.length) attrs.class = opts.classes.join(" ");
                const el = {
                    nodeType: 1,
                    tagName: String(tag || "div").toUpperCase(),
                    parentElement: null,
                    children: [],
                    get childNodes() { return this.children; },
                    dataset: {},
                    value: "",
                    style: {
                        cssText: "",
                        setProperty(k, v) { this[k] = v; },
                        getPropertyValue(k) { return this[k] || ""; },
                        removeProperty(k) { delete this[k]; },
                    },
                    textContent: opts.text || "",
                    get id() { return attrs.id || ""; },
                    set id(v) { attrs.id = v; },
                    get className() { return attrs.class || ""; },
                    set className(v) { attrs.class = String(v || ""); },
                    classList: {
                        add(...cs) {
                            const s = new Set(String(attrs.class || "").split(/\s+/).filter(Boolean));
                            cs.forEach((c) => s.add(c));
                            attrs.class = Array.from(s).join(" ");
                        },
                        remove(...cs) {
                            const s = new Set(String(attrs.class || "").split(/\s+/).filter(Boolean));
                            cs.forEach((c) => s.delete(c));
                            attrs.class = Array.from(s).join(" ");
                        },
                        toggle(c, f) {
                            const s = new Set(String(attrs.class || "").split(/\s+/).filter(Boolean));
                            const on = f !== undefined ? !!f : !s.has(c);
                            if (on) s.add(c); else s.delete(c);
                            attrs.class = Array.from(s).join(" ");
                            return on;
                        },
                        contains: (c) => String(attrs.class || "").split(/\s+/).includes(c),
                    },
                    getAttribute(k) { return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null; },
                    setAttribute(k, v) { attrs[k] = String(v); },
                    hasAttribute(k) { return Object.prototype.hasOwnProperty.call(attrs, k); },
                    removeAttribute(k) { delete attrs[k]; },
                    appendChild(child) {
                        if (child) {
                            child.parentElement = el;
                            el.children.push(child);
                        }
                        return child;
                    },
                    prepend(child) {
                        if (child) {
                            child.parentElement = el;
                            el.children.unshift(child);
                        }
                        return child;
                    },
                    append(...cs) { cs.forEach((c) => el.appendChild(c)); },
                    removeChild(child) {
                        const idx = el.children.indexOf(child);
                        if (idx >= 0) el.children.splice(idx, 1);
                        if (child && child.parentElement === el) child.parentElement = null;
                        return child;
                    },
                    contains(other) {
                        let cur = other;
                        while (cur) {
                            if (cur === el) return true;
                            cur = cur.parentElement;
                        }
                        return false;
                    },
                    getContext: () => null,
                    pause() {},
                    play() { return Promise.resolve(); },
                    load() {},
                    getBoundingClientRect() { return opts.rect || { left: 10, right: 310, top: 10, bottom: 310, width: 300, height: 300 }; },
                    matches(sel) {
                        return String(sel).split(",").map((s) => s.trim()).filter(Boolean).some((s) => {
                            if (s.includes(" > ")) return false;
                            const tokens = s.match(/(?:#[^.[\s]+|\.[^.[\s]+|\[[^\]]+\]|^[a-zA-Z0-9_-]+)/g) || [];
                            if (tokens.length === 0) return false;
                            return tokens.every((tok) => {
                                if (tok.startsWith("#")) return el.id === tok.slice(1);
                                if (tok.startsWith(".")) return String(attrs.class || "").split(/\s+/).includes(tok.slice(1));
                                if (tok.startsWith("[")) {
                                    const m = tok.match(/^\[([a-zA-Z0-9_:-]+)(?:(\*?=)"([^"]*)")?\]$/);
                                    if (!m) return false;
                                    const av = attrs[m[1]];
                                    if (av === undefined) return false;
                                    if (!m[2]) return true;
                                    return m[2] === "*=" ? String(av).includes(m[3]) : String(av) === m[3];
                                }
                                return el.tagName === tok.toUpperCase();
                            });
                        });
                    },
                    closest(sel) {
                        let cur = el;
                        while (cur) {
                            if (cur.matches(sel)) return cur;
                            cur = cur.parentElement;
                        }
                        return null;
                    },
                    querySelectorAll(sel) {
                        const out = [];
                        const walk = (node) => {
                            for (const c of node.children) {
                                if (c.matches(sel)) out.push(c);
                                walk(c);
                            }
                        };
                        walk(el);
                        return out;
                    },
                    querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
                    addEventListener() {},
                    removeEventListener() {},
                    attachShadow() {
                        const sr = makeEl35("shadow-root");
                        sr.getElementById = (id) => sr._byId?.get(id) || null;
                        sr.querySelector = (sel) => (sel.startsWith("#") ? sr._byId?.get(sel.slice(1)) || null : null);
                        sr.appendChild = (c) => {
                            if (c && typeof c.innerHTML === "string") {
                                const map = new Map();
                                for (const idMatch of c.innerHTML.matchAll(/id="([^"]+)"/g)) {
                                    map.set(idMatch[1], makeEl35("div", { attrs: { id: idMatch[1] } }));
                                }
                                sr._byId = map;
                            }
                            return c;
                        };
                        el.shadowRoot = sr;
                        return sr;
                    },
                };
                el._computed = Object.assign({
                    position: "relative",
                    zIndex: "auto",
                    backdropFilter: "none",
                    webkitBackdropFilter: "none",
                    opacity: "1",
                    filter: "none",
                    clipPath: "none",
                    maskImage: "none",
                    mixBlendMode: "normal",
                    isolation: "auto",
                    contain: "none",
                    willChange: "auto",
                    display: "block",
                    visibility: "visible",
                    backgroundColor: "rgba(0, 0, 0, 0)",
                    borderTopWidth: "0px",
                    borderLeftWidth: "0px",
                }, opts.computed || {});
                return el;
            };

            const docEl35 = makeEl35("html");
            const body35 = makeEl35("body");
            docEl35.appendChild(body35);

            // Base UI State A: portal -> positioner -> parent menu #r8s
            const portal1 = makeEl35("div", { attrs: { "data-base-ui-portal": "", id: "portal-1" }, computed: { contain: "paint" } });
            const pos1 = makeEl35("div", { attrs: { role: "presentation", "data-open": "", "data-side": "top", id: "pos-1" }, computed: { position: "fixed", zIndex: "50", willChange: "isolation, transform" } });
            const menuR8s = makeEl35("div", {
                attrs: { role: "menu", "data-base-ui-focusable": "", id: "r8s" },
                classes: ["agy-overlay", "surface-glass", "bg-card"],
                computed: { position: "relative", zIndex: "auto" },
            });
            const modelPanelWrap = makeEl35("div", { attrs: { "data-testid": "model-selector-panel", id: "ms-panel" } });
            const menuItemUsage = makeEl35("div", { attrs: { role: "menuitem", id: "item-usage" }, text: "Show Usage" });
            modelPanelWrap.appendChild(menuItemUsage);
            menuR8s.appendChild(modelPanelWrap);
            pos1.appendChild(menuR8s);
            portal1.appendChild(pos1);
            body35.appendChild(portal1);

            // Modal dialog with zIndex:auto must get data-agy-nested-z=1 (not data-agy-nested-popup-host)
            const modal35 = makeEl35("div", { attrs: { role: "dialog", id: "modal-35" }, computed: { position: "fixed", zIndex: "auto" } });
            modal35.appendChild(makeEl35("div", { text: "Modal body" }));
            body35.appendChild(modal35);

            const doc35 = {
                documentElement: docEl35,
                body: body35,
                visibilityState: "visible",
                hidden: false,
                createElement: (t) => makeEl35(t),
                getElementById: (id) => docEl35.querySelector("#" + id),
                querySelectorAll: (s) => docEl35.querySelectorAll(s),
                querySelector: (s) => docEl35.querySelector(s),
                addEventListener() {},
            };
            const obsCbs35 = [];
            const timers35 = [];
            const sb35 = vm.createContext({
                window: { addEventListener() {}, dispatchEvent() {}, innerWidth: 1280, innerHeight: 800, matchMedia: () => ({ matches: false, addEventListener() {} }) },
                document: doc35,
                getComputedStyle: (el) => el?._computed || { backgroundColor: "rgba(0, 0, 0, 0)" },
                localStorage: { getItem: () => null, setItem() {} },
                fetch: () => Promise.resolve({ json: () => Promise.resolve({ videos: [], fonts: [] }) }),
                EventSource: function () { return { addEventListener() {}, close() {} }; },
                MutationObserver: function (cb) { return { observe() { if (!obsCbs35.includes(cb)) obsCbs35.push(cb); }, disconnect() {} }; },
                CustomEvent: function (t, o) { this.type = t; this.detail = o && o.detail; },
                setTimeout: (fn) => { timers35.push(fn); return timers35.length; },
                clearTimeout() {},
                setInterval: () => 0,
                clearInterval() {},
                requestAnimationFrame: (fn) => fn(),
                Date, Math, Number, String, Boolean, Array, Object, Set, Map, JSON, Promise, RegExp, encodeURIComponent, parseInt, parseFloat,
            });
            sb35.window.document = doc35;
            sb35.self = sb35.window;
            vm.runInContext(js35, sb35);
            const api35 = sb35.window.__agyThemeApi;

            // Verify State A
            api35.syncPanelSurfaces(doc35);
            assert.strictEqual(portal1.getAttribute("data-agy-surface-panel"), null, "Base UI portal must never be tagged as glass surface");
            assert.strictEqual(pos1.getAttribute("data-agy-surface-panel"), null, "Base UI positioner [role=presentation] must never be tagged as glass surface");
            assert.strictEqual(menuR8s.getAttribute("data-agy-nested-popup-host"), null, "State A menu with no submenu must NOT be nested host");
            assert.strictEqual(modal35.getAttribute("data-agy-nested-z"), "1", "Modal with zIndex:auto must get data-agy-nested-z=1 instead of relying on isolation:isolate");
            assert.strictEqual(modal35.getAttribute("data-agy-nested-popup-host"), null, "Modal must NOT get data-agy-nested-popup-host");
            assert.strictEqual(portal1.getAttribute("data-agy-clear-bd-root"), "1", "Ancestor portal with contain:paint must be cleared");
            assert.strictEqual(pos1.getAttribute("data-agy-clear-bd-root"), "1", "Ancestor positioner with will-change:isolation must be cleared");
            const r8sChain = api35.inspectBackdropChain(menuR8s);
            assert(r8sChain.some((n) => n.id === "portal-1" && n.blocksBackdropFilter === true), "inspectBackdropChain must flag contain:paint");
            assert(r8sChain.some((n) => n.id === "pos-1" && n.blocksBackdropFilter === true), "inspectBackdropChain must flag will-change:isolation");

            // State B: Mount unportaled Base UI submenu #pos-2[role="presentation"][data-nested] -> #rr1[role="menu"] inside #r8s
            const pos2 = makeEl35("div", {
                attrs: { role: "presentation", "data-open": "", "data-side": "right", "data-nested": "", id: "pos-2" },
                computed: { position: "fixed", zIndex: "6000" },
                rect: { left: 320, right: 540, top: 60, bottom: 260, width: 220, height: 200 },
            });
            const menuRr1 = makeEl35("div", {
                attrs: { role: "menu", "data-base-ui-focusable": "", id: "rr1" },
                classes: ["agy-overlay", "surface-glass", "bg-card"],
                computed: { position: "relative", zIndex: "auto" },
                rect: { left: 320, right: 540, top: 60, bottom: 260, width: 220, height: 200 },
            });
            menuRr1.appendChild(makeEl35("div", { attrs: { role: "menuitem", id: "rr1-item" }, text: "High" }));
            pos2.appendChild(menuRr1);
            modelPanelWrap.appendChild(pos2);
            api35.syncPanelSurfaces(doc35);
            assert.strictEqual(pos2.getAttribute("data-agy-surface-panel"), null, "Base UI nested [role=presentation] positioner must NOT receive data-agy-surface-panel=popover");
            assert.strictEqual(pos2.getAttribute("data-agy-nested-popup-host"), null, "Base UI nested [role=presentation] positioner must NOT become nested-popup-host");
            assert.strictEqual(menuR8s.getAttribute("data-agy-nested-popup-host"), "1", "Parent Base UI menu #r8s must switch to data-agy-nested-popup-host=1");
            assert.strictEqual(menuR8s.getAttribute("data-agy-nested-z"), "1", "Parent menu with zIndex:auto must get data-agy-nested-z=1");
            assert.strictEqual(menuRr1.getAttribute("data-agy-nested-popup-host"), null, "Leaf submenu #rr1 must remain direct glass layer");
            assert.strictEqual(menuRr1.getAttribute("data-agy-panel-inner-clear"), null, "Leaf submenu #rr1 must NEVER be inner-cleared");

            // Level 3 cascade inside #rr1
            const pos3 = makeEl35("div", { attrs: { role: "presentation", "data-open": "", "data-nested": "", id: "pos-3" }, computed: { position: "fixed", zIndex: "6100" } });
            const menuRr2 = makeEl35("div", { attrs: { role: "menu", "data-base-ui-focusable": "", id: "rr2" }, computed: { position: "relative", zIndex: "auto" } });
            menuRr2.appendChild(makeEl35("span", { text: "Level 3" }));
            pos3.appendChild(menuRr2);
            menuRr1.appendChild(pos3);
            api35.syncPanelSurfaces(doc35);
            assert.strictEqual(menuR8s.getAttribute("data-agy-nested-popup-host"), "1", "Level 1 parent #r8s must remain nested host in 3-level cascade");
            assert.strictEqual(menuRr1.getAttribute("data-agy-nested-popup-host"), "1", "Level 2 parent #rr1 must also switch to nested host in 3-level cascade");
            assert.strictEqual(menuRr2.getAttribute("data-agy-nested-popup-host"), null, "Level 3 leaf #rr2 must remain direct glass layer");

            // Closing Level 3 restores #rr1 to leaf and keeps #r8s as nested host
            menuRr1.removeChild(pos3);
            api35.syncPanelSurfaces(doc35);
            assert.strictEqual(menuRr1.getAttribute("data-agy-nested-popup-host"), null, "Closing Level 3 must restore #rr1 to leaf glass layer");
            assert.strictEqual(menuR8s.getAttribute("data-agy-nested-popup-host"), "1", "Closing Level 3 must keep #r8s as nested host while #rr1 is open");

            // Hiding #rr1 with hidden attribute must restore #r8s to direct leaf
            menuRr1.setAttribute("hidden", "");
            api35.syncPanelSurfaces(doc35);
            assert.strictEqual(menuR8s.getAttribute("data-agy-nested-popup-host"), null, "Hidden submenu must NOT keep parent locked in nested-host mode");
            menuRr1.removeAttribute("hidden");

            // MutationObserver: row hover ignored vs data-open attribute handled
            assert(obsCbs35.length >= 2, "MutationObserver callbacks including codeSyntaxObserver must be registered");
            const beforeTimers = timers35.length;
            obsCbs35.forEach((cb) => cb([{ type: "attributes", target: menuItemUsage, attributeName: "class" }]));
            assert.strictEqual(timers35.length, beforeTimers, "Menuitem hover class mutation must NOT schedule surface re-scan");
            obsCbs35.forEach((cb) => cb([{ type: "attributes", target: pos2, attributeName: "data-open" }]));
            assert(timers35.length > beforeTimers, "data-open toggle on Base UI positioner MUST schedule surface re-scan");

            // Idempotency regression test: simulate real Chromium CSS feedback where our own attributes change computed styles
            const settingsInnerPane = makeEl35("div", { id: "settings-right-pane", computed: { backgroundColor: "rgb(20, 22, 28)" } });
            settingsInnerPane.appendChild(makeEl35("span", { text: "General settings" }));
            modal35.appendChild(settingsInnerPane);
            modal35._computed.position = "static";
            modal35._computed.zIndex = "auto";
            menuR8s._computed.position = "static";
            menuR8s._computed.zIndex = "auto";
            sb35.getComputedStyle = (el) => {
                const base = Object.assign({}, el?._computed || { backgroundColor: "rgba(0, 0, 0, 0)" });
                if (el && el.getAttribute("data-agy-pos-rel") === "1") base.position = "relative";
                if (el && el.getAttribute("data-agy-nested-z") === "1") base.zIndex = "1";
                if (el && el.getAttribute("data-agy-clear-bd-root") === "1") {
                    base.contain = "none";
                    base.willChange = "auto";
                    base.isolation = "auto";
                    base.backdropFilter = "none";
                }
                if (el && el.getAttribute("data-agy-panel-inner-clear") === "1") {
                    base.backgroundColor = "rgba(0, 0, 0, 0)";
                }
                return base;
            };
            api35.syncPanelSurfaces(doc35);
            assert.strictEqual(modal35.getAttribute("data-agy-pos-rel"), "1", "Pass 1: modal gets data-agy-pos-rel=1");
            assert.strictEqual(modal35.getAttribute("data-agy-nested-z"), "1", "Pass 1: modal gets data-agy-nested-z=1");
            assert.strictEqual(settingsInnerPane.getAttribute("data-agy-panel-inner-clear"), "1", "Pass 1: opaque Settings inner pane gets data-agy-panel-inner-clear=1");
            assert.strictEqual(menuR8s.getAttribute("data-agy-pos-rel"), "1", "Pass 1: menu gets data-agy-pos-rel=1");
            assert.strictEqual(menuR8s.getAttribute("data-agy-nested-z"), "1", "Pass 1: nested host menu gets data-agy-nested-z=1");
            assert.strictEqual(portal1.getAttribute("data-agy-clear-bd-root"), "1", "Pass 1: portal gets data-agy-clear-bd-root=1");
            // Pass 2 & Pass 3 with live CSS feedback MUST NOT remove/ping-pong any attribute!
            api35.syncPanelSurfaces(doc35);
            api35.syncPanelSurfaces(doc35);
            assert.strictEqual(modal35.getAttribute("data-agy-pos-rel"), "1", "Pass 2/3: modal MUST retain data-agy-pos-rel=1 without ping-pong flicker");
            assert.strictEqual(modal35.getAttribute("data-agy-nested-z"), "1", "Pass 2/3: modal MUST retain data-agy-nested-z=1 without ping-pong flicker");
            assert.strictEqual(settingsInnerPane.getAttribute("data-agy-panel-inner-clear"), "1", "Pass 2/3: Settings inner pane MUST retain data-agy-panel-inner-clear=1 (no flicker / dark revert)");
            assert.strictEqual(menuR8s.getAttribute("data-agy-pos-rel"), "1", "Pass 2/3: menu MUST retain data-agy-pos-rel=1 without border flicker");
            assert.strictEqual(menuR8s.getAttribute("data-agy-nested-z"), "1", "Pass 2/3: menu MUST retain data-agy-nested-z=1 without border flicker");
            assert.strictEqual(portal1.getAttribute("data-agy-clear-bd-root"), "1", "Pass 2/3: portal MUST retain data-agy-clear-bd-root=1 without ping-pong");

            // Settings modal single-glass-layer & visual parity with Personalization modal:
            // Deeply nested [data-testid="settings-sidebar"] (7 levels inside [role="dialog"]) must NOT double-tag an inner div as modal
            assert(
                css35.includes('[data-split-root="true"]:has([data-testid="settings-sidebar"])\n)::before {\n    content: none !important;') ||
                css35.includes('[data-testid*="drawer"]\n)::before {\n    content: none !important;'),
                "Nested modal/split-root candidates inside [role=dialog] must suppress duplicate ::before glass layers"
            );
            assert(
                css35.includes('[data-testid="settings-sidebar"] :is(button, a, [role="tab"], [role="button"]):is(.bg-sidebar-secondary,') &&
                !css35.includes('[data-testid="settings-sidebar"] :is(button, a, [role="tab"], [role="button"]):is(.bg-sidebar-secondary, .bg-secondary, .bg-accent, .bg-muted, [class*="bg-sidebar-"]'),
                "Settings sidebar active items must use strict active states (never substring [class*='bg-sidebar-'] that matches hover: classes)"
            );
            assert(
                css35.includes(':has(> [data-testid^="mode-option-"])') &&
                css35.includes(':is(.agy-select-trigger, button[role="combobox"], select)'),
                "Settings must strip nested box-in-box wrapper around mode-option cards and unify select triggers"
            );
            let deepWrap = modal35;
            for (let lvl = 0; lvl < 7; lvl++) {
                const w = makeEl35("div", { attrs: { id: "settings-wrap-" + lvl } });
                deepWrap.appendChild(w);
                deepWrap = w;
            }
            const settingsSb35 = makeEl35("aside", { attrs: { "data-testid": "settings-sidebar", id: "settings-sb-35" } });
            const activeSettingsBtn = makeEl35("button", {
                attrs: { "aria-current": "page", id: "settings-btn-general" },
                classes: ["bg-white/10"],
                computed: { backgroundColor: "rgb(255, 255, 255)" },
            });
            settingsSb35.appendChild(activeSettingsBtn);
            deepWrap.appendChild(settingsSb35);
            api35.syncPanelSurfaces(doc35);
            for (let lvl = 0; lvl < 7; lvl++) {
                const w = doc35.getElementById("settings-wrap-" + lvl);
                assert.strictEqual(w.getAttribute("data-agy-surface-panel"), null, `Inner settings wrapper ${lvl} inside [role=dialog] must NEVER get duplicate modal tag`);
            }
            api35.syncLightDarkPills(doc35);
            assert.strictEqual(activeSettingsBtn.getAttribute("data-agy-light-fix"), null, "Active Settings sidebar tab must NOT be overwritten by syncLightDarkPills");
        })();
        return wave1Async;
    }
})();

const privacyEngineAsyncSuite = (async () => {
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

    // ---- displayName hiding in top tab bar + Picker (real shell helpers executed in a VM) ----
    const shell = require(path.join(ROOT, "customization/modules/agyShellViews.js"));
    const tabHtml = shell.renderTabBarHtml(19000, "tok_dn");
    const pickHtml = shell.renderPickerHtml(19000, "tok_dn");
    assert(tabHtml.includes("tab-private") && tabHtml.includes("isAccountTitlePrivate"), "TabBar must mark displayName titles as .tab-private");
    assert(pickHtml.includes("ident-name") && pickHtml.includes("is-private") && pickHtml.includes("isAccountTitlePrivate"), "Picker must mark displayName as .ident-name.is-private");
    for (const [label, html] of [["tabbar", tabHtml], ["picker", pickHtml]]) {
        const s = html.indexOf("const EMAIL_MASK_RE");
        const e = html.indexOf("function syncModHeld(");
        assert(s >= 0 && e > s, label + ": privacy helper block must be present");
        const theme = { privacyMode: true, privacyHideStyle: "mask", privacyHidePaths: true };
        const ctx = vm.createContext({ themeState: theme });
        const api = vm.runInContext(html.slice(s, e) + "\n({ setShellKnownDisplayNames, isAccountTitlePrivate, formatPrivacyValue, getSafePrivacyTip })", ctx);
        api.setShellKnownDisplayNames([{ displayName: "Alice Demo", email: "alice.demo@example.com" }]);
        const acc = { id: "acc1", displayName: "Alice Demo", email: "alice.demo@example.com" };
        assert.strictEqual(api.isAccountTitlePrivate(acc, "Alice Demo"), true, label + ": displayName title must be private");
        assert.strictEqual(api.isAccountTitlePrivate({ id: "x", displayName: "Alice Demo", customLabel: "Work" }, "Work"), false, label + ": safe custom label stays readable");
        assert.strictEqual(api.formatPrivacyValue("Alice Demo", false, true), "A•••• D••••", label + ": mask displayName");
        assert.strictEqual(api.formatPrivacyValue("alice.demo@example.com", true, false), "a••••@••••.com", label + ": mask e-mail");
        const tip = api.getSafePrivacyTip("Alice Demo — alice.demo@example.com in C:\\Users\\Bob\\x");
        assert(!tip.includes("Alice Demo") && !tip.includes("alice.demo@example.com") && !tip.includes("Bob"), label + ": tooltips must not leak name/e-mail/path: " + tip);
        theme.privacyHideStyle = "blur";
        assert.strictEqual(api.formatPrivacyValue("Alice Demo", false, true), "Alice Demo", label + ": blur style keeps text and hides via CSS");
        assert(!api.getSafePrivacyTip("Alice Demo").includes("Alice Demo"), label + ": tooltips are masked in blur style too");
        theme.privacyMode = false;
        assert.strictEqual(api.formatPrivacyValue("Alice Demo", false, true), "Alice Demo", label + ": privacy off -> raw");
    }

    // ---- displayName hiding in Shadow DOM (Personalization) & single source of truth ----
    const wpSrc = fs.readFileSync(path.join(ROOT, "customization/modules/wallpaperEngine.js"), "utf8");
    assert(/if \(disp\) return maskPrivacyName\(disp\);/.test(wpSrc), "Personalization primary-account option must mask displayName");
    assert(wpSrc.includes('[data-agy-spoiler="1"]') && wpSrc.includes('[data-agy-spoiler-wrap="1"]'), "wallpaperEngine Shadow DOM must style spoiler + wrap");
    assert(extrasBundle.includes("applyElementPrivacyText(titleDiv, primTitle, priv)"), "agyExtras account menu must run displayName through the privacy engine");
    assert(extrasBundle.includes('[contenteditable="true"]') && extrasBundle.includes('[role="textbox"]'), "agyExtras privacy engine must exclude editors");
})();

(() => {
    console.log("[MD] Testing chat markdown list cascade (@layer base > @layer utilities !ps-4), cards & UI isolation...");
    const wpMd = require(path.join(ROOT, "customization/modules/wallpaperEngine.js"));
    const css = wpMd.buildInjectedCss(wpMd.BASE_THEME);
    const mdCss = wpMd.buildMarkdownOverrideCss();
    const vmMod = require("vm");

    // 1. Validate buildInjectedJs compiles cleanly (catches accidental template-literal `, ${, or newline escaping bugs)
    const builtJs = wpMd.buildInjectedJs("default", wpMd.BASE_THEME, 12345, "tok_md_test");
    assert.doesNotThrow(() => new vmMod.Script(builtJs), "buildInjectedJs must compile with zero syntax errors");
    assert(builtJs.includes("agy-md-override-css"), "buildInjectedJs must mount #agy-md-override-css in document head");

    // 2. Parse CSS rules with @layer tracking + Cascade Level 5 resolver on realistic Antigravity DOM fixtures
    function parseCssWithLayers(source) {
        const clean = String(source || "").replace(/\/\*[\s\S]*?\*\//g, "");
        const layerOrder = [];
        const rules = [];
        const ensureLayer = (name) => { if (name && !layerOrder.includes(name)) layerOrder.push(name); };

        function walk(str, layer) {
            let i = 0;
            const n = str.length;
            while (i < n) {
                while (i < n && /\s/.test(str[i])) i++;
                if (i >= n) break;
                if (str[i] === "@") {
                    const semi = str.indexOf(";", i);
                    const brace = str.indexOf("{", i);
                    if (brace === -1 || (semi !== -1 && semi < brace)) {
                        const stmt = str.slice(i, semi === -1 ? n : semi).trim();
                        if (stmt.startsWith("@layer ")) {
                            stmt.slice(7).split(",").forEach((l) => ensureLayer(l.trim()));
                        }
                        i = semi === -1 ? n : semi + 1;
                        continue;
                    }
                    const atHead = str.slice(i, brace).trim();
                    let depth = 1;
                    let j = brace + 1;
                    while (j < n && depth > 0) {
                        if (str[j] === "{") depth++;
                        else if (str[j] === "}") depth--;
                        j++;
                    }
                    const inner = str.slice(brace + 1, j - 1);
                    if (atHead.startsWith("@layer ")) {
                        const lname = atHead.slice(7).trim();
                        ensureLayer(lname);
                        walk(inner, lname);
                    } else {
                        walk(inner, layer);
                    }
                    i = j;
                    continue;
                }
                const brace = str.indexOf("{", i);
                if (brace === -1) break;
                const selectorText = str.slice(i, brace).trim();
                let depth = 1;
                let j = brace + 1;
                while (j < n && depth > 0) {
                    if (str[j] === "{") depth++;
                    else if (str[j] === "}") depth--;
                    j++;
                }
                const body = str.slice(brace + 1, j - 1);
                const decls = {};
                let curDecl = "";
                let pDepth = 0;
                for (let k = 0; k <= body.length; k++) {
                    const ch = body[k] || ";";
                    if (ch === "(") pDepth++;
                    else if (ch === ")") pDepth = Math.max(0, pDepth - 1);
                    if (ch === ";" && pDepth === 0) {
                        const trimmed = curDecl.trim();
                        if (trimmed) {
                            const colon = trimmed.indexOf(":");
                            if (colon > 0) {
                                const prop = trimmed.slice(0, colon).trim().toLowerCase();
                                const rawVal = trimmed.slice(colon + 1).trim();
                                const imp = /\s*!important\s*$/i.test(rawVal);
                                const val = rawVal.replace(/\s*!important\s*$/i, "").trim();
                                decls[prop] = { val, important: imp };
                            }
                        }
                        curDecl = "";
                    } else {
                        curDecl += ch;
                    }
                }
                rules.push({ selectorText, layer: layer || "", decls, order: rules.length });
                i = j;
            }
        }
        walk(clean, "");
        return { layerOrder, rules };
    }

    function splitTopCommas(str) {
        const out = [];
        let cur = "";
        let p = 0;
        let b = 0;
        let q = "";
        for (let i = 0; i < str.length; i++) {
            const ch = str[i];
            if (q) { cur += ch; if (ch === q && str[i - 1] !== "\\") q = ""; continue; }
            if (ch === '"' || ch === "'") { q = ch; cur += ch; continue; }
            if (ch === "(") p++;
            else if (ch === ")") p = Math.max(0, p - 1);
            else if (ch === "[") b++;
            else if (ch === "]") b = Math.max(0, b - 1);
            if (ch === "," && p === 0 && b === 0) { out.push(cur.trim()); cur = ""; }
            else cur += ch;
        }
        if (cur.trim()) out.push(cur.trim());
        return out;
    }

    function splitTokens(sel) {
        const tokens = [];
        let cur = "";
        let p = 0;
        let b = 0;
        let q = "";
        const flush = (comb) => {
            if (cur.trim()) tokens.push({ type: "compound", text: cur.trim() });
            if (comb) tokens.push({ type: "comb", text: comb });
            cur = "";
        };
        for (let i = 0; i < sel.length; i++) {
            const ch = sel[i];
            if (q) { cur += ch; if (ch === q && sel[i - 1] !== "\\") q = ""; continue; }
            if (ch === '"' || ch === "'") { q = ch; cur += ch; continue; }
            if (ch === "(") { p++; cur += ch; continue; }
            if (ch === ")") { p = Math.max(0, p - 1); cur += ch; continue; }
            if (ch === "[") { b++; cur += ch; continue; }
            if (ch === "]") { b = Math.max(0, b - 1); cur += ch; continue; }
            if (p === 0 && b === 0) {
                if (ch === ">" || ch === "+") { flush(ch); continue; }
                if (/\s/.test(ch)) {
                    let j = i;
                    while (j < sel.length && /\s/.test(sel[j])) j++;
                    if (sel[j] === ">" || sel[j] === "+") { flush(sel[j]); i = j; continue; }
                    if (cur.trim() && j < sel.length) flush(" ");
                    i = j - 1;
                    continue;
                }
            }
            cur += ch;
        }
        flush(null);
        return tokens;
    }

    function matchesSimplePart(el, part) {
        if (!el || !el.tag) return false;
        let idx = 0;
        while (idx < part.length) {
            if (part.startsWith("::marker", idx)) { idx += 8; continue; }
            if (part[idx] === "*") { idx++; continue; }
            if (part[idx] === "#") {
                const m = /^#([a-zA-Z0-9_-]+)/.exec(part.slice(idx));
                if (!m || el.id !== m[1]) return false;
                idx += m[0].length;
                continue;
            }
            if (part[idx] === ".") {
                const m = /^\.((?:\\.|[a-zA-Z0-9_-])+)/.exec(part.slice(idx));
                if (!m) return false;
                const clsName = m[1].replace(/\\(.)/g, "$1");
                if (!(el.classes || []).includes(clsName)) return false;
                idx += m[0].length;
                continue;
            }
            if (part[idx] === "[") {
                const end = part.indexOf("]", idx);
                if (end === -1) return false;
                const expr = part.slice(idx + 1, end).trim();
                const m = /^([a-zA-Z0-9_-]+)(?:(\*?=)"([^"]*)"(\s+i)?)?$/.exec(expr);
                if (!m) return false;
                const attrVal = (el.attrs || {})[m[1]];
                if (!m[2]) { if (attrVal === undefined) return false; }
                else if (m[2] === "=") {
                    if (attrVal === undefined) return false;
                    if (m[4] ? attrVal.toLowerCase() !== m[3].toLowerCase() : attrVal !== m[3]) return false;
                } else if (m[2] === "*=") {
                    if (attrVal === undefined) return false;
                    if (m[4] ? !attrVal.toLowerCase().includes(m[3].toLowerCase()) : !attrVal.includes(m[3])) return false;
                }
                idx = end + 1;
                continue;
            }
            if (part[idx] === ":") {
                if (part.startsWith(":first-child", idx)) {
                    if (!el.parent || el.parent.children[0] !== el) return false;
                    idx += 12;
                    continue;
                }
                if (part.startsWith(":last-child", idx)) {
                    if (!el.parent || el.parent.children[el.parent.children.length - 1] !== el) return false;
                    idx += 11;
                    continue;
                }
                const fnMatch = /^:(is|not|has|where)\(/.exec(part.slice(idx));
                if (!fnMatch) return false;
                const fnName = fnMatch[1];
                let d = 1;
                let k = idx + fnMatch[0].length;
                let q2 = "";
                while (k < part.length && d > 0) {
                    const c = part[k];
                    if (q2) { if (c === q2 && part[k - 1] !== "\\") q2 = ""; }
                    else if (c === '"' || c === "'") q2 = c;
                    else if (c === "(") d++;
                    else if (c === ")") d--;
                    k++;
                }
                const argStr = part.slice(idx + fnMatch[0].length, k - 1);
                const subSels = splitTopCommas(argStr);
                if (fnName === "is" || fnName === "where") {
                    if (!subSels.some((s) => matchesComplex(el, s))) return false;
                } else if (fnName === "not") {
                    if (subSels.some((s) => matchesComplex(el, s))) return false;
                } else if (fnName === "has") {
                    const matchedChild = subSels.some((s) => {
                        const trimS = s.trim();
                        if (trimS.startsWith(">")) {
                            const sub = trimS.slice(1).trim();
                            return (el.children || []).some((ch) => matchesComplex(ch, sub));
                        }
                        const desc = [];
                        const collectDesc = (node) => { (node.children || []).forEach((ch) => { desc.push(ch); collectDesc(ch); }); };
                        collectDesc(el);
                        return desc.some((ch) => matchesComplex(ch, trimS));
                    });
                    if (!matchedChild) return false;
                }
                idx = k;
                continue;
            }
            const tagM = /^[a-zA-Z0-9_-]+/.exec(part.slice(idx));
            if (!tagM) return false;
            if (el.tag !== tagM[0].toLowerCase()) return false;
            idx += tagM[0].length;
        }
        return true;
    }

    function matchesComplex(el, sel) {
        const toks = splitTokens(sel.trim());
        if (!toks.length) return false;
        function matchAt(node, ti) {
            if (!node) return false;
            const tok = toks[ti];
            if (!tok || tok.type !== "compound") return false;
            if (!matchesSimplePart(node, tok.text)) return false;
            if (ti === 0) return true;
            const comb = toks[ti - 1].text;
            if (comb === ">") return matchAt(node.parent, ti - 2);
            if (comb === "+") {
                if (!node.parent) return false;
                const pos = node.parent.children.indexOf(node);
                return pos > 0 ? matchAt(node.parent.children[pos - 1], ti - 2) : false;
            }
            let anc = node.parent;
            while (anc) {
                if (matchAt(anc, ti - 2)) return true;
                anc = anc.parent;
            }
            return false;
        }
        return matchAt(el, toks.length - 1);
    }

    function calcSpec(sel) {
        let s = String(sel || "").replace(/::[a-zA-Z0-9_-]+/g, "");
        let a = 0, b = 0, c = 0;
        const step = (chunk) => {
            chunk = chunk.replace(/:(is|not|has|where)\(([^()]*|\([^()]*\))*\)/g, (full, fn) => {
                if (fn === "where") return "";
                const inner = full.slice(fn.length + 2, -1);
                const opts = splitTopCommas(inner).map((o) => calcSpec(o));
                const best = opts.sort((x, y) => (y[0] - x[0]) || (y[1] - x[1]) || (y[2] - x[2]))[0] || [0, 0, 0];
                a += best[0]; b += best[1]; c += best[2];
                return "";
            });
            a += (chunk.match(/#[a-zA-Z0-9_-]+/g) || []).length;
            b += (chunk.match(/\.(?:\\.|[a-zA-Z0-9_-])+|\[[^\]]+\]|:(?:first-child|last-child)/g) || []).length;
            c += (chunk.match(/(?:^|[\s>+~])([a-zA-Z][a-zA-Z0-9_-]*)/g) || []).length;
        };
        step(s);
        return [a, b, c];
    }

    function compareDeclPriority(d1, d2, layerOrder) {
        // Returns > 0 if d1 beats d2 according to CSS Cascade Level 5 Author rules + layers
        if (d1.important !== d2.important) return d1.important ? 1 : -1;
        const li1 = d1.layer ? layerOrder.indexOf(d1.layer) : -1;
        const li2 = d2.layer ? layerOrder.indexOf(d2.layer) : -1;
        if (d1.layer !== d2.layer) {
            if (!d1.layer) return d1.important ? -1 : 1; // unlayered beats @layer for normal; loses to @layer for !important
            if (!d2.layer) return d1.important ? 1 : -1;
            return d1.important ? (li1 < li2 ? 1 : -1) : (li1 > li2 ? 1 : -1);
        }
        const specCmp = (d1.spec[0] - d2.spec[0]) || (d1.spec[1] - d2.spec[1]) || (d1.spec[2] - d2.spec[2]);
        if (specCmp !== 0) return specCmp;
        return d1.order - d2.order;
    }

    function h(tag, attrs, children) {
        const clsStr = (attrs && attrs.class) || "";
        const mergedAttrs = Object.assign({}, attrs || {});
        if (mergedAttrs.class === undefined && clsStr) mergedAttrs.class = clsStr;
        const el = {
            tag: tag.toLowerCase(),
            id: (attrs && attrs.id) || "",
            classes: clsStr ? clsStr.trim().split(/\s+/) : [],
            attrs: mergedAttrs,
            children: children || [],
            parent: null,
        };
        el.children.forEach((ch) => { ch.parent = el; });
        return el;
    }

    const nativeTailwindCss = `
@layer properties, theme, base, components, utilities;
@layer base {
    ol { list-style-type: none; }
    ul { list-style-type: none; }
}
@layer utilities {
    :is(.\\[\\&_ul\\]\\:list-disc) ul { list-style-type: disc; }
    :is(.\\[\\&_ol\\]\\:list-decimal) ol { list-style-type: decimal; }
    :is(.\\[\\&_ul\\]\\:ps-10) ul { padding-inline-start: 40px; }
    :is(.\\[\\&_ol\\]\\:ps-10) ol { padding-inline-start: 40px; }
    :is(.\\[\\&\\>ul\\:not\\(\\.contains-task-list\\)\\]\\:\\!ps-4) > ul:not(.contains-task-list) { padding-inline-start: 16px !important; }
    :is(.\\[\\&\\>ol\\:not\\(\\.contains-task-list\\)\\]\\:\\!ps-4) > ol:not(.contains-task-list) { padding-inline-start: 16px !important; }
    :is(.\\[\\&\\>ul\\.contains-task-list\\]\\:ps-0) > ul.contains-task-list { padding-inline-start: 0px; }
    :is(.\\[\\&_ul\\:has\\(li\\.task-list-item\\)\\]\\:list-none) ul:has(li.task-list-item) { list-style-type: none; }
    :is(.\\[\\&_li\\.task-list-item\\]\\:list-none) li.task-list-item { list-style-type: none; }
    :is(.\\[\\&_h1\\]\\:\\!mt-6) h1 { margin-top: 24px !important; }
}`;
    const parsedAll = parseCssWithLayers(nativeTailwindCss + "\n" + css);
    const parsedMdOnly = parseCssWithLayers(mdCss);
    assert(parsedAll.layerOrder.indexOf("base") < parsedAll.layerOrder.indexOf("utilities"), "@layer base must precede @layer utilities in Cascade Layer order");
    assert(parsedMdOnly.rules.length >= 10, "buildMarkdownOverrideCss must emit structured @layer base rules");

    function resolveProps(el, ruleSet = parsedAll) {
        const won = {};
        for (const r of ruleSet.rules) {
            const parts = splitTopCommas(r.selectorText);
            for (const selPart of parts) {
                if (!matchesComplex(el, selPart)) continue;
                const spec = calcSpec(selPart);
                for (const [prop, dv] of Object.entries(r.decls)) {
                    const cand = { val: dv.val, important: dv.important, layer: r.layer, spec, order: r.order };
                    if (!won[prop] || compareDeclPriority(cand, won[prop], ruleSet.layerOrder) > 0) {
                        won[prop] = cand;
                    }
                }
            }
        }
        return Object.fromEntries(Object.entries(won).map(([k, v]) => [k, v.val]));
    }

    // Build realistic Antigravity DOM fixtures matching live dump.json
    const rootClasses = "text-base [&>_ol:not(.contains-task-list)]:!ps-4 [&_ol]:ps-10 [&_ul]:ps-10 [&>ul.contains-task-list]:ps-0 [&_ul]:list-disc [&_ol]:list-decimal [&_ul:has(li.task-list-item)]:list-none [&_li.task-list-item]:list-none [&>ul:not(.contains-task-list)]:!ps-4 [&>ol:not(.contains-task-list)]:!ps-4 [&_h1]:!mt-6 md-divider-spacing";

    const regNested3Ol = h("ol", {}, [h("li", {}, [h("p", {}, [])])]);
    const regNested2Ul = h("ul", {}, [h("li", {}, [h("p", {}, []), regNested3Ol])]);
    const regTopOl = h("ol", {}, [h("li", {}, [h("p", {}, []), regNested2Ul])]);
    const regPureNestedTaskUl = h("ul", { class: "contains-task-list" }, [h("li", { class: "task-list-item" }, [])]);
    const regPureTaskUl = h("ul", { class: "contains-task-list" }, [h("li", { class: "task-list-item" }, [regPureNestedTaskUl])]);
    const regMixedTaskLi = h("li", { class: "task-list-item" }, []);
    const regMixedNormalLi = h("li", {}, [h("p", {}, [])]);
    const regMixedUl = h("ul", { class: "contains-task-list" }, [regMixedNormalLi, regMixedTaskLi]);
    const regLeadStyle = h("style", {}, []);
    const regH1 = h("h1", {}, []);

    const prevH1 = h("h1", {}, []);
    const prevTopOl = h("ol", {}, [h("li", {}, [h("p", {}, []), h("ul", {}, [h("li", {}, [])])])]);
    const prevCodeBlockInner = h("div", { class: "code-block w-full text-sm" }, []);
    const prevNestedJsCard = h("div", { class: "relative whitespace-pre-wrap my-2 rounded-xl bg-muted border" }, [
        h("div", { class: "min-h-7 border-b" }, [h("div", { class: "text-muted-foreground" }, [])]),
        h("div", { class: "p-3" }, [prevCodeBlockInner]),
    ]);
    const prevNestedPre = h("pre", {}, [prevNestedJsCard]);
    const prevMdRoot = h("div", { "data-markdown-root": "", class: rootClasses }, [h("style", {}, []), prevH1, prevTopOl, prevNestedPre]);
    const prevWrap = h("div", { "data-testid": "markdown-code-block-preview" }, [prevMdRoot]);
    const prevHeaderTitle = h("div", { class: "font-sans text-base text-muted-foreground" }, []);
    const prevHeaderBar = h("div", { class: "min-h-7 border-b border-border px-2 py-0.5" }, [prevHeaderTitle]);
    const prevCard = h("div", { class: "relative my-2 rounded-xl bg-muted border" }, [prevHeaderBar, h("div", { class: "p-3" }, [prevWrap])]);
    const prevPre = h("pre", {}, [prevCard]);
    const regMdRoot = h("div", { "data-markdown-root": "", class: rootClasses + " gap-2" }, [regLeadStyle, regH1, regTopOl, regPureTaskUl, regMixedUl, prevPre]);

    const bareProsePre = h("pre", {}, [h("code", {}, [])]);
    const proseBox = h("div", { class: "prose" }, [bareProsePre]);

    const breadcrumbOl = h("ol", { class: "list-none" }, [h("li", {}, [])]);
    const breadcrumbNav = h("nav", { "aria-label": "Breadcrumb" }, [breadcrumbOl]);
    const convNavOl = h("ol", { class: "list-none" }, [h("li", {}, [])]);
    const menuList = h("ul", { role: "menu" }, [h("li", { role: "menuitem" }, [])]);
    const insideMdNavUl = h("ul", {}, [h("li", {}, [])]);
    regMdRoot.children.push(h("nav", {}, [insideMdNavUl]));
    insideMdNavUl.parent.parent = regMdRoot;
    const directCardInPlanner = h("pre", {}, [h("div", { class: "relative my-2 rounded-xl bg-muted border" }, [])]);
    const mainBody = h("div", { "data-main-content-body": "" }, [
        h("div", { "data-testid": "planner-response-text" }, [regMdRoot, directCardInPlanner, proseBox]),
        h("nav", { "data-testid": "conversation-navigator" }, [convNavOl]),
    ]);
    h("html", { "data-agy-theme-mode": "dark" }, [
        h("body", { "data-agy-theme": "1" }, [breadcrumbNav, menuList, mainBody]),
    ]);

    // Assert regular chat lists & Cascade Layer precedence (beats Tailwind !ps-4 16px and ps-10 40px)
    const regTopOlCs = resolveProps(regTopOl);
    assert.strictEqual(regTopOlCs["padding-inline-start"], "max(2.35em, 4.5ch)", "Top-level <ol> in @layer base must override @layer utilities !ps-4 (16px) for 2-digit mono numbers");
    assert.strictEqual(regTopOlCs["margin-block"], "0.12em", "Regular chat .gap-2 top-level list must avoid stacking full my-2 on flex gap-2");

    const regNested2Cs = resolveProps(regNested2Ul);
    assert.strictEqual(regNested2Cs["padding-inline-start"], "max(1.4em, 2.3ch)", "Nested <ul> in regular chat must be compact instead of native 40px ps-10");

    const regNested3Cs = resolveProps(regNested3Ol);
    assert.strictEqual(regNested3Cs["padding-inline-start"], "max(2.05em, 3.8ch)", "Nested <ol> must stay aligned inside parent bullet without colliding");

    assert.strictEqual(resolveProps(regH1)["margin-top"], "0.15em", "Leading heading after <style> must clear native !mt-6 24px void");

    // Assert task list discrimination: mixed bullet+checkbox keeps disc on normal items; pure task list stays flush
    const pureTaskCs = resolveProps(regPureTaskUl);
    assert.strictEqual(pureTaskCs["list-style-type"], "none");
    assert.strictEqual(pureTaskCs["padding-inline-start"], "0.15em");
    assert.strictEqual(resolveProps(regPureNestedTaskUl)["padding-inline-start"], "max(1.35em, 2.2ch)", "Nested task list must avoid 40px ps-10 jump");

    const mixedUlCs = resolveProps(regMixedUl);
    assert.strictEqual(mixedUlCs["list-style-type"], "disc", "Mixed ul.contains-task-list must keep bullets for regular <li> items");
    assert.strictEqual(mixedUlCs["padding-inline-start"], "max(1.55em, 2.6ch)");
    assert.strictEqual(resolveProps(regMixedTaskLi)["list-style-type"], "none", "Checkbox item inside mixed list must hide its ::marker");

    // Assert Preview card list indent & single-frame <pre> / .rounded-xl / .code-block polish
    assert.strictEqual(resolveProps(prevTopOl)["padding-inline-start"], "max(2.35em, 4.5ch)", "Preview card top <ol> must give 2-digit markers room inside card border");
    assert.strictEqual(resolveProps(prevH1)["margin-top"], "0.15em", "Preview opening heading must not leave 24px gap below card header");

    const prevPreCs = resolveProps(prevPre);
    assert.strictEqual(prevPreCs["background-color"], "transparent", "Outer <pre> wrapper around .rounded-xl card must not draw a duplicate background");
    assert.strictEqual(prevPreCs["border"], "none", "Outer <pre> wrapper around .rounded-xl card must not draw a duplicate border");
    assert.strictEqual(resolveProps(directCardInPlanner)["border"], "none", "Wrapped <pre> directly under planner-response-text must also avoid double border");
    assert.strictEqual(resolveProps(bareProsePre)["background-color"], "var(--agy-surface-card)", "Bare .prose <pre> without .rounded-xl wrapper must keep its card surface");

    const prevCardCs = resolveProps(prevCard);
    assert.strictEqual(prevCardCs["background-color"], "var(--agy-surface-card)");
    assert.strictEqual(prevCardCs["border"], "1px solid var(--agy-border)");
    assert.strictEqual(prevCardCs["overflow"], "clip", "Card uses overflow: clip so header rounds cleanly without breaking sticky table menus");

    const prevNestedJsCs = resolveProps(prevNestedJsCard);
    assert.strictEqual(prevNestedJsCs["backdrop-filter"], "none", "Nested fenced card inside Preview must skip stacked backdrop-filter");
    assert.strictEqual(prevNestedJsCs["background-color"], "var(--agy-card-bg)");

    const innerCodeCs = resolveProps(prevCodeBlockInner);
    assert.strictEqual(innerCodeCs["background-color"], "transparent", "Inner .code-block inside .rounded-xl must not draw a 3rd box");
    assert.strictEqual(innerCodeCs["border"], "none");

    // Assert UI list isolation (breadcrumbs, conversation navigator, ARIA menus, <nav> never receive markdown overrides)
    assert.deepStrictEqual(resolveProps(breadcrumbOl, parsedMdOnly), {}, "Breadcrumb <ol class='list-none'> must never be matched by markdown overrides");
    assert.deepStrictEqual(resolveProps(convNavOl, parsedMdOnly), {}, "Conversation navigator <ol class='list-none'> inside [data-main-content-body] must never be matched");
    assert.deepStrictEqual(resolveProps(menuList, parsedMdOnly), {}, "Menu <ul role='menu'> must never be matched by markdown overrides");
    assert.deepStrictEqual(resolveProps(insideMdNavUl, parsedMdOnly), {}, "<ul> inside <nav> must stay isolated from markdown list overrides");
})();

const runDefaultIsolationAsyncSuite = async () => {
    console.log("[36/36] Testing Default Profile Isolation Mode (paths, main, winIsolation, agyAccounts, agyTabManager, LS, HTTP & Picker)...");
    const { EventEmitter } = require("events");
    const tmpAppData = fs.mkdtempSync(path.join(os.tmpdir(), "agy-def-iso-"));
    try {
        // 1. paths.js: native default vs isolated default
        {
            const prevPathsLoad = Module._load;
            Module._load = function (request, parent, isMain) {
                if (request === "electron") {
                    return { app: { getPath: (k) => (k === "logs" ? path.join(tmpAppData, "logs") : tmpAppData), isPackaged: false, getName: () => "Antigravity" } };
                }
                if (request === "./constants") return { LS_LOG_FILE_NAME: "language_server.log" };
                return prevPathsLoad.apply(this, arguments);
            };
            try {
                const pathsFile = path.join(ROOT, "customization/patched_system/paths.js");
                delete require.cache[require.resolve(pathsFile)];
                const pathsMod = require(pathsFile);

                assert.strictEqual(pathsMod.isDefaultProfileIsolated(), false, "Default profile must start native when agy_accounts.json is absent");
                assert.strictEqual(pathsMod.getGeminiDirForProfile("default"), path.join(os.homedir(), ".gemini"));
                assert.strictEqual(
                    pathsMod.getGeminiDirForProfile("default", path.join(os.homedir(), ".gemini-profiles", "default")),
                    path.join(os.homedir(), ".gemini"),
                    "Native default must ignore explicitDir"
                );
                assert.strictEqual(pathsMod.isGeminiProfileReady("default"), true);
                assert.strictEqual(path.basename(pathsMod.getLsLogPath("default")), "language_server.log");

                const isoModeOnDisk = process.platform === "win32" ? "winuser" : "profile";
                fs.writeFileSync(
                    path.join(tmpAppData, "agy_accounts.json"),
                    JSON.stringify([{ id: "default", isolationMode: isoModeOnDisk, winUser: process.platform === "win32" ? "AgyAcc_7505d64a" : "" }]),
                    "utf8"
                );
                pathsMod.invalidateDefaultIsolationCache();

                assert.strictEqual(pathsMod.isDefaultProfileIsolated(), true, "isDefaultProfileIsolated must reflect agy_accounts.json");
                const isoDir = pathsMod.getGeminiDirForProfile("default");
                assert.notStrictEqual(isoDir, path.join(os.homedir(), ".gemini"), "Isolated default must never use ~/.gemini");
                if (process.platform === "win32") {
                    assert.strictEqual(isoDir, path.join("C:\\ProgramData\\AntigravityAccounts", "default", ".gemini"));
                } else {
                    assert.strictEqual(isoDir, path.join(os.homedir(), ".gemini-profiles", "default"));
                }
                assert.strictEqual(
                    pathsMod.getGeminiDirForProfile("", os.homedir()),
                    isoDir,
                    "Isolated default must reject out-of-sandbox explicitDir"
                );
                assert.strictEqual(path.basename(pathsMod.getLsLogPath("default")), "language_server_default.log");
            } finally {
                Module._load = prevPathsLoad;
                try { fs.unlinkSync(path.join(tmpAppData, "agy_accounts.json")); } catch {}
            }
        }

        // 2. agyWinUserIsolation: default username & provisioning sync check
        {
            const winIso = require(path.join(ROOT, "customization/modules/agyWinUserIsolation.js"));
            const defWinUser = winIso.buildWinUsername("default");
            assert(/^AgyAcc_[a-f0-9]{8}$/.test(defWinUser), `Invalid default winUser: ${defWinUser}`);
            assert(defWinUser.length <= 20, "Default winUser must fit Windows SAM limit");
            assert.strictEqual(winIso.isIsolatedAccountProvisionedSync("default", ""), false, "Empty winUser must not report default as provisioned");
            assert.strictEqual(
                winIso.getIsolatedGeminiDir("default"),
                path.join("C:\\ProgramData\\AntigravityAccounts", "default", ".gemini")
            );
        }

        // 3. agyAccounts: serializeAccount, setDefaultAccountIsolation (enable/disable), grantFolderAccessForAccount, deleteAccount guard
        {
            const prevAccLoad = Module._load;
            let clearedStorage = 0;
            let clearedCache = 0;
            let closedTabCount = 0;
            let stoppedLsCount = 0;
            let grantedCalls = [];
            let removedWinUsers = [];

            const mockWinIso = {
                getIsolatedGeminiDir: (id) => path.join("C:\\ProgramData\\AntigravityAccounts", id, ".gemini"),
                isIsolatedAccountProvisionedSync: (_id, wu) => Boolean(wu),
                provisionIsolatedAccount: async (id) => ({
                    ok: true,
                    winUser: "AgyAcc_7505d64a",
                    geminiDir: path.join(tmpAppData, "progdata", id, ".gemini"),
                }),
                removeIsolatedAccount: async (_id, wu) => {
                    removedWinUsers.push(wu);
                    return { ok: true };
                },
                grantWorkspaceAccess: async (wu, dir) => {
                    grantedCalls.push({ wu, dir });
                    return { ok: true };
                },
            };

            const pathsFile = path.join(ROOT, "customization/patched_system/paths.js");
            Module._load = function (request, parent, isMain) {
                if (request === "electron") {
                    return {
                        app: { getPath: () => tmpAppData, getVersion: () => "2.36.0", isPackaged: false },
                        session: {
                            fromPartition: (part) => {
                                assert.strictEqual(part, "persist:agy_default");
                                return {
                                    clearStorageData: async () => { clearedStorage++; },
                                    clearCache: async () => { clearedCache++; },
                                };
                            },
                        },
                    };
                }
                if (request === "./constants") return { LS_LOG_FILE_NAME: "language_server.log" };
                if (request === "./agyWinUserIsolation") return mockWinIso;
                if (request === "./agyTabManager") {
                    return {
                        hasMainWindow: () => true,
                        closeAccountTab: async (id) => { if (id === "default") closedTabCount++; return { ok: true }; },
                        getActiveAccountId: () => "default",
                        getOpenAccountIds: () => [],
                        getViewMode: () => "picker",
                    };
                }
                if (request === "./languageServer") {
                    return {
                        getRunningProfiles: () => [],
                        stopProfileServer: async (id) => { if (id === "default") stoppedLsCount++; return { ok: true }; },
                    };
                }
                return prevAccLoad.apply(this, arguments);
            };
            try {
                delete require.cache[require.resolve(pathsFile)];
                const pathsMod = require(pathsFile);
                const accPath = path.join(ROOT, "customization/modules/agyAccounts.js");
                delete require.cache[require.resolve(accPath)];
                const accMod = require(accPath);

                const nativeDef = accMod.serializeAccount({ id: "default", email: "user@example.com" });
                assert.strictEqual(nativeDef.isolationMode, "native");
                assert.strictEqual(nativeDef.winUser, "");
                assert.strictEqual(accMod.isAccountIsolated(nativeDef), false);

                accMod.saveAccounts([nativeDef]);
                const skipGrantNative = await accMod.grantFolderAccessForAccount("default", "D:\\Work\\Repo");
                assert.strictEqual(skipGrantNative.skipped, true, "Native default must skip workspace ACL grant");
                assert.strictEqual(grantedCalls.length, 0);

                // Enable isolation for default
                const enRes = await accMod.setDefaultAccountIsolation(true);
                assert.strictEqual(enRes.ok, true);
                assert.strictEqual(enRes.isolated, true);
                assert(closedTabCount >= 1 && stoppedLsCount >= 1, "Enabling isolation must close active default tab and stop LS");
                assert.strictEqual(pathsMod.isDefaultProfileIsolated(), true, "pathsMod cache must invalidate immediately");

                const isoDef = accMod.getAccountById("default");
                assert.strictEqual(isoDef.isolated, true);
                assert.strictEqual(isoDef.email, "", "Stale native email must be cleared when switching to isolated mode");
                if (process.platform === "win32") {
                    assert.strictEqual(isoDef.isolationMode, "winuser");
                    assert.strictEqual(isoDef.winUser, "AgyAcc_7505d64a");
                    const doGrantIso = await accMod.grantFolderAccessForAccount("default", "D:\\Work\\Repo");
                    assert.strictEqual(doGrantIso.ok, true);
                    assert.deepStrictEqual(grantedCalls[0], { wu: "AgyAcc_7505d64a", dir: "D:\\Work\\Repo" });
                }

                // deleteAccount("default") must remain forbidden
                const delDef = await accMod.deleteAccount("default", "default", true);
                assert.strictEqual(delDef.ok, false);
                assert.strictEqual(delDef.error, "cannot_delete_default");

                // Disable isolation (revert to native) + concurrency guard check
                let slowProvisionCalls = 0;
                mockWinIso.provisionIsolatedAccount = async (id) => {
                    slowProvisionCalls++;
                    await new Promise((r) => setTimeout(r, 30));
                    return { ok: true, winUser: "AgyAcc_7505d64a", geminiDir: path.join(tmpAppData, "progdata", id, ".gemini") };
                };
                const disRes = await accMod.setDefaultAccountIsolation(false, { purgeData: true });
                assert.strictEqual(disRes.ok, true);
                assert.strictEqual(disRes.isolated, false);
                assert.strictEqual(disRes.isolationMode, "native");
                assert.strictEqual(clearedStorage, 1, "Reverting default to native must clear persist:agy_default storage");
                assert.strictEqual(clearedCache, 1, "Reverting default to native must clear persist:agy_default cache");
                if (process.platform === "win32") {
                    assert.deepStrictEqual(removedWinUsers, ["AgyAcc_7505d64a"]);
                }
                assert.strictEqual(pathsMod.isDefaultProfileIsolated(), false);

                // Concurrent setDefaultAccountIsolation calls must serialize/reject second call with error="busy"
                const p1 = accMod.setDefaultAccountIsolation(true);
                const p2 = accMod.setDefaultAccountIsolation(false);
                const [r1, r2] = await Promise.all([p1, p2]);
                assert.strictEqual(r1.ok, true);
                assert.strictEqual(r2.ok, false);
                assert.strictEqual(r2.error, "busy");
                assert.strictEqual(slowProvisionCalls, 1, "Concurrent calls must not trigger duplicate provisioning");

                // Revert with empty winUser still cleans up credentials/marker via removeIsolatedAccount("default", "")
                removedWinUsers = [];
                accMod.mutateAccounts((fresh) => {
                    const def = fresh.find((a) => a.id === "default");
                    if (def) { def.isolationMode = "legacy"; def.winUser = ""; }
                });
                const disLegacy = await accMod.setDefaultAccountIsolation(false, { purgeData: true });
                assert.strictEqual(disLegacy.ok, true);
                assert.deepStrictEqual(removedWinUsers, [""], "Disabling legacy/partial default must still invoke removeIsolatedAccount cleanup");
            } finally {
                Module._load = prevAccLoad;
            }
        }

        // 4. agyTabManager: partition, session proxy & openOrActivateAccount for isolated default
        {
            let defIsolated = false;
            const createdViewOpts = [];
            const ensureCalls = [];
            const proxyCalls = [];
            const defaultSession = { name: "defaultSession", setProxy: async (cfg) => proxyCalls.push({ def: cfg }), closeAllConnections: async () => {} };
            const isolatedDefaultSession = { name: "persist:agy_default", setProxy: async (cfg) => proxyCalls.push({ iso: cfg }), closeAllConnections: async () => {} };

            const prevTmLoad = Module._load;
            const tmStubs = {
                electron: {
                    BaseWindow: class {
                        constructor() { this.contentView = { addChildView() {}, removeChildView() {}, on() {}, off() {} }; }
                        isDestroyed() { return false; }
                        isMinimized() { return false; }
                        restore() {} show() {} focus() {} setTitle() {}
                        getContentSize() { return [1200, 800]; }
                        on() {} off() {}
                    },
                    WebContentsView: class {
                        constructor(opts) {
                            createdViewOpts.push(opts);
                            this.webContents = {
                                id: Math.floor(Math.random() * 100000),
                                isDestroyed: () => false,
                                destroy() {}, close() {},
                                loadURL: async () => {},
                                executeJavaScript: async () => {},
                                setWindowOpenHandler() {},
                                removeAllListeners() {},
                                on() {}, once() {}, off() {},
                                getURL: () => "https://127.0.0.1:5000/",
                                focus() {},
                            };
                        }
                        setVisible() {} setBounds() {} setBackgroundColor() {}
                    },
                    View: class {},
                    app: { getPath: () => tmpAppData, getName: () => "Antigravity", getVersion: () => "2.36.0", quit() {} },
                    session: {
                        defaultSession,
                        fromPartition: (part) => (part === "persist:agy_default" ? isolatedDefaultSession : { name: part, closeAllConnections: async () => {} }),
                    },
                },
                "./constants": { WINDOW_ORIGIN: "https://127.0.0.1" },
                "./windowState": { MIN_WINDOW_WIDTH: 800, MIN_WINDOW_HEIGHT: 600, resolveInitialWindowState: () => ({ width: 1200, height: 800 }), trackWindowState() {} },
                "./utils": {
                    getHubCurtainColor: () => "#0a0b0f",
                    buildHubCurtainDataUrl: () => "data:text/html,",
                    isMacOS: () => false,
                    registerTabHostWindow() {},
                    registerWindowWebContents() {},
                    registerAccountTabWebContents() {},
                    setActiveHubViewForWindow() {},
                    setTabBarHeightForWindow() {},
                    setShowQuitConfirmation() {},
                },
                "./languageServer": {
                    setupLocalCertTrustForSession() {},
                    setActiveProfileServer() {},
                    ensureProfileServer: async (id, extra) => {
                        ensureCalls.push({ id, extra });
                        return { port: 55199, csrf: "csrf_def_iso" };
                    },
                    stopProfileServer: async () => ({ ok: true }),
                },
                "./authBootstrap": {
                    mintBootstrapTokenForInstance: async () => "btok",
                    withBootstrapTokenFragment: (u) => u,
                    redactUrlTokens: (u) => u,
                    buildLsRestartWindowUrl: (u) => u,
                },
                "./customScheme": { registerCustomSchemeHandlersForSession() {} },
                "./externalUrl": { isSameOrigin: () => true, openExternalSafely: async () => {} },
                "./debugConsole": { isDebugConsoleEnabled: () => false },
                "./keybindings": { registerKeybindings() {} },
                "./computer/previewViewers": { registerPreviewViewer() {} },
                "./wsl": { getActiveWslDistro: () => "" },
                "./actuator/mainClient": { startMainActuatorClient() {}, stopMainActuatorClient() {} },
                "./wallpaperEngine": {
                    readAppearanceConfig: () => ({}),
                    ensureLocalServer() {},
                    getLocalServerPort: () => 12345,
                    getLocalServerToken: () => "tok",
                    attachWallpaperCspToSession() {},
                    injectWallpaperUi() {},
                },
                "./agyAccounts": {
                    getAccountById: (id) => ({
                        id,
                        isolated: id === "default" ? defIsolated : true,
                        isolationMode: id === "default" ? (defIsolated ? "winuser" : "native") : "winuser",
                        isolationReady: true,
                        winUser: defIsolated ? "AgyAcc_7505d64a" : "",
                        geminiDir: defIsolated ? "C:\\ProgramData\\AntigravityAccounts\\default\\.gemini" : "",
                    }),
                    updateRuntimeState() {},
                    emitAccountsChanged() {},
                    loadAccounts: () => [],
                },
                "./agyWinUserIsolation": {
                    resolveUnlockerProxy: async () => ({ host: "127.0.0.1", port: 10809, url: "http://127.0.0.1:10809", source: "registry" }),
                },
            };
            Module._load = function (request, parent, isMain) {
                if (Object.prototype.hasOwnProperty.call(tmStubs, request)) return tmStubs[request];
                return prevTmLoad.apply(this, arguments);
            };
            try {
                const tmPath = path.join(ROOT, "customization/modules/agyTabManager.js");
                delete require.cache[require.resolve(tmPath)];
                const tm = require(tmPath);

                assert.strictEqual(tm.getPartitionForAccount("default"), undefined);
                assert.strictEqual(await tm.applyAccountSessionProxy(defaultSession, "default"), null);
                assert.strictEqual(proxyCalls.length, 0);

                defIsolated = true;
                assert.strictEqual(tm.getPartitionForAccount("default"), "persist:agy_default");
                await tm.applyAccountSessionProxy(isolatedDefaultSession, "default");
                assert.strictEqual(proxyCalls.length, 1, "Isolated default partition must route via Unlocker proxy");
                assert.deepStrictEqual(proxyCalls[0].iso, { proxyRules: "http://127.0.0.1:10809", proxyBypassRules: "localhost,127.0.0.1,::1,[::1],<local>" });

                await tm.createMainTabWindow(null);
                const openRes = await tm.openOrActivateAccount("default");
                assert.strictEqual(openRes.ok, true);
                assert.strictEqual(ensureCalls[0].extra.isolated, true);
                const tabViewOpts = createdViewOpts.find((o) => o?.webPreferences?.preload);
                assert.strictEqual(tabViewOpts?.webPreferences?.partition, "persist:agy_default", "Isolated default tab must mount in persist:agy_default partition");
            } finally {
                Module._load = prevTmLoad;
            }
        }

        // 5. Security & UI wiring checks (wallpaperEngine, agyExtras, agyShellViews, main, languageServer, ipcHandlers)
        {
            const wp = require(path.join(ROOT, "customization/modules/wallpaperEngine.js"));
            const tok = wp.getLocalServerToken();
            const shellTok = wp.getShellServerToken();
            const tabDeny = wp.validateLocalServerRequest(
                { method: "POST", headers: { host: "127.0.0.1:12345", "x-agy-token": tok } },
                new URL("http://127.0.0.1:12345/accounts/default-isolation"),
                { serverPort: 12345, token: tok, shellToken: shellTok, resolveProfileToken: wp.getProfileIdForToken }
            );
            assert.strictEqual(tabDeny.ok, false);
            assert.strictEqual(tabDeny.status, 403, "Tab token must be rejected on /accounts/default-isolation");

            const shellAllow = wp.validateLocalServerRequest(
                { method: "POST", headers: { host: "127.0.0.1:12345", "x-agy-token": shellTok } },
                new URL("http://127.0.0.1:12345/accounts/default-isolation"),
                { serverPort: 12345, token: tok, shellToken: shellTok, resolveProfileToken: wp.getProfileIdForToken }
            );
            assert.strictEqual(shellAllow.ok, true);
            assert.strictEqual(shellAllow.authRole, "shell");

            const extrasMod = require(path.join(ROOT, "customization/modules/agyExtras.js"));
            const callExtras = (urlPath, rawBody) => new Promise((resolve) => {
                const req = new EventEmitter();
                req.method = "POST";
                req.headers = { host: "127.0.0.1:12345", "content-type": "application/json", "x-agy-token": shellTok };
                req.destroy = () => {};
                const res = {
                    status: 0, headersSent: false, writableEnded: false, destroyed: false, body: "",
                    writeHead(code) { this.status = code; this.headersSent = true; },
                    end(chunk = "") { this.body += String(chunk); this.writableEnded = true; resolve(this); },
                };
                extrasMod.handleExtrasRequest(new URL(`http://127.0.0.1:12345${urlPath}`), req, res, 12345, null, { authRole: "shell" });
                req.emit("data", Buffer.from(rawBody));
                req.emit("end");
            });
            const badIso = await callExtras("/accounts/default-isolation", JSON.stringify({ enabled: "yes" }));
            assert.strictEqual(badIso.status, 400, "/accounts/default-isolation must validate boolean enabled");

            const shellSrc = fs.readFileSync(path.join(ROOT, "customization/modules/agyShellViews.js"), "utf8");
            assert(shellSrc.includes("/accounts/default-isolation"), "Picker UI must wire /accounts/default-isolation");
            assert(shellSrc.includes("confirmDefaultIso"), "Picker UI must guard default isolation toggle with confirmation");
            assert(shellSrc.includes('e.key === "Escape"') && shellSrc.includes("confirmDefaultIso = false"), "Picker UI must allow Escape to cancel confirmation");

            const extrasSrc = fs.readFileSync(path.join(ROOT, "customization/modules/agyExtras.js"), "utf8");
            assert(extrasSrc.includes('isolated: typeof saved.isolated === "boolean"'), "agyExtras updateAccountButtonUi must forward isolated flag for default subtitle");

            const mainSrc = fs.readFileSync(path.join(ROOT, "customization/patched_system/main.js"), "utf8");
            assert(mainSrc.includes("isDefaultProfileIsolated"), "main.js must support --agy-profile=default userData isolation when enabled");

            const lsSrc = fs.readFileSync(path.join(ROOT, "customization/patched_system/languageServer.js"), "utf8");
            assert(lsSrc.includes("isDefaultProfileIsolated"), "languageServer.js must support isolated default LS launch");
            assert(lsSrc.includes("await winIsolation.ensureAccountNetworkBridge(profileKey)"), "LS startup must start/reuse per-account Smart Network Bridge");
            assert(lsSrc.includes("proxy: launchProxy"), "isolated LS runner must receive the resolved proxy snapshot");
            assert(lsSrc.includes("!useWinIsolation && launchProxy && typeof winIsolation.applyProxyEnv === 'function'"), "native & non-Windows LS must also receive Smart Network Bridge proxy routing");
            assert(lsSrc.includes("winIsolation.applyProxyEnv(env, launchProxy)"), "native default LS must export proxy variables to the Go server");

            const ipcSrc = fs.readFileSync(path.join(ROOT, "customization/patched_system/ipcHandlers.js"), "utf8");
            assert(!ipcSrc.includes("accId !== 'default'"), "ipcHandlers.js must allow workspace folder access grant for isolated default");
        }
    } finally {
        fs.rmSync(tmpAppData, { recursive: true, force: true });
    }
};

const runBrowserHoleChromeSuite = async () => {
    console.log("[37/37] Testing built-in browser viewport punch-hole, header chrome styling & tab WCV cleanup...");
    const wpBrowser = require(path.join(ROOT, "customization/modules/wallpaperEngine.js"));
    const builtCss37 = wpBrowser.buildInjectedCss(wpBrowser.BASE_THEME);
    const builtJs37 = wpBrowser.buildInjectedJs("default", wpBrowser.BASE_THEME, 0, "");

    assert.doesNotThrow(() => new vm.Script(builtJs37), "wallpaperEngine buildInjectedJs must compile cleanly with zero syntax/template bugs");
    assert(!builtCss37.includes(":has([data-agy-browser-hole-active"), "Built CSS must never use :has() pane invalidation for browser holes");
    for (const needle of [
        '[data-agy-browser-hole-active="1"]',
        '[data-agy-browser-hole-anc="1"]',
        '[data-agy-browser-chrome="1"]',
        '[data-agy-browser-bar]',
        '[data-agy-browser-tab="active"]',
        '[data-agy-browser-tab="inactive"]',
        '[data-agy-browser-omnibox="1"]',
    ]) {
        assert(builtCss37.includes(needle), `Built CSS must contain browser rule selector: ${needle}`);
    }

    const matchSingle37 = (el, raw) => {
        if (!el || el.nodeType !== 1 || !raw) return false;
        let s = raw.trim();
        if (!s) return false;
        const notParts = [];
        s = s.replace(/:not\(([^()]*)\)/g, (_, inner) => {
            notParts.push(inner.trim());
            return "";
        });
        for (const np of notParts) {
            if (np && matchSingle37(el, np)) return false;
        }
        const attrRe = /\[([^\]=*^$~|]+)(?:(\*?=)"([^"]*)")?\]/g;
        let m;
        while ((m = attrRe.exec(s)) !== null) {
            const attrName = m[1].trim();
            const op = m[2];
            const val = m[3];
            const actual = el.getAttribute(attrName);
            if (op === "=") {
                if (actual !== val) return false;
            } else if (op === "*=") {
                if (typeof actual !== "string" || !actual.includes(val)) return false;
            } else {
                if (actual === null) return false;
            }
        }
        const cleaned = s.replace(attrRe, "").trim();
        if (!cleaned) return true;
        const tokens = cleaned.match(/(?:[#.][A-Za-z0-9_-]+|^[A-Za-z0-9_-]+)/g) || [];
        if (tokens.length === 0) return false;
        for (const tok of tokens) {
            if (tok.startsWith("#")) {
                if (el.id !== tok.slice(1)) return false;
            } else if (tok.startsWith(".")) {
                if (!el.classList.contains(tok.slice(1))) return false;
            } else {
                if (el.tagName !== tok.toUpperCase()) return false;
            }
        }
        return true;
    };
    const matchChain37 = (el, clause) => {
        const parts = clause.trim().split(/\s+/).filter(Boolean);
        if (parts.length === 0) return false;
        if (!matchSingle37(el, parts[parts.length - 1])) return false;
        let cur = el.parentElement;
        for (let i = parts.length - 2; i >= 0; i--) {
            while (cur && !matchSingle37(cur, parts[i])) cur = cur.parentElement;
            if (!cur) return false;
            cur = cur.parentElement;
        }
        return true;
    };
    const matchesSel37 = (el, sel) => {
        if (!el || el.nodeType !== 1 || !sel) return false;
        return sel.split(",").some((part) => part.trim() && matchChain37(el, part));
    };

    const mkDom37 = (tag, opts = {}) => {
        const attrs = { ...(opts.attrs || {}) };
        const classSet = new Set(opts.classes || (attrs.class ? String(attrs.class).split(/\s+/).filter(Boolean) : []));
        const inlineMap = new Map();
        const htmlStubs = new Map();
        let rawHtml = "";
        const styleObj = {
            setProperty(k, v) { inlineMap.set(k, String(v)); },
            removeProperty(k) { inlineMap.delete(k); },
            getPropertyValue(k) { return inlineMap.get(k) || ""; },
            display: opts.display || "",
            cssText: "",
        };
        const el = {
            nodeType: 1,
            tagName: tag.toUpperCase(),
            children: [],
            parentElement: null,
            _rect: { left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0, ...(opts.rect || {}) },
            _computed: { display: opts.display || "block", visibility: "visible", backgroundColor: opts.bg || "rgba(0, 0, 0, 0)", color: "rgb(240, 240, 240)" },
            style: styleObj,
            dataset: {},
            textContent: opts.text || "",
            get innerHTML() { return rawHtml; },
            set innerHTML(v) {
                rawHtml = String(v || "");
                htmlStubs.clear();
                for (const m of rawHtml.matchAll(/id="([^"]+)"/g)) {
                    if (!htmlStubs.has(m[1])) {
                        const stub = mkDom37("div", { id: m[1] });
                        stub.parentElement = el;
                        htmlStubs.set(m[1], stub);
                    }
                }
            },
            get className() { return Array.from(classSet).join(" "); },
            set className(v) { classSet.clear(); String(v || "").split(/\s+/).filter(Boolean).forEach((c) => classSet.add(c)); },
            get id() { return attrs.id || ""; },
            set id(v) { attrs.id = String(v); },
            get previousElementSibling() {
                if (!this.parentElement) return null;
                const i = this.parentElement.children.indexOf(this);
                return i > 0 ? this.parentElement.children[i - 1] : null;
            },
            classList: {
                add: (...c) => c.forEach((x) => classSet.add(x)),
                remove: (...c) => c.forEach((x) => classSet.delete(x)),
                contains: (c) => classSet.has(c),
                toggle: (c, f) => (f === undefined ? (classSet.has(c) ? (classSet.delete(c), false) : (classSet.add(c), true)) : (f ? (classSet.add(c), true) : (classSet.delete(c), false))),
            },
            getAttribute: (k) => (k === "class" ? Array.from(classSet).join(" ") : (Object.prototype.hasOwnProperty.call(attrs, k) ? String(attrs[k]) : null)),
            setAttribute: (k, v) => {
                attrs[k] = String(v);
                if (k === "class") el.className = v;
            },
            removeAttribute: (k) => { delete attrs[k]; },
            hasAttribute: (k) => Object.prototype.hasOwnProperty.call(attrs, k),
            appendChild(c) { c.parentElement = this; this.children.push(c); return c; },
            append(...nodes) { for (const n of nodes) { if (n && typeof n === "object") this.appendChild(n); } },
            prepend(...nodes) { for (let i = nodes.length - 1; i >= 0; i--) { const n = nodes[i]; if (n && typeof n === "object") { n.parentElement = this; this.children.unshift(n); } } },
            remove() { if (this.parentElement) { const idx = this.parentElement.children.indexOf(this); if (idx >= 0) this.parentElement.children.splice(idx, 1); this.parentElement = null; } },
            contains(node) { let c = node; while (c) { if (c === this) return true; c = c.parentElement; } return false; },
            get parentNode() { return this.parentElement; },
            getContext() { return null; },
            play() { return Promise.resolve(); },
            pause() {},
            addEventListener() {},
            removeEventListener() {},
            getBoundingClientRect() {
                const r = this._rect;
                const w = Number.isFinite(r.width) ? r.width : Math.max(0, (r.right || 0) - (r.left || 0));
                const h = Number.isFinite(r.height) ? r.height : Math.max(0, (r.bottom || 0) - (r.top || 0));
                return { left: r.left || 0, top: r.top || 0, width: w, height: h, right: Number.isFinite(r.right) ? r.right : ((r.left || 0) + w), bottom: Number.isFinite(r.bottom) ? r.bottom : ((r.top || 0) + h) };
            },
            matches(s) { return matchesSel37(this, s); },
            closest(s) {
                let c = this;
                while (c && c.nodeType === 1) {
                    if (c.matches(s)) return c;
                    c = c.parentElement;
                }
                return null;
            },
            querySelectorAll(s) {
                const out = [];
                const walk = (n) => {
                    for (const ch of n.children || []) {
                        if (ch.matches && ch.matches(s)) out.push(ch);
                        walk(ch);
                    }
                };
                walk(this);
                for (const stub of htmlStubs.values()) {
                    if (stub.matches && stub.matches(s) && !out.includes(stub)) out.push(stub);
                }
                return out;
            },
            querySelector(s) {
                const found = this.querySelectorAll(s)[0];
                if (found) return found;
                for (const ch of this.children || []) {
                    const sub = ch.querySelector && ch.querySelector(s);
                    if (sub) return sub;
                }
                return null;
            },
            attachShadow() {
                const sr = mkDom37("shadow-root");
                sr.getElementById = (id) => sr.querySelector("#" + id);
                this.shadowRoot = sr;
                return sr;
            },
        };
        if (opts.id) attrs.id = opts.id;
        return el;
    };

    const html37 = mkDom37("html", { rect: { left: 0, top: 0, width: 1280, height: 800, right: 1280, bottom: 800 } });
    html37.clientWidth = 1280;
    html37.clientHeight = 800;
    const head37 = mkDom37("head");
    const body37 = mkDom37("body", { rect: { left: 0, top: 0, width: 1280, height: 800, right: 1280, bottom: 800 } });
    html37.appendChild(head37);
    html37.appendChild(body37);

    const wpLayer37 = mkDom37("div", { id: "agy-wallpaper-layer", rect: { left: 0, top: 0, width: 1280, height: 800, right: 1280, bottom: 800 } });
    body37.appendChild(wpLayer37);

    const split37 = mkDom37("div", { attrs: { "data-split-panes": "true" }, rect: { left: 0, top: 0, width: 1280, height: 800, right: 1280, bottom: 800 } });
    body37.appendChild(split37);

    // Left pane: Chat
    const chatShell37 = mkDom37("div", { classes: ["agy-inset-shell"], rect: { left: 0, top: 0, width: 640, height: 800, right: 640, bottom: 800 } });
    const chatBody37 = mkDom37("div", { attrs: { "data-main-content-body": "true" }, rect: { left: 0, top: 0, width: 640, height: 800, right: 640, bottom: 800 } });
    chatShell37.appendChild(chatBody37);
    split37.appendChild(chatShell37);

    // Right pane: Built-in browser (two-row header + viewport hole + stray editor marker)
    const browserPane37 = mkDom37("div", { attrs: { "data-tiling-pane": "true" }, classes: ["agy-inset-shell"], rect: { left: 640, top: 0, width: 640, height: 800, right: 1280, bottom: 800 } });
    const browserInner37 = mkDom37("div", { rect: { left: 640, top: 0, width: 640, height: 800, right: 1280, bottom: 800 } });
    const headerWrap37 = mkDom37("div", { rect: { left: 640, top: 0, width: 640, height: 76, right: 1280, bottom: 76 } });
    const tabsRow37 = mkDom37("div", { rect: { left: 640, top: 0, width: 640, height: 36, right: 1280, bottom: 36 } });
    const activeTab37 = mkDom37("button", { attrs: { "aria-selected": "true" }, text: "FurMark2 download...", bg: "rgba(255, 255, 255, 0.14)", rect: { left: 648, top: 4, width: 170, height: 28, right: 818, bottom: 32 } });
    const inactiveTab37 = mkDom37("button", { attrs: { "aria-selected": "false" }, text: "Docs Tab", bg: "rgba(255, 255, 255, 0.25)", rect: { left: 822, top: 4, width: 110, height: 28, right: 932, bottom: 32 } });
    const newTabBtn37 = mkDom37("button", { attrs: { "aria-label": "New tab" }, text: "+", rect: { left: 936, top: 4, width: 28, height: 28, right: 964, bottom: 32 } });
    tabsRow37.appendChild(activeTab37);
    tabsRow37.appendChild(inactiveTab37);
    tabsRow37.appendChild(newTabBtn37);

    const navRow37 = mkDom37("div", { rect: { left: 640, top: 36, width: 640, height: 40, right: 1280, bottom: 76 } });
    const backBtn37 = mkDom37("button", { attrs: { "aria-label": "Back" }, text: "<", rect: { left: 648, top: 42, width: 28, height: 28, right: 676, bottom: 70 } });
    const fwdBtn37 = mkDom37("button", { attrs: { "aria-label": "Forward" }, text: ">", rect: { left: 678, top: 42, width: 28, height: 28, right: 706, bottom: 70 } });
    const reloadBtn37 = mkDom37("button", { attrs: { "aria-label": "Reload" }, text: "R", rect: { left: 708, top: 42, width: 28, height: 28, right: 736, bottom: 70 } });
    const omniboxPill37 = mkDom37("div", { classes: ["flex", "items-center", "rounded-md", "border"], rect: { left: 744, top: 40, width: 520, height: 32, right: 1264, bottom: 72 } });
    const urlInput37 = mkDom37("input", { attrs: { type: "text", value: "geeks3d.com/dl/sh..." }, rect: { left: 768, top: 44, width: 360, height: 24, right: 1128, bottom: 68 } });
    const dlBtn37 = mkDom37("button", { attrs: { "aria-label": "Download" }, text: "DL", rect: { left: 1140, top: 44, width: 24, height: 24, right: 1164, bottom: 68 } });
    const camBtn37 = mkDom37("button", { attrs: { "aria-label": "Screenshot" }, text: "SC", rect: { left: 1170, top: 44, width: 24, height: 24, right: 1194, bottom: 68 } });
    omniboxPill37.appendChild(urlInput37);
    omniboxPill37.appendChild(dlBtn37);
    omniboxPill37.appendChild(camBtn37);
    navRow37.appendChild(backBtn37);
    navRow37.appendChild(fwdBtn37);
    navRow37.appendChild(reloadBtn37);
    navRow37.appendChild(omniboxPill37);

    headerWrap37.appendChild(tabsRow37);
    headerWrap37.appendChild(navRow37);

    const holeWrap37 = mkDom37("div", { rect: { left: 640, top: 76, width: 640, height: 724, right: 1280, bottom: 800 } });
    const holeEl37 = mkDom37("div", { attrs: { "data-browser-hole": "true" }, rect: { left: 640, top: 76, width: 640, height: 724, right: 1280, bottom: 800 } });
    // Even if an editor/file-viewer marker lives in the pane tree, it must never paint an opaque editor backdrop over an active browser hole
    const strayMarker37 = mkDom37("div", { classes: ["file-viewer-root"], rect: { left: 640, top: 76, width: 0, height: 0, right: 640, bottom: 76 } });
    holeWrap37.appendChild(holeEl37);
    browserInner37.appendChild(headerWrap37);
    browserInner37.appendChild(holeWrap37);
    browserInner37.appendChild(strayMarker37);
    browserPane37.appendChild(browserInner37);
    split37.appendChild(browserPane37);

    const doc37 = {
        documentElement: html37,
        head: head37,
        body: body37,
        visibilityState: "visible",
        hidden: false,
        createElement: (t) => mkDom37(t),
        getElementById: (id) => html37.querySelector("#" + id),
        querySelectorAll: (s) => html37.querySelectorAll(s),
        querySelector: (s) => html37.querySelector(s),
        addEventListener() {},
    };
    let resizeObsInstance37 = null;
    const sb37 = vm.createContext({
        window: { addEventListener() {}, dispatchEvent() {}, innerWidth: 1280, innerHeight: 800, matchMedia: () => ({ matches: false, addEventListener() {} }) },
        document: doc37,
        getComputedStyle: (el) => el?._computed || { display: "block", visibility: "visible", backgroundColor: "rgba(0,0,0,0)", color: "rgb(240,240,240)" },
        localStorage: { getItem: () => null, setItem() {} },
        fetch: () => Promise.resolve({ json: () => Promise.resolve({ videos: [], fonts: [] }) }),
        EventSource: function () { return { addEventListener() {}, close() {} }; },
        MutationObserver: function () { return { observe() {}, disconnect() {} }; },
        ResizeObserver: function (cb) { resizeObsInstance37 = { cb, observed: [], observe(el) { this.observed.push(el); }, disconnect() {} }; return resizeObsInstance37; },
        CustomEvent: function (t, o) { this.type = t; this.detail = o && o.detail; },
        setTimeout: () => 0,
        clearTimeout() {},
        setInterval: () => 0,
        clearInterval() {},
        requestAnimationFrame: (fn) => fn(),
        Date, Math, Number, String, Boolean, Array, Object, Set, Map, JSON, Promise, RegExp, encodeURIComponent, parseInt, parseFloat,
    });
    sb37.window.document = doc37;
    sb37.self = sb37.window;
    vm.runInContext(builtJs37, sb37);

    const api37 = sb37.window.__agyThemeApi;
    assert(api37 && typeof api37.syncBrowserUi === "function", "__agyThemeApi must expose syncBrowserUi");
    assert(resizeObsInstance37 && resizeObsInstance37.observed.includes(holeEl37), "ResizeObserver must attach to active [data-browser-hole]");

    api37.syncBrowserUi();
    api37.syncEditorPaneTags();
    api37.syncPanelSurfaces();
    api37.syncLightDarkPills(doc37, api37.computeResolvedPalette());

    // 1. Viewport punch-hole assertions
    assert.strictEqual(holeEl37.getAttribute("data-agy-browser-hole-active"), "1", "Visible [data-browser-hole] must be tagged active");
    assert.strictEqual(browserPane37.getAttribute("data-agy-browser-hole-anc"), "1", "Browser split pane ancestor must be tagged for transparency");
    assert.strictEqual(chatBody37.getAttribute("data-agy-browser-hole-anc"), null, "Chat panel must NEVER receive browser hole transparency attribute");
    assert.strictEqual(browserPane37.getAttribute("data-agy-editor-pane"), null, "Browser pane must NOT be tagged as an opaque editor pane");
    assert.strictEqual(browserInner37.getAttribute("data-agy-editor-pane"), null, "Browser inner wrapper must NOT be tagged as an opaque editor pane");
    const clipPoly37 = wpLayer37.style.getPropertyValue("clip-path");
    assert(clipPoly37.startsWith("polygon(evenodd,"), "Wallpaper layer must use polygon(evenodd, ...) punch-hole clip-path");
    for (const coord of ["640px 76px", "640px 800px", "1280px 800px", "1280px 76px"]) {
        assert(clipPoly37.includes(coord), `Wallpaper clip-path must cut out browser hole vertex: ${coord}`);
    }

    // 2. Chrome & navigation styling + no-launcher/no-pill-clobber guards
    assert.strictEqual(headerWrap37.getAttribute("data-agy-browser-chrome"), "1", "Combined header wrapper must receive data-agy-browser-chrome=1");
    assert.strictEqual(tabsRow37.getAttribute("data-agy-browser-bar"), "tabs", "Top header row must receive data-agy-browser-bar=tabs");
    assert.strictEqual(navRow37.getAttribute("data-agy-browser-bar"), "nav", "Second header row must receive data-agy-browser-bar=nav");
    assert.strictEqual(activeTab37.getAttribute("data-agy-browser-tab"), "active", "Selected browser tab must receive data-agy-browser-tab=active");
    assert.strictEqual(inactiveTab37.getAttribute("data-agy-browser-tab"), "inactive", "Unselected browser tab must receive data-agy-browser-tab=inactive");
    assert.strictEqual(newTabBtn37.getAttribute("data-agy-browser-tab"), null, "Compact '+' button must not be tagged as a browser tab");
    assert.strictEqual(omniboxPill37.getAttribute("data-agy-browser-omnibox"), "1", "URL pill wrapper must receive data-agy-browser-omnibox=1");
    assert.notStrictEqual(omniboxPill37.getAttribute("data-agy-surface-panel"), "launcher", "Browser URL bar must NOT be misclassified as a Quick Launcher panel");
    assert.notStrictEqual(navRow37.getAttribute("data-agy-surface-panel"), "launcher", "Browser nav bar must NOT be misclassified as a Quick Launcher panel");
    assert.strictEqual(inactiveTab37.getAttribute("data-agy-pill-tone"), null, "syncLightDarkPills must skip elements inside browser chrome");

    // 3. Fullscreen hole switches to inset(100%), collapsing hole clears clip-path & attributes
    holeEl37._rect = { left: 0, top: 0, width: 1280, height: 800, right: 1280, bottom: 800 };
    api37.syncBrowserHole();
    assert.strictEqual(wpLayer37.style.getPropertyValue("clip-path"), "inset(100%)", "Fullscreen browser hole must clip wallpaper layer completely via inset(100%)");

    holeEl37._rect = { left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 };
    api37.syncBrowserHole();
    assert.strictEqual(wpLayer37.style.getPropertyValue("clip-path"), "", "Collapsing [data-browser-hole] must clear #agy-wallpaper-layer clip-path");
    assert.strictEqual(holeEl37.getAttribute("data-agy-browser-hole-active"), null, "Collapsing hole must remove active attribute");
    assert.strictEqual(browserPane37.getAttribute("data-agy-browser-hole-anc"), null, "Collapsing hole must remove ancestor transparency attribute");

    // 4. agyTabManager.closeAccountTab disposes only WCV browser entries owned by closed account WebContents
    const disposedKeys37 = [];
    const createdWcIds37 = [];
    let nextWcId37 = 100;
    const registry37 = {
        entries: new Map(),
        dispose: (k) => { disposedKeys37.push(k); registry37.entries.delete(k); },
    };
    const tmModPath37 = path.join(ROOT, "customization/modules/agyTabManager.js");
    const tmStubs37 = {
        electron: {
            app: { getName: () => "Antigravity", getPath: () => os.tmpdir(), getAppPath: () => ROOT, isPackaged: false, on() {}, whenReady: async () => {}, quit() {} },
            BaseWindow: function () {
                return {
                    id: 1,
                    isDestroyed: () => false,
                    isMinimized: () => false,
                    isMaximized: () => false,
                    isFullScreen: () => false,
                    on() {},
                    once() {},
                    setTitle() {},
                    setBackgroundColor() {},
                    setMenuBarVisibility() {},
                    setAutoHideMenuBar() {},
                    setMaximizable() {},
                    setMinimizable() {},
                    maximize() {},
                    restore() {},
                    getContentBounds: () => ({ x: 0, y: 0, width: 1280, height: 800 }),
                    contentView: { children: [], addChildView() {}, removeChildView() {}, setBounds() {} },
                    setBounds() {},
                    getBounds: () => ({ width: 1280, height: 800 }),
                    show() {},
                    focus() {},
                    close() {},
                    destroy() {},
                };
            },
            WebContentsView: function () {
                const wcId = ++nextWcId37;
                createdWcIds37.push(wcId);
                return {
                    setBounds() {},
                    setBackgroundColor() {},
                    setVisible() {},
                    setBorderRadius() {},
                    webContents: {
                        id: wcId,
                        isDestroyed: () => false,
                        destroy() { this._destroyed = true; },
                        on() {},
                        once() {},
                        setMaxListeners() {},
                        focus() {},
                        getURL: () => "",
                        loadURL: async () => {},
                        loadFile: async () => {},
                        send() {},
                        setWindowOpenHandler() {},
                        session: { setProxy: async () => {}, webRequest: { onHeadersReceived() {}, onBeforeRequest() {} } },
                        input: undefined,
                    },
                };
            },
            ipcMain: { handle() {}, on() {}, removeHandler() {} },
            session: { fromPartition: () => ({ setProxy: async () => {}, webRequest: { onHeadersReceived() {}, onBeforeRequest() {} } }), defaultSession: { setProxy: async () => {} } },
            nativeTheme: { shouldUseDarkColors: true, themeSource: "dark", on() {} },
            screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1920, height: 1080 } }) },
            Menu: { buildFromTemplate: () => ({}), setApplicationMenu() {} },
        },
        "./constants": { URL_MAIN: "http://127.0.0.1:0", WINDOW_ORIGIN: "https://127.0.0.1", DEFAULT_TITLE: "Antigravity" },
        "./windowState": { MIN_WINDOW_WIDTH: 800, MIN_WINDOW_HEIGHT: 600, resolveInitialWindowState: () => ({ width: 1280, height: 800 }), trackWindowState() {} },
        "./utils": {
            isMacOS: () => false,
            isWindows: () => true,
            getLocalHubWindows: () => [],
            getAllHubWebContents: () => [],
            getHubCurtainColor: () => "#0c0e14",
            buildHubCurtainDataUrl: (c) => `data:text/html,${encodeURIComponent(c || "")}`,
            setActiveHubViewForWindow() {},
            setHubSurfaceTransparent() {},
            setTabBarHeightForWindow() {},
            clearActiveHubViewForWindow() {},
            registerTabHostWindow() {},
            registerAccountTabWebContents() {},
            registerWindowWebContents() {},
            unregisterWindowWebContents() {},
            setShowQuitConfirmation() {},
            buildAppUrl: () => "https://127.0.0.1:55111/",
            createMenu: () => ({}),
        },
        "./languageServer": {
            ensureProfileServer: async () => ({ port: 55111, csrf: "csrf_37" }),
            stopProfileServer: async () => {},
            setupLocalCertTrustForSession() {},
            setActiveProfileServer() {},
            clearActiveProfileServer() {},
        },
        "./authBootstrap": {
            setupAuth: async () => {},
            setupAuthForWebContents: async () => {},
            buildLsRestartWindowUrl: (u) => u || "https://127.0.0.1:55111/",
            mintBootstrapTokenForInstance: () => "boot_tok_37",
            redactUrlTokens: (u) => String(u || ""),
            withBootstrapTokenFragment: (u) => String(u || ""),
        },
        "./customScheme": { register: () => {}, registerCustomSchemeHandlersForSession: () => {} },
        "./externalUrl": { setup: () => {}, isSameOrigin: () => true, openExternalSafely: () => {} },
        "./debugConsole": { setup: () => {}, isDebugConsoleEnabled: () => false },
        "./keybindings": { setup: () => {}, registerKeybindings: () => {} },
        "./computer/previewViewers": { setup: () => {}, registerPreviewViewer: () => {} },
        "./wsl": { setup: () => {}, getActiveWslDistro: () => null },
        "./actuator/mainClient": { startMainActuatorClient: async () => {}, stopMainActuatorClient: async () => {} },
        "./paths": { getUserDataDir: () => os.tmpdir(), isDefaultProfileIsolated: () => false, resolveAccountPaths: () => ({ userDataDir: os.tmpdir(), lsStateDir: os.tmpdir() }) },
        "./agyWinUserIsolation": { resolveUnlockerProxy: async () => null },
        "./wallpaperEngine": {
            readAppearanceConfig: () => ({ privacyMode: false, stopServerOnTabClose: false }),
            ensureLocalServer() {},
            getLocalServerPort: () => 12345,
            getLocalServerToken: () => "tok_37",
            attachWallpaperCspToSession() {},
            injectWallpaperUi() {},
        },
        "./wcvBrowserRegistry": { wcvBrowserRegistry: registry37 },
        "./agyAccounts": {
            getAllAccounts: () => [{ id: "default" }, { id: "acc2" }],
            getAccountById: (id) => ({ id, isolationReady: true }),
            loadAccounts: () => [],
            onAccountsChanged: () => () => {},
            repairAccountIsolation: async () => ({ ok: true }),
            updateRuntimeState() {},
            emitAccountsChanged() {},
        },
    };
    const origLoad37 = Module._load;
    delete require.cache[tmModPath37];
    let tm37;
    Module._load = function (req, parent, isMain) {
        if (parent && parent.filename === tmModPath37 && Object.prototype.hasOwnProperty.call(tmStubs37, req)) {
            return tmStubs37[req];
        }
        return origLoad37.call(this, req, parent, isMain);
    };
    try {
        tm37 = require(tmModPath37);
        await tm37.createMainTabWindow(null);
        const beforeWcLen37 = createdWcIds37.length;
        const openRes37 = await tm37.openOrActivateAccount("default");
        assert(openRes37 && openRes37.ok, "openOrActivateAccount('default') must succeed in [37/37]");
        const closedWcId37 = createdWcIds37[beforeWcLen37];
        assert(closedWcId37 > 100, "Account WebContentsView must have a valid webContents.id");
        registry37.entries.set(`${closedWcId37}:br-a`, { hubSender: { id: closedWcId37 } });
        registry37.entries.set("9999:br-b", { hubSender: { id: 9999 } });
        await tm37.closeAccountTab("default", { stopServer: false });
        assert.deepStrictEqual(disposedKeys37, [`${closedWcId37}:br-a`], "closeAccountTab must dispose WCV browser entries owned by closed WebContents");
        assert(registry37.entries.has("9999:br-b"), "closeAccountTab must keep WCV browser entries owned by other accounts");
    } finally {
        Module._load = origLoad37;
        delete require.cache[tmModPath37];
    }
};

const runSmartNetworkEngineSuite = async () => {
    console.log("[38/38] Testing Network & Proxy Engine (Local Bridge, HTTP/SOCKS5+Auth, PAC, Failover & Per-Account Proxy)...");
    const net = require("net");
    const http = require("http");
    const { EventEmitter } = require("events");
    const isoModPath = path.join(ROOT, "customization/modules/agyWinUserIsolation.js");
    const iso = require(isoModPath);

    // 1. Universal proxy URL parser & redaction & Electron resolveProxy parser
    {
        const pHttp = iso.parseProxyUrl("http://alice:s3cr%40t@127.0.0.1:7890", "custom");
        assert(pHttp && pHttp.protocol === "http" && pHttp.host === "127.0.0.1" && pHttp.port === 7890);
        assert.strictEqual(pHttp.username, "alice");
        assert.strictEqual(pHttp.password, "s3cr@t");
        assert.strictEqual(pHttp.redactedUrl, "http://***@127.0.0.1:7890", "Redacted URL must hide credentials");

        const pSocks = iso.parseProxyUrl("socks5://bob:pw@proxy.example.com:10808", "custom");
        assert(pSocks && pSocks.protocol === "socks5" && pSocks.hostPort === "proxy.example.com:10808" && pSocks.isLoopback === false);

        const pSocks5h = iso.parseProxyUrl("socks5h://[::1]:2080", "custom");
        assert(pSocks5h && pSocks5h.protocol === "socks5h" && pSocks5h.host === "::1" && pSocks5h.port === 2080 && pSocks5h.isLoopback === true);
        assert.strictEqual(pSocks5h.hostPort, "[::1]:2080");

        const pBare = iso.parseProxyUrl("127.0.0.1:12334", "custom");
        assert(pBare && pBare.protocol === "http" && pBare.port === 12334);

        assert.strictEqual(iso.parseProxyUrl("javascript:alert(1)"), null, "Non-proxy schemes must be rejected");
        assert.strictEqual(iso.parseProxyUrl("http://127.0.0.1:80\r\nX-Evil: 1"), null, "CRLF injection must be rejected");

        const pacHops = iso.parseElectronResolveProxy("PROXY 127.0.0.1:7890; SOCKS5 127.0.0.1:10808; HTTPS corp.proxy:443; DIRECT", "pac");
        assert.strictEqual(pacHops.length, 4);
        assert.strictEqual(pacHops[0].proxy.url, "http://127.0.0.1:7890");
        assert.strictEqual(pacHops[1].proxy.url, "socks5://127.0.0.1:10808");
        assert.strictEqual(pacHops[2].proxy.url, "https://corp.proxy:443");
        assert.strictEqual(pacHops[3].kind, "direct");
    }

    // 2. Network config sanitization (3 clean modes: auto / direct / custom; legacy geodns -> auto)
    {
        const legacy = iso.sanitizeNetworkConfig({ enabled: true, mode: "geodns", geoDnsServer: "1.1.1.1" });
        assert.strictEqual(legacy.mode, "auto", "Legacy geodns mode must normalize to auto");
        assert.strictEqual(legacy.geoDnsServer, undefined, "Removed Geo-DNS fields must not persist");
        const directCfg = iso.sanitizeNetworkConfig({ mode: "direct" });
        assert.strictEqual(directCfg.mode, "direct");
        assert.strictEqual(directCfg.enabled, true);
    }

    // 3. Real TCP E2E tests of Local Loopback Bridge:
    //    - Direct CONNECT (VPN/TUN)
    //    - Upstream HTTP CONNECT proxy with Basic Auth
    //    - Real RFC 1928 + RFC 1929 SOCKS5 proxy with username/password auth
    //    - Dead local loopback proxy (ECONNREFUSED) auto-failover to Direct
    //    - Self-loop prevention
    const echoServer = net.createServer((sock) => {
        sock.on("data", (d) => sock.write(Buffer.concat([Buffer.from("ECHO:"), d])));
        sock.on("error", () => {});
    });
    await new Promise((r) => echoServer.listen(0, "127.0.0.1", r));
    const echoPort = echoServer.address().port;

    let httpProxyAuthSeen = "";
    const mockHttpProxy = http.createServer();
    mockHttpProxy.on("connect", (req, clientSock, head) => {
        httpProxyAuthSeen = String(req.headers["proxy-authorization"] || "");
        const expected = "Basic " + Buffer.from("user1:pass1").toString("base64");
        if (httpProxyAuthSeen !== expected) {
            clientSock.end("HTTP/1.1 407 Proxy Authentication Required\r\n\r\n");
            return;
        }
        const upstream = net.connect({ host: "127.0.0.1", port: echoPort }, () => {
            clientSock.write("HTTP/1.1 200 Connection Established\r\n\r\n");
            if (head && head.length) upstream.write(head);
            upstream.pipe(clientSock);
            clientSock.pipe(upstream);
        });
        upstream.on("error", () => { try { clientSock.destroy(); } catch {} });
        clientSock.on("error", () => { try { upstream.destroy(); } catch {} });
    });
    await new Promise((r) => mockHttpProxy.listen(0, "127.0.0.1", r));
    const mockHttpProxyPort = mockHttpProxy.address().port;

    let socks5AuthUser = "";
    let socks5TargetDomain = "";
    const mockSocks5 = net.createServer((clientSock) => {
        clientSock.on("error", () => {});
        let stage = 0;
        let buf = Buffer.alloc(0);
        let upstream = null;
        const onData = (chunk) => {
            buf = Buffer.concat([buf, chunk]);
            if (stage === 0) {
                if (buf.length < 2) return;
                const nMethods = buf[1];
                if (buf.length < 2 + nMethods) return;
                const methods = [...buf.subarray(2, 2 + nMethods)];
                buf = buf.subarray(2 + nMethods);
                if (!methods.includes(0x02)) {
                    clientSock.end(Buffer.from([0x05, 0xff]));
                    return;
                }
                clientSock.write(Buffer.from([0x05, 0x02]));
                stage = 1;
            }
            if (stage === 1) {
                if (buf.length < 2) return;
                const uLen = buf[1];
                if (buf.length < 2 + uLen + 1) return;
                const pLen = buf[2 + uLen];
                if (buf.length < 3 + uLen + pLen) return;
                const u = buf.subarray(2, 2 + uLen).toString("utf8");
                const p = buf.subarray(3 + uLen, 3 + uLen + pLen).toString("utf8");
                buf = buf.subarray(3 + uLen + pLen);
                socks5AuthUser = u;
                if (u !== "socksuser" || p !== "sockspass") {
                    clientSock.end(Buffer.from([0x01, 0x01]));
                    return;
                }
                clientSock.write(Buffer.from([0x01, 0x00]));
                stage = 2;
            }
            if (stage === 2) {
                if (buf.length < 4) return;
                const atyp = buf[3];
                let need = 4;
                if (atyp === 0x01) need += 6;
                else if (atyp === 0x03) {
                    if (buf.length < 5) return;
                    need += 1 + buf[4] + 2;
                } else return;
                if (buf.length < need) return;
                if (atyp === 0x03) {
                    socks5TargetDomain = buf.subarray(5, 5 + buf[4]).toString("utf8");
                }
                const rest = buf.subarray(need);
                clientSock.off("data", onData);
                upstream = net.connect({ host: "127.0.0.1", port: echoPort }, () => {
                    clientSock.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 127, 0, 0, 1, 0, 0]));
                    if (rest.length) upstream.write(rest);
                    upstream.pipe(clientSock);
                    clientSock.pipe(upstream);
                });
                upstream.on("error", () => { try { clientSock.destroy(); } catch {} });
                stage = 3;
            }
        };
        clientSock.on("data", onData);
    });
    await new Promise((r) => mockSocks5.listen(0, "127.0.0.1", r));
    const mockSocks5Port = mockSocks5.address().port;

    // Pick a guaranteed closed loopback port for ECONNREFUSED failover test
    const deadSrv = net.createServer();
    await new Promise((r) => deadSrv.listen(0, "127.0.0.1", r));
    const deadPort = deadSrv.address().port;
    await new Promise((r) => deadSrv.close(r));

    const connectViaBridge = (bridgePort, authority, payload) => new Promise((resolve, reject) => {
        const req = http.request({
            host: "127.0.0.1",
            port: bridgePort,
            method: "CONNECT",
            path: authority,
        });
        req.on("connect", (res, sock) => {
            if (res.statusCode !== 200) {
                sock.destroy();
                reject(new Error(`connect_status_${res.statusCode}`));
                return;
            }
            sock.write(payload);
            sock.once("data", (d) => {
                sock.destroy();
                resolve(d.toString("utf8"));
            });
            sock.once("error", reject);
        });
        req.on("error", reject);
        req.end();
    });

    try {
        // 3a. HTTP CONNECT upstream with Basic Auth through Bridge
        const bHttp = await iso.ensureAccountNetworkBridge("net_http_test", {
            networkConfig: { enabled: true, mode: "custom", customProxyUrl: `http://user1:pass1@127.0.0.1:${mockHttpProxyPort}` },
            accountProxy: { mode: "inherit", proxy: null },
        });
        const httpEcho = await connectViaBridge(bHttp.port, "daily-cloudcode-pa.googleapis.com:443", "ping-http");
        assert.strictEqual(httpEcho, "ECHO:ping-http", "Bridge must tunnel through upstream HTTP proxy with Basic Auth");
        assert(httpProxyAuthSeen.startsWith("Basic "), "Bridge must send Proxy-Authorization header");
        await iso.closeAccountNetworkBridge("net_http_test");

        // 3b. SOCKS5 upstream with RFC 1929 username/password auth through Bridge
        const bSocks = await iso.ensureAccountNetworkBridge("net_socks_test", {
            networkConfig: { enabled: true, mode: "custom", customProxyUrl: `socks5://socksuser:sockspass@127.0.0.1:${mockSocks5Port}` },
            accountProxy: { mode: "inherit", proxy: null },
        });
        const socksEcho = await connectViaBridge(bSocks.port, "daily-cloudcode-pa.googleapis.com:443", "ping-socks5");
        assert.strictEqual(socksEcho, "ECHO:ping-socks5", "Bridge must tunnel through upstream SOCKS5 proxy with RFC 1929 auth");
        assert.strictEqual(socks5AuthUser, "socksuser");
        assert.strictEqual(socks5TargetDomain, "daily-cloudcode-pa.googleapis.com", "SOCKS5 must forward remote domain via ATYP=0x03");
        await iso.closeAccountNetworkBridge("net_socks_test");

        // 3c. Dead local loopback proxy (ECONNREFUSED) auto-failover to Direct!
        const bFailover = await iso.ensureAccountNetworkBridge("net_failover_test", {
            networkConfig: { enabled: true, mode: "auto" },
            accountProxy: { mode: "inherit", proxy: null },
            env: { AG_LS_PROXY: `http://127.0.0.1:${deadPort}` },
            readAgLsProxy: async () => null,
            resolveSystemProxy: async () => [],
            readSettings: async () => null,
        });
        const failoverDirect = await iso.dialThroughNetworkEngine("net_failover_test", "daily-cloudcode-pa.googleapis.com", echoPort, {
            networkConfig: { enabled: true, mode: "auto" },
            accountProxy: { mode: "inherit", proxy: null },
            env: { AG_LS_PROXY: `http://127.0.0.1:${deadPort}` },
            readAgLsProxy: async () => null,
            resolveSystemProxy: async () => [],
            readSettings: async () => null,
        }).catch(() => null);
        // Also test direct loopback target bypass + explicit dead-proxy -> live-direct failover with override IP
        const directEcho = await connectViaBridge(bFailover.port, `127.0.0.1:${echoPort}`, "ping-loopback");
        assert.strictEqual(directEcho, "ECHO:ping-loopback", "Loopback target must always bypass external proxies");
        // Verify self-loop prevention: own bridge port in HTTPS_PROXY must be ignored in resolveRouteCandidates
        const selfCands = await iso.resolveRouteCandidates("net_failover_test", "daily-cloudcode-pa.googleapis.com", 443, {
            networkConfig: { enabled: true, mode: "auto" },
            accountProxy: { mode: "inherit", proxy: null },
            env: { HTTPS_PROXY: bFailover.url, AG_LS_PROXY: bFailover.url },
            readAgLsProxy: async () => null,
            resolveSystemProxy: async () => [],
            readSettings: async () => null,
        });
        assert.strictEqual(selfCands.length, 1);
        assert.strictEqual(selfCands[0].kind, "direct", "Self-bridge port in HTTPS_PROXY/AG_LS_PROXY must be ignored to prevent proxy loop");
        // Verify dead loopback proxy candidate triggers automatic failover to next candidate (mock HTTP proxy)
        const failoverSock = await iso.dialThroughNetworkEngine("net_failover_test", "daily-cloudcode-pa.googleapis.com", 443, {
            networkConfig: { enabled: true, mode: "auto" },
            accountProxy: { mode: "inherit", proxy: null },
            env: { AG_LS_PROXY: `http://127.0.0.1:${deadPort}` },
            readAgLsProxy: async () => null,
            resolveSystemProxy: async () => [
                { kind: "proxy", proxy: iso.parseProxyUrl(`http://user1:pass1@127.0.0.1:${mockHttpProxyPort}`, "system"), source: "system" },
            ],
            readSettings: async () => null,
        });
        assert.strictEqual(failoverSock.candidate.proxy.port, mockHttpProxyPort, "Dead local AG_LS_PROXY (ECONNREFUSED) must seamlessly fail over to live System Proxy");
        failoverSock.socket.destroy();

        // Verify loopback proxy returning HTTP 502 Bad Gateway on CONNECT triggers Auto-mode failover (and does NOT leak in explicit Custom mode)
        const badGwProxy = http.createServer();
        badGwProxy.on("connect", (_req, clientSock) => {
            clientSock.end("HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n");
        });
        await new Promise((r) => badGwProxy.listen(0, "127.0.0.1", r));
        const badGwPort = badGwProxy.address().port;
        try {
            iso.resetUnlockerProxyCache();
            const gwFailover = await iso.dialThroughNetworkEngine("net_failover_test", "daily-cloudcode-pa.googleapis.com", 443, {
                networkConfig: { enabled: true, mode: "auto" },
                accountProxy: { mode: "inherit", proxy: null },
                env: { AG_LS_PROXY: `http://127.0.0.1:${badGwPort}` },
                readAgLsProxy: async () => null,
                resolveSystemProxy: async () => [
                    { kind: "proxy", proxy: iso.parseProxyUrl(`http://user1:pass1@127.0.0.1:${mockHttpProxyPort}`, "system"), source: "system" },
                ],
                readSettings: async () => null,
            });
            assert.strictEqual(gwFailover.candidate.proxy.port, mockHttpProxyPort, "Loopback proxy returning 502 Bad Gateway must fail over in Auto mode");
            gwFailover.socket.destroy();

            let customThrew = false;
            try {
                await iso.dialThroughNetworkEngine("net_failover_test", "daily-cloudcode-pa.googleapis.com", 443, {
                    networkConfig: { enabled: true, mode: "custom", customProxyUrl: `http://127.0.0.1:${badGwPort}` },
                    accountProxy: { mode: "inherit", proxy: null },
                });
            } catch (err) {
                customThrew = Boolean(err && err.code === "EPROXYCONNECT" && err.statusCode === 502);
            }
            assert.strictEqual(customThrew, true, "Explicit custom proxy 502 Bad Gateway must throw instead of leaking via direct failover");
            iso.resetUnlockerProxyCache();
        } finally {
            await new Promise((r) => badGwProxy.close(r));
        }

        void failoverDirect;
        await iso.closeAccountNetworkBridge("net_failover_test");

        // 3d. Per-Account Proxy isolation: acc_custom -> SOCKS5 vs acc_direct -> Direct
        const cAccCustom = await iso.resolveRouteCandidates("acc_a", "example.com", 443, {
            networkConfig: { enabled: true, mode: "direct" },
            accountProxy: { mode: "custom", proxy: iso.parseProxyUrl(`socks5://127.0.0.1:${mockSocks5Port}`, "account") },
        });
        assert.strictEqual(cAccCustom[0].kind, "proxy");
        assert.strictEqual(cAccCustom[0].proxy.protocol, "socks5", "Per-Account custom proxy must override global direct mode");

        const cAccDirect = await iso.resolveRouteCandidates("acc_b", "daily-cloudcode-pa.googleapis.com", 443, {
            networkConfig: { enabled: true, mode: "custom", customProxyUrl: `http://127.0.0.1:${mockHttpProxyPort}` },
            accountProxy: { mode: "direct", proxy: null },
        });
        assert.strictEqual(cAccDirect[0].kind, "direct", "Per-Account direct mode must override global custom proxy");
    } finally {
        await iso.closeAllNetworkBridges();
        await new Promise((r) => echoServer.close(r));
        await new Promise((r) => mockHttpProxy.close(r));
        await new Promise((r) => mockSocks5.close(r));
    }

    // 4. Security & HTTP routes (/network/config, /network/test, /accounts/proxy) + Picker UI
    {
        const wp = require(path.join(ROOT, "customization/modules/wallpaperEngine.js"));
        const tok = wp.getLocalServerToken();
        const shellTok = wp.getShellServerToken();
        for (const ep of ["/network/config", "/network/test", "/accounts/proxy"]) {
            const deny = wp.validateLocalServerRequest(
                { method: "POST", headers: { host: "127.0.0.1:12345", "x-agy-token": tok } },
                new URL(`http://127.0.0.1:12345${ep}`),
                { serverPort: 12345, token: tok, shellToken: shellTok, resolveProfileToken: wp.getProfileIdForToken }
            );
            assert.strictEqual(deny.ok, false);
            assert.strictEqual(deny.status, 403, `Tab token must be rejected on ${ep}`);

            const allow = wp.validateLocalServerRequest(
                { method: "POST", headers: { host: "127.0.0.1:12345", "x-agy-token": shellTok } },
                new URL(`http://127.0.0.1:12345${ep}`),
                { serverPort: 12345, token: tok, shellToken: shellTok, resolveProfileToken: wp.getProfileIdForToken }
            );
            assert.strictEqual(allow.ok, true, `Shell token must be allowed on ${ep}`);
        }

        const extrasMod = require(path.join(ROOT, "customization/modules/agyExtras.js"));
        const callExtras = (method, urlPath, rawBody = "") => new Promise((resolve) => {
            const req = new EventEmitter();
            req.method = method;
            req.headers = { host: "127.0.0.1:12345", "content-type": "application/json", "x-agy-token": shellTok };
            req.destroy = () => {};
            const res = {
                status: 0, headersSent: false, writableEnded: false, destroyed: false, body: "",
                writeHead(code) { this.status = code; this.headersSent = true; },
                end(chunk = "") { this.body += String(chunk); this.writableEnded = true; resolve(this); },
            };
            extrasMod.handleExtrasRequest(new URL(`http://127.0.0.1:12345${urlPath}`), req, res, 12345, null, { authRole: "shell" });
            if (rawBody) req.emit("data", Buffer.from(rawBody));
            req.emit("end");
        });

        const badNet = await callExtras("POST", "/network/config", JSON.stringify({ mode: "custom", customProxyUrl: "javascript:evil" }));
        assert.strictEqual(badNet.status, 400, "/network/config must reject invalid proxy URL");
        const badAccPx = await callExtras("POST", "/accounts/proxy", JSON.stringify({ id: "default", proxyMode: "custom", proxyUrl: "not://valid:999999" }));
        assert.strictEqual(badAccPx.status, 400, "/accounts/proxy must reject invalid proxy URL");
        const getNet = await callExtras("GET", "/network/config");
        assert.strictEqual(getNet.status, 200, "GET /network/config must return 200");
        const parsedNet = JSON.parse(getNet.body);
        assert(parsedNet.ok && parsedNet.config && parsedNet.detectedRoute, "GET /network/config must return config & detectedRoute");

        const shell = require(path.join(ROOT, "customization/modules/agyShellViews.js"));
        const pickerHtml = shell.renderPickerHtml(12345, shellTok);
        assert(pickerHtml.includes("/network/config") && pickerHtml.includes("/network/test") && pickerHtml.includes("/accounts/proxy"), "Picker UI must wire network & per-account proxy endpoints");
        const scriptMatch = pickerHtml.match(/<script>([\s\S]*?)<\/script>/);
        assert(scriptMatch, "Picker HTML must contain inline script");
        new vm.Script(scriptMatch[1], { filename: "picker_smart_net.js" });
    }

    // 5. Audit Regression Tests (H1-H5, M1-M5, L1-L4)
    {
        const tls = require("tls");
        const os = require("os");

        // H1: Runner Sync-IsolatedProxyRegistry regex must accept PROXY_WININET_OVERRIDE with IPv6 ::1;[::1]
        const runnerPs1 = iso.buildRunnerScriptContent();
        const ovMatch = runnerPs1.match(/\$override\s+-notmatch\s+'([^']+)'/);
        const srvMatch = runnerPs1.match(/\$server\s+-notmatch\s+'([^']+)'/);
        assert(ovMatch && srvMatch, "H1: Runner script must contain $override and $server regex checks");
        const ovRe = new RegExp(ovMatch[1]);
        const srvRe = new RegExp(srvMatch[1]);
        assert(ovRe.test(iso.PROXY_WININET_OVERRIDE), `H1: PROXY_WININET_OVERRIDE (${iso.PROXY_WININET_OVERRIDE}) must match runner regex ${ovMatch[1]}`);
        assert(!ovRe.test("localhost;calc.exe & whoami"), "H1: Runner $override regex must reject shell metacharacters");
        assert(srvRe.test("127.0.0.1:10809") && srvRe.test("[::1]:10809"), "H1: Runner $server regex must accept IPv4 and IPv6 host:port");
        assert(!srvRe.test("127.0.0.1:10809 & calc"), "H1: Runner $server regex must reject command injection");

        // H2: No raw proxyUrl / credentials leak in decorateAccounts / loadAccounts / getAccountsSnapshot / getNetworkStatusSnapshot
        const tmpH2Dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-h2-audit-"));
        try {
            const netFile = path.join(tmpH2Dir, "agy_network.json");
            const savedAuth = iso.saveNetworkConfig({
                enabled: true,
                mode: "custom",
                customProxyUrl: "socks5://secretUser:s3cr3tPass@proxy.corp.example:10808",
            }, { filePath: netFile });
            assert.strictEqual(savedAuth.ok, true, "H2: Saving custom proxy with auth must succeed");
            // L1: Saving mode=custom with empty URL (without keepExistingProxy) must fail
            const emptyCustom = iso.saveNetworkConfig({ mode: "custom", customProxyUrl: "" }, { filePath: netFile });
            assert.strictEqual(emptyCustom.ok, false, "L1: mode=custom with empty customProxyUrl must be rejected");
            assert.strictEqual(emptyCustom.error, "invalid_proxy_url");
            // H2: keepExistingProxy=true preserves existing auth credentials
            const keptCustom = iso.saveNetworkConfig({
                mode: "custom",
                customProxyUrl: "",
                keepExistingProxy: true,
            }, { filePath: netFile });
            assert.strictEqual(keptCustom.ok, true, "H2: keepExistingProxy must preserve saved credentials");
            assert.strictEqual(keptCustom.config.customProxyUrl, "socks5://secretUser:s3cr3tPass@proxy.corp.example:10808");

            // Check account decoration strips raw proxyUrl and keeps hasProxyAuth + proxyRedactedUrl
            const accModPath = path.join(ROOT, "customization/modules/agyAccounts.js");
            const prevH2Load = Module._load;
            const prevAccCache = require.cache[accModPath];
            delete require.cache[accModPath];
            Module._load = function (request, parent, isMain) {
                if (request === "electron") {
                    return {
                        app: { getPath: () => tmpH2Dir, getVersion: () => "2.35.0", isPackaged: false },
                        dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
                    };
                }
                if (request === "./paths") {
                    return { getSharedConfigDir: () => tmpH2Dir, getActiveProfileName: () => "" };
                }
                return prevH2Load.call(this, request, parent, isMain);
            };
            try {
                const accountsFile = path.join(tmpH2Dir, "agy_accounts.json");
                fs.writeFileSync(accountsFile, JSON.stringify([
                    { id: "default", displayName: "Main", proxyMode: "custom", proxyUrl: "http://alice:topSecret99@10.20.30.40:8080" },
                ], null, 2), "utf8");
                const accModH2 = require(accModPath);
                const snap = accModH2.getAccountsSnapshot();
                const defAcc = snap.accounts.find((a) => a.id === "default");
                assert(defAcc, "H2: Default account must exist in snapshot");
                assert.strictEqual(defAcc.proxyUrl, undefined, "H2: Decorated account snapshot must NOT expose raw proxyUrl");
                assert(!JSON.stringify(snap).includes("topSecret99"), "H2: Account snapshot JSON must never leak proxy password");
                assert.strictEqual(defAcc.hasProxyAuth, true, "H2: hasProxyAuth must be true");
                assert.strictEqual(defAcc.proxyRedactedUrl, "http://***@10.20.30.40:8080", "H2: proxyRedactedUrl must be present and masked");

                const internalCfg = accModH2.getAccountProxyConfig("default");
                assert.strictEqual(internalCfg.proxyUrl, "http://alice:topSecret99@10.20.30.40:8080", "H2: Internal getAccountProxyConfig must retain raw URL");

                const keepRes = await accModH2.setAccountProxy("default", { proxyMode: "custom", proxyUrl: "", keepExistingUrl: true });
                assert.strictEqual(keepRes.ok, true, "H2: setAccountProxy with keepExistingUrl must succeed");
                assert.strictEqual(accModH2.getAccountProxyConfig("default").proxyUrl, "http://alice:topSecret99@10.20.30.40:8080");

                // Verify getNetworkStatusSnapshot also strips global proxy auth credentials (for SSE /events safety)
                const prevIsoCache = require.cache[isoModPath];
                delete require.cache[isoModPath];
                try {
                    const isoH2 = require(isoModPath);
                    isoH2.saveNetworkConfig({
                        enabled: true,
                        mode: "custom",
                        customProxyUrl: "socks5://secretUser:s3cr3tPass@proxy.corp.example:10808",
                    });
                    const netSnap = await isoH2.getNetworkStatusSnapshot();
                    assert.strictEqual(netSnap.config.customProxyUrl, "", "H2: getNetworkStatusSnapshot must NOT expose raw customProxyUrl with auth");
                    assert.strictEqual(netSnap.config.hasCustomProxyAuth, true, "H2: hasCustomProxyAuth must be true");
                    assert(!JSON.stringify(netSnap).includes("s3cr3tPass"), "H2: Network snapshot JSON must never leak global proxy password");
                    assert.strictEqual(netSnap.config.customProxyRedacted, "socks5://***@proxy.corp.example:10808");
                } finally {
                    if (prevIsoCache) require.cache[isoModPath] = prevIsoCache;
                    else delete require.cache[isoModPath];
                }
            } finally {
                Module._load = prevH2Load;
                if (prevAccCache) require.cache[accModPath] = prevAccCache;
                else delete require.cache[accModPath];
            }
        } finally {
            fs.rmSync(tmpH2Dir, { recursive: true, force: true });
        }

        // H3: smartNetwork enabled=false must still preserve OS system proxy (not force Direct)
        {
            const candsDisabled = await iso.resolveRouteCandidates("default", "daily-cloudcode-pa.googleapis.com", 443, {
                networkConfig: { enabled: false, mode: "custom", customProxyUrl: "http://127.0.0.1:9999", geoDnsEnabled: true },
                accountProxy: { mode: "inherit", proxy: null },
                env: {},
                readAgLsProxy: async () => null,
                resolveSystemProxy: async () => [
                    { kind: "proxy", proxy: iso.parseProxyUrl("http://127.0.0.1:7890", "system"), source: "system" },
                ],
                readSettings: async () => null,
            });
            assert.strictEqual(candsDisabled[0].kind, "proxy", "H3: enabled=false must still delegate to OS system proxy instead of cutting it off");
            assert.strictEqual(candsDisabled[0].proxy.port, 7890, "H3: enabled=false must use system proxy port, not ignored custom proxy");

            const lsSrc = fs.readFileSync(path.join(ROOT, "customization/patched_system/languageServer.js"), "utf8");
            assert(lsSrc.includes("netCfg.enabled === false && !hasAccountOverride"), "H3: startLanguageServer must skip bridge when smartNetwork is disabled and no account override");
        }

        // H4: readPrimaryProxySettings must cache within TTL and reset on resetUnlockerProxyCache
        if (process.platform === "win32") {
            iso.resetUnlockerProxyCache();
            const r1 = await iso.readPrimaryProxySettings();
            const t0 = Date.now();
            const r2 = await iso.readPrimaryProxySettings();
            const dt = Date.now() - t0;
            assert.deepStrictEqual(r2, r1, "H4: Cached readPrimaryProxySettings must return consistent result");
            assert(dt < 15, `H4: Cached readPrimaryProxySettings should not spawn reg.exe (took ${dt}ms)`);
        }

        // H5: Plain-HTTP POST failover through Bridge must replay request body when dead loopback proxy fails
        {
            const deadSrv2 = net.createServer();
            await new Promise((r) => deadSrv2.listen(0, "127.0.0.1", r));
            const deadPort2 = deadSrv2.address().port;
            await new Promise((r) => deadSrv2.close(r));

            let receivedPostBody = "";
            const targetHttp = http.createServer((req, res) => {
                const chunks = [];
                req.on("data", (c) => chunks.push(c));
                req.on("end", () => {
                    receivedPostBody = Buffer.concat(chunks).toString("utf8");
                    res.writeHead(200, { "Content-Type": "text/plain" });
                    res.end("GOT:" + receivedPostBody);
                });
            });
            await new Promise((r) => targetHttp.listen(0, "127.0.0.1", r));
            const targetHttpPort = targetHttp.address().port;

            let bPost = null;
            try {
                bPost = await iso.ensureAccountNetworkBridge("h5_post_failover", {
                    networkConfig: { enabled: true, mode: "auto" },
                    accountProxy: { mode: "inherit", proxy: null },
                    env: { AG_LS_PROXY: `http://127.0.0.1:${deadPort2}` },
                    readAgLsProxy: async () => null,
                    resolveSystemProxy: async () => [],
                    readSettings: async () => null,
                });
                // L4: Bridge server must have permanent error listener after listen
                assert(bPost.server.listenerCount("error") >= 1, "L4: Bridge HTTP server must keep permanent error listener");

                // Force non-loopback targetHost that resolves via overrideIp to 127.0.0.1? Simpler: dead proxy -> live HTTP proxy forwarding to targetHttp!
                const livePlainProxy = http.createServer((pReq, pRes) => {
                    const fReq = http.request({
                        host: "127.0.0.1",
                        port: targetHttpPort,
                        method: pReq.method,
                        path: "/test-post",
                        headers: pReq.headers,
                    }, (fRes) => {
                        pRes.writeHead(fRes.statusCode, fRes.headers);
                        fRes.pipe(pRes);
                    });
                    pReq.pipe(fReq);
                });
                await new Promise((r) => livePlainProxy.listen(0, "127.0.0.1", r));
                const livePlainProxyPort = livePlainProxy.address().port;
                await iso.closeAccountNetworkBridge("h5_post_failover");

                bPost = await iso.ensureAccountNetworkBridge("h5_post_failover", {
                    networkConfig: { enabled: true, mode: "auto" },
                    accountProxy: { mode: "inherit", proxy: null },
                    env: { AG_LS_PROXY: `http://127.0.0.1:${deadPort2}` },
                    readAgLsProxy: async () => null,
                    resolveSystemProxy: async () => {
                        // Delay intentionally so Node's llhttp sets req.complete=true before bufferHttpRequestForRetry runs
                        await new Promise((r) => setTimeout(r, 25));
                        return [
                            { kind: "proxy", proxy: iso.parseProxyUrl(`http://127.0.0.1:${livePlainProxyPort}`, "system"), source: "system" },
                        ];
                    },
                    readSettings: async () => null,
                });

                const payload = JSON.stringify({ hello: "failover-body-preserved", n: 42 });
                const postResp = await new Promise((resolve, reject) => {
                    const req = http.request({
                        host: "127.0.0.1",
                        port: bPost.port,
                        method: "POST",
                        path: "http://example.invalid/test-post",
                        headers: {
                            Host: "example.invalid",
                            "Content-Type": "application/json",
                            "Content-Length": Buffer.byteLength(payload),
                        },
                    }, (res) => {
                        let body = "";
                        res.on("data", (d) => { body += d.toString("utf8"); });
                        res.on("end", () => resolve({ status: res.statusCode, body }));
                    });
                    req.on("error", reject);
                    req.end(payload);
                });
                assert.strictEqual(postResp.status, 200, "H5: Plain-HTTP POST must succeed after failover from dead loopback proxy");
                assert.strictEqual(postResp.body, "GOT:" + payload, "H5: Plain-HTTP POST body must be preserved intact on failover");
                assert.strictEqual(receivedPostBody, payload);
                await new Promise((r) => livePlainProxy.close(r));
            } finally {
                if (bPost) await iso.closeAccountNetworkBridge("h5_post_failover");
                await new Promise((r) => targetHttp.close(r));
            }
        }

        // M1: Concurrent ensureAccountNetworkBridge calls must deduplicate into one bridge instance
        {
            const [h1, h2] = await Promise.all([
                iso.ensureAccountNetworkBridge("m1_race_acc"),
                iso.ensureAccountNetworkBridge("m1_race_acc"),
            ]);
            assert.strictEqual(h1, h2, "M1: Concurrent ensureAccountNetworkBridge calls must return the exact same handle");
            assert.strictEqual(h1.port, h2.port, "M1: Concurrent calls must not bind two ports");
            await iso.closeAccountNetworkBridge("m1_race_acc");
        }

        // M2: TabManager registers network config listener eagerly and updates proxy for non-isolated tabs too
        {
            const tmSrc = fs.readFileSync(path.join(ROOT, "customization/modules/agyTabManager.js"), "utf8");
            assert(tmSrc.includes("ensureNetworkConfigSubscription();"), "M2: TabManager must subscribe to network config changes on window creation");
            assert(!tmSrc.includes("if (tab.session && tab.session !== session?.defaultSession && isAccountIsolated(accountId))"), "M2: activateTabView must not skip proxy sync for non-isolated default tab");
        }

        // M3: AGUnlocker proxy_port file must not flap to null on second call (warm _hkcuEnvCache)
        {
            const tmpProgData = fs.mkdtempSync(path.join(os.tmpdir(), "agy-m3-progdata-"));
            const prevAgLs = process.env.AG_LS_PROXY;
            const prevAgLsLow = process.env.ag_ls_proxy;
            delete process.env.AG_LS_PROXY;
            delete process.env.ag_ls_proxy;
            try {
                fs.mkdirSync(path.join(tmpProgData, "AGUnlocker"), { recursive: true });
                fs.writeFileSync(path.join(tmpProgData, "AGUnlocker", "proxy_port"), "18888", "utf8");
                iso.resetUnlockerProxyCache();
                let hkcuQueryCount = 0;
                const readHkcuEmpty = () => { hkcuQueryCount++; return ""; };
                const first = await iso.readPrimaryAgLsProxyEnvAsync({ programData: tmpProgData, forceWin32: true, readHkcuAgLs: readHkcuEmpty });
                const second = await iso.readPrimaryAgLsProxyEnvAsync({ programData: tmpProgData, forceWin32: true, readHkcuAgLs: readHkcuEmpty });
                assert.strictEqual(hkcuQueryCount, 1, "M3: Second call must hit _hkcuEnvCache instead of re-querying registry");
                assert(first && first.port === 18888, "M3: First read must detect AGUnlocker proxy_port");
                assert(second && second.port === 18888, "M3: Second cached read must NOT flap to null");
            } finally {
                if (prevAgLs !== undefined) process.env.AG_LS_PROXY = prevAgLs;
                if (prevAgLsLow !== undefined) process.env.ag_ls_proxy = prevAgLsLow;
                iso.resetUnlockerProxyCache();
                fs.rmSync(tmpProgData, { recursive: true, force: true });
            }
        }

        // M4: killLanguageServer must close bridges even when targets.size === 0; deleteAccount closes account bridge
        {
            const lsSrc = fs.readFileSync(path.join(ROOT, "customization/patched_system/languageServer.js"), "utf8");
            assert(lsSrc.includes("finally {\n            if (typeof winIsolation.closeAllNetworkBridges === 'function')") ||
                   lsSrc.includes("finally {\r\n            if (typeof winIsolation.closeAllNetworkBridges === 'function')"),
                "M4: killLanguageServer must close network bridges in finally even when no LS processes are running");
            const accSrc = fs.readFileSync(path.join(ROOT, "customization/modules/agyAccounts.js"), "utf8");
            assert(accSrc.includes("winIsolation.closeAccountNetworkBridge(id)"), "M4: deleteAccount must close the deleted account's network bridge");
        }

        // M5: fetchSafeAvatarBytes must NOT leak real IP via direct fallback on explicit custom proxy failure, and must work without local DNS via proxy
        {
            const accModPathM5 = path.join(ROOT, "customization/modules/agyAccounts.js");
            const prevAccM5 = require.cache[accModPathM5];
            delete require.cache[accModPathM5];
            let accMod;
            try {
                accMod = require(accModPathM5);
            } finally {
                if (prevAccM5) require.cache[accModPathM5] = prevAccM5;
                else delete require.cache[accModPathM5];
            }
            let directCalled = false;
            const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
            const noLeakRes = await accMod.fetchSafeAvatarBytes("https://lh3.googleusercontent.com/a/test-avatar", {
                accountProxy: { mode: "custom", proxy: iso.parseProxyUrl("socks5://127.0.0.1:10808", "account") },
                lookup: async () => [{ address: "142.250.185.1", family: 4 }],
                proxyFetchImpl: async () => ({ ok: false, error: "proxy_error" }),
                directFetchImpl: async () => { directCalled = true; return { ok: true, buf: pngMagic }; },
            });
            assert.strictEqual(directCalled, false, "M5: Explicit account custom proxy failure must NEVER silently fall back to direct fetch");
            assert.strictEqual(noLeakRes.ok, false, "M5: Failed explicit proxy must return error instead of leaking IP");

            // Remote DNS via proxy when local DNS fails
            let proxyUsedWithoutLocalDns = false;
            const noDnsRes = await accMod.fetchSafeAvatarBytes("https://lh3.googleusercontent.com/a/test-avatar", {
                accountProxy: { mode: "custom", proxy: iso.parseProxyUrl("socks5://127.0.0.1:10808", "account") },
                lookup: async () => { throw Object.assign(new Error("ENOTFOUND"), { code: "ENOTFOUND" }); },
                proxyFetchImpl: async () => { proxyUsedWithoutLocalDns = true; return { ok: true, buf: pngMagic }; },
                directFetchImpl: async () => { throw new Error("direct_must_not_run"); },
            });
            assert.strictEqual(proxyUsedWithoutLocalDns, true, "M5: Proxy fetch must proceed when local DNS is unavailable");
            assert.strictEqual(noDnsRes.ok, true, "M5: Avatar fetch via proxy must succeed without local DNS");
            assert.strictEqual(noDnsRes.mime, "image/png");
        }

        // L2: testNetworkConnection must treat HTTP 403 (geo-block) as ok: false, blocked: true
        {
            const keyAndCert = (() => {
                // Generate ephemeral self-signed cert via openssl if available; else verify via stubbed tls/HTTP status logic
                try {
                    const { execFileSync } = require("child_process");
                    const tmpCertDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-l2-tls-"));
                    const keyFile = path.join(tmpCertDir, "k.pem");
                    const certFile = path.join(tmpCertDir, "c.pem");
                    execFileSync("openssl", [
                        "req", "-x509", "-newkey", "rsa:2048", "-nodes",
                        "-keyout", keyFile, "-out", certFile,
                        "-days", "1", "-subj", "/CN=localhost",
                    ], { stdio: "ignore", timeout: 8000 });
                    const out = { key: fs.readFileSync(keyFile), cert: fs.readFileSync(certFile) };
                    fs.rmSync(tmpCertDir, { recursive: true, force: true });
                    return out;
                } catch {
                    return null;
                }
            })();
            if (keyAndCert) {
                const srv403 = tls.createServer(keyAndCert, (sock) => {
                    sock.once("data", () => {
                        sock.end("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
                    });
                });
                await new Promise((r) => srv403.listen(0, "127.0.0.1", r));
                const p403 = srv403.address().port;
                try {
                    const res403 = await iso.testNetworkConnection({
                        targetHost: "127.0.0.1",
                        targetPort: p403,
                        rejectUnauthorized: false,
                        timeoutMs: 3000,
                    });
                    assert.strictEqual(res403.ok, false, "L2: HTTP 403 must set ok: false");
                    assert.strictEqual(res403.reachable, true, "L2: HTTP 403 must keep reachable: true");
                    assert.strictEqual(res403.blocked, true, "L2: HTTP 403 must set blocked: true");
                    assert.strictEqual(res403.statusCode, 403);
                    assert.strictEqual(res403.error, "http_403_geoblocked");
                } finally {
                    await new Promise((r) => srv403.close(r));
                }
            } else {
                const isoSrc = fs.readFileSync(isoModPath, "utf8");
                assert(isoSrc.includes("http_403_geoblocked"), "L2: testNetworkConnection must flag HTTP 403 as http_403_geoblocked");
                assert(isoSrc.includes("let tlsSock = null;"), "L2: tlsSock must be declared before finish()");
            }
        }

        // L4: Picker UI privacy masking helper & SSE config editingProxyId guard
        {
            const shellSrc = fs.readFileSync(path.join(ROOT, "customization/modules/agyShellViews.js"), "utf8");
            assert(shellSrc.includes("function maskPrivacyRouteText("), "L4: Picker must have shared IPv4+sensitive privacy masking helper");
            assert(shellSrc.includes("!editingId && !editingProxyId && !confirmDelId && !confirmDefaultIso"), "L4: SSE config handler must guard against resetting editingProxyId");
            assert(!shellSrc.includes("net-geodns-server") && !shellSrc.includes("net-sni-ip") && !shellSrc.includes("net-split"), "Picker UI must stay minimal without Geo-DNS/SNI/Split-routing clutter");
        }

        // Second-pass Audit Regressions:
        // 1. Bridge close must not hang when an idle keep-alive TCP socket is connected
        {
            const bKeepAlive = await iso.ensureAccountNetworkBridge("audit2_keepalive");
            const idleSock = net.connect({ host: "127.0.0.1", port: bKeepAlive.port });
            await new Promise((r) => idleSock.once("connect", r));
            idleSock.on("error", () => {});
            const tClose0 = Date.now();
            await iso.closeAccountNetworkBridge("audit2_keepalive");
            const closeMs = Date.now() - tClose0;
            try { idleSock.destroy(); } catch {}
            assert(closeMs < 800, `Bridge close must terminate keep-alive sockets promptly (took ${closeMs}ms)`);
        }

        // 2. POST /network/test must reject invalid global customProxyUrl and isolate global test from default account override
        {
            const extrasMod2 = require(path.join(ROOT, "customization/modules/agyExtras.js"));
            const wp2 = require(path.join(ROOT, "customization/modules/wallpaperEngine.js"));
            const shellTok2 = wp2.getShellServerToken();
            const callTestEp = (rawBody) => new Promise((resolve) => {
                const req = new EventEmitter();
                req.method = "POST";
                req.headers = { host: "127.0.0.1:12345", "content-type": "application/json", "x-agy-token": shellTok2 };
                req.destroy = () => {};
                const res = {
                    status: 0, headersSent: false, writableEnded: false, destroyed: false, body: "",
                    writeHead(code) { this.status = code; this.headersSent = true; },
                    end(chunk = "") { this.body += String(chunk); this.writableEnded = true; resolve(this); },
                };
                extrasMod2.handleExtrasRequest(new URL("http://127.0.0.1:12345/network/test"), req, res, 12345, null, { authRole: "shell" });
                req.emit("data", Buffer.from(rawBody));
                req.emit("end");
            });
            const badGlobalTest = await callTestEp(JSON.stringify({
                accountId: "default",
                networkConfig: { enabled: true, mode: "custom", customProxyUrl: "not-a-valid-proxy" },
            }));
            assert.strictEqual(badGlobalTest.status, 400, "POST /network/test must reject invalid global customProxyUrl with 400");
            assert.strictEqual(JSON.parse(badGlobalTest.body).error, "invalid_proxy_url");

            const extrasSrc2 = fs.readFileSync(path.join(ROOT, "customization/modules/agyExtras.js"), "utf8");
            assert(extrasSrc2.includes("if (!body.accountProxy) {\n                    testOpts.accountProxy = { mode: \"inherit\", proxy: null };") ||
                   extrasSrc2.includes("if (!body.accountProxy) {\r\n                    testOpts.accountProxy = { mode: \"inherit\", proxy: null };"),
                "Global /network/test must ignore default account's per-account override when accountProxy is not specified");
        }

        // 3. testNetworkConnection must treat empty HTTP response (statusCode=0 / DPI close after TLS) as ok: false
        {
            const keyAndCertEmpty = (() => {
                try {
                    const { execFileSync } = require("child_process");
                    const tmpCertDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-empty-tls-"));
                    const keyFile = path.join(tmpCertDir, "k.pem");
                    const certFile = path.join(tmpCertDir, "c.pem");
                    execFileSync("openssl", [
                        "req", "-x509", "-newkey", "rsa:2048", "-nodes",
                        "-keyout", keyFile, "-out", certFile,
                        "-days", "1", "-subj", "/CN=localhost",
                    ], { stdio: "ignore", timeout: 8000 });
                    const out = { key: fs.readFileSync(keyFile), cert: fs.readFileSync(certFile) };
                    fs.rmSync(tmpCertDir, { recursive: true, force: true });
                    return out;
                } catch {
                    return null;
                }
            })();
            if (keyAndCertEmpty) {
                const srvEmpty = tls.createServer(keyAndCertEmpty, (sock) => {
                    sock.once("data", () => sock.end());
                });
                await new Promise((r) => srvEmpty.listen(0, "127.0.0.1", r));
                const pEmpty = srvEmpty.address().port;
                try {
                    const resEmpty = await iso.testNetworkConnection({
                        targetHost: "127.0.0.1",
                        targetPort: pEmpty,
                        rejectUnauthorized: false,
                        timeoutMs: 3000,
                    });
                    assert.strictEqual(resEmpty.ok, false, "Empty HTTP response after TLS must return ok: false");
                    assert.strictEqual(resEmpty.statusCode, 0);
                    assert.strictEqual(resEmpty.error, "empty_http_response");
                } finally {
                    await new Promise((r) => srvEmpty.close(r));
                }
            } else {
                const isoSrc2 = fs.readFileSync(isoModPath, "utf8");
                assert(isoSrc2.includes('error: "empty_http_response"'), "testNetworkConnection must reject statusCode=0 as empty_http_response");
            }
        }

        // 6. Deep Subagent Audit Regressions (#1-#17)
        {
            // #1: saveNetworkConfig error MUST redact stored password; POST /network/config 400 omits config
            const tmpAud3 = fs.mkdtempSync(path.join(os.tmpdir(), "agy-aud3-"));
            try {
                const netFile3 = path.join(tmpAud3, "agy_network.json");
                const okSave3 = iso.saveNetworkConfig({
                    enabled: true,
                    mode: "custom",
                    customProxyUrl: "http://bob:UltraSecret77@proxy.corp.example:8080",
                }, { filePath: netFile3 });
                assert.strictEqual(okSave3.ok, true);
                const errSave3 = iso.saveNetworkConfig({ mode: "custom", customProxyUrl: "javascript:bad" }, { filePath: netFile3 });
                assert.strictEqual(errSave3.ok, false);
                assert.strictEqual(errSave3.error, "invalid_proxy_url");
                assert.strictEqual(errSave3.config.customProxyUrl, "", "#1: saveNetworkConfig error must redact stored customProxyUrl");
                assert(!JSON.stringify(errSave3).includes("UltraSecret77"), "#1: Error response must never contain plaintext proxy password");

                // #6: Switching mode custom -> auto with keepExistingProxy preserves stored password
                const switchAuto = iso.saveNetworkConfig({
                    mode: "auto",
                    customProxyUrl: "",
                    keepExistingProxy: true,
                }, { filePath: netFile3 });
                assert.strictEqual(switchAuto.ok, true);
                assert.strictEqual(switchAuto.config.mode, "auto");
                assert.strictEqual(switchAuto.config.customProxyUrl, "http://bob:UltraSecret77@proxy.corp.example:8080", "#6: Switching custom->auto with keepExistingProxy must preserve auth proxy");
            } finally {
                fs.rmSync(tmpAud3, { recursive: true, force: true });
            }

            // #4: WinINET ProxyOverride / PAC DIRECT from Electron resolveProxy must NOT be overridden by raw registry ProxyServer
            const candsDirectPac = await iso.resolveRouteCandidates("default", "intranet.corp.local", 443, {
                networkConfig: { enabled: true, mode: "auto" },
                accountProxy: { mode: "inherit", proxy: null },
                env: {},
                readAgLsProxy: async () => null,
                resolveSystemProxy: async () => [{ kind: "direct", source: "system" }],
                readSettings: async () => ({ enabled: true, server: "127.0.0.1:7890" }),
            });
            assert.strictEqual(candsDirectPac[0].kind, "direct", "#4: Explicit PAC/ProxyOverride DIRECT must NOT be overridden by registry ProxyServer");

            // #11: Dead loopback proxy negative-cache skips failed loopback on subsequent resolveRouteCandidates
            {
                const deadSrv3 = net.createServer();
                await new Promise((r) => deadSrv3.listen(0, "127.0.0.1", r));
                const deadPort3 = deadSrv3.address().port;
                await new Promise((r) => deadSrv3.close(r));
                iso.resetUnlockerProxyCache();
                const deadEnv = { AG_LS_PROXY: `http://127.0.0.1:${deadPort3}` };
                const liveSrv3 = net.createServer((s) => s.end());
                await new Promise((r) => liveSrv3.listen(0, "127.0.0.1", r));
                const livePort3 = liveSrv3.address().port;
                try {
                    const dialed = await iso.dialThroughNetworkEngine("aud3_dead_cache", "127.0.0.1", livePort3, {
                        networkConfig: { enabled: true, mode: "auto" },
                        accountProxy: { mode: "inherit", proxy: null },
                        env: deadEnv,
                        readAgLsProxy: async () => null,
                        resolveSystemProxy: async () => [],
                        readSettings: async () => null,
                    });
                    dialed.socket.destroy();
                    // Trigger dead cache by dialing a non-loopback host against dead loopback + failing direct/fallback
                    await iso.dialThroughNetworkEngine("aud3_dead_cache", "example.invalid", 443, {
                        networkConfig: { enabled: true, mode: "auto" },
                        accountProxy: { mode: "inherit", proxy: null },
                        env: deadEnv,
                        readAgLsProxy: async () => null,
                        resolveSystemProxy: async () => [],
                        readSettings: async () => null,
                        timeoutMs: 300,
                    }).catch(() => {});
                    const candsAfterDead = await iso.resolveRouteCandidates("aud3_dead_cache", "daily-cloudcode-pa.googleapis.com", 443, {
                        networkConfig: { enabled: true, mode: "auto" },
                        accountProxy: { mode: "inherit", proxy: null },
                        env: deadEnv,
                        readAgLsProxy: async () => null,
                        resolveSystemProxy: async () => [],
                        readSettings: async () => null,
                    });
                    assert.strictEqual(candsAfterDead[0].kind, "direct", "#11: Failed loopback proxy must be skipped via negative-cache");
                    iso.resetUnlockerProxyCache();
                } finally {
                    await new Promise((r) => liveSrv3.close(r));
                }
            }

            // #13: isLoopbackHost hex IPv4-mapped IPv6
            assert.strictEqual(iso.isLoopbackHost("::ffff:7f00:1"), true, "#13: ::ffff:7f00:1 must be detected as loopback");
            assert.strictEqual(iso.isLoopbackHost("::ffff:127.0.0.2"), true, "#13: ::ffff:127.x must be detected as loopback");

            // #16: testNetworkConnection probe must not overwrite _lastRouteByAccount
            {
                const prevRoute = iso.getAccountLastRoute("aud3_probe_acc");
                await iso.testNetworkConnection({
                    accountId: "aud3_probe_acc",
                    targetHost: "127.0.0.1",
                    targetPort: 1,
                    timeoutMs: 250,
                });
                assert.deepStrictEqual(iso.getAccountLastRoute("aud3_probe_acc"), prevRoute, "#16: testNetworkConnection must not mutate _lastRouteByAccount");
            }

            // Static/contract checks for #2, #3, #5, #7, #8, #9, #10, #12, #15, #17
            const isoSrc3 = fs.readFileSync(isoModPath, "utf8");
            const accSrc3 = fs.readFileSync(path.join(ROOT, "customization/modules/agyAccounts.js"), "utf8");
            const tmSrc3 = fs.readFileSync(path.join(ROOT, "customization/modules/agyTabManager.js"), "utf8");
            const lsSrc3 = fs.readFileSync(path.join(ROOT, "customization/patched_system/languageServer.js"), "utf8");
            const wpSrc3 = fs.readFileSync(path.join(ROOT, "customization/modules/wallpaperEngine.js"), "utf8");
            const shSrc3 = fs.readFileSync(path.join(ROOT, "customization/modules/agyShellViews.js"), "utf8");
            const rsPatcher3 = fs.readFileSync(path.join(ROOT, "patcher/src-tauri/src/patcher.rs"), "utf8");
            const pyEngine3 = fs.readFileSync(path.join(ROOT, "patcher_core/engine.py"), "utf8");
            const pyCli3 = fs.readFileSync(path.join(ROOT, "patcher_core/cli.py"), "utf8");

            assert(rsPatcher3.includes("0o600") && pyEngine3.includes("unix_mode=0o600"), "#2: Rust & Python patchers must write agy_network.json with 0o600 on Unix");
            assert(isoSrc3.includes("reqOpts.servername = tlsServernameForHost(cand.proxy.host)"), "#3: Plain HTTP via https proxy must set SNI to proxy host");
            assert(accSrc3.includes("fetchSafeAvatarBytes(cleanUrl, { ...opts, accountId: opts.accountId || id })"), "#5: ensureAvatarCached must forward accountId for per-account proxy");
            assert(wpSrc3.includes('const SHELL_ONLY_SSE_EVENTS = new Set(["network"])') && wpSrc3.includes('meta?.authRole !== "shell"'), "#7: SSE network events must be restricted to shell clients");
            assert(lsSrc3.includes("winIsolation.closeAccountNetworkBridge(targetKey)"), "#8: stopProfileServer must close the stopped account's network bridge");
            assert(tmSrc3.includes("if (isAccountIsolated(\"default\"))") && tmSrc3.includes("safeRuleUrl"), "#8: TabManager must clear isolated defaultSession and never pass raw user:pass@ into proxyRules");
            assert(isoSrc3.includes("proxyReq?.setTimeout?.(0)") && isoSrc3.includes("const isTargetHttps = targetUrl.protocol === \"https:\""), "#9: Bridge must clear timeout after headers and use TLS for https:// targets");
            assert(shSrc3.includes("function syncPrivacySensitiveInputs()") && !shSrc3.includes('id="btn-net" type="button" title="Сеть и прокси"') && !shSrc3.includes('id="btn-net-close" type="button" title="Закрыть"'), "#10/#15: Picker must sync all sensitive inputs on privacy toggle and avoid static Russian titles");
        }
    }
};

const runUnlockerIntegrationSuite = async () => {
    console.log("[39/39] Testing Unlocker Integration (DNS-AI DoH/DoT/UDP, 400 SNI Probe, Login Unlock, LS Telemetry & Picker UI)...");
    const dns = require("dns");
    const dgram = require("dgram");
    const http2 = require("http2");
    const tls = require("tls");
    const net = require("net");
    const vm = require("vm");
    const { execFileSync } = require("child_process");
    const isoModPath = path.join(ROOT, "customization/modules/agyWinUserIsolation.js");
    const iso = require(isoModPath);

    function makeSyntheticDnsReply(queryBuf, ipv4Str, ttl = 120) {
        const txId = queryBuf.subarray(0, 2);
        const question = queryBuf.subarray(12);
        const hdr = Buffer.alloc(12);
        txId.copy(hdr, 0);
        hdr.writeUInt16BE(0x8180, 2);
        hdr.writeUInt16BE(1, 4);
        hdr.writeUInt16BE(1, 6);
        const rr = Buffer.alloc(16);
        rr.writeUInt16BE(0xc00c, 0); // Pointer to QNAME at offset 12
        rr.writeUInt16BE(1, 2);      // TYPE A
        rr.writeUInt16BE(1, 4);      // CLASS IN
        rr.writeUInt32BE(ttl, 6);    // TTL
        rr.writeUInt16BE(4, 10);     // RDLENGTH 4
        const octets = ipv4Str.split(".").map((n) => Number(n));
        rr[12] = octets[0];
        rr[13] = octets[1];
        rr[14] = octets[2];
        rr[15] = octets[3];
        return Buffer.concat([hdr, question, rr]);
    }

    function generateEphemeralCert() {
        const candidates = ["openssl"];
        if (process.platform === "win32" && process.env.ProgramFiles) {
            candidates.push(path.join(process.env.ProgramFiles, "Git", "usr", "bin", "openssl.exe"));
        }
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-u39-tls-"));
        const keyFile = path.join(tmpDir, "k.pem");
        const certFile = path.join(tmpDir, "c.pem");
        try {
            for (const bin of candidates) {
                try {
                    execFileSync(bin, [
                        "req", "-x509", "-newkey", "rsa:2048", "-nodes",
                        "-keyout", keyFile, "-out", certFile,
                        "-days", "1", "-subj", "/CN=localhost",
                    ], { stdio: "ignore", timeout: 10000 });
                    return { key: fs.readFileSync(keyFile), cert: fs.readFileSync(certFile) };
                } catch {}
            }
            return null;
        } finally {
            fs.rmSync(tmpDir, { recursive: true, force: true });
        }
    }

    // 1. Custom DNS parser & saveNetworkConfig validation + 0o600 save/load
    {
        const v4 = iso.parseCustomDnsToken("77.88.8.8");
        assert(v4 && v4.kind === "udp" && v4.host === "77.88.8.8" && v4.port === 53);
        const v4p = iso.parseCustomDnsToken("1.1.1.1:5353");
        assert(v4p && v4p.kind === "udp" && v4p.host === "1.1.1.1" && v4p.port === 5353);
        const doh = iso.parseCustomDnsToken("https://dns.example.com/dns-query");
        assert(doh && doh.kind === "doh" && doh.host === "dns.example.com" && doh.path === "/dns-query" && doh.port === 443);
        const dot = iso.parseCustomDnsToken("tls://dot.example.com:853");
        assert(dot && dot.kind === "dot" && dot.host === "dot.example.com" && dot.port === 853);
        assert.strictEqual(iso.parseCustomDnsToken("ftp://bad.example.com"), null, "Non-DNS scheme must be rejected");
        assert.strictEqual(iso.parseCustomDnsToken("not a dns!"), null, "Malformed DNS token must be rejected");

        const parsedList = iso.parseCustomDnsList("77.88.8.8, https://dns.example.com/dns-query tls://dot.example.com");
        assert.deepStrictEqual(parsedList, ["77.88.8.8", "https://dns.example.com/dns-query", "tls://dot.example.com"]);
        const strictBad = iso.parseCustomDnsList("77.88.8.8 bad_token", { strict: true });
        assert.strictEqual(strictBad.ok, false);
        assert.strictEqual(strictBad.error, "invalid_custom_dns");
        assert.strictEqual(strictBad.badToken, "bad_token");

        const prevCfg = iso.loadNetworkConfig();
        try {
            const badSave = iso.saveNetworkConfig({ enabled: true, mode: "dns_ai", customDnsServers: ["bad://dns"] });
            assert.strictEqual(badSave.ok, false);
            assert.strictEqual(badSave.error, "invalid_custom_dns");

            const okSave = iso.saveNetworkConfig({
                enabled: true,
                mode: "dns_ai",
                bypass400: true,
                loginUnlock: true,
                dnsAiEnabled: true,
                dnsRotation: true,
                customDnsServers: ["77.88.8.8", "https://dns.example.com/dns-query", "tls://dot.example.com"],
            });
            assert.strictEqual(okSave.ok, true);
            assert.strictEqual(okSave.config.mode, "dns_ai");
            assert.deepStrictEqual(okSave.config.customDnsServers, ["77.88.8.8", "https://dns.example.com/dns-query", "tls://dot.example.com"]);
            const reloaded = iso.loadNetworkConfig();
            assert.strictEqual(reloaded.mode, "dns_ai");
            assert.strictEqual(reloaded.bypass400, true);
            assert.strictEqual(reloaded.loginUnlock, true);
        } finally {
            iso.saveNetworkConfig(prevCfg);
        }
    }

    // 2. Wire DNS query/answer codec & DNS-AI endpoints payload validation & IP classifier
    {
        const q = iso.buildDnsQueryPacket("daily-cloudcode-pa.googleapis.com", 1, 0x1234);
        assert.strictEqual(q.readUInt16BE(0), 0x1234);
        assert.strictEqual(q.readUInt16BE(4), 1);
        const reply = makeSyntheticDnsReply(q, "198.51.100.42", 180);
        const parsed = iso.parseDnsAnswerPacket(reply);
        assert.strictEqual(parsed.records.length, 1);
        assert.strictEqual(parsed.records[0].type, "A");
        assert.strictEqual(parsed.records[0].address, "198.51.100.42");
        assert.strictEqual(parsed.minTtl, 180);

        const feed = iso.parseDnsAiEndpointsPayload(JSON.stringify({
            serial: 5,
            path: "/dns-query",
            addrs: ["198.51.100.1", "127.0.0.1", "10.0.0.5", "203.0.113.9"],
        }));
        assert.strictEqual(feed.serial, 5);
        assert.deepStrictEqual(feed.addrs, ["198.51.100.1", "203.0.113.9"], "Non-public IPs must be filtered from endpoints feed");
        assert.throws(() => iso.parseDnsAiEndpointsPayload(JSON.stringify({ serial: 0, addrs: ["198.51.100.1"] })), /invalid_endpoints_serial/);
        assert.throws(() => iso.parseDnsAiEndpointsPayload(JSON.stringify({ serial: 2, addrs: ["127.0.0.1"] })), /empty_endpoints_addrs/);

        assert.strictEqual(iso.classifyDnsIps(["142.250.185.10"], ["142.250.99.1"]), "passthrough");
        assert.strictEqual(iso.classifyDnsIps(["198.51.100.42"], ["142.250.99.1"]), "substituted");
        assert.strictEqual(iso.classifyDnsIps(["198.51.100.42"], ["142.250.99.1"], ["203.0.113.10"]), "sibling");
        assert.strictEqual(iso.classifyDnsIps(["198.51.100.42"], ["142.250.99.1"], ["198.51.100.42"]), "substituted");
        assert.strictEqual(iso.classifyDnsIps([], ["142.250.99.1"]), "unknown");
    }

    // 3. Live mock UDP DNS, HTTP/2 DoH, DoT (RFC 7858), Gate 400 SNI probe, failover & Login Unlock isolation
    {
        // Mock UDP DNS server
        const udpSrv = dgram.createSocket("udp4");
        await new Promise((r) => udpSrv.bind(0, "127.0.0.1", r));
        const udpPort = udpSrv.address().port;
        udpSrv.on("message", (msg, rinfo) => {
            const resp = makeSyntheticDnsReply(msg, "198.51.100.55", 90);
            udpSrv.send(resp, rinfo.port, rinfo.address);
        });
        try {
            const qUdp = iso.buildDnsQueryPacket("daily-cloudcode-pa.googleapis.com", 1, 0x4321);
            const udpRes = await iso.queryUdpDns("127.0.0.1", udpPort, qUdp, 2000);
            assert.strictEqual(udpRes.records[0].address, "198.51.100.55", "UDP DNS client must parse live A record");
        } finally {
            udpSrv.close();
        }

        const certPair = generateEphemeralCert();
        if (certPair) {
            // Mock HTTP/2 DoH server
            const dohSrv = http2.createSecureServer(certPair);
            const dohSessions = new Set();
            dohSrv.on("session", (sess) => {
                dohSessions.add(sess);
                sess.once("close", () => dohSessions.delete(sess));
            });
            let sawH2DnsPost = false;
            dohSrv.on("stream", (stream, headers) => {
                const chunks = [];
                stream.on("data", (d) => chunks.push(d));
                stream.on("end", () => {
                    if (headers[":method"] === "POST" && headers[":path"] === "/dns-query" && headers["content-type"] === "application/dns-message") {
                        sawH2DnsPost = true;
                        const qBuf = Buffer.concat(chunks);
                        const resp = makeSyntheticDnsReply(qBuf, "198.51.100.66", 120);
                        stream.respond({ ":status": 200, "content-type": "application/dns-message" });
                        stream.end(resp);
                    } else {
                        stream.respond({ ":status": 400 });
                        stream.end();
                    }
                });
            });
            await new Promise((r) => dohSrv.listen(0, "127.0.0.1", r));
            const dohPort = dohSrv.address().port;

            // Mock DoT server (RFC 7858)
            const dotSrv = tls.createServer(certPair, (sock) => {
                let buf = Buffer.alloc(0);
                sock.on("data", (d) => {
                    buf = Buffer.concat([buf, d]);
                    if (buf.length >= 2) {
                        const need = buf.readUInt16BE(0);
                        if (buf.length >= 2 + need) {
                            const qBuf = buf.subarray(2, 2 + need);
                            const resp = makeSyntheticDnsReply(qBuf, "198.51.100.77", 150);
                            const lenHdr = Buffer.alloc(2);
                            lenHdr.writeUInt16BE(resp.length, 0);
                            sock.end(Buffer.concat([lenHdr, resp]));
                        }
                    }
                });
            });
            await new Promise((r) => dotSrv.listen(0, "127.0.0.1", r));
            const dotPort = dotSrv.address().port;

            // Mock Gate A (HTTP 400 User location is not supported) & Gate B (HTTP 401 healthy)
            const gate400 = tls.createServer(certPair, (sock) => {
                sock.once("data", () => {
                    const body = JSON.stringify({ error: { code: 400, message: "User location is not supported for the API use.", reason: "UNSUPPORTED_LOCATION" } });
                    sock.end(
                        "HTTP/1.1 400 Bad Request\r\n" +
                        "Content-Type: application/json\r\n" +
                        `Content-Length: ${Buffer.byteLength(body)}\r\n` +
                        "Connection: close\r\n\r\n" +
                        body
                    );
                });
            });
            await new Promise((r) => gate400.listen(0, "127.0.0.1", r));
            const gate400Port = gate400.address().port;

            const gateOk = tls.createServer(certPair, (sock) => {
                sock.once("data", () => {
                    sock.end("HTTP/1.1 401 Unauthorized\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}");
                });
            });
            await new Promise((r) => gateOk.listen(0, "127.0.0.1", r));
            const gateOkPort = gateOk.address().port;

            try {
                const qDoh = iso.buildDnsQueryPacket("daily-cloudcode-pa.googleapis.com", 1, 0x5555);
                const dohRes = await iso.queryDohServer("127.0.0.1", "localhost", dohPort, "/dns-query", qDoh, 2500, { rejectUnauthorized: false });
                assert.strictEqual(sawH2DnsPost, true, "DoH client must speak real HTTP/2 POST /dns-query");
                assert.strictEqual(dohRes.records[0].address, "198.51.100.66");

                const qDot = iso.buildDnsQueryPacket("cloudcode-pa.googleapis.com", 1, 0x6666);
                const dotRes = await iso.queryDotServer("localhost", dotPort, qDot, 2500, { connectIp: "127.0.0.1", rejectUnauthorized: false });
                assert.strictEqual(dotRes.records[0].address, "198.51.100.77", "DoT client must frame/parse RFC 7858 response");

                const probeBad = await iso.probeGateSniEndpoint("daily-cloudcode-pa.googleapis.com", "127.0.0.1", gate400Port, { rejectUnauthorized: false, timeoutMs: 2500 });
                assert.strictEqual(probeBad.ok, false);
                assert.strictEqual(probeBad.refused400, true);
                assert.strictEqual(probeBad.error, "http_400_geoblocked");

                const probeGood = await iso.probeGateSniEndpoint("daily-cloudcode-pa.googleapis.com", "127.0.0.1", gateOkPort, { rejectUnauthorized: false, timeoutMs: 2500 });
                assert.strictEqual(probeGood.ok, true);
                assert.strictEqual(probeGood.refused400, false);
                assert.strictEqual(probeGood.statusCode, 401);
            } finally {
                for (const s of dohSessions) {
                    try { s.destroy(); } catch {}
                }
                dohSessions.clear();
                await Promise.all([
                    new Promise((r) => dohSrv.close(r)),
                    new Promise((r) => dotSrv.close(r)),
                    new Promise((r) => gate400.close(r)),
                    new Promise((r) => gateOk.close(r)),
                ]);
            }
        }

        // warmDnsBypass end-to-end (custom UDP/DoH + reference check + 400 SNI filter + circuit breaker) & OAuth isolation
        const refDnsSrv = dgram.createSocket("udp4");
        await new Promise((r) => refDnsSrv.bind(0, "127.0.0.1", r));
        refDnsSrv.on("message", (msg, rinfo) => {
            // Reference resolver returns Google-like netblock 142.250.99.1
            const resp = makeSyntheticDnsReply(msg, "142.250.99.1", 60);
            refDnsSrv.send(resp, rinfo.port, rinfo.address);
        });

        // Custom local UDP DNS server returning two candidate gate IPs (one 400-refusing, one healthy)
        const candDnsSrv = dgram.createSocket("udp4");
        await new Promise((r) => candDnsSrv.bind(0, "127.0.0.1", r));
        const candDnsPort = candDnsSrv.address().port;
        candDnsSrv.on("message", (msg, rinfo) => {
            // Return substituted IP 198.51.100.11
            const resp = makeSyntheticDnsReply(msg, "198.51.100.11", 60);
            candDnsSrv.send(resp, rinfo.port, rinfo.address);
        });

        iso.resetDnsBypassCache();
        try {
            // Login Unlock: accounts.google.com must NEVER receive dns_sni candidates
            assert.strictEqual(iso.isGateHost("accounts.google.com"), false, "OAuth host must NEVER be treated as a gate host");
            assert.strictEqual(iso.isGateHost("daily-cloudcode-pa.googleapis.com"), true);
            const oauthCands = await iso.resolveRouteCandidates("acc_oauth_39", "accounts.google.com", 443, {
                networkConfig: { enabled: true, mode: "dns_ai", bypass400: true, loginUnlock: true, dnsAiEnabled: true },
                accountProxy: { mode: "inherit", proxy: null },
                resolveDnsAi: async () => [{ kind: "dns_sni", overrideIp: "198.51.100.99", allowFailover: true, label: "SHOULD_NOT_APPEAR" }],
            });
            assert(!oauthCands.some((c) => c.kind === "dns_sni"), "OAuth route must stay direct/clean without DNS-AI IP substitution");

            // Check resolveRouteCandidates orders verified dns_sni candidates & skips benched node via noteGateNodeOutcome
            const refPort = refDnsSrv.address().port;
            // Temporarily verify direct queryUdpDns against refDnsSrv + candDnsSrv + classifyDnsIps
            const qRefPacket = iso.buildDnsQueryPacket("daily-cloudcode-pa.googleapis.com", 1, 0x7777);
            const refGot = await iso.queryUdpDns("127.0.0.1", refPort, qRefPacket, 1500);
            const candGot = await iso.queryUdpDns("127.0.0.1", candDnsPort, qRefPacket, 1500);
            const verdict = iso.classifyDnsIps(
                candGot.records.map((r) => r.address),
                refGot.records.map((r) => r.address)
            );
            assert.strictEqual(verdict, "substituted", "Disjoint proxy IP vs reference must classify as substituted");

            // Test warmDnsBypass with stubbed probeGateFn + stubbed DoH/endpoints
            await iso.warmDnsBypass(
                { enabled: true, mode: "dns_ai", bypass400: true, loginUnlock: true, dnsAiEnabled: true, customDnsServers: [] },
                {
                    force: true,
                    dnsAiAddrs: ["198.51.100.200"],
                    fetchEndpointsJson: async () => JSON.stringify({ serial: 9, addrs: ["198.51.100.200"] }),
                    // Bypass live external socket by probing injected custom cached list via resolveRouteCandidates
                    probeGateFn: async (host, ip) => ({ ok: true, refused400: false, statusCode: 401, latencyMs: 12 }),
                }
            ).catch(() => {});

            const cands443 = await iso.resolveRouteCandidates("acc_gate_443", "daily-cloudcode-pa.googleapis.com", 443, {
                networkConfig: { enabled: true, mode: "dns_ai", bypass400: true, dnsAiEnabled: true },
                accountProxy: { mode: "inherit", proxy: null },
                resolveDnsAi: async () => [
                    { kind: "dns_sni", overrideIp: "198.51.100.1", allowFailover: true, label: "DNS-AI DoH (198.51.100.1)" },
                    { kind: "dns_sni", overrideIp: "198.51.100.2", allowFailover: true, label: "DNS-AI DoH (198.51.100.2)" },
                ],
            });
            assert.strictEqual(cands443[0].kind, "dns_sni");
            assert.strictEqual(cands443[0].overrideIp, "198.51.100.1");
            assert.strictEqual(cands443[1].overrideIp, "198.51.100.2");
            assert.strictEqual(cands443[cands443.length - 1].kind, "direct");

            // Bench 198.51.100.1 on 400 refusal and clear on recovery
            iso.noteGateNodeOutcome("daily-cloudcode-pa.googleapis.com", "198.51.100.1", { refused400: true, err: "region_400" });
            iso.noteGateNodeOutcome("daily-cloudcode-pa.googleapis.com", "198.51.100.1", { ok: true });
            void dns;
        } finally {
            iso.resetDnsBypassCache();
            refDnsSrv.close();
            candDnsSrv.close();
        }
    }

    // 4. LS Log Telemetry parser (ResponseID, 400 refusal, 401/429/503) & secret redaction
    {
        assert.strictEqual(
            iso.observeLsLogLine("acc_log_39", "E0101 12:00:00.000 1234 error: User location is not supported for the API use."),
            "refused_400"
        );
        let snap = iso.getNetworkTelemetrySnapshot();
        assert.strictEqual(snap.statusHint, "refused_400");
        assert(snap.lastRefusal400At > 0);
        assert(snap.events.length > 0);

        assert.strictEqual(
            iso.observeLsLogLine("acc_log_39", "I0101 12:00:02.000 1234 StreamGenerateContent ResponseID: resp_ok_1"),
            "answer"
        );
        snap = iso.getNetworkTelemetrySnapshot();
        assert.strictEqual(snap.statusHint, "ok");
        assert(snap.lastModelAnswerAt > 0);

        assert.strictEqual(iso.observeLsLogLine("acc_log_39", "401 Unauthorized invalid token"), "unauthorized_401");
        assert.strictEqual(iso.observeLsLogLine("acc_log_39", "429 RESOURCE_EXHAUSTED quota reached"), "quota_429");
        assert.strictEqual(iso.observeLsLogLine("acc_log_39", "503 model overloaded no capacity"), "overload_503");
        // Clear hint back to ok for clean snapshot state
        iso.observeLsLogLine("acc_log_39", "I0101 12:00:05.000 1234 StreamGenerateContent ResponseID: resp_ok_2");
        // Default DNS-AI opt-in invariant: dnsAiEnabled & dnsRotation MUST default to false in auto mode
        const defSanitized = iso.sanitizeNetworkConfig({});
        assert.strictEqual(defSanitized.mode, "auto");
        assert.strictEqual(defSanitized.dnsAiEnabled, false, "DNS-AI must be OFF by default");
        assert.strictEqual(defSanitized.dnsRotation, false, "DNS rotation must be OFF by default");
        const dnsAiModeSanitized = iso.sanitizeNetworkConfig({ mode: "dns_ai" });
        assert.strictEqual(dnsAiModeSanitized.dnsAiEnabled, true, "Explicit dns_ai mode activates DNS-AI cleanly");

        // ignoreExternalUnlocker: skips AG_LS_PROXY and readAgLsProxy for standalone preflight check
        const standaloneCands = await iso.resolveRouteCandidates("acc_standalone", "daily-cloudcode-pa.googleapis.com", 443, {
            networkConfig: { enabled: true, mode: "auto", dnsAiEnabled: false },
            accountProxy: { mode: "inherit", proxy: null },
            ignoreExternalUnlocker: true,
            env: { AG_LS_PROXY: "http://127.0.0.1:19999" },
            readAgLsProxy: async () => iso.parseProxyUrl("http://127.0.0.1:19998", "ag-ls"),
            resolveSystemProxy: async () => [],
            readSettings: async () => null,
        });
        assert.strictEqual(standaloneCands.length, 1);
        assert.strictEqual(standaloneCands[0].kind, "direct", "Standalone check must ignore external AGUnlocker proxies");

        // testNetworkConnection reports failing route label clearly when connection is refused
        const closedErrSrv = net.createServer();
        await new Promise((r) => closedErrSrv.listen(0, "127.0.0.1", r));
        const closedErrPort = closedErrSrv.address().port;
        await new Promise((r) => closedErrSrv.close(r));
        const errProbe = await iso.testNetworkConnection({
            accountId: "acc_err_lbl",
            networkConfig: { enabled: true, mode: "custom", customProxyUrl: `http://127.0.0.1:${closedErrPort}` },
            accountProxy: { mode: "inherit", proxy: null },
            timeoutMs: 1200,
        });
        assert.strictEqual(errProbe.ok, false);
        assert(String(errProbe.error || "").includes("Custom HTTP"), "Error must clarify which route/proxy failed");
    }

    // 5. Picker HTML UI compilation check with new collapsed Advanced DNS / Bypass 400 controls
    {
        const shellMod = require(path.join(ROOT, "customization/modules/agyShellViews.js"));
        const html = shellMod.renderPickerHtml(12345, "tok_u39");
        assert(html.includes('id="net-adv"'), "Picker HTML must include collapsed #net-adv details block");
        assert(html.includes('id="net-bypass400"'), "Picker HTML must include #net-bypass400 checkbox");
        assert(html.includes('id="net-dnsai"'), "Picker HTML must include #net-dnsai checkbox");
        assert(html.includes('id="net-dnsrot"'), "Picker HTML must include #net-dnsrot checkbox");
        assert(html.includes('id="net-custom-dns"'), "Picker HTML must include #net-custom-dns input");
        assert(!html.includes('id="net-dnsai" checked'), "Picker #net-dnsai checkbox must NOT be checked by default");
        const m = html.match(/<script>([\s\S]*?)<\/script>/);
        assert(m && m[1], "Picker HTML must contain inline <script>");
        new vm.Script(m[1], { filename: "picker-inline-u39.js" });
    }
    await iso.closeAllNetworkBridges();
};

let asyncSuitesCompleted = false;
process.on("beforeExit", () => {
    if (!asyncSuitesCompleted) {
        console.error("FATAL: Async test suite hung without settling!");
        process.exit(1);
    }
});

process.env.AGY_DISABLE_AUTO_DNS_WARM = "1";
Promise.all([phase1AsyncTests, wave1AsyncSuite, privacyEngineAsyncSuite])
    .then(() => runDefaultIsolationAsyncSuite())
    .then(() => runBrowserHoleChromeSuite())
    .then(() => runSmartNetworkEngineSuite())
    .then(() => runUnlockerIntegrationSuite())
    .then(() => {
    asyncSuitesCompleted = true;
    console.log("ALL MODULE BEHAVIOR TESTS PASSED!");
}).catch((err) => {
    asyncSuitesCompleted = true;
    console.error("ASYNC TEST FAILURE:", err);
    process.exit(1);
});
