"""
Process Guard and File Lock Checker for Antigravity.
Ensures Antigravity and language_server processes are terminated cleanly
on both Windows and Linux before attempting atomic file replacements.
"""

import os
import signal
import sys
import time
import subprocess
from typing import List, Tuple

WINDOWS_TARGETS = {"antigravity.exe", "language_server.exe", "language_server_windows_x64.exe"}
LINUX_TARGETS = {
    "antigravity",
    "antigravity-bin",
    "language_server",
    "language_server_linux_x64",
    "language_server_linux_arm64",
}
PATCHER_HINTS = (
    "ave-maria-patcher",
    "antigravitypatcher",
    "antigravity-patcher",
    "patcher_core",
    "patch-linux",
)


def _is_patcher_text(text: str) -> bool:
    low = (text or "").lower()
    return any(h in low for h in PATCHER_HINTS)


def _extract_argv0(cmdline_bytes: bytes) -> str:
    if not cmdline_bytes:
        return ""
    argv0 = cmdline_bytes.split(b"\x00", 1)[0]
    return argv0.decode("utf-8", errors="replace")


def _norm_compare_path(p: str) -> str:
    if not p:
        return ""
    norm = os.path.abspath(p)
    if norm.startswith("\\\\?\\"):
        norm = norm[4:]
    norm = os.path.normcase(norm).rstrip("\\/")
    return norm


def _is_exe_under_install_dir(exe_path: str, install_dir: str) -> bool:
    """Returns True if `exe_path` resides inside `install_dir` (case-insensitive on Windows)."""
    target_dir = _norm_compare_path(install_dir)
    proc_exe = _norm_compare_path(exe_path)
    if not target_dir:
        return True
    if not proc_exe:
        return False
    return proc_exe == target_dir or proc_exe.startswith(target_dir + os.path.sep)


def _get_windows_process_exe_path(pid: int) -> str:
    try:
        import ctypes
        PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
        k32 = ctypes.windll.kernel32
        handle = k32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, int(pid))
        if not handle:
            return ""
        try:
            buf_len = ctypes.c_ulong(1024)
            buf = ctypes.create_unicode_buffer(1024)
            if k32.QueryFullProcessImageNameW(handle, 0, buf, ctypes.byref(buf_len)):
                return buf.value
        finally:
            k32.CloseHandle(handle)
    except Exception:
        pass
    return ""


def get_running_antigravity_pids(ag_dir: str = "") -> List[Tuple[int, str]]:
    """Returns list of (PID, ProcessName) for active Antigravity components (optionally scoped to `ag_dir`)."""
    found: List[Tuple[int, str]] = []
    scope_dir = (ag_dir or "").strip()

    if sys.platform == "win32":
        try:
            output = subprocess.check_output(
                ["tasklist", "/FO", "CSV", "/NH"],
                encoding="utf-8",
                errors="replace",
            )
            self_pid = os.getpid()
            for line in output.splitlines():
                parts = [p.strip(' "') for p in line.split('","')]
                if len(parts) >= 2:
                    pname = parts[0].lower()
                    if pname in WINDOWS_TARGETS:
                        try:
                            pid = int(parts[1])
                            if pid == self_pid:
                                continue
                            if scope_dir:
                                exe_path = _get_windows_process_exe_path(pid)
                                if exe_path and not _is_exe_under_install_dir(exe_path, scope_dir):
                                    continue
                            found.append((pid, parts[0]))
                        except ValueError:
                            pass
        except Exception:
            pass
    elif sys.platform.startswith("linux"):
        self_pid = os.getpid()
        try:
            proc_entries = os.listdir("/proc")
        except OSError:
            return found

        for entry in proc_entries:
            if not entry.isdigit():
                continue
            pid = int(entry)
            if pid == self_pid:
                continue
            proc_dir = os.path.join("/proc", entry)
            try:
                with open(os.path.join(proc_dir, "cmdline"), "rb") as f:
                    argv0 = _extract_argv0(f.read())
            except OSError:
                argv0 = ""
            if _is_patcher_text(argv0):
                continue

            matched = None
            exe_path = ""
            try:
                exe_path = os.readlink(os.path.join(proc_dir, "exe"))
                if _is_patcher_text(exe_path):
                    continue
                base = os.path.basename(exe_path)
                if base.endswith(" (deleted)"):
                    base = base[:-10]
                if base.lower() in LINUX_TARGETS:
                    matched = base
            except OSError:
                pass

            if not matched:
                try:
                    with open(os.path.join(proc_dir, "comm"), "r", encoding="utf-8", errors="replace") as f:
                        comm = f.read().strip()
                    if comm.lower() in LINUX_TARGETS:
                        matched = comm
                except OSError:
                    pass

            if matched:
                if scope_dir and exe_path:
                    clean_exe = exe_path[:-10] if exe_path.endswith(" (deleted)") else exe_path
                    if not _is_exe_under_install_dir(clean_exe, scope_dir):
                        continue
                found.append((pid, matched))

    return found


