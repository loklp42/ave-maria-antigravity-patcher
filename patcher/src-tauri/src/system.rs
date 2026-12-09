//! Platform integration helpers for Windows and Linux installation discovery,
//! Steam Workshop path resolution, process termination, privilege escalation,
//! file manager launch, and theme hints.

use std::fs::{self, OpenOptions};
use std::path::{Path, PathBuf};
use std::process::Command;
#[cfg(target_os = "linux")]
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::OnceLock;
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

#[cfg(windows)]
use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ, KEY_WOW64_32KEY, KEY_WOW64_64KEY};
#[cfg(windows)]
use winreg::RegKey;

#[cfg(windows)]
use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
#[cfg(windows)]
use windows_sys::Win32::Security::{GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY};
#[cfg(windows)]
use windows_sys::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
};
#[cfg(windows)]
use windows_sys::Win32::System::Threading::{
    GetCurrentProcess, OpenProcess, OpenProcessToken, QueryFullProcessImageNameW, TerminateProcess,
    PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_TERMINATE,
};
#[cfg(windows)]
use windows_sys::Win32::UI::Shell::{ShellExecuteExW, SHELLEXECUTEINFOW};

#[derive(Debug, serde::Serialize, Clone)]
pub struct RunningProcess {
    pub pid: u32,
    pub name: String,
}

/// Resolves the active non-root user's home directory on Linux/Unix,
/// respecting `SUDO_USER` when launched via `sudo`.
#[cfg(unix)]
pub fn unix_user_home() -> Option<PathBuf> {
    if let Ok(sudo_user) = std::env::var("SUDO_USER") {
        let user = sudo_user.trim();
        if !user.is_empty() && user != "root" {
            if let Ok(passwd) = fs::read_to_string("/etc/passwd") {
                for line in passwd.lines() {
                    let mut parts = line.split(':');
                    if parts.next() == Some(user) {
                        // passwd fields: user:x:uid:gid:gecos:home:shell
                        if let Some(home) = parts.nth(4) {
                            let p = PathBuf::from(home);
                            if p.is_dir() {
                                return Some(p);
                            }
                        }
                    }
                }
            }
        }
    }
    std::env::var("HOME")
        .ok()
        .filter(|h| !h.trim().is_empty())
        .map(PathBuf::from)
}

static CONFIG_DIR_OVERRIDE: OnceLock<PathBuf> = OnceLock::new();

/// Pins the shared Antigravity config directory (e.g. preserved across Windows UAC elevation).
pub fn set_antigravity_config_dir_override(dir: PathBuf) {
    let _ = CONFIG_DIR_OVERRIDE.set(dir);
}

/// Returns the shared Antigravity config directory (`%APPDATA%\Antigravity` on Windows,
/// `$XDG_CONFIG_HOME/Antigravity` or `~/.config/Antigravity` on Linux).
pub fn get_antigravity_config_dir() -> Option<PathBuf> {
    if let Some(overridden) = CONFIG_DIR_OVERRIDE.get() {
        return Some(overridden.clone());
    }
    #[cfg(windows)]
    {
        std::env::var("APPDATA")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .map(|p| PathBuf::from(p).join("Antigravity"))
    }

    #[cfg(target_os = "macos")]
    {
        unix_user_home().map(|h| {
            h.join("Library")
                .join("Application Support")
                .join("Antigravity")
        })
    }

    #[cfg(target_os = "linux")]
    {
        let running_under_sudo = std::env::var("SUDO_USER")
            .map(|u| !u.trim().is_empty() && u.trim() != "root")
            .unwrap_or(false);
        if !running_under_sudo {
            if let Ok(xdg) = std::env::var("XDG_CONFIG_HOME") {
                if !xdg.trim().is_empty() {
                    return Some(PathBuf::from(xdg).join("Antigravity"));
                }
            }
        }
        unix_user_home().map(|h| h.join(".config").join("Antigravity"))
    }

    #[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
    {
        None
    }
}

/// Returns `(uid, gid)` of the invoking non-root user when running as effective root via `sudo`.
#[cfg(unix)]
pub fn unix_sudo_user_ids() -> Option<(u32, u32)> {
    if !is_effective_root() {
        return None;
    }
    let sudo_user = std::env::var("SUDO_USER").ok()?;
    let user = sudo_user.trim();
    if user.is_empty() || user == "root" {
        return None;
    }
    if let Ok(passwd) = fs::read_to_string("/etc/passwd") {
        for line in passwd.lines() {
            let mut parts = line.split(':');
            if parts.next() == Some(user) {
                let _pw = parts.next();
                if let (Some(uid_s), Some(gid_s)) = (parts.next(), parts.next()) {
                    if let (Ok(uid), Ok(gid)) = (uid_s.parse::<u32>(), gid_s.parse::<u32>()) {
                        return Some((uid, gid));
                    }
                }
            }
        }
    }
    let uid = std::env::var("SUDO_UID").ok()?.trim().parse::<u32>().ok()?;
    let gid = std::env::var("SUDO_GID").ok()?.trim().parse::<u32>().ok()?;
    Some((uid, gid))
}

#[cfg(target_os = "linux")]
fn is_effective_root() -> bool {
    if let Ok(status) = fs::read_to_string("/proc/self/status") {
        for line in status.lines() {
            if let Some(rest) = line.strip_prefix("Uid:") {
                if let Some(euid) = rest.split_whitespace().nth(1) {
                    return euid == "0";
                }
            }
        }
    }
    false
}

#[cfg(all(unix, not(target_os = "linux")))]
fn is_effective_root() -> bool {
    Command::new("id")
        .arg("-u")
        .output()
        .ok()
        .and_then(|o| String::from_utf8(o.stdout).ok())
        .map(|s| s.trim() == "0")
        .unwrap_or(false)
}

/// Applies original user ownership when the patcher runs elevated via `sudo` on Unix.
pub fn chown_if_sudo(path: &Path) {
    #[cfg(unix)]
    {
        if let Some((uid, gid)) = unix_sudo_user_ids() {
            if let Ok(meta) = fs::symlink_metadata(path) {
                if !meta.file_type().is_symlink() {
                    let _ = std::os::unix::fs::chown(path, Some(uid), Some(gid));
                }
            }
        }
    }
    #[cfg(not(unix))]
    {
        let _ = path;
    }
}

/// Creates `dir` recursively and hands ownership of created/target directories to `SUDO_USER` on Unix.
pub fn create_dir_all_for_sudo(dir: &Path) -> std::io::Result<()> {
    #[cfg(unix)]
    {
        let mut missing: Vec<PathBuf> = Vec::new();
        let mut cursor = Some(dir);
        while let Some(p) = cursor {
            if p.as_os_str().is_empty() || p.exists() {
                break;
            }
            missing.push(p.to_path_buf());
            cursor = p.parent();
        }
        fs::create_dir_all(dir)?;
        for p in missing.into_iter().rev() {
            chown_if_sudo(&p);
        }
        chown_if_sudo(dir);
        Ok(())
    }
    #[cfg(not(unix))]
    {
        fs::create_dir_all(dir)
    }
}

/// Checks whether a process with `pid` is currently alive (used for stale lock reaping).
pub fn is_pid_alive(pid: u32) -> bool {
    if pid == 0 {
        return false;
    }
    #[cfg(windows)]
    {
        unsafe {
            let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if snapshot == INVALID_HANDLE_VALUE {
                return true; // Fail safe: assume alive if snapshot fails
            }
            let mut pe: PROCESSENTRY32W = std::mem::zeroed();
            pe.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
            let mut found = false;
            if Process32FirstW(snapshot, &mut pe) != 0 {
                loop {
                    if pe.th32ProcessID == pid {
                        found = true;
                        break;
                    }
                    if Process32NextW(snapshot, &mut pe) == 0 {
                        break;
                    }
                }
            }
            CloseHandle(snapshot);
            found
        }
    }
    #[cfg(target_os = "linux")]
    {
        let proc_path = PathBuf::from(format!("/proc/{pid}"));
        if Path::new("/proc").is_dir() {
            match fs::read_to_string(proc_path.join("stat")) {
                Ok(stat) => {
                    if let Some(rparen) = stat.rfind(')') {
                        let state = stat[rparen + 1..].trim_start().chars().next();
                        return !matches!(state, Some('Z' | 'X' | 'x'));
                    }
                    true
                }
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => false,
                Err(_) => proc_path.exists(),
            }
        } else {
            Command::new("kill")
                .args(["-0", &pid.to_string()])
                .output()
                .map(|o| {
                    o.status.success()
                        || String::from_utf8_lossy(&o.stderr)
                            .to_lowercase()
                            .contains("not permitted")
                })
                .unwrap_or(true)
        }
    }
    #[cfg(all(unix, not(target_os = "linux")))]
    {
        Command::new("kill")
            .args(["-0", &pid.to_string()])
            .output()
            .map(|o| {
                o.status.success()
                    || String::from_utf8_lossy(&o.stderr)
                        .to_lowercase()
                        .contains("not permitted")
            })
            .unwrap_or(true)
    }
    #[cfg(not(any(windows, unix)))]
    {
        let _ = pid;
        true
    }
}

