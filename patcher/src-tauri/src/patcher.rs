//! Core patching workflow: dry-run verification, atomic backup/swap,
//! module injection, rollback, and shared Antigravity config synchronization.

use crate::asar::{self, AsarArchive, AsarEntry};
use crate::system::{self, RunningProcess};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

// Legacy pre-restructuring filenames retained only for upgrade detection & rollback cleanup.
pub const LEGACY_AUTONOMOUS_MODULES: &[&str] = &[
    "wallpaperEngine.js",
    "agyExtras.js",
    "agyMediaDaemon.js",
    "agyI18n.js",
    "agyUiContrast.js",
    "agyTabManager.js",
    "agyShellViews.js",
    "agyAccounts.js",
    "agyWinUserIsolation.js",
];

pub const AGY_CORE_MARKER: &str = "dist/agy/core/bootstrap.js";
pub const AGY_IN_ASAR_MANIFEST: &str = "dist/agy_patch_manifest.json";
pub const LEGACY_MARKER: &str = "dist/wallpaperEngine.js";
pub const PATCH_MANIFEST_FILENAME: &str = "patch-manifest.json";
pub const HOST_HOOKS_RELPATH: &str = "hooks/host-hooks.json";
pub const DEFAULT_TARGET_ANTIGRAVITY_VERSION: &str = "2.39.x";

fn default_schema_v2() -> u32 {
    2
}

fn default_expected_count() -> usize {
    1
}

