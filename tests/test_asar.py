"""
Test Suite: ASAR Reader and Packer Integrity
"""

import os
import json
import struct
import unittest
import tempfile
import hashlib

from patcher_core.asar_engine import AsarArchive, pack_asar_from_dict, pack_asar_from_entries, compute_file_integrity
from patcher_core.engine import _merge_json_file, _PatchLock, PatchEngine, _normalize_lock_dir


class TestAsarEngine(unittest.TestCase):
    def setUp(self):
        self.test_dir = tempfile.mkdtemp()
        self.sample_files = {
            "dist/main.js": b"console.log('main');\n" * 50,
            "dist/utils.js": b"exports.add = (a, b) => a + b;\n",
            "package.json": b'{"name": "test-app", "version": "1.0.0"}',
            "nested/deep/file.txt": b"deep nested content" * 1000,
        }
        self.asar_path = os.path.join(self.test_dir, "test.asar")
        pack_asar_from_dict(self.sample_files, self.asar_path)

    def tearDown(self):
        import shutil
        shutil.rmtree(self.test_dir, ignore_errors=True)

    def test_asar_creation_and_listing(self):
        archive = AsarArchive(self.asar_path)
        files = archive.list_files()
        self.assertEqual(len(files), 4)
        for expected in self.sample_files:
            self.assertIn(expected, files)

    def test_file_extraction_fidelity(self):
        archive = AsarArchive(self.asar_path)
        for path, original_data in self.sample_files.items():
            extracted = archive.extract_file(path)
            self.assertEqual(extracted, original_data, f"Data mismatch in {path}")

    def test_integrity_blocks(self):
        large_data = b"A" * (5 * 1024 * 1024)  # 5 MB > 4 MB block size
        integrity = compute_file_integrity(large_data)
        self.assertEqual(integrity["algorithm"], "SHA256")
        self.assertEqual(len(integrity["blocks"]), 2)
        self.assertEqual(integrity["hash"], hashlib.sha256(large_data).hexdigest())

    def test_rejects_truncated_asar_payload(self):
        raw = open(self.asar_path, "rb").read()
        trunc_path = os.path.join(self.test_dir, "truncated.asar")
        with open(trunc_path, "wb") as f:
            f.write(raw[:-500])
        arc = AsarArchive(trunc_path)
        with self.assertRaises(EOFError):
            arc.verify_structural_bounds()
        with self.assertRaises(EOFError):
            arc.read_all_entries()

    def test_rejects_zip_slip_traversal(self):
        evil_json = json.dumps({"files": {"..": {"size": 3, "offset": "0"}}}).encode("utf-8")
        pad = (4 - (len(evil_json) % 4)) % 4
        total_size = len(evil_json) + pad + 8
        payload_size = total_size - 4
        evil_asar = os.path.join(self.test_dir, "evil.asar")
        with open(evil_asar, "wb") as f:
            f.write(struct.pack("<IIII", 4, total_size, payload_size, len(evil_json)))
            f.write(evil_json + (b"\x00" * pad) + b"pwn")
        arc = AsarArchive(evil_asar)
        with self.assertRaises(ValueError):
            arc.verify_structural_bounds()
        with self.assertRaises(ValueError):
            arc.extract_all(os.path.join(self.test_dir, "out"))

    def test_merge_json_preserves_corrupt_file_and_lock_guard(self):
        corrupt_cfg = os.path.join(self.test_dir, "agy_appearance.json")
        with open(corrupt_cfg, "w", encoding="utf-8") as f:
            f.write("{corrupt json")
        _merge_json_file(corrupt_cfg, {"lang": "ru"})
        self.assertEqual(open(corrupt_cfg, "r", encoding="utf-8").read(), "{corrupt json")
        self.assertTrue(os.path.exists(corrupt_cfg + ".corrupt"))

        # Exclusive lockfile prevents concurrent runs
        with _PatchLock(self.test_dir, writable=True):
            with self.assertRaises(RuntimeError):
                with _PatchLock(self.test_dir, writable=True):
                    pass
        # Re-acquiring after release succeeds
        with _PatchLock(self.test_dir, writable=True):
            pass

    def test_get_status_reports_corrupted_for_broken_asar(self):
        from patcher_core.engine import PatchEngine

        fake_ag = os.path.join(self.test_dir, "fake_ag")
        res_dir = os.path.join(fake_ag, "resources")
        os.makedirs(res_dir, exist_ok=True)
        with open(os.path.join(res_dir, "app.asar"), "wb") as f:
            f.write(b"broken asar bytes")
        with open(os.path.join(res_dir, "app.asar.orig"), "wb") as f:
            f.write(b"backup placeholder")
        repo_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        eng = PatchEngine(fake_ag, os.path.join(repo_root, "customization"))
        st = eng.get_status()
        self.assertEqual(st["status"], "corrupted", "Corrupt app.asar must report 'corrupted', not 'restored'")

    def test_rejects_missing_root_files_bad_size_and_path_collision(self):
        # 1. Header missing root "files" object must raise ValueError
        bad_root = os.path.join(self.test_dir, "missing_root_files.asar")
        hdr_json = b'{"other":{}}'
        pad = (4 - (len(hdr_json) % 4)) % 4
        padded = hdr_json + (b"\x00" * pad)
        total = len(padded) + 8
        with open(bad_root, "wb") as f:
            f.write(struct.pack("<IIII", 4, total, total - 4, len(hdr_json)))
            f.write(padded)
        with self.assertRaises(ValueError):
            AsarArchive(bad_root).read_header()

        # 2. Invalid/negative size field must fail strictly (never coerced to 0)
        bad_size = os.path.join(self.test_dir, "bad_size.asar")
        sz_json = b'{"files":{"a.txt":{"size":-5,"offset":"0"}}}'
        sz_pad = (4 - (len(sz_json) % 4)) % 4
        sz_padded = sz_json + (b"\x00" * sz_pad)
        sz_total = len(sz_padded) + 8
        with open(bad_size, "wb") as f:
            f.write(struct.pack("<IIII", 4, sz_total, sz_total - 4, len(sz_json)))
            f.write(sz_padded)
        with self.assertRaises(ValueError):
            AsarArchive(bad_size).verify_structural_bounds()

        # 3. File vs directory prefix collision ("a" and "a/b") must be rejected
        coll_path = os.path.join(self.test_dir, "collision.asar")
        with self.assertRaises(ValueError):
            pack_asar_from_entries(
                {
                    "a": {"kind": "packed", "data": b"file", "executable": False},
                    "a/b": {"kind": "packed", "data": b"nested", "executable": False},
                },
                coll_path,
            )

    def test_dry_run_bounds_and_restore_protects_updated_stock(self):
        from unittest import mock

        ag_dir = os.path.join(self.test_dir, "ag_inst")
        res_dir = os.path.join(ag_dir, "resources")
        os.makedirs(res_dir, exist_ok=True)
        orig_asar = os.path.join(res_dir, "app.asar.orig")
        live_asar = os.path.join(res_dir, "app.asar")
        manifest_path = os.path.join(res_dir, "agy_patch_manifest.json")

        # 1. Truncated archive fails dry_run_validate even when header is intact
        pack_asar_from_dict(
            {"package.json": b'{"version":"1.0.0"}', "dist/main.js": b"A" * 2048},
            live_asar,
        )
        raw = open(live_asar, "rb").read()
        with open(live_asar, "wb") as f:
            f.write(raw[:-512])
        repo_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        eng = PatchEngine(ag_dir, os.path.join(repo_root, "customization"))
        dry_ok, _dry_errs = eng.dry_run_validate()
        self.assertFalse(dry_ok, "Truncated ASAR must fail dry_run_validate")

        # 2. If live app.asar was auto-updated to newer stock, restore_original must NOT downgrade it with old .orig
        pack_asar_from_dict({"package.json": b'{"version":"1.0.0"}', "dist/main.js": b"stock v1"}, orig_asar)
        pack_asar_from_dict({"package.json": b'{"version":"2.99.0"}', "dist/main.js": b"stock v2"}, live_asar)
        with open(manifest_path, "w", encoding="utf-8") as f:
            json.dump({"version": "2.35.0"}, f)

        with mock.patch("patcher_core.engine.terminate_antigravity_processes", return_value=True):
            self.assertTrue(eng.restore_original())

        live_pkg = json.loads(AsarArchive(live_asar).extract_file("package.json").decode("utf-8"))
        self.assertEqual(live_pkg["version"], "2.99.0", "Newer stock ASAR must not be downgraded to old backup")
        self.assertFalse(os.path.exists(manifest_path), "Stale patch manifest should be cleaned up")

        # 3. Corrupt live app.asar with intact .orig recovers from .orig
        with open(live_asar, "wb") as f:
            f.write(b"corrupted bytes")
        pack_asar_from_dict({"package.json": b'{"version":"1.5.0"}', "dist/main.js": b"clean orig"}, orig_asar)
        with mock.patch("patcher_core.engine.terminate_antigravity_processes", return_value=True):
            self.assertTrue(eng.restore_original())
        recovered_pkg = json.loads(AsarArchive(live_asar).extract_file("package.json").decode("utf-8"))
        self.assertEqual(recovered_pkg["version"], "1.5.0")

    def test_sync_user_configs_preserves_paused_and_sets_custom_wallpapers(self):
        from unittest import mock

        ag_dir = os.path.join(self.test_dir, "ag_cfg")
        cfg_dir = os.path.join(self.test_dir, "user_cfg")
        cust_dir = os.path.join(self.test_dir, "isolated_repo", "customization")
        os.makedirs(os.path.join(ag_dir, "resources"), exist_ok=True)
        os.makedirs(cfg_dir, exist_ok=True)
        os.makedirs(cust_dir, exist_ok=True)
        appearance_file = os.path.join(cfg_dir, "agy_appearance.json")
        with open(appearance_file, "w", encoding="utf-8") as f:
            json.dump({"paused": True, "dim": 0.42}, f)

        eng = PatchEngine(ag_dir, cust_dir)
        with mock.patch("patcher_core.engine.get_antigravity_config_dir", return_value=cfg_dir), \
             mock.patch("patcher_core.engine._can_write_dir", return_value=False):
            eng.sync_user_configs(wallpaper_dir="", enabled_modules={"wallpaper": True})

        saved = json.loads(open(appearance_file, "r", encoding="utf-8").read())
        self.assertTrue(saved["paused"], "Existing user 'paused: true' must be preserved on patch update")
        self.assertNotIn("enabled", saved, "Dead key 'enabled' must not be written")
        self.assertNotIn("wallpaperEnabled", saved, "Dead key 'wallpaperEnabled' must not be written")
        self.assertTrue(os.path.isdir(os.path.join(cfg_dir, "custom_wallpapers")), "Fallback custom_wallpapers dir must be created when install root is read-only")

        # User choices (EN lang, showPlayer=False, showContextRing=False, showTopTabBar=False) survive re-patch when modules stay enabled
        extras_file = os.path.join(cfg_dir, "agy_extras_settings.json")
        with open(extras_file, "w", encoding="utf-8") as f:
            json.dump({"lang": "en", "showPlayer": False, "showContextRing": False}, f)
        with open(appearance_file, "w", encoding="utf-8") as f:
            json.dump({"lang": "en", "showTopTabBar": False, "paused": True}, f)

        with mock.patch("patcher_core.engine.get_antigravity_config_dir", return_value=cfg_dir), \
             mock.patch("patcher_core.engine._can_write_dir", return_value=False):
            eng.sync_user_configs(wallpaper_dir="", enabled_modules={"wallpaper": True, "media": True, "i18n": True, "accounts": True, "context": True})

        saved_ex = json.loads(open(extras_file, "r", encoding="utf-8").read())
        saved_app = json.loads(open(appearance_file, "r", encoding="utf-8").read())
        self.assertEqual(saved_ex["lang"], "en", "User EN lang in agy_extras_settings.json must survive re-patch")
        self.assertFalse(saved_ex["showPlayer"], "User showPlayer=False must survive re-patch")
        self.assertFalse(saved_ex["showContextRing"], "User showContextRing=False must survive re-patch")
        self.assertEqual(saved_app["lang"], "en", "User EN lang in agy_appearance.json must survive re-patch")
        self.assertFalse(saved_app["showTopTabBar"], "User showTopTabBar=False must survive re-patch")
        self.assertTrue(saved_app["paused"], "User paused=true must survive re-patch")

        mod_state = json.loads(open(os.path.join(cfg_dir, "agy_modules_state.json"), "r", encoding="utf-8").read())
        self.assertEqual(
            mod_state,
            {
                "wallpaper": True,
                "media": True,
                "context": True,
                "i18n": True,
                "accounts": True,
            },
        )
        self.assertFalse(os.path.exists(os.path.join(cfg_dir, "agy_network.json")), "Patcher must not create agy_network.json")

        # Lock path normalization keeps slashes consistent
        self.assertEqual(
            _normalize_lock_dir(os.path.join(cfg_dir, "")),
            _normalize_lock_dir(cfg_dir),
        )

    def test_patch_lock_reaps_dead_pid_within_two_seconds(self):
        import time
        cfg_dir = os.path.join(self.test_dir, "lock_cfg")
        os.makedirs(cfg_dir, exist_ok=True)
        # Obtain canonical lockfile path by creating and releasing a lock first
        with _PatchLock(cfg_dir, writable=True) as lk:
            lock_path = lk.lock_path

        # Simulate crashed owner (dead PID) aged 3s -> must reap immediately
        with open(lock_path, "w", encoding="utf-8") as f:
            f.write("pid=999999\ncreated=1000\n")
        old_ts = time.time() - 3.0
        os.utime(lock_path, (old_ts, old_ts))
        with _PatchLock(cfg_dir, writable=True):
            self.assertTrue(os.path.exists(lock_path))

        # Live PID aged 3s must NOT be reaped
        with open(lock_path, "w", encoding="utf-8") as f:
            f.write(f"pid={os.getpid()}\ncreated=1000\n")
        os.utime(lock_path, (old_ts, old_ts))
        try:
            with self.assertRaises(RuntimeError):
                with _PatchLock(cfg_dir, writable=True):
                    pass
        finally:
            if os.path.exists(lock_path):
                os.unlink(lock_path)

    def test_is_system_protected_dir_and_wallpapers_fallback(self):
        cfg_dir = os.path.join(self.test_dir, "wp_cfg")
        os.makedirs(cfg_dir, exist_ok=True)
        if os.name == "nt":
            pf_dir = os.environ.get("ProgramFiles") or r"C:\Program Files"
            self.assertTrue(PatchEngine._is_system_protected_dir(os.path.join(pf_dir, "SomePatcher")))
        else:
            self.assertTrue(PatchEngine._is_system_protected_dir("/opt/ave-maria-patcher"))
            self.assertTrue(PatchEngine._is_system_protected_dir("/usr/share/ave-maria-patcher"))
        self.assertFalse(PatchEngine._is_system_protected_dir(self.test_dir))

    def test_sync_user_configs_creates_portable_user_config_and_pointer(self):
        from unittest import mock
        patcher_root = os.path.join(self.test_dir, "portable_patcher")
        cust_dir = os.path.join(patcher_root, "customization")
        ag_dir = os.path.join(self.test_dir, "ag_app")
        appdata_cfg = os.path.join(self.test_dir, "appdata_cfg")
        os.makedirs(cust_dir, exist_ok=True)
        os.makedirs(ag_dir, exist_ok=True)
        os.makedirs(appdata_cfg, exist_ok=True)

        # Pre-populate legacy configs in AppData including private agy_accounts.json
        with open(os.path.join(appdata_cfg, "agy_appearance.json"), "w", encoding="utf-8") as f:
            json.dump({"blur": 19, "accentRgb": "10, 200, 100"}, f)
        with open(os.path.join(appdata_cfg, "agy_extras_settings.json"), "w", encoding="utf-8") as f:
            json.dump({"showPlayer": False}, f)
        with open(os.path.join(appdata_cfg, "agy_accounts.json"), "w", encoding="utf-8") as f:
            json.dump({"accounts": [{"email": "private@example.com"}]}, f)

        eng = PatchEngine(ag_dir, cust_dir)
        with mock.patch("patcher_core.engine.get_antigravity_config_dir", return_value=appdata_cfg):
            eng.sync_user_configs(
                wallpaper_dir="",
                enabled_modules={"wallpaper": True, "media": True, "context": True, "i18n": True, "accounts": True},
            )

        user_cfg = os.path.join(patcher_root, "user_config")
        self.assertTrue(os.path.isdir(user_cfg), "sync_user_configs must create portable user_config/ next to customization/")
        self.assertFalse(os.path.exists(os.path.join(user_cfg, "agy_accounts.json")), "Private agy_accounts.json must NEVER be migrated into user_config/")

        migrated_app = json.loads(open(os.path.join(user_cfg, "agy_appearance.json"), "r", encoding="utf-8").read())
        migrated_ex = json.loads(open(os.path.join(user_cfg, "agy_extras_settings.json"), "r", encoding="utf-8").read())
        self.assertEqual(migrated_app["blur"], 19)
        self.assertEqual(migrated_app["accentRgb"], "10, 200, 100")
        self.assertFalse(migrated_ex["showPlayer"])

        pointer = json.loads(open(os.path.join(appdata_cfg, "wallpaper_config.json"), "r", encoding="utf-8").read())
        self.assertEqual(os.path.abspath(pointer.get("userConfigDir", "")), os.path.abspath(user_cfg))
        self.assertEqual(os.path.abspath(pointer.get("patcherRootDir", "")), os.path.abspath(patcher_root))

    def test_rejects_overlapping_asar_bomb_entries(self):
        bomb_path = os.path.join(self.test_dir, "bomb.asar")
        chunk_size = 65536
        files_map = {f"f{i}.bin": {"size": chunk_size, "offset": "0"} for i in range(500)}
        json_bytes = json.dumps({"files": files_map}, separators=(",", ":")).encode("utf-8")
        json_len = len(json_bytes)
        padding = (4 - (json_len % 4)) % 4
        padded_json = json_bytes + (b"\x00" * padding)
        total_size = len(padded_json) + 8
        payload_size = total_size - 4
        with open(bomb_path, "wb") as f:
            f.write(struct.pack("<IIII", 4, total_size, payload_size, json_len))
            f.write(padded_json)
            f.write(b"A" * chunk_size)

        arc = AsarArchive(bomb_path)
        with self.assertRaises(ValueError):
            arc.verify_structural_bounds()
        with self.assertRaises(ValueError):
            arc.read_all_entries()
        with self.assertRaises(ValueError):
            arc.extract_all(os.path.join(self.test_dir, "bomb_out"))

    def test_list_files_enforces_entry_count_limit(self):
        import patcher_core.asar_engine as ae
        asar_p = os.path.join(self.test_dir, "lim.asar")
        pack_asar_from_dict({f"f{i}.txt": b"x" for i in range(5)}, asar_p)
        arc = AsarArchive(asar_p)
        orig_limit = ae.MAX_ARCHIVE_ENTRIES
        ae.MAX_ARCHIVE_ENTRIES = 3
        try:
            with self.assertRaises(ValueError):
                arc.list_files()
        finally:
            ae.MAX_ARCHIVE_ENTRIES = orig_limit

    def test_dry_run_validate_handles_corrupt_orig_when_live_is_stock(self):
        from patcher_core.engine import PatchEngine
        cust_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "customization"))
        hooks_path = os.path.join(cust_dir, "hooks", "host-hooks.json")
        if not os.path.isfile(hooks_path):
            return
        with open(hooks_path, "r", encoding="utf-8") as f:
            hooks = json.load(f)
        ag_dir = os.path.join(self.test_dir, "ag_dry_eval")
        res_dir = os.path.join(ag_dir, "resources")
        files_map = {}
        for item in hooks["files"]:
            rel = item["target"]
            base = rel[len("dist/"):] if rel.startswith("dist/") else rel
            with open(os.path.join(cust_dir, "original_system", base), "rb") as sf:
                files_map[rel] = sf.read()
        os.makedirs(res_dir, exist_ok=True)
        pack_asar_from_dict(files_map, os.path.join(res_dir, "app.asar"))
        with open(os.path.join(res_dir, "app.asar.orig"), "wb") as f:
            f.write(b"corrupt_orig")
        eng = PatchEngine(ag_dir, cust_dir)
        ok, errs = eng.dry_run_validate()
        self.assertTrue(ok, f"dry_run_validate should validate live stock app.asar when .orig is corrupt: {errs}")


if __name__ == "__main__":
    unittest.main()