pub fn is_valid_antigravity_dir(dir: &Path) -> bool {
    !dir.as_os_str().is_empty() && dir.join("resources").join("app.asar").is_file()
}

#[cfg(target_os = "linux")]
fn find_in_path(bin_name: &str) -> Option<PathBuf> {
    let path_var = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path_var) {
        let candidate = dir.join(bin_name);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

#[cfg(target_os = "linux")]
fn resolve_dir_from_binary_or_wrapper(bin_path: &Path) -> Option<PathBuf> {
    let canonical = fs::canonicalize(bin_path).unwrap_or_else(|_| bin_path.to_path_buf());
    if let Some(parent) = canonical.parent() {
        if is_valid_antigravity_dir(parent) {
            return Some(parent.to_path_buf());
        }
        if let Some(grandparent) = parent.parent() {
            if is_valid_antigravity_dir(grandparent) {
                return Some(grandparent.to_path_buf());
            }
        }
    }

    // Community packages (e.g. Debian/Arch wrappers) sometimes install a tiny shell script
    // in /usr/bin/antigravity that execs /opt/Antigravity/antigravity or /usr/share/antigravity/...
    if let Ok(meta) = fs::metadata(&canonical) {
        if meta.len() < 16 * 1024 {
            if let Ok(text) = fs::read_to_string(&canonical) {
                if text.starts_with("#!") {
                    for token in text.split(|c: char| c.is_whitespace() || c == '"' || c == '\'') {
                        if token.starts_with('/') && token.to_lowercase().contains("antigravity") {
                            let p = PathBuf::from(token);
                            if is_valid_antigravity_dir(&p) {
                                return Some(p);
                            }
                            if let Some(parent) = p.parent() {
                                if is_valid_antigravity_dir(parent) {
                                    return Some(parent.to_path_buf());
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    None
}

#[cfg(target_os = "linux")]
fn resolve_dir_from_desktop_entries(home: Option<&Path>) -> Option<PathBuf> {
    let mut app_dirs = vec![
        PathBuf::from("/usr/share/applications"),
        PathBuf::from("/usr/local/share/applications"),
    ];
    if let Some(h) = home {
        app_dirs.push(h.join(".local").join("share").join("applications"));
    }

    for dir in app_dirs {
        let Ok(rd) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in rd.filter_map(|e| e.ok()) {
            let fname = entry.file_name().to_string_lossy().to_lowercase();
            if !fname.ends_with(".desktop") || !fname.contains("antigravity") {
                continue;
            }
            let Ok(content) = fs::read_to_string(entry.path()) else {
                continue;
            };
            for line in content.lines() {
                if let Some(exec_val) = line.strip_prefix("Exec=") {
                    let trimmed = exec_val.trim();
                    let first_tok = if let Some(rest) = trimmed.strip_prefix('"') {
                        rest.split('"').next().unwrap_or("")
                    } else {
                        trimmed.split_whitespace().next().unwrap_or("")
                    };
                    if !first_tok.is_empty() {
                        let p = PathBuf::from(first_tok);
                        if let Some(found) = resolve_dir_from_binary_or_wrapper(&p) {
                            return Some(found);
                        }
                    }
                }
            }
        }
    }
    None
}

#[cfg(windows)]
fn extract_windows_install_dir(raw_val: &str) -> Option<PathBuf> {
    let trimmed = raw_val.trim().trim_matches('"');
    if trimmed.is_empty() {
        return None;
    }
    let p = PathBuf::from(trimmed);
    if is_valid_antigravity_dir(&p) {
        return Some(p);
    }
    if let Some(parent) = p.parent() {
        if is_valid_antigravity_dir(parent) {
            return Some(parent.to_path_buf());
        }
    }
    None
}

#[cfg(windows)]
fn find_windows_antigravity_in_registry() -> Option<PathBuf> {
    let uninstall_root = "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall";
    for hive in [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE] {
        for view in [KEY_READ | KEY_WOW64_64KEY, KEY_READ | KEY_WOW64_32KEY] {
            if let Ok(key) = RegKey::predef(hive)
                .open_subkey_with_flags("Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\antigravity", view)
            {
                for val_name in ["InstallLocation", "Inno Setup: App Path"] {
                    if let Ok(loc) = key.get_value::<String, _>(val_name) {
                        if let Some(dir) = extract_windows_install_dir(&loc) {
                            return Some(dir);
                        }
                    }
                }
            }
            if let Ok(ukey) = RegKey::predef(hive).open_subkey_with_flags(uninstall_root, view) {
                for sub_name in ukey.enum_keys().filter_map(|r| r.ok()) {
                    let Ok(sk) = ukey.open_subkey_with_flags(&sub_name, view) else {
                        continue;
                    };
                    let disp: String = sk.get_value("DisplayName").unwrap_or_default();
                    if !sub_name.to_lowercase().contains("antigravity")
                        && !disp.to_lowercase().contains("antigravity")
                    {
                        continue;
                    }
                    for val_name in ["InstallLocation", "Inno Setup: App Path", "UninstallString"] {
                        if let Ok(raw_v) = sk.get_value::<String, _>(val_name) {
                            if let Some(dir) = extract_windows_install_dir(&raw_v) {
                                return Some(dir);
                            }
                        }
                    }
                }
            }
        }
    }
    None
}

pub fn find_antigravity_dir() -> String {
    if let Ok(env_dir) = std::env::var("ANTIGRAVITY_DIR") {
        let p = PathBuf::from(env_dir.trim());
        if is_valid_antigravity_dir(&p) {
            return p.to_string_lossy().to_string();
        }
    }

    #[cfg(windows)]
    {
        if let Some(dir) = find_windows_antigravity_in_registry() {
            return dir.to_string_lossy().to_string();
        }
        let mut candidates: Vec<PathBuf> = Vec::new();
        if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
            let base = PathBuf::from(&local_app_data);
            candidates.push(base.join("Programs").join("antigravity"));
            candidates.push(base.join("Programs").join("Antigravity"));
        }
        for env_key in ["ProgramFiles", "ProgramFiles(x86)"] {
            if let Ok(pf) = std::env::var(env_key) {
                let base = PathBuf::from(pf);
                candidates.push(base.join("Antigravity"));
                candidates.push(base.join("antigravity"));
            }
        }
        for custom in [
            "C:\\Antigravity",
            "D:\\Antigravity",
            "D:\\Programs\\Antigravity",
            "E:\\Antigravity",
        ] {
            candidates.push(PathBuf::from(custom));
        }

        for dir in candidates {
            if is_valid_antigravity_dir(&dir) {
                return dir.to_string_lossy().to_string();
            }
        }
    }

    #[cfg(target_os = "linux")]
    {
        // 1. Check binaries in PATH (handles /usr/bin/antigravity symlinks and wrapper scripts)
        for bin in ["antigravity", "Antigravity", "antigravity-bin"] {
            if let Some(bin_path) = find_in_path(bin) {
                if let Some(dir) = resolve_dir_from_binary_or_wrapper(&bin_path) {
                    return dir.to_string_lossy().to_string();
                }
            }
        }

        // 2. Check .desktop entries
        let home = unix_user_home();
        if let Some(dir) = resolve_dir_from_desktop_entries(home.as_deref()) {
            return dir.to_string_lossy().to_string();
        }

        // 3. Standard Linux FHS and user-local install directories
        let mut candidates: Vec<PathBuf> = vec![
            PathBuf::from("/opt/Antigravity"),
            PathBuf::from("/opt/antigravity"),
            PathBuf::from("/opt/google/antigravity"),
            PathBuf::from("/usr/share/antigravity"),
            PathBuf::from("/usr/lib/antigravity"),
            PathBuf::from("/usr/local/share/antigravity"),
            PathBuf::from("/usr/local/lib/antigravity"),
        ];
        if let Some(ref h) = home {
            candidates.push(h.join(".local").join("share").join("antigravity"));
            candidates.push(h.join(".local").join("share").join("Antigravity"));
            candidates.push(h.join(".local").join("opt").join("antigravity"));
            candidates.push(h.join(".local").join("opt").join("Antigravity"));
            candidates.push(h.join("Applications").join("Antigravity"));
            candidates.push(h.join("Applications").join("antigravity"));
            candidates.push(h.join("Antigravity"));
            candidates.push(h.join("antigravity"));
        }

        for dir in candidates {
            if is_valid_antigravity_dir(&dir) {
                return dir.to_string_lossy().to_string();
            }
        }
    }

    #[cfg(target_os = "macos")]
    {
        let candidates = [
            PathBuf::from("/Applications/Antigravity.app/Contents"),
            unix_user_home()
                .map(|h| h.join("Applications/Antigravity.app/Contents"))
                .unwrap_or_default(),
        ];
        for dir in candidates {
            if is_valid_antigravity_dir(&dir) {
                return dir.to_string_lossy().to_string();
            }
        }
    }

    String::new()
}

pub fn find_wallpaper_workshop() -> (String, usize) {
    let mut steam_roots: Vec<PathBuf> = Vec::new();

    #[cfg(windows)]
    {
        for hive in [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE] {
            for view in [KEY_READ | KEY_WOW64_32KEY, KEY_READ | KEY_WOW64_64KEY] {
                for (subkey, val_name) in [
                    ("Software\\Valve\\Steam", "SteamPath"),
                    ("Software\\Valve\\Steam", "InstallPath"),
                    ("Software\\WOW6432Node\\Valve\\Steam", "InstallPath"),
                ] {
                    if let Ok(k) = RegKey::predef(hive).open_subkey_with_flags(subkey, view) {
                        if let Ok(raw) = k.get_value::<String, _>(val_name) {
                            let p = PathBuf::from(raw.replace('/', "\\"));
                            if p.exists() && !steam_roots.contains(&p) {
                                steam_roots.push(p);
                            }
                        }
                    }
                }
            }
        }
        for fallback in [
            "C:\\Program Files (x86)\\Steam",
            "D:\\Steam",
            "C:\\Steam",
        ] {
            let p = PathBuf::from(fallback);
            if !steam_roots.contains(&p) {
                steam_roots.push(p);
            }
        }
    }

    #[cfg(target_os = "linux")]
    {
        if let Some(home) = unix_user_home() {
            for rel in [
                ".local/share/Steam",
                ".steam/steam",
                ".steam/root",
                ".var/app/com.valvesoftware.Steam/.local/share/Steam",
                ".var/app/com.valvesoftware.Steam/.steam/steam",
                "snap/steam/common/.local/share/Steam",
            ] {
                let p = home.join(rel);
                if !steam_roots.contains(&p) {
                    steam_roots.push(p);
                }
            }
        }
    }

    #[cfg(target_os = "macos")]
    {
        if let Some(home) = unix_user_home() {
            steam_roots.push(home.join("Library/Application Support/Steam"));
        }
    }

    let mut libraries: Vec<PathBuf> = Vec::new();
    for root in steam_roots {
        if !root.exists() {
            continue;
        }
        if !libraries.contains(&root) {
            libraries.push(root.clone());
        }
        let vdf = root.join("steamapps").join("libraryfolders.vdf");
        if let Ok(content) = fs::read_to_string(&vdf) {
            for line in content.lines() {
                if let Some(path) = extract_vdf_path(line) {
                    let lib = PathBuf::from(path);
                    if lib.exists() && !libraries.contains(&lib) {
                        libraries.push(lib);
                    }
                }
            }
        }
    }

    for lib in libraries {
        let workshop = lib
            .join("steamapps")
            .join("workshop")
            .join("content")
            .join("431960");
        if workshop.is_dir() {
            let count = count_workshop_items(&workshop);
            return (workshop.to_string_lossy().to_string(), count);
        }
    }

    (String::new(), 0)
}

pub fn count_workshop_items(dir: &Path) -> usize {
    fs::read_dir(dir)
        .map(|rd| {
            rd.filter_map(|e| e.ok())
                .filter(|e| e.path().is_dir())
                .count()
        })
        .unwrap_or(0)
}

fn extract_vdf_path(line: &str) -> Option<String> {
    let trimmed = line.trim();
    if !trimmed.starts_with("\"path\"") {
        return None;
    }
    let rest = trimmed["\"path\"".len()..].trim();
    if !rest.starts_with('"') || !rest.ends_with('"') || rest.len() < 2 {
        return None;
    }
    let inner = &rest[1..rest.len() - 1];
    #[cfg(windows)]
    {
        Some(inner.replace("\\\\", "\\"))
    }
    #[cfg(not(windows))]
    {
        Some(inner.replace("\\\\", "/"))
    }
}

fn normalize_scope_dir(p: &Path) -> String {
    let raw = fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
    let mut s = raw.to_string_lossy().to_string();
    #[cfg(windows)]
    {
        if let Some(stripped) = s.strip_prefix("\\\\?\\") {
            s = stripped.to_string();
        }
        s = s.to_lowercase();
    }
    s.trim_end_matches(&['/', '\\'][..]).to_string()
}

fn is_exe_under_dir(exe_path: &Path, scope_dir: &str) -> bool {
    if scope_dir.is_empty() {
        return true;
    }
    let exe_norm = normalize_scope_dir(exe_path);
    if exe_norm.is_empty() {
        return false;
    }
    if exe_norm == scope_dir {
        return true;
    }
    let sep = if cfg!(windows) { '\\' } else { '/' };
    exe_norm
        .strip_prefix(scope_dir)
        .map(|rest| rest.starts_with(sep))
        .unwrap_or(false)
}

#[cfg(windows)]
fn get_windows_process_exe_path(pid: u32) -> Option<PathBuf> {
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if handle.is_null() {
            return None;
        }
        let mut buf = [0u16; 1024];
        let mut size = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(handle, 0, buf.as_mut_ptr(), &mut size);
        CloseHandle(handle);
        if ok != 0 && size > 0 {
            return Some(PathBuf::from(String::from_utf16_lossy(&buf[..size as usize])));
        }
        None
    }
}

#[cfg(windows)]
pub fn get_running_processes_for_dir(ag_dir: &str) -> Vec<RunningProcess> {
    let mut result = Vec::new();
    let scope_norm = if ag_dir.trim().is_empty() {
        String::new()
    } else {
        normalize_scope_dir(Path::new(ag_dir.trim()))
    };
    let self_pid = std::process::id();
    unsafe {
        let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snapshot == INVALID_HANDLE_VALUE {
            return result;
        }

        let mut pe: PROCESSENTRY32W = std::mem::zeroed();
        pe.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;

        if Process32FirstW(snapshot, &mut pe) != 0 {
            loop {
                if pe.th32ProcessID != self_pid {
                    let len = pe
                        .szExeFile
                        .iter()
                        .position(|&c| c == 0)
                        .unwrap_or(pe.szExeFile.len());
                    let name = String::from_utf16_lossy(&pe.szExeFile[..len]);
                    let low = name.to_lowercase();
                    if low == "antigravity.exe"
                        || low == "language_server.exe"
                        || low == "language_server_windows_x64.exe"
                    {
                        let include = if scope_norm.is_empty() {
                            true
                        } else if let Some(exe_path) = get_windows_process_exe_path(pe.th32ProcessID) {
                            is_exe_under_dir(&exe_path, &scope_norm)
                        } else {
                            true
                        };
                        if include {
                            result.push(RunningProcess {
                                pid: pe.th32ProcessID,
                                name,
                            });
                        }
                    }
                }
                if Process32NextW(snapshot, &mut pe) == 0 {
                    break;
                }
            }
        }
        CloseHandle(snapshot);
    }
    result
}

#[cfg(windows)]
pub fn get_running_processes() -> Vec<RunningProcess> {
    get_running_processes_for_dir("")
}

#[cfg(target_os = "linux")]
fn is_patcher_process(text: &str) -> bool {
    let low = text.to_lowercase();
    low.contains("ave-maria-patcher")
        || low.contains("antigravitypatcher")
        || low.contains("antigravity-patcher")
        || low.contains("patcher_core")
        || low.contains("patch-linux")
}

#[cfg(target_os = "linux")]
fn is_target_linux_binary_name(name: &str) -> bool {
    let low = name.to_lowercase();
    matches!(
        low.as_str(),
        "antigravity"
            | "antigravity-bin"
            | "language_server"
            | "language_server_linux_x64"
            | "language_server_linux_arm64"
    )
}

#[cfg(target_os = "linux")]
pub fn get_running_processes_for_dir(ag_dir: &str) -> Vec<RunningProcess> {
    let mut result = Vec::new();
    let scope_norm = if ag_dir.trim().is_empty() {
        String::new()
    } else {
        normalize_scope_dir(Path::new(ag_dir.trim()))
    };
    let self_pid = std::process::id();
    let Ok(entries) = fs::read_dir("/proc") else {
        return result;
    };

    for entry in entries.filter_map(|e| e.ok()) {
        let fname = entry.file_name();
        let Some(pid_str) = fname.to_str() else {
            continue;
        };
        let Ok(pid) = pid_str.parse::<u32>() else {
            continue;
        };
        if pid == self_pid {
            continue;
        }

        let proc_dir = entry.path();
        let cmdline_raw = fs::read(proc_dir.join("cmdline")).unwrap_or_default();
        let argv0_bytes = cmdline_raw.split(|&b| b == 0).next().unwrap_or(&[]);
        let argv0_str = String::from_utf8_lossy(argv0_bytes);
        if is_patcher_process(&argv0_str) {
            continue;
        }

        let mut matched_name: Option<String> = None;
        let mut resolved_exe: Option<PathBuf> = None;

        if let Ok(exe_path) = fs::read_link(proc_dir.join("exe")) {
            let exe_lossy = exe_path.to_string_lossy();
            if is_patcher_process(&exe_lossy) {
                continue;
            }
            if let Some(base) = exe_path.file_name().and_then(|s| s.to_str()) {
                let clean = base.strip_suffix(" (deleted)").unwrap_or(base);
                if is_target_linux_binary_name(clean) {
                    matched_name = Some(clean.to_string());
                    resolved_exe = Some(PathBuf::from(
                        exe_lossy.strip_suffix(" (deleted)").unwrap_or(&exe_lossy),
                    ));
                }
            }
        }

        if matched_name.is_none() {
            if let Ok(comm) = fs::read_to_string(proc_dir.join("comm")) {
                let c = comm.trim();
                if is_target_linux_binary_name(c) {
                    matched_name = Some(c.to_string());
                }
            }
        }

        if let Some(name) = matched_name {
            if !scope_norm.is_empty() {
                if let Some(ref exe_p) = resolved_exe {
                    if !is_exe_under_dir(exe_p, &scope_norm) {
                        continue;
                    }
                }
            }
            result.push(RunningProcess { pid, name });
        }
    }

    result
}

#[cfg(target_os = "linux")]
pub fn get_running_processes() -> Vec<RunningProcess> {
    get_running_processes_for_dir("")
}

#[cfg(not(any(windows, target_os = "linux")))]
pub fn get_running_processes_for_dir(_ag_dir: &str) -> Vec<RunningProcess> {
    Vec::new()
}

#[cfg(not(any(windows, target_os = "linux")))]
pub fn get_running_processes() -> Vec<RunningProcess> {
    Vec::new()
}

#[cfg(windows)]
pub fn terminate_antigravity_processes_for_dir(ag_dir: &str) -> bool {
    let deadline = Instant::now() + Duration::from_secs(4);
    loop {
        let procs = get_running_processes_for_dir(ag_dir);
        if procs.is_empty() {
            return true;
        }
        for p in &procs {
            unsafe {
                let handle = OpenProcess(PROCESS_TERMINATE, 0, p.pid);
                if !handle.is_null() {
                    TerminateProcess(handle, 0);
                    CloseHandle(handle);
                }
            }
        }
        if Instant::now() >= deadline {
            return get_running_processes_for_dir(ag_dir).is_empty();
        }
        thread::sleep(Duration::from_millis(250));
    }
}

#[cfg(windows)]
#[allow(dead_code)]
pub fn terminate_antigravity_processes() -> bool {
    terminate_antigravity_processes_for_dir("")
}

#[cfg(target_os = "linux")]
pub fn terminate_antigravity_processes_for_dir(ag_dir: &str) -> bool {
    let procs = get_running_processes_for_dir(ag_dir);
    if procs.is_empty() {
        return true;
    }

    // 1. Send SIGTERM gracefully first
    for p in &procs {
        let _ = Command::new("kill")
            .args(["-TERM", &p.pid.to_string()])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }

    let soft_deadline = Instant::now() + Duration::from_millis(2500);
    while Instant::now() < soft_deadline {
        if get_running_processes_for_dir(ag_dir).is_empty() {
            return true;
        }
        thread::sleep(Duration::from_millis(200));
    }

    // 2. Escalate to SIGKILL for any remaining processes
    let hard_deadline = Instant::now() + Duration::from_secs(2);
    loop {
        let remaining = get_running_processes_for_dir(ag_dir);
        if remaining.is_empty() {
            return true;
        }
        for p in &remaining {
            let _ = Command::new("kill")
                .args(["-KILL", &p.pid.to_string()])
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
        }
        if Instant::now() >= hard_deadline {
            return get_running_processes_for_dir(ag_dir).is_empty();
        }
        thread::sleep(Duration::from_millis(200));
    }
}

#[cfg(target_os = "linux")]
#[allow(dead_code)]
pub fn terminate_antigravity_processes() -> bool {
    terminate_antigravity_processes_for_dir("")
}

#[cfg(not(any(windows, target_os = "linux")))]
pub fn terminate_antigravity_processes_for_dir(_ag_dir: &str) -> bool {
    true
}

#[cfg(not(any(windows, target_os = "linux")))]
#[allow(dead_code)]
pub fn terminate_antigravity_processes() -> bool {
    true
}

static WRITE_PROBE_SEQ: AtomicU64 = AtomicU64::new(0);

pub fn wait_for_file_unlock(path: &Path, timeout_secs: u64) -> bool {
    if !path.exists() {
        return true;
    }

    #[cfg(unix)]
    {
        // On POSIX/Linux, files are not locked against atomic rename when processes are stopped,
        // and root-owned files in /opt or /usr cannot be opened read+write before pkexec elevation.
        if let Some(parent) = path.parent() {
            if !check_write_permission(parent) {
                return true;
            }
        }
    }

    let deadline = Instant::now() + Duration::from_secs(timeout_secs);
    loop {
        if !path.exists() {
            return true;
        }
        #[cfg(windows)]
        let unlocked = {
            use std::os::windows::fs::OpenOptionsExt;
            OpenOptions::new()
                .read(true)
                .write(true)
                .share_mode(0)
                .open(path)
                .is_ok()
        };
        #[cfg(not(windows))]
        let unlocked = OpenOptions::new().read(true).write(true).open(path).is_ok();

        if unlocked {
            return true;
        }
        if Instant::now() >= deadline {
            return false;
        }
        thread::sleep(Duration::from_millis(200));
    }
}

pub fn check_write_permission(dir: &Path) -> bool {
    if !dir.is_dir() {
        return false;
    }
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let seq = WRITE_PROBE_SEQ.fetch_add(1, Ordering::Relaxed);
    let probe = dir.join(format!(
        ".agy_patcher_probe_{}_{}_{}",
        std::process::id(),
        nanos,
        seq
    ));
    match OpenOptions::new().write(true).create_new(true).open(&probe) {
        Ok(mut f) => {
            use std::io::Write;
            let write_ok = f.write_all(b"ok").is_ok();
            drop(f);
            let _ = fs::remove_file(&probe);
            write_ok
        }
        Err(_) => false,
    }
}

#[cfg(windows)]
pub fn is_process_elevated() -> bool {
    unsafe {
        let mut token = std::ptr::null_mut();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) == 0 {
            return false;
        }
        let mut elev: TOKEN_ELEVATION = std::mem::zeroed();
        let mut ret_len: u32 = 0;
        let ok = GetTokenInformation(
            token,
            TokenElevation,
            (&mut elev as *mut TOKEN_ELEVATION).cast(),
            std::mem::size_of::<TOKEN_ELEVATION>() as u32,
            &mut ret_len,
        );
        CloseHandle(token);
        ok != 0 && elev.TokenIsElevated != 0
    }
}

#[cfg(not(windows))]
#[allow(dead_code)]
pub fn is_process_elevated() -> bool {
    false
}

/// Returns true on Linux when `pkexec` (Polkit) is available or on Windows when not already elevated
/// so the UI can trigger UAC relaunch for protected install dirs (e.g. `Program Files\Antigravity`).
pub fn can_elevate() -> bool {
    #[cfg(target_os = "linux")]
    {
        find_in_path("pkexec").is_some()
    }
    #[cfg(windows)]
    {
        !is_process_elevated()
    }
    #[cfg(not(any(target_os = "linux", windows)))]
    {
        false
    }
}

#[cfg(windows)]
fn to_wide_null(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

#[cfg(any(windows, test))]
fn format_windows_cli_flag_arg(flag: &str, value: &str) -> String {
    let trimmed = value.trim();
    let mut out = String::with_capacity(flag.len() + trimmed.len() + 6);
    out.push_str(flag);
    out.push('"');
    let mut backslashes = 0usize;
    for ch in trimmed.chars() {
        if ch == '\\' {
            backslashes += 1;
        } else if ch == '"' {
            for _ in 0..(backslashes * 2 + 1) {
                out.push('\\');
            }
            out.push('"');
            backslashes = 0;
        } else {
            for _ in 0..backslashes {
                out.push('\\');
            }
            backslashes = 0;
            out.push(ch);
        }
    }
    for _ in 0..(backslashes * 2) {
        out.push('\\');
    }
    out.push('"');
    out
}

/// Relaunches the current Windows patcher executable elevated via UAC (`ShellExecuteExW` `runas`).
pub fn relaunch_as_admin(ag_dir: &str) -> Result<(), String> {
    #[cfg(windows)]
    {
        let exe = std::env::current_exe()
            .map_err(|e| format!("Не удалось определить путь к exe: {e}"))?;
        let exe_str = exe.to_string_lossy().to_string();
        let trimmed = ag_dir.trim();
        let mut args_parts = Vec::new();
        if !trimmed.is_empty() {
            args_parts.push(format_windows_cli_flag_arg("--ag-dir=", trimmed));
        }
        if let Some(cfg_dir) = get_antigravity_config_dir() {
            let cfg_str = cfg_dir.to_string_lossy().to_string();
            if !cfg_str.trim().is_empty() {
                args_parts.push(format_windows_cli_flag_arg("--ag-config-dir=", &cfg_str));
            }
        }
        let args_str = args_parts.join(" ");
        let cwd_str = exe
            .parent()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_default();

        let verb_w = to_wide_null("runas");
        let exe_w = to_wide_null(&exe_str);
        let args_w = if args_str.is_empty() {
            None
        } else {
            Some(to_wide_null(&args_str))
        };
        let cwd_w = if cwd_str.is_empty() {
            None
        } else {
            Some(to_wide_null(&cwd_str))
        };

        let mut sei: SHELLEXECUTEINFOW = unsafe { std::mem::zeroed() };
        sei.cbSize = std::mem::size_of::<SHELLEXECUTEINFOW>() as u32;
        sei.lpVerb = verb_w.as_ptr();
        sei.lpFile = exe_w.as_ptr();
        sei.lpParameters = args_w.as_ref().map_or(std::ptr::null(), |v| v.as_ptr());
        sei.lpDirectory = cwd_w.as_ref().map_or(std::ptr::null(), |v| v.as_ptr());
        sei.nShow = 1;

        let ok = unsafe { ShellExecuteExW(&mut sei) };
        if ok == 0 {
            return Err("Запрос прав администратора отменён или не выполнен.".to_string());
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = ag_dir;
        Err("Перезапуск с UAC поддерживается только на Windows.".to_string())
    }
}

#[cfg(target_os = "linux")]
fn ensure_non_symlink_regular_file(path: &Path, label: &str) -> Result<(), String> {
    let meta = fs::symlink_metadata(path)
        .map_err(|e| format!("Не удалось проверить {label} ({}): {e}", path.display()))?;
    if meta.file_type().is_symlink() || !meta.file_type().is_file() {
        return Err(format!("Небезопасный путь {label}: {}", path.display()));
    }
    Ok(())
}

#[cfg(target_os = "linux")]
fn canonicalize_resources_dir(res_dir: &Path) -> Result<PathBuf, String> {
    let meta = fs::symlink_metadata(res_dir)
        .map_err(|e| format!("Каталог resources недоступен ({}): {e}", res_dir.display()))?;
    if meta.file_type().is_symlink() || !meta.file_type().is_dir() {
        return Err(format!("Небезопасный каталог resources: {}", res_dir.display()));
    }
    let canonical = fs::canonicalize(res_dir)
        .map_err(|e| format!("Не удалось канонизировать каталог resources: {e}"))?;
    if !canonical.is_dir() {
        return Err(format!("Путь не является каталогом: {}", canonical.display()));
    }
    Ok(canonical)
}

#[cfg(target_os = "linux")]
fn map_pkexec_failure(action_label: &str, output: &std::process::Output) -> String {
    match output.status.code() {
        Some(126) => "Запрос прав администратора (pkexec) отменён пользователем.".to_string(),
        Some(127) => {
            "Не удалось запросить права администратора (pkexec): отсутствует или не запущен polkit-агент."
                .to_string()
        }
        code => {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            if stderr.is_empty() {
                format!("{action_label} (код {code:?}).")
            } else {
                format!("{action_label}: {stderr}")
            }
        }
    }
}

#[cfg(target_os = "linux")]
pub fn elevated_install_asar(
    res_dir: &Path,
    staged_asar: &Path,
    staged_manifest: &Path,
    expected_sha256: &str,
    refresh_orig: bool,
) -> Result<(), String> {
    let canonical_res_dir = canonicalize_resources_dir(res_dir)?;
    ensure_non_symlink_regular_file(staged_asar, "staged_asar")?;
    if !staged_manifest.as_os_str().is_empty() && staged_manifest.exists() {
        ensure_non_symlink_regular_file(staged_manifest, "staged_manifest")?;
    }

    let script = r#"
set -eu
res_dir="$1"
staged_asar="$2"
staged_manifest="$3"
expected_sha="$4"
refresh_orig="$5"
[ -d "$res_dir" ] && [ ! -L "$res_dir" ] || { echo "Invalid or symlink res_dir rejected" >&2; exit 1; }
[ -f "$staged_asar" ] && [ ! -L "$staged_asar" ] || { echo "Invalid or symlink staged_asar rejected" >&2; exit 1; }
asar="$res_dir/app.asar"
orig="$res_dir/app.asar.orig"
manifest="$res_dir/agy_patch_manifest.json"
[ ! -L "$asar" ] && [ ! -d "$asar" ] || { echo "Unsafe target app.asar rejected" >&2; exit 1; }
[ ! -L "$orig" ] && [ ! -d "$orig" ] || { echo "Unsafe target app.asar.orig rejected" >&2; exit 1; }
[ ! -L "$manifest" ] && [ ! -d "$manifest" ] || { echo "Unsafe target manifest rejected" >&2; exit 1; }
orig_tmp=""
new_asar=""
manifest_tmp=""
cleanup() {
  rm -f -- "$orig_tmp" "$new_asar" "$manifest_tmp"
}
trap cleanup EXIT INT TERM
if [ ! -f "$orig" ] || [ "$refresh_orig" = "1" ]; then
  [ -f "$asar" ] && [ ! -L "$asar" ] || { echo "Invalid source app.asar for backup" >&2; exit 1; }
  orig_tmp="$(mktemp -- "$res_dir/.app.asar.orig.tmp.XXXXXX")"
  [ -f "$orig_tmp" ] && [ ! -L "$orig_tmp" ] || { echo "Unsafe orig_tmp rejected" >&2; exit 1; }
  install -m 0644 -- "$asar" "$orig_tmp"
  sync -- "$orig_tmp" 2>/dev/null || true
  mv -f -- "$orig_tmp" "$orig"
  orig_tmp=""
fi
new_asar="$(mktemp -- "$res_dir/.app.asar.new.XXXXXX")"
[ -f "$new_asar" ] && [ ! -L "$new_asar" ] || { echo "Unsafe new_asar rejected" >&2; exit 1; }
install -m 0644 -- "$staged_asar" "$new_asar"
actual_sha="$(sha256sum -- "$new_asar" | awk '{print $1}')"
if [ -n "$expected_sha" ] && [ "$actual_sha" != "$expected_sha" ]; then
  echo "Staged ASAR checksum mismatch!" >&2
  exit 1
fi
sync -- "$new_asar" 2>/dev/null || true
mv -f -- "$new_asar" "$asar"
new_asar=""
if [ -n "$staged_manifest" ]; then
  [ -f "$staged_manifest" ] && [ ! -L "$staged_manifest" ] || { echo "Unsafe staged_manifest rejected" >&2; exit 1; }
  manifest_tmp="$(mktemp -- "$res_dir/.agy_patch_manifest.json.tmp.XXXXXX")"
  [ -f "$manifest_tmp" ] && [ ! -L "$manifest_tmp" ] || { echo "Unsafe manifest_tmp rejected" >&2; exit 1; }
  install -m 0644 -- "$staged_manifest" "$manifest_tmp"
  sync -- "$manifest_tmp" 2>/dev/null || true
  mv -f -- "$manifest_tmp" "$manifest"
  manifest_tmp=""
fi
"#;

    let output = Command::new("pkexec")
        .arg("/bin/sh")
        .arg("-c")
        .arg(script)
        .arg("_")
        .arg(&canonical_res_dir)
        .arg(staged_asar)
        .arg(staged_manifest)
        .arg(expected_sha256)
        .arg(if refresh_orig { "1" } else { "0" })
        .output()
        .map_err(|e| format!("Не удалось запустить pkexec: {e}"))?;

    if output.status.success() {
        Ok(())
    } else {
        Err(map_pkexec_failure("Ошибка привилегированной установки", &output))
    }
}

#[cfg(target_os = "linux")]
pub fn elevated_restore_asar(
    res_dir: &Path,
    staged_clean_asar: Option<&Path>,
    expected_sha256: Option<&str>,
    refresh_orig_from_live: bool,
) -> Result<(), String> {
    let canonical_res_dir = canonicalize_resources_dir(res_dir)?;
    if let Some(staged) = staged_clean_asar {
        ensure_non_symlink_regular_file(staged, "staged_clean_asar")?;
    }

    let script = r#"
set -eu
res_dir="$1"
staged="$2"
expected_sha="$3"
refresh_orig_only="$4"
[ -d "$res_dir" ] && [ ! -L "$res_dir" ] || { echo "Invalid or symlink res_dir rejected" >&2; exit 1; }
asar="$res_dir/app.asar"
orig="$res_dir/app.asar.orig"
manifest="$res_dir/agy_patch_manifest.json"
[ ! -L "$asar" ] && [ ! -d "$asar" ] || { echo "Unsafe target app.asar rejected" >&2; exit 1; }
[ ! -L "$orig" ] && [ ! -d "$orig" ] || { echo "Unsafe target app.asar.orig rejected" >&2; exit 1; }
[ ! -L "$manifest" ] && [ ! -d "$manifest" ] || { echo "Unsafe target manifest rejected" >&2; exit 1; }
new_asar=""
orig_tmp=""
restore_tmp=""
cleanup() {
  rm -f -- "$new_asar" "$orig_tmp" "$restore_tmp"
}
trap cleanup EXIT INT TERM
if [ "$refresh_orig_only" = "1" ]; then
  [ -f "$asar" ] && [ ! -L "$asar" ] || { echo "Invalid live app.asar rejected" >&2; exit 1; }
  orig_tmp="$(mktemp -- "$res_dir/.app.asar.orig.tmp.XXXXXX")"
  [ -f "$orig_tmp" ] && [ ! -L "$orig_tmp" ] || { echo "Unsafe orig_tmp rejected" >&2; exit 1; }
  install -m 0644 -- "$asar" "$orig_tmp"
  actual_sha="$(sha256sum -- "$orig_tmp" | awk '{print $1}')"
  if [ -n "$expected_sha" ] && [ "$actual_sha" != "$expected_sha" ]; then
    echo "Live stock ASAR checksum mismatch!" >&2
    exit 1
  fi
  sync -- "$orig_tmp" 2>/dev/null || true
  mv -f -- "$orig_tmp" "$orig"
  orig_tmp=""
elif [ -n "$staged" ]; then
  [ -f "$staged" ] && [ ! -L "$staged" ] || { echo "Invalid or symlink staged rejected" >&2; exit 1; }
  new_asar="$(mktemp -- "$res_dir/.app.asar.new.XXXXXX")"
  [ -f "$new_asar" ] && [ ! -L "$new_asar" ] || { echo "Unsafe new_asar rejected" >&2; exit 1; }
  install -m 0644 -- "$staged" "$new_asar"
  actual_sha="$(sha256sum -- "$new_asar" | awk '{print $1}')"
  if [ -n "$expected_sha" ] && [ "$actual_sha" != "$expected_sha" ]; then
    echo "Staged restore ASAR checksum mismatch!" >&2
    exit 1
  fi
  sync -- "$new_asar" 2>/dev/null || true
  mv -f -- "$new_asar" "$asar"
  new_asar=""
  orig_tmp="$(mktemp -- "$res_dir/.app.asar.orig.tmp.XXXXXX")"
  [ -f "$orig_tmp" ] && [ ! -L "$orig_tmp" ] || { echo "Unsafe orig_tmp rejected" >&2; exit 1; }
  install -m 0644 -- "$asar" "$orig_tmp"
  sync -- "$orig_tmp" 2>/dev/null || true
  mv -f -- "$orig_tmp" "$orig"
  orig_tmp=""
else
  [ -f "$orig" ] && [ ! -L "$orig" ] || { echo "Invalid or symlink backup app.asar.orig rejected" >&2; exit 1; }
  restore_tmp="$(mktemp -- "$res_dir/.app.asar.restore.XXXXXX")"
  [ -f "$restore_tmp" ] && [ ! -L "$restore_tmp" ] || { echo "Unsafe restore_tmp rejected" >&2; exit 1; }
  install -m 0644 -- "$orig" "$restore_tmp"
  actual_sha="$(sha256sum -- "$restore_tmp" | awk '{print $1}')"
  if [ -n "$expected_sha" ] && [ "$actual_sha" != "$expected_sha" ]; then
    echo "Backup ASAR checksum mismatch!" >&2
    exit 1
  fi
  sync -- "$restore_tmp" 2>/dev/null || true
  mv -f -- "$restore_tmp" "$asar"
  restore_tmp=""
fi
rm -f -- "$manifest"
"#;

    let staged_arg = staged_clean_asar
        .map(|p| p.as_os_str().to_os_string())
        .unwrap_or_default();
    let sha_arg = expected_sha256.unwrap_or("");

    let output = Command::new("pkexec")
        .arg("/bin/sh")
        .arg("-c")
        .arg(script)
        .arg("_")
        .arg(&canonical_res_dir)
        .arg(staged_arg)
        .arg(sha_arg)
        .arg(if refresh_orig_from_live { "1" } else { "0" })
        .output()
        .map_err(|e| format!("Не удалось запустить pkexec: {e}"))?;

    if output.status.success() {
        Ok(())
    } else {
        Err(map_pkexec_failure("Ошибка привилегированного отката", &output))
    }
}

#[cfg(target_os = "linux")]
fn linux_needs_no_sandbox(ag_dir: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;
    let userns_restricted = fs::read_to_string("/proc/sys/kernel/apparmor_restrict_unprivileged_userns")
        .map(|s| s.trim() == "1")
        .unwrap_or(false);
    if !userns_restricted {
        return false;
    }
    let sandbox = ag_dir.join("chrome-sandbox");
    match fs::metadata(&sandbox) {
        Ok(meta) => !(meta.uid() == 0 && (meta.mode() & 0o4000) != 0),
        Err(_) => true,
    }
}

pub fn launch_antigravity(ag_dir: &str) -> Result<(), String> {
    let ag_dir = ag_dir.trim();
    if ag_dir.is_empty() {
        return Err("Не указан каталог Antigravity.".to_string());
    }
    #[cfg(windows)]
    {
        let exe = Path::new(ag_dir).join("Antigravity.exe");
        if !exe.exists() {
            return Err(format!("Antigravity.exe не найден: {}", exe.display()));
        }
        Command::new(&exe)
            .current_dir(ag_dir)
            .spawn()
            .map_err(|e| format!("Не удалось запустить Antigravity: {e}"))?;
        Ok(())
    }

    #[cfg(target_os = "linux")]
    {
        let base = Path::new(ag_dir);
        let candidates = [
            base.join("antigravity"),
            base.join("Antigravity"),
            base.join("bin").join("antigravity"),
            base.join("antigravity-bin"),
        ];
        let exe = candidates
            .into_iter()
            .find(|p| p.is_file())
            .ok_or_else(|| {
                format!(
                    "Исполняемый файл antigravity не найден в {}",
                    base.display()
                )
            })?;

        let mut cmd = Command::new(&exe);
        if linux_needs_no_sandbox(base) {
            cmd.arg("--no-sandbox");
        }
        cmd.current_dir(base)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("Не удалось запустить Antigravity: {e}"))?;
        Ok(())
    }

    #[cfg(target_os = "macos")]
    {
        let app_bundle = Path::new(ag_dir)
            .parent()
            .filter(|p| p.extension().and_then(|e| e.to_str()) == Some("app"));
        if let Some(bundle) = app_bundle {
            Command::new("open")
                .arg(bundle)
                .spawn()
                .map_err(|e| format!("Не удалось запустить Antigravity: {e}"))?;
            Ok(())
        } else {
            Err(format!("Не удалось найти пакет Antigravity.app в {ag_dir}"))
        }
    }

    #[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
    {
        let _ = ag_dir;
        Err("Запуск Antigravity не поддерживается на этой платформе.".to_string())
    }
}

pub fn open_folder_in_file_manager(dir: &Path) -> Result<(), String> {
    #[cfg(windows)]
    {
        Command::new("explorer")
            .arg(dir)
            .spawn()
            .map_err(|e| format!("Не удалось открыть проводник: {e}"))?;
        Ok(())
    }

    #[cfg(target_os = "linux")]
    {
        Command::new("xdg-open")
            .arg(dir)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("Не удалось открыть файловый менеджер (xdg-open): {e}"))?;
        Ok(())
    }

    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(dir)
            .spawn()
            .map_err(|e| format!("Не удалось открыть Finder: {e}"))?;
        Ok(())
    }

    #[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
    {
        let _ = dir;
        Ok(())
    }
}

pub fn open_external_https_url(raw_url: &str) -> Result<(), String> {
    let url = raw_url.trim();
    if !crate::patcher::is_valid_release_url(url) {
        return Err("Blocked untrusted URL".to_string());
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", url])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("Не удалось открыть ссылку: {e}"))?;
        Ok(())
    }
    #[cfg(target_os = "linux")]
    {
        Command::new("xdg-open")
            .arg(url)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("Не удалось открыть ссылку: {e}"))?;
        Ok(())
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(url)
            .spawn()
            .map_err(|e| format!("Не удалось открыть ссылку: {e}"))?;
        Ok(())
    }
    #[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
    {
        let _ = url;
        Ok(())
    }
}

pub fn fetch_https_json_with_timeout(
    url: &str,
    user_agent: &str,
    timeout_secs: u64,
) -> Result<String, String> {
    if !url.starts_with("https://") {
        return Err("Only HTTPS URLs are permitted".to_string());
    }
    let timeout_str = timeout_secs.clamp(2, 20).to_string();
    let mut cmd = Command::new("curl");
    cmd.args([
        "--proto",
        "=https",
        "--tlsv1.2",
        "--max-time",
        &timeout_str,
        "--connect-timeout",
        "5",
        "-fsSL",
        "-H",
        "Accept: application/vnd.github+json",
        "-H",
        &format!("User-Agent: {user_agent}"),
        url,
    ]);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    if let Ok(out) = cmd.output() {
        if out.status.success() {
            return String::from_utf8(out.stdout)
                .map_err(|e| format!("UTF-8 decode error: {e}"));
        }
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        let ps_cmd = format!(
            "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; \
             (Invoke-RestMethod -Uri '{}' -Headers @{{'User-Agent'='{}';'Accept'='application/vnd.github+json'}} -TimeoutSec {} | ConvertTo-Json -Depth 6 -Compress)",
            url.replace('\'', "''"),
            user_agent.replace('\'', "''"),
            timeout_secs.clamp(2, 20)
        );
        if let Ok(out) = Command::new("powershell")
            .args(["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", &ps_cmd])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
        {
            if out.status.success() {
                return String::from_utf8(out.stdout)
                    .map_err(|e| format!("UTF-8 decode error: {e}"));
            }
        }
    }
    Err("offline_or_request_failed".to_string())
}

pub fn download_https_file_with_timeout(
    url: &str,
    dest: &Path,
    user_agent: &str,
    timeout_secs: u64,
) -> Result<u64, String> {
    if !url.starts_with("https://") {
        return Err("Only HTTPS URLs are permitted".to_string());
    }
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed to create download dir: {e}"))?;
    }
    let timeout_str = timeout_secs.clamp(15, 300).to_string();
    let dest_str = dest.to_string_lossy().to_string();
    let mut cmd = Command::new("curl");
    cmd.args([
        "--proto",
        "=https",
        "--tlsv1.2",
        "--max-time",
        &timeout_str,
        "--connect-timeout",
        "15",
        "--max-filesize",
        "262144000",
        "-fsSL",
        "-H",
        &format!("User-Agent: {user_agent}"),
        "-o",
        &dest_str,
        url,
    ]);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    if let Ok(out) = cmd.output() {
        if out.status.success() {
            if let Ok(meta) = fs::metadata(dest) {
                if meta.len() > 0 {
                    return Ok(meta.len());
                }
            }
        }
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        let ps_cmd = format!(
            "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; \
             $ProgressPreference = 'SilentlyContinue'; \
             Invoke-WebRequest -Uri '{}' -Headers @{{'User-Agent'='{}'}} -OutFile '{}' -TimeoutSec {}",
            url.replace('\'', "''"),
            user_agent.replace('\'', "''"),
            dest_str.replace('\'', "''"),
            timeout_secs.clamp(15, 300)
        );
        if let Ok(out) = Command::new("powershell")
            .args(["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", &ps_cmd])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
        {
            if out.status.success() {
                if let Ok(meta) = fs::metadata(dest) {
                    if meta.len() > 0 {
                        return Ok(meta.len());
                    }
                }
            }
        }
    }
    Err("download_failed".to_string())
}

#[derive(serde::Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct ThemeHint {
    pub backdrop_data_url: Option<String>,
    pub accent_rgb: Option<String>,
    pub radius_px: Option<u32>,
}

fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((n >> 18) & 63) as usize] as char);
        out.push(TABLE[((n >> 12) & 63) as usize] as char);
        out.push(if chunk.len() > 1 {
            TABLE[((n >> 6) & 63) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TABLE[(n & 63) as usize] as char
        } else {
            '='
        });
    }
    out
}