fn default_target_antigravity_version() -> String {
    DEFAULT_TARGET_ANTIGRAVITY_VERSION.to_string()
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PatchManifestSpec {
    #[serde(default = "default_schema_v2")]
    schema_version: u32,
    #[serde(default = "default_target_antigravity_version")]
    target_antigravity_version: String,
    #[serde(default)]
    hooks_file: Option<String>,
    #[serde(default)]
    source_root: Option<String>,
    #[serde(default)]
    deploy_root: Option<String>,
    files: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostHookSpec {
    pub id: String,
    pub mode: String,
    pub anchor: String,
    #[serde(default = "default_expected_count")]
    pub expected_count: usize,
    pub code: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostHookFileSpec {
    pub target: String,
    #[serde(default = "default_true")]
    pub required: bool,
    pub hooks: Vec<HostHookSpec>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostHooksManifest {
    pub files: Vec<HostHookFileSpec>,
}

fn default_true() -> bool {
    true
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ModuleOptions {
    pub antigravity_path: String,
    pub wallpaper: bool,
    pub wallpaper_dir: String,
    pub media: bool,
    pub context: bool,
    pub i18n: bool,
    pub accounts: bool,
}

impl Default for ModuleOptions {
    fn default() -> Self {
        Self {
            antigravity_path: String::new(),
            wallpaper: true,
            wallpaper_dir: String::new(),
            media: true,
            context: true,
            i18n: true,
            accounts: true,
        }
    }
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PatcherStatus {
    pub antigravity_path: String,
    pub customization_found: bool,
    pub version: String,
    pub target_antigravity_version: String,
    pub installed_patcher_version: Option<String>,
    pub state: String, // "patched" | "original" | "not_found" | "corrupted"
    pub has_backup: bool,
    pub asar_size: u64,
    pub wallpaper_path: String,
    pub wallpaper_count: usize,
    pub running_processes: Vec<RunningProcess>,
    pub installed_at: Option<String>,
    pub write_permission: bool,
    pub can_elevate: bool,
    pub can_relaunch_admin: bool,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticsResult {
    pub write_permission: bool,
    pub can_elevate: bool,
    pub dry_run_passed: bool,
    pub errors: Vec<String>,
    pub backup_exists: bool,
    pub running_processes: Vec<RunningProcess>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ProgressEvent {
    pub stage: String,
    pub percent: u8,
    pub level: String, // "info" | "success" | "warn" | "error"
}

fn is_valid_customization_dir(candidate: &Path) -> bool {
    candidate.join(PATCH_MANIFEST_FILENAME).is_file()
        && candidate.join("hooks").join("host-hooks.json").is_file()
        && candidate.join("agy").is_dir()
}

fn load_patch_manifest(cust_dir: &Path) -> Result<PatchManifestSpec, String> {
    let manifest_path = cust_dir.join(PATCH_MANIFEST_FILENAME);
    let raw = fs::read_to_string(&manifest_path)
        .map_err(|e| format!("Не удалось прочитать {}: {e}", manifest_path.display()))?;
    let spec: PatchManifestSpec = serde_json::from_str(&raw)
        .map_err(|e| format!("Некорректный JSON в {}: {e}", manifest_path.display()))?;
    if spec.schema_version == 0 || spec.files.is_empty() {
        return Err("Манифест patch-manifest.json пуст или содержит неверную схему.".to_string());
    }
    Ok(spec)
}

fn load_host_hooks(cust_dir: &Path, manifest: Option<&PatchManifestSpec>) -> Result<HostHooksManifest, String> {
    let rel = manifest
        .and_then(|m| m.hooks_file.as_deref())
        .unwrap_or(HOST_HOOKS_RELPATH);
    let hooks_path = cust_dir.join(rel.replace('/', std::path::MAIN_SEPARATOR_STR));
    let raw = fs::read_to_string(&hooks_path)
        .map_err(|e| format!("Не удалось прочитать {}: {e}", hooks_path.display()))?;
    let spec: HostHooksManifest = serde_json::from_str(&raw)
        .map_err(|e| format!("Некорректный JSON в {}: {e}", hooks_path.display()))?;
    if spec.files.is_empty() {
        return Err("Реестр якорей host-hooks.json пуст.".to_string());
    }
    Ok(spec)
}

pub fn apply_host_hooks_to_text(
    source_text: &str,
    target: &str,
    hooks: &[HostHookSpec],
) -> Result<String, String> {
    let mut normalized = source_text.replace("\r\n", "\n");
    for hook in hooks {
        let anchor = hook.anchor.replace("\r\n", "\n");
        if anchor.is_empty() || hook.expected_count == 0 {
            return Err(format!("Некорректный якорь {target} [{}]", hook.id));
        }
        let actual = normalized.matches(&anchor).count();
        if actual != hook.expected_count {
            return Err(format!(
                "Якорь не совпал в {target} [{}]: ожидалось {}, найдено {actual}",
                hook.id, hook.expected_count
            ));
        }
        let replacement = match hook.mode.as_str() {
            "replace" => hook.code.clone(),
            "insert_after" => format!("{anchor}{}", hook.code),
            "insert_before" => format!("{}{anchor}", hook.code),
            other => {
                return Err(format!(
                    "Неизвестный режим якоря '{other}' в {target} [{}]",
                    hook.id
                ));
            }
        };
        normalized = normalized.replacen(&anchor, &replacement, 1);
    }
    Ok(normalized)
}

fn apply_host_hooks_to_entries(
    entries: &mut BTreeMap<String, AsarEntry>,
    hooks_spec: &HostHooksManifest,
    validate_only: bool,
) -> Vec<String> {
    let mut errors = Vec::new();
    for file_entry in &hooks_spec.files {
        match entries.get(&file_entry.target) {
            Some(AsarEntry::Packed { data, executable }) => {
                let exec_flag = *executable;
                match std::str::from_utf8(data) {
                    Ok(text) => match apply_host_hooks_to_text(text, &file_entry.target, &file_entry.hooks) {
                        Ok(transformed) => {
                            if !validate_only {
                                entries.insert(
                                    file_entry.target.clone(),
                                    AsarEntry::Packed {
                                        data: transformed.into_bytes(),
                                        executable: exec_flag,
                                    },
                                );
                            }
                        }
                        Err(e) => errors.push(e),
                    },
                    Err(e) => errors.push(format!("Ошибка декодирования UTF-8 для {}: {e}", file_entry.target)),
                }
            }
            _ => {
                if file_entry.required {
                    errors.push(format!("В целевом ASAR отсутствует {}", file_entry.target));
                }
            }
        }
    }
    errors
}

pub fn locate_customization_dir() -> Option<PathBuf> {
    if let Ok(exe) = std::env::current_exe() {
        let mut dir = exe.parent().map(Path::to_path_buf);
        for _ in 0..5 {
            if let Some(ref d) = dir {
                let candidate = d.join("customization");
                if is_valid_customization_dir(&candidate) {
                    return Some(candidate);
                }
                dir = d.parent().map(Path::to_path_buf);
            } else {
                break;
            }
        }
    }

    if let Ok(cwd) = std::env::current_dir() {
        let mut dir = Some(cwd);
        for _ in 0..3 {
            if let Some(ref d) = dir {
                let candidate = d.join("customization");
                if is_valid_customization_dir(&candidate) {
                    return Some(candidate);
                }
                dir = d.parent().map(Path::to_path_buf);
            }
        }
    }

    #[cfg(target_os = "linux")]
    {
        let mut linux_fallbacks = vec![
            PathBuf::from("/usr/share/ave-maria-patcher/customization"),
            PathBuf::from("/usr/local/share/ave-maria-patcher/customization"),
        ];
        if let Ok(xdg_data) = std::env::var("XDG_DATA_HOME") {
            if !xdg_data.trim().is_empty() {
                linux_fallbacks.push(PathBuf::from(xdg_data).join("ave-maria-patcher/customization"));
            }
        } else if let Some(home) = system::unix_user_home() {
            linux_fallbacks.push(home.join(".local/share/ave-maria-patcher/customization"));
        }
        for candidate in linux_fallbacks {
            if is_valid_customization_dir(&candidate) {
                return Some(candidate);
            }
        }
    }

    None
}

pub fn resolve_target_antigravity_version(cust_dir: Option<&Path>) -> String {
    if let Some(dir) = cust_dir {
        if let Ok(spec) = load_patch_manifest(dir) {
            let trimmed = spec.target_antigravity_version.trim();
            if !trimmed.is_empty() {
                return trimmed.to_string();
            }
        }
    }
    DEFAULT_TARGET_ANTIGRAVITY_VERSION.to_string()
}

pub fn get_status(ag_dir: &str) -> PatcherStatus {
    let ag_dir = ag_dir.trim();
    let cust_dir = locate_customization_dir();
    let customization_found = cust_dir.is_some();
    let target_antigravity_version = resolve_target_antigravity_version(cust_dir.as_deref());
    let running_processes = system::get_running_processes_for_dir(ag_dir);
    let (wallpaper_path, wallpaper_count) = system::find_wallpaper_workshop();

    if ag_dir.is_empty() {
        return PatcherStatus {
            antigravity_path: String::new(),
            customization_found,
            version: "—".to_string(),
            target_antigravity_version,
            installed_patcher_version: None,
            state: "not_found".to_string(),
            has_backup: false,
            asar_size: 0,
            wallpaper_path,
            wallpaper_count,
            running_processes,
            installed_at: None,
            write_permission: false,
            can_elevate: false,
            can_relaunch_admin: false,
        };
    }

    let res_dir = Path::new(ag_dir).join("resources");
    let write_permission = system::check_write_permission(&res_dir);
    let can_elevate = !write_permission && system::can_elevate();
    let can_relaunch_admin = cfg!(windows) && can_elevate;
    let asar_path = res_dir.join("app.asar");
    let orig_path = res_dir.join("app.asar.orig");
    let manifest_path = res_dir.join("agy_patch_manifest.json");

    let has_backup = orig_path.exists();
    let asar_size = fs::metadata(&asar_path).map(|m| m.len()).unwrap_or(0);

    let parsed_manifest = fs::read_to_string(&manifest_path)
        .ok()
        .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok());
    let installed_at = parsed_manifest.as_ref().and_then(|v| {
        v.get("installed_at")
            .or_else(|| v.get("date"))
            .and_then(|d| d.as_str())
            .map(|s| s.to_string())
    });
    let installed_patcher_version = parsed_manifest.as_ref().and_then(|v| {
        v.get("version")
            .and_then(|ver| ver.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
    });

    if !asar_path.exists() {
        return PatcherStatus {
            antigravity_path: ag_dir.to_string(),
            customization_found,
            version: "—".to_string(),
            target_antigravity_version,
            installed_patcher_version,
            state: "not_found".to_string(),
            has_backup,
            asar_size,
            wallpaper_path,
            wallpaper_count,
            running_processes,
            installed_at,
            write_permission,
            can_elevate,
            can_relaunch_admin,
        };
    }

    let mut version = "—".to_string();
    let mut is_patched = false;
    let mut is_corrupted = false;

    match AsarArchive::open(&asar_path) {
        Ok(archive) => {
            if archive.verify_structural_bounds().is_err() {
                is_corrupted = true;
            } else {
                if let Ok(Some(pkg_bytes)) = archive.read_file("package.json") {
                    if let Ok(pkg) = serde_json::from_slice::<serde_json::Value>(&pkg_bytes) {
                        if let Some(v) = pkg.get("version").and_then(|v| v.as_str()) {
                            version = v.to_string();
                        }
                    }
                }
                is_patched = archive.has_file(AGY_CORE_MARKER) || archive.has_file(LEGACY_MARKER);
            }
        }
        Err(_) => {
            is_corrupted = true;
        }
    }

    let state = if is_corrupted {
        "corrupted".to_string()
    } else if is_patched {
        "patched".to_string()
    } else {
        "original".to_string()
    };

    PatcherStatus {
        antigravity_path: ag_dir.to_string(),
        customization_found,
        version,
        target_antigravity_version,
        installed_patcher_version,
        state,
        has_backup,
        asar_size,
        wallpaper_path,
        wallpaper_count,
        running_processes,
        installed_at,
        write_permission,
        can_elevate,
        can_relaunch_admin,
    }
}

pub fn dry_run(ag_dir: &str) -> DiagnosticsResult {
    let ag_dir = ag_dir.trim();
    let mut errors = Vec::new();

    let mut loaded_hooks: Option<HostHooksManifest> = None;

    if let Some(cust_dir) = locate_customization_dir() {
        match load_patch_manifest(&cust_dir) {
            Ok(manifest) => {
                let agy_dir = cust_dir.join(manifest.source_root.as_deref().unwrap_or("agy"));
                for rel in &manifest.files {
                    let norm_rel = rel.replace('\\', "/");
                    if norm_rel.is_empty() || norm_rel.starts_with('/') || norm_rel.split('/').any(|s| s == "..") {
                        errors.push(format!("Небезопасный путь в patch-manifest.json: {rel}"));
                        continue;
                    }
                    if !agy_dir.join(norm_rel.replace('/', std::path::MAIN_SEPARATOR_STR)).is_file() {
                        errors.push(format!("Отсутствует файл патча: customization/agy/{norm_rel}"));
                    }
                }
                match load_host_hooks(&cust_dir, Some(&manifest)) {
                    Ok(h) => loaded_hooks = Some(h),
                    Err(e) => errors.push(e),
                }
            }
            Err(e) => errors.push(e),
        }
    } else {
        errors.push("Каталог customization/ не найден рядом с патчером.".to_string());
    }

    if ag_dir.is_empty() {
        errors.push("Не указан каталог Antigravity.".to_string());
        return DiagnosticsResult {
            write_permission: false,
            can_elevate: false,
            dry_run_passed: false,
            errors,
            backup_exists: false,
            running_processes: system::get_running_processes(),
        };
    }

    let res_dir = Path::new(ag_dir).join("resources");
    let asar_path = res_dir.join("app.asar");
    let orig_path = res_dir.join("app.asar.orig");

    let write_permission = if res_dir.is_dir() {
        system::check_write_permission(&res_dir)
    } else {
        errors.push(format!("Каталог resources не найден: {}", res_dir.display()));
        false
    };

    let backup_action = evaluate_backup_state(&asar_path, &orig_path);
    let source_asar: Option<&Path> = match backup_action {
        BackupAction::RefreshOrigFromLive => Some(&asar_path),
        BackupAction::UseExistingOrig => Some(&orig_path),
        BackupAction::RefusePoisoned => {
            if !asar_path.exists() {
                errors.push(format!("Файл ASAR не найден: {}", asar_path.display()));
            } else {
                errors.push(
                    "Исходный app.asar уже пропатчен, а чистый бэкап app.asar.orig отсутствует или повреждён. Выполните «Восстановить» перед повторной установкой."
                        .to_string(),
                );
            }
            None
        }
    };

    if let Some(src_asar) = source_asar {
        if !src_asar.exists() {
            errors.push(format!("Файл ASAR не найден: {}", src_asar.display()));
        } else {
            match AsarArchive::open(src_asar) {
                Ok(archive) => {
                    if let Err(e) = archive.verify_structural_bounds() {
                        errors.push(format!("Повреждена структура ASAR: {e}"));
                    } else if let Some(ref hooks) = loaded_hooks {
                        match archive.read_all_entries() {
                            Ok(mut entries) => {
                                errors.extend(apply_host_hooks_to_entries(&mut entries, hooks, true));
                            }
                            Err(e) => errors.push(format!("Не удалось прочитать содержимое ASAR: {e}")),
                        }
                    }
                }
                Err(e) => errors.push(format!("Не удалось прочитать ASAR: {e}")),
            }
        }
    }

    DiagnosticsResult {
        write_permission,
        can_elevate: !write_permission && system::can_elevate(),
        dry_run_passed: errors.is_empty(),
        errors,
        backup_exists: orig_path.exists(),
        running_processes: system::get_running_processes_for_dir(ag_dir),
    }
}

#[cfg(unix)]
fn set_readable_mode(path: &Path) {
    use std::os::unix::fs::PermissionsExt;
    let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o644));
}

struct PatchLockGuard {
    path: PathBuf,
    owner_pid: u32,
}

impl Drop for PatchLockGuard {
    fn drop(&mut self) {
        if let Ok(meta) = fs::symlink_metadata(&self.path) {
            if !meta.file_type().is_symlink() && meta.file_type().is_file() {
                if let Some(file_pid) = read_lock_pid(&self.path, &meta) {
                    if file_pid != self.owner_pid {
                        return;
                    }
                }
                let _ = fs::remove_file(&self.path);
            }
        }
    }
}

struct ReapLockGuard(PathBuf);

impl Drop for ReapLockGuard {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

fn normalize_lock_dir(res_dir: &Path) -> String {
    let resolved = fs::canonicalize(res_dir).unwrap_or_else(|_| {
        if res_dir.is_absolute() {
            res_dir.to_path_buf()
        } else {
            std::env::current_dir()
                .map(|cwd| cwd.join(res_dir))
                .unwrap_or_else(|_| res_dir.to_path_buf())
        }
    });
    let mut s = resolved.to_string_lossy().to_string();
    #[cfg(windows)]
    {
        if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
            s = format!(r"\\{rest}");
        } else if let Some(rest) = s.strip_prefix(r"\\?\") {
            s = rest.to_string();
        }
        s = s.replace('/', "\\");
        while s.len() > 3 && s.ends_with('\\') {
            s.pop();
        }
        s = s.to_lowercase();
    }
    #[cfg(not(windows))]
    {
        while s.len() > 1 && s.ends_with('/') {
            s.pop();
        }
    }
    s
}

fn unified_lock_dir() -> PathBuf {
    #[cfg(unix)]
    {
        let tmp = Path::new("/tmp");
        if tmp.is_dir() {
            return tmp.to_path_buf();
        }
    }
    std::env::temp_dir()
}

fn open_lock_readonly_nofollow(path: &Path) -> std::io::Result<fs::File> {
    let mut opts = OpenOptions::new();
    opts.read(true);
    #[cfg(all(target_os = "linux", any(target_arch = "x86_64", target_arch = "x86")))]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.custom_flags(0o400000); // O_NOFOLLOW
    }
    #[cfg(all(target_os = "linux", target_arch = "aarch64"))]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.custom_flags(0o100000); // O_NOFOLLOW
    }
    #[cfg(target_os = "macos")]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.custom_flags(0x0100); // O_NOFOLLOW
    }
    opts.open(path)
}

fn read_lock_pid(path: &Path, expected_lstat: &fs::Metadata) -> Option<u32> {
    let mut file = open_lock_readonly_nofollow(path).ok()?;
    let fd_meta = file.metadata().ok()?;
    if !fd_meta.file_type().is_file() {
        return None;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if fd_meta.dev() != expected_lstat.dev() || fd_meta.ino() != expected_lstat.ino() {
            return None;
        }
    }
    #[cfg(not(unix))]
    {
        let _ = expected_lstat;
    }
    let mut buf = [0u8; 256];
    let n = file.read(&mut buf).ok()?;
    let text = std::str::from_utf8(&buf[..n]).ok()?;
    for line in text.lines() {
        if let Some(pid_str) = line.trim().strip_prefix("pid=") {
            if let Ok(pid) = pid_str.trim().parse::<u32>() {
                return Some(pid);
            }
        }
    }
    None
}

fn create_exclusive_lock_file(lock_path: &Path) -> Result<PatchLockGuard, std::io::Error> {
    let mut opts = OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut f = opts.open(lock_path)?;
    let pid = std::process::id();
    let now_secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let _ = writeln!(f, "pid={pid}\ncreated={now_secs}");
    Ok(PatchLockGuard {
        path: lock_path.to_path_buf(),
        owner_pid: pid,
    })
}

fn lock_busy_error() -> String {
    "Другой экземпляр патчера уже выполняет операцию с этим каталогом Antigravity. Дождитесь его завершения."
        .to_string()
}

fn acquire_patch_lock(res_dir: &Path, _writable_res_dir: bool) -> Result<PatchLockGuard, String> {
    let normalized = normalize_lock_dir(res_dir);
    let digest = hex::encode(Sha256::digest(normalized.as_bytes()));
    let lock_path = unified_lock_dir().join(format!("agy_patcher_{}.lock", &digest[..12]));

    match create_exclusive_lock_file(&lock_path) {
        Ok(guard) => return Ok(guard),
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
        Err(e) => return Err(format!("Не удалось создать lockfile патчера: {e}")),
    }

    let reap_path = PathBuf::from(format!("{}.reap", lock_path.display()));
    let mut reap_opts = OpenOptions::new();
    reap_opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        reap_opts.mode(0o600);
    }
    let _reap_guard = match reap_opts.open(&reap_path) {
        Ok(f) => {
            drop(f);
            ReapLockGuard(reap_path)
        }
        Err(_) => {
            // Another reaper is active right now; wait briefly and try fast-path once.
            std::thread::sleep(Duration::from_millis(60));
            return create_exclusive_lock_file(&lock_path).map_err(|e| {
                if e.kind() == std::io::ErrorKind::AlreadyExists {
                    lock_busy_error()
                } else {
                    format!("Не удалось создать lockfile патчера: {e}")
                }
            });
        }
    };

    match fs::symlink_metadata(&lock_path) {
        Ok(meta) => {
            if meta.file_type().is_symlink() || !meta.file_type().is_file() {
                return Err("Обнаружен небезопасный symlink по пути lock-файла патчера.".to_string());
            }
            let age = meta
                .modified()
                .ok()
                .and_then(|m| SystemTime::now().duration_since(m).ok())
                .unwrap_or(Duration::ZERO);
            let is_old = age > Duration::from_secs(15 * 60);
            let parsed_pid = read_lock_pid(&lock_path, &meta);
            let pid_alive = parsed_pid.map(system::is_pid_alive).unwrap_or(false);
            let dead_owner_stale = parsed_pid.is_some() && !pid_alive && age >= Duration::from_secs(1);

            if dead_owner_stale || (is_old && !pid_alive) {
                let _ = fs::remove_file(&lock_path);
            } else {
                return Err(lock_busy_error());
            }
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => return Err(format!("Ошибка проверки lockfile патчера: {e}")),
    }

    drop(_reap_guard);
    create_exclusive_lock_file(&lock_path).map_err(|e| {
        if e.kind() == std::io::ErrorKind::AlreadyExists {
            lock_busy_error()
        } else {
            format!("Не удалось создать lockfile патчера: {e}")
        }
    })
}

#[cfg(target_os = "linux")]
struct StagingDirGuard(PathBuf);

#[cfg(target_os = "linux")]
impl Drop for StagingDirGuard {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[cfg(target_os = "linux")]
fn create_private_staging_dir(prefix: &str) -> Result<StagingDirGuard, String> {
    use std::os::unix::fs::DirBuilderExt;
    let nanos = SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let dir = std::env::temp_dir().join(format!("{prefix}_{}_{nanos}", std::process::id()));
    let mut builder = fs::DirBuilder::new();
    builder.mode(0o700);
    builder
        .create(&dir)
        .map_err(|e| format!("Не удалось создать защищённый staging-каталог: {e}"))?;
    Ok(StagingDirGuard(dir))
}

#[derive(Debug, PartialEq, Eq)]
enum BackupAction {
    /// Live app.asar is stock and differs from (or lacks) app.asar.orig -> refresh backup from live app.asar
    RefreshOrigFromLive,
    /// Existing app.asar.orig is valid stock and matches current stock (or live is already patched) -> use orig
    UseExistingOrig,
    /// Live app.asar is already patched and app.asar.orig is missing or corrupt -> abort to prevent poisoning
    RefusePoisoned,
}

fn has_any_autonomous_module(archive: &AsarArchive) -> bool {
    archive.has_file(AGY_CORE_MARKER)
        || archive.has_file(AGY_IN_ASAR_MANIFEST)
        || archive.has_file(LEGACY_MARKER)
        || LEGACY_AUTONOMOUS_MODULES
            .iter()
            .any(|m| archive.has_file(&format!("dist/{m}")))
}

fn evaluate_backup_state(asar_path: &Path, orig_path: &Path) -> BackupAction {
    let live_is_stock = AsarArchive::open(asar_path)
        .and_then(|a| {
            a.verify_structural_bounds()
                .map(|_| !has_any_autonomous_module(&a))
        })
        .unwrap_or(false);
    let orig_is_valid_stock = orig_path.exists()
        && AsarArchive::open(orig_path)
            .and_then(|a| {
                a.verify_structural_bounds()
                    .map(|_| !has_any_autonomous_module(&a))
            })
            .unwrap_or(false);

    if live_is_stock {
        let differs = !orig_is_valid_stock
            || asar::sha256_file(asar_path).ok() != asar::sha256_file(orig_path).ok();
        if differs {
            BackupAction::RefreshOrigFromLive
        } else {
            BackupAction::UseExistingOrig
        }
    } else if orig_is_valid_stock {
        BackupAction::UseExistingOrig
    } else {
        BackupAction::RefusePoisoned
    }
}

#[allow(dead_code)]
pub fn apply_patch<F>(opts: &ModuleOptions, emit: F) -> Result<(), String>
where
    F: Fn(&str, u8, &str),
{
    apply_patch_with_display_cap(opts, None, emit)
}

pub fn apply_patch_with_display_cap<F>(
    opts: &ModuleOptions,
    display_cap: Option<(u32, u32)>,
    emit: F,
) -> Result<(), String>
where
    F: Fn(&str, u8, &str),
{
    let ag_dir = opts.antigravity_path.trim();
    if ag_dir.is_empty() {
        return Err("Не указан каталог Antigravity.".to_string());
    }

    emit("Проверка совместимости (Dry-Run)...", 10, "info");
    let diag = dry_run(ag_dir);
    if !diag.dry_run_passed {
        return Err(diag.errors.join("\n"));
    }
    let needs_elevation = !diag.write_permission;
    #[cfg(target_os = "linux")]
    if needs_elevation && !diag.can_elevate {
        return Err("Нет прав на запись в каталог resources/. Установите polkit (pkexec) или запустите патчер с правами суперпользователя.".to_string());
    }
    #[cfg(not(target_os = "linux"))]
    if needs_elevation {
        return Err("Нет прав на запись в каталог resources/. Запустите патчер от имени администратора (UAC).".to_string());
    }

    let cust_dir = locate_customization_dir()
        .ok_or_else(|| "Каталог customization/ не найден.".to_string())?;
    let res_dir = Path::new(ag_dir).join("resources");
    let _lock_guard = acquire_patch_lock(&res_dir, !needs_elevation)?;

    let asar_path = res_dir.join("app.asar");
    let orig_path = res_dir.join("app.asar.orig");
    let new_path = res_dir.join("app.asar.new");
    let manifest_path = res_dir.join("agy_patch_manifest.json");

    emit("Остановка процессов Antigravity...", 20, "info");
    if !system::terminate_antigravity_processes_for_dir(ag_dir) {
        return Err("Не удалось завершить процессы Antigravity. Закройте их вручную.".to_string());
    }
    if !system::wait_for_file_unlock(&asar_path, 5) {
        return Err("Файл app.asar заблокирован другим процессом.".to_string());
    }

    let backup_action = evaluate_backup_state(&asar_path, &orig_path);
    let mut refresh_orig_elevated = false;
    let source_asar: &Path = match backup_action {
        BackupAction::RefreshOrigFromLive => {
            if !needs_elevation {
                emit(
                    if orig_path.exists() {
                        "Обнаружено обновление Antigravity — обновление резервной копии app.asar.orig..."
                    } else {
                        "Создание атомарной резервной копии app.asar.orig..."
                    },
                    32,
                    "info",
                );
                asar::atomic_copy_file(&asar_path, &orig_path)?;
                #[cfg(unix)]
                set_readable_mode(&orig_path);
                &orig_path
            } else {
                refresh_orig_elevated = true;
                &asar_path
            }
        }
        BackupAction::UseExistingOrig => &orig_path,
        BackupAction::RefusePoisoned => {
            return Err(
                "Исходный app.asar уже пропатчен, а чистый бэкап app.asar.orig отсутствует или повреждён. Выполните «Восстановить» перед повторной установкой."
                    .to_string(),
            );
        }
    };

    emit("Чтение оригинального архива...", 48, "info");
    let archive = AsarArchive::open(source_asar)?;
    archive.verify_structural_bounds()?;
    let unpacked_dirs = archive.read_unpacked_dirs();
    let mut entries = archive.read_all_entries()?;

    emit("Инъекция модулей и патчей...", 64, "info");
    let manifest_spec = load_patch_manifest(&cust_dir)?;
    let hooks_spec = load_host_hooks(&cust_dir, Some(&manifest_spec))?;

    // Clean any legacy dist/*.js modules or older dist/agy/** files prior to fresh deployment.
    for m in LEGACY_AUTONOMOUS_MODULES {
        entries.remove(&format!("dist/{m}"));
    }
    entries.retain(|k, _| !k.starts_with("dist/agy/"));

    let hook_errors = apply_host_hooks_to_entries(&mut entries, &hooks_spec, false);
    if !hook_errors.is_empty() {
        return Err(format!("Ошибка применения host-hooks:\n{}", hook_errors.join("\n")));
    }

    let agy_dir = cust_dir.join(manifest_spec.source_root.as_deref().unwrap_or("agy"));
    let deploy_root = manifest_spec
        .deploy_root
        .as_deref()
        .unwrap_or("dist/agy")
        .trim_matches('/');
    for rel in &manifest_spec.files {
        let norm_rel = rel.replace('\\', "/");
        let norm_trimmed = norm_rel.trim_start_matches('/');
        let src_path = agy_dir.join(norm_trimmed.replace('/', std::path::MAIN_SEPARATOR_STR));
        let data = fs::read(&src_path)
            .map_err(|e| format!("Ошибка чтения файла патча agy/{norm_trimmed}: {e}"))?;
        entries.insert(
            format!("{deploy_root}/{norm_trimmed}"),
            AsarEntry::Packed {
                data,
                executable: false,
            },
        );
    }

    let orig_sha = asar::sha256_file(source_asar)?;
    let target_ag_version = resolve_target_antigravity_version(Some(&cust_dir));
    let embedded_manifest = json!({
        "patcher": "Ave Maria Antigravity Patcher",
        "schemaVersion": manifest_spec.schema_version,
        "version": env!("CARGO_PKG_VERSION"),
        "target_antigravity_version": target_ag_version,
        "installed_at": Utc::now().to_rfc3339(),
        "antigravity_dir": ag_dir,
        "wallpaper_dir": opts.wallpaper_dir,
        "modules": {
            "wallpaper": opts.wallpaper,
            "media": opts.media,
            "context": opts.context,
            "i18n": opts.i18n,
            "accounts": opts.accounts
        },
        "orig_sha256": orig_sha
    });
    let embedded_bytes = serde_json::to_vec_pretty(&embedded_manifest)
        .map_err(|e| format!("Ошибка сериализации встроенного манифеста: {e}"))?;
    entries.insert(
        AGY_IN_ASAR_MANIFEST.to_string(),
        AsarEntry::Packed {
            data: embedded_bytes,
            executable: false,
        },
    );

    if needs_elevation {
        #[cfg(target_os = "linux")]
        {
            let stage_dir = create_private_staging_dir("agy_patch_stage")?;
            let staged_asar = stage_dir.0.join("app.asar");
            let staged_manifest = stage_dir.0.join("agy_patch_manifest.json");

            emit("Упаковка нового архива app.asar (SHA-256)...", 80, "info");
            asar::write_asar_with_unpacked_dirs(&staged_asar, &entries, &unpacked_dirs)?;

            let target_sha = asar::sha256_file(&staged_asar)?;
            let manifest = build_manifest_json(ag_dir, opts, &orig_sha, &target_sha, &target_ag_version);
            let manifest_bytes = serde_json::to_vec_pretty(&manifest)
                .map_err(|e| format!("Ошибка сериализации манифеста: {e}"))?;
            asar::atomic_write_bytes(&staged_manifest, &manifest_bytes)?;

            emit("Запрос прав администратора (pkexec) для замены app.asar...", 92, "info");
            system::elevated_install_asar(
                &res_dir,
                &staged_asar,
                &staged_manifest,
                &target_sha,
                refresh_orig_elevated,
            )?;
        }
        #[cfg(not(target_os = "linux"))]
        {
            let _ = refresh_orig_elevated;
            return Err("Нет прав на запись в каталог resources/.".to_string());
        }
    } else {
        emit("Упаковка нового архива app.asar (SHA-256)...", 82, "info");
        asar::write_asar_with_unpacked_dirs(&new_path, &entries, &unpacked_dirs)?;

        emit("Атомарная замена app.asar...", 93, "info");
        if let Err(e) = asar::atomic_replace_with_retry(&new_path, &asar_path) {
            let _ = fs::remove_file(&new_path);
            return Err(e);
        }
        #[cfg(unix)]
        set_readable_mode(&asar_path);

        let target_sha = asar::sha256_file(&asar_path)?;
        let manifest = build_manifest_json(ag_dir, opts, &orig_sha, &target_sha, &target_ag_version);
        let manifest_bytes = serde_json::to_vec_pretty(&manifest)
            .map_err(|e| format!("Ошибка сериализации манифеста: {e}"))?;
        asar::atomic_write_bytes(&manifest_path, &manifest_bytes)?;
        #[cfg(unix)]
        set_readable_mode(&manifest_path);
    }

    // Sync custom_wallpapers/ folder and user component toggles directly into Antigravity's shared configs
    sync_user_configs(&cust_dir, opts)?;

    // Automatically pre-optimize any uncached high-res/high-bitrate wallpaper videos once (skips already-cached in <5ms)
    if opts.wallpaper {
        prewarm_video_cache(&cust_dir, opts, display_cap, &emit);
    }

    emit("Патч успешно установлен.", 100, "success");
    Ok(())
}

fn build_manifest_json(
    ag_dir: &str,
    opts: &ModuleOptions,
    orig_sha: &str,
    target_sha: &str,
    target_ag_version: &str,
) -> serde_json::Value {
    json!({
        "patcher": "Ave Maria Antigravity Patcher",
        "version": env!("CARGO_PKG_VERSION"),
        "target_antigravity_version": target_ag_version,
        "installed_at": Utc::now().to_rfc3339(),
        "antigravity_dir": ag_dir,
        "wallpaper_dir": opts.wallpaper_dir,
        "modules": {
            "wallpaper": opts.wallpaper,
            "media": opts.media,
            "context": opts.context,
            "i18n": opts.i18n,
            "accounts": opts.accounts
        },
        "orig_sha256": orig_sha,
        "target_sha256": target_sha
    })
}

fn merge_json_file_with_defaults(
    path: &Path,
    updates: &[(&str, serde_json::Value)],
    defaults_if_missing: &[(&str, serde_json::Value)],
) -> Result<(), String> {
    merge_json_file_with_defaults_mode(path, updates, defaults_if_missing, 0o644)
}

fn merge_json_file_with_defaults_mode(
    path: &Path,
    updates: &[(&str, serde_json::Value)],
    defaults_if_missing: &[(&str, serde_json::Value)],
    unix_mode: u32,
) -> Result<(), String> {
    let mut obj = if path.exists() {
        match fs::read_to_string(path).ok().and_then(|s| {
            serde_json::from_str::<serde_json::Map<String, serde_json::Value>>(&s).ok()
        }) {
            Some(map) => map,
            None => {
                let corrupt_path = path.with_extension("json.corrupt");
                if let Ok(raw) = fs::read(path) {
                    let _ = asar::atomic_write_bytes_with_mode(&corrupt_path, &raw, unix_mode);
                    system::chown_if_sudo(&corrupt_path);
                }
                return Ok(()); // Never silently clobber unreadable user config
            }
        }
    } else {
        serde_json::Map::new()
    };
    for (k, v) in defaults_if_missing {
        if !obj.contains_key(*k) {
            obj.insert((*k).to_string(), v.clone());
        }
    }
    for (k, v) in updates {
        obj.insert((*k).to_string(), v.clone());
    }
    let bytes = serde_json::to_vec_pretty(&serde_json::Value::Object(obj))
        .map_err(|e| format!("Ошибка сериализации {}: {e}", path.display()))?;
    asar::atomic_write_bytes_with_mode(path, &bytes, unix_mode)?;
    system::chown_if_sudo(path);
    Ok(())
}

#[allow(dead_code)]
fn merge_json_file(path: &Path, updates: &[(&str, serde_json::Value)]) {
    let _ = merge_json_file_with_defaults(path, updates, &[]);
}

fn is_system_protected_dir(dir: &Path) -> bool {
    let mut norm = fs::canonicalize(dir)
        .unwrap_or_else(|_| dir.to_path_buf())
        .to_string_lossy()
        .to_string();
    #[cfg(windows)]
    {
        if let Some(stripped) = norm.strip_prefix("\\\\?\\") {
            norm = stripped.to_string();
        }
        norm = norm.to_lowercase();
        let norm = norm.trim_end_matches('\\');
        for env_key in ["ProgramFiles", "ProgramFiles(x86)", "SystemRoot", "WINDIR"] {
            if let Ok(val) = std::env::var(env_key) {
                let p = val.trim().to_lowercase();
                let p = p.trim_end_matches('\\');
                if !p.is_empty() && (norm == p || norm.starts_with(&format!("{p}\\"))) {
                    return true;
                }
            }
        }
        false
    }
    #[cfg(not(windows))]
    {
        let norm = norm.trim_end_matches('/');
        for prefix in ["/usr", "/opt", "/lib", "/etc"] {
            if norm == prefix || norm.starts_with(&format!("{prefix}/")) {
                return true;
            }
        }
        false
    }
}

pub fn resolve_custom_wallpapers_dir(cust_dir: &Path) -> PathBuf {
    let preferred = cust_dir
        .parent()
        .unwrap_or(cust_dir)
        .join("custom_wallpapers");
    if !is_system_protected_dir(&preferred)
        && system::create_dir_all_for_sudo(&preferred).is_ok()
        && system::check_write_permission(&preferred)
    {
        return preferred;
    }
    if let Some(cfg_dir) = system::get_antigravity_config_dir() {
        let fallback = cfg_dir.join("custom_wallpapers");
        if system::create_dir_all_for_sudo(&fallback).is_ok() {
            return fallback;
        }
    }
    preferred
}

#[derive(Default)]
struct PrevModuleState {
    exists: bool,
    wallpaper: Option<bool>,
    media: Option<bool>,
    context: Option<bool>,
    i18n: Option<bool>,
    accounts: Option<bool>,
}

fn read_prev_module_state(config_dir: &Path) -> PrevModuleState {
    let path = config_dir.join("agy_modules_state.json");
    let exists = path.is_file();
    let Ok(raw) = fs::read_to_string(&path) else {
        return PrevModuleState { exists, ..Default::default() };
    };
    let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) else {
        return PrevModuleState { exists, ..Default::default() };
    };
    PrevModuleState {
        exists,
        wallpaper: val.get("wallpaper").and_then(|v| v.as_bool()),
        media: val.get("media").and_then(|v| v.as_bool()),
        context: val.get("context").and_then(|v| v.as_bool()),
        i18n: val.get("i18n").and_then(|v| v.as_bool()),
        accounts: val.get("accounts").and_then(|v| v.as_bool()),
    }
}

fn read_wallpaper_sync_ver(config_dir: &Path) -> u64 {
    let path = config_dir.join("wallpaper_config.json");
    let Ok(raw) = fs::read_to_string(&path) else {
        return 0;
    };
    let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) else {
        return 0;
    };
    val.get("_syncV").and_then(|v| v.as_u64()).unwrap_or(0)
}

fn sync_user_configs_to_dir(config_dir: &Path, custom_dir: &Path, opts: &ModuleOptions) -> Result<(), String> {
    system::create_dir_all_for_sudo(config_dir)
        .map_err(|e| format!("Не удалось создать каталог настроек {}: {e}", config_dir.display()))?;

    let prev = read_prev_module_state(config_dir);
    let legacy_upgrade = prev.exists && read_wallpaper_sync_ver(config_dir) < 2;

    // 1. wallpaper_config.json (custom photos/videos + Steam Workshop dir + patcher sync version marker)
    let mut wp_updates = vec![
        (
            "customWallpaperDir",
            serde_json::Value::String(custom_dir.to_string_lossy().to_string()),
        ),
        ("_syncV", serde_json::Value::Number(serde_json::Number::from(2))),
    ];
    if !opts.wallpaper_dir.trim().is_empty() {
        wp_updates.push((
            "wallpaperDir",
            serde_json::Value::String(opts.wallpaper_dir.trim().to_string()),
        ));
    }
    merge_json_file_with_defaults(&config_dir.join("wallpaper_config.json"), &wp_updates, &[])?;

    // 2. agy_extras_settings.json (module disable is gated via agy_modules_state.json without overwriting user toggles;
    //    re-enabling after a prior patcher disable OR upgrading from pre-v2 stuck configs restores defaults cleanly)
    let mut extras_updates = Vec::new();
    let mut extras_defaults = Vec::new();
    if opts.media {
        if prev.media == Some(false) || legacy_upgrade {
            extras_updates.push(("showPlayer", serde_json::Value::Bool(true)));
        }
        extras_defaults.push(("showPlayer", serde_json::Value::Bool(true)));
    }
    if opts.context {
        if prev.context == Some(false) || legacy_upgrade {
            extras_updates.push(("showContextRing", serde_json::Value::Bool(true)));
        }
        extras_defaults.push(("showContextRing", serde_json::Value::Bool(true)));
    }
    if opts.i18n {
        if prev.i18n == Some(false) {
            extras_updates.push(("lang", serde_json::Value::String("ru".to_string())));
        }
        extras_defaults.push(("lang", serde_json::Value::String("ru".to_string())));
    }
    merge_json_file_with_defaults(
        &config_dir.join("agy_extras_settings.json"),
        &extras_updates,
        &extras_defaults,
    )?;

    // 3. agy_appearance.json (same non-destructive gating + recovery on false -> true or legacy upgrade)
    let mut appearance_updates = Vec::new();
    let mut appearance_defaults = Vec::new();
    if opts.i18n {
        if prev.i18n == Some(false) {
            appearance_updates.push(("lang", serde_json::Value::String("ru".to_string())));
        }
        appearance_defaults.push(("lang", serde_json::Value::String("ru".to_string())));
    }
    if opts.accounts {
        if prev.accounts == Some(false) || legacy_upgrade {
            appearance_updates.push(("showTopTabBar", serde_json::Value::Bool(true)));
        }
        appearance_defaults.push(("showTopTabBar", serde_json::Value::Bool(true)));
    }
    if opts.wallpaper {
        if prev.wallpaper == Some(false) || legacy_upgrade {
            appearance_updates.push(("paused", serde_json::Value::Bool(false)));
        }
        appearance_defaults.push(("paused", serde_json::Value::Bool(false)));
    }
    merge_json_file_with_defaults(
        &config_dir.join("agy_appearance.json"),
        &appearance_updates,
        &appearance_defaults,
    )?;

    // 4. agy_modules_state.json (physical pluginHost gates for ModuleOptions)
    let modules_state_updates = vec![
        ("wallpaper", serde_json::Value::Bool(opts.wallpaper)),
        ("media", serde_json::Value::Bool(opts.media)),
        ("context", serde_json::Value::Bool(opts.context)),
        ("i18n", serde_json::Value::Bool(opts.i18n)),
        ("accounts", serde_json::Value::Bool(opts.accounts)),
    ];
    merge_json_file_with_defaults_mode(
        &config_dir.join("agy_modules_state.json"),
        &modules_state_updates,
        &[],
        0o600,
    )?;

    Ok(())
}

pub fn resolve_user_config_dir(cust_dir: &Path, custom_dir: &Path) -> Option<PathBuf> {
    let root = cust_dir.parent().unwrap_or(cust_dir);
    if custom_dir.parent() != Some(root) {
        return None;
    }
    let preferred = root.join("user_config");
    if !is_system_protected_dir(&preferred)
        && system::create_dir_all_for_sudo(&preferred).is_ok()
        && system::check_write_permission(&preferred)
    {
        system::chown_if_sudo(&preferred);
        return Some(preferred);
    }
    None
}

fn migrate_missing_json_files(src_dir: &Path, dst_dir: &Path, filenames: &[&str]) {
    if src_dir == dst_dir {
        return;
    }
    for name in filenames {
        let src_fp = src_dir.join(name);
        let dst_fp = dst_dir.join(name);
        if src_fp.is_file() && !dst_fp.exists() {
            if let Ok(bytes) = fs::read(&src_fp) {
                let mode = if name.starts_with("agy_") { 0o600 } else { 0o644 };
                if asar::atomic_write_bytes_with_mode(&dst_fp, &bytes, mode).is_ok() {
                    system::chown_if_sudo(&dst_fp);
                }
            }
        }
    }
}

pub fn resolve_active_config_dir() -> Result<PathBuf, String> {
    if let Some(cust_dir) = locate_customization_dir() {
        let custom_dir = resolve_custom_wallpapers_dir(&cust_dir);
        if let Some(user_cfg) = resolve_user_config_dir(&cust_dir, &custom_dir) {
            return Ok(user_cfg);
        }
    }
    system::get_antigravity_config_dir()
        .ok_or_else(|| "Не удалось определить каталог конфигурации Antigravity.".to_string())
}

pub fn resolve_presets_dir() -> Result<PathBuf, String> {
    let presets = resolve_active_config_dir()?.join("presets");
    system::create_dir_all_for_sudo(&presets)
        .map_err(|e| format!("Не удалось создать папку пресетов {}: {e}", presets.display()))?;
    system::chown_if_sudo(&presets);
    Ok(presets)
}

pub fn resolve_dev_dumps_dir() -> Result<PathBuf, String> {
    if let Some(cust_dir) = locate_customization_dir() {
        let root = cust_dir.parent().unwrap_or(&cust_dir);
        let preferred = root.join("dev_dumps");
        if !is_system_protected_dir(&preferred)
            && system::create_dir_all_for_sudo(&preferred).is_ok()
            && system::check_write_permission(&preferred)
        {
            system::chown_if_sudo(&preferred);
            return Ok(preferred);
        }
    }
    let fallback = resolve_active_config_dir()?.join("dev_dumps");
    system::create_dir_all_for_sudo(&fallback)
        .map_err(|e| format!("Не удалось создать папку dev_dumps {}: {e}", fallback.display()))?;
    system::chown_if_sudo(&fallback);
    Ok(fallback)
}

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct PatcherModuleToggles {
    pub wallpaper: Option<bool>,
    pub media: Option<bool>,
    pub context: Option<bool>,
    pub i18n: Option<bool>,
    pub accounts: Option<bool>,
}

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct PatcherUiSettings {
    pub lang: Option<String>,
    pub scale: Option<u32>,
    pub backdrop_mode: Option<String>,
    pub dev_mode: Option<bool>,
    pub antigravity_path: Option<String>,
    pub wallpaper_dir: Option<String>,
    pub modules: Option<PatcherModuleToggles>,
}

pub(crate) fn read_json_map_or_empty(path: &Path) -> serde_json::Map<String, serde_json::Value> {
    fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str::<serde_json::Map<String, serde_json::Value>>(&raw).ok())
        .unwrap_or_default()
}

pub fn load_patcher_ui_settings() -> PatcherUiSettings {
    let Ok(cfg_dir) = resolve_active_config_dir() else {
        return PatcherUiSettings::default();
    };
    let ui_path = cfg_dir.join("patcher_ui_settings.json");
    let mut out = fs::read_to_string(&ui_path)
        .ok()
        .and_then(|s| serde_json::from_str::<PatcherUiSettings>(&s).ok())
        .unwrap_or_default();
    if out.dev_mode.is_none() {
        let app_map = read_json_map_or_empty(&cfg_dir.join("agy_appearance.json"));
        if let Some(dm) = app_map.get("devModeEnabled").and_then(|v| v.as_bool()) {
            out.dev_mode = Some(dm);
        }
    }
    out
}

pub fn save_patcher_ui_settings(next: PatcherUiSettings) -> Result<PatcherUiSettings, String> {
    let cfg_dir = resolve_active_config_dir()?;
    let ui_path = cfg_dir.join("patcher_ui_settings.json");
    let mut existing = load_patcher_ui_settings();
    if next.lang.is_some() { existing.lang = next.lang; }
    if next.scale.is_some() { existing.scale = next.scale; }
    if next.backdrop_mode.is_some() { existing.backdrop_mode = next.backdrop_mode; }
    if let Some(dm) = next.dev_mode {
        existing.dev_mode = Some(dm);
        let _ = merge_json_file_with_defaults_mode(
            &cfg_dir.join("agy_appearance.json"),
            &[("devModeEnabled", serde_json::Value::Bool(dm))],
            &[],
            0o600,
        );
    }
    if next.antigravity_path.is_some() { existing.antigravity_path = next.antigravity_path; }
    if next.wallpaper_dir.is_some() { existing.wallpaper_dir = next.wallpaper_dir; }
    if next.modules.is_some() { existing.modules = next.modules; }

    let bytes = serde_json::to_vec_pretty(&existing)
        .map_err(|e| format!("Ошибка сериализации настроек патчера: {e}"))?;
    asar::atomic_write_bytes_with_mode(&ui_path, &bytes, 0o600)?;
    system::chown_if_sudo(&ui_path);
    Ok(existing)
}

fn is_hex6_str(s: &str) -> bool {
    let b = s.trim().as_bytes();
    b.len() == 7 && b[0] == b'#' && b[1..].iter().all(|c| c.is_ascii_hexdigit())
}

fn sanitize_rgb_triplet(s: &str) -> Option<String> {
    let parts: Vec<&str> = s.split(',').map(|p| p.trim()).collect();
    if parts.len() != 3 {
        return None;
    }
    let mut nums = [0u8; 3];
    for (i, p) in parts.iter().enumerate() {
        let v: i32 = p.parse().ok()?;
        if !(0..=255).contains(&v) {
            return None;
        }
        nums[i] = v as u8;
    }
    Some(format!("{}, {}, {}", nums[0], nums[1], nums[2]))
}

pub(crate) fn sanitize_appearance_map(
    raw: &serde_json::Map<String, serde_json::Value>,
    theme_only: bool,
) -> serde_json::Map<String, serde_json::Value> {
    let mut out = serde_json::Map::new();
    let num_ranges: &[(&str, f64, f64, bool)] = &[
        ("timerMinutes", 1.0, 1440.0, false),
        ("dim", 0.0, 0.95, true),
        ("videoBlur", 0.0, 30.0, true),
        ("panelAlpha", 0.0, 1.0, true),
        ("panelBlurPx", 0.0, 32.0, true),
        ("lumaBoost", 0.0, 0.92, true),
        ("playbackRate", 0.25, 2.5, true),
        ("videoSat", 0.2, 2.5, true),
        ("videoContrast", 0.5, 2.0, true),
        ("fontSizePx", 11.0, 18.0, true),
        ("radiusPx", 0.0, 24.0, true),
        ("wallpaperVolume", 0.0, 1.0, false),
        ("parallaxStrength", 0.2, 2.0, true),
        ("weatherIntensity", 0.2, 1.0, true),
        ("weatherVolume", 0.0, 1.0, true),
        ("shaderSpeed", 0.1, 3.0, true),
        ("shaderScale", 0.3, 3.0, true),
        ("shaderReactivity", 0.0, 1.0, true),
        ("currentIndex", -1.0, 100000.0, false),
    ];
    for &(k, min_v, max_v, in_theme) in num_ranges {
        if theme_only && !in_theme {
            continue;
        }
        if let Some(n) = raw.get(k).and_then(|v| v.as_f64()) {
            if n.is_finite() {
                let clamped = n.clamp(min_v, max_v);
                out.insert(k.to_string(), json!(clamped));
            }
        }
    }

    let bool_keys: &[(&str, bool)] = &[
        ("paused", false), ("muted", false), ("autoContrast", true), ("adaptiveAccent", true),
        ("privacyMode", false), ("privacyHidePaths", false), ("hideMature", false), ("hideLowRes", false),
        ("reduceBackdropBlur", true), ("pauseVideoInModal", false), ("pauseVideoOnBlur", false),
        ("reduceMotion", true), ("staticWallpaperMode", true), ("wallpaperEnabled", true),
        ("parallaxEnabled", true), ("weatherSoundEnabled", true),
        ("globalShortcutsEnabled", false), ("globalShortcutTabs", false),
        ("globalShortcutPrivacy", false), ("globalShortcutSummon", false),
        ("stopServerOnTabClose", false), ("showTopTabBar", false),
        ("useCustomBg", true), ("useCustomText", true),
        ("darkUseCustomBg", true), ("darkUseCustomText", true),
        ("lightUseCustomBg", true), ("lightUseCustomText", true),
        ("devModeEnabled", false),
    ];
    for &(k, in_theme) in bool_keys {
        if theme_only && !in_theme {
            continue;
        }
        if let Some(b) = raw.get(k).and_then(|v| v.as_bool()) {
            out.insert(k.to_string(), json!(b));
        }
    }

    if let Some(m) = raw.get("themeMode").and_then(|v| v.as_str()) {
        if matches!(m, "dark" | "light" | "system") {
            out.insert("themeMode".to_string(), json!(m));
        }
    }
    if let Some(c) = raw.get("uiContrast").and_then(|v| v.as_str()) {
        if matches!(c, "default" | "high") {
            out.insert("uiContrast".to_string(), json!(c));
        }
    }
    if !theme_only {
        if let Some(r) = raw.get("privacyRevealMode").and_then(|v| v.as_str()) {
            if matches!(r, "never" | "modifier" | "hover") {
                out.insert("privacyRevealMode".to_string(), json!(r));
            }
        }
        if let Some(ps) = raw.get("privacyHideStyle").and_then(|v| v.as_str()) {
            if matches!(ps, "blur" | "mask") {
                out.insert("privacyHideStyle".to_string(), json!(ps));
            }
        }
        if let Some(pm) = raw.get("playMode").and_then(|v| v.as_str()) {
            if matches!(pm, "lock" | "seq" | "random") {
                out.insert("playMode".to_string(), json!(pm));
            }
        }
        if let Some(mf) = raw.get("mediaFilter").and_then(|v| v.as_str()) {
            if matches!(mf, "all" | "video" | "image") {
                out.insert("mediaFilter".to_string(), json!(mf));
            }
        }
        if let Some(sm) = raw.get("accountStartupMode").and_then(|v| v.as_str()) {
            if matches!(sm, "picker" | "primary" | "last" | "all_open") {
                out.insert("accountStartupMode".to_string(), json!(sm));
            }
        }
        if let Some(pa) = raw.get("primaryAccountId").and_then(|v| v.as_str()) {
            let trimmed = pa.trim();
            if !trimmed.is_empty() && trimmed.len() <= 64 && trimmed.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') {
                out.insert("primaryAccountId".to_string(), json!(trimmed.to_ascii_lowercase()));
            }
        }
        if let Some(l) = raw.get("lang").and_then(|v| v.as_str()) {
            if matches!(l, "ru" | "en") {
                out.insert("lang".to_string(), json!(l));
            }
        }
        if let Some(cid) = raw.get("currentId").and_then(|v| v.as_str()) {
            if cid.len() <= 256 && !cid.contains(['\r', '\n', '\0']) {
                out.insert("currentId".to_string(), json!(cid));
            }
        }
        if let Some(hids) = raw.get("hiddenIds").and_then(|v| v.as_array()) {
            let clean: Vec<serde_json::Value> = hids
                .iter()
                .filter_map(|v| v.as_str())
                .filter(|s| s.len() <= 256 && !s.contains(['\r', '\n', '\0']))
                .take(2000)
                .map(|s| json!(s))
                .collect();
            out.insert("hiddenIds".to_string(), serde_json::Value::Array(clean));
        }
    }

    if let Some(vf) = raw.get("videoFit").and_then(|v| v.as_str()) {
        if matches!(vf, "cover" | "contain") {
            out.insert("videoFit".to_string(), json!(vf));
        }
    }
    if let Some(wm) = raw.get("weatherMode").and_then(|v| v.as_str()) {
        if matches!(wm, "off" | "rain" | "storm" | "snow" | "wind" | "fog" | "auto") {
            out.insert("weatherMode".to_string(), json!(wm));
        }
    }
    if let Some(wc) = raw.get("weatherCity").and_then(|v| v.as_str()) {
        if !wc.contains(['\r', '\n', '\0', '<', '>']) && wc.trim().len() <= 80 {
            out.insert("weatherCity".to_string(), json!(wc.trim()));
        }
    }

    for hk in [
        "customAccentHex", "customBgHex", "customTextHex",
        "darkCustomAccentHex", "darkCustomBgHex", "darkCustomTextHex",
        "lightCustomAccentHex", "lightCustomBgHex", "lightCustomTextHex",
    ] {
        if let Some(s) = raw.get(hk).and_then(|v| v.as_str()) {
            if is_hex6_str(s) {
                out.insert(hk.to_string(), json!(s.trim().to_ascii_lowercase()));
            }
        }
    }
    for tk in ["accentRgb", "tintRgb"] {
        if let Some(s) = raw.get(tk).and_then(|v| v.as_str()) {
            if let Some(clean) = sanitize_rgb_triplet(s) {
                out.insert(tk.to_string(), json!(clean));
            }
        }
    }
    if let Some(fc) = raw.get("uiFontChoice").and_then(|v| v.as_str()) {
        let trimmed = fc.trim();
        if !trimmed.is_empty() && trimmed.len() <= 140 && !trimmed.contains(['{', '}', ';', '<', '>', '\\', '\r', '\n', '\0']) {
            out.insert("uiFontChoice".to_string(), json!(trimmed));
        }
    }

    if let Some(bm) = raw.get("bgMode").and_then(|v| v.as_str()) {
        let m = bm.trim();
        if matches!(m, "wallpaper" | "shader" | "solid") {
            out.insert("bgMode".to_string(), json!(m));
            out.insert("wallpaperEnabled".to_string(), json!(m != "solid"));
        }
    } else if let Some(we) = out.get("wallpaperEnabled").and_then(|v| v.as_bool()) {
        out.insert("bgMode".to_string(), json!(if we { "wallpaper" } else { "solid" }));
    }

    if let Some(sp) = raw.get("shaderPresetId").and_then(|v| v.as_str()) {
        let pid = sp.trim();
        if matches!(pid, "liquid-chrome" | "aurora-mesh" | "cyber-grid" | "bioluminescent-waves" | "obsidian-flow" | "starlight-drift" | "custom") {
            out.insert("shaderPresetId".to_string(), json!(pid));
        }
    }
    if let Some(sc) = raw.get("shaderCustomCode").and_then(|v| v.as_str()) {
        if !sc.contains('\0') && sc.len() <= 32768 {
            out.insert("shaderCustomCode".to_string(), json!(sc));
        }
    }
    out
}

