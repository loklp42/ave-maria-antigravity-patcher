"""
Test Suite: Declarative Host-Hooks (`hooks/host-hooks.json`), Manifest Parity (`patch-manifest.json`),
and Rust/Python Engine Consistency.
"""

import json
import os
import re
import shutil
import subprocess
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
import sys

if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

from patcher_core import engine as py_engine


EXPECTED_HOST_HOOK_TARGETS = [
    "dist/paths.js",
    "dist/utils.js",
    "dist/customScheme.js",
    "dist/ipcHandlers.js",
    "dist/wcvBrowserRegistry.js",
    "dist/wcvIpcHandlers.js",
    "dist/languageServer.js",
    "dist/main.js",
    "dist/keybindings.js",
    "dist/windowState.js",
]


def _extract_rust_const_list(rs_source, const_name):
    m = re.search(rf"const\s+{const_name}\s*:\s*&\[&str\]\s*=\s*&\[(.*?)\];", rs_source, re.S)
    if not m:
        raise AssertionError(f"Could not find Rust const {const_name}")
    return re.findall(r'"([^"]+)"', m.group(1))


class TestPatchAnchors(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.cust_dir = os.path.join(ROOT, "customization")
        cls.orig_dir = os.path.join(cls.cust_dir, "original_system")
        cls.agy_dir = os.path.join(cls.cust_dir, "agy")
        cls.manifest_path = os.path.join(cls.cust_dir, "patch-manifest.json")
        cls.hooks_path = os.path.join(cls.cust_dir, "hooks", "host-hooks.json")
        cls.rust_patcher_path = os.path.join(ROOT, "patcher", "src-tauri", "src", "patcher.rs")
        cls.py_engine_path = os.path.join(ROOT, "patcher_core", "engine.py")

    def test_patch_manifest_and_engine_parity(self):
        self.assertTrue(os.path.isfile(self.manifest_path), "Missing customization/patch-manifest.json")
        manifest = json.loads(open(self.manifest_path, "r", encoding="utf-8").read())
        self.assertEqual(manifest.get("schemaVersion"), 2)
        self.assertEqual(manifest.get("markerFile"), "dist/agy/core/bootstrap.js")
        self.assertEqual(manifest.get("hooksFile"), "hooks/host-hooks.json")

        manifest_files = sorted(manifest.get("files") or [])
        disk_agy_files = []
        for cur, _dirs, filenames in os.walk(self.agy_dir):
            for fn in filenames:
                rel = os.path.relpath(os.path.join(cur, fn), self.agy_dir).replace("\\", "/")
                disk_agy_files.append(rel)
        disk_agy_files.sort()

        self.assertEqual(len(disk_agy_files), 44, f"Expected 44 files in customization/agy/, got {len(disk_agy_files)}")
        self.assertEqual(manifest_files, disk_agy_files, "patch-manifest.json must match all files in customization/agy/ 1:1")

        with open(self.rust_patcher_path, "r", encoding="utf-8") as f:
            rs_src = f.read()
        with open(self.py_engine_path, "r", encoding="utf-8") as f:
            py_src = f.read()

        rs_legacy = sorted(_extract_rust_const_list(rs_src, "LEGACY_AUTONOMOUS_MODULES"))
        py_legacy = sorted(py_engine.LEGACY_AUTONOMOUS_MODULES)
        self.assertEqual(rs_legacy, py_legacy, "LEGACY_AUTONOMOUS_MODULES mismatch between Rust and Python")

        for needle in (
            '"patch-manifest.json"',
            '"hooks/host-hooks.json"',
            '"dist/agy/core/bootstrap.js"',
            '"dist/agy_patch_manifest.json"',
            '"agy_modules_state.json"',
        ):
            self.assertIn(needle, rs_src, f"Rust patcher.rs missing {needle}")
            self.assertIn(needle, py_src, f"Python engine.py missing {needle}")

        self.assertNotIn("replace_default_wallpaper_dir", rs_src, "Legacy DEFAULT_WALLPAPER_DIR string replacement must be removed from patcher.rs")
        self.assertNotIn("_replace_default_wallpaper_dir", py_src, "Legacy DEFAULT_WALLPAPER_DIR string replacement must be removed from engine.py")

    def test_all_host_hooks_match_expected_count_and_compile(self):
        self.assertTrue(os.path.isfile(self.hooks_path), "Missing customization/hooks/host-hooks.json")
        hooks_spec = json.loads(open(self.hooks_path, "r", encoding="utf-8").read())
        file_entries = hooks_spec.get("files") or []
        targets = [f.get("target") for f in file_entries]
        self.assertEqual(sorted(targets), sorted(EXPECTED_HOST_HOOK_TARGETS), "host-hooks.json must cover exact 10 host files")

        req_count = sum(1 for f in file_entries if f.get("required", True) is True)
        opt_count = sum(1 for f in file_entries if f.get("required", True) is False)
        self.assertEqual(req_count, 8, "Expected 8 required host files")
        self.assertEqual(opt_count, 2, "Expected 2 defensive optional host files (keybindings, windowState)")

        node_bin = shutil.which("node")
        tmp_dir = tempfile.mkdtemp(prefix="agy_hooks_syntax_")
        try:
            for entry in file_entries:
                target = entry["target"]
                base = target.replace("dist/", "", 1)
                orig_path = os.path.join(self.orig_dir, base)
                self.assertTrue(os.path.isfile(orig_path), f"Missing stock fixture customization/original_system/{base}")
                hooks = entry.get("hooks") or []
                self.assertGreaterEqual(len(hooks), 1, f"{target} must declare at least 1 hook")
                for h in hooks:
                    self.assertEqual(h.get("expectedCount"), 1, f"{target} [{h.get('id')}] must strictly pin expectedCount=1")
                    self.assertIn(h.get("mode"), ("insert_before", "insert_after", "replace"))

                with open(orig_path, "r", encoding="utf-8") as f:
                    orig_text = f.read()

                transformed = py_engine.apply_host_hooks_to_text(orig_text, target, hooks)
                out_file = os.path.join(tmp_dir, base)
                with open(out_file, "w", encoding="utf-8", newline="\n") as wf:
                    wf.write(transformed)
                if node_bin:
                    subprocess.run([node_bin, "--check", out_file], check=True)
        finally:
            shutil.rmtree(tmp_dir, ignore_errors=True)

    def test_host_hooks_fail_fast_on_zero_or_multiple_matches(self):
        hook = [{"id": "t1", "mode": "replace", "anchor": "NEEDLE()", "expectedCount": 1, "code": "HOOKED()"}]

        # 0 matches -> strict ValueError
        with self.assertRaises(ValueError) as ctx_zero:
            py_engine.apply_host_hooks_to_text("function other() {}\n", "dist/sample.js", hook)
        self.assertIn("найдено 0", str(ctx_zero.exception))

        # 2 matches -> strict ValueError
        with self.assertRaises(ValueError) as ctx_dup:
            py_engine.apply_host_hooks_to_text("NEEDLE();\nNEEDLE();\n", "dist/sample.js", hook)
        self.assertIn("найдено 2", str(ctx_dup.exception))

        # Required missing entry fails, optional missing entry skips cleanly
        spec = {
            "files": [
                {"target": "dist/missing_opt.js", "required": False, "hooks": hook},
                {"target": "dist/missing_req.js", "required": True, "hooks": hook},
            ]
        }
        errs = py_engine.apply_host_hooks_to_entries({}, spec, validate_only=True)
        self.assertEqual(len(errs), 1)
        self.assertIn("dist/missing_req.js", errs[0])

    def test_sync_user_configs_recovers_off_to_on_without_stickiness(self):
        from unittest import mock

        tmp_dir = tempfile.mkdtemp(prefix="agy_py_cfg_roundtrip_")
        try:
            with open(os.path.join(tmp_dir, "agy_modules_state.json"), "w", encoding="utf-8") as f:
                json.dump({"wallpaper": False, "media": False, "context": False, "i18n": False, "accounts": False}, f)
            with open(os.path.join(tmp_dir, "agy_extras_settings.json"), "w", encoding="utf-8") as f:
                json.dump({"lang": "en", "showPlayer": False, "showContextRing": False}, f)
            with open(os.path.join(tmp_dir, "agy_appearance.json"), "w", encoding="utf-8") as f:
                json.dump({"lang": "en", "showTopTabBar": False, "paused": True}, f)

            eng = py_engine.PatchEngine(tmp_dir, os.path.join(ROOT, "customization"))
            with mock.patch.object(py_engine, "get_antigravity_config_dir", return_value=tmp_dir), \
                 mock.patch.object(eng, "resolve_custom_wallpapers_dir", return_value=os.path.join(tmp_dir, "custom_wallpapers")):
                all_on = {"wallpaper": True, "media": True, "context": True, "i18n": True, "accounts": True}
                eng.sync_user_configs(enabled_modules=all_on)
                extras = json.load(open(os.path.join(tmp_dir, "agy_extras_settings.json"), "r", encoding="utf-8"))
                app = json.load(open(os.path.join(tmp_dir, "agy_appearance.json"), "r", encoding="utf-8"))
                self.assertTrue(extras["showContextRing"])
                self.assertTrue(extras["showPlayer"])
                self.assertEqual(extras["lang"], "ru")
                self.assertEqual(app["lang"], "ru")
                self.assertTrue(app["showTopTabBar"])
                self.assertFalse(app["paused"])

                eng.sync_user_configs(enabled_modules={**all_on, "context": False})
                extras_after_off = json.load(open(os.path.join(tmp_dir, "agy_extras_settings.json"), "r", encoding="utf-8"))
                mod_after_off = json.load(open(os.path.join(tmp_dir, "agy_modules_state.json"), "r", encoding="utf-8"))
                self.assertTrue(extras_after_off["showContextRing"], "Python sync must not poison showContextRing on disable")
                self.assertFalse(mod_after_off["context"])

                # Legacy pre-_syncV upgrade: agy_modules_state.json already had context=True while showContextRing=False was stuck
                with open(os.path.join(tmp_dir, "agy_modules_state.json"), "w", encoding="utf-8") as f:
                    json.dump(all_on, f)
                with open(os.path.join(tmp_dir, "agy_extras_settings.json"), "w", encoding="utf-8") as f:
                    json.dump({"lang": "ru", "showPlayer": False, "showContextRing": False}, f)
                if os.path.exists(os.path.join(tmp_dir, "wallpaper_config.json")):
                    os.remove(os.path.join(tmp_dir, "wallpaper_config.json"))
                eng.sync_user_configs(enabled_modules=all_on)
                extras_healed = json.load(open(os.path.join(tmp_dir, "agy_extras_settings.json"), "r", encoding="utf-8"))
                self.assertTrue(extras_healed["showContextRing"], "Legacy upgrade without _syncV=2 must heal stuck showContextRing")
                self.assertTrue(extras_healed["showPlayer"], "Legacy upgrade without _syncV=2 must heal stuck showPlayer")
        finally:
            shutil.rmtree(tmp_dir, ignore_errors=True)

    def test_release_versioning_and_changelog_notes_separation(self):
        import importlib.util

        manifest = json.loads(open(self.manifest_path, "r", encoding="utf-8").read())
        target_ag = manifest.get("targetAntigravityVersion")
        self.assertTrue(target_ag, "patch-manifest.json must declare targetAntigravityVersion")
        self.assertEqual(target_ag, py_engine.DEFAULT_TARGET_ANTIGRAVITY_VERSION)

        eng = py_engine.PatchEngine("", self.cust_dir)
        st = eng.get_status()
        self.assertEqual(st.get("patcher_version"), py_engine.PATCHER_VERSION)
        self.assertEqual(st.get("target_antigravity_version"), target_ag)

        script_path = os.path.join(ROOT, ".github", "scripts", "prepare_release_notes.py")
        self.assertTrue(os.path.isfile(script_path), "Missing .github/scripts/prepare_release_notes.py")
        spec = importlib.util.spec_from_file_location("prepare_release_notes", script_path)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)

        changelog = open(os.path.join(ROOT, "CHANGELOG.md"), "r", encoding="utf-8").read()
        for tag in ("v2.2.0", "v2.1.0", "v2.0.0", "v1.1.0", "v1.0.0"):
            parsed = mod.parse_changelog_entry(changelog, tag)
            self.assertIsNotNone(parsed, f"CHANGELOG.md missing uniform entry for {tag}")
            title, body = parsed
            self.assertTrue(title.startswith(f"{tag} (AG "))
            self.assertLessEqual(len(title), 32, f"Release title too long for sidebar: {title}")
            self.assertTrue(body.startswith("### "), f"Release body must start with headline for {tag}")
            self.assertTrue(len(body.strip()) > 30, f"CHANGELOG.md entry body too short for {tag}")


if __name__ == "__main__":
    unittest.main()
