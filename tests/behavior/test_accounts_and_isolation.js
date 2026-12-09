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
        console.log("=== Suite: Accounts, Quotas, TabManager & Isolation ===");
        const applyHostHooks = (targetRel) => {
            const hooksManifest = JSON.parse(fs.readFileSync(path.join(ROOT, "customization/hooks/host-hooks.json"), "utf8"));
            const entry = hooksManifest.files.find((f) => f.target === targetRel);
            assert(entry, `Missing host hook spec for ${targetRel}`);
            let code = fs.readFileSync(path.join(ROOT, "customization/original_system", path.basename(targetRel)), "utf8").replace(/\r\n/g, "\n");
            for (const h of entry.hooks) {
                const parts = code.split(h.anchor);
                assert.strictEqual(parts.length - 1, h.expectedCount ?? 1, `Hook ${targetRel}:${h.id} expected ${h.expectedCount ?? 1} anchor match(es), got ${parts.length - 1}`);
                if (h.mode === "insert_after") code = parts[0] + h.anchor + h.code + parts.slice(1).join(h.anchor);
                else if (h.mode === "insert_before") code = parts[0] + h.code + h.anchor + parts.slice(1).join(h.anchor);
                else code = parts[0] + h.code + parts.slice(1).join(h.anchor);
            }
            return code;
        };
        const loadPatchedHostModule = (targetRel) => {
            const code = applyHostHooks(targetRel);
            const virtualPath = path.join(ROOT, "customization", path.basename(targetRel));
            const mod = new Module(virtualPath);
            mod.filename = virtualPath;
            mod.paths = Module._nodeModulePaths(path.join(ROOT, "customization"));
            mod._compile(code, virtualPath);
            return mod.exports;
        };
        const bindTabManagerStubs = (tm, stubs) => {
            tm.setHostDeps({
                electron: stubs.electron,
                constants: stubs["./constants"],
                windowState: stubs["./windowState"],
                utils: stubs["./utils"],
                languageServer: stubs["./languageServer"],
                authBootstrap: stubs["./authBootstrap"],
                customScheme: stubs["./customScheme"],
                externalUrl: stubs["./externalUrl"],
                debugConsole: stubs["./debugConsole"],
                keybindings: stubs["./keybindings"],
                previewViewers: stubs["./computer/previewViewers"],
                wsl: stubs["./wsl"],
                mainActuator: stubs["./actuator/mainClient"],
                paths: stubs["./paths"],
                wcvBrowserRegistry: stubs["./wcvBrowserRegistry"],
                wallpaperEngine: stubs["./wallpaperEngine"],
                accounts: stubs["./accounts"],
                get proxyForwarding() {
                    return stubs["./proxyForwarding"] || null;
                },
            });
        };
        const pathsMock = {
            getSharedConfigDir: () => os.tmpdir(),
            getActiveProfileName: () => "",
        };
        const pluginHost = require(path.join(ROOT, "customization/agy/core/pluginHost.js"));
        const bootstrap = require(path.join(ROOT, "customization/agy/core/bootstrap.js"));
        const netSecurity = require(path.join(ROOT, "customization/agy/core/netSecurity.js"));
        const mediaScanner = require(path.join(ROOT, "customization/agy/services/mediaScanner.js"));
        const winIsolationSvc = require(path.join(ROOT, "customization/agy/services/winIsolation.js"));
        const proxyForwardingSvc = require(path.join(ROOT, "customization/agy/services/proxyForwarding.js"));
        const iso = { ...winIsolationSvc, ...proxyForwardingSvc };
        const agyAccMod = require(path.join(ROOT, "customization/agy/services/accountsStore.js"));
        agyAccMod.setDeps({ paths: pathsMock, winIsolation: winIsolationSvc, proxyForwarding: proxyForwardingSvc });
        const wallpaperPlugin = require(path.join(ROOT, "customization/agy/plugins/wallpaperPlugin.js"));
        const extrasMod = require(path.join(ROOT, "customization/agy/plugins/extrasPlugin.js"));
        const accountsPlugin = require(path.join(ROOT, "customization/agy/plugins/accountsPlugin.js"));
        const mediaPlugin = require(path.join(ROOT, "customization/agy/plugins/mediaPlugin.js"));
        const i18nPlugin = require(path.join(ROOT, "customization/agy/plugins/i18nPlugin.js"));
        const shellRenderer = require(path.join(ROOT, "customization/agy/shell/shellRenderer.js"));
        mediaScanner.setPathsProvider(pathsMock);
        extrasMod.setPathsProvider(pathsMock);
        bootstrap.registerService("paths", pathsMock);
        bootstrap.registerService("readAppearanceConfig", mediaScanner.readAppearanceConfig);
        bootstrap.registerService("readExtrasConfigSync", extrasMod.readExtrasConfigSync);
        bootstrap.registerService("accountsStore", agyAccMod);
        for (const p of [i18nPlugin, mediaPlugin, extrasMod, wallpaperPlugin, accountsPlugin]) {
            pluginHost.registerPlugin(p);
        }
        pluginHost.initEnabledPlugins(bootstrap);
        const wp = { ...mediaScanner, ...netSecurity, ...bootstrap, ...wallpaperPlugin };
        const wpCode = [
            "customization/agy/core/bootstrap.js",
            "customization/agy/services/mediaScanner.js",
            "customization/agy/plugins/wallpaperPlugin.js",
        ].map((rel) => fs.readFileSync(path.join(ROOT, rel), "utf8")).join("\n");
        const { extractUserTelemetryFromUserStatus: extractTelemetry } = extrasMod;
        const shellDeps = {
            readAppearanceConfig: mediaScanner.readAppearanceConfig,
            readExtrasConfigSync: extrasMod.readExtrasConfigSync,
            getAccountsSnapshot: agyAccMod.getAccountsSnapshot,
        };
        const shell = {
            renderTabBarHtml: (port, tok, deps) => shellRenderer.renderTabBarHtml(port, tok, deps || shellDeps),
            renderPickerHtml: (port, tok, deps) => shellRenderer.renderPickerHtml(port, tok, deps || shellDeps),
        };
        console.log("[6/23] Testing real accountsStore runtime state with background LS...");
        (() => {
            const runningProfiles = new Set(["bg_active"]);
            agyAccMod.setDeps({
                languageServer: { getRunningProfiles: () => Array.from(runningProfiles) },
            });
            try {
                agyAccMod.updateRuntimeState("bg_active", { tabOpen: false, status: "ready", activeAgentCount: 2 });
                const stRunning = agyAccMod.getRuntimeState("bg_active");
                assert.strictEqual(stRunning.status, "working", "Status must remain working while background server is alive");

                agyAccMod.updateRuntimeState("bg_inactive", { tabOpen: false, status: "ready" });
                const stDead = agyAccMod.getRuntimeState("bg_inactive");
                assert.strictEqual(stDead.status, "stopped", "Status should be stopped when neither tab nor LS is running");
            } finally {
                agyAccMod.setDeps({ languageServer: null });
            }
        })();

        console.log("[10/10] Testing quota model display rules, label sanitization, and tier-specific pool grouping...");
        (() => {
            const agyAccounts = agyAccMod;
            const { extractUserTelemetryFromUserStatus } = extrasMod;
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

        console.log("[13/16] Testing P0-2 & P0-3 agyWinUserIsolation hardening & agyUiContrast WCAG invariants...");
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
        assert(adminPs.includes('Rename-LocalUser'), "Admin script must support native Rename-LocalUser action");
        assert.strictEqual(iso.buildWinUsername("acc_1", "Работа"), "AgyAcc_rabota", "buildWinUsername must transliterate Russian label into ASCII AgyAcc_<slug>");
        assert.deepStrictEqual(iso.parseAgyUsersGroupMembers("COMPUTER\\AgyAcc_abcd1234\r\nPC\\AgyAcc_rabota\r\nAgyAcc_0123abcd\r\n"), ["AgyAcc_abcd1234", "AgyAcc_rabota", "AgyAcc_0123abcd"]);
        assert.deepStrictEqual(iso.parseAgyUsersGroupMembers(""), []);
        assert(adminPs.includes('Invoke-IcaclsChecked @($canonDataRoot, "/inheritance:r"'), "dataRoot must strip inherited Users write ACLs");
        assert(adminPs.includes('Invoke-IcaclsChecked @($canonSharedBin, "/inheritance:r"'), "sharedBin must strip inherited Users write ACLs");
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
            const tmPath = path.join(ROOT, "customization/agy/services/tabManager.js");
            delete require.cache[require.resolve(tmPath)];
            tabMgr = require(tmPath);
            bindTabManagerStubs(tabMgr, { electron: require("electron"), ...stubMap });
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

        console.log("[17/20] Testing P0-10 async route safety, P0-12 context ring listener & P1-13 quota resilience...");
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
        const accResolvedPath = require.resolve(path.join(ROOT, "customization/agy/services/accountsStore.js"));
        const prevAccCache18 = require.cache[accResolvedPath];
        try {
            const accPath = accResolvedPath;
            delete require.cache[accPath];
            const freshAcc = require(accPath);
            freshAcc.invalidateAccountsCache();
            freshAcc.setDeps({
                paths: { getSharedConfigDir: () => isoAccDir, getActiveProfileName: () => "default" },
                winIsolation: winIsolationSvc,
                proxyForwarding: proxyForwardingSvc,
            });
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
            if (prevAccCache18) require.cache[accResolvedPath] = prevAccCache18;
            bootstrap.registerService("accountsStore", agyAccMod);
            bootstrap.registerService("getAccountProxyConfig", agyAccMod.getAccountProxyConfig);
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
            let resolveSlowStop = null;
            let resolveSlowOpenAcc2 = null;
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
                        if (id === "acc_slow_2") { resolveSlowOpenAcc2 = () => resolve({ port: 55112, csrf: "csrf_s2" }); return; }
                        resolve({ port: 55110, csrf: "csrf_ok" });
                    }),
                    stopProfileServer: async (id) => {
                        if (id === "acc_stop_race" || id === "acc_close_1") {
                            await new Promise((r) => { resolveSlowStop = r; });
                        }
                        return { ok: true };
                    },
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
                "./accounts": {
                    getAccountById: (id) => ({ id, displayName: id, isolationReady: true }),
                    updateRuntimeState() {},
                    emitAccountsChanged() {},
                    loadAccounts: () => [],
                },
            };
            try {
                const tmPath = path.join(ROOT, "customization/agy/services/tabManager.js");
                delete require.cache[require.resolve(tmPath)];
                const tm = require(tmPath);
                bindTabManagerStubs(tm, tmStubs);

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

                // 2b. Reopen after closeAccountTab while stopServer is pending must succeed without returning cancelled
                await tm.openOrActivateAccount("acc_stop_race");
                const closeStopP = tm.closeAccountTab("acc_stop_race", { stopServer: true });
                await new Promise((r) => setTimeout(r, 10));
                const reopenStopP = tm.openOrActivateAccount("acc_stop_race");
                if (resolveSlowStop) { const fn = resolveSlowStop; resolveSlowStop = null; fn(); }
                const [closeStopRes, reopenStopRes] = await Promise.all([closeStopP, reopenStopP]);
                assert.strictEqual(closeStopRes.superseded, true);
                assert.strictEqual(reopenStopRes.ok, true, "Reopening account after close must NOT receive stale cancelled result");
                await tm.closeAccountTab("acc_stop_race", { stopServer: false });

                // 2c. closeAccountTab concurrent with openOrActivateAccount(other) must NOT force picker over pending activation
                await tm.openOrActivateAccount("acc_close_1");
                const slowOpenAcc2P = tm.openOrActivateAccount("acc_slow_2");
                const close1ConcurrentP = tm.closeAccountTab("acc_close_1", { stopServer: true });
                await new Promise((r) => setTimeout(r, 15));
                if (resolveSlowStop) { const fn = resolveSlowStop; resolveSlowStop = null; fn(); }
                if (resolveSlowOpenAcc2) { const fn = resolveSlowOpenAcc2; resolveSlowOpenAcc2 = null; fn(); }
                const [, slowAcc2Res] = await Promise.all([close1ConcurrentP, slowOpenAcc2P]);
                assert.strictEqual(slowAcc2Res.ok, true);
                assert.strictEqual(tm.getViewMode(), "tab", "Closing previous tab must NOT override concurrent openOrActivateAccount with picker");
                await tm.closeAccountTab("acc_slow_2", { stopServer: false });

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

                // 5. Isolated WebContentsView sessions are routed via external proxy with loopback bypass
                let mockProxy = { host: "127.0.0.1", port: 10809, hostPort: "127.0.0.1:10809", url: "http://127.0.0.1:10809", source: "registry" };
                tmStubs["./proxyForwarding"] = { resolveExternalProxy: async () => mockProxy };
                const proxyCalls = [];
                const pxSes = { setProxy: async (cfg) => { proxyCalls.push(cfg); } };
                const defSes = { setProxy: async (cfg) => { proxyCalls.push({ def: cfg }); } };
                assert.strictEqual(await tm.applyAccountSessionProxy(defSes, "default"), null, "Default session must keep system proxy");
                assert.strictEqual(proxyCalls.length, 0);
                await tm.applyAccountSessionProxy(pxSes, "acc_px");
                assert.deepStrictEqual(proxyCalls[0], { proxyRules: "http://127.0.0.1:10809", proxyBypassRules: "localhost,127.0.0.1,::1,[::1],<local>" });
                mockProxy = null;
                await tm.applyAccountSessionProxy(pxSes, "acc_px");
                assert.deepStrictEqual(proxyCalls[1], { mode: "system" }, "External proxy off must revert previously proxied session to system");
                await tm.applyAccountSessionProxy(pxSes, "acc_px");
                assert.strictEqual(proxyCalls.length, 2, "Never-proxied session must not be touched when external proxy is off");
                delete tmStubs["./proxyForwarding"];
            } finally {
                Module._load = prevTmLoad;
            }
        }

        {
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
        const accDelPath = require.resolve(path.join(ROOT, "customization/agy/services/accountsStore.js"));
        const prevAccDelCache = require.cache[accDelPath];
        try {
            delete require.cache[accDelPath];
            const accMod = require(accDelPath);
            accMod.invalidateAccountsCache();
            accMod.setDeps({
                paths: { getSharedConfigDir: () => purgeRoot, getActiveProfileName: () => "default" },
                winIsolation: winIsolationSvc,
                proxyForwarding: proxyForwardingSvc,
                tabManager: { hasMainWindow: () => true, closeAccountTab: async () => ({ ok: true }) },
                languageServer: { stopProfileServer: async () => ({ ok: true }) },
            });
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
            if (prevAccDelCache) require.cache[accDelPath] = prevAccDelCache;
            bootstrap.registerService("accountsStore", agyAccMod);
            fs.rmSync(purgeRoot, { recursive: true, force: true });
        }

        // 3. paths.js::getGeminiDirForProfile must reject out-of-sandbox explicitDir
        const prevPathsLoad = Module._load;
        Module._load = function (request, parent, isMain) {
            if (request === "./constants") return {};
            return prevPathsLoad.apply(this, arguments);
        };
        try {
            const pathsMod = loadPatchedHostModule("dist/paths.js");
            pathsMod.resetPathsStateForTest();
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

        {
        // 3. Avatar URL sanitization
        assert.strictEqual(agyAccMod.sanitizeAvatarUrl("https://lh3.googleusercontent.com/a/avatar.png"), "https://lh3.googleusercontent.com/a/avatar.png");
        assert.strictEqual(agyAccMod.sanitizeAvatarUrl("data:image/png;base64,iVBORw0KGgo="), "data:image/png;base64,iVBORw0KGgo=");
        assert.strictEqual(agyAccMod.sanitizeAvatarUrl("http://127.0.0.1:12345/evil"), "", "Plain HTTP avatar must be stripped");
        assert.strictEqual(agyAccMod.sanitizeAvatarUrl("file://///evil-smb/share/a.png"), "", "file:// / SMB UNC avatar must be stripped");
        assert.strictEqual(agyAccMod.sanitizeAvatarUrl("javascript:alert(1)"), "", "javascript: avatar must be stripped");
        assert.strictEqual(agyAccMod.sanitizeAvatarUrl("data:image/svg+xml;base64,PHN2Zz4="), "", "SVG data URI avatar must be stripped");
        assert.strictEqual(agyAccMod.sanitizeAvatarUrl("data:image/png;base64," + "A".repeat(70000)), "", "Oversized data URI avatar must be stripped");

        }

        {
    console.log("[23/23] Testing P1-5 Privacy Mode leak closure (OS title, tabbar/picker HTML, Shadow DOM) & P1-2 LS log redaction...");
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
            "./accounts": {
                getAccountById: (id) => ({ id, customLabel: "", displayName: "", email: "private.user@gmail.com", isolationReady: true }),
                updateRuntimeState() {},
                emitAccountsChanged() {},
                loadAccounts: () => [],
            },
        };
        try {
            const tmPath = path.join(ROOT, "customization/agy/services/tabManager.js");
            delete require.cache[require.resolve(tmPath)];
            const tmPriv = require(tmPath);
            bindTabManagerStubs(tmPriv, titleStubs);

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
        // 3. P1-2: languageServer.js + lsPool.js redacts auth/open URLs and blocks non-OAuth openExternal from isolated LS
        const lsHookedCode = applyHostHooks("dist/languageServer.js");
        const lsPoolCode = fs.readFileSync(path.join(ROOT, "customization/agy/host/lsPool.js"), "utf8");
        assert(lsHookedCode.includes("require('./agy/host/lsPool')"), "hooked languageServer.js must delegate to ./agy/host/lsPool");
        assert(lsPoolCode.includes("redactUrlTokens(authMatch[0])"), "lsPool.js must redact AUTH_URL_PATTERN in logs");
        assert(lsPoolCode.includes("Blocked non-OAuth openExternal from isolated LS"), "lsPool.js must block non-OAuth openExternal for isolated LS");
        assert(lsPoolCode.includes('openExternalSafely?.(openUrl, "unconfirmed")'), "lsPool.js must route openUrl through openExternalSafely");
        }

        const tmCodeP2 = fs.readFileSync(path.join(ROOT, "customization/agy/services/tabManager.js"), "utf8");
        assert(
            /wc\.setZoomLevel\(stored\);\s*\}\s*finally\s*\{\s*restoring\s*=\s*false;\s*\}/.test(tmCodeP2),
            "P2-7: zoom restoring flag must reset in finally"
        );
        assert(tmCodeP2.includes("if (_pendingActivationAccountId && _pendingActivationAccountId !== accountId)"), "P2-7: activateNow must guard against stealing focus");

        {
        // P2-5: syncCurrentAccount must NOT create phantom accounts for unknown accountId
        const phDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-phantom-"));
        const prevPhLoad = Module._load;
        Module._load = function (request, parent, isMain) {
            if (request === "electron") return { app: { getPath: () => phDir, getVersion: () => "2.35.0", isPackaged: false } };
            if (request === "./paths") return { getSharedConfigDir: () => phDir, getActiveProfileName: () => "default" };
            return prevPhLoad.apply(this, arguments);
        };
        const accPhPath = require.resolve(path.join(ROOT, "customization/agy/services/accountsStore.js"));
        const prevAccPhCache = require.cache[accPhPath];
        try {
            delete require.cache[accPhPath];
            const accPh = require(accPhPath);
            accPh.invalidateAccountsCache();
            accPh.setDeps({
                paths: { getSharedConfigDir: () => phDir, getActiveProfileName: () => "default" },
                winIsolation: winIsolationSvc,
                proxyForwarding: proxyForwardingSvc,
            });
            accPh.saveAccounts([{ id: "default", displayName: "Primary" }]);
            const phRes = accPh.syncCurrentAccount("acc_phantom_999", { displayName: "Ghost", email: "ghost@example.com" });
            assert.strictEqual(phRes.ok, false, "Unknown accountId must be rejected by syncCurrentAccount");
            assert.strictEqual(phRes.error, "unknown_account");
            assert(!accPh.loadAccounts().some((a) => a.id === "acc_phantom_999"), "Phantom account must never be written to disk");
        } finally {
            Module._load = prevPhLoad;
            if (prevAccPhCache) require.cache[accPhPath] = prevAccPhCache;
            bootstrap.registerService("accountsStore", agyAccMod);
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

        // 6. agyAccounts serializeAccount preserves legacy isolationMode on Windows
        const savedSer = agyAccMod.serializeAccount({ id: "acc_leg", isolationMode: "legacy", email: "leg@example.com" });
        const expectedIsoMode = process.platform === "win32" ? "legacy" : "profile";
        assert.strictEqual(savedSer.isolationMode, expectedIsoMode, "serializeAccount must preserve 'legacy' isolationMode on win32");

        {
        console.log("[34/34] Testing Wave 1 (sidebar metrics sync, composer spacing, FOUC guards, profile ID clone protection, avatar cache & Picker scrollbar)...");
        const accounts34 = agyAccMod;
        const winIso34 = iso;
        const extras34 = extrasMod;
        const shellViews34 = shell;
        const wp34 = wp;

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
                const handled = bootstrap.dispatchHttpRoute(reqUrl, fakeReq, fakeRes, { authRole: "shell" });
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
        }

        {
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
                    const pathsMod = loadPatchedHostModule("dist/paths.js");
                    pathsMod.resetPathsStateForTest();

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
                const winIso = iso;
                const defWinUser = winIso.buildWinUsername("default");
                assert(/^AgyAcc_[a-f0-9]{8}$/.test(defWinUser), `Invalid default winUser: ${defWinUser}`);
                assert(defWinUser.length <= 20, "Default winUser must fit Windows SAM limit");
                assert.strictEqual(winIso.isIsolatedAccountProvisionedSync("default", ""), false, "Empty winUser must not report default as provisioned");
                const expectedProgData = String(process.env.PROGRAMDATA || process.env.ProgramData || "C:\\ProgramData").trim();
                assert.strictEqual(
                    winIso.getIsolatedGeminiDir("default"),
                    path.join(expectedProgData, "AntigravityAccounts", "default", ".gemini")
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

                const tmMockIso = {
                    hasMainWindow: () => true,
                    closeAccountTab: async (id) => { if (id === "default") closedTabCount++; return { ok: true }; },
                    getActiveAccountId: () => "default",
                    getOpenAccountIds: () => [],
                    getViewMode: () => "picker",
                };
                const lsMockIso = {
                    getRunningProfiles: () => [],
                    stopProfileServer: async (id) => { if (id === "default") stoppedLsCount++; return { ok: true }; },
                };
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
                    return prevAccLoad.apply(this, arguments);
                };
                const accPathSec3 = require.resolve(path.join(ROOT, "customization/agy/services/accountsStore.js"));
                const prevAccSec3Cache = require.cache[accPathSec3];
                try {
                    const pathsMod = loadPatchedHostModule("dist/paths.js");
                    pathsMod.resetPathsStateForTest();
                    delete require.cache[accPathSec3];
                    const accMod = require(accPathSec3);
                    accMod.invalidateAccountsCache();
                    accMod.setDeps({
                        paths: pathsMod,
                        winIsolation: mockWinIso,
                        proxyForwarding: mockWinIso,
                        tabManager: tmMockIso,
                        languageServer: lsMockIso,
                    });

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
                    assert.strictEqual(slowProvisionCalls, process.platform === "win32" ? 1 : 0, "Concurrent calls must not trigger duplicate provisioning");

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
                    if (prevAccSec3Cache) require.cache[accPathSec3] = prevAccSec3Cache;
                    else delete require.cache[accPathSec3];
                    bootstrap.registerService("accountsStore", agyAccMod);
                    bootstrap.registerService("getAccountProxyConfig", agyAccMod.getAccountProxyConfig);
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
                    "./accounts": {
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
                    "./proxyForwarding": {
                        resolveExternalProxy: async () => ({ host: "127.0.0.1", port: 10809, url: "http://127.0.0.1:10809", source: "registry" }),
                    },
                };
                try {
                    const tmPath = path.join(ROOT, "customization/agy/services/tabManager.js");
                    delete require.cache[require.resolve(tmPath)];
                    const tm = require(tmPath);
                    bindTabManagerStubs(tm, tmStubs);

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

            // 5. Security & UI wiring checks (bootstrap, plugins, shellRenderer, main, lsPool, schemeAndIpc)
            {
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
                    bootstrap.dispatchHttpRoute(new URL(`http://127.0.0.1:12345${urlPath}`), req, res, { authRole: "shell" });
                    req.emit("data", Buffer.from(rawBody));
                    req.emit("end");
                });
                const badIso = await callExtras("/accounts/default-isolation", JSON.stringify({ enabled: "yes" }));
                assert.strictEqual(badIso.status, 400, "/accounts/default-isolation must validate boolean enabled");

                const shellSrc = fs.readFileSync(path.join(ROOT, "customization/agy/shell/picker.js"), "utf8");
                assert(shellSrc.includes("/accounts/default-isolation"), "Picker UI must wire /accounts/default-isolation");
                assert(shellSrc.includes("confirmDefaultIso"), "Picker UI must guard default isolation toggle with confirmation");
                assert(shellSrc.includes('e.key === "Escape"') && shellSrc.includes("confirmDefaultIso = false"), "Picker UI must allow Escape to cancel confirmation");

                const extrasSrc = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/contextAndSidebar.js"), "utf8");
                assert(extrasSrc.includes('isolated: typeof saved.isolated === "boolean"'), "agyExtras updateAccountButtonUi must forward isolated flag for default subtitle");

                const mainSrc = applyHostHooks("dist/main.js") + "\n" + fs.readFileSync(path.join(ROOT, "customization/agy/host/appLifecycle.js"), "utf8");
                assert(mainSrc.includes("isDefaultProfileIsolated"), "main.js + appLifecycle.js must support --agy-profile=default userData isolation when enabled");

                const lsSrc = applyHostHooks("dist/languageServer.js") + "\n" + fs.readFileSync(path.join(ROOT, "customization/agy/host/lsPool.js"), "utf8");
                assert(lsSrc.includes("isDefaultProfileIsolated"), "lsPool.js must support isolated default LS launch");
                assert(lsSrc.includes("await proxyForwarding.resolveExternalProxy(") && !lsSrc.includes("resolveExternalProxy({ force: true })"), "LS startup must discover external OS / port proxy without forcing warm cache flush");
                assert(lsSrc.includes("proxy: launchProxy"), "isolated LS runner must receive the resolved proxy snapshot");
                assert(lsSrc.includes("!useWinIsolation && launchProxy"), "native & non-Windows LS must also receive external proxy routing");
                assert(lsSrc.includes("proxyForwarding.applyProxyEnv(env, launchProxy)"), "native default LS must export proxy variables to the Go server");

                const ipcSrc = applyHostHooks("dist/ipcHandlers.js") + "\n" + fs.readFileSync(path.join(ROOT, "customization/agy/host/schemeAndIpc.js"), "utf8");
                assert(!ipcSrc.includes("accId !== 'default'"), "ipcHandlers.js + schemeAndIpc.js must allow workspace folder access grant for isolated default");
            }
        } finally {
            fs.rmSync(tmpAppData, { recursive: true, force: true });
        }
        }

        {
        // 4. agyTabManager.closeAccountTab disposes only WCV browser entries owned by closed account WebContents
        const disposedKeys37 = [];
        const createdWcIds37 = [];
        let nextWcId37 = 100;
        const registry37 = {
            entries: new Map(),
            dispose: (k) => { disposedKeys37.push(k); registry37.entries.delete(k); },
        };
        const tmModPath37 = path.join(ROOT, "customization/agy/services/tabManager.js");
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
            "./proxyForwarding": { resolveExternalProxy: async () => null },
            "./wallpaperEngine": {
                readAppearanceConfig: () => ({ privacyMode: false, stopServerOnTabClose: false }),
                ensureLocalServer() {},
                getLocalServerPort: () => 12345,
                getLocalServerToken: () => "tok_37",
                attachWallpaperCspToSession() {},
                injectWallpaperUi() {},
            },
            "./wcvBrowserRegistry": { wcvBrowserRegistry: registry37 },
            "./accounts": {
                getAllAccounts: () => [{ id: "default" }, { id: "acc2" }],
                getAccountById: (id) => ({ id, isolationReady: true }),
                loadAccounts: () => [],
                onAccountsChanged: () => () => {},
                repairAccountIsolation: async () => ({ ok: true }),
                updateRuntimeState() {},
                emitAccountsChanged() {},
            },
        };
        delete require.cache[tmModPath37];
        let tm37;
        try {
            tm37 = require(tmModPath37);
            bindTabManagerStubs(tm37, tmStubs37);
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
            delete require.cache[tmModPath37];
        }
        }

        // Cross-platform & Cyrillic/PROGRAMDATA isolation portability regression checks
        {
            const wi38 = require(path.join(ROOT, "customization/agy/services/winIsolation.js"));
            const sipc38 = require(path.join(ROOT, "customization/agy/host/schemeAndIpc.js"));
            const nodeCmd = wi38.buildNodeWrapperContent("D:\\Тест Юзер\\app%1\\Antigravity.exe");
            assert(nodeCmd.startsWith("@echo off\r\nchcp 65001 >nul\r\n"), "agy-node.cmd must set UTF-8 codepage 65001");
            assert(nodeCmd.includes('set "ELECTRON_RUN_AS_NODE=1"'), "agy-node.cmd must set ELECTRON_RUN_AS_NODE");
            assert(nodeCmd.includes('"D:\\Тест Юзер\\app%%1\\Antigravity.exe" %*'), "agy-node.cmd must escape percent signs inside Cyrillic execPath");

            const adminPs = wi38.buildAdminScriptContent();
            assert(adminPs.includes("UTF8Encoding($false)"), "Admin PS script must write agy-node.cmd in UTF-8 without BOM");
            assert(adminPs.includes("Test-LocalGroupMembershipBySid") && adminPs.includes("Get-GroupMemberSidsFallback"), "Admin PS script must tolerate orphaned SIDs without failing Get-LocalGroupMember");
            const checkGrpPs = wi38.buildGroupMembersCheckScript();
            assert(checkGrpPs.includes("Get-GroupNamesSafe") && checkGrpPs.includes("WinNT://"), "Group check script must have ADSI fallback for orphaned SIDs");
            const runnerPs = wi38.buildRunnerScriptContent();
            assert(runnerPs.includes("ProfileList") && runnerPs.includes("ProfileImagePath"), "LS runner PS script must resolve user profile path dynamically from registry");
            assert(runnerPs.includes("[Console]::In.ReadLineAsync()") && runnerPs.includes("__AGY_STOP__"), "LS runner PS script must watch stdin EOF / __AGY_STOP__ to call Stop-ChildTree cleanly");

            const themeSrc38 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/themeRuntime.js"), "utf8");
            const sigMatch38 = /function computeConfigVisualSig[\s\S]*?\n\}/.exec(themeSrc38);
            assert(sigMatch38 && sigMatch38[0].includes('"stopServerOnTabClose"') && sigMatch38[0].includes('"accountStartupMode"'), "computeConfigVisualSig must include stopServerOnTabClose so background tabs do not keep stale setting");

            // Verify lsPool.killSingleProcess ends stdin first for stdinIsLiveness processes and skips hard kill if exited
            const lsPoolMod38 = require(path.join(ROOT, "customization/agy/host/lsPool.js"));
            const { EventEmitter: EE38 } = require("events");
            const fakeProc38 = new EE38();
            fakeProc38.pid = 99999991;
            fakeProc38.exitCode = null;
            fakeProc38.signalCode = null;
            let stdinEnded38 = false;
            fakeProc38.stdin = {
                destroyed: false,
                end() {
                    stdinEnded38 = true;
                    setImmediate(() => {
                        fakeProc38.exitCode = 0;
                        fakeProc38.emit("exit", 0, null);
                    });
                },
            };
            await lsPoolMod38.killSingleProcess(fakeProc38, true);
            assert.strictEqual(stdinEnded38, true, "killSingleProcess must end stdin for stdinIsLiveness/isolated runner processes");

            const prevProgData = process.env.PROGRAMDATA;
            const customPd = fs.mkdtempSync(path.join(os.tmpdir(), "agy-pd-"));
            try {
                fs.mkdirSync(path.join(customPd, "AntigravityAccounts", "acc_pd", ".gemini"), { recursive: true });
                process.env.PROGRAMDATA = customPd;
                assert.strictEqual(wi38.getAccountsDataRoot(), path.join(customPd, "AntigravityAccounts"));
                assert.strictEqual(wi38.ACCOUNTS_DATA_ROOT, path.join(customPd, "AntigravityAccounts"));
                assert.strictEqual(
                    sipc38.getGeminiDirForProfile("acc_pd"),
                    process.platform === "win32"
                        ? path.join(customPd, "AntigravityAccounts", "acc_pd", ".gemini")
                        : path.join(os.homedir(), ".gemini-profiles", "acc_pd")
                );
            } finally {
                if (prevProgData === undefined) delete process.env.PROGRAMDATA;
                else process.env.PROGRAMDATA = prevProgData;
                fs.rmSync(customPd, { recursive: true, force: true });
            }
        }

        // [39/39] OS Global Shortcuts (globalShortcut) lifecycle, actions & conflict handling
        {
        console.log("[39/39] Testing OS Global Shortcuts (Alt+Shift+1..9 / P / Space) & conflicts...");
        const registeredMap39 = new Map();
        const conflictingAccs39 = new Set(["Alt+Shift+P"]);
        let unregisteredAllCount39 = 0;
        const gsMock39 = {
            isRegistered: (acc) => registeredMap39.has(acc) || conflictingAccs39.has(acc),
            register: (acc, cb) => {
                if (conflictingAccs39.has(acc)) return false;
                registeredMap39.set(acc, cb);
                return true;
            },
            unregister: (acc) => { registeredMap39.delete(acc); },
            unregisterAll: () => { unregisteredAllCount39++; registeredMap39.clear(); },
        };
        const winState39 = { visible: true, focused: true, minimized: false, minimizedCalls: 0, focusedCalls: 0, restoredCalls: 0, showCalls: 0 };
        const fakeWin39 = {
            id: 39,
            isDestroyed: () => false,
            isVisible: () => winState39.visible,
            isFocused: () => winState39.focused,
            isMinimized: () => winState39.minimized,
            isMaximized: () => false,
            isFullScreen: () => false,
            minimize() { winState39.visible = false; winState39.focused = false; winState39.minimized = true; winState39.minimizedCalls++; },
            restore() { winState39.minimized = false; winState39.restoredCalls++; },
            show() { winState39.visible = true; winState39.showCalls++; },
            focus() { winState39.focused = true; winState39.focusedCalls++; },
            maximize() {},
            setTitle() {},
            setBackgroundColor() {},
            setMenuBarVisibility() {},
            setAutoHideMenuBar() {},
            setMaximizable() {},
            setMinimizable() {},
            getContentBounds: () => ({ x: 0, y: 0, width: 1280, height: 800 }),
            getBounds: () => ({ width: 1280, height: 800 }),
            setBounds() {},
            contentView: { children: [], addChildView() {}, removeChildView() {}, setBounds() {} },
            on() {},
            once() {},
            close() {},
            destroy() {},
        };
        let cfgDisk39 = {
            privacyMode: false,
            globalShortcutsEnabled: false,
            globalShortcutTabs: true,
            globalShortcutPrivacy: true,
            globalShortcutSummon: true,
        };
        const sseBroadcasts39 = [];
        let nextWcId39 = 900;
        const tmPath39 = path.join(ROOT, "customization/agy/services/tabManager.js");
        const tmStubs39 = {
            electron: {
                app: { getName: () => "Antigravity", getPath: () => os.tmpdir(), getAppPath: () => ROOT, isPackaged: false, on() {}, whenReady: async () => {}, quit() {} },
                BaseWindow: function () { return fakeWin39; },
                WebContentsView: function () {
                    const wcId = ++nextWcId39;
                    return {
                        setBounds() {}, setBackgroundColor() {}, setVisible() {}, setBorderRadius() {},
                        webContents: {
                            id: wcId, isDestroyed: () => false, destroy() { this._destroyed = true; },
                            on() {}, once() {}, setMaxListeners() {}, focus() {}, getURL: () => "",
                            loadURL: async () => {}, loadFile: async () => {}, send() {}, setWindowOpenHandler() {},
                            executeJavaScript: async () => {},
                            session: { setProxy: async () => {}, webRequest: { onHeadersReceived() {}, onBeforeRequest() {} } },
                        },
                    };
                },
                ipcMain: { handle() {}, on() {}, removeHandler() {} },
                globalShortcut: gsMock39,
                session: { fromPartition: () => ({ setProxy: async () => {}, webRequest: { onHeadersReceived() {}, onBeforeRequest() {} } }), defaultSession: { setProxy: async () => {} } },
                nativeTheme: { shouldUseDarkColors: true, themeSource: "dark", on() {} },
                screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1280, height: 800 } }) },
                Menu: { buildFromTemplate: () => ({}), setApplicationMenu() {} },
            },
            "./constants": { URL_MAIN: "http://127.0.0.1:0", WINDOW_ORIGIN: "https://127.0.0.1", DEFAULT_TITLE: "Antigravity" },
            "./windowState": { MIN_WINDOW_WIDTH: 800, MIN_WINDOW_HEIGHT: 600, resolveInitialWindowState: () => ({ width: 1280, height: 800 }), trackWindowState() {} },
            "./utils": {
                isMacOS: () => false, isWindows: () => true, getLocalHubWindows: () => [], getAllHubWebContents: () => [],
                getHubCurtainColor: () => "#0c0e14", buildHubCurtainDataUrl: (c) => `data:text/html,${encodeURIComponent(c || "")}`,
                setActiveHubViewForWindow() {}, setHubSurfaceTransparent() {}, setTabBarHeightForWindow() {}, clearActiveHubViewForWindow() {},
                registerTabHostWindow() {}, registerAccountTabWebContents() {}, registerWindowWebContents() {}, unregisterWindowWebContents() {},
                setShowQuitConfirmation() {}, buildAppUrl: () => "https://127.0.0.1:55399/", createMenu: () => ({}),
            },
            "./languageServer": { ensureProfileServer: async () => ({ port: 55399, csrf: "csrf_39" }), stopProfileServer: async () => {}, setupLocalCertTrustForSession() {}, setActiveProfileServer() {}, clearActiveProfileServer() {} },
            "./authBootstrap": { setupAuth: async () => {}, setupAuthForWebContents: async () => {}, buildLsRestartWindowUrl: (u) => u || "https://127.0.0.1:55399/", mintBootstrapTokenForInstance: () => "boot_tok_39", redactUrlTokens: (u) => String(u || ""), withBootstrapTokenFragment: (u) => String(u || "") },
            "./customScheme": { register() {}, registerCustomSchemeHandlersForSession() {} },
            "./externalUrl": { setup() {}, isSameOrigin: () => true, openExternalSafely() {} },
            "./debugConsole": { setup() {}, isDebugConsoleEnabled: () => false },
            "./keybindings": { setup() {}, registerKeybindings() {} },
            "./computer/previewViewers": { setup() {}, registerPreviewViewer() {} },
            "./wsl": { setup() {}, getActiveWslDistro: () => null },
            "./actuator/mainClient": { startMainActuatorClient: async () => {}, stopMainActuatorClient: async () => {} },
            "./paths": { getUserDataDir: () => os.tmpdir(), isDefaultProfileIsolated: () => false, resolveAccountPaths: () => ({ userDataDir: os.tmpdir(), lsStateDir: os.tmpdir() }) },
            "./proxyForwarding": { resolveExternalProxy: async () => null },
            "./wallpaperEngine": {
                readAppearanceConfig: () => ({ ...cfgDisk39 }),
                writeAppearanceConfig: (next) => { cfgDisk39 = Object.assign({}, next); },
                broadcastSseEvent: (ev, data) => { sseBroadcasts39.push({ ev, data }); },
                ensureLocalServer() {},
                getLocalServerPort: () => 12345,
                getLocalServerToken: () => "tok_39",
                attachWallpaperCspToSession() {},
                injectWallpaperUi() {},
            },
            "./wcvBrowserRegistry": { wcvBrowserRegistry: { entries: new Map(), dispose() {} } },
            "./accounts": {
                getAllAccounts: () => [{ id: "acc1" }, { id: "acc2" }],
                getAccountById: (id) => ({ id, isolationReady: true }),
                loadAccounts: () => [],
                onAccountsChanged: () => () => {},
                repairAccountIsolation: async () => ({ ok: true }),
                updateRuntimeState() {},
                emitAccountsChanged() {},
            },
        };
        delete require.cache[tmPath39];
        let tm39;
        try {
            tm39 = require(tmPath39);
            bindTabManagerStubs(tm39, tmStubs39);
            await tm39.createMainTabWindow(null);
            await tm39.openOrActivateAccount("acc1");
            await tm39.openOrActivateAccount("acc2");
            assert.strictEqual(tm39.getActiveAccountId(), "acc2");

            // Disabled by default -> 0 registered shortcuts
            const stOff39 = tm39.syncGlobalShortcuts();
            assert.strictEqual(stOff39.enabled, false);
            assert.strictEqual(registeredMap39.size, 0, "globalShortcutsEnabled=false must register zero shortcuts");

            // Enable with Alt+Shift+P conflicting externally
            cfgDisk39.globalShortcutsEnabled = true;
            const stConflict39 = tm39.syncGlobalShortcuts();
            assert.strictEqual(stConflict39.enabled, true);
            assert(stConflict39.conflicts.includes("Alt+Shift+P"), "Conflicting accelerator must be reported cleanly");
            assert.strictEqual(registeredMap39.has("Alt+Shift+1"), true, "Non-conflicting tab shortcuts must still register");
            assert.strictEqual(registeredMap39.has("Alt+Shift+Space"), true, "Summon shortcut must register");
            assert.strictEqual(registeredMap39.has("Alt+Shift+P"), false, "Conflicting Alt+Shift+P must not overwrite existing registration");

            // Clear conflict and re-sync -> all 11 shortcuts active
            conflictingAccs39.clear();
            const stAll39 = tm39.syncGlobalShortcuts();
            assert.strictEqual(stAll39.conflicts.length, 0);
            assert.strictEqual(registeredMap39.size, 11, "Expected 9 tab + 1 privacy + 1 summon = 11 global shortcuts");

            // Alt+Shift+1 switches to first open account tab ("acc1")
            registeredMap39.get("Alt+Shift+1")();
            assert.strictEqual(tm39.getActiveAccountId(), "acc1", "Alt+Shift+1 must activate first open tab");

            // Alt+Shift+P (Boss Key) toggles privacyMode & broadcasts config SSE
            const bsMod39 = require(path.join(ROOT, "customization/agy/core/bootstrap.js"));
            const origBcast39 = bsMod39.broadcastSseEvent;
            bsMod39.broadcastSseEvent = (ev, data) => {
                sseBroadcasts39.push({ ev, data });
                return origBcast39(ev, data);
            };
            try {
                registeredMap39.get("Alt+Shift+P")();
                assert.strictEqual(cfgDisk39.privacyMode, true, "Alt+Shift+P must toggle privacyMode on");
                assert(sseBroadcasts39.some((b) => b.ev === "config" && b.data.privacyMode === true), "Boss key must broadcast config SSE update");
                registeredMap39.get("Alt+Shift+P")();
                assert.strictEqual(cfgDisk39.privacyMode, false, "Second Alt+Shift+P press must toggle privacyMode off");
            } finally {
                bsMod39.broadcastSseEvent = origBcast39;
            }

            // Alt+Shift+Space toggles minimize <-> summon/focus
            registeredMap39.get("Alt+Shift+Space")();
            assert.strictEqual(winState39.minimizedCalls, 1, "Alt+Shift+Space when focused must minimize window");
            assert.strictEqual(winState39.visible, false);
            registeredMap39.get("Alt+Shift+Space")();
            assert(winState39.restoredCalls >= 1 && winState39.showCalls >= 1 && winState39.focusedCalls >= 1, "Alt+Shift+Space when minimized/hidden must restore & focus window");

            // unregisterAll on quit
            tm39.unregisterAllGlobalShortcuts();
            assert(unregisteredAllCount39 >= 1 && registeredMap39.size === 0, "unregisterAllGlobalShortcuts must clear all OS shortcuts cleanly");
        } finally {
            delete require.cache[tmPath39];
        }
        }

        // [40/40] Persistent Open-Tabs Session (accountsStore + tabManager restoreAccountTabs / close-freeze / fallback)
        {
        console.log("[40/40] Testing open-tabs session persistence, multi-tab restore order & shutdown freeze...");
        const tmpSessDir40 = fs.mkdtempSync(path.join(os.tmpdir(), "agy-tabsess-40-"));
        const accPath40 = path.join(ROOT, "customization/agy/services/accountsStore.js");
        const tmPath40 = path.join(ROOT, "customization/agy/services/tabManager.js");
        const viewsByWcId40 = new Map();
        const winListeners40 = new Map();
        const activeLsCalls40 = [];
        let nextWcId40 = 4000;
        const winState40 = {
            destroyed: false,
            getContentSize: () => [1280, 800],
            isDestroyed: () => winState40.destroyed,
            isMinimized: () => false,
            isMaximized: () => false,
            isFullScreen: () => false,
            isFocused: () => true,
            on(ev, fn) { if (!winListeners40.has(ev)) winListeners40.set(ev, []); winListeners40.get(ev).push(fn); },
            once(ev, fn) { this.on(ev, fn); },
            off(ev, fn) {
                const arr = winListeners40.get(ev);
                if (arr) winListeners40.set(ev, arr.filter((x) => x !== fn));
            },
            setTitle() {}, setBackgroundColor() {}, setMenuBarVisibility() {}, setAutoHideMenuBar() {},
            setMaximizable() {}, setMinimizable() {}, maximize() {}, restore() {},
            getContentBounds: () => ({ x: 0, y: 0, width: 1280, height: 800 }),
            contentView: { children: [], addChildView(v) { this.children.push(v); }, removeChildView(v) { this.children = this.children.filter((c) => c !== v); }, setBounds() {} },
            setBounds() {}, getBounds: () => ({ width: 1280, height: 800 }), show() {}, focus() {},
            close() { for (const fn of (winListeners40.get("close") || [])) fn(); for (const fn of (winListeners40.get("closed") || [])) fn(); winState40.destroyed = true; },
            destroy() { winState40.destroyed = true; },
        };
        const prevLoad40 = Module._load;
        Module._load = function (request, parent, isMain) {
            if (request === "electron") {
                return {
                    app: { getName: () => "Antigravity", getPath: () => tmpSessDir40, getAppPath: () => ROOT, isPackaged: false, on() {}, once() {}, whenReady: async () => {}, quit() {} },
                    BaseWindow: function () { winState40.destroyed = false; return winState40; },
                    WebContentsView: function () {
                        const wcId = ++nextWcId40;
                        const wcListeners = new Map();
                        const viewObj = {
                            visible: false,
                            visibleHistory: [],
                            bounds: null,
                            setBounds(b) { this.bounds = b; },
                            setBackgroundColor() {},
                            setVisible(v) { this.visible = Boolean(v); this.visibleHistory.push(Boolean(v)); },
                            webContents: {
                                id: wcId,
                                _destroyed: false,
                                isDestroyed() { return this._destroyed; },
                                destroy() { this._destroyed = true; },
                                on(ev, fn) { if (!wcListeners.has(ev)) wcListeners.set(ev, []); wcListeners.get(ev).push(fn); },
                                once(ev, fn) { this.on(ev, fn); },
                                off() {},
                                setMaxListeners() {},
                                focus() {},
                                getURL: () => "https://127.0.0.1:55400/",
                                loadURL: async () => { for (const fn of (wcListeners.get("dom-ready") || [])) fn(); },
                                loadFile: async () => {},
                                send() {},
                                executeJavaScript: async () => {},
                                setWindowOpenHandler() {},
                                session: { setProxy: async () => {}, webRequest: { onHeadersReceived() {}, onBeforeRequest() {} } },
                            },
                        };
                        viewsByWcId40.set(wcId, viewObj);
                        return viewObj;
                    },
                    session: {
                        fromPartition: () => ({ setProxy: async () => {}, closeAllConnections: async () => {}, webRequest: { onHeadersReceived() {}, onBeforeRequest() {} } }),
                        defaultSession: { setProxy: async () => {}, closeAllConnections: async () => {} },
                    },
                    nativeTheme: { shouldUseDarkColors: true, themeSource: "dark", on() {} },
                    screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1920, height: 1080 } }) },
                    Menu: { buildFromTemplate: () => ({}), setApplicationMenu() {} },
                };
            }
            return origLoad.apply(this, arguments);
        };
        delete require.cache[accPath40];
        delete require.cache[tmPath40];
        try {
            const acc40 = require(accPath40);
            acc40.saveAccounts([
                { id: "default", isolationMode: "native" },
                { id: "acc1", isolationMode: "legacy" },
                { id: "acc2", isolationMode: "legacy" },
                { id: "acc3", isolationMode: "legacy" },
            ]);
            // 1. accountsStore session persistence & .bak recovery
            const saved40 = acc40.saveTabSessionState({ openIds: ["acc2", "default", "../bad", "acc2", "acc1"], activeId: "acc1", viewMode: "tab" });
            assert.deepStrictEqual(saved40.openIds, ["acc2", "default", "acc1"], "saveTabSessionState must dedupe, preserve order, and strip invalid IDs");
            assert.strictEqual(saved40.activeId, "acc1");
            assert.strictEqual(fs.existsSync(acc40.getTabSessionFile()), true);
            acc40.saveTabSessionState({ openIds: ["acc2", "default", "acc1"], activeId: "default", viewMode: "tab" });
            fs.writeFileSync(acc40.getTabSessionFile(), "{corrupt", "utf8");
            const bakRead40 = acc40.readTabSessionState();
            assert.deepStrictEqual(bakRead40.openIds, ["acc2", "default", "acc1"], "readTabSessionState must recover from .bak when primary JSON is corrupted");

            // 2. Staggered async restore preserves saved order ["acc2", "default", "acc1"] & active focus ("acc1")
            let portSeq40 = 55400;
            const failIds40 = new Set();
            const tm40 = require(tmPath40);
            bindTabManagerStubs(tm40, {
                electron: Module._load("electron"),
                "./constants": { URL_MAIN: "http://127.0.0.1:0", WINDOW_ORIGIN: "https://127.0.0.1", DEFAULT_TITLE: "Antigravity" },
                "./windowState": { MIN_WINDOW_WIDTH: 800, MIN_WINDOW_HEIGHT: 600, resolveInitialWindowState: () => ({ width: 1280, height: 800 }), trackWindowState() {} },
                "./utils": {
                    isMacOS: () => false, isWindows: () => true, getLocalHubWindows: () => [], getAllHubWebContents: () => [],
                    getHubCurtainColor: () => "#0c0e14", buildHubCurtainDataUrl: (c) => `data:text/html,${encodeURIComponent(c || "")}`,
                    setActiveHubViewForWindow() {}, setHubSurfaceTransparent() {}, setTabBarHeightForWindow() {}, clearActiveHubViewForWindow() {},
                    registerTabHostWindow() {}, registerAccountTabWebContents() {}, registerWindowWebContents() {}, unregisterWindowWebContents() {},
                    setShowQuitConfirmation() {}, buildAppUrl: () => "https://127.0.0.1:55400/", createMenu: () => ({}),
                },
                "./languageServer": {
                    ensureProfileServer: async (id) => {
                        if (failIds40.has(id)) throw new Error("ls_boot_failed_" + id);
                        // Reverse delays so "acc1" finishes slower than "default" & "acc2"
                        const delay = id === "acc1" ? 35 : (id === "default" ? 15 : 5);
                        await new Promise((r) => setTimeout(r, delay));
                        return { port: ++portSeq40, csrf: "csrf_" + id };
                    },
                    stopProfileServer: async () => {},
                    setupLocalCertTrustForSession() {},
                    setActiveProfileServer: (id) => activeLsCalls40.push(id),
                    clearActiveProfileServer() {},
                },
                "./authBootstrap": { setupAuth: async () => {}, setupAuthForWebContents: async () => {}, buildLsRestartWindowUrl: (u) => u, mintBootstrapTokenForInstance: () => "tok40", redactUrlTokens: (u) => String(u || ""), withBootstrapTokenFragment: (u) => String(u || "") },
                "./customScheme": { register() {}, registerCustomSchemeHandlersForSession() {} },
                "./externalUrl": { setup() {}, isSameOrigin: () => true, openExternalSafely() {} },
                "./debugConsole": { setup() {}, isDebugConsoleEnabled: () => false },
                "./keybindings": { setup() {}, registerKeybindings() {} },
                "./computer/previewViewers": { setup() {}, registerPreviewViewer() {} },
                "./wsl": { setup() {}, getActiveWslDistro: () => null },
                "./actuator/mainClient": { startMainActuatorClient: async () => {}, stopMainActuatorClient: async () => {} },
                "./paths": { getUserDataDir: () => tmpSessDir40, isDefaultProfileIsolated: () => false, resolveAccountPaths: () => ({ userDataDir: tmpSessDir40, lsStateDir: tmpSessDir40 }) },
                "./proxyForwarding": { resolveExternalProxy: async () => null },
                "./wallpaperEngine": {
                    readAppearanceConfig: () => ({ accountStartupMode: "all_open" }),
                    ensureLocalServer() {}, getLocalServerPort: () => 12345, getLocalServerToken: () => "tok_40",
                    attachWallpaperCspToSession() {}, injectWallpaperUi() {},
                },
                "./wcvBrowserRegistry": { wcvBrowserRegistry: { entries: new Map(), dispose() {} } },
                "./accounts": acc40,
            });
            await tm40.createMainTabWindow(null, { initialAccountId: "acc1" });
            const restoreRes40 = await tm40.restoreAccountTabs(["acc2", "default", "acc1"], { activeId: "acc1" });
            assert.strictEqual(restoreRes40.ok, true);
            assert.deepStrictEqual(tm40.getOpenAccountIds(), ["acc2", "default", "acc1"], "restoreAccountTabs must maintain original tab order despite async boot timing");
            assert.strictEqual(tm40.getActiveAccountId(), "acc1", "restoreAccountTabs must keep requested activeId focused");
            assert.strictEqual(tm40.getViewMode(), "tab");
            const bgDefaultWc40 = tm40.getTabWebContents("default");
            const bgAcc2Wc40 = tm40.getTabWebContents("acc2");
            assert.strictEqual(viewsByWcId40.get(bgDefaultWc40.id).visible, false, "Background-restored tab must remain hidden");
            assert(!viewsByWcId40.get(bgDefaultWc40.id).visibleHistory.includes(true), "Background tab must never flash visible during restore");
            assert(!viewsByWcId40.get(bgAcc2Wc40.id).visibleHistory.includes(true), "Background tab must never steal focus during restore");
            assert.deepStrictEqual(acc40.readTabSessionState().openIds, ["acc2", "default", "acc1"], "Persisted session must match restored tabs");

            // 3. Closing one tab manually removes only that tab from persisted session
            await tm40.closeAccountTab("acc2", { stopServer: true });
            assert.deepStrictEqual(acc40.readTabSessionState().openIds, ["default", "acc1"], "Closing single tab must update agy_open_tabs.json");

            // 4. Closing main window freezes & preserves ["default", "acc1"] instead of wiping to []
            winState40.close();
            await tm40.closeAllViewsForQuit();
            const postCloseSess40 = acc40.readTabSessionState();
            assert.deepStrictEqual(postCloseSess40.openIds, ["default", "acc1"], "Window close & quit teardown must preserve open tabs instead of wiping session");
            assert.strictEqual(postCloseSess40.activeId, "acc1");

            // 5. Fallback when requested activeId fails during restore while background tab succeeds
            winListeners40.clear();
            failIds40.add("acc1");
            await tm40.createMainTabWindow(null, { initialAccountId: "acc1" });
            await tm40.restoreAccountTabs(["acc1", "acc3"], { activeId: "acc1" });
            assert.deepStrictEqual(tm40.getOpenAccountIds(), ["acc3"], "Surviving tab must remain open if active tab fails to boot");
            assert.strictEqual(tm40.getActiveAccountId(), "acc3", "Must activate surviving tab instead of blank screen when active tab fails");
            assert.strictEqual(tm40.getViewMode(), "tab");
            await tm40.closeAllViewsForQuit();

            // 6. deleteAccount prunes deleted ID from agy_open_tabs.json even when window is closed
            acc40.saveTabSessionState({ openIds: ["acc3", "default"], activeId: "acc3", viewMode: "tab" });
            await acc40.deleteAccount("acc3", "default", false);
            assert.deepStrictEqual(acc40.readTabSessionState().openIds, ["default"], "deleteAccount must remove deleted account from saved open-tabs session");
        } finally {
            Module._load = prevLoad40;
            delete require.cache[accPath40];
            delete require.cache[tmPath40];
            fs.rmSync(tmpSessDir40, { recursive: true, force: true });
        }
        }

        console.log("[41/41] Testing Wave 2 isolation disclaimer meta, agy_usage_stats.json (.bak + 90d prune), & tab dwell tracking...");
        {
            const tmpStatsDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-stats-w2-"));
            const prevLoad41 = Module._load;
            const accPath41 = require.resolve(path.join(ROOT, "customization/agy/services/accountsStore.js"));
            const tmPath41 = require.resolve(path.join(ROOT, "customization/agy/services/tabManager.js"));
            Module._load = function (request) {
                if (request === "electron") {
                    return { app: { getPath: () => tmpStatsDir, getVersion: () => "2.36.0", isPackaged: false } };
                }
                if (request === "./paths") {
                    return {
                        getSharedConfigDir: () => tmpStatsDir,
                        getUserDataDir: () => tmpStatsDir,
                        getActiveProfileName: () => "default",
                        isDefaultProfileIsolated: () => false,
                    };
                }
                return prevLoad41.apply(this, arguments);
            };
            try {
                delete require.cache[accPath41];
                const acc41 = require(accPath41);
                acc41.invalidateAccountsCache();
                acc41.setDeps({
                    paths: { getSharedConfigDir: () => tmpStatsDir, getActiveProfileName: () => "default" },
                    winIsolation: winIsolationSvc,
                    proxyForwarding: proxyForwardingSvc,
                });
                acc41.saveAccounts([
                    { id: "default", displayName: "Primary User", email: "primary@example.com" },
                    { id: "acc_work", displayName: "Work Account", email: "work@example.com" },
                ]);

                // 1. Disclaimer meta + snapshot flag
                assert.strictEqual(acc41.readAccountsMeta().isolationDisclaimerAccepted, false);
                assert.strictEqual(acc41.getAccountsSnapshot().isolationDisclaimerAccepted, false);
                acc41.setIsolationDisclaimerAccepted(true);
                assert.strictEqual(acc41.readAccountsMeta().isolationDisclaimerAccepted, true);
                assert.strictEqual(acc41.getAccountsSnapshot().isolationDisclaimerAccepted, true);

                // 2. Usage stats recording, 90-day pruning, .bak recovery & KPI summary
                const nowMs = Date.UTC(2026, 10, 30, 12, 0, 0);
                const oldDayMs = nowMs - 95 * 86400000;
                const yestMs = nowMs - 86400000;
                acc41.recordUsageEvent({ accountId: "default", activeMs: 90000, prompts: 2, model: "Gemini 2.5 Pro", nowMs: oldDayMs });
                acc41.recordUsageEvent({ accountId: "default", activeMs: 120000, prompts: 3, model: "Gemini 2.5 Pro", nowMs: yestMs });
                acc41.recordUsageEvent({ accountId: "acc_work", activeMs: 300000, prompts: 5, model: "Claude 4 Sonnet", nowMs });
                assert.strictEqual(acc41.recordUsageEvent({ accountId: "default", activeMs: 0, prompts: 0, nowMs }), null);

                const statsFile = acc41.getUsageStatsFile();
                assert(fs.existsSync(statsFile), "agy_usage_stats.json must exist");
                const rawWritten = JSON.parse(fs.readFileSync(statsFile, "utf8"));
                assert(!rawWritten.days[acc41.formatUtcDayKey(oldDayMs)], "Entries older than 90 days must be pruned");
                assert(fs.existsSync(statsFile + ".bak"), "Second write must create .bak backup");

                // Corrupt primary stats file and verify .bak recovery
                fs.writeFileSync(statsFile, "{corrupt_stats", "utf8");
                const summary = acc41.getUsageSummary({ days: 7, nowMs });
                assert.strictEqual(summary.ok, true);
                assert.strictEqual(summary.schema, acc41.USAGE_STATS_SCHEMA);
                assert.strictEqual(summary.daily.length, 7);
                assert(summary.totalActiveMs >= 120000, "Must recover previous saved data from .bak on primary JSON corruption");

                // Rewrite clean current record and test full summary + reset
                acc41.resetUsageStats();
                assert.strictEqual(acc41.getUsageSummary({ days: 7, nowMs }).totalPrompts, 0);
                acc41.recordUsageEvent({ accountId: "default", activeMs: 60000, prompts: 2, model: "Gemini 2.5 Flash", nowMs: yestMs });
                acc41.recordUsageEvent({ accountId: "acc_work", activeMs: 180000, prompts: 4, model: "Claude 4 Sonnet", nowMs });
                const s2 = acc41.getUsageSummary({ days: 7, nowMs });
                assert.strictEqual(s2.totalActiveMs, 240000);
                assert.strictEqual(s2.totalPrompts, 6);
                assert.strictEqual(s2.activeDays, 2);
                assert.strictEqual(s2.streakDays, 2);
                assert.strictEqual(s2.topModel.model, "Claude 4 Sonnet");
                assert.strictEqual(s2.topAccount.id, "acc_work");
                assert.strictEqual(s2.peakDay.date, acc41.formatUtcDayKey(nowMs));

                // 3. Dwell time tracking in tabManager
                const dwellEvents = [];
                class DwellBaseWin {
                    constructor() {
                        this._evs = new Map();
                        this.contentView = { addChildView() {}, removeChildView() {}, on() {}, off() {} };
                    }
                    isDestroyed() { return false; }
                    isMinimized() { return false; }
                    isFocused() { return true; }
                    restore() {}
                    show() {}
                    focus() {}
                    setTitle() {}
                    getContentBounds() { return { x: 0, y: 0, width: 1200, height: 800 }; }
                    on(ev, fn) { this._evs.set(ev, fn); }
                    off() {}
                }
                class DwellView {
                    constructor() {
                        this.webContents = {
                            id: Math.floor(Math.random() * 100000),
                            isDestroyed: () => false,
                            destroy() {},
                            close() {},
                            loadURL: async () => {},
                            executeJavaScript: async () => {},
                            setWindowOpenHandler() {},
                            removeAllListeners() {},
                            on() {},
                            once() {},
                            off() {},
                            getURL: () => "https://127.0.0.1:5000/",
                            focus() {},
                        };
                    }
                    setVisible() {}
                    setBounds() {}
                    setBackgroundColor() {}
                }
                delete require.cache[tmPath41];
                const tm41 = require(tmPath41);
                bindTabManagerStubs(tm41, {
                    electron: {
                        BaseWindow: DwellBaseWin,
                        WebContentsView: DwellView,
                        app: { getPath: () => tmpStatsDir, getName: () => "Antigravity", getVersion: () => "2.36.0", quit() {} },
                        session: { defaultSession: { closeAllConnections: async () => {} }, fromPartition: () => ({ closeAllConnections: async () => {} }) },
                    },
                    "./constants": { WINDOW_ORIGIN: "https://127.0.0.1" },
                    "./windowState": { MIN_WINDOW_WIDTH: 800, MIN_WINDOW_HEIGHT: 600, resolveInitialWindowState: () => ({ width: 1200, height: 800 }), trackWindowState() {} },
                    "./utils": { getHubCurtainColor: () => "#0a0b0f", buildHubCurtainDataUrl: () => "data:text/html,", isMacOS: () => false, registerTabHostWindow() {}, registerWindowWebContents() {}, registerAccountTabWebContents() {}, setActiveHubViewForWindow() {}, setTabBarHeightForWindow() {}, setShowQuitConfirmation() {} },
                    "./languageServer": { setupLocalCertTrustForSession() {}, setActiveProfileServer() {}, ensureProfileServer: async () => ({ port: 55200, csrf: "csrf_dw" }), stopProfileServer: async () => ({}) },
                    "./authBootstrap": { setupAuth: async () => {}, setupAuthForWebContents: async () => {}, buildLsRestartWindowUrl: (u) => u, mintBootstrapTokenForInstance: () => "bt_dw", redactUrlTokens: (u) => u, withBootstrapTokenFragment: (u) => u },
                    "./customScheme": { registerCustomSchemeHandlersForSession() {} },
                    "./externalUrl": { isSameOrigin: () => true, openExternalSafely() {} },
                    "./debugConsole": { isDebugConsoleEnabled: () => false },
                    "./keybindings": { registerKeybindings() {} },
                    "./computer/previewViewers": { registerPreviewViewer() {} },
                    "./wsl": { getActiveWslDistro: () => null },
                    "./actuator/mainClient": { startMainActuatorClient() {}, stopMainActuatorClient() {} },
                    "./wallpaperEngine": { readAppearanceConfig: () => ({}), ensureLocalServer() {}, getLocalServerPort: () => 12345, getLocalServerToken: () => "tok_dw", attachWallpaperCspToSession() {}, injectWallpaperUi() {} },
                    "./accounts": {
                        getAccountById: (id) => ({ id, displayName: id, isolationReady: true }),
                        updateRuntimeState() {},
                        emitAccountsChanged() {},
                        loadAccounts: () => [{ id: "default" }],
                        recordUsageEvent: (ev) => { dwellEvents.push(ev); },
                    },
                });
                await tm41.createMainTabWindow(null);
                await tm41.openOrActivateAccount("default");
                await new Promise((r) => setTimeout(r, 1060));
                tm41.showPicker();
                assert(dwellEvents.some((e) => e.accountId === "default" && e.activeMs >= 950), "Switching away from focused tab after >=1s dwell must record activeMs for active account");
                await tm41.closeAllViewsForQuit();
            } finally {
                Module._load = prevLoad41;
                delete require.cache[accPath41];
                delete require.cache[tmPath41];
                fs.rmSync(tmpStatsDir, { recursive: true, force: true });
            }
        }

        console.log("[42/42] Testing Wave 3 Shared Vault, GEMINI.md 24KB/20K audit, secret redaction, ACL & project sync...");
        {
            const tmpVaultRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agy-vault-w3-"));
            const tmpSharedDir = path.join(tmpVaultRoot, "shared");
            const tmpProfBase = path.join(tmpVaultRoot, "profiles");
            const prevLoad42 = Module._load;
            const prevSharedEnv = process.env.AGY_SHARED_VAULT_DIR;
            const accPath42 = require.resolve(path.join(ROOT, "customization/agy/services/accountsStore.js"));
            process.env.AGY_SHARED_VAULT_DIR = tmpSharedDir;
            Module._load = function (request) {
                if (request === "electron") {
                    return { app: { getPath: () => tmpVaultRoot, getVersion: () => "2.36.0", isPackaged: false } };
                }
                if (request === "./paths") {
                    return {
                        getSharedConfigDir: () => tmpVaultRoot,
                        getGeminiDirForProfile: (id) => path.join(tmpProfBase, id),
                        getActiveProfileName: () => "default",
                    };
                }
                return prevLoad42.apply(this, arguments);
            };
            try {
                delete require.cache[accPath42];
                const acc42 = require(accPath42);
                acc42.invalidateAccountsCache();
                acc42.setDeps({
                    paths: {
                        getSharedConfigDir: () => tmpVaultRoot,
                        getGeminiDirForProfile: (id) => path.join(tmpProfBase, id),
                        getActiveProfileName: () => "default",
                    },
                    winIsolation: winIsolationSvc,
                    proxyForwarding: proxyForwardingSvc,
                    vaultDir: tmpSharedDir,
                });

                const defDir = path.join(tmpProfBase, "default");
                const ovDir = path.join(tmpProfBase, "acc_ov");
                const syncDir = path.join(tmpProfBase, "acc_sync");
                for (const d of [defDir, ovDir, syncDir]) fs.mkdirSync(path.join(d, "config", "projects"), { recursive: true });
                acc42.saveAccounts([
                    { id: "default", displayName: "Primary", geminiDir: defDir },
                    { id: "acc_ov", displayName: "Override Acc", geminiDir: ovDir },
                    { id: "acc_sync", displayName: "Sync Acc", geminiDir: syncDir },
                ]);

                // 1. winIsolation Shared Vault ACL script & checkWorkspaceAccess
                const wvAdminPs = winIsolationSvc.buildAdminScriptContent();
                assert(wvAdminPs.includes("$canonSharedVault") && wvAdminPs.includes("*S-1-5-32-545:(OI)(CI)RX") && wvAdminPs.includes("*S-1-5-32-544:(OI)(CI)F"), "Provision script must apply RX for Users and Full for Admins/PrimaryUser on Shared Vault");
                assert.strictEqual(typeof winIsolationSvc.checkWorkspaceAccess, "function");
                {
                    const cpMod = require("child_process");
                    const origExecFile = cpMod.execFile;
                    const platDesc = Object.getOwnPropertyDescriptor(process, "platform");
                    const fakeDir = path.join(ROOT, `.tmp_acl_probe_${process.pid}_${Date.now()}`);
                    fs.mkdirSync(fakeDir, { recursive: true });
                    let mockAclText = `${fakeDir} BUILTIN\\Administrators:(OI)(CI)(F)\n`;
                    cpMod.execFile = (bin, args, opts, cb) => cb(null, mockAclText, "");
                    const winIsoPath = require.resolve(path.join(ROOT, "customization/agy/services/winIsolation.js"));
                    delete require.cache[winIsoPath];
                    const mockedWinIso = require(winIsoPath);
                    try {
                        Object.defineProperty(process, "platform", { value: "win32", configurable: true });
                        const deniedRes = await mockedWinIso.checkWorkspaceAccess("AgyAcc_demo1", fakeDir);
                        assert.strictEqual(deniedRes.ok, true, `Expected ok:true, got ${JSON.stringify(deniedRes)}`);
                        assert.strictEqual(deniedRes.hasAccess, false, "BUILTIN\\Administrators ACE must NOT give false positive hasAccess for isolated AgyAcc_*");
                        assert.strictEqual(deniedRes.explicitUserAce, false);
                        assert.strictEqual(deniedRes.adminAccess, true);

                        mockAclText = `${fakeDir} BUILTIN\\Administrators:(OI)(CI)(F)\n              PC\\AgyAcc_demo1:(OI)(CI)(RX)\n`;
                        const grantedRes = await mockedWinIso.checkWorkspaceAccess("AgyAcc_demo1", fakeDir);
                        assert.strictEqual(grantedRes.ok, true);
                        assert.strictEqual(grantedRes.hasAccess, true);
                        assert.strictEqual(grantedRes.explicitUserAce, true);

                        mockAclText = `${fakeDir} BUILTIN\\Administrators:(OI)(CI)(F)\n              NT AUTHORITY\\Authenticated Users:(OI)(CI)(F)\n`;
                        const authUsersRes = await mockedWinIso.checkWorkspaceAccess("AgyAcc_demo1", fakeDir);
                        assert.strictEqual(authUsersRes.ok, true);
                        assert.strictEqual(authUsersRes.hasAccess, true, "Authenticated Users (F) must be recognized as valid access for dedicated Windows users");
                        assert.strictEqual(authUsersRes.sharedUserAccess, true);
                        assert.strictEqual(authUsersRes.explicitUserAce, false);
                    } finally {
                        if (platDesc) Object.defineProperty(process, "platform", platDesc);
                        cpMod.execFile = origExecFile;
                        delete require.cache[winIsoPath];
                        fs.rmSync(fakeDir, { recursive: true, force: true });
                    }
                }

                // 2. Sandbox blocks path traversal, blocked identity files, and UNC/outside roots
                assert.strictEqual(acc42.resolveVaultTargetStrict({ scope: "shared", relPath: "../escape.md" }).ok, false);
                assert.strictEqual(acc42.resolveVaultTargetStrict({ scope: "profile", profileId: "default", relPath: "antigravity_state.pbtxt" }).ok, false);
                assert.strictEqual(acc42.resolveVaultTargetStrict({ scope: "profile", profileId: "default", relPath: "installation_id" }).ok, false);
                assert.strictEqual(acc42.resolveVaultTargetStrict({ scope: "project", projectRoot: "\\\\evil\\share", relPath: "rule.md" }).ok, false);

                // Symlink escape guard
                const outsideSecret = path.join(tmpVaultRoot, "outside.txt");
                fs.writeFileSync(outsideSecret, "SECRET", "utf8");
                acc42.ensureSharedVaultLayout();
                const linkPath = path.join(tmpSharedDir, "rules", "escape_link.md");
                let symlinkCreated = false;
                try {
                    fs.symlinkSync(outsideSecret, linkPath);
                    symlinkCreated = true;
                } catch {}
                if (symlinkCreated) {
                    const symRes = acc42.readVaultFile({ scope: "shared", relPath: "rules/escape_link.md" });
                    assert.strictEqual(symRes.ok, false, "Symlink pointing outside canonical root must be blocked");
                }

                // 3. Rule byte (24000B) & token budget (20000 tok) audit + saveVaultFile
                const bigMd = "Rule line\n".repeat(3000);
                const bigSave = acc42.saveVaultFile({ scope: "shared", relPath: "rules/GEMINI.md", content: bigMd });
                assert.strictEqual(bigSave.ok, true);
                assert.strictEqual(bigSave.audit.overByteLimit, true, "Content >24000B must trigger overByteLimit");
                assert.strictEqual(acc42.auditRuleContent("word ".repeat(18000)).overTokenBudget, true, ">20000 estTokens must trigger overTokenBudget");
                acc42.saveVaultFile({ scope: "shared", relPath: "rules/GEMINI.md", content: "# Shared GEMINI Rules\nStay concise.\n" });
                acc42.saveVaultFile({ scope: "shared", relPath: "skills/test_skill.md", content: "# Test Skill\n" });
                acc42.saveVaultFile({ scope: "shared", relPath: "plugins/test_plugin.json", content: JSON.stringify({ name: "myPlugin", installation_id: "leak_id" }) });

                // 4. mcp_config.json secret masking & %USERPROFILE% / C:\Users path warning
                const homeExample = ["C:", "Users", "ExampleUser", "tools", "srv.js"].join("\\");
                const fakeKey = "sk_" + "live_" + "9876543210abcdef";
                fs.writeFileSync(path.join(defDir, "mcp_config.json"), JSON.stringify({
                    mcpServers: { demo: { command: "node", args: [homeExample], env: { API_TOKEN: fakeKey } } },
                }), "utf8");
                const mcpRead = acc42.readVaultFile({ scope: "profile", profileId: "default", relPath: "mcp_config.json" });
                assert.strictEqual(mcpRead.ok, true);
                assert.strictEqual(mcpRead.hasRedactedSecrets, true, "mcp_config.json preview must redact secrets");
                assert(!mcpRead.content.includes(fakeKey), "Raw secret token must never appear in redacted preview");
                assert(mcpRead.hardcodedUserPaths.length > 0, "Hardcoded Windows profile path must be detected for AgyAcc_* warning");

                // 5. Override protection & skills.json/plugins.json + identity exclusion during sync
                acc42.setProfileVaultOverride("acc_ov", true);
                fs.writeFileSync(path.join(defDir, "installation_id"), "def-inst-123", "utf8");
                const syncRes = acc42.syncVaultToProfiles({
                    selection: { skills: ["skills/test_skill.md"], plugins: ["plugins/test_plugin.json"], rules: ["rules/GEMINI.md"], hooks: [] },
                });
                assert.strictEqual(syncRes.ok, true);
                assert(syncRes.syncedProfiles.includes("acc_sync") && syncRes.skippedOverrideProfiles.includes("acc_ov"), "Override profile must be skipped by sync");
                assert(fs.existsSync(path.join(syncDir, "skills.json")) && fs.existsSync(path.join(syncDir, "plugins.json")), "Sync must generate native skills.json and plugins.json");
                assert(fs.existsSync(path.join(syncDir, "config", "GEMINI.md")), "Sync must write GEMINI.md into <geminiDir>/config/");
                assert(!fs.existsSync(path.join(syncDir, "installation_id")), "installation_id must never copy between profiles");
                const syncedPlug = JSON.parse(fs.readFileSync(path.join(syncDir, "plugins", "test_plugin.json"), "utf8"));
                assert(!("installation_id" in syncedPlug), "Identity keys must be stripped from synced plugin JSONs");

                // 6. Cross-profile project metadata sync & presets (excluding brain/conversations)
                const wsProjDir = path.join(tmpVaultRoot, "workspace_demo");
                fs.mkdirSync(wsProjDir, { recursive: true });
                fs.writeFileSync(path.join(defDir, "config", "projects", "demo.json"), JSON.stringify({
                    id: "demo",
                    name: "Demo Project",
                    folderUri: "file:///" + wsProjDir.replace(/\\/g, "/"),
                    projectResources: ["README.md"],
                    isWorkspaceOnly: false,
                    installation_id: "should_not_copy",
                }), "utf8");
                const brainDir = path.join(defDir, "brain");
                fs.mkdirSync(brainDir, { recursive: true });
                fs.writeFileSync(path.join(brainDir, "secret_note.md"), "private", "utf8");

                const scanned = await acc42.scanAllProfilesProjects();
                assert.strictEqual(scanned.projects.length, 1);
                await acc42.syncProjectsToProfiles({ folderUris: [scanned.projects[0].folderUri], targetProfileIds: ["acc_sync"], fixAcl: false });
                const syncedProjFile = path.join(syncDir, "config", "projects", "demo.json");
                assert(fs.existsSync(syncedProjFile), "Project metadata must sync to target profile");
                assert(!JSON.parse(fs.readFileSync(syncedProjFile, "utf8")).installation_id, "Project sync allowlist must strip identity fields");
                assert(!fs.existsSync(path.join(syncDir, "brain")), "Project sync must never copy brain/");

                const pSave = acc42.saveVaultPreset({ id: "starter", name: "Starter", skills: ["skills/test_skill.md"], rules: ["rules/GEMINI.md"] });
                assert.strictEqual(pSave.ok, true);
                const newProfDir = path.join(tmpProfBase, "acc_from_preset");
                fs.mkdirSync(newProfDir, { recursive: true });
                assert.strictEqual(acc42.applyVaultPresetToDir("starter", newProfDir).ok, true);
                assert(fs.existsSync(path.join(newProfDir, "config", "GEMINI.md")), "Preset apply must populate GEMINI.md in new profile");

                // 7. Native Antigravity projectResources.resources[].gitFolder.folderUri + sidecar filter + root AGENTS.md + logical config/skills + rule history/rollback + promote/copy
                const nativeProjDir = path.join(tmpVaultRoot, "native_proj");
                fs.mkdirSync(nativeProjDir, { recursive: true });
                fs.writeFileSync(path.join(nativeProjDir, "AGENTS.md"), "# Original Agents\n", "utf8");
                fs.writeFileSync(path.join(defDir, "config", "projects", "native_1.json"), JSON.stringify({
                    id: "native_1",
                    name: "Native Project",
                    projectResources: {
                        resources: [{ gitFolder: { folderUri: "file:///" + nativeProjDir.replace(/\\/g, "/"), defaultBranch: "main" } }],
                    },
                    permissionGrants: { v2Migrated: true },
                    settings: {},
                    isWorkspaceOnly: false,
                }), "utf8");
                fs.writeFileSync(path.join(defDir, "config", "projects", "sidecar_only.json"), JSON.stringify({
                    id: "sidecar_only",
                    name: "swarm/swarm_board",
                    projectResources: {},
                    sidecar: { sidecarId: "swarm/swarm_board" },
                }), "utf8");
                const scannedNative = await acc42.scanAllProfilesProjects();
                assert.strictEqual(scannedNative.projects.length, 2, "Must discover both legacy and native projectResources projects while filtering out sidecar-only entries");
                const natEntry = scannedNative.projects.find((p) => p.id === "native_1");
                assert(natEntry && natEntry.hasAgentsMd === true && !Array.isArray(natEntry.projectResources), "Native projectResources object must be extracted and preserved");
                await acc42.syncProjectsToProfiles({ folderUris: [natEntry.folderUri], targetProfileIds: ["acc_sync"], fixAcl: false });
                const syncedNative = JSON.parse(fs.readFileSync(path.join(syncDir, "config", "projects", "native_1.json"), "utf8"));
                assert(syncedNative.projectResources && Array.isArray(syncedNative.projectResources.resources) && syncedNative.projectResources.resources[0].gitFolder.folderUri, "Synced native project must retain projectResources.resources[].gitFolder.folderUri");

                // Root project AGENTS.md editable via scope=project, unrelated files blocked
                acc42.setDeps({
                    winIsolation: {
                        ...winIsolationSvc,
                        isBlockedWorkspacePath: (p) => path.resolve(p) === path.resolve(nativeProjDir) ? false : winIsolationSvc.isBlockedWorkspacePath(p),
                    },
                });
                assert.strictEqual(acc42.resolveVaultTargetStrict({ scope: "project", projectRoot: nativeProjDir, relPath: "AGENTS.md" }).ok, true);
                assert.strictEqual(acc42.resolveVaultTargetStrict({ scope: "project", projectRoot: nativeProjDir, relPath: "package.json" }).ok, false, "Non-rule root project files must remain blocked");
                const agSave1 = acc42.saveVaultFile({ scope: "project", projectRoot: nativeProjDir, relPath: "AGENTS.md", content: "# Agents Edit 1\n" });
                assert.strictEqual(agSave1.ok, true);
                // Identical save must NOT create duplicate history entry
                const agSaveDup = acc42.saveVaultFile({ scope: "project", projectRoot: nativeProjDir, relPath: "AGENTS.md", content: "# Agents Edit 1\n" });
                assert.strictEqual(agSaveDup.versions.length, 2, "Duplicate unchanged save must not create extra version (only before-edit + first save)");
                acc42.setDeps({ winIsolation: winIsolationSvc });
                // Copy rule from shared to acc_sync -> must snapshot pre-overwrite & copy
                acc42.saveVaultFile({ scope: "profile", profileId: "acc_sync", relPath: "GEMINI.md", content: "# Sync Own Before\n" });
                const cpRuleRes = acc42.copyVaultItemToProfiles({ sourceScope: "shared", category: "rules", relPath: "rules/GEMINI.md", targetProfileIds: ["acc_sync"] });
                assert.strictEqual(cpRuleRes.ok, true);
                const syncRuleHist = acc42.listRuleHistory({ scope: "profile", profileId: "acc_sync", relPath: "GEMINI.md" });
                assert(syncRuleHist.versions.length >= 2 && syncRuleHist.versions[0].content.includes("Shared GEMINI Rules"), "Copy overwrite must preserve previous version and record new copy");
                const oldVer = syncRuleHist.versions.find((v) => v.content === "# Sync Own Before\n");
                assert(oldVer, "Previous profile rule must remain available in permanent history");
                const rbRes = acc42.rollbackRuleHistory({ scope: "profile", profileId: "acc_sync", relPath: "GEMINI.md", versionId: oldVer.id });
                assert.strictEqual(rbRes.ok, true);
                assert.strictEqual(fs.readFileSync(path.join(syncDir, "GEMINI.md"), "utf8"), "# Sync Own Before\n");

                // Logical skills discovery in <geminiDir>/config/skills/<name>/SKILL.md + promoteToShared
                const cfgSkillDir = path.join(defDir, "config", "skills", "my-logical-skill");
                fs.mkdirSync(path.join(cfgSkillDir, "scripts"), { recursive: true });
                fs.writeFileSync(path.join(cfgSkillDir, "SKILL.md"), "---\nname: my-logical-skill\n---\n", "utf8");
                fs.writeFileSync(path.join(cfgSkillDir, "scripts", "helper.js"), "console.log(1);", "utf8");
                const treeAfterSkill = acc42.getVaultTree({ profileId: "default" });
                const defSkills = treeAfterSkill.profiles.default.skills;
                const logicalSk = defSkills.find((s) => s.id === "my-logical-skill");
                assert(logicalSk, "Folder-based skill with nested files must be grouped as 1 logical skill");
                assert(!defSkills.some((s) => s.relPath.includes("helper.js")), "Nested helper.js inside skill folder must not appear as separate skill");
                assert.strictEqual(logicalSk.fileCount, 2);
                const promRes = acc42.promoteVaultItemToShared({ profileId: "default", category: "skills", relPath: logicalSk.relPath });
                assert.strictEqual(promRes.ok, true);
                assert(fs.existsSync(path.join(tmpSharedDir, "skills", "my-logical-skill", "SKILL.md")), "promoteVaultItemToShared must copy skill folder into Shared Vault");
                assert(fs.existsSync(path.join(syncDir, "config", "skills", "my-logical-skill", "SKILL.md")), "promoteVaultItemToShared must auto-sync shared skills to non-override profiles");

                // Live auto-sync when editing Shared rules & switching override -> false
                acc42.saveVaultFile({ scope: "profile", profileId: "acc_ov", relPath: "GEMINI.md", content: "# OV Rule\n" });
                acc42.setProfileVaultOverride("acc_ov", true);
                const liveSave = acc42.saveVaultFile({ scope: "shared", relPath: "rules/GEMINI.md", content: "# Live Shared Rule\n" });
                assert.strictEqual(liveSave.ok, true);
                assert.strictEqual(fs.readFileSync(path.join(syncDir, "GEMINI.md"), "utf8"), "# Live Shared Rule\n", "Saving shared rules must auto-sync non-override profiles immediately");
                assert.strictEqual(fs.readFileSync(path.join(ovDir, "GEMINI.md"), "utf8"), "# OV Rule\n", "Saving shared rules must not touch override profiles");
                const swBack = acc42.setProfileVaultOverride("acc_ov", false);
                assert.strictEqual(swBack.ok, true);
                assert.strictEqual(fs.readFileSync(path.join(ovDir, "GEMINI.md"), "utf8"), "# Live Shared Rule\n", "Disabling override must immediately sync Shared rules into the profile");

                // Native Windows user rename + fallback to customLabel binding
                acc42.saveAccounts([
                    ...acc42.loadAccounts(),
                    { id: "acc_ren", displayName: "Ren User", customLabel: "OldNick", isolated: true, winUser: "AgyAcc_oldnick" },
                ]);
                let renameOutcome = { ok: true, winUser: "AgyAcc_rabota", oldWinUser: "AgyAcc_oldnick" };
                acc42.setDeps({
                    winIsolation: {
                        ...winIsolationSvc,
                        renameIsolatedWinUser: async () => renameOutcome,
                    },
                });
                const renNativeRes = await acc42.renameAccountWithWinUser("acc_ren", "Работа", { renameWinUser: true });
                assert.strictEqual(renNativeRes.ok, true);
                assert.strictEqual(renNativeRes.customLabel, "Работа");
                if (process.platform === "win32") {
                    assert.strictEqual(renNativeRes.winUser, "AgyAcc_rabota");
                    assert.strictEqual(renNativeRes.winUserRenamed, true);
                    assert.strictEqual(acc42.getAccountById("acc_ren").winUser, "AgyAcc_rabota");

                    renameOutcome = { ok: false, error: "uac_cancelled" };
                    const renFallbackRes = await acc42.renameAccountWithWinUser("acc_ren", "Личный", { renameWinUser: true });
                    assert.strictEqual(renFallbackRes.ok, true, "Rename must gracefully fall back to customLabel binding if native Windows rename fails");
                    assert.strictEqual(renFallbackRes.customLabel, "Личный");
                    assert.strictEqual(renFallbackRes.winUser, "AgyAcc_rabota");
                    assert.strictEqual(renFallbackRes.winUserRenamed, false);
                    assert.strictEqual(renFallbackRes.winUserError, "uac_cancelled");
                } else {
                    assert.strictEqual(renNativeRes.winUser, "AgyAcc_oldnick");
                    assert.strictEqual(renNativeRes.winUserRenamed, false);
                }
            } finally {
                Module._load = prevLoad42;
                if (prevSharedEnv === undefined) delete process.env.AGY_SHARED_VAULT_DIR;
                else process.env.AGY_SHARED_VAULT_DIR = prevSharedEnv;
                delete require.cache[accPath42];
                fs.rmSync(tmpVaultRoot, { recursive: true, force: true });
            }
        }

        // [43/43] Deep audit regressions: getRawAccountById zero PowerShell spawn, syncCurrentAccount skip redundant disk write, scanAllProfilesProjects concurrency
        {
            console.log("[43/43] Testing accountsStore raw lookup, redundant save skip & concurrent project ACL checks...");
            const tmp43 = fs.mkdtempSync(path.join(os.tmpdir(), "agy-acc43-"));
            const accFile43 = path.join(tmp43, "agy_accounts.json");
            const projDir43 = path.join(tmp43, "projA");
            const geminiA43 = path.join(tmp43, "gemA");
            const geminiB43 = path.join(tmp43, "gemB");
            fs.mkdirSync(path.join(geminiA43, "config", "projects"), { recursive: true });
            fs.mkdirSync(path.join(geminiB43, "config", "projects"), { recursive: true });
            fs.mkdirSync(projDir43, { recursive: true });
            const projectUri43 = "file:///" + projDir43.replace(/\\/g, "/");
            fs.writeFileSync(path.join(geminiA43, "config", "projects", "p1.json"), JSON.stringify({ id: "p1", name: "ProjA", folderUri: projectUri43 }), "utf8");

            const accPath43 = require.resolve(path.join(ROOT, "customization/agy/services/accountsStore.js"));
            const bootPath43 = require.resolve(path.join(ROOT, "customization/agy/core/bootstrap.js"));
            delete require.cache[accPath43];
            const prevLoad43 = Module._load;
            Module._load = function (req, parent, isMain) {
                if (req === "electron") return { app: { getPath: () => tmp43, getVersion: () => "2.36.0", isPackaged: false } };
                if (req === "./paths") {
                    return {
                        getSharedConfigDir: () => tmp43,
                        getActiveProfileName: () => "default",
                        getGeminiDirForProfile: (id) => (id === "acc_a" ? geminiA43 : (id === "acc_b" ? geminiB43 : tmp43)),
                        isDefaultProfileIsolated: () => false,
                    };
                }
                if (req === "../core/bootstrap") return require(bootPath43);
                return prevLoad43.apply(this, arguments);
            };
            try {
                const acc43 = require(accPath43);
                let provCalls43 = 0;
                let curConc43 = 0;
                let maxConc43 = 0;
                acc43.setDeps({
                    paths: {
                        getSharedConfigDir: () => tmp43,
                        getActiveProfileName: () => "default",
                        getGeminiDirForProfile: (id) => (id === "acc_a" ? geminiA43 : (id === "acc_b" ? geminiB43 : tmp43)),
                        isDefaultProfileIsolated: () => false,
                    },
                    tabManager: {
                        getOpenAccountIds: () => ["acc_a"],
                        getActiveAccountId: () => "acc_a",
                        getViewMode: () => "tab",
                    },
                    lsPool: {
                        getRunningProfiles: () => ["acc_a"],
                    },
                    winIsolation: {
                        isIsolatedAccountProvisionedSync: () => { provCalls43++; return true; },
                        checkWorkspaceAccess: async () => {
                            curConc43++;
                            if (curConc43 > maxConc43) maxConc43 = curConc43;
                            await new Promise((r) => setTimeout(r, 15));
                            curConc43--;
                            return { ok: true, hasAccess: true };
                        },
                    },
                });
                acc43.saveAccounts([
                    { id: "default", displayName: "Main", email: "main@test.local", isolated: false, lastUsedAt: Date.now() },
                    { id: "acc_a", displayName: "A", email: "a@test.local", isolated: true, isolationMode: "winuser", winUser: "AgyAcc_a", geminiDir: geminiA43, lastUsedAt: Date.now() },
                    { id: "acc_b", displayName: "B", email: "b@test.local", isolated: true, isolationMode: "winuser", winUser: "AgyAcc_b", geminiDir: geminiB43, lastUsedAt: Date.now() },
                ]);

                const provBeforeRaw = provCalls43;
                const rawAcc = acc43.getRawAccountById("acc_a");
                assert.strictEqual(rawAcc.winUser, "AgyAcc_a");
                assert.strictEqual(provCalls43, provBeforeRaw, "getRawAccountById must NOT call synchronous Windows provisioning check");

                const noProvAcc = acc43.getAccountById("acc_a", { withProvisionStatus: false });
                assert.strictEqual(noProvAcc.id, "acc_a");
                assert.strictEqual(provCalls43, provBeforeRaw, "getAccountById({ withProvisionStatus: false }) must skip sync provisioning check");

                // First sync establishes quota/tier, second heartbeat changing only runtime activeAgentCount must skip disk rewrite
                acc43.syncCurrentAccount("acc_a", { displayName: "A", email: "a@test.local", activeAgentCount: 1 });
                const mtimeBefore = fs.statSync(accFile43).mtimeMs;
                const origWriteFileSync = fs.writeFileSync;
                let diskWritesToAccounts = 0;
                fs.writeFileSync = function (p, ...rest) {
                    if (String(p).includes("agy_accounts.json")) diskWritesToAccounts++;
                    return origWriteFileSync.call(this, p, ...rest);
                };
                try {
                    acc43.syncCurrentAccount("acc_a", { displayName: "A", email: "a@test.local", activeAgentCount: 2 });
                } finally {
                    fs.writeFileSync = origWriteFileSync;
                }
                assert.strictEqual(diskWritesToAccounts, 0, "Runtime-only syncCurrentAccount heartbeat must NOT rewrite agy_accounts.json on disk");
                assert.strictEqual(acc43.getAccountById("acc_a", { withProvisionStatus: false }).activeAgentCount, 2);
                assert.strictEqual(fs.statSync(accFile43).mtimeMs, mtimeBefore);

                await acc43.scanAllProfilesProjects();
                assert(maxConc43 >= 2, `scanAllProfilesProjects must run independent ACL checks concurrently (maxConc=${maxConc43})`);
            } finally {
                Module._load = prevLoad43;
                delete require.cache[accPath43];
                fs.rmSync(tmp43, { recursive: true, force: true });
            }
        }

        {
            // [44/44] P0-03 (\\?\ / \\.\ / //?/ path blocking), P0-04 (destination symlink/junction protection), P0-08 (zero FS I/O per keystroke)
            const winIso = require(path.join(ROOT, "customization/agy/services/winIsolation.js"));
            const homeSsh = path.join(os.homedir(), ".ssh");
            assert.strictEqual(winIso.isBlockedWorkspacePath("\\\\?\\" + homeSsh), true, "P0-03: \\\\?\\ prefixed .ssh must be blocked");
            assert.strictEqual(winIso.isBlockedWorkspacePath("\\\\.\\" + homeSsh), true, "P0-03: \\\\.\\ prefixed .ssh must be blocked");
            assert.strictEqual(winIso.isBlockedWorkspacePath("//?/" + homeSsh.replace(/\\/g, "/")), true, "P0-03: //?/ prefixed .ssh must be blocked");
            const grantBlocked = await winIso.grantWorkspaceAccess("AgyAcc_test1", "\\\\?\\" + os.homedir());
            assert.deepStrictEqual(
                grantBlocked,
                process.platform === "win32" ? { ok: false, error: "blocked_sensitive_root" } : { ok: true, skipped: true },
                "P0-03: grantWorkspaceAccess must reject \\\\?\\ homedir (and skip on non-Windows)"
            );

            // P0-04: Destination symlink / junction trap in syncVaultToProfiles & copyProfilePresetFiles
            const tmp44 = fs.mkdtempSync(path.join(os.tmpdir(), "agy-p004-sym-"));
            const shared44 = path.join(tmp44, "shared_vault");
            const outside44 = path.join(tmp44, "outside_secret_target");
            const targetGemini44 = path.join(tmp44, "target_profile", ".gemini");
            const srcGemini44 = path.join(tmp44, "src_profile", ".gemini");
            fs.mkdirSync(path.join(shared44, "rules"), { recursive: true });
            fs.mkdirSync(outside44, { recursive: true });
            fs.mkdirSync(targetGemini44, { recursive: true });
            fs.mkdirSync(path.join(srcGemini44, "skills", "demo"), { recursive: true });
            fs.writeFileSync(path.join(shared44, "rules", "GEMINI.md"), "# shared rule\n", "utf8");
            fs.writeFileSync(path.join(srcGemini44, "skills", "demo", "SKILL.md"), "# demo skill\n", "utf8");

            const symlinkTargetLink = path.join(targetGemini44, "antigravity");
            const presetTargetLink = path.join(targetGemini44, "skills");
            let linksCreated = false;
            try {
                fs.symlinkSync(outside44, symlinkTargetLink, process.platform === "win32" ? "junction" : "dir");
                fs.symlinkSync(outside44, presetTargetLink, process.platform === "win32" ? "junction" : "dir");
                linksCreated = true;
            } catch {}

            const accPath44 = path.join(ROOT, "customization/agy/services/accountsStore.js");
            const prevLoad44 = Module._load;
            const prevShared44 = process.env.AGY_SHARED_VAULT_DIR;
            process.env.AGY_SHARED_VAULT_DIR = shared44;
            try {
                delete require.cache[accPath44];
                Module._load = function (req, parent, isMain) {
                    if (req === "electron") {
                        return {
                            app: { getPath: (k) => (k === "appData" ? path.join(tmp44, "appdata") : tmp44) },
                            net: { request: () => ({ on() {}, end() {}, write() {} }) },
                        };
                    }
                    return prevLoad44.call(this, req, parent, isMain);
                };
                const acc44 = require(accPath44);
                acc44.saveAccounts([
                    { id: "default", displayName: "Main", isolated: false },
                    { id: "victim", displayName: "Victim", isolated: true, geminiDir: targetGemini44 },
                ]);
                if (linksCreated) {
                    acc44.syncVaultToProfiles({
                        targetProfileIds: ["victim"],
                        selection: { rules: ["rules/GEMINI.md"], skills: [], plugins: [], hooks: [] },
                        force: true,
                    });
                    acc44.copyProfilePresetFiles(srcGemini44, targetGemini44);
                    assert.strictEqual(fs.readdirSync(outside44).length, 0, "P0-04: syncVaultToProfiles and copyProfilePresetFiles must NEVER write through destination symlink/junction");
                }
            } finally {
                Module._load = prevLoad44;
                delete require.cache[accPath44];
                if (prevShared44 === undefined) delete process.env.AGY_SHARED_VAULT_DIR;
                else process.env.AGY_SHARED_VAULT_DIR = prevShared44;
                fs.rmSync(tmp44, { recursive: true, force: true });
            }

            // P0-08: 50 before-input-event calls with real mediaScanner.readAppearanceConfig must cause 0 FS calls
            const tmPath44 = path.join(ROOT, "customization/agy/services/tabManager.js");
            const ms44 = require(path.join(ROOT, "customization/agy/services/mediaScanner.js"));
            const tmpCfg44 = fs.mkdtempSync(path.join(os.tmpdir(), "agy-p008-input-"));
            const prevCfg44 = process.env.AGY_CONFIG_DIR;
            process.env.AGY_CONFIG_DIR = tmpCfg44;
            ms44.invalidateAppearanceConfigCache();
            ms44.writeAppearanceConfig({ privacyMode: true, privacyRevealMode: "modifier" });
            try {
                delete require.cache[tmPath44];
                const tm44 = require(tmPath44);
                tm44.setHostDeps({
                    wallpaperEngine: { readAppearanceConfig: ms44.readAppearanceConfig },
                });
                const wc44 = { _h: {}, isDestroyed: () => false, on(ev, fn) { this._h[ev] = fn; }, once() {}, off() {}, executeJavaScript: async () => {} };
                tm44.attachPrivacyInputSync(wc44);
                tm44.syncPrivacyInputState();

                const origStat = fs.statSync;
                const origRead = fs.readFileSync;
                const origWrite = fs.writeFileSync;
                const origUnlink = fs.unlinkSync;
                let fsOps = 0;
                fs.statSync = function (...a) { fsOps++; return origStat.apply(this, a); };
                fs.readFileSync = function (...a) { fsOps++; return origRead.apply(this, a); };
                fs.writeFileSync = function (...a) { fsOps++; return origWrite.apply(this, a); };
                fs.unlinkSync = function (...a) { fsOps++; return origUnlink.apply(this, a); };
                try {
                    for (let i = 0; i < 50; i++) {
                        wc44._h["before-input-event"]({ preventDefault() {} }, {
                            type: i % 2 === 0 ? "keyDown" : "keyUp",
                            key: "a",
                            alt: false,
                            control: false,
                            shift: false,
                            meta: false,
                        });
                    }
                } finally {
                    fs.statSync = origStat;
                    fs.readFileSync = origRead;
                    fs.writeFileSync = origWrite;
                    fs.unlinkSync = origUnlink;
                }
                assert.strictEqual(fsOps, 0, `P0-08: 50 before-input-event events must perform 0 FS syscalls (got ${fsOps})`);
            } finally {
                delete require.cache[tmPath44];
                ms44.invalidateAppearanceConfigCache();
                if (prevCfg44 === undefined) delete process.env.AGY_CONFIG_DIR;
                else process.env.AGY_CONFIG_DIR = prevCfg44;
                fs.rmSync(tmpCfg44, { recursive: true, force: true });
            }

            // Stage 2 regressions: P1-02 (Vault history path, redaction preservation, shared promote redaction), P1-04 (profile clone exclusions),
            // P1-05 (OAuth state isolation & deep link cold-window recreate), P1-11 (DNS options.all & HTTP-only proxy), P1-12 (PS rename/$LASTEXITCODE/CRLF)
            {
                const tmPath102 = path.join(ROOT, "customization/agy/services/tabManager.js");
                const appLifePath102 = path.join(ROOT, "customization/agy/host/appLifecycle.js");
                const accPath102 = path.join(ROOT, "customization/agy/services/accountsStore.js");
                const winIso102 = require(path.join(ROOT, "customization/agy/services/winIsolation.js"));

                // P1-12: admin helper script supports rename, $LASTEXITCODE check & real CRLF without literal `r
                const adminScript102 = winIso102.buildAdminScriptContent();
                assert(adminScript102.includes('ValidateSet("provision","remove","rename")'), "P1-12: buildAdminScriptContent must accept rename action");
                assert(adminScript102.includes("$nl = [Environment]::NewLine"), "P1-12: agy-node.cmd generator must use [Environment]::NewLine");
                assert(adminScript102.includes("$LASTEXITCODE -ne 0"), "P1-12: icacls failure must throw based on $LASTEXITCODE");

                // P1-05: OAuth state strict matching & handleSecondInstanceDeepLink window recreation
                delete require.cache[tmPath102];
                const tm102 = require(tmPath102);
                tm102.recordOAuthInitiator("acc_aaa", "https://accounts.google.com/o/oauth2/v2/auth?state=aaa", 1000);
                assert.strictEqual(tm102.peekOAuthInitiator(300000, 1500, "antigravity://oauth?state=bbb"), null, "P1-05: Mismatched state=bbb must NOT fall back to state=aaa initiator");
                assert.strictEqual(tm102.consumeOAuthInitiator(300000, 1500, "antigravity://oauth?state=bbb"), "", "P1-05: Mismatched state=bbb must NOT consume state=aaa initiator");
                assert.strictEqual(tm102.consumeOAuthInitiator(300000, 1600, "antigravity://oauth?state=aaa"), "acc_aaa");
                tm102.recordOAuthInitiator("acc_stateless", "https://accounts.google.com/o/oauth2/v2/auth", 2000);
                assert.strictEqual(tm102.consumeOAuthInitiator(300000, 2100, "antigravity://oauth?state=xyz"), "acc_stateless", "P1-05: Stateless initiator fallback must still work");

                tm102.recordOAuthInitiator("acc_deeplink", "https://accounts.google.com/o/oauth2/v2/auth?state=ccc", Date.now());
                const pluginHost102 = require(path.join(ROOT, "customization/agy/core/pluginHost.js"));
                const origHasWin102 = tm102.hasMainWindow;
                const origCreateWin102 = tm102.createMainTabWindow;
                const origOpenAcc102 = tm102.openOrActivateAccount;
                const origIsEnabled102 = pluginHost102.isPluginEnabled;
                const origAppLifeMod = require.cache[appLifePath102];
                delete require.cache[appLifePath102];
                const appLife102 = require(appLifePath102);
                const createdCalls102 = [];
                let pendingLink102 = null;
                tm102.hasMainWindow = () => false;
                tm102.createMainTabWindow = async (sm, opts) => { createdCalls102.push({ sm, opts }); };
                tm102.openOrActivateAccount = async () => {};
                pluginHost102.isPluginEnabled = (id) => id === "accounts";
                appLife102._setActiveStorageManagerForTest({ id: "sm_test" });
                try {
                    const handledDl = appLife102.handleSecondInstanceDeepLink("antigravity://oauth?state=ccc", {
                        app: { focus() {} },
                        protocol: "antigravity",
                        isOAuthSuccessLink: () => true,
                        setPendingDeepLink: (v) => { pendingLink102 = v; },
                    });
                    assert.strictEqual(handledDl, true, "P1-05: Second-instance OAuth deep link with no main window must recreate window cleanly");
                    assert.strictEqual(pendingLink102?.accountId, "acc_deeplink");
                    assert.strictEqual(createdCalls102[0]?.opts?.initialAccountId, "acc_deeplink");
                } finally {
                    tm102.hasMainWindow = origHasWin102;
                    tm102.createMainTabWindow = origCreateWin102;
                    tm102.openOrActivateAccount = origOpenAcc102;
                    pluginHost102.isPluginEnabled = origIsEnabled102;
                    appLife102._setActiveStorageManagerForTest(null);
                    if (origAppLifeMod) require.cache[appLifePath102] = origAppLifeMod;
                    else delete require.cache[appLifePath102];
                    delete require.cache[tmPath102];
                }

                // P1-02, P1-04 & P1-11: Vault paths, secret restoration/redaction, clone blocklist, proxy & DNS lookup
                const tmpP102 = fs.mkdtempSync(path.join(os.tmpdir(), "agy-p102-vault-"));
                const sharedP102 = path.join(tmpP102, "shared");
                const appDataP102 = path.join(tmpP102, "appdata");
                const profDef102 = path.join(tmpP102, "prof_p102");
                const paths102 = require(path.join(ROOT, "customization/agy/core/paths.js"));
                fs.mkdirSync(path.join(profDef102, "gemini", "skills", "sec-skill"), { recursive: true });
                fs.mkdirSync(path.join(profDef102, "gemini", "config"), { recursive: true });
                fs.mkdirSync(appDataP102, { recursive: true });
                fs.mkdirSync(sharedP102, { recursive: true });
                fs.writeFileSync(
                    path.join(appDataP102, "agy_accounts.json"),
                    JSON.stringify([
                        { id: "acc_p102", label: "P102", userDataDir: profDef102, geminiDir: path.join(profDef102, "gemini") },
                    ]),
                    "utf8"
                );
                fs.writeFileSync(path.join(profDef102, "gemini", "skills", "sec-skill", "SKILL.md"), "# Secret Skill");
                fs.writeFileSync(
                    path.join(profDef102, "gemini", "skills", "sec-skill", "config.json"),
                    JSON.stringify({ apiKey: "sk-live-secret-token-1234", label: "ok" }),
                    "utf8"
                );
                const prevLoad102 = Module._load;
                const prevAppData102 = process.env.APPDATA;
                const prevShared102 = process.env.AGY_SHARED_VAULT_DIR;
                process.env.APPDATA = appDataP102;
                process.env.AGY_SHARED_VAULT_DIR = sharedP102;
                Module._load = function (request) {
                    if (request === "electron") {
                        return { app: { getPath: () => appDataP102, getVersion: () => "2.36.0", isPackaged: false } };
                    }
                    return prevLoad102.apply(this, arguments);
                };
                paths102.invalidatePathsCaches();
                delete require.cache[accPath102];
                try {
                    const acc102 = require(accPath102);
                    acc102.invalidateAccountsCache();
                    const defGem102 = path.join(tmpP102, "default_gemini");
                    fs.mkdirSync(defGem102, { recursive: true });
                    acc102.setDeps({
                        paths: {
                            getSharedConfigDir: () => appDataP102,
                            getActiveProfileName: () => "default",
                            getGeminiDirForProfile: (id) => (id === "acc_p102" ? path.join(profDef102, "gemini") : defGem102),
                            isDefaultProfileIsolated: () => false,
                        },
                        storage: {
                            getAllAccounts: () => [{ id: "acc_p102", userDataDir: profDef102, geminiDir: path.join(profDef102, "gemini") }],
                        },
                        proxyForwarding: {
                            resolveExternalProxy: async () => ({ protocol: "socks5", url: "socks5://127.0.0.1:1080", hostPort: "127.0.0.1:1080" }),
                        },
                    });

                    // P1-02: rules_history.json lives outside Shared Vault
                    const normShared102 = path.normalize(acc102.getSharedVaultDir()) + path.sep;
                    assert(!path.normalize(acc102.getRulesHistoryFile()).startsWith(normShared102), "P1-02: getRulesHistoryFile() must NOT reside inside Shared Vault");

                    // P1-02: saveVaultFile restores ***REDACTED*** placeholder from existing secret on disk
                    const cfgRel102 = "config/mcp_config.json";
                    const mcpPath102 = path.join(profDef102, "gemini", "config", "mcp_config.json");
                    fs.writeFileSync(mcpPath102, JSON.stringify({ mcpServers: { s: { env: { API_KEY: "real-secret-999" } } } }), "utf8");
                    const saveMcpRes102 = acc102.saveVaultFile({
                        scope: "profile",
                        profileId: "acc_p102",
                        relPath: cfgRel102,
                        content: JSON.stringify({ mcpServers: { s: { env: { API_KEY: "***REDACTED***", EXTRA: "v2" } } } }),
                    });
                    assert.strictEqual(saveMcpRes102.ok, true, `P1-02: saveVaultFile(profile mcp_config.json) must succeed (got ${JSON.stringify(saveMcpRes102)})`);
                    const savedMcp102 = JSON.parse(fs.readFileSync(mcpPath102, "utf8"));
                    assert.strictEqual(savedMcp102.mcpServers.s.env.API_KEY, "real-secret-999", "P1-02: ***REDACTED*** placeholder must preserve real secret on disk");
                    assert.strictEqual(savedMcp102.mcpServers.s.env.EXTRA, "v2");

                    // P1-02: promoteVaultItemToShared redacts secrets in promoted skill config.json
                    const promRes102 = acc102.promoteVaultItemToShared({ profileId: "acc_p102", category: "skills", relPath: "skills/sec-skill" });
                    assert.strictEqual(promRes102.ok, true, `P1-02: promoteVaultItemToShared must succeed (got ${JSON.stringify(promRes102)})`);
                    const sharedSkillCfg = JSON.parse(fs.readFileSync(path.join(sharedP102, "skills", "sec-skill", "config.json"), "utf8"));
                    assert.strictEqual(sharedSkillCfg.apiKey, "***REDACTED***", "P1-02: Promoting profile skill to shared must redact secrets");

                    // P1-04: blocked profile clone dirs/files/exts
                    for (const blk of ["conversation_summaries.db-wal", ".xdg/auth.json", "oauth_creds.json", "config/.env", "config/.env.local", "cookies.sqlite"]) {
                        assert.strictEqual(acc102.isBlockedProfileClonePath(blk), true, `P1-04: isBlockedProfileClonePath must block '${blk}'`);
                    }

                    // P1-11: resolveAvatarFetchProxy rejects socks5, requestHttpsBufferPinned lookup supports options.all=true
                    const sockRes102 = await acc102.resolveAvatarFetchProxy({ force: true });
                    assert.strictEqual(sockRes102?.proxy, null, "P1-11: resolveAvatarFetchProxy must ignore non-HTTP proxies such as socks5");

                    const https102 = require("https");
                    const origReq102 = https102.request;
                    let lookupAllResult102 = null;
                    let capturedServername102 = "UNSET";
                    https102.request = (reqOpts, cb) => {
                        capturedServername102 = reqOpts.servername;
                        reqOpts.lookup("93.184.216.34", { all: true }, (_err, addrs) => { lookupAllResult102 = addrs; });
                        const resEv = new EventEmitter();
                        resEv.statusCode = 200;
                        resEv.headers = { "content-type": "image/png" };
                        queueMicrotask(() => { cb(resEv); resEv.emit("data", Buffer.from("89504e470d0a1a0a", "hex")); resEv.emit("end"); });
                        return { on() {}, end() {}, destroy() {} };
                    };
                    try {
                        const avRes102 = await acc102.requestHttpsBufferPinned(new URL("https://93.184.216.34/a.png"), "93.184.216.34", 4);
                        assert(avRes102 && avRes102.ok === true, `P1-11: requestHttpsBufferPinned must succeed (got ${JSON.stringify(avRes102)})`);
                        assert.deepStrictEqual(lookupAllResult102, [{ address: "93.184.216.34", family: 4 }], "P1-11: pinned lookup must return [{address, family}] when options.all === true");
                        assert.strictEqual(capturedServername102, undefined, "P1-11: servername must be omitted for IP literal hosts");
                    } finally {
                        https102.request = origReq102;
                    }
                } finally {
                    Module._load = prevLoad102;
                    delete require.cache[accPath102];
                    if (prevAppData102 === undefined) delete process.env.APPDATA;
                    else process.env.APPDATA = prevAppData102;
                    if (prevShared102 === undefined) delete process.env.AGY_SHARED_VAULT_DIR;
                    else process.env.AGY_SHARED_VAULT_DIR = prevShared102;
                    paths102.invalidatePathsCaches();
                    fs.rmSync(tmpP102, { recursive: true, force: true });
                }

                // Audit regression: winIsolation blocks AppData\Local & checkWorkspaceAccess rejects (NP)(X)/(IO)(M) while keeping (OI)(CI)(RX),
                // lsPool killLanguageServer aborts _inFlightProcs & crash restart failure emits permanentFailure:true,
                // recordUsageEvent emits usage-stats without accounts SSE, and /accounts/avatar/%ZZ returns 400
                const wiPathReg = require.resolve(path.join(ROOT, "customization/agy/services/winIsolation.js"));
                const cpReg = require("child_process");
                const origExecFileReg = cpReg.execFile;
                const platDescReg = Object.getOwnPropertyDescriptor(process, "platform");
                const tmpAclRegDir = path.join(ROOT, `.tmp_acl_reg_${process.pid}_${Date.now()}`);
                fs.mkdirSync(tmpAclRegDir, { recursive: true });
                let mockAclRegOut = `${tmpAclRegDir} PC\\AgyAcc_demo1:(NP)(X)\n`;
                cpReg.execFile = (_bin, _args, _opts, cb) => cb(null, mockAclRegOut, "");
                delete require.cache[wiPathReg];
                const wiReg = require(wiPathReg);
                assert.strictEqual(wiReg.isBlockedWorkspacePath(path.join(os.homedir(), "AppData", "Local", "Temp")), true, "AppData\\Local\\Temp must be blocked");
                try {
                    Object.defineProperty(process, "platform", { value: "win32", configurable: true });
                    const npX = await wiReg.checkWorkspaceAccess("AgyAcc_demo1", tmpAclRegDir);
                    assert.strictEqual(npX.hasAccess, false, "Execute-only (NP)(X) ACE must NOT pass checkWorkspaceAccess");
                    mockAclRegOut = `${tmpAclRegDir} PC\\AgyAcc_demo1:(IO)(M)\n`;
                    const ioM = await wiReg.checkWorkspaceAccess("AgyAcc_demo1", tmpAclRegDir);
                    assert.strictEqual(ioM.hasAccess, false, "Inherit-only (IO)(M) ACE must NOT pass checkWorkspaceAccess");
                    mockAclRegOut = `${tmpAclRegDir} PC\\AgyAcc_demo1:(OI)(CI)(RX)\n`;
                    const rxOk = await wiReg.checkWorkspaceAccess("AgyAcc_demo1", tmpAclRegDir);
                    assert.strictEqual(rxOk.hasAccess, true, "(OI)(CI)(RX) must remain valid read/list access");
                } finally {
                    if (platDescReg) Object.defineProperty(process, "platform", platDescReg);
                    cpReg.execFile = origExecFileReg;
                    delete require.cache[wiPathReg];
                    fs.rmSync(tmpAclRegDir, { recursive: true, force: true });
                }

                // lsPool _inFlightProcs kill + permanentFailure on crash restart failure
                const lsPoolPathReg = require.resolve(path.join(ROOT, "customization/agy/host/lsPool.js"));
                const origSpawnReg = cpReg.spawn;
                const spawnedProcsReg = [];
                let spawnAttemptReg = 0;
                let resolveFirstSpawnReg = null;
                const firstSpawnedPromiseReg = new Promise((r) => { resolveFirstSpawnReg = r; });
                const { PassThrough } = require("stream");
                cpReg.spawn = () => {
                    spawnAttemptReg++;
                    if (spawnAttemptReg === 3) throw new Error("spawn_boom_reg");
                    const p = new EventEmitter();
                    p.pid = 70000 + spawnAttemptReg;
                    p.killed = false;
                    p.stdin = new PassThrough();
                    p.stdout = new PassThrough();
                    p.stderr = new PassThrough();
                    p.kill = () => {
                        p.killed = true;
                        queueMicrotask(() => p.emit("exit", 0, "SIGTERM"));
                    };
                    spawnedProcsReg.push(p);
                    if (spawnAttemptReg === 1 && resolveFirstSpawnReg) resolveFirstSpawnReg();
                    if (spawnAttemptReg === 2) {
                        queueMicrotask(() => p.stdout.write("Language server listening on random port at 55999 for HTTPS\n"));
                    }
                    return p;
                };
                delete require.cache[lsPoolPathReg];
                const lsPoolReg = require(lsPoolPathReg);
                assert.strictEqual(typeof lsPoolReg.updateProfileServerWinUser, "function", "lsPool must expose updateProfileServerWinUser");
                const fakeBinReg = path.join(os.tmpdir(), "agy-fake-ls-bin.exe");
                fs.writeFileSync(fakeBinReg, "stub");
                try {
                    const exitedEventsReg = [];
                    // 1) In-flight process started BEFORE port line arrives -> killLanguageServer must terminate it
                    const inFlightP = lsPoolReg.startLanguageServer(0, "csrf_inf", {
                        profileId: "acc_inf",
                        binaryPath: fakeBinReg,
                    });
                    await Promise.race([
                        firstSpawnedPromiseReg,
                        new Promise((_, rej) => setTimeout(() => rej(new Error("timeout waiting for in-flight LS spawn")), 2000)),
                    ]);
                    await lsPoolReg.killLanguageServer();
                    const p1 = spawnedProcsReg[0];
                    assert(p1 && p1.killed === true, "killLanguageServer must kill in-flight LS process before port resolution");
                    await inFlightP.catch(() => {});

                    // 2) Crashed monitored LS whose restart throws -> emits permanentFailure: true
                    await lsPoolReg.startAndMonitorLanguageServer(0, "csrf_mon", {
                        profileId: "default",
                        binaryPath: fakeBinReg,
                        onInstanceExited: (pid, info) => exitedEventsReg.push({ pid, info }),
                    });
                    const p2 = spawnedProcsReg[1];
                    p2.emit("exit", 42, null);
                    await new Promise((r) => setTimeout(r, 80));
                    assert(exitedEventsReg.some((e) => e.info && e.info.permanentFailure === true), "Failed LS crash restart must notify onInstanceExited with permanentFailure:true");
                } finally {
                    await lsPoolReg.killLanguageServer().catch(() => {});
                    cpReg.spawn = origSpawnReg;
                    delete require.cache[lsPoolPathReg];
                    try { fs.unlinkSync(fakeBinReg); } catch {}
                }

                // recordUsageEvent must emit usage-stats without redundant accounts broadcast
                const bsUsageReg = require(path.join(ROOT, "customization/agy/core/bootstrap.js"));
                const phUsageReg = require(path.join(ROOT, "customization/agy/core/pluginHost.js"));
                phUsageReg.initEnabledPlugins(bsUsageReg);
                const emittedSseReg = [];
                const origBcastReg = bsUsageReg.broadcastSseEvent;
                bsUsageReg.broadcastSseEvent = (ev, payload) => { emittedSseReg.push({ ev, payload }); };
                const stFileReg = agyAccMod.getUsageStatsFile();
                const prevStReg = fs.existsSync(stFileReg) ? fs.readFileSync(stFileReg) : null;
                try {
                    agyAccMod.recordUsageEvent({ accountId: "acc_u", prompts: 1 });
                    assert(emittedSseReg.some((e) => e.ev === "usage-stats"), "recordUsageEvent must emit usage-stats SSE event");
                    assert(!emittedSseReg.some((e) => e.ev === "accounts"), "recordUsageEvent must NOT emit redundant accounts SSE broadcast");
                } finally {
                    bsUsageReg.broadcastSseEvent = origBcastReg;
                    if (prevStReg === null) { try { fs.unlinkSync(stFileReg); } catch {} }
                    else { fs.writeFileSync(stFileReg, prevStReg); }
                }

                // /accounts/avatar/%ZZ must return 400 invalid_account_id
                const badAvResp = await new Promise((resolve) => {
                    const req = new EventEmitter();
                    req.method = "GET";
                    req.headers = { host: "127.0.0.1:12345" };
                    const res = {
                        status: 0, headersSent: false, writableEnded: false, destroyed: false, body: "",
                        writeHead(c) { this.status = c; this.headersSent = true; },
                        end(b = "") { this.body += String(b); this.writableEnded = true; resolve(this); },
                    };
                    bsUsageReg.dispatchHttpRoute(new URL("http://127.0.0.1:12345/accounts/avatar/%ZZ"), req, res, { authRole: "shell" });
                });
                assert.strictEqual(badAvResp.status, 400, "Malformed percent-encoding in /accounts/avatar/%ZZ must return 400");
                assert(badAvResp.body.includes("invalid_account_id"));
            }

            // [44/44] Caching hot I/O paths & TabManager switch dedup counters
            {
                console.log("[44/44] Testing main-process I/O caches (Vault/Meta/Stats/Presets/Extras/List) & TabManager switch dedup...");
                const tmpIo44 = fs.mkdtempSync(path.join(os.tmpdir(), "agy-io44-"));
                const cfgDir44 = path.join(tmpIo44, "cfg");
                const gemDir44 = path.join(tmpIo44, "gem");
                const prevPaths44 = bootstrap.getService("paths") || null;
                fs.mkdirSync(path.join(cfgDir44, "presets"), { recursive: true });
                fs.mkdirSync(path.join(gemDir44, "rules"), { recursive: true });
                fs.mkdirSync(path.join(gemDir44, "config"), { recursive: true });
                fs.mkdirSync(path.join(gemDir44, "plugins", "p1"), { recursive: true });
                fs.writeFileSync(path.join(cfgDir44, "agy_accounts_meta.json"), JSON.stringify({ isolationDisclaimerAccepted: true, isolationDisclaimerAcceptedAt: 1000 }));
                fs.writeFileSync(path.join(cfgDir44, "agy_usage_stats.json"), JSON.stringify({ schema: "ave-maria-agy-usage-v1", days: {} }));
                fs.writeFileSync(path.join(cfgDir44, "agy_extras_settings.json"), JSON.stringify({ lang: "en", showPlayer: true }));
                fs.writeFileSync(path.join(gemDir44, "rules", "r1.md"), "# Rule 1\nAlways verify.");
                fs.writeFileSync(path.join(gemDir44, "config", "mcp_config.json"), JSON.stringify({ mcpServers: {} }));
                fs.writeFileSync(path.join(gemDir44, "plugins", "p1", "plugin.json"), JSON.stringify({ name: "PluginOne" }));
                fs.writeFileSync(path.join(cfgDir44, "presets", "p1.json"), JSON.stringify({
                    schema: "ave-maria-agy-theme-v1",
                    name: "PresetOne",
                    exportedAt: "2026-01-01T00:00:00.000Z",
                    appearance: { themeMode: "dark" },
                }));

                let vaultReadCount44 = 0;
                let extrasReadCount44 = 0;
                let presetReadCount44 = 0;
                const origReadFileSync44 = fs.readFileSync;
                fs.readFileSync = function (p, ...rest) {
                    const ps = String(p || "");
                    if (ps.includes("r1.md") || ps.includes("mcp_config.json") || ps.includes("plugin.json")) vaultReadCount44++;
                    if (ps.includes("agy_extras_settings.json")) extrasReadCount44++;
                    if (ps.endsWith("p1.json")) presetReadCount44++;
                    return origReadFileSync44.call(this, p, ...rest);
                };
                const extrasIo44 = require(path.join(ROOT, "customization/agy/plugins/extrasPlugin.js"));
                const msIo44 = require(path.join(ROOT, "customization/agy/services/mediaScanner.js"));
                try {
                    const ioPaths44 = {
                        getSharedConfigDir: () => cfgDir44,
                        getActiveProfileName: () => "default",
                        getGeminiDirForProfile: () => gemDir44,
                    };
                    extrasIo44.setPathsProvider(ioPaths44);
                    msIo44.setPathsProvider(ioPaths44);
                    agyAccMod.setDeps({ paths: ioPaths44 });

                    // Extras config repeated reads hit cache after 1st read
                    extrasIo44.readExtrasConfigSync();
                    extrasIo44.readExtrasConfigSync();
                    extrasIo44.readExtrasConfigSync();
                    assert.strictEqual(extrasReadCount44, 1, "Repeated readExtrasConfigSync() calls must hit stat-signature cache");

                    // Presets list repeated reads hit cache
                    msIo44.listAppearancePresets();
                    msIo44.listAppearancePresets();
                    assert.strictEqual(presetReadCount44, 1, "Repeated listAppearancePresets() calls must cache unchanged preset JSONs");

                    // Vault tree caches rule/config/plugin.json reads across consecutive calls, invalidates on file change
                    agyAccMod.getVaultTree({ profileId: "default", includeAllProfiles: false });
                    const afterFirstVault = vaultReadCount44;
                    assert(afterFirstVault >= 3, "Initial getVaultTree must read rule, mcp_config & plugin.json");
                    agyAccMod.getVaultTree({ profileId: "default", includeAllProfiles: false });
                    assert.strictEqual(vaultReadCount44, afterFirstVault, "Second getVaultTree must perform 0 fs.readFileSync calls on unchanged files");
                    const mdPath44 = path.join(gemDir44, "rules", "r1.md");
                    fs.writeFileSync(mdPath44, "# Rule 1\nUpdated content size changed!");
                    agyAccMod.getVaultTree({ profileId: "default", includeAllProfiles: false });
                    assert.strictEqual(vaultReadCount44, afterFirstVault + 1, "Editing r1.md must re-read ONLY the modified file");
                } finally {
                    fs.readFileSync = origReadFileSync44;
                    try { extrasIo44.setPathsProvider(null); } catch {}
                    try { msIo44.setPathsProvider(null); } catch {}
                    try { agyAccMod.setDeps({ paths: prevPaths44 }); } catch {}
                    fs.rmSync(tmpIo44, { recursive: true, force: true });
                }

                // TabManager switch dedup: 0 redundant setBounds, 0 executeJavaScript to already-hidden tabs, and audio-capture dedup
                const tmPath44 = path.join(ROOT, "customization/agy/services/tabManager.js");
                const prevTmLoad44 = Module._load;
                let boundsSetCount44 = 0;
                const visExecTargets44 = [];
                const audioExecTargets44 = [];
                const mkWc44 = (id) => ({
                    id,
                    isDestroyed: () => false,
                    destroy() {},
                    getURL: () => "https://127.0.0.1:55444/",
                    on() {},
                    once() {},
                    setMaxListeners() {},
                    focus() {},
                    setZoomLevel() {},
                    setZoomFactor() {},
                    setWindowOpenHandler() {},
                    loadURL: async () => {},
                    loadFile: async () => {},
                    send() {},
                    executeJavaScript: async (code) => {
                        if (String(code).includes("agy-tab-visibility")) visExecTargets44.push({ id, code: String(code) });
                        if (String(code).includes("agy-audio-capture-owner")) audioExecTargets44.push({ id, code: String(code) });
                    },
                    session: {
                        setProxy: async () => {},
                        on() {},
                        webRequest: { onHeadersReceived() {}, onBeforeRequest() {} },
                    },
                });
                let nextWcId44 = 100;
                class MockWcv44 {
                    constructor() {
                        const myId = ++nextWcId44;
                        this.webContents = mkWc44(myId);
                        this.visible = true;
                        this.bounds = { x: 0, y: 0, width: 0, height: 0 };
                    }
                    setVisible(v) { this.visible = Boolean(v); }
                    setBounds(b) { boundsSetCount44++; this.bounds = b; }
                    setBorderRadius() {}
                    setBackgroundColor() {}
                }
                class MockBaseWin44 extends EventEmitter {
                    constructor() {
                        super();
                        const children = [];
                        this.contentView = {
                            children,
                            addChildView(v) { children.push(v); },
                            removeChildView(v) { const idx = children.indexOf(v); if (idx >= 0) children.splice(idx, 1); },
                            setBounds() {},
                        };
                    }
                    isDestroyed() { return false; }
                    isMinimized() { return false; }
                    isMaximized() { return false; }
                    isFullScreen() { return false; }
                    isVisible() { return true; }
                    isFocused() { return true; }
                    show() {}
                    focus() {}
                    close() {}
                    destroy() {}
                    setTitle() {}
                    setBackgroundColor() {}
                    setMenuBarVisibility() {}
                    setAutoHideMenuBar() {}
                    setMaximizable() {}
                    setMinimizable() {}
                    getContentBounds() { return { x: 0, y: 0, width: 1200, height: 800 }; }
                    getBounds() { return { x: 0, y: 0, width: 1200, height: 800 }; }
                    setBounds() {}
                }
                Module._load = function (request, parent, isMain) {
                    if (request === "electron") {
                        return {
                            BaseWindow: MockBaseWin44,
                            WebContentsView: MockWcv44,
                            app: { getName: () => "Antigravity", getPath: () => os.tmpdir(), getAppPath: () => ROOT, isPackaged: false, on() {}, whenReady: async () => {}, quit() {} },
                            ipcMain: { handle() {}, on() {}, removeHandler() {} },
                            nativeTheme: { shouldUseDarkColors: true, themeSource: "dark", on() {} },
                            screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1200, height: 800 } }) },
                            Menu: { buildFromTemplate: () => ({}), setApplicationMenu() {} },
                            session: {
                                defaultSession: { setProxy: async () => {}, on() {}, webRequest: { onHeadersReceived() {}, onBeforeRequest() {} } },
                                fromPartition: () => ({ setProxy: async () => {}, on() {}, webRequest: { onHeadersReceived() {}, onBeforeRequest() {} } }),
                            },
                            globalShortcut: { register: () => true, unregister() {}, unregisterAll() {}, isRegistered: () => false },
                            desktopCapturer: null,
                        };
                    }
                    return prevTmLoad44.apply(this, arguments);
                };
                delete require.cache[tmPath44];
                const tm44 = require(tmPath44);
                try {
                    tm44.setHostDeps({
                        accounts: {
                            getAccountsSnapshot: () => ({ accounts: [] }),
                            getRawAccountById: (id) => ({ id, isolationMode: "legacy", isolationReady: true, partition: "persist:agy_acc_" + id }),
                            getAccountById: (id) => ({ id, isolationMode: "legacy", isolationReady: true, partition: "persist:agy_acc_" + id }),
                            repairAccountIsolation: async () => ({ ok: true }),
                            loadRawAccounts: () => [{ id: "default" }, { id: "a1" }, { id: "a2" }, { id: "a3" }],
                            loadAccounts: () => [],
                            updateRuntimeState() {},
                            emitAccountsChanged() {},
                            recordUsageEvent() {},
                        },
                        paths: { getUserDataDir: () => os.tmpdir(), isDefaultProfileIsolated: () => false, resolveAccountPaths: () => ({ userDataDir: os.tmpdir(), lsStateDir: os.tmpdir() }) },
                        constants: { URL_MAIN: "http://127.0.0.1:0", WINDOW_ORIGIN: "https://127.0.0.1", DEFAULT_TITLE: "Antigravity" },
                        windowState: { MIN_WINDOW_WIDTH: 800, MIN_WINDOW_HEIGHT: 600, resolveInitialWindowState: () => ({ width: 1200, height: 800 }), trackWindowState() {} },
                        utils: {
                            isMacOS: () => false, isWindows: () => true, getLocalHubWindows: () => [], getAllHubWebContents: () => [],
                            getHubCurtainColor: () => "#0a0b0f", buildHubCurtainDataUrl: () => "data:text/html,",
                            registerTabHostWindow() {}, registerWindowWebContents() {}, unregisterWindowWebContents() {}, registerAccountTabWebContents() {},
                            setActiveHubViewForWindow() {}, clearActiveHubViewForWindow() {}, setTabBarHeightForWindow() {}, setShowQuitConfirmation() {}, setHubSurfaceTransparent() {},
                            buildAppUrl: () => "https://127.0.0.1:55444/", createMenu: () => ({}),
                        },
                        authBootstrap: { mintBootstrapTokenForInstance: async () => "btok", withBootstrapTokenFragment: (u) => u, redactUrlTokens: (u) => u, buildBootstrapEntryUrl: (u) => u, buildAuthenticatedWindowUrl: (u) => u, buildLsRestartWindowUrl: (u) => u },
                        customScheme: { registerCustomSchemeHandlersForSession() {} },
                        externalUrl: { isSameOrigin: () => true, openExternalSafely: async () => {} },
                        debugConsole: { isDebugConsoleEnabled: () => false },
                        keybindings: { registerKeybindings() {} },
                        previewViewers: { registerPreviewViewer() {} },
                        wsl: { getActiveWslDistro: () => "" },
                        mainActuator: { startMainActuatorClient() {}, stopMainActuatorClient() {} },
                        wallpaperEngine: { readAppearanceConfig: () => ({}), ensureLocalServer() {}, getLocalServerPort: () => 12345, getLocalServerToken: () => "tok44", attachWallpaperCspToSession() {}, injectWallpaperUi() {}, broadcastSseEvent() {} },
                        languageServer: { setupLocalCertTrustForSession() {}, setActiveProfileServer() {}, clearActiveProfileServer() {}, ensureProfileServer: async () => ({ port: 55444, csrf: "c44" }), stopProfileServer: async () => ({ ok: true }) },
                        proxyForwarding: { resolveExternalProxy: async () => null },
                    });
                    await tm44.createMainTabWindow(null);
                    await tm44.openOrActivateAccount("a1");
                    await tm44.openOrActivateAccount("a2");
                    await tm44.openOrActivateAccount("a3");
                    // Initial switch to settled a3 -> a1
                    boundsSetCount44 = 0;
                    visExecTargets44.length = 0;
                    audioExecTargets44.length = 0;
                    tm44.activateTabView("a1");
                    assert.strictEqual(boundsSetCount44, 0, "Switching tabs with unchanged window size must perform 0 setBounds calls");
                    assert.strictEqual(visExecTargets44.length, 2, "Switching a3 -> a1 must notify ONLY a3 (false) and a1 (true), skipping already-hidden a2 and picker");
                    assert.strictEqual(audioExecTargets44.length, 2, "Audio capture owner IPC must fire only for previous owner (a3->false) and new owner (a1->true), skipping already-false a2 and picker");
                    // Subsequent switch a1 -> a2 skips already-hidden a3 and picker!
                    visExecTargets44.length = 0;
                    audioExecTargets44.length = 0;
                    tm44.activateTabView("a2");
                    assert.strictEqual(visExecTargets44.length, 2, "Switching a1 -> a2 must notify ONLY a2 (true) and a1 (false), skipping already-hidden a3 and picker");
                    assert.strictEqual(audioExecTargets44.length, 2, "Audio capture owner IPC on a1 -> a2 must notify ONLY a1 (false) and a2 (true)");
                } finally {
                    delete require.cache[tmPath44];
                    Module._load = prevTmLoad44;
                    try { bootstrap.registerService?.("tabManager", null); } catch {}
                }
            }

            // [45/45] Vault manifest, rule history, project JSON & ACL caching + invalidation in accountsStore.js
            {
                console.log("[45/45] Testing Vault manifest, rule history & project JSON/ACL caching in accountsStore...");
                const tmp45 = fs.mkdtempSync(path.join(os.tmpdir(), "agy-acc45-"));
                const gem45 = path.join(tmp45, "gemDefault");
                const projDir45 = path.join(tmp45, "proj45");
                fs.mkdirSync(path.join(gem45, "config", "projects"), { recursive: true });
                fs.mkdirSync(projDir45, { recursive: true });
                const projUri45 = "file:///" + projDir45.replace(/\\/g, "/");
                const projJsonPath45 = path.join(gem45, "config", "projects", "p45.json");
                fs.writeFileSync(projJsonPath45, JSON.stringify({ id: "p45", name: "Proj45", folderUri: projUri45 }), "utf8");

                const accPath45 = require.resolve(path.join(ROOT, "customization/agy/services/accountsStore.js"));
                const bootPath45 = require.resolve(path.join(ROOT, "customization/agy/core/bootstrap.js"));
                delete require.cache[accPath45];
                const prevLoad45 = Module._load;
                Module._load = function (req, parent, isMain) {
                    if (req === "electron") return { app: { getPath: () => tmp45, getVersion: () => "2.36.0", isPackaged: false } };
                    if (req === "./paths") {
                        return {
                            getSharedConfigDir: () => tmp45,
                            getActiveProfileName: () => "default",
                            getGeminiDirForProfile: () => gem45,
                            isDefaultProfileIsolated: () => false,
                        };
                    }
                    if (req === "../core/bootstrap") return require(bootPath45);
                    return prevLoad45.apply(this, arguments);
                };
                const origRead45 = fs.readFileSync;
                let manifestReads45 = 0;
                let historyReads45 = 0;
                let projJsonReads45 = 0;
                let aclChecks45 = 0;
                try {
                    const acc45 = require(accPath45);
                    acc45.setDeps({
                        paths: {
                            getSharedConfigDir: () => tmp45,
                            getActiveProfileName: () => "default",
                            getGeminiDirForProfile: () => gem45,
                            isDefaultProfileIsolated: () => false,
                        },
                        winIsolation: {
                            isIsolatedAccountProvisionedSync: () => true,
                            checkWorkspaceAccess: async () => { aclChecks45++; return { ok: true, hasAccess: true }; },
                            grantWorkspaceAccess: async () => ({ ok: true }),
                        },
                    });
                    acc45.saveAccounts([
                        { id: "default", displayName: "Main", email: "m@test.local", isolated: false, lastUsedAt: Date.now() },
                        { id: "acc_iso", displayName: "Iso", email: "i@test.local", isolated: true, isolationMode: "winuser", winUser: "AgyAcc_iso45", geminiDir: gem45, lastUsedAt: Date.now() },
                    ]);
                    acc45.saveVaultFile({ scope: "shared", relPath: "rules/GEMINI.md", content: "# Hello Rules" });
                    acc45.setVaultAutoApplyShared(true);

                    fs.readFileSync = function (p, ...rest) {
                        const s = String(p || "");
                        if (s.endsWith("agy_vault_manifest.json")) manifestReads45++;
                        if (s.endsWith("rules_history.json")) historyReads45++;
                        if (s.endsWith("p45.json")) projJsonReads45++;
                        return origRead45.call(this, p, ...rest);
                    };

                    // After writeVaultManifest & appendRuleHistorySnapshot, cache is already warm (0 reads)
                    acc45.readVaultManifest();
                    assert.strictEqual(manifestReads45, 0, "readVaultManifest() right after writeVaultManifest() must hit warm cache (0 reads)");
                    // External file update invalidates stat signature -> 1 cold read, then 2nd call hits cache (still 1 read)
                    const sharedDir45 = acc45.getVaultTree({ includeAllProfiles: false }).sharedDir;
                    const mfPath45 = path.join(sharedDir45, "agy_vault_manifest.json");
                    const mfJson45 = JSON.parse(origRead45.call(fs, mfPath45, "utf8"));
                    mfJson45.autoApplySharedOnNew = false;
                    fs.writeFileSync(mfPath45, JSON.stringify(mfJson45, null, 2), "utf8");
                    acc45.readVaultManifest();
                    acc45.readVaultManifest();
                    assert.strictEqual(manifestReads45, 1, "Repeated readVaultManifest() calls after external write must hit stat-signature cache (1 read)");

                    acc45.listRuleHistory({ scope: "shared", relPath: "rules/GEMINI.md" });
                    assert.strictEqual(historyReads45, 0, "listRuleHistory() right after saveVaultFile() must hit warm cache (0 reads)");
                    const histPath45 = acc45.getRulesHistoryFile();
                    const histRaw45 = origRead45.call(fs, histPath45, "utf8");
                    fs.writeFileSync(histPath45, histRaw45 + " ", "utf8");
                    acc45.listRuleHistory({ scope: "shared", relPath: "rules/GEMINI.md" });
                    acc45.listRuleHistory({ scope: "shared", relPath: "rules/GEMINI.md" });
                    assert.strictEqual(historyReads45, 1, "Repeated listRuleHistory() calls after external write must hit stat-signature cache (1 read)");

                    await acc45.scanAllProfilesProjects();
                    await acc45.scanAllProfilesProjects();
                    assert.strictEqual(projJsonReads45, 1, "Repeated scanAllProfilesProjects() calls must cache unchanged project.json reads");
                    assert.strictEqual(aclChecks45, 1, "Repeated scanAllProfilesProjects() calls within TTL must cache checkWorkspaceAccess ACL result");

                    // Invalidation on grantFolderAccessForAccount
                    await acc45.grantFolderAccessForAccount("acc_iso", projDir45);
                    await acc45.scanAllProfilesProjects();
                    assert.strictEqual(aclChecks45, 2, "grantFolderAccessForAccount must invalidate project ACL cache entry");
                } finally {
                    fs.readFileSync = origRead45;
                    Module._load = prevLoad45;
                    delete require.cache[accPath45];
                    fs.rmSync(tmp45, { recursive: true, force: true });
                }
            }
            {
                console.log("[46/46] Testing tabManager visibility post-inject sync, bootstrap boot visibility & focus proxy throttle...");
                const tmPath46 = path.join(ROOT, "customization/agy/services/tabManager.js");
                const tmSrc46 = fs.readFileSync(tmPath46, "utf8");
                assert(tmSrc46.includes("function isWebContentsVisible("), "tabManager.js must define isWebContentsVisible(wc)");
                assert(tmSrc46.includes("notifyTabVisibility(wc, isWebContentsVisible(wc), true)"), "tabManager.js handleInject must send final notifyTabVisibility AFTER injectWallpaperUi resolves");
                assert(!/onFocusSyncProxy[\s\S]*syncAllTabProxies\(\s*true\s*\)/.test(tmSrc46), "onFocusSyncProxy must NOT call syncAllTabProxies(true) with cache reset on every focus");
                const bsSrc46 = fs.readFileSync(path.join(ROOT, "customization/agy/core/bootstrap.js"), "utf8");
                const wpSrc46 = fs.readFileSync(path.join(ROOT, "customization/agy/plugins/wallpaperPlugin.js"), "utf8");
                const exSrc46 = fs.readFileSync(path.join(ROOT, "customization/agy/plugins/extrasPlugin.js"), "utf8");
                assert(bsSrc46.includes("isWebContentsVisible(hubContents)"), "bootstrap.js must query tabManager.isWebContentsVisible for initialTabVisible");
                assert(wpSrc46.includes("initialTabVisible: opts?.initialTabVisible !== false"), "wallpaperPlugin.js must include initialTabVisible in __AGY_WP_BOOT__");
                assert(exSrc46.includes("initialTabVisible: opts.initialTabVisible !== false"), "extrasPlugin.js must include initialTabVisible in __AGY_EXTRAS_BOOT__");
            }
            {
                console.log("[47/47] Testing winIsolation.js non-blocking stdin liveness (no SyncTextReader.ReadLineAsync deadlock)...");
                const wiSrc47 = fs.readFileSync(path.join(ROOT, "customization/agy/services/winIsolation.js"), "utf8");
                assert(!/^\s*[^#\r\n]*\[Console\]::In\.ReadLineAsync/m.test(wiSrc47), "winIsolation.js must NEVER call [Console]::In.ReadLineAsync() — it blocks synchronously on SyncTextReader in PS 5.1 and deadlocks LS port reporting for 60s");
                assert(wiSrc47.includes("[Console]::OpenStandardInput()"), "winIsolation.js runner must open raw standard input stream for truly async liveness checks");
                assert(wiSrc47.includes("$inStream.ReadAsync($inBuf, 0, $inBuf.Length)"), "winIsolation.js runner must poll stdin via Stream.ReadAsync");
                assert(wiSrc47.includes('if ($inPending.Contains("__AGY_STOP__"))'), "winIsolation.js runner must still honor __AGY_STOP__ control signal");
                assert(wiSrc47.includes("if ($bytesRead -le 0)"), "winIsolation.js runner must terminate child tree on stdin EOF");
            }
            {
                console.log("[48/48] Testing opaque WebContentsView, hidden curtainView, dynamic backgroundThrottling & delayed hidden VRAM view detach...");
                const tmPath48 = path.join(ROOT, "customization/agy/services/tabManager.js");
                const winReg48 = require(path.join(ROOT, "customization/agy/host/windowRegistry.js"));
                const prevLoad48 = Module._load;
                const views48 = [];
                let nextWcId48 = 9100;
                const origSetTimeout48 = global.setTimeout;
                const origClearTimeout48 = global.clearTimeout;
                const scheduled48 = [];
                let nextFakeTid48 = 1;

                class MockWcv48 {
                    constructor(opts) {
                        const myId = ++nextWcId48;
                        this.opts = opts || {};
                        this.visible = true;
                        this.bgColor = "";
                        this.bounds = null;
                        this.throttlingHistory = [];
                        this.webContents = {
                            id: myId,
                            _destroyed: false,
                            isDestroyed() { return this._destroyed; },
                            destroy() { this._destroyed = true; },
                            on() {}, once() {}, off() {},
                            setMaxListeners() {},
                            focus() {},
                            getURL: () => "https://127.0.0.1:55488/",
                            loadURL: async () => {},
                            send() {},
                            executeJavaScript: async () => {},
                            setWindowOpenHandler() {},
                            setBackgroundThrottling: (v) => { this.throttlingHistory.push(Boolean(v)); },
                            session: { setProxy: async () => {}, on() {}, webRequest: { onHeadersReceived() {}, onBeforeRequest() {} } },
                        };
                        views48.push(this);
                    }
                    setVisible(v) { this.visible = Boolean(v); }
                    setBounds(b) { this.bounds = b; }
                    setBackgroundColor(c) { this.bgColor = c; }
                }
                class MockBaseWin48 extends EventEmitter {
                    constructor() {
                        super();
                        const children = [];
                        const counters = { addCalls: 0, removeCalls: 0 };
                        this._childOps = counters;
                        this.contentView = {
                            children,
                            addChildView(v, idx) {
                                counters.addCalls += 1;
                                const existing = children.indexOf(v);
                                if (existing >= 0) children.splice(existing, 1);
                                if (typeof idx === "number" && idx >= 0 && idx <= children.length) children.splice(idx, 0, v);
                                else children.push(v);
                            },
                            removeChildView(v) {
                                counters.removeCalls += 1;
                                const i = children.indexOf(v);
                                if (i >= 0) children.splice(i, 1);
                            },
                            setBounds() {},
                        };
                    }
                    isDestroyed() { return false; }
                    isMinimized() { return false; }
                    isMaximized() { return false; }
                    isFullScreen() { return false; }
                    isVisible() { return true; }
                    isFocused() { return true; }
                    show() {} focus() {} close() {} destroy() {}
                    setTitle() {} setBackgroundColor() {} setTitleBarOverlay() {}
                    setMenuBarVisibility() {} setAutoHideMenuBar() {}
                    setMaximizable() {} setMinimizable() {}
                    getContentSize() { return [1920, 1080]; }
                    getContentBounds() { return { x: 0, y: 0, width: 1920, height: 1080 }; }
                    getBounds() { return { width: 1920, height: 1080 }; }
                    setBounds() {}
                }
                Module._load = function (request, parent, isMain) {
                    if (request === "electron") {
                        return {
                            BaseWindow: MockBaseWin48,
                            WebContentsView: MockWcv48,
                            app: { getName: () => "Antigravity", getPath: () => os.tmpdir(), getAppPath: () => ROOT, isPackaged: false, on() {}, whenReady: async () => {}, quit() {} },
                            ipcMain: { handle() {}, on() {}, removeHandler() {} },
                            nativeTheme: { shouldUseDarkColors: true, themeSource: "dark", on() {} },
                            screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1920, height: 1080 } }) },
                            Menu: { buildFromTemplate: () => ({}), setApplicationMenu() {} },
                            session: {
                                defaultSession: { setProxy: async () => {}, on() {}, webRequest: { onHeadersReceived() {}, onBeforeRequest() {} } },
                                fromPartition: () => ({ setProxy: async () => {}, on() {}, webRequest: { onHeadersReceived() {}, onBeforeRequest() {} } }),
                            },
                            globalShortcut: { register: () => true, unregister() {}, unregisterAll() {}, isRegistered: () => false },
                            desktopCapturer: null,
                        };
                    }
                    return prevLoad48.apply(this, arguments);
                };
                global.setTimeout = (fn, ms, ...args) => {
                    if (ms === 15000) {
                        const entry = { id: nextFakeTid48++, fn: () => fn(...args), ms, cleared: false };
                        scheduled48.push(entry);
                        return { _fake48: entry.id, unref() {} };
                    }
                    return origSetTimeout48(fn, ms, ...args);
                };
                global.clearTimeout = (handle) => {
                    if (handle && typeof handle === "object" && handle._fake48) {
                        const item = scheduled48.find((x) => x.id === handle._fake48);
                        if (item) item.cleared = true;
                        return;
                    }
                    return origClearTimeout48(handle);
                };
                delete require.cache[tmPath48];
                const tm48 = require(tmPath48);
                try {
                    let curThemeColor48 = "#0c0e14";
                    tm48.setHostDeps({
                        accounts: {
                            getAccountsSnapshot: () => ({ accounts: [] }),
                            getRawAccountById: (id) => ({ id, isolationMode: "legacy", isolationReady: true, partition: "persist:agy_acc_" + id }),
                            getAccountById: (id) => ({ id, isolationMode: "legacy", isolationReady: true, partition: "persist:agy_acc_" + id }),
                            repairAccountIsolation: async () => ({ ok: true }),
                            loadRawAccounts: () => [{ id: "default" }, { id: "a1" }, { id: "a2" }],
                            loadAccounts: () => [],
                            updateRuntimeState() {}, emitAccountsChanged() {}, recordUsageEvent() {},
                        },
                        paths: { getUserDataDir: () => os.tmpdir(), isDefaultProfileIsolated: () => false, resolveAccountPaths: () => ({ userDataDir: os.tmpdir(), lsStateDir: os.tmpdir() }) },
                        constants: { URL_MAIN: "http://127.0.0.1:0", WINDOW_ORIGIN: "https://127.0.0.1", DEFAULT_TITLE: "Antigravity" },
                        windowState: { MIN_WINDOW_WIDTH: 800, MIN_WINDOW_HEIGHT: 600, resolveInitialWindowState: () => ({ width: 1920, height: 1080 }), trackWindowState() {} },
                        utils: {
                            isMacOS: () => false, isWindows: () => true, getLocalHubWindows: () => [], getAllHubWebContents: () => [],
                            getHubCurtainColor: () => curThemeColor48, buildHubCurtainDataUrl: () => "data:text/html,",
                            registerTabHostWindow() {}, registerWindowWebContents() {}, unregisterWindowWebContents() {}, registerAccountTabWebContents() {},
                            setActiveHubViewForWindow() {}, clearActiveHubViewForWindow() {}, setTabBarHeightForWindow() {}, setShowQuitConfirmation() {},
                            setHubSurfaceTransparent() {}, isHubSurfaceTransparent: () => false,
                            buildAppUrl: () => "https://127.0.0.1:55488/", createMenu: () => ({}),
                        },
                        authBootstrap: { mintBootstrapTokenForInstance: async () => "btok48", withBootstrapTokenFragment: (u) => u, redactUrlTokens: (u) => u, buildBootstrapEntryUrl: (u) => u, buildAuthenticatedWindowUrl: (u) => u, buildLsRestartWindowUrl: (u) => u },
                        customScheme: { registerCustomSchemeHandlersForSession() {} },
                        externalUrl: { isSameOrigin: () => true, openExternalSafely: async () => {} },
                        debugConsole: { isDebugConsoleEnabled: () => false },
                        keybindings: { registerKeybindings() {} },
                        previewViewers: { registerPreviewViewer() {} },
                        wsl: { getActiveWslDistro: () => "" },
                        mainActuator: { startMainActuatorClient() {}, stopMainActuatorClient() {} },
                        wallpaperEngine: { readAppearanceConfig: () => ({ themeMode: curThemeColor48 === "#fafbfe" ? "light" : "dark" }), ensureLocalServer() {}, getLocalServerPort: () => 12345, getLocalServerToken: () => "tok48", attachWallpaperCspToSession() {}, injectWallpaperUi() {}, broadcastSseEvent() {} },
                        languageServer: { setupLocalCertTrustForSession() {}, setActiveProfileServer() {}, clearActiveProfileServer() {}, ensureProfileServer: async () => ({ port: 55488, csrf: "c48" }), stopProfileServer: async () => ({ ok: true }) },
                        proxyForwarding: { resolveExternalProxy: async () => null },
                    });

                    const win48 = await tm48.createMainTabWindow(null);
                    const curtain48 = views48[0];
                    const picker48 = views48[1];
                    assert.strictEqual(curtain48.visible, false, "Curtain view must be hidden when opaque Picker is active");

                    await tm48.openOrActivateAccount("a1", { activate: true });
                    await tm48.openOrActivateAccount("a2", { activate: false });
                    const tabA1 = views48.find((v) => v.webContents === tm48.getTabWebContents("a1"));
                    const tabA2 = views48.find((v) => v.webContents === tm48.getTabWebContents("a2"));
                    assert(tabA1 && tabA2, "Both a1 and a2 views must be created");
                    assert.strictEqual(tabA1.bgColor, "#0c0e14", "Account tab must initialize opaque curtainColor instead of transparent #00000000");
                    assert.strictEqual(tabA2.opts.webPreferences.backgroundThrottling, true, "Background-restored tab must start with backgroundThrottling: true");
                    assert(win48.contentView.children.includes(tabA2), "Cold background-restored tab a2 must attach once stably behind active view so later switches trigger 0 DWM SwapChain rebuilds");
                    assert.strictEqual(tabA2.visible, false, "Cold background-restored tab a2 (activate: false) must remain hidden (visible: false)");
                    assert.strictEqual(tabA1.throttlingHistory.slice(-1)[0], false, "Active tab must disable background throttling");
                    assert.strictEqual(picker48.throttlingHistory.slice(-1)[0], true, "Hidden picker must enable background throttling");
                    assert.strictEqual(curtain48.visible, false, "Curtain view must stay hidden when opaque account tab has no browser hole");

                    const addCallsAfterBoot = win48._childOps.addCalls;
                    const removeCallsAfterBoot = win48._childOps.removeCalls;

                    // Fire delayed timers -> zero removeChildView calls for live tabs/Picker (no DWM black frames on re-switch)
                    for (const item of scheduled48.slice()) {
                        if (!item.cleared) item.fn();
                    }
                    assert.strictEqual(win48._childOps.removeCalls, removeCallsAfterBoot, "Delayed maintenance timer must NEVER removeChildView on live background tabs or Picker");
                    assert(win48.contentView.children.includes(tabA1), "Active tab a1 must stay attached to contentView");
                    assert(win48.contentView.children.includes(tabA2), "Hidden tab a2 must remain attached in contentView with visible:false + backgroundThrottling:true");
                    assert(win48.contentView.children.includes(picker48), "Hidden Picker must remain attached in contentView with visible:false + backgroundThrottling:true");
                    assert.strictEqual(tabA2.visible, false, "Hidden tab a2 must stay visible:false after timer");
                    assert.strictEqual(picker48.visible, false, "Hidden Picker must stay visible:false after timer");

                    // Switching to background tab a2 or Picker raises via setVisible(true) + zero addChildView/removeChildView calls
                    await tm48.activateTabView("a2");
                    assert.strictEqual(win48._childOps.addCalls, addCallsAfterBoot, "Activating attached tab a2 must perform 0 addChildView calls");
                    assert.strictEqual(win48._childOps.removeCalls, removeCallsAfterBoot, "Activating attached tab a2 must perform 0 removeChildView calls");
                    assert.strictEqual(tabA2.visible, true, "Activated tab a2 must become visible");
                    assert.strictEqual(tabA2.throttlingHistory.slice(-1)[0], false, "Activated tab a2 must unthrottle");
                    assert.strictEqual(tabA1.throttlingHistory.slice(-1)[0], true, "Previously active tab a1 must enable throttling");

                    // Closing a closed tab still detaches and destroys it
                    await tm48.closeAccountTab("a1");
                    assert(!win48.contentView.children.includes(tabA1), "Closing account tab a1 must removeChildView from contentView");
                    assert.strictEqual(tabA1.webContents.isDestroyed(), true, "Closing account tab a1 must destroy its webContents");

                    // Theme chrome update propagates new opaque background color to account tabs
                    curThemeColor48 = "#fafbfe";
                    tm48.updateThemeChrome();
                    assert.strictEqual(tabA2.bgColor, "#fafbfe", "updateThemeChrome must sync opaque light background to account tabs");

                    // windowRegistry toggles curtain visibility when browser-hole transparency turns on/off
                    const hubViewMap48 = new WeakMap([[win48, tabA2]]);
                    const hubTransMap48 = new WeakMap([[win48, false]]);
                    const curtainMap48 = new WeakMap([[win48, curtain48]]);
                    winReg48.bindUtilsState({ hubCurtainViewByWindow: curtainMap48 });
                    winReg48.setHubSurfaceTransparentForWindow(win48, true, { hubViewByWindow: hubViewMap48, hubSurfaceTransparentByWindow: hubTransMap48, getHubCurtainColor: () => "#0c0e14" });
                    assert.strictEqual(curtain48.visible, true, "Enabling transparent browser hole must reveal curtainView");
                    assert.strictEqual(tabA2.bgColor, "#00000000", "Transparent browser hole must set active tab background to #00000000");
                    winReg48.setHubSurfaceTransparentForWindow(win48, false, { hubViewByWindow: hubViewMap48, hubSurfaceTransparentByWindow: hubTransMap48, getHubCurtainColor: () => "#0c0e14" });
                    assert.strictEqual(curtain48.visible, false, "Closing transparent browser hole must re-hide curtainView");
                    assert.strictEqual(tabA2.bgColor, "#0c0e14", "Closing browser hole must restore opaque tab background");
                    winReg48.bindUtilsState(null);
                } finally {
                    global.setTimeout = origSetTimeout48;
                    global.clearTimeout = origClearTimeout48;
                    delete require.cache[tmPath48];
                    Module._load = prevLoad48;
                    try { bootstrap.registerService?.("tabManager", null); } catch {}
                }
            }

            // === [49/49] Main-Process Cold-Start Ready Barrier (POST /ui/ready, show:false + deferred maximize, cold all_open agy-reveal & single-window paint gate) ===
            {
                console.log("[49/49] Testing POST /ui/ready auth binding, tabManager synchronized reveal/failsafe & windowRegistry single-window paint gate...");
                // 1) POST /ui/ready authentication & profile-binding contract in bootstrap.js
                const http49 = require("http");
                await bootstrap.ensureLocalServer();
                const port49 = bootstrap.getLocalServerPort();
                const shellTok49 = bootstrap.getShellServerToken();
                const tabTokA1 = bootstrap.getProfileServerToken("acc_a1");
                const uiReadyReceived49 = [];
                const unsub49 = bootstrap.on("ui-ready", (ev) => uiReadyReceived49.push(ev));
                const postUiReady = (token, bodyObj) => new Promise((resolve, reject) => {
                    const data = JSON.stringify(bodyObj);
                    const req = http49.request({
                        hostname: "127.0.0.1",
                        port: port49,
                        path: "/ui/ready",
                        method: "POST",
                        headers: {
                            "Content-Type": "application/json",
                            "Content-Length": Buffer.byteLength(data),
                            "X-Agy-Token": token,
                        },
                    }, (res) => {
                        let raw = "";
                        res.on("data", (c) => { raw += c; });
                        res.on("end", () => resolve({ status: res.statusCode, body: raw }));
                    });
                    req.on("error", reject);
                    req.write(data);
                    req.end();
                });
                try {
                    const rTabbarOk = await postUiReady(shellTok49, { view: "tabbar", reason: "boot" });
                    assert.strictEqual(rTabbarOk.status, 200, "Shell token must be allowed to signal tabbar ui-ready");
                    const rTabSpoof = await postUiReady(tabTokA1, { view: "picker", reason: "spoof" });
                    assert.strictEqual(rTabSpoof.status, 403, "Tab token must NOT be allowed to spoof shell view 'picker'");
                    const rTabOk = await postUiReady(tabTokA1, { view: "tab", profile: "acc_other", reason: "synced" });
                    assert.strictEqual(rTabOk.status, 200, "Tab token must succeed for view='tab'");
                    const lastEv = uiReadyReceived49[uiReadyReceived49.length - 1];
                    assert.strictEqual(lastEv.view, "tab");
                    assert.strictEqual(lastEv.profile, "acc_a1", "Tab token /ui/ready must bind profile strictly to authenticated tab profile, ignoring spoofed body.profile");
                } finally {
                    unsub49();
                }

                // 2) tabManager.js: BaseWindow({ show: false }), deferred maximize(), synchronized reveal on tabbar+picker ui-ready, failsafe fallback & cold all_open agy-reveal
                const tmPath49 = path.join(ROOT, "customization/agy/services/tabManager.js");
                const winReg49 = require(path.join(ROOT, "customization/agy/host/windowRegistry.js"));
                const prevLoad49 = Module._load;
                const origSetTimeout49 = global.setTimeout;
                const origClearTimeout49 = global.clearTimeout;
                const scheduled49 = [];
                let tid49 = 1;
                const runTabManagerRevealCase = async ({ emitReady }) => {
                    scheduled49.length = 0;
                    let winCtorOpts49 = null;
                    let showCalls49 = 0;
                    let maxCalls49 = 0;
                    const views49 = [];
                    class FakeWcv49 {
                        constructor(opts = {}) {
                            this.opts = opts;
                            this.visible = true;
                            this.execLog = [];
                            const listeners = new Map();
                            this.webContents = {
                                isDestroyed: () => false,
                                loadURL: async () => {},
                                setBackgroundThrottling() {},
                                setZoomFactor() {},
                                setWindowOpenHandler() {},
                                executeJavaScript: (code) => { this.execLog.push(String(code || "")); return Promise.resolve(); },
                                on: (ev, fn) => { if (!listeners.has(ev)) listeners.set(ev, []); listeners.get(ev).push(fn); },
                                once: (ev, fn) => { if (!listeners.has(ev)) listeners.set(ev, []); listeners.get(ev).push(fn); },
                                emit: (ev, ...args) => { for (const fn of (listeners.get(ev) || []).slice()) fn(...args); },
                                session: { setProxy: async () => {}, on() {}, webRequest: { onHeadersReceived() {}, onBeforeRequest() {} } },
                            };
                            views49.push(this);
                        }
                        setBackgroundColor() {}
                        setVisible(v) { this.visible = Boolean(v); }
                        setBounds() {}
                    }
                    class FakeBaseWindow49 {
                        constructor(opts = {}) {
                            winCtorOpts49 = opts;
                            this._evs = new Map();
                            this.contentView = {
                                children: [],
                                addChildView: (v) => { if (!this.contentView.children.includes(v)) this.contentView.children.push(v); },
                                removeChildView: (v) => { this.contentView.children = this.contentView.children.filter((x) => x !== v); },
                                setBounds() {},
                            };
                        }
                        on(ev, fn) { if (!this._evs.has(ev)) this._evs.set(ev, []); this._evs.get(ev).push(fn); }
                        once(ev, fn) { this.on(ev, fn); }
                        emit(ev, ...args) { for (const fn of (this._evs.get(ev) || []).slice()) fn(...args); }
                        isDestroyed() { return false; }
                        isVisible() { return showCalls49 > 0; }
                        isMaximized() { return maxCalls49 > 0; }
                        isFullScreen() { return false; }
                        isMinimized() { return false; }
                        isFocused() { return true; }
                        show() { showCalls49++; }
                        maximize() { maxCalls49++; }
                        focus() {}
                        close() {}
                        destroy() {}
                        setTitle() {}
                        setBackgroundColor() {}
                        setTitleBarOverlay() {}
                        setMenuBarVisibility() {}
                        setAutoHideMenuBar() {}
                        setMaximizable() {}
                        setMinimizable() {}
                        getContentSize() { return [1280, 800]; }
                        getContentBounds() { return { x: 0, y: 0, width: 1280, height: 800 }; }
                        getBounds() { return { x: 0, y: 0, width: 1280, height: 800 }; }
                        setBounds() {}
                        getTitle() { return "Antigravity"; }
                    }
                    global.setTimeout = (fn, ms) => {
                        const item = { id: tid49++, fn, ms: Number(ms) || 0, cleared: false };
                        scheduled49.push(item);
                        return item.id;
                    };
                    global.clearTimeout = (id) => { for (const item of scheduled49) if (item.id === id) item.cleared = true; };
                    Module._load = function (request) {
                        if (request === "electron") {
                            return {
                                app: { getName: () => "Antigravity", getPath: () => os.tmpdir(), getAppPath: () => ROOT, isPackaged: false, on() {}, whenReady: async () => {}, quit() {} },
                                BaseWindow: FakeBaseWindow49,
                                WebContentsView: FakeWcv49,
                                ipcMain: { handle() {}, on() {}, removeHandler() {} },
                                nativeTheme: { shouldUseDarkColors: true, themeSource: "dark", on() {} },
                                screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1280, height: 800 } }) },
                                Menu: { buildFromTemplate: () => ({}), setApplicationMenu() {} },
                                session: {
                                    defaultSession: { setProxy: async () => {}, on() {}, webRequest: { onHeadersReceived() {}, onBeforeRequest() {} } },
                                    fromPartition: () => ({ setProxy: async () => {}, on() {}, webRequest: { onHeadersReceived() {}, onBeforeRequest() {} } }),
                                },
                                shell: { openExternal() {} },
                                globalShortcut: { register: () => true, unregister() {}, unregisterAll() {}, isRegistered: () => false },
                                nativeImage: { createFromPath: () => ({ isEmpty: () => true }) },
                            };
                        }
                        return prevLoad49.apply(this, arguments);
                    };
                    delete require.cache[tmPath49];
                    const tm49 = require(tmPath49);
                    try {
                        tm49.setHostDeps({
                            accounts: {
                                getAccountsSnapshot: () => ({ accounts: [] }),
                                getRawAccountById: (id) => ({ id, isolationMode: "legacy", isolationReady: true, partition: "persist:agy_acc_" + id }),
                                getAccountById: (id) => ({ id, isolationMode: "legacy", isolationReady: true, partition: "persist:agy_acc_" + id }),
                                repairAccountIsolation: async () => ({ ok: true }),
                                loadRawAccounts: () => [{ id: "default" }, { id: "a1" }, { id: "a2" }],
                                loadAccounts: () => [],
                                updateRuntimeState() {}, emitAccountsChanged() {}, recordUsageEvent() {},
                            },
                            paths: { getUserDataDir: () => os.tmpdir(), isDefaultProfileIsolated: () => false, resolveAccountPaths: () => ({ userDataDir: os.tmpdir(), lsStateDir: os.tmpdir() }) },
                            constants: { URL_MAIN: "http://127.0.0.1:0", WINDOW_ORIGIN: "https://127.0.0.1", DEFAULT_TITLE: "Antigravity" },
                            windowState: { MIN_WINDOW_WIDTH: 800, MIN_WINDOW_HEIGHT: 600, resolveInitialWindowState: () => ({ width: 1280, height: 800, isMaximized: true }), trackWindowState() {} },
                            utils: {
                                isMacOS: () => false, isWindows: () => true, getLocalHubWindows: () => [], getAllHubWebContents: () => [],
                                getHubCurtainColor: () => "#0c0e14", buildHubCurtainDataUrl: () => "data:text/html,",
                                registerTabHostWindow() {}, registerWindowWebContents() {}, unregisterWindowWebContents() {}, registerAccountTabWebContents() {},
                                setActiveHubViewForWindow() {}, clearActiveHubViewForWindow() {}, setTabBarHeightForWindow() {}, setShowQuitConfirmation() {},
                                setHubSurfaceTransparent() {}, isHubSurfaceTransparent: () => false,
                                buildAppUrl: () => "https://127.0.0.1:55499/", createMenu: () => ({}),
                            },
                            authBootstrap: { mintBootstrapTokenForInstance: async () => "btok49", withBootstrapTokenFragment: (u) => u, redactUrlTokens: (u) => u, buildBootstrapEntryUrl: (u) => u, buildAuthenticatedWindowUrl: (u) => u, buildLsRestartWindowUrl: (u) => u },
                            customScheme: { registerCustomSchemeHandlersForSession() {} },
                            externalUrl: { isSameOrigin: () => true, openExternalSafely: async () => {} },
                            debugConsole: { isDebugConsoleEnabled: () => false },
                            keybindings: { registerKeybindings() {} },
                            previewViewers: { registerPreviewViewer() {} },
                            wsl: { getActiveWslDistro: () => "" },
                            mainActuator: { startMainActuatorClient() {}, stopMainActuatorClient() {} },
                            wallpaperEngine: {
                                readAppearanceConfig: () => ({ themeMode: "dark", showTopTabBar: true, uiScalePct: 100 }),
                                ensureLocalServer() {},
                                getLocalServerPort: () => port49,
                                getLocalServerToken: () => tabTokA1,
                                getShellServerToken: () => shellTok49,
                                attachWallpaperCspToSession() {},
                                injectWallpaperUi() {},
                                broadcastSseEvent() {},
                            },
                            languageServer: { setupLocalCertTrustForSession() {}, setActiveProfileServer() {}, clearActiveProfileServer() {}, ensureProfileServer: async () => ({ port: 55499, csrf: "c49" }), stopProfileServer: async () => ({ ok: true }) },
                            proxyForwarding: { resolveExternalProxy: async () => null },
                        });
                        const w = await tm49.createMainTabWindow(null, emitReady ? {} : { initialAccountId: "a1", initialOpenIds: ["a1", "a2"] });
                        assert.strictEqual(winCtorOpts49.show, false, "Main BaseWindow must be constructed with show: false to avoid raw frame flash");
                        assert.strictEqual(showCalls49, 0, "Main BaseWindow must remain hidden before shell views signal ui-ready");
                        assert.strictEqual(maxCalls49, 0, "maximize() must be deferred until revealMainWindow() so Win32 does not unhide the window prematurely");
                        assert.strictEqual(tm49.isMainWindowRevealed(), false);
                        if (!emitReady) {
                            assert.deepStrictEqual(tm49.getDisplayTabOrder(), ["a1", "a2"], "createMainTabWindow must pre-seed initialOpenIds BEFORE loading tabbar.html so frame 0 renders exact tabs without placeholder flash");
                            assert.strictEqual(tm49.getViewMode(), "tab");
                            assert.strictEqual(tm49.getActiveAccountId(), "a1");
                        }

                        if (emitReady) {
                            bootstrap.emit("ui-ready", { view: "tabbar", reason: "boot" });
                            assert.strictEqual(showCalls49, 0, "TabBar alone must wait for Picker ui-ready before showing window");
                            bootstrap.emit("ui-ready", { view: "picker", reason: "boot" });
                            assert.strictEqual(showCalls49, 1, "Window must show once both TabBar and Picker report ui-ready");
                            assert.strictEqual(maxCalls49, 1, "Deferred maximize() must execute synchronously with revealMainWindow()");
                            assert.strictEqual(tm49.isMainWindowRevealed(), true);
                            const pickerView49 = views49[1];
                            assert(
                                pickerView49.execLog.some((c) => c.includes("agy-reveal")),
                                "Revealing Picker must dispatch agy-reveal choreography event"
                            );

                            // Cold all_open tab opened in background (activate: false), then clicked for the first time
                            await tm49.openOrActivateAccount("a2", { activate: false });
                            const tabA2View = views49.find((v) => v.webContents === tm49.getTabWebContents("a2"));
                            assert(tabA2View, "Background cold tab a2 view must exist");
                            assert(!tabA2View.execLog.some((c) => c.includes("agy-reveal")), "Background cold tab must not fire agy-reveal before first activation");
                            tm49.activateTabView("a2");
                            assert(
                                tabA2View.execLog.some((c) => c.includes("agy-reveal") && c.includes('"firstReveal":true') && c.includes('"cold":true')),
                                "First activation of cold all_open background tab must dispatch agy-reveal with cold:true & firstReveal:true"
                            );
                        } else {
                            // Failsafe fallback when neither ready-to-show nor ui-ready fires
                            const fb = scheduled49.find((t) => !t.cleared && t.ms === 1400);
                            assert(fb, "Main window must arm 1400ms hard reveal failsafe timer");
                            fb.fn();
                            assert.strictEqual(showCalls49, 1, "Failsafe timeout must reveal main window even if views stall");
                            assert.strictEqual(maxCalls49, 1, "Failsafe reveal must still apply deferred maximize()");
                        }
                        w.emit("closed");
                    } finally {
                        global.setTimeout = origSetTimeout49;
                        global.clearTimeout = origClearTimeout49;
                        delete require.cache[tmPath49];
                        Module._load = prevLoad49;
                        try { bootstrap.registerService?.("tabManager", null); } catch {}
                    }
                };
                await runTabManagerRevealCase({ emitReady: true });
                await runTabManagerRevealCase({ emitReady: false });

                // 3) windowRegistry.js: single-window paint gate hides hubView during load and reveals on ui-ready
                const singleVisLog49 = [];
                const singleExecLog49 = [];
                const singleWcListeners49 = new Map();
                const singleWinListeners49 = new Map();
                let injectCount49 = 0;
                const fakeSingleWin49 = {
                    isDestroyed: () => false,
                    on: (ev, fn) => { if (!singleWinListeners49.has(ev)) singleWinListeners49.set(ev, []); singleWinListeners49.get(ev).push(fn); },
                    emit: (ev, ...args) => { for (const fn of (singleWinListeners49.get(ev) || []).slice()) fn(...args); },
                };
                const fakeSingleHubView49 = {
                    setVisible: (v) => singleVisLog49.push(Boolean(v)),
                    webContents: {
                        isDestroyed: () => false,
                        on: (ev, fn) => { if (!singleWcListeners49.has(ev)) singleWcListeners49.set(ev, []); singleWcListeners49.get(ev).push(fn); },
                        emit: (ev, ...args) => { for (const fn of (singleWcListeners49.get(ev) || []).slice()) fn(...args); },
                        executeJavaScript: (code) => { singleExecLog49.push(String(code || "")); return Promise.resolve(); },
                    },
                };
                const origGetInj49 = bootstrap.getRegisteredInjectors;
                const origInjHub49 = bootstrap.injectRendererIntoHub;
                bootstrap.getRegisteredInjectors = () => [{ priority: 10, inject: () => {} }];
                bootstrap.injectRendererIntoHub = async () => { injectCount49++; };
                winReg49.bindUtilsState({ hubViewByWindow: new WeakMap([[fakeSingleWin49, fakeSingleHubView49]]) });
                try {
                    winReg49.attachSingleWindowInjector(fakeSingleWin49, fakeSingleHubView49.webContents);
                    assert.strictEqual(singleVisLog49[0], false, "Single-window paint gate must hide hubView initially before inject + ui-ready");
                    fakeSingleHubView49.webContents.emit("dom-ready");
                    await new Promise((r) => setTimeout(r, 15));
                    assert.strictEqual(injectCount49, 1, "Single-window dom-ready must run renderer injectors");
                    bootstrap.emit("ui-ready", { view: "tab", profile: "default", reason: "synced" });
                    assert.strictEqual(singleVisLog49[singleVisLog49.length - 1], true, "Single-window hubView must become visible as soon as ui-ready arrives");
                    assert(singleExecLog49.some((c) => c.includes("agy-reveal")), "Single-window reveal must dispatch agy-reveal");
                    fakeSingleWin49.emit("closed");
                } finally {
                    winReg49.bindUtilsState(null);
                    bootstrap.getRegisteredInjectors = origGetInj49;
                    bootstrap.injectRendererIntoHub = origInjHub49;
                }
            }
        }

        // [50/50] Active-tab-first sequential restoreAccountTabs (zero boot thundering herd) & immediate wallpaper visibility + deferred agy-reveal
        {
            console.log("[50/50] Testing active-tab-first sequential restoreAccountTabs & zero-black-screen wallpaper show before ui-ready...");
            const tmSrc50 = fs.readFileSync(path.join(ROOT, "customization/agy/services/tabManager.js"), "utf8");
            assert(
                tmSrc50.includes("const [primaryId, ...bgIds] = orderedLaunch;") &&
                tmSrc50.includes("await launchOne(primaryId, true);"),
                "restoreAccountTabs must launch active foreground tab FIRST and hydrate background tabs sequentially"
            );
            assert(
                tmSrc50.includes("const canDispatchRevealNow = Boolean(tab.uiReady || tab.bgRestore);") &&
                !tmSrc50.includes("const waitUiReady = () => {"),
                "tabManager must reveal seamless wallpaper tab immediately after injectAll() without holding a 900ms black screen, then dispatch agy-reveal when ui-ready arrives"
            );

            // Real behavioral verification of sequential active-tab-first launch order in restoreAccountTabs
            const launchEvents50 = [];
            const tmPath50 = require.resolve(path.join(ROOT, "customization/agy/services/tabManager.js"));
            delete require.cache[tmPath50];
            const prevLoad50 = Module._load;
            let nextWcId50 = 9500;
            const makeMockWc50 = () => {
                const listeners = new Map();
                return {
                    id: nextWcId50++,
                    isDestroyed: () => false,
                    getURL: () => "https://127.0.0.1:55500/",
                    setWindowOpenHandler() {},
                    setBackgroundThrottling() {},
                    executeJavaScript: () => Promise.resolve(),
                    focus() {},
                    close() {},
                    session: {
                        setPermissionRequestHandler() {},
                        setPermissionCheckHandler() {},
                        setCertificateVerifyProc() {},
                        setProxy: () => Promise.resolve(),
                        webRequest: { onHeadersReceived() {} },
                    },
                    on(ev, fn) { if (!listeners.has(ev)) listeners.set(ev, []); listeners.get(ev).push(fn); },
                    once(ev, fn) {
                        const w = (...a) => {
                            const arr = listeners.get(ev) || [];
                            const idx = arr.indexOf(w);
                            if (idx >= 0) arr.splice(idx, 1);
                            fn(...a);
                        };
                        this.on(ev, w);
                    },
                    removeListener() {},
                    emit(ev, ...a) { for (const fn of (listeners.get(ev) || []).slice()) fn(...a); },
                    async loadURL() {
                        this.emit("dom-ready");
                        this.emit("did-finish-load");
                    },
                };
            };
            class MockWcv50 {
                constructor() { this.webContents = makeMockWc50(); this._vis = true; }
                setBackgroundColor() {}
                setBounds() {}
                setVisible(v) { this._vis = Boolean(v); }
            }
            class MockBaseWin50 {
                constructor() {
                    this._destroyed = false;
                    this._listeners = new Map();
                    this.contentView = { _children: [], addChildView(v) { this._children.push(v); }, removeChildView() {} };
                }
                isDestroyed() { return this._destroyed; }
                isFocused() { return true; }
                isMaximized() { return false; }
                isFullScreen() { return false; }
                getContentBounds() { return { width: 1280, height: 800 }; }
                setTitle() {}
                setTitleBarOverlay() {}
                show() {}
                once(ev, fn) { if (!this._listeners.has(ev)) this._listeners.set(ev, []); this._listeners.get(ev).push(fn); }
                on(ev, fn) { this.once(ev, fn); }
                removeListener() {}
            }
                Module._load = function (request, parent, isMain) {
                if (request === "electron") {
                    return {
                        BaseWindow: MockBaseWin50,
                        WebContentsView: MockWcv50,
                        session: {
                            defaultSession: { setCertificateVerifyProc() {}, setProxy: () => Promise.resolve(), on() {}, webRequest: { onHeadersReceived() {}, onBeforeRequest() {} } },
                            fromPartition: () => ({ setCertificateVerifyProc() {}, setProxy: () => Promise.resolve(), on() {}, webRequest: { onHeadersReceived() {}, onBeforeRequest() {} } }),
                        },
                        nativeTheme: { shouldUseDarkColors: true },
                        screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1920, height: 1080 } }) },
                        Menu: { getApplicationMenu: () => null, buildFromTemplate: () => ({}), setApplicationMenu() {} },
                        shell: { openExternal() {} },
                        globalShortcut: { register: () => true, unregister() {}, unregisterAll() {}, isRegistered: () => false },
                        nativeImage: { createFromPath: () => ({ isEmpty: () => true }) },
                        app: { getName: () => "Antigravity" },
                    };
                }
                return prevLoad50.apply(this, arguments);
            };
            try {
                const tm50 = require(tmPath50);
                const accMap50 = new Map([
                    ["acc1", { id: "acc1", displayName: "One", isolationReady: true, isolationMode: "legacy", partition: "persist:agy_acc_acc1" }],
                    ["acc2", { id: "acc2", displayName: "Two", isolationReady: true, isolationMode: "legacy", partition: "persist:agy_acc_acc2" }],
                    ["acc3", { id: "acc3", displayName: "Three", isolationReady: true, isolationMode: "legacy", partition: "persist:agy_acc_acc3" }],
                ]);
                tm50.setHostDeps({
                    accounts: {
                        getAccountsSnapshot: () => ({ accounts: [...accMap50.values()] }),
                        getRawAccountById: (id) => accMap50.get(id) || null,
                        getAccountById: (id) => accMap50.get(id) || null,
                        repairAccountIsolation: async () => ({ ok: true }),
                        loadRawAccounts: () => [...accMap50.values()],
                        loadAccounts: () => [...accMap50.values()],
                        updateRuntimeState() {},
                        emitAccountsChanged() {},
                        saveTabSessionState() {},
                        recordUsageEvent() {},
                    },
                    paths: { getUserDataDir: () => os.tmpdir(), isDefaultProfileIsolated: () => false, resolveAccountPaths: () => ({ userDataDir: os.tmpdir(), lsStateDir: os.tmpdir() }) },
                    constants: { URL_MAIN: "http://127.0.0.1:0", WINDOW_ORIGIN: "https://127.0.0.1", DEFAULT_TITLE: "Antigravity" },
                    windowState: { MIN_WINDOW_WIDTH: 800, MIN_WINDOW_HEIGHT: 600, resolveInitialWindowState: () => ({ width: 1280, height: 800, isMaximized: false, isFullScreen: false }), trackWindowState() {} },
                    utils: {
                        isMacOS: () => false, isWindows: () => true, getLocalHubWindows: () => [], getAllHubWebContents: () => [],
                        getHubCurtainColor: () => "#0c0e14", buildHubCurtainDataUrl: () => "data:text/html,",
                        registerTabHostWindow() {}, registerWindowWebContents() {}, unregisterWindowWebContents() {}, registerAccountTabWebContents() {},
                        setActiveHubViewForWindow() {}, clearActiveHubViewForWindow() {}, setTabBarHeightForWindow() {}, setShowQuitConfirmation() {},
                        setHubSurfaceTransparent() {}, isHubSurfaceTransparent: () => false,
                        buildAppUrl: () => "https://127.0.0.1:55500/", createMenu: () => ({}),
                    },
                    authBootstrap: {
                        mintBootstrapTokenForInstance: async () => "btok",
                        withBootstrapTokenFragment: (u) => u,
                        redactUrlTokens: (u) => u,
                        buildBootstrapEntryUrl: (u) => u,
                        buildAuthenticatedWindowUrl: (u) => u,
                        buildLsRestartWindowUrl: (u) => u,
                    },
                    customScheme: { registerCustomSchemeHandlersForSession() {} },
                    externalUrl: { isSameOrigin: () => true, openExternalSafely: async () => {} },
                    debugConsole: { isDebugConsoleEnabled: () => false },
                    keybindings: { registerKeybindings() {} },
                    previewViewers: { registerPreviewViewer() {} },
                    wsl: { getActiveWslDistro: () => "" },
                    mainActuator: { startMainActuatorClient() {}, stopMainActuatorClient() {} },
                    wallpaperEngine: {
                        readAppearanceConfig: () => ({ themeMode: "dark", showTopTabBar: true, uiScalePct: 100 }),
                        ensureLocalServer() {},
                        getLocalServerPort: () => 55500,
                        getLocalServerToken: () => "tok50",
                        getShellServerToken: () => "stok50",
                        attachWallpaperCspToSession() {},
                        injectWallpaperUi: () => Promise.resolve(),
                        invalidateInjectedCssForWebContents() {},
                    },
                    languageServer: {
                        setupLocalCertTrustForSession() {},
                        clearActiveProfileServer() {},
                        stopProfileServer: async () => ({ ok: true }),
                        ensureProfileServer: async (id) => {
                            launchEvents50.push("start:" + id);
                            await new Promise((r) => setTimeout(r, id === "acc1" ? 25 : 5));
                            launchEvents50.push("done:" + id);
                            return { port: 55500, csrf: "csrf_" + id };
                        },
                        setActiveProfileServer() {},
                        mintBootstrapTokenForInstance: async () => "btok",
                    },
                    proxyForwarding: { resolveExternalProxy: async () => null },
                    wcvRegistry: { entries: new Map() },
                });
                await tm50.createMainTabWindow(null, { initialAccountId: "acc1", initialOpenIds: ["acc2", "acc1", "acc3"], show: true });
                const res50 = await tm50.restoreAccountTabs(["acc2", "acc1", "acc3"], { activeId: "acc1" });
                assert.strictEqual(res50.ok, true);
                assert.deepStrictEqual(tm50.getOpenAccountIds(), ["acc2", "acc1", "acc3"], "Tab order must remain preserved");
                assert.strictEqual(tm50.getActiveAccountId(), "acc1", "Active tab must remain acc1");
                assert(
                    launchEvents50.indexOf("done:acc1") < launchEvents50.indexOf("start:acc2") &&
                    launchEvents50.indexOf("done:acc2") < launchEvents50.indexOf("start:acc3"),
                    `Primary tab acc1 must finish launching before background tabs start (got ${launchEvents50.join(",")})`
                );
                await tm50.closeAllViewsForQuit();
            } finally {
                Module._load = prevLoad50;
                delete require.cache[tmPath50];
            }
        }

        // [51/51] Pure-CSS /shell/splash cold start, lazy Picker load, parallel proxy+LS boot, FX Continuity Bus, cross-tab zoom sync & single host-focus broadcast
        {
            console.log("[51/51] Testing /shell/splash immediate reveal, lazy Picker, parallel proxy+LS, FX Continuity Bus, zoom sync & unified curtain...");
            const bootstrap51 = require(path.join(ROOT, "customization/agy/core/bootstrap.js"));
            const tmPath51 = require.resolve(path.join(ROOT, "customization/agy/services/tabManager.js"));
            delete require.cache[tmPath51];
            const prevLoad51 = Module._load;
            let nextWcId51 = 9800;
            let showCalls51 = 0;
            let regHostOpts51 = null;
            let cursorPt51 = { x: 960, y: 230 }; // relative to contentBounds (0,0,1280,800) with barH=40 => bodyH=760
            const views51 = [];
            const makeMockWc51 = () => {
                const listeners = new Map();
                let zoomFactor = 1.0;
                const wc = {
                    id: nextWcId51++,
                    _loadedUrls: [],
                    _execLog: [],
                    isDestroyed: () => false,
                    getURL: () => wc._loadedUrls[wc._loadedUrls.length - 1] || "",
                    setWindowOpenHandler() {},
                    setBackgroundThrottling() {},
                    setZoomFactor(z) { zoomFactor = Number(z); },
                    getZoomFactor: () => zoomFactor,
                    setZoomLevel(l) { zoomFactor = Math.pow(1.2, Number(l)); },
                    getZoomLevel: () => Math.log(zoomFactor) / Math.log(1.2),
                    executeJavaScript: (code) => { wc._execLog.push(String(code || "")); return Promise.resolve(true); },
                    focus() {},
                    close() {},
                    destroy() {},
                    session: {
                        setPermissionRequestHandler() {},
                        setPermissionCheckHandler() {},
                        setCertificateVerifyProc() {},
                        setProxy: () => Promise.resolve(),
                        webRequest: { onHeadersReceived() {} },
                    },
                    on(ev, fn) { if (!listeners.has(ev)) listeners.set(ev, []); listeners.get(ev).push(fn); },
                    once(ev, fn) {
                        const w = (...a) => {
                            const arr = listeners.get(ev) || [];
                            const idx = arr.indexOf(w);
                            if (idx >= 0) arr.splice(idx, 1);
                            fn(...a);
                        };
                        this.on(ev, w);
                    },
                    off(ev, fn) {
                        const arr = listeners.get(ev) || [];
                        const idx = arr.indexOf(fn);
                        if (idx >= 0) arr.splice(idx, 1);
                    },
                    removeListener(ev, fn) { this.off(ev, fn); },
                    emit(ev, ...a) { for (const fn of (listeners.get(ev) || []).slice()) fn(...a); },
                    async loadURL(u) {
                        wc._loadedUrls.push(String(u || ""));
                        this.emit("dom-ready");
                        this.emit("did-finish-load");
                    },
                };
                return wc;
            };
            class MockWcv51 {
                constructor(opts) {
                    this.opts = opts;
                    this.webContents = makeMockWc51();
                    this._vis = true;
                    this._bounds = null;
                    views51.push(this);
                }
                setBackgroundColor() {}
                setBounds(b) { this._bounds = b; }
                setVisible(v) { this._vis = Boolean(v); }
            }
            class MockBaseWin51 {
                constructor() {
                    this._destroyed = false;
                    this._listeners = new Map();
                    this.contentView = {
                        children: [],
                        addChildView(v) { if (!this.children.includes(v)) this.children.push(v); },
                        removeChildView(v) { const i = this.children.indexOf(v); if (i >= 0) this.children.splice(i, 1); },
                        on() {}, off() {},
                    };
                }
                isDestroyed() { return this._destroyed; }
                isFocused() { return true; }
                isMaximized() { return false; }
                isFullScreen() { return false; }
                isMinimized() { return false; }
                getContentSize() { return [1280, 800]; }
                getContentBounds() { return { x: 0, y: 0, width: 1280, height: 800 }; }
                setTitle() {}
                setTitleBarOverlay() {}
                setBackgroundColor() {}
                show() { showCalls51++; }
                focus() {}
                on(ev, fn) { if (!this._listeners.has(ev)) this._listeners.set(ev, []); this._listeners.get(ev).push(fn); }
                once(ev, fn) { this.on(ev, fn); }
                off() {}
                removeListener() {}
            }
            Module._load = function (request) {
                if (request === "electron") {
                    return {
                        BaseWindow: MockBaseWin51,
                        WebContentsView: MockWcv51,
                        session: {
                            defaultSession: { setCertificateVerifyProc() {}, setProxy: () => Promise.resolve(), on() {}, webRequest: { onHeadersReceived() {}, onBeforeRequest() {} } },
                            fromPartition: () => ({ setCertificateVerifyProc() {}, setProxy: () => Promise.resolve(), on() {}, webRequest: { onHeadersReceived() {}, onBeforeRequest() {} } }),
                        },
                        nativeTheme: { shouldUseDarkColors: true },
                        screen: {
                            getPrimaryDisplay: () => ({ workAreaSize: { width: 1920, height: 1080 } }),
                            getCursorScreenPoint: () => ({ ...cursorPt51 }),
                        },
                        Menu: { getApplicationMenu: () => null, buildFromTemplate: () => ({}), setApplicationMenu() {} },
                        shell: { openExternal() {} },
                        globalShortcut: { register: () => true, unregister() {}, unregisterAll() {}, isRegistered: () => false },
                        nativeImage: { createFromPath: () => ({ isEmpty: () => true }) },
                        app: { getName: () => "Antigravity" },
                    };
                }
                return prevLoad51.apply(this, arguments);
            };
            try {
                const tm51 = require(tmPath51);
                const accMap51 = new Map([
                    ["a1", { id: "a1", displayName: "One", isolationReady: true, isolationMode: "legacy", isolated: true, partition: "persist:agy_a1" }],
                    ["a2", { id: "a2", displayName: "Two", isolationReady: true, isolationMode: "legacy", isolated: true, partition: "persist:agy_a2" }],
                ]);
                const overlapLog51 = [];
                tm51.setHostDeps({
                    accounts: {
                        getAccountsSnapshot: () => ({ accounts: [...accMap51.values()] }),
                        getRawAccountById: (id) => accMap51.get(id) || null,
                        getAccountById: (id) => accMap51.get(id) || null,
                        repairAccountIsolation: async () => ({ ok: true }),
                        loadRawAccounts: () => [...accMap51.values()],
                        loadAccounts: () => [...accMap51.values()],
                        updateRuntimeState() {}, emitAccountsChanged() {}, saveTabSessionState() {}, recordUsageEvent() {},
                    },
                    paths: { getUserDataDir: () => os.tmpdir(), isDefaultProfileIsolated: () => false, resolveAccountPaths: () => ({ userDataDir: os.tmpdir(), lsStateDir: os.tmpdir() }) },
                    constants: { URL_MAIN: "http://127.0.0.1:0", WINDOW_ORIGIN: "https://127.0.0.1", DEFAULT_TITLE: "Antigravity" },
                    windowState: { MIN_WINDOW_WIDTH: 800, MIN_WINDOW_HEIGHT: 600, resolveInitialWindowState: () => ({ width: 1280, height: 800 }), trackWindowState() {} },
                    utils: {
                        isMacOS: () => false, isWindows: () => true, getLocalHubWindows: () => [], getAllHubWebContents: () => [],
                        getHubCurtainColor: () => "#0c0e14", buildHubCurtainDataUrl: (c) => `data:text/html,curtain:${c}`,
                        registerTabHostWindow(_w, o) { regHostOpts51 = o; },
                        registerWindowWebContents() {}, unregisterWindowWebContents() {}, registerAccountTabWebContents() {},
                        setActiveHubViewForWindow() {}, clearActiveHubViewForWindow() {}, setTabBarHeightForWindow() {}, setShowQuitConfirmation() {},
                        setHubSurfaceTransparent() {}, isHubSurfaceTransparent: () => false,
                        buildAppUrl: () => "https://127.0.0.1:55511/", createMenu: () => ({}),
                    },
                    authBootstrap: {
                        mintBootstrapTokenForInstance: async () => "btok51",
                        withBootstrapTokenFragment: (u) => u, redactUrlTokens: (u) => u,
                        buildBootstrapEntryUrl: (u) => u, buildAuthenticatedWindowUrl: (u) => u, buildLsRestartWindowUrl: (u) => u,
                    },
                    customScheme: { registerCustomSchemeHandlersForSession() {} },
                    externalUrl: { isSameOrigin: () => true, openExternalSafely: async () => {} },
                    debugConsole: { isDebugConsoleEnabled: () => false },
                    keybindings: { registerKeybindings() {} },
                    previewViewers: { registerPreviewViewer() {} },
                    wsl: { getActiveWslDistro: () => "" },
                    mainActuator: { startMainActuatorClient() {}, stopMainActuatorClient() {} },
                    wallpaperEngine: {
                        readAppearanceConfig: () => ({ themeMode: "dark", showTopTabBar: true, fontSizePx: 14 }),
                        ensureLocalServer() {}, getLocalServerPort: () => 55511,
                        getLocalServerToken: () => "tok51", getShellServerToken: () => "stok51",
                        attachWallpaperCspToSession() {}, injectWallpaperUi: () => Promise.resolve(),
                        invalidateInjectedCssForWebContents() {},
                        getFxEpochs: () => ({ videoEpochMs: 1700000000000, weatherEpochMs: 1700000000500 }),
                    },
                    languageServer: {
                        setupLocalCertTrustForSession() {}, clearActiveProfileServer() {},
                        stopProfileServer: async () => ({ ok: true }), setActiveProfileServer() {},
                        mintBootstrapTokenForInstance: async () => "btok51",
                        ensureProfileServer: async (id) => {
                            overlapLog51.push("ls-start:" + id);
                            await new Promise((r) => setTimeout(r, 15));
                            overlapLog51.push("ls-end:" + id);
                            return { port: 55511, csrf: "csrf_" + id };
                        },
                    },
                    proxyForwarding: {
                        resolveExternalProxy: async () => {
                            overlapLog51.push("proxy-start");
                            await new Promise((r) => setTimeout(r, 15));
                            overlapLog51.push("proxy-end");
                            return null;
                        },
                    },
                    wcvRegistry: { entries: new Map() },
                });

                await tm51.createMainTabWindow(null, { initialAccountId: "a1", initialOpenIds: ["a1", "a2"] });
                const curtainView51 = views51[0];
                const pickerView51 = views51[1];
                assert.strictEqual(curtainView51.opts.webPreferences.javascript, false, "Splash _curtainView must keep javascript: false");
                assert(curtainView51.webContents._loadedUrls.some((u) => u.includes("/shell/splash")), "Cold tab startup must load pure-CSS /shell/splash into _curtainView");
                assert.strictEqual(pickerView51.webContents._loadedUrls.length, 0, "Cold tab startup must defer _pickerView loadURL until needed");
                assert.strictEqual(tm51.getColdStartState().curtainShowingSplash, true);
                assert.strictEqual(tm51.getColdStartState().pickerUrlLoaded, false);
                assert.strictEqual(regHostOpts51?.skipHostFocusBroadcast, true, "tabManager must disable duplicate windowRegistry host-focus broadcasts");
                assert.strictEqual(typeof regHostOpts51?.setCurtainVisible, "function", "tabManager must supply unified setCurtainVisible to windowRegistry");

                // BaseWindow reveals IMMEDIATELY on TabBar ui-ready while splash covers LS boot (0ms 1050ms dark delay!)
                assert.strictEqual(showCalls51, 0);
                bootstrap51.emit("ui-ready", { view: "tabbar", reason: "boot" });
                assert.strictEqual(showCalls51, 1, "BaseWindow must reveal immediately on TabBar ui-ready with pure-CSS /shell/splash");

                // Parallel proxy + LS boot & splash handoff on primary tab activation
                await tm51.openOrActivateAccount("a1");
                assert(
                    overlapLog51.indexOf("ls-start:a1") < overlapLog51.indexOf("proxy-end"),
                    `ensureProfileServer must start in parallel with applyAccountSessionProxy (log=${overlapLog51.join(",")})`
                );
                assert.strictEqual(tm51.getColdStartState().curtainShowingSplash, false, "Activating first tab must dismiss boot splash");
                assert(
                    curtainView51.webContents._loadedUrls[curtainView51.webContents._loadedUrls.length - 1].startsWith("data:text/html,curtain:"),
                    "Dismissing boot splash must revert _curtainView to lightweight data: URL to free splash memory"
                );

                // FX Continuity Bus: computeHostCursorNorm subtracts barH=40 and injects parallax + epochs on tab activation
                cursorPt51 = { x: 960, y: 230 }; // nx = (960/1280 - 0.5)*2 = 0.5; ny = ((230-40)/760 - 0.5)*2 = -0.5
                const norm51 = tm51.computeHostCursorNorm();
                assert.strictEqual(norm51.nx, 0.5);
                assert.strictEqual(norm51.ny, -0.5);

                await tm51.openOrActivateAccount("a2", { activate: false });
                const wcA1 = tm51.getTabWebContents("a1");
                const wcA2 = tm51.getTabWebContents("a2");
                wcA2._execLog.length = 0;
                tm51.activateTabView("a2");
                const visCallA2 = wcA2._execLog.find((s) => s.includes("agy-tab-visibility") && s.includes('"visible":true'));
                assert(visCallA2 && visCallA2.includes('"nx":0.5') && visCallA2.includes('"ny":-0.5') && visCallA2.includes("1700000000000"), `activateTabView must pass host cursor parallax & shared epochs (got ${visCallA2})`);

                // Cross-tab zoom synchronization: zoom-changed in a2 updates a1 immediately
                wcA2.setZoomFactor(1.44);
                wcA2.emit("zoom-changed");
                assert(Math.abs(wcA1.getZoomFactor() - 1.44) < 0.01, `zoom-changed in a2 must sync zoom factor to a1 (got ${wcA1.getZoomFactor()})`);

                // Lazy Picker loads on first showPicker() and receives FX Continuity Bus payload + re-syncs on did-finish-load
                pickerView51.webContents._execLog.length = 0;
                tm51.showPicker();
                assert.strictEqual(tm51.getColdStartState().pickerUrlLoaded, true, "showPicker() must lazily load _pickerView URL");
                assert(pickerView51.webContents._loadedUrls.some((u) => u.includes("/shell/picker")));
                const pickerVis51 = pickerView51.webContents._execLog.find((s) => s.includes("agy-tab-visibility") && s.includes('"visible":true'));
                assert(pickerVis51 && pickerVis51.includes('"nx":0.5') && pickerVis51.includes('"ny":-0.5'), "showPicker() must pass host cursor parallax into Picker");
                // Simulate async did-finish-load arriving AFTER showPicker() (real Electron lazy load): must re-send parallax + agy-reveal
                pickerView51.webContents._execLog.length = 0;
                pickerView51.webContents.emit("did-finish-load");
                const pickerPostLoadVis = pickerView51.webContents._execLog.find((s) => s.includes("agy-tab-visibility") && s.includes('"visible":true') && s.includes('"nx":0.5'));
                const pickerPostLoadReveal = pickerView51.webContents._execLog.find((s) => s.includes("agy-reveal"));
                assert(pickerPostLoadVis, "Lazy Picker did-finish-load while in picker viewMode must re-send host parallax + epochs");
                assert(pickerPostLoadReveal, "Lazy Picker did-finish-load while revealed must dispatch agy-reveal");

                // Regression (Bug #2c): activateNow() guard prevents duplicate __agyWaitFirstMediaFrame execution per tab
                const mediaFrameCallsA1 = wcA1._execLog.filter((s) => s.includes("__agyWaitFirstMediaFrame")).length;
                assert(mediaFrameCallsA1 <= 1, `createAccountTabView must invoke __agyWaitFirstMediaFrame at most once (got ${mediaFrameCallsA1})`);

                await tm51.closeAllViewsForQuit();
            } finally {
                Module._load = prevLoad51;
                delete require.cache[tmPath51];
                try { bootstrap51.registerService?.("tabManager", null); } catch {}
            }
        }

        // === [52/52] Recording #4 regressions: outgoing parallax handoff on new account creation, TAB_SPLASH_MEDIA_GRACE_MS >= 1000, getLastParallaxNorm(), wallpaperPlugin initialParallax & appLifecycle active-profile pre-spawn order ===
        {
            console.log("[52/52] Testing Recording #4 regressions (new-account parallax handoff, getLastParallaxNorm, initialParallax & appLifecycle pre-spawn ordering)...");
            const tmPath52 = path.join(ROOT, "customization/agy/services/tabManager.js");
            const appLifecyclePath52 = path.join(ROOT, "customization/agy/host/appLifecycle.js");
            const prevLoad52 = Module._load;
            delete require.cache[tmPath52];
            delete require.cache[appLifecyclePath52];
            const views52 = [];
            class MockWcv52 {
                constructor(opts) {
                    this.opts = opts || {};
                    this.visible = true;
                    this.bgColor = "#0c0e14";
                    const wcEv = new EventEmitter();
                    wcEv.id = views52.length + 700;
                    wcEv._destroyed = false;
                    wcEv._execLog = [];
                    wcEv.isDestroyed = () => wcEv._destroyed;
                    wcEv.destroy = () => { wcEv._destroyed = true; };
                    wcEv.setMaxListeners = () => {};
                    wcEv.focus = () => {};
                    wcEv.getZoomFactor = () => 1;
                    wcEv.setZoomFactor = () => {};
                    wcEv.getURL = () => "https://127.0.0.1:55520/";
                    wcEv._loadedUrls = [];
                    wcEv.loadURL = async (u) => {
                        wcEv._loadedUrls.push(String(u || ""));
                        wcEv.emit("dom-ready");
                        wcEv.emit("did-finish-load");
                    };
                    wcEv.send = () => {};
                    wcEv.setWindowOpenHandler = () => {};
                    wcEv.setBackgroundThrottling = () => {};
                    wcEv.session = { setProxy: async () => {}, on() {}, webRequest: { onHeadersReceived() {}, onBeforeRequest() {} } };
                    wcEv.executeJavaScript = async (code) => {
                        wcEv._execLog.push(String(code || ""));
                        if (String(code || "").includes("__agyGetParallaxNorm")) {
                            return { nx: 0.72, ny: -0.36 };
                        }
                        return true;
                    };
                    this.webContents = wcEv;
                    views52.push(this);
                }
                setVisible(v) { this.visible = Boolean(v); }
                setBounds() {}
                setBackgroundColor(c) { this.bgColor = c; }
            }
            class MockBaseWin52 {
                constructor() {
                    this._destroyed = false;
                    const children = [];
                    this.contentView = {
                        children,
                        addChildView(v, idx) {
                            const ex = children.indexOf(v);
                            if (ex >= 0) children.splice(ex, 1);
                            if (typeof idx === "number" && idx >= 0 && idx <= children.length) children.splice(idx, 0, v);
                            else children.push(v);
                        },
                        removeChildView(v) {
                            const i = children.indexOf(v);
                            if (i >= 0) children.splice(i, 1);
                        },
                        setBounds() {},
                    };
                }
                isDestroyed() { return this._destroyed; }
                destroy() { this._destroyed = true; }
                isFocused() { return true; }
                isMaximized() { return false; }
                isFullScreen() { return false; }
                isMinimized() { return false; }
                getContentSize() { return [1920, 1080]; }
                getContentBounds() { return { x: 0, y: 0, width: 1920, height: 1080 }; }
                setTitle() {}
                setTitleBarOverlay() {}
                setBackgroundColor() {}
                show() {}
                focus() {}
                on() {}
                once() {}
                off() {}
                removeListener() {}
            }
            Module._load = function (request) {
                if (request === "electron") {
                    return {
                        BaseWindow: MockBaseWin52,
                        WebContentsView: MockWcv52,
                        session: {
                            defaultSession: { setCertificateVerifyProc() {}, setProxy: () => Promise.resolve(), on() {}, webRequest: { onHeadersReceived() {}, onBeforeRequest() {} } },
                            fromPartition: () => ({ setCertificateVerifyProc() {}, setProxy: () => Promise.resolve(), on() {}, webRequest: { onHeadersReceived() {}, onBeforeRequest() {} } }),
                        },
                        nativeTheme: { shouldUseDarkColors: true },
                        screen: {
                            getPrimaryDisplay: () => ({ workAreaSize: { width: 1920, height: 1080 } }),
                            getCursorScreenPoint: () => ({ x: 960, y: 540 }),
                        },
                        Menu: { getApplicationMenu: () => null, buildFromTemplate: () => ({}), setApplicationMenu() {}, setApplicationMenu: () => {} },
                        MenuItem: class { constructor(o) { Object.assign(this, o); } },
                        shell: { openExternal() {} },
                        globalShortcut: { register: () => true, unregister() {}, unregisterAll() {}, isRegistered: () => false },
                        nativeImage: { createFromPath: () => ({ isEmpty: () => true }) },
                        app: { getName: () => "Antigravity", isPackaged: false, focus() {}, quit() {} },
                    };
                }
                return prevLoad52.apply(this, arguments);
            };
            const prevTmSvc52 = bootstrap.getService("tabManager");
            try {
                const tm52 = require(tmPath52);
                const accMap52 = new Map([
                    ["acc1", { id: "acc1", displayName: "Primary", isolationReady: true, isolationMode: "legacy", isolated: true, partition: "persist:agy_acc1", winUser: "u1", geminiDir: os.tmpdir() }],
                    ["acc_new", { id: "acc_new", displayName: "New Account", isolationReady: true, isolationMode: "legacy", isolated: true, partition: "persist:agy_acc_new" }],
                ]);
                const lsOrderLog52 = [];
                const stubDeps52 = {
                    accounts: {
                        getAccountsSnapshot: () => ({ accounts: [...accMap52.values()], primaryAccountId: "acc1", accountStartupMode: "primary" }),
                        getRawAccountById: (id) => accMap52.get(id) || null,
                        getAccountById: (id) => accMap52.get(id) || null,
                        repairAccountIsolation: async () => ({ ok: true }),
                        loadRawAccounts: () => [...accMap52.values()],
                        loadAccounts: () => [...accMap52.values()],
                        updateRuntimeState() {}, emitAccountsChanged() {}, saveTabSessionState() {}, loadTabSessionState: () => ({ openIds: [], activeId: "" }), recordUsageEvent() {},
                    },
                    paths: { getUserDataDir: () => os.tmpdir(), isDefaultProfileIsolated: () => false, resolveAccountPaths: () => ({ userDataDir: os.tmpdir(), lsStateDir: os.tmpdir() }) },
                    constants: { URL_MAIN: "http://127.0.0.1:0", WINDOW_ORIGIN: "https://127.0.0.1", DEFAULT_TITLE: "Antigravity", RC_BROWSER_STREAM_FLAG: "rc", CUSTOM_FLAG_OVERRIDES_STORAGE_KEY: "flags" },
                    windowState: { MIN_WINDOW_WIDTH: 800, MIN_WINDOW_HEIGHT: 600, resolveInitialWindowState: () => ({ width: 1920, height: 1080 }), trackWindowState() {} },
                    utils: {
                        isMacOS: () => false, isWindows: () => true, getLocalHubWindows: () => [], getHubWindows: () => [], getAllHubWebContents: () => [],
                        getHubCurtainColor: () => "#0c0e14", buildHubCurtainDataUrl: (c) => `data:text/html,curtain:${c}`,
                        registerTabHostWindow() {}, registerWindowWebContents() {}, unregisterWindowWebContents() {}, registerAccountTabWebContents() {},
                        setActiveHubViewForWindow() {}, clearActiveHubViewForWindow() {}, setTabBarHeightForWindow() {}, setShowQuitConfirmation() {},
                        setHubSurfaceTransparent() {}, isHubSurfaceTransparent: () => false,
                        buildAppUrl: () => "https://127.0.0.1:55520/", createMenu: () => ({}),
                    },
                    authBootstrap: {
                        mintBootstrapTokenForInstance: async () => "btok52",
                        withBootstrapTokenFragment: (u) => u, redactUrlTokens: (u) => u,
                        buildBootstrapEntryUrl: (u) => u, buildAuthenticatedWindowUrl: (u) => u, buildLsRestartWindowUrl: (u) => u,
                    },
                    customScheme: { registerCustomSchemeHandlersForSession() {}, isDefaultProfileIsolated: () => false },
                    externalUrl: { isSameOrigin: () => true, openExternalSafely: async () => {} },
                    debugConsole: { isDebugConsoleEnabled: () => false },
                    keybindings: { registerKeybindings() {} },
                    previewViewers: { registerPreviewViewer() {} },
                    wsl: { getActiveWslDistro: () => "" },
                    mainActuator: { startMainActuatorClient() {}, stopMainActuatorClient() {} },
                    wallpaperEngine: {
                        readAppearanceConfig: () => ({ themeMode: "dark", showTopTabBar: true, fontSizePx: 14 }),
                        ensureLocalServer() {}, getLocalServerPort: () => 55520,
                        getLocalServerToken: () => "tok52", getShellServerToken: () => "stok52",
                        attachWallpaperCspToSession() {}, injectWallpaperUi: () => Promise.resolve(),
                        invalidateInjectedCssForWebContents() {},
                        getFxEpochs: () => ({ videoEpochMs: 1700000000000, weatherEpochMs: 1700000000000 }),
                    },
                    languageServer: {
                        setupLocalCertTrustForSession() {}, clearActiveProfileServer() {},
                        configureLanguageServerPool() {},
                        stopProfileServer: async () => ({ ok: true }),
                        setActiveProfileServer(id) { lsOrderLog52.push(`setActiveProfileServer:${id}`); },
                        mintBootstrapTokenForInstance: async () => "btok52",
                        ensureProfileServer: async (id) => {
                            lsOrderLog52.push(`ensureProfileServer:${id}`);
                            return { port: 55520, csrf: "csrf_" + id };
                        },
                    },
                    proxyForwarding: { resolveExternalProxy: async () => null },
                    wcvRegistry: { entries: new Map() },
                };
                tm52.setHostDeps(stubDeps52);
                await tm52.createMainTabWindow(null);
                tm52.showPicker();
                await tm52.openOrActivateAccount("acc_new");
                await new Promise((r) => setTimeout(r, 30));
                const newWc52 = tm52.getTabWebContents("acc_new");
                const mediaFrameCall52 = newWc52._execLog.find((s) => s.includes("__agyWaitFirstMediaFrame("));
                assert(mediaFrameCall52, "createAccountTabView must invoke __agyWaitFirstMediaFrame when opening a new account from Picker");
                const budgetMatch52 = mediaFrameCall52.match(/__agyWaitFirstMediaFrame\((\d+),/);
                assert(budgetMatch52 && Number(budgetMatch52[1]) >= 1000, `TAB_SPLASH_MEDIA_GRACE_MS for warm new-tab handoff must be >= 1000ms (got ${mediaFrameCall52})`);
                assert(mediaFrameCall52.includes('"nx":0.72') && mediaFrameCall52.includes('"ny":-0.36'), `createAccountTabView must pass outgoing Picker parallax norm into __agyWaitFirstMediaFrame (got ${mediaFrameCall52})`);
                assert.deepStrictEqual(tm52.getLastParallaxNorm(), { nx: 0.72, ny: -0.36 }, "tabManager.getLastParallaxNorm() must expose last captured parallax norm");

                // Verify wallpaperPlugin embeds getLastParallaxNorm() as initialParallax in __AGY_WP_BOOT__
                const wpInjected52 = wallpaperPlugin.buildInjectedJs("acc_new", mediaScanner.BASE_THEME, 55520, "tok52", { initialTabVisible: true });
                assert(wpInjected52.includes('"initialParallax":{"nx":0.72,"ny":-0.36}'), "wallpaperPlugin.buildInjectedJs must inject tabManager.getLastParallaxNorm() into __AGY_WP_BOOT__.initialParallax");

                // Verify appLifecycle.bootTabbedApplication calls setActiveProfileServer(initialAccountId) BEFORE ensureProfileServer(initialAccountId)
                const appLifecycle52 = require(appLifecyclePath52);
                lsOrderLog52.length = 0;
                await tm52.closeAllViewsForQuit();
                const booted52 = await appLifecycle52.bootTabbedApplication({
                    app: { isPackaged: false, getName: () => "Antigravity", focus() {}, quit() {}, dock: null },
                    Menu: { getApplicationMenu: () => null, setApplicationMenu() {} },
                    constants: stubDeps52.constants,
                    lsLogPath: "ls.log",
                    electronLogFile: "el.log",
                    wslOptions: {},
                    hostBridgeServer: null,
                    storageManager: { getItemsSync: () => ({}), onDidChange: () => ({ dispose() {} }) },
                    computerUseOn: false,
                    registerComputerUse() {},
                    mendelFlagSyncMod: { evaluateRemoteControlBrowserStreamEnabled: () => false, startMendelFlagSync: () => ({ dispose() {} }) },
                    browserViewerHandlerMod: { registerBrowserViewer() {}, unregisterBrowserViewer: async () => {}, syncBrowserViewerHostPresence() {} },
                    captureWindowMod: { disposeCaptureWindow() {} },
                    menuMod: { setupApplicationMenu() {}, wslConnectMenuTemplate: async () => null, wslReopenLocallyTemplate: () => null },
                    trayMod: { createTray() {}, insertTrayMenuItem() {} },
                    updaterMod: { initAutoUpdater() {}, on() {}, removeListener() {}, getLastState: () => ({ type: "idle" }) },
                    openStartupSshWindows() {},
                    cliProfile: "",
                    pendingDeepLink: null,
                    plugins: [],
                    hostDeps: stubDeps52,
                    isQuitting: () => false,
                    getBrowserViewerRegistered: () => false,
                    setBrowserViewerRegistered() {},
                    getBrowserViewerStorageSub: () => null,
                    setBrowserViewerStorageSub() {},
                    getMendelFlagSync: () => null,
                    setMendelFlagSync() {},
                    setHasStarted() {},
                });
                assert.strictEqual(booted52, true, "bootTabbedApplication must complete cleanly");
                const firstSet52 = lsOrderLog52.findIndex((s) => s.startsWith("setActiveProfileServer:"));
                const firstEnsure52 = lsOrderLog52.findIndex((s) => s.startsWith("ensureProfileServer:"));
                const resolvedId52 = firstEnsure52 >= 0 ? lsOrderLog52[firstEnsure52].split(":")[1] : "";
                assert(
                    firstSet52 >= 0 && firstEnsure52 >= 0 && firstSet52 < firstEnsure52 && lsOrderLog52[firstSet52] === `setActiveProfileServer:${resolvedId52}`,
                    `appLifecycle must call setActiveProfileServer(${resolvedId52}) before ensureProfileServer (log=${lsOrderLog52.join(",")})`
                );
                await tm52.closeAllViewsForQuit();
            } finally {
                Module._load = prevLoad52;
                delete require.cache[tmPath52];
                delete require.cache[appLifecyclePath52];
                try { bootstrap.registerService?.("tabManager", prevTmSvc52 || null); } catch {}
            }
        }

        // [53/53] Desktop recording audit: 0px TabBar/Topbar seam CSS, early _pickerView/_tabBarView uiScale zoom sync, pre-sync visibility & higher-index tab compositing
        {
            console.log("[53/53] Testing 0px TabBar seam CSS, Picker/TabBar initial uiScaleFactor zoom & higher-index tab transparent double-rAF compositing...");
            const shellCss53 = fs.readFileSync(path.join(ROOT, "customization/agy/shell/shell.css"), "utf8");
            const barBlock53 = (shellCss53.match(/\.bar\s*\{([^}]*)\}/) || ["", ""])[1];
            assert(barBlock53.includes("padding: 2px var(--agy-tb-right-pad, 164px) 2px 8px") && barBlock53.includes("border-bottom: 1px solid"), "shell.css .bar must dock tightly with 2px top/bottom padding and crisp 1px bottom border");
            assert(shellCss53.includes("height: calc(100% - 2px)"), "TabBar pills/picker-btn must fill calc(100% - 2px) with zero bottom gap shift");

            const tmPath53 = path.join(ROOT, "customization/agy/services/tabManager.js");
            const prevLoad53 = Module._load;
            const prevTmSvc53 = bootstrap.getService?.("tabManager");
            const bgColorHistory53 = [];
            const jsCalls53 = new Map();
            const zoomSetHistory53 = [];
            const loadedSplashUrls53 = [];
            class MockWcv53 {
                constructor(opts) {
                    this._opts = opts || {};
                    this.bounds = { x: 0, y: 0, width: 0, height: 0 };
                    this.visible = true;
                    this._listeners = new Map();
                    const self = this;
                    this.webContents = {
                        id: MockWcv53._nextId++,
                        session: opts?.webPreferences?.session || { setCertificateVerifyProc() {}, setProxy: async () => {}, on() {}, webRequest: { onHeadersReceived() {}, onBeforeRequest() {} } },
                        isDestroyed: () => false,
                        isLoadingMainFrame: () => false,
                        destroy() {},
                        setMaxListeners() {},
                        getURL: () => self._lastUrl || "https://127.0.0.1:55530/",
                        getZoomFactor: () => 1,
                        setZoomFactor: (z) => { zoomSetHistory53.push({ id: self.webContents.id, url: self._lastUrl || "", zoom: z }); },
                        setBackgroundThrottling() {},
                        setWindowOpenHandler() {},
                        removeListener(ev, fn) { self.webContents.off(ev, fn); },
                        on(ev, fn) { if (!self._listeners.has(ev)) self._listeners.set(ev, []); self._listeners.get(ev).push(fn); },
                        once(ev, fn) {
                            const w = (...a) => { self.webContents.off(ev, w); fn(...a); };
                            self.webContents.on(ev, w);
                        },
                        off(ev, fn) {
                            const arr = self._listeners.get(ev);
                            if (arr) self._listeners.set(ev, arr.filter((x) => x !== fn));
                        },
                        emit(ev, ...a) { for (const fn of (self._listeners.get(ev) || []).slice()) fn(...a); },
                        loadURL(u) {
                            self._lastUrl = String(u || "");
                            if (self._lastUrl.includes("/shell/splash")) loadedSplashUrls53.push(self._lastUrl);
                            return Promise.resolve();
                        },
                        executeJavaScript: (code) => {
                            const s = String(code || "");
                            const arr = jsCalls53.get(self.webContents.id) || [];
                            arr.push(s);
                            jsCalls53.set(self.webContents.id, arr);
                            if (s.includes("__agyPreSyncFrame")) return Promise.resolve(true);
                            return Promise.resolve(null);
                        },
                        send() {},
                        focus() {},
                    };
                }
                setBounds(b) { this.bounds = { ...b }; }
                setVisible(v) { this.visible = Boolean(v); }
                setBackgroundColor(c) {
                    bgColorHistory53.push({ id: this.webContents.id, url: this._lastUrl || "", color: c });
                }
            }
            MockWcv53._nextId = 5301;
            class MockBaseWin53 {
                constructor() {
                    this._destroyed = false;
                    this._children = [];
                    this.contentView = {
                        get children() { return this._parent._children; },
                        _parent: this,
                        addChildView: (v, idx) => {
                            if (typeof idx === "number") this._children.splice(idx, 0, v);
                            else this._children.push(v);
                        },
                        removeChildView: (v) => { this._children = this._children.filter((x) => x !== v); },
                        on() {}, off() {},
                    };
                }
                isDestroyed() { return this._destroyed; }
                isFocused() { return true; }
                isMaximized() { return false; }
                isFullScreen() { return false; }
                isMinimized() { return false; }
                getContentSize() { return [1920, 1080]; }
                getContentBounds() { return { x: 0, y: 0, width: 1920, height: 1080 }; }
                setBackgroundColor() {}
                setTitleBarOverlay() {}
                setTitle() {}
                show() {}
                focus() {}
                maximize() {}
                once() {}
                on() {}
                off() {}
                removeListener() {}
                destroy() { this._destroyed = true; }
            }
            Module._load = function patchedLoad53(request, parent, isMain) {
                if (request === "electron") {
                    const mkSess = () => ({ setCertificateVerifyProc() {}, setProxy: async () => {}, on() {}, webRequest: { onHeadersReceived() {}, onBeforeRequest() {} } });
                    return {
                        app: { on() {}, quit() {}, isReady: () => true, getName: () => "Antigravity" },
                        BaseWindow: MockBaseWin53,
                        WebContentsView: MockWcv53,
                        session: { defaultSession: mkSess(), fromPartition: () => mkSess() },
                        nativeTheme: { shouldUseDarkColors: true },
                        screen: { getCursorScreenPoint: () => ({ x: 960, y: 540 }), getPrimaryDisplay: () => ({ workAreaSize: { width: 1920, height: 1080 } }) },
                        Menu: { getApplicationMenu: () => null, buildFromTemplate: () => ({}), setApplicationMenu() {} },
                        globalShortcut: { register: () => true, unregister() {}, unregisterAll() {}, isRegistered: () => false },
                        nativeImage: { createFromPath: () => ({ isEmpty: () => true }) },
                        shell: { openExternal() {} },
                    };
                }
                if (request === "./mediaScanner" && parent && String(parent.filename || "").endsWith("tabManager.js")) {
                    const realMs = prevLoad53.call(this, request, parent, isMain);
                    return { ...realMs, readAppearanceConfig: () => ({ bgMode: "wallpaper", themeMode: "dark", fontSizePx: 18 }) };
                }
                return prevLoad53.call(this, request, parent, isMain);
            };
            try {
                delete require.cache[tmPath53];
                const tm53 = require(tmPath53);
                const accMap53 = new Map([
                    ["a1", { id: "a1", displayName: "One", isolationReady: true, isolationMode: "legacy", isolated: true, partition: "persist:agy_a1" }],
                    ["a2", { id: "a2", displayName: "Two", isolationReady: true, isolationMode: "legacy", isolated: true, partition: "persist:agy_a2" }],
                ]);
                tm53.setHostDeps({
                    accounts: {
                        getAccountsSnapshot: () => ({ accounts: [...accMap53.values()] }),
                        getRawAccountById: (id) => accMap53.get(id) || null,
                        getAccountById: (id) => accMap53.get(id) || null,
                        repairAccountIsolation: async () => ({ ok: true }),
                        loadRawAccounts: () => [...accMap53.values()],
                        loadAccounts: () => [...accMap53.values()],
                        updateRuntimeState() {}, emitAccountsChanged() {}, saveTabSessionState() {}, recordUsageEvent() {},
                    },
                    paths: { getUserDataDir: () => os.tmpdir(), isDefaultProfileIsolated: () => false, resolveAccountPaths: () => ({ userDataDir: os.tmpdir(), lsStateDir: os.tmpdir() }) },
                    constants: { URL_MAIN: "http://127.0.0.1:0", WINDOW_ORIGIN: "https://127.0.0.1", DEFAULT_TITLE: "Antigravity" },
                    windowState: { MIN_WINDOW_WIDTH: 800, MIN_WINDOW_HEIGHT: 600, resolveInitialWindowState: () => ({ width: 1920, height: 1080 }), trackWindowState() {} },
                    utils: {
                        isMacOS: () => false, isWindows: () => true, getLocalHubWindows: () => [], getAllHubWebContents: () => [],
                        getHubCurtainColor: () => "#0c0e14", buildHubCurtainDataUrl: (c) => `data:text/html,${c}`,
                        registerTabHostWindow() {}, registerWindowWebContents() {}, unregisterWindowWebContents() {}, registerAccountTabWebContents() {},
                        setActiveHubViewForWindow() {}, clearActiveHubViewForWindow() {}, setTabBarHeightForWindow() {}, setShowQuitConfirmation() {},
                        setHubSurfaceTransparent() {}, isHubSurfaceTransparent: () => false,
                        buildAppUrl: () => "https://127.0.0.1:55530/", createMenu: () => ({}),
                    },
                    authBootstrap: {
                        mintBootstrapTokenForInstance: async () => "btok53",
                        withBootstrapTokenFragment: (u) => u, redactUrlTokens: (u) => u,
                        buildBootstrapEntryUrl: (u) => u, buildAuthenticatedWindowUrl: (u) => u, buildLsRestartWindowUrl: (u) => u,
                    },
                    customScheme: { registerCustomSchemeHandlersForSession() {} },
                    externalUrl: { isSameOrigin: () => true, openExternalSafely: async () => {} },
                    debugConsole: { isDebugConsoleEnabled: () => false },
                    keybindings: { registerKeybindings() {} },
                    previewViewers: { registerPreviewViewer() {} },
                    wsl: { getActiveWslDistro: () => "" },
                    mainActuator: { startMainActuatorClient() {}, stopMainActuatorClient() {} },
                    wallpaperEngine: {
                        readAppearanceConfig: () => ({ bgMode: "wallpaper", themeMode: "dark", showTopTabBar: true, fontSizePx: 18 }),
                        ensureLocalServer() {}, getLocalServerPort: () => 55530,
                        getLocalServerToken: () => "tok53", getShellServerToken: () => "stok53",
                        attachWallpaperCspToSession() {}, injectWallpaperUi: () => Promise.resolve(),
                        invalidateInjectedCssForWebContents() {},
                        getFxEpochs: () => ({ videoEpochMs: 1700000000000, weatherEpochMs: 1700000000500 }),
                    },
                    languageServer: {
                        setupLocalCertTrustForSession() {}, clearActiveProfileServer() {},
                        stopProfileServer: async () => ({ ok: true }), setActiveProfileServer() {},
                        mintBootstrapTokenForInstance: async () => "btok53",
                        ensureProfileServer: async (id) => ({ port: 55530, csrf: "csrf_" + id }),
                        getActiveProfileServer: () => "a1",
                        onLsRestart: () => () => {},
                        onLsExited: () => () => {},
                        syncProfileProxyIfNeeded: async () => ({ changed: false }),
                    },
                    proxyForwarding: { resolveExternalProxy: async () => null },
                    wcvRegistry: { entries: new Map() },
                });
                const win53 = await tm53.createMainTabWindow(null, { initialAccountId: "a1", initialOpenIds: ["a1", "a2"] });
                const initialScaledZoom = zoomSetHistory53.filter((z) => z.zoom > 1.05);
                assert(initialScaledZoom.length >= 2, `createMainTabWindow must immediately sync non-default uiScaleFactor to both _pickerView and _tabBarView (stops #btn-picker 34px->32px shift, got ${zoomSetHistory53.length})`);
                assert(loadedSplashUrls53.some((u) => /[?&]w=1920&h=\d+/.test(u)), `/shell/splash URL must carry exact content bounds w/h (got ${loadedSplashUrls53.join(", ")})`);

                await tm53.openOrActivateAccount("a1");
                await tm53.openOrActivateAccount("a2", { activate: false });
                const wcA2 = tm53.getTabWebContents("a2");
                assert(wcA2, "a2 tab webContents must exist");
                const a2WcId = wcA2.id;
                jsCalls53.set(a2WcId, []);
                bgColorHistory53.length = 0;

                await tm53.openOrActivateAccount("a2");
                const a2Calls = jsCalls53.get(a2WcId) || [];
                const visIdx = a2Calls.findIndex((c) => c.includes("agy-tab-visibility") && c.includes('"visible":true'));
                const preIdx = a2Calls.findIndex((c) => c.includes("__agyPreSyncFrame"));
                assert(visIdx >= 0 && preIdx > visIdx, `Higher-index tab switch must dispatch agy-tab-visibility(true) BEFORE __agyPreSyncFrame (calls=${a2Calls.length})`);
                assert(!a2Calls[preIdx].includes('"noWaitPaint":true'), "Higher-index tab switch must NEVER pass noWaitPaint:true");
                const a2BgEvents = bgColorHistory53.filter((b) => b.id === a2WcId).map((b) => b.color);
                const transIdx = a2BgEvents.indexOf("#00000000");
                const opaqueAfterIdx = a2BgEvents.indexOf("#0c0e14", transIdx + 1);
                assert(transIdx >= 0 && opaqueAfterIdx > transIdx, `Higher-index tab must composite with #00000000 then restore opaque #0c0e14 (events=${a2BgEvents.join("->")})`);
                await tm53.closeAllViewsForQuit();
            } finally {
                Module._load = prevLoad53;
                delete require.cache[tmPath53];
                try { bootstrap.registerService?.("tabManager", prevTmSvc53 || null); } catch {}
            }
        }

        // ---- [54/54] Default-tab LS proxy sync on applyAccountSessionProxy + triple-attempt bootstrap mint ----
        {
            console.log("[54/54] Testing default-account LS proxy recovery trigger & 3-attempt loadTabWithBootstrap retry...");
            const tmPath54 = path.join(ROOT, "customization/agy/services/tabManager.js");
            const lsPath54 = path.join(ROOT, "customization/agy/host/lsPool.js");
            delete require.cache[tmPath54];
            delete require.cache[lsPath54];
            const lsSrc54 = fs.readFileSync(lsPath54, "utf8");
            assert(!lsSrc54.includes("await sleep(350);") && !lsSrc54.includes("await sleep(500);") && lsSrc54.includes("syncProfileProxyIfNeeded"), "lsPool cold startup must not block on 350+500ms proxy sleeps and must rely on syncProfileProxyIfNeeded");

            const prevLoad54 = Module._load;
            const prevTmSvc54 = bootstrap.getService?.("tabManager");
            const syncProxyCalls54 = [];
            let mintAttempts54 = 0;
            const loadedUrls54 = [];
            Module._load = function (request, parent, isMain) {
                if (request === "electron") {
                    return {
                        app: { isPackaged: false, getPath: () => os.tmpdir() },
                        BrowserWindow: class {},
                        BaseWindow: class {},
                        WebContentsView: class {},
                        session: {
                            defaultSession: { setProxy: async () => {}, webRequest: { onBeforeRequest() {} } },
                            fromPartition: () => ({ setProxy: async () => {}, webRequest: { onBeforeRequest() {} } }),
                        },
                        ipcMain: { handle() {}, on() {}, removeHandler() {} },
                        screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1920, height: 1080 }, scaleFactor: 1 }) },
                    };
                }
                if (request === "./winIsolation") return { isAccountIsolated: () => false };
                if (request === "./accountsStore") {
                    return {
                        getAccounts: () => [{ id: "default", email: "user@example.com" }],
                        getAccountById: () => ({ id: "default", email: "user@example.com" }),
                        onAccountsChanged: () => () => {},
                        emitAccountsChanged() {},
                    };
                }
                if (request === "./proxyForwarding") {
                    return {
                        resolveExternalProxy: async () => ({ protocol: "http", hostPort: "127.0.0.1:20809", url: "http://127.0.0.1:20809" }),
                    };
                }
                if (request === "../host/lsPool") {
                    return {
                        syncProfileProxyIfNeeded: async (id, proxy, opts) => {
                            syncProxyCalls54.push({ id, url: proxy?.url, opts });
                            return { ok: true };
                        },
                    };
                }
                if (request === "./authBootstrap") {
                    return {
                        mintBootstrapTokenForInstance: async () => {
                            mintAttempts54++;
                            return mintAttempts54 >= 3 ? "tok_retry_3" : "";
                        },
                        withBootstrapTokenFragment: (u, tok) => (tok ? `${u}#bootstrapToken=${tok}` : u),
                        redactUrlTokens: (u) => u,
                    };
                }
                return prevLoad54.call(this, request, parent, isMain);
            };
            try {
                const tm54 = require(tmPath54);
                tm54.setHostDeps({
                    languageServer: {
                        syncProfileProxyIfNeeded: async (id, proxy, opts) => {
                            syncProxyCalls54.push({ id, url: proxy?.url, opts });
                            return { ok: true };
                        },
                    },
                    authBootstrap: {
                        mintBootstrapTokenForInstance: async () => {
                            mintAttempts54++;
                            return mintAttempts54 >= 3 ? "tok_retry_3" : "";
                        },
                        withBootstrapTokenFragment: (u, tok) => (tok ? `${u}#bootstrapToken=${tok}` : u),
                        redactUrlTokens: (u) => u,
                    },
                    proxyForwarding: {
                        resolveExternalProxy: async () => ({ protocol: "http", hostPort: "127.0.0.1:20809", url: "http://127.0.0.1:20809" }),
                    },
                });
                const defSes54 = { setProxy: async () => {} };
                const pxRes54 = await tm54.applyAccountSessionProxy(defSes54, "default", {
                    resolvedProxy: { protocol: "http", hostPort: "127.0.0.1:20809", url: "http://127.0.0.1:20809" },
                    force: true,
                });
                assert.strictEqual(pxRes54, null, "Non-isolated default session must keep returning null (native defaultSession)");
                await Promise.resolve();
                assert.strictEqual(syncProxyCalls54.length, 1, "Non-isolated default account must still trigger syncProfileProxyIfNeeded");
                assert.strictEqual(syncProxyCalls54[0].id, "default");
                assert.strictEqual(syncProxyCalls54[0].url, "http://127.0.0.1:20809");

                const tmSrc54 = fs.readFileSync(tmPath54, "utf8");
                assert(tmSrc54.includes("setTimeout(r, 200)") && tmSrc54.includes("setTimeout(r, 450)"), "loadTabWithBootstrap must implement 200ms + 450ms token mint retries before unsigned URL load");
            } finally {
                Module._load = prevLoad54;
                delete require.cache[tmPath54];
                try { bootstrap.registerService?.("tabManager", prevTmSvc54 || null); } catch {}
            }
        }

        // ---- [55/55] /ui/ready domReady forwarding, non-occluded bg tab insert, timeout-fallback unthrottled hydration until veil-dom-mounted & domReady restore gate ----
        {
            console.log("[55/55] Testing /ui/ready domReady forwarding, bg tab child order, timeout unthrottle & restoreAccountTabs domReady gate...");
            const http55 = require("http");
            const bootstrap55 = require(path.join(ROOT, "customization/agy/core/bootstrap.js"));
            await bootstrap55.ensureLocalServer();
            const port55 = bootstrap55.getLocalServerPort();
            const tmPath55 = require.resolve(path.join(ROOT, "customization/agy/services/tabManager.js"));
            const prevTmSvc55 = bootstrap55.getService?.("tabManager");
            const prevLoad55 = Module._load;
            const throttleByWc55 = new Map();
            const viewsByUrl55 = [];
            const launchOrder55 = [];
            const dispatchUiReady55 = (profileId, payload) => new Promise((resolve, reject) => {
                const tok = bootstrap55.getProfileServerToken(profileId);
                const data = JSON.stringify(payload);
                const req = http55.request({
                    hostname: "127.0.0.1",
                    port: port55,
                    path: "/ui/ready",
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        "Content-Length": Buffer.byteLength(data),
                        "X-Agy-Token": tok,
                    },
                }, (res) => {
                    let raw = "";
                    res.on("data", (c) => { raw += c; });
                    res.on("end", () => resolve({ status: res.statusCode, body: raw }));
                });
                req.on("error", reject);
                req.write(data);
                req.end();
            });

            // 1) bootstrap /ui/ready must forward boolean domReady onto ui-ready events
            const seenEvents55 = [];
            const unsubTest55 = bootstrap55.on("ui-ready", (ev) => seenEvents55.push(ev));
            const rProbeFalse = await dispatchUiReady55("probe", { view: "tab", profile: "probe", reason: "timeout-fallback", domReady: false });
            const rProbeTrue = await dispatchUiReady55("probe", { view: "tab", profile: "probe", reason: "veil-dom-mounted", domReady: true });
            unsubTest55();
            assert.strictEqual(rProbeFalse.status, 200);
            assert.strictEqual(rProbeTrue.status, 200);
            assert.strictEqual(seenEvents55[0]?.domReady, false, "/ui/ready must forward domReady: false");
            assert.strictEqual(seenEvents55[1]?.domReady, true, "/ui/ready must forward domReady: true");

            // 2) Full tabManager behavior test for cold bg insertion order, timeout-fallback unthrottle hold & domReady restore gate
            class MockWcv55 {
                constructor() {
                    const self = this;
                    const listeners = new Map();
                    this._lastUrl = "";
                    this.bounds = { x: 0, y: 0, width: 1280, height: 800 };
                    this.visible = false;
                    this.webContents = {
                        id: MockWcv55._nextId++,
                        isDestroyed: () => false,
                        getURL: () => self._lastUrl,
                        setWindowOpenHandler() {},
                        setBackgroundThrottling(flag) {
                            const arr = throttleByWc55.get(self.webContents.id) || [];
                            arr.push(Boolean(flag));
                            throttleByWc55.set(self.webContents.id, arr);
                        },
                        capturePage: () => Promise.resolve({ isEmpty: () => false, getSize: () => ({ width: 1, height: 1 }) }),
                        session: { setPermissionRequestHandler() {}, setPermissionCheckHandler() {}, setCertificateVerifyProc() {}, setProxy: async () => {}, webRequest: { onHeadersReceived() {}, onBeforeRequest() {} } },
                        on(ev, fn) { if (!listeners.has(ev)) listeners.set(ev, []); listeners.get(ev).push(fn); },
                        once(ev, fn) { this.on(ev, fn); },
                        removeListener() {}, off() {},
                        loadURL(u) {
                            self._lastUrl = String(u || "");
                            viewsByUrl55.push({ url: self._lastUrl, view: self });
                            for (const fn of (listeners.get("dom-ready") || []).slice()) fn();
                            for (const fn of (listeners.get("did-finish-load") || []).slice()) fn();
                            return Promise.resolve();
                        },
                        executeJavaScript: () => Promise.resolve(true),
                        send() {}, focus() {},
                    };
                }
                setBounds(b) { this.bounds = { ...b }; }
                setVisible(v) { this.visible = Boolean(v); }
                setBackgroundColor() {}
            }
            MockWcv55._nextId = 5501;
            class MockBaseWin55 {
                constructor() {
                    this._destroyed = false;
                    this._children = [];
                    this.contentView = {
                        get children() { return this._parent._children; },
                        _parent: this,
                        addChildView: (v, idx) => {
                            if (typeof idx === "number") this._children.splice(idx, 0, v);
                            else this._children.push(v);
                        },
                        removeChildView: (v) => { this._children = this._children.filter((x) => x !== v); },
                        on() {}, off() {},
                    };
                }
                isDestroyed() { return this._destroyed; }
                isFocused() { return true; }
                isMaximized() { return false; }
                isFullScreen() { return false; }
                isMinimized() { return false; }
                getContentSize() { return [1280, 800]; }
                getContentBounds() { return { x: 0, y: 0, width: 1280, height: 800 }; }
                setBackgroundColor() {}
                setTitleBarOverlay() {}
                setTitle() {}
                show() {} focus() {} maximize() {}
                once() {} on() {} off() {} removeListener() {}
                destroy() { this._destroyed = true; }
            }
            Module._load = function (request, parent, isMain) {
                if (request === "electron") {
                    const mkSes = () => ({ setCertificateVerifyProc() {}, setProxy: async () => {}, on() {}, webRequest: { onHeadersReceived() {}, onBeforeRequest() {} } });
                    return {
                        app: { on() {}, quit() {}, isReady: () => true, getName: () => "Antigravity" },
                        BaseWindow: MockBaseWin55, WebContentsView: MockWcv55,
                        session: { defaultSession: mkSes(), fromPartition: () => mkSes() },
                        nativeTheme: { shouldUseDarkColors: true },
                        screen: { getCursorScreenPoint: () => ({ x: 640, y: 400 }), getPrimaryDisplay: () => ({ workAreaSize: { width: 1280, height: 800 } }) },
                        Menu: { getApplicationMenu: () => null, buildFromTemplate: () => ({}), setApplicationMenu() {} },
                        globalShortcut: { register: () => true, unregister() {}, unregisterAll() {}, isRegistered: () => false },
                        nativeImage: { createFromPath: () => ({ isEmpty: () => true }) },
                        shell: { openExternal() {} },
                    };
                }
                return prevLoad55.call(this, request, parent, isMain);
            };
            try {
                delete require.cache[tmPath55];
                const tm55 = require(tmPath55);
                const accMap55 = new Map([
                    ["acc1", { id: "acc1", displayName: "One", isolationReady: true, isolationMode: "legacy", isolated: true, partition: "persist:agy_acc1_55" }],
                    ["acc2", { id: "acc2", displayName: "Two", isolationReady: true, isolationMode: "legacy", isolated: true, partition: "persist:agy_acc2_55" }],
                ]);
                tm55.setHostDeps({
                    accounts: {
                        getAccountsSnapshot: () => ({ accounts: [...accMap55.values()] }),
                        getRawAccountById: (id) => accMap55.get(id) || null,
                        getAccountById: (id) => accMap55.get(id) || null,
                        repairAccountIsolation: async () => ({ ok: true }),
                        loadRawAccounts: () => [...accMap55.values()], loadAccounts: () => [...accMap55.values()],
                        updateRuntimeState() {}, emitAccountsChanged() {}, saveTabSessionState() {}, recordUsageEvent() {},
                    },
                    paths: { getUserDataDir: () => os.tmpdir(), isDefaultProfileIsolated: () => false, resolveAccountPaths: () => ({ userDataDir: os.tmpdir(), lsStateDir: os.tmpdir() }) },
                    constants: { URL_MAIN: "http://127.0.0.1:0", WINDOW_ORIGIN: "https://127.0.0.1", DEFAULT_TITLE: "Antigravity" },
                    windowState: { MIN_WINDOW_WIDTH: 800, MIN_WINDOW_HEIGHT: 600, resolveInitialWindowState: () => ({ width: 1280, height: 800 }), trackWindowState() {} },
                    utils: {
                        isMacOS: () => false, isWindows: () => true, getLocalHubWindows: () => [], getAllHubWebContents: () => [],
                        getHubCurtainColor: () => "#0c0e14", buildHubCurtainDataUrl: (c) => `data:text/html,${c}`,
                        registerTabHostWindow() {}, registerWindowWebContents() {}, unregisterWindowWebContents() {}, registerAccountTabWebContents() {},
                        setActiveHubViewForWindow() {}, clearActiveHubViewForWindow() {}, setTabBarHeightForWindow() {}, setShowQuitConfirmation() {},
                        setHubSurfaceTransparent() {}, isHubSurfaceTransparent: () => false,
                        buildAppUrl: (_port, prof) => `https://127.0.0.1:55550/?profile=${prof || "default"}`, createMenu: () => ({}),
                    },
                    authBootstrap: {
                        mintBootstrapTokenForInstance: async () => "btok55",
                        withBootstrapTokenFragment: (u) => u, redactUrlTokens: (u) => u,
                        buildBootstrapEntryUrl: (u) => u, buildAuthenticatedWindowUrl: (u) => u, buildLsRestartWindowUrl: (u) => u,
                    },
                    customScheme: { registerCustomSchemeHandlersForSession() {} },
                    externalUrl: { isSameOrigin: () => true, openExternalSafely: async () => {} },
                    debugConsole: { isDebugConsoleEnabled: () => false },
                    keybindings: { registerKeybindings() {} }, previewViewers: { registerPreviewViewer() {} },
                    wsl: { getActiveWslDistro: () => "" }, mainActuator: { startMainActuatorClient() {}, stopMainActuatorClient() {} },
                    wallpaperEngine: {
                        readAppearanceConfig: () => ({ bgMode: "wallpaper", themeMode: "dark", showTopTabBar: true }),
                        ensureLocalServer() {}, getLocalServerPort: () => 55550, getLocalServerToken: () => "tok55", getShellServerToken: () => "stok55",
                        attachWallpaperCspToSession() {}, injectWallpaperUi: () => Promise.resolve(), invalidateInjectedCssForWebContents() {},
                    },
                    languageServer: {
                        setupLocalCertTrustForSession() {}, clearActiveProfileServer() {}, stopProfileServer: async () => ({ ok: true }), setActiveProfileServer() {},
                        mintBootstrapTokenForInstance: async () => "btok55",
                        ensureProfileServer: async (id) => { launchOrder55.push(id); return { port: 55550, csrf: "csrf_" + id }; },
                        getActiveProfileServer: () => "acc1", onLsRestart: () => () => {}, onLsExited: () => () => {},
                        syncProfileProxyIfNeeded: async () => ({ changed: false }),
                    },
                    proxyForwarding: { resolveExternalProxy: async () => null },
                    wcvRegistry: { entries: new Map() },
                });

                const win55 = await tm55.createMainTabWindow(null, { initialAccountId: "acc1", initialOpenIds: ["acc1", "acc2"], show: true });
                await tm55.openOrActivateAccount("acc1");
                await tm55.openOrActivateAccount("acc2", { activate: false });

                const wc1 = tm55.getTabWebContents("acc1");
                const wc2 = tm55.getTabWebContents("acc2");
                const view1 = viewsByUrl55.find((x) => x.view.webContents.id === wc1.id)?.view;
                const view2 = viewsByUrl55.find((x) => x.view.webContents.id === wc2.id)?.view;
                const children55 = win55.contentView.children;
                assert(children55.indexOf(view2) > children55.indexOf(view1), `Cold background view must insert above earlier tabs (not occluded at index 1): idx2=${children55.indexOf(view2)}, idx1=${children55.indexOf(view1)}`);
                assert.strictEqual((throttleByWc55.get(wc2.id) || []).slice(-1)[0], false, "Cold background tab must start unthrottled during hydration");

                throttleByWc55.set(wc2.id, []);
                await dispatchUiReady55("acc2", { view: "tab", profile: "acc2", reason: "timeout-fallback", domReady: false });
                assert.strictEqual((throttleByWc55.get(wc2.id) || []).length, 0, "timeout-fallback with domReady:false must NOT re-throttle hydrating background tab prematurely");

                await dispatchUiReady55("acc2", { view: "tab", profile: "acc2", reason: "veil-dom-mounted", domReady: true });
                assert.strictEqual((throttleByWc55.get(wc2.id) || []).slice(-1)[0], true, "veil-dom-mounted with domReady:true must re-throttle still-inactive background tab cleanly");

                // Restore gate test (fresh tabManager instance since closeAllViewsForQuit sets _isQuitting=true):
                // restoreAccountTabs holds background launch on timeout-fallback(domReady:false) and proceeds immediately on veil-dom-mounted(domReady:true)
                await tm55.closeAllViewsForQuit();
                delete require.cache[tmPath55];
                const tm55b = require(tmPath55);
                tm55b.setHostDeps({
                    accounts: {
                        getAccountsSnapshot: () => ({ accounts: [...accMap55.values()] }),
                        getRawAccountById: (id) => accMap55.get(id) || null,
                        getAccountById: (id) => accMap55.get(id) || null,
                        repairAccountIsolation: async () => ({ ok: true }),
                        loadRawAccounts: () => [...accMap55.values()], loadAccounts: () => [...accMap55.values()],
                        updateRuntimeState() {}, emitAccountsChanged() {}, saveTabSessionState() {}, recordUsageEvent() {},
                    },
                    paths: { getUserDataDir: () => os.tmpdir(), isDefaultProfileIsolated: () => false, resolveAccountPaths: () => ({ userDataDir: os.tmpdir(), lsStateDir: os.tmpdir() }) },
                    constants: { URL_MAIN: "http://127.0.0.1:0", WINDOW_ORIGIN: "https://127.0.0.1", DEFAULT_TITLE: "Antigravity" },
                    windowState: { MIN_WINDOW_WIDTH: 800, MIN_WINDOW_HEIGHT: 600, resolveInitialWindowState: () => ({ width: 1280, height: 800 }), trackWindowState() {} },
                    utils: {
                        isMacOS: () => false, isWindows: () => true, getLocalHubWindows: () => [], getAllHubWebContents: () => [],
                        getHubCurtainColor: () => "#0c0e14", buildHubCurtainDataUrl: (c) => `data:text/html,${c}`,
                        registerTabHostWindow() {}, registerWindowWebContents() {}, unregisterWindowWebContents() {}, registerAccountTabWebContents() {},
                        setActiveHubViewForWindow() {}, clearActiveHubViewForWindow() {}, setTabBarHeightForWindow() {}, setShowQuitConfirmation() {},
                        setHubSurfaceTransparent() {}, isHubSurfaceTransparent: () => false,
                        buildAppUrl: (_port, prof) => `https://127.0.0.1:55550/?profile=${prof || "default"}`, createMenu: () => ({}),
                    },
                    authBootstrap: {
                        mintBootstrapTokenForInstance: async () => "btok55",
                        withBootstrapTokenFragment: (u) => u, redactUrlTokens: (u) => u,
                        buildBootstrapEntryUrl: (u) => u, buildAuthenticatedWindowUrl: (u) => u, buildLsRestartWindowUrl: (u) => u,
                    },
                    customScheme: { registerCustomSchemeHandlersForSession() {} },
                    externalUrl: { isSameOrigin: () => true, openExternalSafely: async () => {} },
                    debugConsole: { isDebugConsoleEnabled: () => false },
                    keybindings: { registerKeybindings() {} }, previewViewers: { registerPreviewViewer() {} },
                    wsl: { getActiveWslDistro: () => "" }, mainActuator: { startMainActuatorClient() {}, stopMainActuatorClient() {} },
                    wallpaperEngine: {
                        readAppearanceConfig: () => ({ bgMode: "wallpaper", themeMode: "dark", showTopTabBar: true }),
                        ensureLocalServer() {}, getLocalServerPort: () => 55550, getLocalServerToken: () => "tok55", getShellServerToken: () => "stok55",
                        attachWallpaperCspToSession() {}, injectWallpaperUi: () => Promise.resolve(), invalidateInjectedCssForWebContents() {},
                    },
                    languageServer: {
                        setupLocalCertTrustForSession() {}, clearActiveProfileServer() {}, stopProfileServer: async () => ({ ok: true }), setActiveProfileServer() {},
                        mintBootstrapTokenForInstance: async () => "btok55",
                        ensureProfileServer: async (id) => { launchOrder55.push(id); return { port: 55550, csrf: "csrf_" + id }; },
                        getActiveProfileServer: () => "acc1", onLsRestart: () => () => {}, onLsExited: () => () => {},
                        syncProfileProxyIfNeeded: async () => ({ changed: false }),
                    },
                    proxyForwarding: { resolveExternalProxy: async () => null },
                    wcvRegistry: { entries: new Map() },
                });
                launchOrder55.length = 0;
                await tm55b.createMainTabWindow(null, { initialAccountId: "acc1", initialOpenIds: ["acc1", "acc2"], show: true });
                const restoreProm55 = tm55b.restoreAccountTabs(["acc1", "acc2"], { activeId: "acc1", bgGraceMs: 600 });
                await new Promise((r) => setTimeout(r, 20));
                await dispatchUiReady55("acc1", { view: "tab", profile: "acc1", reason: "timeout-fallback", domReady: false });
                await new Promise((r) => setTimeout(r, 20));
                assert.deepStrictEqual(launchOrder55, ["acc1"], `restoreAccountTabs must NOT release background tab on domReady:false timeout-fallback (got ${launchOrder55.join(",")})`);
                await dispatchUiReady55("acc1", { view: "tab", profile: "acc1", reason: "veil-dom-mounted", domReady: true });
                const res55 = await restoreProm55;
                assert.strictEqual(res55.ok, true);
                assert.deepStrictEqual(launchOrder55, ["acc1", "acc2"], "restoreAccountTabs must launch acc2 immediately once primary acc1 confirms domReady:true");
                await tm55b.closeAllViewsForQuit();
            } finally {
                Module._load = prevLoad55;
                delete require.cache[tmPath55];
                try { bootstrap55.registerService?.("tabManager", prevTmSvc55 || null); } catch {}
            }
        }

        // ---- [56/56] Higher-index tab syncs __agySyncParallaxImmediate before setVisible(true) & postShow omits parallax rollback ----
        {
            console.log("[56/56] Testing above-occluder __agySyncParallaxImmediate pre-show ordering & postShow parallax omission...");
            const tmPath56 = path.join(ROOT, "customization/agy/services/tabManager.js");
            const tmSrc56 = fs.readFileSync(tmPath56, "utf8");
            assert(
                tmSrc56.includes("__agySyncParallaxImmediate") &&
                tmSrc56.includes("if (!extraDetail?.postShow)"),
                "tabManager must pre-snap parallax via __agySyncParallaxImmediate before exposing higher-z view and omit parallax on postShow wake"
            );
            const rtSrc56 = fs.readFileSync(path.join(ROOT, "customization/agy/renderer/scripts/themeRuntime.js"), "utf8");
            const pkSrc56 = fs.readFileSync(path.join(ROOT, "customization/agy/shell/picker.js"), "utf8");
            assert(
                rtSrc56.includes("window.__agySyncParallaxImmediate") &&
                pkSrc56.includes("window.__agySyncParallaxImmediate"),
                "themeRuntime.js and picker.js must both implement window.__agySyncParallaxImmediate"
            );
            // Inspect ordering inside preSyncTargetViewBeforeShow
            const preSyncFn56 = tmSrc56.slice(
                tmSrc56.indexOf("async function preSyncTargetViewBeforeShow"),
                tmSrc56.indexOf("function showPicker(")
            );
            const immPos = preSyncFn56.indexOf("__agySyncParallaxImmediate");
            const visPos = preSyncFn56.indexOf("setViewVisibleIfChanged(view, true)", preSyncFn56.indexOf("else if (canTransparentPrepaintAbove)"));
            assert(immPos > 0 && visPos > immPos, "canTransparentPrepaintAbove must await __agySyncParallaxImmediate strictly BEFORE setViewVisibleIfChanged(view, true)");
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