fn sanitize_extras_map(raw: &serde_json::Map<String, serde_json::Value>) -> serde_json::Map<String, serde_json::Value> {
    let mut out = serde_json::Map::new();
    if let Some(l) = raw.get("lang").and_then(|v| v.as_str()) {
        if matches!(l, "ru" | "en") {
            out.insert("lang".to_string(), json!(l));
        }
    }
    for bk in [
        "showPlayer", "hidePlayerWhenIdle", "showContextRing", "showContextPercent",
        "agentPulse", "audioSpectrumEnabled", "audioBorderPulseEnabled",
        "sfxEnabled", "sfxTyping", "sfxUiClicks", "sfxAgentEvents",
    ] {
        if let Some(b) = raw.get(bk).and_then(|v| v.as_bool()) {
            out.insert(bk.to_string(), json!(b));
        }
    }
    if let Some(pp) = raw.get("playerPosition").and_then(|v| v.as_str()) {
        if matches!(pp, "tabbar" | "sidebar") {
            out.insert("playerPosition".to_string(), json!(pp));
        }
    }
    if let Some(tp) = raw.get("tabbarPriority").and_then(|v| v.as_str()) {
        if matches!(tp, "player" | "tabs") {
            out.insert("tabbarPriority".to_string(), json!(tp));
        }
    }
    if let Some(lm) = raw.get("lyricsBarMode").and_then(|v| v.as_str()) {
        let norm = if lm == "hidden" { "off" } else { lm };
        if matches!(norm, "player" | "composer" | "off") {
            out.insert("lyricsBarMode".to_string(), json!(norm));
            out.insert("showLyricsInBar".to_string(), json!(norm != "off"));
        }
    } else if let Some(b) = raw.get("showLyricsInBar").and_then(|v| v.as_bool()) {
        out.insert("showLyricsInBar".to_string(), json!(b));
        out.insert("lyricsBarMode".to_string(), json!(if b { "player" } else { "off" }));
    }
    if let Some(v) = raw.get("sfxVolume").and_then(|v| v.as_f64()) {
        if v.is_finite() {
            out.insert("sfxVolume".to_string(), json!((v.clamp(0.0, 1.0) * 100.0).round() / 100.0));
        }
    }
    if let Some(v) = raw.get("audioSensitivity").and_then(|v| v.as_f64()) {
        if v.is_finite() {
            out.insert("audioSensitivity".to_string(), json!((v.clamp(0.2, 2.5) * 20.0).round() / 20.0));
        }
    }
    if let Some(sp) = raw.get("sfxProfile").and_then(|v| v.as_str()) {
        if matches!(sp, "soft" | "glass" | "minimal") {
            out.insert("sfxProfile".to_string(), json!(sp));
        }
    }
    if let Some(om) = raw.get("playerOpenMode").and_then(|v| v.as_str()) {
        if matches!(om, "click" | "hover") {
            out.insert("playerOpenMode".to_string(), json!(om));
            out.insert("hoverOpenPlayer".to_string(), json!(om == "hover"));
        }
    }
    if let Some(ep) = raw.get("eqPosition").and_then(|v| v.as_str()) {
        let norm = match ep { "player" => "header", "hidden" => "off", _ => ep };
        if matches!(norm, "composer" | "header" | "off") {
            out.insert("eqPosition".to_string(), json!(norm));
        }
    }
    if let Some(es) = raw.get("composerEqSize").and_then(|v| v.as_str()) {
        let norm = if es == "compact" { "small" } else { es };
        if matches!(norm, "small" | "large") {
            out.insert("composerEqSize".to_string(), json!(norm));
        }
    }
    if let Some(cp) = raw.get("composerLyricsPlacement").and_then(|v| v.as_str()) {
        if matches!(cp, "overlay" | "above") {
            out.insert("composerLyricsPlacement".to_string(), json!(cp));
        }
    }
    if let Some(la) = raw.get("lyricsAlign").and_then(|v| v.as_str()) {
        if matches!(la, "left" | "center") {
            out.insert("lyricsAlign".to_string(), json!(la));
        }
    }
    if let Some(v) = raw.get("lyricsFontSize").and_then(|v| v.as_f64()) {
        if v.is_finite() {
            out.insert("lyricsFontSize".to_string(), json!(v.clamp(18.0, 36.0).round() as i64));
        }
    }
    if let Some(v) = raw.get("composerLyricsFontSize").and_then(|v| v.as_f64()) {
        if v.is_finite() {
            out.insert("composerLyricsFontSize".to_string(), json!(v.clamp(11.0, 20.0).round() as i64));
        }
    }
    if let Some(v) = raw.get("lyricsOffsetSec").and_then(|v| v.as_f64()) {
        if v.is_finite() {
            out.insert("lyricsOffsetSec".to_string(), json!((v.clamp(-5.0, 5.0) * 4.0).round() / 4.0));
        }
    }
    out
}

