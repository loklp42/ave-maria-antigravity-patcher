"use strict";

const path = require("path");

const SUITES = [
    "./behavior/test_core_contracts.js",
    "./behavior/test_theme_and_css.js",
    "./behavior/test_accounts_and_isolation.js",
    "./behavior/test_proxy_forwarding.js",
    "./behavior/test_media_and_lyrics.js",
    "./behavior/test_extras_privacy_i18n.js",
    "./behavior/test_shell_and_host_hooks.js",
];

let allSuitesCompleted = false;
process.on("beforeExit", () => {
    if (!allSuitesCompleted) {
        console.error("FATAL: Async test suite hung without settling!");
        process.exit(1);
    }
});

async function main() {
    for (const rel of SUITES) {
        const suite = require(path.join(__dirname, rel));
        await suite.run();
    }
    allSuitesCompleted = true;
    console.log("ALL MODULE BEHAVIOR TESTS PASSED!");
}

main().catch((err) => {
    allSuitesCompleted = true;
    console.error("ASYNC TEST FAILURE:", err);
    process.exit(1);
});