fn image_to_data_url(path: &Path) -> Option<String> {
    let meta = fs::metadata(path).ok()?;
    if meta.len() == 0 || meta.len() > 2_500_000 {
        return None;
    }
    let ext = path.extension()?.to_string_lossy().to_lowercase();
    let mime = match ext.as_str() {
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "webp" => "image/webp",
        "gif" => "image/gif",
        _ => return None,
    };
    let bytes = fs::read(path).ok()?;
    Some(format!("data:{mime};base64,{}", encode_base64(&bytes)))
}

fn find_preview_in_dir(dir: &Path) -> Option<PathBuf> {
    for name in ["preview.jpg", "preview.png", "preview.webp", "preview.gif"] {
        let p = dir.join(name);
        if p.is_file() {
            return Some(p);
        }
    }
    None
}

fn safe_workshop_folder_candidate(raw_id: &str) -> Option<String> {
    let trimmed = raw_id.trim();
    if trimmed.is_empty()
        || trimmed == "."
        || trimmed == ".."
        || trimmed.contains("..")
        || trimmed.contains(['/', '\\', '\0', ':'])
    {
        return None;
    }
    // wallpaperEngine stores either folder id ("123456") or "<folder>_<filename>"
    let folder = trimmed.split('_').next().unwrap_or(trimmed);
    if folder.is_empty() || folder == "." || folder == ".." {
        return None;
    }
    Some(folder.to_string())
}