pub fn export_theme_bundle(target_path: &Path) -> Result<String, String> {
    let cfg_dir = resolve_active_config_dir()?;
    export_theme_bundle_in_dir(&cfg_dir, target_path)
}

pub fn export_theme_bundle_in_dir(cfg_dir: &Path, target_path: &Path) -> Result<String, String> {
    let appearance_raw = read_json_map_or_empty(&cfg_dir.join("agy_appearance.json"));
    let appearance = sanitize_appearance_map(&appearance_raw, true);
    let bundle = json!({
        "schema": "ave-maria-agy-theme-v1",
        "exportedAt": Utc::now().to_rfc3339(),
        "appVersion": env!("CARGO_PKG_VERSION"),
        "appearance": serde_json::Value::Object(appearance),
    });
    let bytes = serde_json::to_vec_pretty(&bundle)
        .map_err(|e| format!("Ошибка сериализации экспорта темы: {e}"))?;
    if let Some(parent) = target_path.parent() {
        let _ = system::create_dir_all_for_sudo(parent);
    }
    asar::atomic_write_bytes_with_mode(target_path, &bytes, 0o600)?;
    system::chown_if_sudo(target_path);
    Ok(target_path.to_string_lossy().to_string())
}

pub fn export_settings_bundle(target_path: &Path) -> Result<String, String> {
    let cfg_dir = resolve_active_config_dir()?;
    export_settings_bundle_in_dir(&cfg_dir, target_path)
}

pub fn export_settings_bundle_in_dir(cfg_dir: &Path, target_path: &Path) -> Result<String, String> {
    let appearance = read_json_map_or_empty(&cfg_dir.join("agy_appearance.json"));
    let mut extras = read_json_map_or_empty(&cfg_dir.join("agy_extras_settings.json"));
    for key in ["onboardingDismissed", "onboardingAcceptedV2", "onboardingDismissedProfiles"] {
        extras.remove(key);
    }
    let modules = read_json_map_or_empty(&cfg_dir.join("agy_modules_state.json"));
    let bundle = json!({
        "schema": "ave-maria-agy-settings-v1",
        "exportedAt": Utc::now().to_rfc3339(),
        "appVersion": env!("CARGO_PKG_VERSION"),
        "appearance": serde_json::Value::Object(appearance),
        "extras": serde_json::Value::Object(extras),
        "modules": serde_json::Value::Object(modules),
    });
    let bytes = serde_json::to_vec_pretty(&bundle)
        .map_err(|e| format!("Ошибка сериализации экспорта: {e}"))?;
    if let Some(parent) = target_path.parent() {
        let _ = system::create_dir_all_for_sudo(parent);
    }
    asar::atomic_write_bytes_with_mode(target_path, &bytes, 0o600)?;
    system::chown_if_sudo(target_path);
    Ok(target_path.to_string_lossy().to_string())
}

pub fn import_settings_bundle(source_path: &Path) -> Result<String, String> {
    let cfg_dir = resolve_active_config_dir()?;
    import_settings_bundle_in_dir(&cfg_dir, source_path)
}

pub fn import_settings_bundle_in_dir(cfg_dir: &Path, source_path: &Path) -> Result<String, String> {
    let meta = fs::symlink_metadata(source_path)
        .map_err(|e| format!("Не удалось открыть файл настроек: {e}"))?;
    if meta.file_type().is_symlink() || !meta.is_file() || meta.len() > 2 * 1024 * 1024 {
        return Err("Файл слишком большой или не является обычным файлом (макс. 2 МБ).".to_string());
    }
    let raw = fs::read_to_string(source_path)
        .map_err(|e| format!("Ошибка чтения файла: {e}"))?;
    let val: serde_json::Value = serde_json::from_str(&raw)
        .map_err(|e| format!("Некорректный JSON настроек: {e}"))?;
    let Some(root_obj) = val.as_object() else {
        return Err("Корневой элемент JSON должен быть объектом.".to_string());
    };

    let schema_str = root_obj.get("schema").and_then(|v| v.as_str()).unwrap_or("");
    let is_theme_bundle = schema_str == "ave-maria-agy-theme-v1";
    let has_envelope = is_theme_bundle
        || schema_str == "ave-maria-agy-settings-v1"
        || root_obj.contains_key("appearance")
        || root_obj.contains_key("extras");

    let appearance_obj = root_obj
        .get("appearance")
        .and_then(|v| v.as_object())
        .or_else(|| if !has_envelope { Some(root_obj) } else { None });
    if let Some(app_map) = appearance_obj {
        let cur_app = read_json_map_or_empty(&cfg_dir.join("agy_appearance.json"));
        let sanitized = sanitize_appearance_map(app_map, is_theme_bundle);
        let mut next_app = if is_theme_bundle {
            cur_app.clone()
        } else {
            serde_json::Map::new()
        };
        for (k, v) in sanitized {
            next_app.insert(k, v);
        }
        if !is_theme_bundle {
            for keep_key in ["devModeEnabled", "stopServerOnTabClose", "accountStartupMode", "primaryAccountId"] {
                if !next_app.contains_key(keep_key) {
                    if let Some(v) = cur_app.get(keep_key) {
                        next_app.insert(keep_key.to_string(), v.clone());
                    }
                }
            }
        }
        let bytes = serde_json::to_vec_pretty(&serde_json::Value::Object(next_app))
            .map_err(|e| format!("Ошибка сериализации appearance: {e}"))?;
        let app_fp = cfg_dir.join("agy_appearance.json");
        asar::atomic_write_bytes_with_mode(&app_fp, &bytes, 0o600)?;
        system::chown_if_sudo(&app_fp);
    }

    if is_theme_bundle {
        return Ok(source_path.to_string_lossy().to_string());
    }

    if let Some(ex_map) = root_obj.get("extras").and_then(|v| v.as_object()) {
        let ex_fp = cfg_dir.join("agy_extras_settings.json");
        let cur_ex = read_json_map_or_empty(&ex_fp);
        let mut next_ex = sanitize_extras_map(ex_map);
        for key in ["onboardingDismissed", "onboardingAcceptedV2", "onboardingDismissedProfiles"] {
            if let Some(v) = cur_ex.get(key) {
                next_ex.insert(key.to_string(), v.clone());
            }
        }
        let bytes = serde_json::to_vec_pretty(&serde_json::Value::Object(next_ex))
            .map_err(|e| format!("Ошибка сериализации extras: {e}"))?;
        asar::atomic_write_bytes_with_mode(&ex_fp, &bytes, 0o600)?;
        system::chown_if_sudo(&ex_fp);
    }

    if let Some(mod_map) = root_obj.get("modules").and_then(|v| v.as_object()) {
        let mut mod_updates = Vec::new();
        for key in ["wallpaper", "media", "context", "i18n", "accounts"] {
            if let Some(b) = mod_map.get(key).and_then(|v| v.as_bool()) {
                mod_updates.push((key, serde_json::Value::Bool(b)));
            }
        }
        if !mod_updates.is_empty() {
            merge_json_file_with_defaults_mode(
                &cfg_dir.join("agy_modules_state.json"),
                &mod_updates,
                &[],
                0o600,
            )?;
        }
    }

    Ok(source_path.to_string_lossy().to_string())
}