def terminate_antigravity_processes(timeout_sec: float = 4.0, ag_dir: str = "") -> bool:
    """Gracefully requests termination, then force kills if still running."""
    pids = get_running_antigravity_pids(ag_dir=ag_dir)
    if not pids:
        return True

    if sys.platform == "win32":
        start = time.time()
        while True:
            current = get_running_antigravity_pids(ag_dir=ag_dir)
            if not current:
                return True
            for pid, _ in current:
                try:
                    subprocess.run(
                        ["taskkill", "/F", "/T", "/PID", str(pid)],
                        stdout=subprocess.DEVNULL,
                        stderr=subprocess.DEVNULL,
                        check=False,
                    )
                except Exception:
                    pass
            if time.time() - start >= timeout_sec:
                return len(get_running_antigravity_pids(ag_dir=ag_dir)) == 0
            time.sleep(0.2)

    if sys.platform.startswith("linux"):
        for pid, _ in pids:
            try:
                os.kill(pid, signal.SIGTERM)
            except OSError:
                pass

        soft_wait = min(2.5, timeout_sec * 0.6)
        start = time.time()
        while time.time() - start < soft_wait:
            if not get_running_antigravity_pids(ag_dir=ag_dir):
                return True
            time.sleep(0.2)

        remaining = get_running_antigravity_pids(ag_dir=ag_dir)
        if remaining:
            for pid, _ in remaining:
                try:
                    os.kill(pid, signal.SIGKILL)
                except OSError:
                    pass
            while time.time() - start < timeout_sec:
                if not get_running_antigravity_pids(ag_dir=ag_dir):
                    return True
                time.sleep(0.2)
        return len(get_running_antigravity_pids(ag_dir=ag_dir)) == 0

    return True


def wait_for_file_unlock(filepath: str, max_retries: int = 15, delay_sec: float = 0.3) -> bool:
    """Checks whether the file can be opened for read/write without access violations."""
    if not os.path.exists(filepath):
        return True

    if sys.platform != "win32":
        # POSIX allows atomic rename over open files once processes are stopped;
        # avoid false negatives on root-owned files before elevation.
        parent = os.path.dirname(filepath) or "."
        if not os.access(parent, os.W_OK):
            return True

    for _ in range(max_retries):
        if sys.platform == "win32":
            try:
                import ctypes
                GENERIC_READ = 0x80000000
                GENERIC_WRITE = 0x40000000
                OPEN_EXISTING = 3
                INVALID_HANDLE_VALUE = ctypes.c_void_p(-1).value
                handle = ctypes.windll.kernel32.CreateFileW(
                    filepath,
                    GENERIC_READ | GENERIC_WRITE,
                    0,  # Exclusive access (share_mode = 0)
                    None,
                    OPEN_EXISTING,
                    0,
                    None,
                )
                if handle != INVALID_HANDLE_VALUE and handle != 0:
                    ctypes.windll.kernel32.CloseHandle(handle)
                    return True
            except Exception:
                pass
            time.sleep(delay_sec)
            continue

        try:
            with open(filepath, "r+b"):
                return True
        except (IOError, PermissionError):
            time.sleep(delay_sec)

    return False