pub fn normalize_patcher_accent_rgb(raw: &str) -> Option<String> {
    let parts: Vec<&str> = raw.split(',').map(|s| s.trim()).collect();
    if parts.len() != 3 {
        return None;
    }
    let mut r = parts[0].parse::<u8>().ok()? as f32;
    let mut g = parts[1].parse::<u8>().ok()? as f32;
    let mut b = parts[2].parse::<u8>().ok()? as f32;
    let max_c = r.max(g).max(b);
    if max_c < 18.0 {
        return None;
    }
    if max_c < 165.0 {
        let scale = 180.0 / max_c;
        r = (r * scale).min(255.0);
        g = (g * scale).min(255.0);
        b = (b * scale).min(255.0);
    }
    let luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if luma < 128.0 {
        let lift = ((128.0 - luma) / (255.0 - luma).max(1.0)).clamp(0.0, 0.85);
        r += (255.0 - r) * lift;
        g += (255.0 - g) * lift;
        b += (255.0 - b) * lift;
    }
    Some(format!("{}, {}, {}", r.round() as u8, g.round() as u8, b.round() as u8))
}

pub fn read_theme_hint(workshop_dir: &str) -> ThemeHint {
    let mut hint = ThemeHint::default();
    let mut active_wp_id: Option<String> = None;

    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(active_cfg) = crate::patcher::resolve_active_config_dir() {
        candidates.push(active_cfg.join("agy_appearance.json"));
    }
    if let Some(cfg_dir) = get_antigravity_config_dir() {
        candidates.push(cfg_dir.join("agy_appearance.json"));
        candidates.push(cfg_dir.join("Shared").join("agy_appearance.json"));
        if let Some(parent) = cfg_dir.parent() {
            candidates.push(parent.join("antigravity").join("agy_appearance.json"));
        }
    }
    for cfg_path in candidates {
        if let Ok(raw) = fs::read_to_string(&cfg_path) {
            if let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) {
                if hint.accent_rgb.is_none() {
                    if let Some(rgb) = val
                        .get("accentRgb")
                        .or_else(|| val.get("accent_rgb"))
                        .and_then(|v| v.as_str())
                    {
                        if let Some(safe) = normalize_patcher_accent_rgb(rgb) {
                            hint.accent_rgb = Some(safe);
                        }
                    }
                }
                if active_wp_id.is_none() {
                    if let Some(id) = val
                        .get("currentId")
                        .or_else(|| val.get("wallpaperId"))
                        .or_else(|| val.get("selectedId"))
                        .or_else(|| val.get("activeWallpaperId"))
                        .and_then(|v| v.as_str())
                    {
                        if !id.trim().is_empty() {
                            active_wp_id = Some(id.trim().to_string());
                        }
                    }
                }
                if hint.radius_px.is_none() {
                    if let Some(rad) = val.get("radiusPx").and_then(|v| v.as_u64()) {
                        hint.radius_px = Some((rad as u32).min(18));
                    }
                }
                if hint.accent_rgb.is_some() && active_wp_id.is_some() && hint.radius_px.is_some() {
                    break;
                }
            }
        }
    }

    let ws_path = if !workshop_dir.trim().is_empty() {
        PathBuf::from(workshop_dir.trim())
    } else {
        let (found, _) = find_wallpaper_workshop();
        PathBuf::from(found)
    };

    if ws_path.is_dir() {
        if let Some(id) = active_wp_id {
            if let Some(safe_folder) = safe_workshop_folder_candidate(&id) {
                let folder = ws_path.join(&safe_folder);
                if folder.is_dir() {
                    if let Some(preview) = find_preview_in_dir(&folder) {
                        hint.backdrop_data_url = image_to_data_url(&preview);
                    }
                }
            }
        }
        if hint.backdrop_data_url.is_none() {
            if let Ok(rd) = fs::read_dir(&ws_path) {
                for entry in rd.filter_map(|e| e.ok()) {
                    if entry.path().is_dir() {
                        if let Some(preview) = find_preview_in_dir(&entry.path()) {
                            if let Some(url) = image_to_data_url(&preview) {
                                hint.backdrop_data_url = Some(url);
                                break;
                            }
                        }
                    }
                }
            }
        }
    }

    hint
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extract_vdf_path_parses_steam_library_line() {
        let line = r#"		"path"		"/home/tester/.local/share/Steam""#;
        let parsed = extract_vdf_path(line).expect("should parse vdf path");
        assert!(parsed.contains("Steam"));
    }

    #[test]
    fn encode_base64_matches_rfc4648() {
        assert_eq!(encode_base64(b"hello"), "aGVsbG8=");
        assert_eq!(encode_base64(b"antigravity"), "YW50aWdyYXZpdHk=");
    }

    #[test]
    fn safe_workshop_folder_candidate_blocks_traversal_and_extracts_id() {
        assert_eq!(safe_workshop_folder_candidate("123456"), Some("123456".to_string()));
        assert_eq!(safe_workshop_folder_candidate("123456_bg.mp4"), Some("123456".to_string()));
        assert_eq!(safe_workshop_folder_candidate("../etc/passwd"), None);
        assert_eq!(safe_workshop_folder_candidate("..\\Windows"), None);
        assert_eq!(safe_workshop_folder_candidate(".."), None);
        assert_eq!(safe_workshop_folder_candidate("C:\\evil"), None);
        assert_eq!(safe_workshop_folder_candidate(""), None);
    }

    #[test]
    fn is_valid_antigravity_dir_requires_app_asar() {
        let dir = std::env::temp_dir().join(format!("agy_valid_dir_{}", std::process::id()));
        let res_dir = dir.join("resources");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&res_dir).unwrap();
        assert!(!is_valid_antigravity_dir(&dir), "Dir without resources/app.asar must be invalid");
        fs::write(res_dir.join("app.asar"), b"dummy").unwrap();
        assert!(is_valid_antigravity_dir(&dir), "Dir with resources/app.asar must be valid");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn is_exe_under_dir_scopes_to_target_install_dir() {
        if cfg!(windows) {
            let scope = r"c:\apps\antigravity";
            assert!(is_exe_under_dir(Path::new(r"C:\Apps\Antigravity\Antigravity.exe"), scope));
            assert!(is_exe_under_dir(Path::new(r"C:\Apps\Antigravity\resources\bin\language_server_windows_x64.exe"), scope));
            assert!(!is_exe_under_dir(Path::new(r"C:\Apps\Antigravity2\Antigravity.exe"), scope));
            assert!(!is_exe_under_dir(Path::new(r"D:\Other\Antigravity\Antigravity.exe"), scope));
        } else {
            let scope = "/opt/Antigravity";
            assert!(is_exe_under_dir(Path::new("/opt/Antigravity/antigravity"), scope));
            assert!(!is_exe_under_dir(Path::new("/opt/Antigravity2/antigravity"), scope));
            assert!(!is_exe_under_dir(Path::new("/usr/bin/antigravity"), scope));
        }
    }

    #[cfg(windows)]
    #[test]
    fn extract_windows_install_dir_handles_quotes_and_uninstaller_path() {
        let dir = std::env::temp_dir().join(format!("agy_extract_reg_{}", std::process::id()));
        let res_dir = dir.join("resources");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&res_dir).unwrap();
        fs::write(res_dir.join("app.asar"), b"dummy").unwrap();

        assert_eq!(extract_windows_install_dir(&dir.to_string_lossy()), Some(dir.clone()));
        let quoted_exe = format!("\"{}\"", dir.join("unins000.exe").display());
        assert_eq!(extract_windows_install_dir(&quoted_exe), Some(dir.clone()));
        assert_eq!(extract_windows_install_dir(""), None);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn normalize_patcher_accent_rgb_rejects_black_and_lifts_dark_accents() {
        assert_eq!(normalize_patcher_accent_rgb("0, 0, 0"), None);
        assert_eq!(normalize_patcher_accent_rgb("10, 12, 16"), None);
        assert_eq!(normalize_patcher_accent_rgb("#111827"), None);
        assert_eq!(normalize_patcher_accent_rgb("96, 165, 250"), Some("96, 165, 250".to_string()));
        let lifted = normalize_patcher_accent_rgb("37, 99, 235").expect("dark saturated blue must lift cleanly");
        let parts: Vec<u8> = lifted.split(',').map(|s| s.trim().parse::<u8>().unwrap()).collect();
        let luma = 0.2126 * parts[0] as f32 + 0.7152 * parts[1] as f32 + 0.0722 * parts[2] as f32;
        assert!(luma >= 125.0, "Lifted accent luma ({luma}) must stay readable on dark UI");
    }

    #[test]
    fn theme_hint_serializes_radius_px_as_camel_case() {
        let hint = ThemeHint {
            backdrop_data_url: None,
            accent_rgb: Some("96, 165, 250".to_string()),
            radius_px: Some(4),
        };
        let json = serde_json::to_value(&hint).expect("ThemeHint must serialize to JSON");
        assert_eq!(json["radiusPx"], serde_json::json!(4));
        assert_eq!(json["accentRgb"], serde_json::json!("96, 165, 250"));

        let default_hint = ThemeHint::default();
        assert_eq!(default_hint.radius_px, None);
    }

    #[test]
    fn format_windows_cli_flag_arg_escapes_trailing_backslashes() {
        assert_eq!(
            format_windows_cli_flag_arg("--ag-dir=", r"C:\Antigravity\"),
            r#"--ag-dir="C:\Antigravity\\""#
        );
        assert_eq!(
            format_windows_cli_flag_arg("--ag-dir=", r#"C:\My "Dir"\app"#),
            r#"--ag-dir="C:\My \"Dir\"\app""#
        );
    }
}