pub fn collect_ai_dev_report(ag_dir: &str, ui_logs: &[String]) -> Result<String, String> {
    let dumps_dir = resolve_dev_dumps_dir()?;
    let cfg_dir = resolve_active_config_dir()?;
    collect_ai_dev_report_in_dirs(&cfg_dir, &dumps_dir, ag_dir, ui_logs)
}

pub fn collect_ai_dev_report_in_dirs(
    cfg_dir: &Path,
    dumps_dir: &Path,
    ag_dir: &str,
    ui_logs: &[String],
) -> Result<String, String> {
    system::create_dir_all_for_sudo(dumps_dir)
        .map_err(|e| format!("Не удалось создать каталог dev_dumps {}: {e}", dumps_dir.display()))?;
    let app_cfg_dir = system::get_antigravity_config_dir();
    let status = get_status(ag_dir);
    let diag = dry_run(ag_dir);

    let stamp = Utc::now().format("%Y-%m-%d_%H-%M-%S").to_string();
    let out_path = dumps_dir.join(format!("ai_report_{stamp}.md"));

    let mut sections: Vec<String> = Vec::new();
    sections.push("# Ave Maria Patcher — AI Dev Diagnostic Report".to_string());
    sections.push(format!("- **Generated:** `{}`", Utc::now().to_rfc3339()));
    sections.push(format!("- **Active Config Dir (`user_config`):** `{}`", cfg_dir.display()));
    sections.push(format!(
        "- **OS AppData Config Dir:** `{}`",
        app_cfg_dir
            .as_ref()
            .map(|p| p.display().to_string())
            .unwrap_or_else(|| "none".to_string())
    ));
    sections.push(format!("- **Antigravity Status:** `{}` (`{}`)", status.state, status.antigravity_path));
    sections.push(format!(
        "- **Dry-Run:** `passed={}` · errors: `{}`",
        diag.dry_run_passed,
        if diag.errors.is_empty() { "none".to_string() } else { diag.errors.join("; ") }
    ));

    for fname in [
        "wallpaper_config.json",
        "agy_modules_state.json",
        "agy_appearance.json",
        "agy_extras_settings.json",
        "patcher_ui_settings.json",
    ] {
        let fp = cfg_dir.join(fname);
        let body = fs::read_to_string(&fp).unwrap_or_else(|_| "<missing>".to_string());
        sections.push(format!("\n## `{fname}`\n```json\n{body}\n```"));
    }

    if !ui_logs.is_empty() {
        sections.push(format!("\n## Patcher UI Logs ({})\n```text\n{}\n```", ui_logs.len(), ui_logs.join("\n")));
    }

    let mut latest_dump: Option<(SystemTime, PathBuf)> = None;
    if let Ok(rd) = fs::read_dir(&dumps_dir) {
        for entry in rd.flatten() {
            let p = entry.path();
            if p.is_file() {
                let name = entry.file_name().to_string_lossy().to_string();
                if name.starts_with("dom_dump_") {
                    if let Ok(m) = entry.metadata().and_then(|md| md.modified()) {
                        if latest_dump.as_ref().map(|(t, _)| m > *t).unwrap_or(true) {
                            latest_dump = Some((m, p));
                        }
                    }
                }
            }
        }
    }

    if let Some((_, dump_path)) = latest_dump {
        let len = fs::metadata(&dump_path).map(|m| m.len()).unwrap_or(0);
        if len <= 2 * 1024 * 1024 {
            let body = fs::read_to_string(&dump_path).unwrap_or_default();
            sections.push(format!(
                "\n## Latest DOM Dump (`{}`)\n```text\n{body}\n```",
                dump_path.display()
            ));
        } else {
            sections.push(format!(
                "\n## Latest DOM Dump\nPath: `{}` ({len} bytes, omitted due to >2 MB threshold — attach file directly).",
                dump_path.display()
            ));
        }
    }

    let report = sections.join("\n");
    asar::atomic_write_bytes_with_mode(&out_path, report.as_bytes(), 0o600)?;
    system::chown_if_sudo(&out_path);
    Ok(out_path.to_string_lossy().to_string())
}

fn sync_user_configs(cust_dir: &Path, opts: &ModuleOptions) -> Result<(), String> {
    let custom_dir = resolve_custom_wallpapers_dir(cust_dir);
    let app_config_dir = system::get_antigravity_config_dir();
    let user_cfg_opt = resolve_user_config_dir(cust_dir, &custom_dir);

    let (target_dir, portable_active) = match (user_cfg_opt, app_config_dir.as_ref()) {
        (Some(user_cfg), Some(app_cfg)) if user_cfg != *app_cfg => (user_cfg, true),
        (Some(user_cfg), None) => (user_cfg, true),
        (None, Some(app_cfg)) => (app_cfg.clone(), false),
        _ => return Ok(()),
    };

    if portable_active {
        let _ = system::create_dir_all_for_sudo(&target_dir.join("presets"));
        if let Some(app_cfg) = app_config_dir.as_ref() {
            migrate_missing_json_files(
                app_cfg,
                &target_dir,
                &[
                    "wallpaper_config.json",
                    "agy_extras_settings.json",
                    "agy_appearance.json",
                    "agy_modules_state.json",
                ],
            );
        }
    }

    sync_user_configs_to_dir(&target_dir, &custom_dir, opts)?;

    if portable_active {
        let patcher_root = cust_dir.parent().unwrap_or(cust_dir);
        let mut ptr_updates = vec![
            (
                "customWallpaperDir",
                serde_json::Value::String(custom_dir.to_string_lossy().to_string()),
            ),
            (
                "userConfigDir",
                serde_json::Value::String(target_dir.to_string_lossy().to_string()),
            ),
            (
                "patcherRootDir",
                serde_json::Value::String(patcher_root.to_string_lossy().to_string()),
            ),
            ("_syncV", serde_json::Value::Number(serde_json::Number::from(2))),
        ];
        if !opts.wallpaper_dir.trim().is_empty() {
            ptr_updates.push((
                "wallpaperDir",
                serde_json::Value::String(opts.wallpaper_dir.trim().to_string()),
            ));
        }
        let _ = merge_json_file_with_defaults(&target_dir.join("wallpaper_config.json"), &ptr_updates, &[]);
        if let Some(app_cfg) = app_config_dir.as_ref() {
            let _ = system::create_dir_all_for_sudo(app_cfg);
            merge_json_file_with_defaults(&app_cfg.join("wallpaper_config.json"), &ptr_updates, &[])?;
        }
    }

    Ok(())
}

const VIDEO_PROXY_MIN_SOURCE_BYTES: u64 = 256 * 1024;
const VIDEO_PROXY_MIN_VALID_BYTES: u64 = 32 * 1024;
const VIDEO_PROXY_MAX_CACHE_FILES: usize = 64;
const VIDEO_PROXY_DEFAULT_W: u32 = 1920;
const VIDEO_PROXY_DEFAULT_H: u32 = 1080;
const VIDEO_PROXY_TARGET_FPS: u32 = 30;

fn resolve_video_proxy_profile(cap_w: u32, cap_h: u32) -> (&'static str, &'static str, &'static str, f64) {
    let px = (cap_w as u64) * (cap_h as u64);
    if px <= 1920 * 1080 {
        ("4.1", "8500k", "17000k", 12_000_000.0)
    } else if px <= 2560 * 1440 {
        ("5.0", "12000k", "24000k", 18_000_000.0)
    } else {
        ("5.1", "18000k", "36000k", 28_000_000.0)
    }
}

fn normalize_video_proxy_path(path: &Path) -> String {
    let resolved = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let mut s = resolved.to_string_lossy().to_string();
    #[cfg(windows)]
    {
        if let Some(stripped) = s.strip_prefix("\\\\?\\") {
            s = stripped.to_string();
        }
        s = s.to_lowercase();
    }
    s
}

fn compute_video_proxy_cache_name(
    file_path: &Path,
    size: u64,
    mtime_sec: u64,
    cap_w: u32,
    cap_h: u32,
    sat: f64,
    con: f64,
) -> String {
    let norm = normalize_video_proxy_path(file_path);
    let sig = format!(
        "{norm}|{size}|{mtime_sec}|{cap_w}x{cap_h}|fps{VIDEO_PROXY_TARGET_FPS}|sat{sat:.2}|con{con:.2}|v3"
    );
    let mut hasher = Sha256::new();
    hasher.update(sig.as_bytes());
    let digest = hex::encode(hasher.finalize());
    format!("v3_{}.mp4", &digest[..20])
}

fn make_quiet_command(program: &str) -> std::process::Command {
    let mut cmd = std::process::Command::new(program);
    cmd.stdin(std::process::Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // CREATE_NO_WINDOW (0x08000000) | BELOW_NORMAL_PRIORITY_CLASS (0x00004000)
        cmd.creation_flags(0x0800_0000 | 0x0000_4000);
    }
    cmd
}

fn collect_video_files_recursive(dir: &Path, depth: usize, out: &mut Vec<PathBuf>) {
    if depth > 3 || !dir.is_dir() {
        return;
    }
    let Ok(rd) = fs::read_dir(dir) else {
        return;
    };
    for entry in rd.flatten() {
        let p = entry.path();
        if let Ok(meta) = fs::symlink_metadata(&p) {
            if meta.file_type().is_symlink() {
                continue;
            }
            if meta.is_dir() {
                collect_video_files_recursive(&p, depth + 1, out);
            } else if meta.is_file() && meta.len() >= VIDEO_PROXY_MIN_SOURCE_BYTES {
                if let Some(ext) = p.extension().and_then(|e| e.to_str()) {
                    let ext_l = ext.to_ascii_lowercase();
                    if matches!(ext_l.as_str(), "mp4" | "webm" | "mov" | "m4v") {
                        out.push(p);
                    }
                }
            }
        }
    }
}

fn probe_video_dimensions_and_duration(path: &Path) -> Option<(u32, u32, f64)> {
    let out = make_quiet_command("ffprobe")
        .args([
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=width,height",
            "-show_entries",
            "format=duration",
            "-of",
            "csv=p=0",
        ])
        .arg(path)
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout);
    let mut lines = text.lines().map(str::trim).filter(|l| !l.is_empty());
    let first = lines.next()?;
    let mut parts = first.split(',');
    let w: u32 = parts.next()?.trim().parse().ok()?;
    let h: u32 = parts.next()?.trim().parse().ok()?;
    let dur: f64 = lines
        .next()
        .and_then(|l| l.split(',').next())
        .and_then(|s| s.trim().parse().ok())
        .unwrap_or(0.0);
    if w == 0 || h == 0 {
        return None;
    }
    Some((w, h, dur))
}

fn prune_video_proxy_cache(cache_dir: &Path, max_files: usize) {
    let Ok(rd) = fs::read_dir(cache_dir) else {
        return;
    };
    let mut files: Vec<(PathBuf, SystemTime)> = Vec::new();
    for entry in rd.flatten() {
        let p = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        if !name.ends_with(".mp4") || name.contains(".tmp.") {
            continue;
        }
        if !name.starts_with("v3_") {
            let _ = fs::remove_file(&p);
            continue;
        }
        if let Ok(meta) = entry.metadata() {
            if meta.is_file() {
                files.push((p, meta.modified().unwrap_or(UNIX_EPOCH)));
            }
        }
    }
    files.sort_by(|a, b| b.1.cmp(&a.1));
    for (p, _) in files.into_iter().skip(max_files) {
        let _ = fs::remove_file(p);
    }
}

fn read_appearance_video_filter_params(config_dir: &Path) -> (f64, f64) {
    let path = config_dir.join("agy_appearance.json");
    let Ok(raw) = fs::read_to_string(path) else {
        return (1.0, 1.0);
    };
    let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) else {
        return (1.0, 1.0);
    };
    let sat = val
        .get("videoSat")
        .and_then(|v| v.as_f64())
        .filter(|v| v.is_finite())
        .map(|v| (v.clamp(0.2, 2.5) * 100.0).round() / 100.0)
        .unwrap_or(1.0);
    let con = val
        .get("videoContrast")
        .and_then(|v| v.as_f64())
        .filter(|v| v.is_finite())
        .map(|v| (v.clamp(0.2, 2.5) * 100.0).round() / 100.0)
        .unwrap_or(1.0);
    (sat, con)
}

fn prewarm_video_cache<F>(
    cust_dir: &Path,
    opts: &ModuleOptions,
    display_cap: Option<(u32, u32)>,
    emit: &F,
)
where
    F: Fn(&str, u8, &str),
{
    let (cap_w, cap_h) = display_cap
        .map(|(w, h)| (w.clamp(1280, 3840), h.clamp(720, 2160)))
        .unwrap_or((VIDEO_PROXY_DEFAULT_W, VIDEO_PROXY_DEFAULT_H));
    let (h264_level, maxrate, bufsize, high_bitrate_bps) = resolve_video_proxy_profile(cap_w, cap_h);
    if std::env::var("AGY_DISABLE_VIDEO_PROXY").ok().as_deref() == Some("1")
        || std::env::var("AGY_DISABLE_VIDEO_PREWARM").ok().as_deref() == Some("1")
    {
        return;
    }
    // Skip with log if ffmpeg / ffprobe are unavailable on PATH
    let ffmpeg_ok = make_quiet_command("ffmpeg")
        .arg("-version")
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false);
    if !ffmpeg_ok {
        emit(
            "Пропуск оптимизации видео: ffmpeg не найден в PATH.",
            98,
            "info",
        );
        return;
    }

    let custom_dir = resolve_custom_wallpapers_dir(cust_dir);
    let user_cfg_dir = resolve_user_config_dir(cust_dir, &custom_dir)
        .or_else(system::get_antigravity_config_dir);
    let Some(cfg_dir) = user_cfg_dir else {
        return;
    };
    let cache_dir = cfg_dir.join("video_cache");
    if system::create_dir_all_for_sudo(&cache_dir).is_err() {
        return;
    }

    let (sat, con) = read_appearance_video_filter_params(&cfg_dir);
    let mut scan_roots: Vec<PathBuf> = vec![custom_dir];
    let wp_dir_str = if !opts.wallpaper_dir.trim().is_empty() {
        opts.wallpaper_dir.trim().to_string()
    } else {
        fs::read_to_string(cfg_dir.join("wallpaper_config.json"))
            .ok()
            .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
            .and_then(|v| v.get("wallpaperDir").and_then(|x| x.as_str()).map(str::to_string))
            .unwrap_or_default()
    };
    if !wp_dir_str.is_empty() {
        scan_roots.push(PathBuf::from(wp_dir_str));
    }

    let mut candidates: Vec<PathBuf> = Vec::new();
    for root in &scan_roots {
        collect_video_files_recursive(root, 0, &mut candidates);
    }
    if candidates.is_empty() {
        return;
    }

    let total_checked = candidates.len();
    emit(
        &format!("Проверка видео-обоев ({total_checked}) для прокси-кэша ({cap_w}x{cap_h})..."),
        94,
        "info",
    );

    struct PendingVideo {
        src: PathBuf,
        dst: PathBuf,
        sort_weight: f64,
    }
    let mut pending: Vec<PendingVideo> = Vec::new();
    for src in candidates {
        let Ok(meta) = fs::metadata(&src) else {
            continue;
        };
        let size = meta.len();
        if size < VIDEO_PROXY_MIN_SOURCE_BYTES {
            continue;
        }
        let mtime_sec = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let cache_name = compute_video_proxy_cache_name(
            &src,
            size,
            mtime_sec,
            cap_w,
            cap_h,
            sat,
            con,
        );
        let dst = cache_dir.join(&cache_name);
        if let Ok(dm) = fs::metadata(&dst) {
            if dm.is_file() && dm.len() >= VIDEO_PROXY_MIN_VALID_BYTES {
                continue; // Already cached -> 0ms skip
            }
        }
        let Some((w, h, dur)) = probe_video_dimensions_and_duration(&src) else {
            continue;
        };
        let high_res = w > cap_w + 16 || h > cap_h + 16;
        let high_br = dur >= 3.0 && ((size as f64) * 8.0 / dur) > high_bitrate_bps;
        if !high_res && !high_br {
            continue;
        }
        let sort_weight = if dur > 0.0 { dur } else { (size as f64) / (1024.0 * 1024.0) };
        pending.push(PendingVideo {
            src,
            dst,
            sort_weight,
        });
    }

    if pending.is_empty() {
        emit(
            &format!("Видео-обои проверены ({total_checked}): прокси-оптимизация не требуется."),
            99,
            "info",
        );
        return;
    }
    pending.sort_by(|a, b| {
        a.sort_weight
            .partial_cmp(&b.sort_weight)
            .unwrap_or(std::cmp::Ordering::Equal)
    });

    let scale = format!(
        "scale='min({cap_w},iw)':'min({cap_h},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos"
    );
    let vf_chain = if (sat - 1.0).abs() > 0.01 || (con - 1.0).abs() > 0.01 {
        format!("{scale},eq=contrast={con:.2}:saturation={sat:.2}")
    } else {
        scale
    };

    let total = pending.len();
    let pid = std::process::id();
    for (idx, job) in pending.into_iter().enumerate() {
        let name = job
            .src
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("video.mp4");
        let pct = 94u8.saturating_add(((idx * 5) / total.max(1)) as u8).min(99);
        emit(
            &format!("Оптимизация видео-обоев ({}/{total}): {name}...", idx + 1),
            pct,
            "info",
        );
        let tmp_name = format!(
            "{}.{pid}.tmp.mp4",
            job.dst.file_name().and_then(|n| n.to_str()).unwrap_or("proxy")
        );
        let tmp_path = cache_dir.join(tmp_name);
        let status = make_quiet_command("ffmpeg")
            .args(["-nostdin", "-y", "-loglevel", "error", "-i"])
            .arg(&job.src)
            .args([
                "-an",
                "-sn",
                "-dn",
                "-vf",
                &vf_chain,
                "-r",
                &VIDEO_PROXY_TARGET_FPS.to_string(),
                "-c:v",
                "libx264",
                "-profile:v",
                "high",
                "-level",
                h264_level,
                "-refs",
                "2",
                "-preset",
                "veryfast",
                "-crf",
                "18",
                "-maxrate",
                maxrate,
                "-bufsize",
                bufsize,
                "-pix_fmt",
                "yuv420p",
                "-threads",
                "4",
                "-movflags",
                "+faststart",
            ])
            .arg(&tmp_path)
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status();

        if status.map(|s| s.success()).unwrap_or(false) {
            if let Ok(tm) = fs::metadata(&tmp_path) {
                if tm.is_file() && tm.len() >= VIDEO_PROXY_MIN_VALID_BYTES {
                    let _ = fs::rename(&tmp_path, &job.dst);
                    system::chown_if_sudo(&job.dst);
                    continue;
                }
            }
        }
        let _ = fs::remove_file(&tmp_path);
    }

    prune_video_proxy_cache(&cache_dir, VIDEO_PROXY_MAX_CACHE_FILES);
}

pub fn restore_original<F>(ag_dir: &str, emit: F) -> Result<(), String>
where
    F: Fn(&str, u8, &str),
{
    let ag_dir = ag_dir.trim();
    if ag_dir.is_empty() {
        return Err("Не указан каталог Antigravity.".to_string());
    }
    let res_dir = Path::new(ag_dir).join("resources");
    let asar_path = res_dir.join("app.asar");
    let orig_path = res_dir.join("app.asar.orig");
    let new_path = res_dir.join("app.asar.new");
    let manifest_path = res_dir.join("agy_patch_manifest.json");

    if !asar_path.exists() && !orig_path.exists() {
        return Err("Файл app.asar не найден.".to_string());
    }

    let needs_elevation = !system::check_write_permission(&res_dir);
    #[cfg(target_os = "linux")]
    if needs_elevation && !system::can_elevate() {
        return Err("Нет прав на запись в каталог resources/. Установите polkit (pkexec) или запустите патчер с правами суперпользователя.".to_string());
    }
    #[cfg(not(target_os = "linux"))]
    if needs_elevation {
        return Err("Нет прав на запись в каталог resources/. Запустите патчер от имени администратора (UAC).".to_string());
    }

    let _lock_guard = acquire_patch_lock(&res_dir, !needs_elevation)?;

    emit("Остановка процессов Antigravity...", 20, "info");
    if !system::terminate_antigravity_processes_for_dir(ag_dir) {
        return Err("Не удалось завершить процессы Antigravity.".to_string());
    }
    if asar_path.exists() && !system::wait_for_file_unlock(&asar_path, 5) {
        return Err("Файл app.asar заблокирован другим процессом.".to_string());
    }

    let live_is_stock = asar_path.exists()
        && AsarArchive::open(&asar_path)
            .and_then(|a| {
                a.verify_structural_bounds()
                    .map(|_| !has_any_autonomous_module(&a))
            })
            .unwrap_or(false);

    let orig_sha_actual = if orig_path.exists() {
        asar::sha256_file(&orig_path).ok()
    } else {
        None
    };

    if live_is_stock {
        let live_sha = asar::sha256_file(&asar_path)?;
        let orig_matches_live = orig_sha_actual.as_deref() == Some(live_sha.as_str());
        if !orig_matches_live || manifest_path.exists() {
            if needs_elevation {
                #[cfg(target_os = "linux")]
                {
                    emit("Обновление актуального бэкапа app.asar.orig (pkexec)...", 75, "info");
                    system::elevated_restore_asar(&res_dir, None, Some(&live_sha), true)?;
                }
                #[cfg(not(target_os = "linux"))]
                {
                    return Err("Нет прав на запись в каталог resources/.".to_string());
                }
            } else {
                if !orig_matches_live {
                    emit("Обнаружен актуальный оригинальный app.asar — обновление app.asar.orig...", 75, "info");
                    asar::atomic_copy_file(&asar_path, &orig_path)?;
                    #[cfg(unix)]
                    set_readable_mode(&orig_path);
                }
                if manifest_path.exists() {
                    let _ = fs::remove_file(&manifest_path);
                }
            }
        }
        emit("Установлен актуальный оригинальный Antigravity.", 100, "success");
        return Ok(());
    }

    let manifest_orig_sha = fs::read_to_string(&manifest_path)
        .ok()
        .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
        .and_then(|v| {
            v.get("orig_sha256")
                .and_then(|x| x.as_str())
                .map(|s| s.to_string())
        });

    // Verify whether app.asar.orig is genuinely unpatched, structurally intact, and matches manifest SHA-256.
    let orig_is_clean = orig_path.exists()
        && AsarArchive::open(&orig_path)
            .and_then(|a| {
                a.verify_structural_bounds()
                    .map(|_| !has_any_autonomous_module(&a))
            })
            .unwrap_or(false)
        && manifest_orig_sha
            .as_deref()
            .map(|expected| expected.is_empty() || orig_sha_actual.as_deref() == Some(expected))
            .unwrap_or(true);

    if orig_is_clean {
        if needs_elevation {
            #[cfg(target_os = "linux")]
            {
                emit("Запрос прав администратора (pkexec) для восстановления app.asar...", 75, "info");
                system::elevated_restore_asar(&res_dir, None, orig_sha_actual.as_deref(), false)?;
            }
            #[cfg(not(target_os = "linux"))]
            {
                return Err("Нет прав на запись в каталог resources/.".to_string());
            }
        } else {
            emit("Атомарное восстановление оригинального app.asar из бэкапа...", 70, "info");
            asar::atomic_copy_file(&orig_path, &asar_path)?;
            #[cfg(unix)]
            set_readable_mode(&asar_path);
        }
    } else {
        // Backup is missing, truncated, SHA-mismatched, or captured from an already-patched app.asar:
        // strip all autonomous modules and restore all 11 stock system files from customization/original_system/.
        let cust_dir = locate_customization_dir()
            .ok_or_else(|| "Каталог customization/ не найден для полного отката.".to_string())?;
        let orig_sys_dir = cust_dir.join("original_system");
        if !orig_sys_dir.is_dir() {
            return Err("Каталог customization/original_system/ не найден.".to_string());
        }

        emit("Очистка патча и восстановление стандартных файлов...", 45, "info");
        let open_valid = |p: &Path| -> Result<AsarArchive, String> {
            let a = AsarArchive::open(p)?;
            a.verify_structural_bounds()?;
            Ok(a)
        };
        let archive = if asar_path.exists() {
            match open_valid(&asar_path) {
                Ok(a) => a,
                Err(live_err) => {
                    if orig_path.exists() {
                        open_valid(&orig_path).map_err(|orig_err| {
                            format!("Повреждены и app.asar ({live_err}), и app.asar.orig ({orig_err})")
                        })?
                    } else {
                        return Err(live_err);
                    }
                }
            }
        } else {
            open_valid(&orig_path)?
        };
        let unpacked_dirs = archive.read_unpacked_dirs();
        let mut entries = archive.read_all_entries()?;

        for m in LEGACY_AUTONOMOUS_MODULES {
            entries.remove(&format!("dist/{m}"));
        }
        entries.remove(AGY_IN_ASAR_MANIFEST);
        entries.retain(|k, _| !k.starts_with("dist/agy/"));
        let orig_entries = fs::read_dir(&orig_sys_dir)
            .map_err(|e| format!("Ошибка чтения original_system/: {e}"))?;
        for entry_res in orig_entries {
            let entry = entry_res.map_err(|e| format!("Ошибка записи original_system/: {e}"))?;
            let path = entry.path();
            if path.is_file() && path.extension().and_then(|e| e.to_str()) == Some("js") {
                if let Some(fname) = path.file_name().and_then(|n| n.to_str()) {
                    let data = fs::read(&path)
                        .map_err(|e| format!("Ошибка чтения original_system/{fname}: {e}"))?;
                    entries.insert(
                        format!("dist/{fname}"),
                        AsarEntry::Packed {
                            data,
                            executable: false,
                        },
                    );
                }
            }
        }

        if needs_elevation {
            #[cfg(target_os = "linux")]
            {
                let stage_dir = create_private_staging_dir("agy_restore_stage")?;
                let staged_clean = stage_dir.0.join("app.asar");
                emit("Сборка чистого оригинального app.asar...", 75, "info");
                asar::write_asar_with_unpacked_dirs(&staged_clean, &entries, &unpacked_dirs)?;
                let clean_sha = asar::sha256_file(&staged_clean)?;

                emit("Запрос прав администратора (pkexec) для восстановления app.asar...", 90, "info");
                system::elevated_restore_asar(&res_dir, Some(&staged_clean), Some(&clean_sha), false)?;
            }
            #[cfg(not(target_os = "linux"))]
            {
                return Err("Нет прав на запись в каталог resources/.".to_string());
            }
        } else {
            emit("Сборка чистого оригинального app.asar...", 75, "info");
            asar::write_asar_with_unpacked_dirs(&new_path, &entries, &unpacked_dirs)?;

            emit("Атомарная замена app.asar...", 90, "info");
            if let Err(e) = asar::atomic_replace_with_retry(&new_path, &asar_path) {
                let _ = fs::remove_file(&new_path);
                return Err(e);
            }
            #[cfg(unix)]
            set_readable_mode(&asar_path);
            // Save the freshly reconstructed clean stock archive atomically as app.asar.orig for future use.
            asar::atomic_copy_file(&asar_path, &orig_path)?;
            #[cfg(unix)]
            set_readable_mode(&orig_path);
        }
    }

    if !needs_elevation && manifest_path.exists() {
        let _ = fs::remove_file(&manifest_path);
    }

    emit("Оригинальный Antigravity полностью восстановлен.", 100, "success");
    Ok(())
}

pub const GITHUB_RELEASES_API_URL: &str =
    "https://api.github.com/repos/loklp42/ave-maria-antigravity-patcher/releases/latest";
pub const GITHUB_RELEASES_PAGE_URL: &str =
    "https://github.com/loklp42/ave-maria-antigravity-patcher/releases";

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub status: String, // "up_to_date" | "update_available" | "offline"
    pub current_version: String,
    pub latest_version: Option<String>,
    pub has_update: bool,
    pub release_url: String,
    pub download_url: Option<String>,
    pub asset_name: Option<String>,
    pub release_notes: Option<String>,
    pub checked_at: String,
    pub error: Option<String>,
}

pub fn parse_semver(raw: &str) -> Option<(u32, u32, u32)> {
    let trimmed = raw.trim().trim_start_matches(|c| c == 'v' || c == 'V');
    let core = trimmed.split(['-', '+']).next()?.trim();
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u32>().ok()?;
    let minor = parts.next()?.parse::<u32>().ok()?;
    let patch = parts.next().and_then(|s| s.parse::<u32>().ok()).unwrap_or(0);
    Some((major, minor, patch))
}

pub fn is_newer_semver(latest: &str, current: &str) -> bool {
    match (parse_semver(latest), parse_semver(current)) {
        (Some(l), Some(c)) => l > c,
        _ => false,
    }
}

pub fn is_valid_release_url(raw: &str) -> bool {
    let s = raw.trim();
    if s == GITHUB_RELEASES_PAGE_URL
        || s == format!("{GITHUB_RELEASES_PAGE_URL}/")
        || s == "https://github.com/loklp42/ave-maria-antigravity-patcher"
        || s == "https://github.com/loklp42/ave-maria-antigravity-patcher/"
    {
        return true;
    }
    let tag_prefix = "https://github.com/loklp42/ave-maria-antigravity-patcher/releases/tag/";
    if let Some(tag) = s.strip_prefix(tag_prefix) {
        return !tag.is_empty()
            && tag.len() <= 64
            && tag != "."
            && tag != ".."
            && !tag.contains("..")
            && tag
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'));
    }
    false
}

pub fn is_valid_asset_download_url(raw: &str) -> bool {
    let s = raw.trim();
    let prefix = "https://github.com/loklp42/ave-maria-antigravity-patcher/releases/download/";
    let Some(rest) = s.strip_prefix(prefix) else {
        return false;
    };
    let Some((tag, file)) = rest.split_once('/') else {
        return false;
    };
    !tag.is_empty()
        && !file.is_empty()
        && !file.contains('/')
        && !rest.contains("..")
        && !rest.contains('?')
        && !rest.contains('#')
        && tag.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
        && file.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

pub fn expected_platform_asset_name() -> &'static str {
    if cfg!(target_os = "windows") {
        "AntigravityPatcher-windows-x64.zip"
    } else {
        "AntigravityPatcher-linux-x64.tar.gz"
    }
}

pub fn sanitize_release_url(raw: Option<&str>) -> String {
    if let Some(u) = raw {
        let s = u.trim();
        if is_valid_release_url(s) {
            return s.to_string();
        }
    }
    GITHUB_RELEASES_PAGE_URL.to_string()
}

pub fn parse_github_latest_release_json(body: &str, current_version: &str) -> UpdateCheckResult {
    let checked_at = Utc::now().to_rfc3339();
    let Ok(val) = serde_json::from_str::<serde_json::Value>(body) else {
        return UpdateCheckResult {
            status: "offline".to_string(),
            current_version: current_version.to_string(),
            latest_version: None,
            has_update: false,
            release_url: GITHUB_RELEASES_PAGE_URL.to_string(),
            download_url: None,
            asset_name: None,
            release_notes: None,
            checked_at,
            error: Some("invalid_release_json".to_string()),
        };
    };
    let tag = val
        .get("tag_name")
        .or_else(|| val.get("name"))
        .and_then(|v| v.as_str())
        .map(|s| s.trim().trim_start_matches(['v', 'V']).to_string())
        .filter(|s| parse_semver(s).is_some());
    let release_url = sanitize_release_url(val.get("html_url").and_then(|v| v.as_str()));
    let has_update = tag
        .as_deref()
        .map(|latest| is_newer_semver(latest, current_version))
        .unwrap_or(false);
    let wanted_asset = expected_platform_asset_name();
    let mut download_url: Option<String> = None;
    let mut asset_name: Option<String> = None;
    if let Some(assets) = val.get("assets").and_then(|v| v.as_array()) {
        for a in assets {
            let name = a.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let url = a.get("browser_download_url").and_then(|v| v.as_str()).unwrap_or("");
            if name == wanted_asset && is_valid_asset_download_url(url) {
                download_url = Some(url.to_string());
                asset_name = Some(name.to_string());
                break;
            }
        }
    }
    let release_notes = val
        .get("body")
        .and_then(|v| v.as_str())
        .map(|s| s.chars().take(480).collect::<String>());
    UpdateCheckResult {
        status: if has_update { "update_available" } else { "up_to_date" }.to_string(),
        current_version: current_version.to_string(),
        latest_version: tag,
        has_update,
        release_url,
        download_url,
        asset_name,
        release_notes,
        checked_at,
        error: None,
    }
}

pub fn check_github_latest_release() -> UpdateCheckResult {
    let current = env!("CARGO_PKG_VERSION");
    let ua = format!("AveMariaPatcher/{current}");
    match system::fetch_https_json_with_timeout(GITHUB_RELEASES_API_URL, &ua, 6) {
        Ok(raw) => parse_github_latest_release_json(&raw, current),
        Err(err) => UpdateCheckResult {
            status: "offline".to_string(),
            current_version: current.to_string(),
            latest_version: None,
            has_update: false,
            release_url: GITHUB_RELEASES_PAGE_URL.to_string(),
            download_url: None,
            asset_name: None,
            release_notes: None,
            checked_at: Utc::now().to_rfc3339(),
            error: Some(err),
        },
    }
}

fn copy_dir_overwrite(src: &Path, dst: &Path) -> Result<(), String> {
    if !src.is_dir() {
        return Ok(());
    }
    fs::create_dir_all(dst).map_err(|e| format!("Failed to create dir {}: {e}", dst.display()))?;
    for entry in fs::read_dir(src).map_err(|e| format!("Failed to read dir {}: {e}", src.display()))? {
        let entry = entry.map_err(|e| format!("Dir entry error: {e}"))?;
        let name = entry.file_name();
        let src_path = entry.path();
        let dst_path = dst.join(&name);
        let ft = entry.file_type().map_err(|e| format!("FileType error: {e}"))?;
        if ft.is_dir() {
            copy_dir_overwrite(&src_path, &dst_path)?;
        } else if ft.is_file() {
            fs::copy(&src_path, &dst_path)
                .map_err(|e| format!("Failed to copy {} -> {}: {e}", src_path.display(), dst_path.display()))?;
        }
    }
    Ok(())
}

pub fn install_patcher_update(download_url: &str) -> Result<String, String> {
    if !is_valid_asset_download_url(download_url) {
        return Err("Invalid update download URL".to_string());
    }
    let current_exe = std::env::current_exe().map_err(|e| format!("Cannot resolve current_exe: {e}"))?;
    let install_dir = current_exe
        .parent()
        .ok_or_else(|| "Cannot resolve patcher directory".to_string())?
        .to_path_buf();

    let stage_root = std::env::temp_dir().join(format!("agy_self_update_{}", std::process::id()));
    let _ = fs::remove_dir_all(&stage_root);
    fs::create_dir_all(&stage_root).map_err(|e| format!("Failed to create staging dir: {e}"))?;

    let archive_name = expected_platform_asset_name();
    let archive_path = stage_root.join(archive_name);
    let ua = format!("AveMariaPatcher/{}", env!("CARGO_PKG_VERSION"));
    system::download_https_file_with_timeout(download_url, &archive_path, &ua, 180)?;

    let extract_dir = stage_root.join("extracted");
    fs::create_dir_all(&extract_dir).map_err(|e| format!("Failed to create extract dir: {e}"))?;

    #[cfg(target_os = "windows")]
    {
        let file = fs::File::open(&archive_path).map_err(|e| format!("Open zip failed: {e}"))?;
        let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("Invalid zip archive: {e}"))?;
        for i in 0..archive.len() {
            let mut item = archive.by_index(i).map_err(|e| format!("Zip entry error: {e}"))?;
            let Some(enclosed) = item.enclosed_name().map(|p| p.to_path_buf()) else {
                return Err("Unsafe path inside update archive".to_string());
            };
            let out_path = extract_dir.join(enclosed);
            if item.is_dir() {
                fs::create_dir_all(&out_path).map_err(|e| format!("Create dir failed: {e}"))?;
            } else {
                if let Some(parent) = out_path.parent() {
                    fs::create_dir_all(parent).map_err(|e| format!("Create parent failed: {e}"))?;
                }
                let mut out_file = fs::File::create(&out_path).map_err(|e| format!("Create file failed: {e}"))?;
                std::io::copy(&mut item, &mut out_file).map_err(|e| format!("Extract file failed: {e}"))?;
            }
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        let out = std::process::Command::new("tar")
            .args(["-xzf"])
            .arg(&archive_path)
            .arg("-C")
            .arg(&extract_dir)
            .output()
            .map_err(|e| format!("Failed to run tar: {e}"))?;
        if !out.status.success() {
            return Err(format!("tar extraction failed: {}", String::from_utf8_lossy(&out.stderr)));
        }
    }

    // Update companion directories & files while preserving user_config/ and custom_wallpapers/
    for dir_name in ["customization", "patcher_core"] {
        let src_sub = extract_dir.join(dir_name);
        if src_sub.is_dir() {
            let dst_sub = install_dir.join(dir_name);
            let backup_sub = install_dir.join(format!("{dir_name}.bak_update"));
            let _ = fs::remove_dir_all(&backup_sub);
            if dst_sub.is_dir() {
                let _ = fs::rename(&dst_sub, &backup_sub);
            }
            if let Err(err) = copy_dir_overwrite(&src_sub, &dst_sub) {
                if backup_sub.is_dir() {
                    let _ = fs::remove_dir_all(&dst_sub);
                    let _ = fs::rename(&backup_sub, &dst_sub);
                }
                return Err(err);
            }
            let _ = fs::remove_dir_all(&backup_sub);
        }
    }
    for file_name in ["README.md", "LICENSE", "patch-linux.sh"] {
        let src_file = extract_dir.join(file_name);
        if src_file.is_file() {
            let _ = fs::copy(&src_file, install_dir.join(file_name));
        }
    }
    let cw_readme_src = extract_dir.join("custom_wallpapers").join("README.txt");
    let cw_readme_dst = install_dir.join("custom_wallpapers").join("README.txt");
    if cw_readme_src.is_file() && !cw_readme_dst.exists() {
        if let Some(p) = cw_readme_dst.parent() {
            let _ = fs::create_dir_all(p);
        }
        let _ = fs::copy(&cw_readme_src, &cw_readme_dst);
    }

    let exe_name = if cfg!(target_os = "windows") {
        "AntigravityPatcher.exe"
    } else {
        "AntigravityPatcher"
    };
    let new_exe = extract_dir.join(exe_name);
    if !new_exe.is_file() {
        return Err(format!("Updated binary {exe_name} not found in archive"));
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        const DETACHED_PROCESS: u32 = 0x00000008;
        let staged_exe = install_dir.join("AntigravityPatcher.exe.new");
        fs::copy(&new_exe, &staged_exe).map_err(|e| format!("Failed to stage new exe: {e}"))?;
        let pid = std::process::id();
        let target_str = current_exe.to_string_lossy().replace('\'', "''");
        let staged_str = staged_exe.to_string_lossy().replace('\'', "''");
        let stage_root_str = stage_root.to_string_lossy().replace('\'', "''");
        let ps_script = format!(
            "for ($i=0; $i -lt 60; $i++) {{ if (-not (Get-Process -Id {pid} -ErrorAction SilentlyContinue)) {{ break }}; Start-Sleep -Milliseconds 200 }}; \
             for ($j=0; $j -lt 15; $j++) {{ try {{ Move-Item -LiteralPath '{staged_str}' -Destination '{target_str}' -Force; break }} catch {{ Start-Sleep -Milliseconds 250 }} }}; \
             Remove-Item -LiteralPath '{stage_root_str}' -Recurse -Force -ErrorAction SilentlyContinue; \
             Start-Process -FilePath '{target_str}'"
        );
        std::process::Command::new("powershell")
            .args(["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", &ps_script])
            .creation_flags(CREATE_NO_WINDOW | DETACHED_PROCESS)
            .spawn()
            .map_err(|e| format!("Failed to spawn updater helper: {e}"))?;
    }

    #[cfg(not(target_os = "windows"))]
    {
        use std::os::unix::fs::PermissionsExt;
        let staged_exe = install_dir.join("AntigravityPatcher.new");
        fs::copy(&new_exe, &staged_exe).map_err(|e| format!("Failed to stage new binary: {e}"))?;
        fs::set_permissions(&staged_exe, fs::Permissions::from_mode(0o755))
            .map_err(|e| format!("Failed to chmod new binary: {e}"))?;
        fs::rename(&staged_exe, &current_exe).map_err(|e| format!("Failed to replace binary: {e}"))?;
        let _ = fs::remove_dir_all(&stage_root);
        std::process::Command::new(&current_exe)
            .spawn()
            .map_err(|e| format!("Failed to relaunch patcher: {e}"))?;
    }

    Ok("updated".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_test_dir(tag: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("agy_patcher_test_{tag}_{}_{nanos}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn write_sample_asar_with_marker(path: &Path, main_body: &[u8], marker: Option<&str>) {
        let mut entries = BTreeMap::new();
        entries.insert(
            "dist/main.js".to_string(),
            AsarEntry::Packed {
                data: main_body.to_vec(),
                executable: false,
            },
        );
        if let Some(m) = marker {
            entries.insert(
                m.to_string(),
                AsarEntry::Packed {
                    data: b"module.exports={};".to_vec(),
                    executable: false,
                },
            );
        }
        asar::write_asar(path, &entries).unwrap();
    }

    #[test]
    fn evaluate_backup_state_handles_auto_update_and_poisoning() {
        let dir = make_test_dir("backup_state");
        let asar_path = dir.join("app.asar");
        let orig_path = dir.join("app.asar.orig");

        // 1. Fresh stock install -> must create .orig
        write_sample_asar_with_marker(&asar_path, b"stock v1", None);
        assert_eq!(evaluate_backup_state(&asar_path, &orig_path), BackupAction::RefreshOrigFromLive);

        // 2. Identical stock + orig -> use existing orig
        asar::atomic_copy_file(&asar_path, &orig_path).unwrap();
        assert_eq!(evaluate_backup_state(&asar_path, &orig_path), BackupAction::UseExistingOrig);

        // 3. Antigravity auto-updated live app.asar to stock v2 while .orig is still v1 -> refresh .orig!
        write_sample_asar_with_marker(&asar_path, b"stock v2 updated", None);
        assert_eq!(evaluate_backup_state(&asar_path, &orig_path), BackupAction::RefreshOrigFromLive);

        // 4. Live app.asar has new dist/agy/core/bootstrap.js OR legacy dist/wallpaperEngine.js -> use existing orig
        write_sample_asar_with_marker(&asar_path, b"patched new", Some(AGY_CORE_MARKER));
        assert_eq!(evaluate_backup_state(&asar_path, &orig_path), BackupAction::UseExistingOrig);
        write_sample_asar_with_marker(&asar_path, b"patched legacy", Some(LEGACY_MARKER));
        assert_eq!(evaluate_backup_state(&asar_path, &orig_path), BackupAction::UseExistingOrig);

        // 5. Live app.asar is patched and .orig is missing -> refuse to avoid poisoning backup
        fs::remove_file(&orig_path).unwrap();
        assert_eq!(evaluate_backup_state(&asar_path, &orig_path), BackupAction::RefusePoisoned);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn merge_json_file_preserves_corrupt_user_config() {
        let dir = make_test_dir("merge_json");
        let cfg = dir.join("agy_appearance.json");

        // 1. Corrupt JSON must be backed up to .json.corrupt and NOT overwritten
        fs::write(&cfg, "{invalid json!!!").unwrap();
        merge_json_file(&cfg, &[("lang", serde_json::Value::String("ru".into()))]);
        assert_eq!(fs::read_to_string(&cfg).unwrap(), "{invalid json!!!");
        assert!(dir.join("agy_appearance.json.corrupt").exists());

        // 2. Valid JSON merges atomically while preserving unrelated keys
        fs::write(&cfg, r#"{"customKey":42}"#).unwrap();
        merge_json_file(&cfg, &[("showTopTabBar", serde_json::Value::Bool(false))]);
        let parsed: serde_json::Value = serde_json::from_str(&fs::read_to_string(&cfg).unwrap()).unwrap();
        assert_eq!(parsed["customKey"], 42);
        assert_eq!(parsed["showTopTabBar"], false);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn patch_lock_blocks_concurrent_acquisition_and_releases_on_drop() {
        let dir = make_test_dir("lock");
        {
            let _guard = acquire_patch_lock(&dir, true).expect("first lock should succeed");
            assert!(
                acquire_patch_lock(&dir, true).is_err(),
                "concurrent lock must be rejected"
            );
            assert!(
                acquire_patch_lock(&dir, false).is_err(),
                "lock namespace must be shared across writable/elevated modes"
            );
        }
        // Released after drop
        let _guard2 = acquire_patch_lock(&dir, true).expect("lock after drop should succeed");
        drop(_guard2);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn empty_ag_dir_is_rejected_safely() {
        let st = get_status("   ");
        assert_eq!(st.state, "not_found");
        assert_eq!(st.antigravity_path, "");
        assert!(!st.has_backup);

        let diag = dry_run("   ");
        assert!(!diag.dry_run_passed);
        assert!(!diag.write_permission);

        assert!(restore_original("   ", |_, _, _| {}).is_err());
    }

    #[test]
    fn get_status_reports_corrupted_for_broken_asar() {
        let dir = make_test_dir("corrupt_status");
        let res_dir = dir.join("resources");
        fs::create_dir_all(&res_dir).unwrap();
        fs::write(res_dir.join("app.asar"), b"not a valid asar archive").unwrap();
        let st = get_status(&dir.to_string_lossy());
        assert_eq!(st.state, "corrupted", "Corrupt app.asar must report state='corrupted'");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn merge_json_file_with_defaults_preserves_user_paused_on_update() {
        let dir = make_test_dir("merge_defaults");
        let cfg = dir.join("agy_appearance.json");
        fs::write(&cfg, r#"{"paused":true,"dim":0.35}"#).unwrap();

        merge_json_file_with_defaults(
            &cfg,
            &[("lang", serde_json::Value::String("ru".into()))],
            &[("paused", serde_json::Value::Bool(false))],
        )
        .unwrap();

        let parsed: serde_json::Value = serde_json::from_str(&fs::read_to_string(&cfg).unwrap()).unwrap();
        assert_eq!(parsed["paused"], true, "Existing user paused=true must not be overwritten");
        assert_eq!(parsed["dim"], 0.35);
        assert_eq!(parsed["lang"], "ru");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn sync_user_configs_to_dir_preserves_user_lang_and_widget_toggles() {
        let dir = make_test_dir("sync_configs_preserve");
        let wp_dir = dir.join("custom_wallpapers");
        fs::create_dir_all(&wp_dir).unwrap();

        fs::write(
            dir.join("agy_extras_settings.json"),
            r#"{"lang":"en","showPlayer":false,"showContextRing":false}"#,
        )
        .unwrap();
        fs::write(
            dir.join("agy_appearance.json"),
            r#"{"lang":"en","showTopTabBar":false,"paused":true}"#,
        )
        .unwrap();

        let opts = ModuleOptions {
            antigravity_path: String::new(),
            wallpaper: true,
            media: true,
            i18n: true,
            accounts: true,
            context: true,
            wallpaper_dir: String::new(),
        };
        sync_user_configs_to_dir(&dir, &wp_dir, &opts).unwrap();

        let extras: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(dir.join("agy_extras_settings.json")).unwrap()).unwrap();
        let app: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(dir.join("agy_appearance.json")).unwrap()).unwrap();
        let mod_state: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(dir.join("agy_modules_state.json")).unwrap()).unwrap();

        assert_eq!(extras["lang"], "en", "User EN lang must survive re-patch when i18n is enabled");
        assert_eq!(extras["showPlayer"], false, "User showPlayer=false must survive re-patch");
        assert_eq!(extras["showContextRing"], false, "User showContextRing=false must survive re-patch");
        assert_eq!(app["lang"], "en", "User EN lang in appearance must survive re-patch");
        assert_eq!(app["showTopTabBar"], false, "User showTopTabBar=false must survive re-patch");
        assert_eq!(app["paused"], true, "User paused=true must survive re-patch");
        assert_eq!(mod_state["wallpaper"], true);
        assert_eq!(mod_state["media"], true);
        assert_eq!(mod_state["context"], true);
        assert_eq!(mod_state["i18n"], true);
        assert_eq!(mod_state["accounts"], true);
        assert!(mod_state.get("smartNetwork").is_none());
        assert!(!dir.join("agy_network.json").exists(), "Patcher must not create agy_network.json");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn sync_user_configs_to_dir_recovers_on_off_to_on_without_stickiness() {
        let dir = make_test_dir("sync_configs_off_on_roundtrip");
        let wp_dir = dir.join("custom_wallpapers");
        fs::create_dir_all(&wp_dir).unwrap();

        // 1. Simulate poisoned config left by an older patcher after user disabled all 5 switches
        fs::write(
            dir.join("agy_modules_state.json"),
            r#"{"wallpaper":false,"media":false,"context":false,"i18n":false,"accounts":false}"#,
        )
        .unwrap();
        fs::write(
            dir.join("agy_extras_settings.json"),
            r#"{"lang":"en","showPlayer":false,"showContextRing":false}"#,
        )
        .unwrap();
        fs::write(
            dir.join("agy_appearance.json"),
            r#"{"lang":"en","showTopTabBar":false,"paused":true}"#,
        )
        .unwrap();

        // 2. Re-enable all switches -> false -> true transitions must un-stick all features
        let all_on = ModuleOptions {
            antigravity_path: String::new(),
            wallpaper: true,
            media: true,
            i18n: true,
            accounts: true,
            context: true,
            wallpaper_dir: String::new(),
        };
        sync_user_configs_to_dir(&dir, &wp_dir, &all_on).unwrap();

        let extras: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(dir.join("agy_extras_settings.json")).unwrap()).unwrap();
        let app: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(dir.join("agy_appearance.json")).unwrap()).unwrap();
        let mod_state: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(dir.join("agy_modules_state.json")).unwrap()).unwrap();

        assert_eq!(extras["showContextRing"], true, "Re-enabling context must recover showContextRing");
        assert_eq!(extras["showPlayer"], true, "Re-enabling media must recover showPlayer");
        assert_eq!(extras["lang"], "ru", "Re-enabling i18n must recover RU lang");
        assert_eq!(app["lang"], "ru", "Re-enabling i18n must recover RU lang in appearance");
        assert_eq!(app["showTopTabBar"], true, "Re-enabling accounts must recover showTopTabBar");
        assert_eq!(app["paused"], false, "Re-enabling wallpaper must clear paused");
        assert_eq!(mod_state["context"], true);

        // 3. Disabling only context must NOT clobber showContextRing or other features in JSON
        let ctx_off = ModuleOptions {
            context: false,
            ..all_on.clone()
        };
        sync_user_configs_to_dir(&dir, &wp_dir, &ctx_off).unwrap();
        let extras_after_off: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(dir.join("agy_extras_settings.json")).unwrap()).unwrap();
        let mod_after_off: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(dir.join("agy_modules_state.json")).unwrap()).unwrap();
        assert_eq!(extras_after_off["showContextRing"], true, "Disabling context module must gate via agy_modules_state.json instead of poisoning showContextRing");
        assert_eq!(mod_after_off["context"], false);
        assert_eq!(mod_after_off["i18n"], true);

        // 4. Re-enabling context returns context gate to true
        sync_user_configs_to_dir(&dir, &wp_dir, &all_on).unwrap();
        let mod_after_on: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(dir.join("agy_modules_state.json")).unwrap()).unwrap();
        assert_eq!(mod_after_on["context"], true);

        // 5. Legacy pre-_syncV upgrade: agy_modules_state.json ALREADY had context=true from a prior buggy patcher
        //    while showContextRing=false stayed stuck -> upgrading without _syncV=2 must heal showContextRing once,
        //    and subsequent syncs with _syncV=2 must preserve explicit user IDE toggles.
        fs::remove_file(dir.join("wallpaper_config.json")).unwrap();
        fs::write(dir.join("agy_extras_settings.json"), r#"{"lang":"ru","showPlayer":false,"showContextRing":false}"#).unwrap();
        sync_user_configs_to_dir(&dir, &wp_dir, &all_on).unwrap();
        let extras_healed: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(dir.join("agy_extras_settings.json")).unwrap()).unwrap();
        assert_eq!(extras_healed["showContextRing"], true, "Legacy upgrade without _syncV=2 must heal stuck showContextRing=false");
        assert_eq!(extras_healed["showPlayer"], true, "Legacy upgrade without _syncV=2 must heal stuck showPlayer=false");

        fs::write(dir.join("agy_extras_settings.json"), r#"{"lang":"ru","showPlayer":false,"showContextRing":false}"#).unwrap();
        sync_user_configs_to_dir(&dir, &wp_dir, &all_on).unwrap();
        let extras_preserved: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(dir.join("agy_extras_settings.json")).unwrap()).unwrap();
        assert_eq!(extras_preserved["showContextRing"], false, "Once _syncV=2 is recorded, user IDE toggle must be preserved");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn apply_host_hooks_succeeds_and_fails_fast_on_mismatch() {
        let hooks = vec![
            HostHookSpec {
                id: "before".into(),
                mode: "insert_before".into(),
                anchor: "START();".into(),
                expected_count: 1,
                code: "PRE();\n".into(),
            },
            HostHookSpec {
                id: "after".into(),
                mode: "insert_after".into(),
                anchor: "MID();".into(),
                expected_count: 1,
                code: "\nPOST();".into(),
            },
            HostHookSpec {
                id: "rep".into(),
                mode: "replace".into(),
                anchor: "OLD();".into(),
                expected_count: 1,
                code: "NEW();".into(),
            },
        ];
        let transformed = apply_host_hooks_to_text(
            "START();\r\nMID();\r\nOLD();\r\n",
            "dist/sample.js",
            &hooks,
        )
        .expect("CRLF source with expectedCount=1 anchors must transform cleanly");
        assert_eq!(transformed, "PRE();\nSTART();\nMID();\nPOST();\nNEW();\n");

        // 0 matches -> Err
        let zero_err = apply_host_hooks_to_text("NOTHING();", "dist/sample.js", &hooks[..1]).unwrap_err();
        assert!(zero_err.contains("найдено 0"), "unexpected error: {zero_err}");

        // 2 matches -> Err
        let dup_err = apply_host_hooks_to_text("START(); START();", "dist/sample.js", &hooks[..1]).unwrap_err();
        assert!(dup_err.contains("найдено 2"), "unexpected error: {dup_err}");
    }

    #[test]
    fn patch_manifest_and_host_hooks_validate_repo_fixtures() {
        let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("..")
            .join("customization");
        if !manifest_dir.join(PATCH_MANIFEST_FILENAME).is_file() {
            return;
        }
        let manifest = load_patch_manifest(&manifest_dir).expect("patch-manifest.json must parse");
        assert_eq!(manifest.files.len(), 44, "manifest must list all 44 files in customization/agy/");
        let hooks = load_host_hooks(&manifest_dir, Some(&manifest)).expect("host-hooks.json must parse");

        let mut entries = BTreeMap::new();
        for f in &hooks.files {
            let base = f.target.strip_prefix("dist/").unwrap_or(&f.target);
            let orig_path = manifest_dir.join("original_system").join(base);
            let data = fs::read(&orig_path).expect("original_system fixture must exist");
            entries.insert(
                f.target.clone(),
                AsarEntry::Packed {
                    data,
                    executable: false,
                },
            );
        }
        let errs = apply_host_hooks_to_entries(&mut entries, &hooks, false);
        assert!(errs.is_empty(), "Expected 0 hook errors against stock fixtures: {errs:?}");
    }

    #[test]
    fn dead_pid_lock_is_reaped_after_one_second() {
        let dir = std::env::temp_dir().join(format!("agy_dead_lock_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let normalized = normalize_lock_dir(&dir);
        let digest = hex::encode(Sha256::digest(normalized.as_bytes()));
        let lock_path = unified_lock_dir().join(format!("agy_patcher_{}.lock", &digest[..12]));
        let _ = fs::remove_file(&lock_path);

        fs::write(&lock_path, "pid=999999\ncreated=1000\n").unwrap();
        std::thread::sleep(Duration::from_millis(1150));

        let guard = acquire_patch_lock(&dir, true).expect("Dead-PID lock older than 1s must be reaped");
        drop(guard);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn is_system_protected_dir_detects_protected_roots() {
        if cfg!(windows) {
            let pf = std::env::var("ProgramFiles").unwrap_or_else(|_| r"C:\Program Files".to_string());
            assert!(is_system_protected_dir(&PathBuf::from(pf).join("TestApp")));
        } else {
            assert!(is_system_protected_dir(Path::new("/opt/ave-maria-patcher")));
            assert!(is_system_protected_dir(Path::new("/usr/share/ave-maria-patcher")));
        }
        assert!(!is_system_protected_dir(&std::env::temp_dir()));
    }

    #[test]
    fn export_and_import_settings_bundle_roundtrip_and_onboarding_preservation() {
        let root = std::env::temp_dir().join(format!("agy_bundle_test_{}", std::process::id()));
        let src_cfg = root.join("src_cfg");
        let dst_cfg = root.join("dst_cfg");
        let bundle_path = root.join("bundle.json");
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&src_cfg).unwrap();
        fs::create_dir_all(&dst_cfg).unwrap();

        fs::write(
            src_cfg.join("agy_appearance.json"),
            r#"{"themeMode":"dark","blur":16,"accentRgb":"120, 80, 240"}"#,
        )
        .unwrap();
        fs::write(
            src_cfg.join("agy_extras_settings.json"),
            r#"{"showPlayer":false,"sfxEnabled":true,"onboardingDismissed":true,"onboardingAcceptedV2":true,"onboardingDismissedProfiles":["p1"]}"#,
        )
        .unwrap();
        fs::write(
            src_cfg.join("agy_modules_state.json"),
            r#"{"wallpaper":true,"media":false,"context":true,"i18n":true,"accounts":true}"#,
        )
        .unwrap();

        export_settings_bundle_in_dir(&src_cfg, &bundle_path).unwrap();
        let exported: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&bundle_path).unwrap()).unwrap();
        assert_eq!(exported["schema"], "ave-maria-agy-settings-v1");
        assert_eq!(exported["appearance"]["blur"], 16);
        assert_eq!(exported["appearance"]["accentRgb"], "120, 80, 240");
        assert_eq!(exported["extras"]["showPlayer"], false);
        assert!(exported["extras"].get("onboardingDismissed").is_none());
        assert!(exported["extras"].get("onboardingAcceptedV2").is_none());
        assert!(exported["extras"].get("onboardingDismissedProfiles").is_none());

        fs::write(
            dst_cfg.join("agy_appearance.json"),
            r#"{"themeMode":"light","devModeEnabled":true}"#,
        )
        .unwrap();
        fs::write(
            dst_cfg.join("agy_extras_settings.json"),
            r#"{"showPlayer":true,"onboardingDismissed":true,"onboardingAcceptedV2":true,"onboardingDismissedProfiles":["dst"]}"#,
        )
        .unwrap();

        import_settings_bundle_in_dir(&dst_cfg, &bundle_path).unwrap();
        let dst_app: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(dst_cfg.join("agy_appearance.json")).unwrap()).unwrap();
        let dst_ex: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(dst_cfg.join("agy_extras_settings.json")).unwrap()).unwrap();
        let dst_mod: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(dst_cfg.join("agy_modules_state.json")).unwrap()).unwrap();

        assert_eq!(dst_app["themeMode"], "dark");
        assert_eq!(dst_app["devModeEnabled"], true);
        assert_eq!(dst_ex["showPlayer"], false);
        assert_eq!(dst_ex["onboardingDismissed"], true);
        assert_eq!(dst_ex["onboardingAcceptedV2"], true);
        assert_eq!(dst_ex["onboardingDismissedProfiles"][0], "dst");
        assert_eq!(dst_mod["media"], false);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn export_and_import_theme_bundle_excludes_private_keys_and_sanitizes() {
        let root = std::env::temp_dir().join(format!("agy_theme_test_{}", std::process::id()));
        let src_cfg = root.join("src_cfg");
        let dst_cfg = root.join("dst_cfg");
        let theme_path = root.join("look.agy-theme.json");
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&src_cfg).unwrap();
        fs::create_dir_all(&dst_cfg).unwrap();

        fs::write(
            src_cfg.join("agy_appearance.json"),
            r#"{"themeMode":"light","bgMode":"shader","shaderPresetId":"aurora-mesh","shaderSpeed":1.6,"panelBlurPx":14,"privacyMode":true,"globalShortcutsEnabled":true,"devModeEnabled":true,"primaryAccountId":"acc_1","currentId":"secret_wp","hiddenIds":["wp1"]}"#,
        )
        .unwrap();
        export_theme_bundle_in_dir(&src_cfg, &theme_path).unwrap();
        let exported: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&theme_path).unwrap()).unwrap();
        assert_eq!(exported["schema"], "ave-maria-agy-theme-v1");
        assert_eq!(exported["appearance"]["bgMode"], "shader");
        assert_eq!(exported["appearance"]["shaderPresetId"], "aurora-mesh");
        assert!(exported["appearance"].get("privacyMode").is_none());
        assert!(exported["appearance"].get("globalShortcutsEnabled").is_none());
        assert!(exported["appearance"].get("devModeEnabled").is_none());
        assert!(exported["appearance"].get("primaryAccountId").is_none());
        assert!(exported["appearance"].get("currentId").is_none());
        assert!(exported["appearance"].get("hiddenIds").is_none());
        assert!(exported.get("extras").is_none());

        fs::write(
            dst_cfg.join("agy_appearance.json"),
            r#"{"themeMode":"dark","privacyMode":true,"devModeEnabled":true,"globalShortcutsEnabled":true,"currentId":"keep_wp"}"#,
        )
        .unwrap();
        fs::write(
            dst_cfg.join("agy_extras_settings.json"),
            r#"{"sfxEnabled":true}"#,
        )
        .unwrap();

        import_settings_bundle_in_dir(&dst_cfg, &theme_path).unwrap();
        let dst_app: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(dst_cfg.join("agy_appearance.json")).unwrap()).unwrap();
        assert_eq!(dst_app["themeMode"], "light");
        assert_eq!(dst_app["bgMode"], "shader");
        assert_eq!(dst_app["privacyMode"], true);
        assert_eq!(dst_app["devModeEnabled"], true);
        assert_eq!(dst_app["globalShortcutsEnabled"], true);
        assert_eq!(dst_app["currentId"], "keep_wp");

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn collect_ai_dev_report_writes_markdown_with_configs() {
        let root = std::env::temp_dir().join(format!("agy_report_test_{}", std::process::id()));
        let cfg_dir = root.join("cfg");
        let dumps_dir = root.join("dumps");
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&cfg_dir).unwrap();
        fs::create_dir_all(&dumps_dir).unwrap();

        fs::write(
            cfg_dir.join("agy_appearance.json"),
            r#"{"accentRgb":"120, 80, 240","adaptiveAccent":true}"#,
        )
        .unwrap();
        fs::write(
            dumps_dir.join("dom_dump_2026-11-29_01-00-00.txt"),
            "SAMPLE_RAW_DOM_TREE_MARKER",
        )
        .unwrap();

        let logs = vec!["[12:00] Patcher test log line".to_string()];
        let out = collect_ai_dev_report_in_dirs(&cfg_dir, &dumps_dir, "/nonexistent/antigravity", &logs).unwrap();
        let md = fs::read_to_string(&out).unwrap();
        assert!(md.contains("# Ave Maria Patcher — AI Dev Diagnostic Report"));
        assert!(md.contains("120, 80, 240"));
        assert!(md.contains("[12:00] Patcher test log line"));
        assert!(md.contains("SAMPLE_RAW_DOM_TREE_MARKER"));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn semver_comparison_handles_v_prefix_and_prerelease() {
        assert!(is_newer_semver("v2.36.0", "2.35.0"));
        assert!(is_newer_semver("2.36.1", "2.36.0"));
        assert!(!is_newer_semver("v2.35.0", "2.35.0"));
        assert!(!is_newer_semver("v2.34.9", "2.35.0"));
        assert!(!is_newer_semver("invalid", "2.35.0"));
    }

    #[test]
    fn sanitize_release_url_blocks_non_repo_or_insecure_urls() {
        assert_eq!(
            sanitize_release_url(Some("https://github.com/loklp42/ave-maria-antigravity-patcher/releases/tag/v2.2.0")),
            "https://github.com/loklp42/ave-maria-antigravity-patcher/releases/tag/v2.2.0"
        );
        assert_eq!(
            sanitize_release_url(Some("https://evil.example/payload.exe")),
            GITHUB_RELEASES_PAGE_URL
        );
        assert_eq!(
            sanitize_release_url(Some("http://github.com/loklp42/ave-maria-antigravity-patcher/releases")),
            GITHUB_RELEASES_PAGE_URL
        );
        assert_eq!(
            sanitize_release_url(Some("https://github.com/loklp42/ave-maria-antigravity-patcher/releases/tag/v1.0.0/../../other")),
            GITHUB_RELEASES_PAGE_URL
        );
        assert_eq!(
            sanitize_release_url(Some("https://github.com/loklp42/ave-maria-antigravity-patcher/releases/tag/v1.0.0?evil=1")),
            GITHUB_RELEASES_PAGE_URL
        );
        assert_eq!(
            sanitize_release_url(Some("https://github.com/loklp42/ave-maria-antigravity-patcher-evil/releases/tag/v1.0.0")),
            GITHUB_RELEASES_PAGE_URL
        );
        assert!(!is_valid_release_url("https://github.com/loklp42/ave-maria-antigravity-patcher/releases/tag/"));
        assert!(is_valid_release_url("https://github.com/loklp42/ave-maria-antigravity-patcher/releases"));
        assert!(is_valid_asset_download_url("https://github.com/loklp42/ave-maria-antigravity-patcher/releases/download/v2.2.0/AntigravityPatcher-windows-x64.zip"));
        assert!(!is_valid_asset_download_url("https://evil.example/releases/download/v2.2.0/AntigravityPatcher-windows-x64.zip"));
        assert!(!is_valid_asset_download_url("https://github.com/loklp42/ave-maria-antigravity-patcher/releases/download/v2.2.0/../evil.zip"));
    }

    #[test]
    fn parse_github_release_json_handles_valid_and_offline_payloads() {
        let asset_name = expected_platform_asset_name();
        let asset_url = format!("https://github.com/loklp42/ave-maria-antigravity-patcher/releases/download/v2.99.0/{asset_name}");
        let payload = format!(
            r#"{{"tag_name":"v2.99.0","html_url":"https://github.com/loklp42/ave-maria-antigravity-patcher/releases/tag/v2.99.0","body":"Notes","assets":[{{"name":"{asset_name}","browser_download_url":"{asset_url}"}}]}}"#
        );
        let ok_res = parse_github_latest_release_json(&payload, "2.2.0");
        assert!(ok_res.has_update);
        assert_eq!(ok_res.status, "update_available");
        assert_eq!(ok_res.latest_version.as_deref(), Some("2.99.0"));
        assert_eq!(ok_res.download_url.as_deref(), Some(asset_url.as_str()));

        let bad_res = parse_github_latest_release_json("{not json", "2.2.0");
        assert!(!bad_res.has_update);
        assert_eq!(bad_res.status, "offline");
    }

    #[test]
    fn dry_run_uses_live_stock_asar_when_orig_is_corrupt_and_refuses_poisoned_live() {
        let cust_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("..")
            .join("customization");
        if !cust_dir.join(PATCH_MANIFEST_FILENAME).is_file() {
            return;
        }
        let manifest = load_patch_manifest(&cust_dir).unwrap();
        let hooks = load_host_hooks(&cust_dir, Some(&manifest)).unwrap();
        let mut stock_entries = BTreeMap::new();
        for f in &hooks.files {
            let base = f.target.strip_prefix("dist/").unwrap_or(&f.target);
            let data = fs::read(cust_dir.join("original_system").join(base)).unwrap();
            stock_entries.insert(
                f.target.clone(),
                AsarEntry::Packed {
                    data,
                    executable: false,
                },
            );
        }

        let dir = make_test_dir("dry_run_backup_eval");
        let res_dir = dir.join("resources");
        fs::create_dir_all(&res_dir).unwrap();
        let asar_path = res_dir.join("app.asar");
        let orig_path = res_dir.join("app.asar.orig");

        asar::write_asar(&asar_path, &stock_entries).unwrap();
        fs::write(&orig_path, b"corrupt_orig_bytes").unwrap();
        let diag_ok = dry_run(&dir.to_string_lossy());
        assert!(diag_ok.dry_run_passed, "dry_run must validate live stock app.asar when .orig is corrupt: {:?}", diag_ok.errors);

        let mut patched_entries = stock_entries;
        patched_entries.insert(
            "dist/agy/core/bootstrap.js".to_string(),
            AsarEntry::Packed {
                data: b"// patched marker".to_vec(),
                executable: false,
            },
        );
        asar::write_asar(&asar_path, &patched_entries).unwrap();
        let diag_poisoned = dry_run(&dir.to_string_lossy());
        assert!(!diag_poisoned.dry_run_passed, "dry_run must fail when live is patched and .orig is corrupt");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn target_antigravity_version_is_separated_from_patcher_version() {
        let cust_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("..")
            .join("customization");
        if cust_dir.join(PATCH_MANIFEST_FILENAME).is_file() {
            let resolved = resolve_target_antigravity_version(Some(&cust_dir));
            assert!(!resolved.is_empty());
            assert_eq!(resolved, DEFAULT_TARGET_ANTIGRAVITY_VERSION);
        }
        assert_eq!(resolve_target_antigravity_version(None), DEFAULT_TARGET_ANTIGRAVITY_VERSION);

        let manifest = build_manifest_json("C:\\Antigravity", &ModuleOptions::default(), "orig", "target", "2.38.x");
        assert_eq!(manifest.get("version").and_then(|v| v.as_str()), Some(env!("CARGO_PKG_VERSION")));
        assert_eq!(manifest.get("target_antigravity_version").and_then(|v| v.as_str()), Some("2.38.x"));
    }

    #[test]
    fn video_proxy_cache_name_is_deterministic_and_filter_aware() {
        let p = Path::new("C:\\Wallpapers\\Test.MP4");
        let n1 = compute_video_proxy_cache_name(p, 1024 * 1024, 1_700_000_000, 1920, 1080, 1.5, 1.15);
        let n2 = compute_video_proxy_cache_name(p, 1024 * 1024, 1_700_000_000, 1920, 1080, 1.5, 1.15);
        let n3 = compute_video_proxy_cache_name(p, 1024 * 1024, 1_700_000_000, 1920, 1080, 1.0, 1.0);
        assert_eq!(n1, n2);
        assert_ne!(n1, n3);
        assert_eq!(n1.len(), 27); // "v3_" + 20 hex chars + ".mp4"
        assert!(n1.starts_with("v3_") && n1.ends_with(".mp4"));
        assert_eq!(resolve_video_proxy_profile(1920, 1080).0, "4.1");
        assert_eq!(resolve_video_proxy_profile(2560, 1440).0, "5.0");
        assert_eq!(resolve_video_proxy_profile(3840, 2160).0, "5.1");
    }
}
