//! Native binary bypass patching (`ineligible` -> `inexigible`, `https_proxy` -> `AG_LS_PROXY`),
//! companion Antigravity product discovery, file-settle detection for Auto-Patch,
//! and conflict detection/cleanup for legacy external AGUnlocker installations.

use crate::asar;
use crate::system;
use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, UNIX_EPOCH};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

pub const FIELD_FROM: &[u8; 10] = b"ineligible";
pub const FIELD_TO: &[u8; 10] = b"inexigible";
pub const PROXY_VAR_FROM: &[u8; 11] = b"https_proxy";
pub const PROXY_VAR_TO: &[u8; 11] = b"AG_LS_PROXY";

const HOSTS_MARKER_BEGIN: &str = "# AG_UNLOCKER_HOSTS_BEGIN";
const HOSTS_MARKER_END: &str = "# AG_UNLOCKER_HOSTS_END";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BinaryInspect {
    pub exists: bool,
    pub state: String, // "patched" | "original" | "partial" | "signature_missing" | "missing"
    pub eligibility_patched: bool,
    pub proxy_var_patched: bool,
    pub eligibility_orig_hits: usize,
    pub eligibility_patched_hits: usize,
    pub proxy_orig_hits: usize,
    pub proxy_patched_hits: usize,
    pub sha256: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum BinaryPatchOutcome {
    Repatched { field_count: usize, proxy_count: usize },
    AlreadyPatched,
    SignatureMissing,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BinaryRevertOutcome {
    pub reverted_fields: usize,
    pub reverted_proxy: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IntegrationProduct {
    pub id: String,
    pub label: String,
    pub path: String,
    pub binary_path: String,
    pub is_primary: bool,
    pub installed: bool,
    pub asar_supported: bool,
    pub asar_patched: bool,
    pub binary_state: String,
    pub note: String,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ExternalUnlockerConflict {
    pub found: bool,
    pub details: Vec<String>,
    pub proxy_url: String,
}

fn contains_or_count_chunked(path: &Path, needle: &[u8]) -> Result<usize, String> {
    let mut file =
        File::open(path).map_err(|e| format!("Не удалось открыть {}: {e}", path.display()))?;
    let overlap = needle.len().saturating_sub(1);
    let mut buf = vec![0u8; 512 * 1024 + overlap];
    let mut carry = 0usize;
    let mut total = 0usize;

    loop {
        let n = file
            .read(&mut buf[carry..])
            .map_err(|e| format!("Ошибка чтения {}: {e}", path.display()))?;
        if n == 0 {
            break;
        }
        let end = carry + n;
        if end >= needle.len() {
            let mut i = 0usize;
            while i + needle.len() <= end {
                if &buf[i..i + needle.len()] == needle {
                    total += 1;
                    i += needle.len();
                } else {
                    i += 1;
                }
            }
            if overlap > 0 {
                let keep_start = end - overlap;
                buf.copy_within(keep_start..end, 0);
                carry = overlap;
            } else {
                carry = 0;
            }
        } else {
            carry = end;
        }
    }
    Ok(total)
}

pub fn replace_all_bytes(data: &mut [u8], from: &[u8], to: &[u8]) -> usize {
    debug_assert_eq!(from.len(), to.len());
    if from.is_empty() || data.len() < from.len() {
        return 0;
    }
    let mut count = 0usize;
    let mut i = 0usize;
    while i + from.len() <= data.len() {
        if &data[i..i + from.len()] == from {
            data[i..i + to.len()].copy_from_slice(to);
            count += 1;
            i += from.len();
        } else {
            i += 1;
        }
    }
    count
}

fn current_unix_mode_or_exec(path: &Path) -> u32 {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if let Ok(meta) = fs::metadata(path) {
            return meta.permissions().mode() | 0o755;
        }
        0o755
    }
    #[cfg(not(unix))]
    {
        let _ = path;
        0o755
    }
}

fn write_binary_preserving_mode(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let mode = current_unix_mode_or_exec(path);
    asar::atomic_write_bytes_with_mode(path, bytes, mode)?;
    #[cfg(target_os = "macos")]
    {
        let _ = Command::new("codesign")
            .args(["--force", "--sign", "-", "--timestamp=none"])
            .arg(path)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
    Ok(())
}

pub fn inspect_binary(path: &Path) -> BinaryInspect {
    if !path.is_file() {
        return BinaryInspect {
            exists: false,
            state: "missing".to_string(),
            eligibility_patched: false,
            proxy_var_patched: false,
            eligibility_orig_hits: 0,
            eligibility_patched_hits: 0,
            proxy_orig_hits: 0,
            proxy_patched_hits: 0,
            sha256: String::new(),
        };
    }

    let eligibility_orig_hits = contains_or_count_chunked(path, FIELD_FROM).unwrap_or(0);
    let eligibility_patched_hits = contains_or_count_chunked(path, FIELD_TO).unwrap_or(0);
    let proxy_orig_hits = contains_or_count_chunked(path, PROXY_VAR_FROM).unwrap_or(0);
    let proxy_patched_hits = contains_or_count_chunked(path, PROXY_VAR_TO).unwrap_or(0);
    let sha256 = asar::sha256_file(path).unwrap_or_default();

    let eligibility_patched = eligibility_orig_hits == 0 && eligibility_patched_hits > 0;
    let proxy_var_patched = proxy_orig_hits == 0 && proxy_patched_hits > 0;

    let state = if eligibility_orig_hits == 0 && eligibility_patched_hits == 0 {
        "signature_missing"
    } else if eligibility_patched && (proxy_var_patched || (proxy_orig_hits == 0 && proxy_patched_hits == 0)) {
        "patched"
    } else if eligibility_patched_hits > 0 || proxy_patched_hits > 0 {
        "partial"
    } else {
        "original"
    };

    BinaryInspect {
        exists: true,
        state: state.to_string(),
        eligibility_patched,
        proxy_var_patched,
        eligibility_orig_hits,
        eligibility_patched_hits,
        proxy_orig_hits,
        proxy_patched_hits,
        sha256,
    }
}

pub fn patch_binary(
    path: &Path,
    patch_eligibility: bool,
    patch_proxy_var: bool,
) -> Result<BinaryPatchOutcome, String> {
    if !path.is_file() {
        return Err(format!("Бинарный файл не найден: {}", path.display()));
    }
    let mut data = fs::read(path)
        .map_err(|e| format!("Не удалось прочитать {}: {e}", path.display()))?;

    let orig_field_hits = replace_all_bytes(&mut data, FIELD_FROM, if patch_eligibility { FIELD_TO } else { FIELD_FROM });
    let already_field_hits = contains_subslice(&data, FIELD_TO);

    if patch_eligibility && orig_field_hits == 0 && already_field_hits == 0 {
        return Ok(BinaryPatchOutcome::SignatureMissing);
    }

    let field_count = if patch_eligibility { orig_field_hits } else { 0 };
    let proxy_count = if patch_proxy_var {
        replace_all_bytes(&mut data, PROXY_VAR_FROM, PROXY_VAR_TO)
    } else {
        0
    };

    if field_count == 0 && proxy_count == 0 {
        return Ok(BinaryPatchOutcome::AlreadyPatched);
    }

    if !system::wait_for_file_unlock(path, 5) {
        return Err(format!("Файл {} заблокирован другим процессом.", path.display()));
    }

    write_binary_preserving_mode(path, &data)?;
    Ok(BinaryPatchOutcome::Repatched {
        field_count,
        proxy_count,
    })
}

pub fn unpatch_binary(path: &Path) -> Result<BinaryRevertOutcome, String> {
    if !path.is_file() {
        return Ok(BinaryRevertOutcome {
            reverted_fields: 0,
            reverted_proxy: 0,
        });
    }
    let mut data = fs::read(path)
        .map_err(|e| format!("Не удалось прочитать {}: {e}", path.display()))?;
    let reverted_fields = replace_all_bytes(&mut data, FIELD_TO, FIELD_FROM);
    let reverted_proxy = replace_all_bytes(&mut data, PROXY_VAR_TO, PROXY_VAR_FROM);
    if reverted_fields == 0 && reverted_proxy == 0 {
        return Ok(BinaryRevertOutcome {
            reverted_fields: 0,
            reverted_proxy: 0,
        });
    }
    if !system::wait_for_file_unlock(path, 5) {
        return Err(format!("Файл {} заблокирован другим процессом.", path.display()));
    }
    write_binary_preserving_mode(path, &data)?;
    Ok(BinaryRevertOutcome {
        reverted_fields,
        reverted_proxy,
    })
}

fn contains_subslice(hay: &[u8], needle: &[u8]) -> usize {
    if needle.is_empty() || hay.len() < needle.len() {
        return 0;
    }
    let mut count = 0usize;
    let mut i = 0usize;
    while i + needle.len() <= hay.len() {
        if &hay[i..i + needle.len()] == needle {
            count += 1;
            i += needle.len();
        } else {
            i += 1;
        }
    }
    count
}

pub fn primary_binary_targets(ag_dir: &Path) -> Vec<PathBuf> {
    #[cfg(target_os = "macos")]
    let resources = ag_dir.join("Contents").join("Resources");
    #[cfg(not(target_os = "macos"))]
    let resources = ag_dir.join("resources");

    let mut targets = Vec::new();
    let res_bin = resources.join("bin");
    let ext_bin = resources
        .join("app")
        .join("extensions")
        .join("antigravity")
        .join("bin");

    for fixed in [
        res_bin.join("language_server.exe"),
        res_bin.join("language_server"),
        ext_bin.join("language_server_windows_x64.exe"),
        ext_bin.join("language_server.exe"),
        ag_dir.join("agy.exe"),
        ag_dir.join("agy"),
    ] {
        if fixed.is_file() && !targets.contains(&fixed) {
            targets.push(fixed);
        }
    }

    for dir in [&res_bin, &ext_bin] {
        if let Ok(entries) = fs::read_dir(dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                let name = p
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("")
                    .to_ascii_lowercase();
                if name.starts_with("language_server")
                    && !name.ends_with(".orig")
                    && !name.ends_with(".tmp")
                    && !name.ends_with(".bak")
                    && p.is_file()
                    && !targets.contains(&p)
                {
                    targets.push(p);
                }
            }
        }
    }

    targets
}

fn user_home_dir() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        std::env::var_os("USERPROFILE").map(PathBuf::from)
    }
    #[cfg(not(windows))]
    {
        system::unix_user_home()
    }
}

fn vscode_extension_present() -> bool {
    let Some(home) = user_home_dir() else {
        return false;
    };
    [".vscode", ".vscode-insiders", ".vscode-oss", ".cursor", ".windsurf"]
        .iter()
        .any(|dir| {
            fs::read_dir(home.join(dir).join("extensions"))
                .ok()
                .map(|entries| {
                    entries.flatten().any(|e| {
                        e.file_name()
                            .to_string_lossy()
                            .to_ascii_lowercase()
                            .starts_with("google.google-antigravity-")
                    })
                })
                .unwrap_or(false)
        })
}

fn candidate_companion_roots() -> Vec<(String, String, PathBuf)> {
    let mut out = Vec::new();
    #[cfg(windows)]
    {
        let local_app = std::env::var("LOCALAPPDATA").unwrap_or_default();
        let prog_files = std::env::var("PROGRAMFILES").unwrap_or_default();
        for base in [&local_app, &prog_files] {
            if base.is_empty() {
                continue;
            }
            for sub in ["Programs\\Antigravity IDE", "Antigravity IDE"] {
                let p = PathBuf::from(base).join(sub);
                if p.is_dir() {
                    out.push(("ide".into(), "Antigravity IDE".into(), p));
                }
            }
        }
        if !local_app.is_empty() {
            let cli = PathBuf::from(&local_app).join("agy");
            if cli.join("agy.exe").is_file() {
                out.push(("cli".into(), "Antigravity CLI (agy)".into(), cli));
            }
        }
    }
    #[cfg(not(windows))]
    {
        for p in ["/opt/Antigravity IDE", "/usr/share/antigravity-ide"] {
            let pb = PathBuf::from(p);
            if pb.is_dir() {
                out.push(("ide".into(), "Antigravity IDE".into(), pb));
            }
        }
    }
    if let Some(home) = user_home_dir() {
        let gbin = home.join(".gemini").join("bin");
        if gbin.join("agy.exe").is_file() || gbin.join("agy").is_file() {
            let has_vsc = vscode_extension_present();
            let label = if has_vsc {
                "VS Code (Google Antigravity)"
            } else {
                "Antigravity CLI (~/.gemini/bin)"
            };
            out.push((
                if has_vsc { "vscode".into() } else { "cli".into() },
                label.into(),
                gbin,
            ));
        }
    }
    out
}

pub fn discover_integration_products(
    primary_ag_dir: &str,
    asar_patched: bool,
) -> Vec<IntegrationProduct> {
    let mut products = Vec::new();
    let trimmed = primary_ag_dir.trim();
    let primary_path = if !trimmed.is_empty() {
        PathBuf::from(trimmed)
    } else {
        PathBuf::from(system::find_antigravity_dir())
    };
    let primary_targets = if !primary_path.as_os_str().is_empty() {
        primary_binary_targets(&primary_path)
    } else {
        Vec::new()
    };
    let primary_bin = primary_targets.first().cloned().unwrap_or_default();
    let primary_bin_insp = inspect_binary(&primary_bin);
    let desktop_installed = !primary_path.as_os_str().is_empty() && primary_path.join("resources").is_dir();

    products.push(IntegrationProduct {
        id: "desktop".to_string(),
        label: "Antigravity 2.0 (Desktop)".to_string(),
        path: primary_path.to_string_lossy().to_string(),
        binary_path: primary_bin.to_string_lossy().to_string(),
        is_primary: true,
        installed: desktop_installed,
        asar_supported: true,
        asar_patched,
        binary_state: primary_bin_insp.state,
        note: if !desktop_installed {
            "not_found".to_string()
        } else {
            "full_bridge".to_string()
        },
    });

    let mut seen_bins = std::collections::HashSet::new();
    if !primary_bin.as_os_str().is_empty() {
        seen_bins.insert(primary_bin.to_string_lossy().to_ascii_lowercase());
    }

    for (id, label, root) in candidate_companion_roots() {
        let bins = primary_binary_targets(&root);
        let Some(first_bin) = bins.into_iter().next() else {
            continue;
        };
        let key = first_bin.to_string_lossy().to_ascii_lowercase();
        if !seen_bins.insert(key) {
            continue;
        }
        let insp = inspect_binary(&first_bin);
        products.push(IntegrationProduct {
            id,
            label,
            path: root.to_string_lossy().to_string(),
            binary_path: first_bin.to_string_lossy().to_string(),
            is_primary: false,
            installed: true,
            asar_supported: false,
            asar_patched: false,
            binary_state: insp.state,
            note: "binary_only".to_string(),
        });
    }

    products
}

fn file_stamp(path: &Path) -> Option<(u64, u128)> {
    let meta = fs::metadata(path).ok()?;
    let mtime = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    Some((meta.len(), mtime))
}

pub fn is_updater_pending(ag_dir: &Path) -> bool {
    #[cfg(windows)]
    {
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            for folder in ["antigravity-updater", "Antigravity-updater"] {
                let pending = PathBuf::from(&local).join(folder).join("pending");
                if pending.is_dir() {
                    if let Ok(mut rd) = fs::read_dir(&pending) {
                        if rd.next().is_some() {
                            return true;
                        }
                    }
                }
            }
        }
    }
    let res = ag_dir.join("resources");
    if let Ok(entries) = fs::read_dir(&res) {
        for e in entries.flatten() {
            let name = e.file_name().to_string_lossy().to_ascii_lowercase();
            if name.ends_with(".new") || name.ends_with(".tmp") || name.contains("update-pending") {
                return true;
            }
        }
    }
    false
}

/// Settle rule (from reference watchdog): verifies tracked files have identical `(len, mtime)`
/// across two snapshots separated by `settle_delay` and no pending updater activity exists.
pub fn check_files_settled(ag_dir: &Path, files: &[PathBuf], settle_delay: Duration) -> bool {
    if files.is_empty() || is_updater_pending(ag_dir) {
        return false;
    }
    let before: Vec<Option<(u64, u128)>> = files.iter().map(|p| file_stamp(p)).collect();
    if before.iter().any(Option::is_none) {
        return false;
    }
    if !settle_delay.is_zero() {
        thread::sleep(settle_delay);
    }
    if is_updater_pending(ag_dir) {
        return false;
    }
    let after: Vec<Option<(u64, u128)>> = files.iter().map(|p| file_stamp(p)).collect();
    before == after
}

#[cfg(windows)]
fn hosts_file_path() -> PathBuf {
    let sys_root = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".to_string());
    PathBuf::from(sys_root)
        .join("System32")
        .join("drivers")
        .join("etc")
        .join("hosts")
}

#[cfg(not(windows))]
fn hosts_file_path() -> PathBuf {
    PathBuf::from("/etc/hosts")
}

pub fn strip_unlocker_hosts_block(content: &str) -> (String, bool) {
    let mut out = Vec::new();
    let mut inside = false;
    let mut changed = false;
    for line in content.lines() {
        let trimmed = line.trim();
        if trimmed == HOSTS_MARKER_BEGIN {
            inside = true;
            changed = true;
            continue;
        }
        if trimmed == HOSTS_MARKER_END {
            inside = false;
            changed = true;
            continue;
        }
        if inside {
            changed = true;
            continue;
        }
        let clean = trimmed.split('#').next().unwrap_or("").trim().to_ascii_lowercase();
        let is_unmarked_gate_loopback = (clean.starts_with("127.")
            || clean.starts_with("0.0.0.0")
            || clean.starts_with("::1"))
            && clean.contains("cloudcode-pa.googleapis.com");
        if is_unmarked_gate_loopback {
            changed = true;
            continue;
        }
        out.push(line);
    }
    let mut joined = out.join("\n");
    if content.ends_with('\n') && !joined.ends_with('\n') && !joined.is_empty() {
        joined.push('\n');
    }
    (joined, changed)
}

pub fn detect_external_unlocker_fast() -> ExternalUnlockerConflict {
    detect_external_unlocker_inner(false)
}

pub fn detect_external_unlocker() -> ExternalUnlockerConflict {
    detect_external_unlocker_inner(true)
}

fn detect_external_unlocker_inner(include_nrpt_shell: bool) -> ExternalUnlockerConflict {
    let mut details = Vec::new();
    let mut proxy_url = String::new();

    if let Ok(val) = std::env::var("AG_LS_PROXY") {
        let t = val.trim();
        if !t.is_empty() {
            proxy_url = t.to_string();
            details.push("env:AG_LS_PROXY".to_string());
        }
    }

    #[cfg(windows)]
    {
        use winreg::enums::HKEY_CURRENT_USER;
        use winreg::RegKey;

        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        if let Ok(env_key) = hkcu.open_subkey("Environment") {
            if let Ok(val) = env_key.get_value::<String, _>("AG_LS_PROXY") {
                let t = val.trim();
                if !t.is_empty() {
                    if proxy_url.is_empty() {
                        proxy_url = t.to_string();
                    }
                    details.push("hkcu:AG_LS_PROXY".to_string());
                }
            }
        }

        let prog_data = std::env::var("PROGRAMDATA").unwrap_or_else(|_| r"C:\ProgramData".to_string());
        let port_file = PathBuf::from(&prog_data).join("AGUnlocker").join("proxy_port");
        if port_file.is_file() {
            if let Ok(port_raw) = fs::read_to_string(&port_file) {
                let p = port_raw.trim();
                if !p.is_empty() {
                    if proxy_url.is_empty() {
                        proxy_url = format!("http://127.0.0.1:{p}");
                    }
                    details.push(format!("port_file:{p}"));
                }
            }
        }

        if include_nrpt_shell {
            if let Ok(out) = Command::new("powershell.exe")
                .args([
                    "-NoProfile",
                    "-NonInteractive",
                    "-Command",
                    "if (Get-DnsClientNrptRule -ErrorAction SilentlyContinue | Where-Object { $_.Namespace -match 'cloudcode-pa\\.googleapis\\.com' }) { 'nrpt' }",
                ])
                .creation_flags(CREATE_NO_WINDOW)
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .output()
            {
                if String::from_utf8_lossy(&out.stdout).contains("nrpt") {
                    details.push("windows_nrpt".to_string());
                }
            }
        }
    }
    #[cfg(not(windows))]
    let _ = include_nrpt_shell;

    if let Ok(hosts_txt) = fs::read_to_string(hosts_file_path()) {
        let has_marker = hosts_txt.contains(HOSTS_MARKER_BEGIN);
        let has_gate_pin = hosts_txt.lines().any(|line| {
            let clean = line.split('#').next().unwrap_or("").trim().to_ascii_lowercase();
            clean.contains("cloudcode-pa.googleapis.com")
                && (clean.starts_with("127.") || clean.starts_with("0.0.0.0") || clean.starts_with("::1"))
        });
        if has_marker || has_gate_pin {
            details.push("hosts_pin".to_string());
        }
    }

    ExternalUnlockerConflict {
        found: !details.is_empty(),
        details,
        proxy_url,
    }
}

pub fn cleanup_external_unlocker() -> Result<Vec<String>, String> {
    let mut actions = Vec::new();

    #[cfg(windows)]
    {
        use winreg::enums::{HKEY_CURRENT_USER, KEY_SET_VALUE};
        use winreg::RegKey;

        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        if let Ok(env_key) = hkcu.open_subkey_with_flags("Environment", KEY_SET_VALUE) {
            if env_key.delete_value("AG_LS_PROXY").is_ok() {
                actions.push("removed_hkcu_ag_ls_proxy".to_string());
            }
        }

        let ps_cleanup = concat!(
            "$ErrorActionPreference='SilentlyContinue'; ",
            "foreach ($tn in @('AI Unlocker DNS','AI Unlocker Watchdog','AGUnlocker')) { ",
            "  $t = Get-ScheduledTask -TaskName $tn; ",
            "  if ($t) { $t | Stop-ScheduledTask; $t | Unregister-ScheduledTask -Confirm:$false; 'task:' + $tn } ",
            "}; ",
            "$nrpt = Get-DnsClientNrptRule | Where-Object { $_.Comment -match 'AG.?Unlocker|AI Unlocker' -or ($_.Namespace -contains '.cloudcode-pa.googleapis.com') }; ",
            "if ($nrpt) { $nrpt | Remove-DnsClientNrptRule -Force; 'nrpt_cleared' }; ",
            "Stop-Process -Name 'ag_unlocker','ag_dns' -Force"
        );
        if let Ok(out) = Command::new("powershell.exe")
            .args(["-NoProfile", "-NonInteractive", "-Command", ps_cleanup])
            .creation_flags(CREATE_NO_WINDOW)
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .output()
        {
            for line in String::from_utf8_lossy(&out.stdout).lines() {
                let s = line.trim();
                if !s.is_empty() {
                    actions.push(s.to_string());
                }
            }
        }

        let prog_data = std::env::var("PROGRAMDATA").unwrap_or_else(|_| r"C:\ProgramData".to_string());
        let port_file = PathBuf::from(prog_data).join("AGUnlocker").join("proxy_port");
        if port_file.is_file() && fs::remove_file(&port_file).is_ok() {
            actions.push("removed_port_file".to_string());
        }
    }

    #[cfg(not(windows))]
    {
        if let Some(home) = user_home_dir() {
            let env_d = home.join(".config").join("environment.d").join("ag-unlocker.conf");
            if env_d.is_file() && fs::remove_file(&env_d).is_ok() {
                actions.push("removed_environment_d".to_string());
            }
        }
    }

    let hosts = hosts_file_path();
    if let Ok(raw_hosts) = fs::read_to_string(&hosts) {
        let (cleaned, changed) = strip_unlocker_hosts_block(&raw_hosts);
        if changed && fs::write(&hosts, cleaned).is_ok() {
            actions.push("hosts_pin_cleared".to_string());
        }
    }

    Ok(actions)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp_file(name: &str) -> PathBuf {
        let nanos = std::time::SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        std::env::temp_dir().join(format!("agy_binpatch_{name}_{}_{nanos}.bin", std::process::id()))
    }

    #[test]
    fn binary_patch_roundtrip_and_keeps_uppercase_https_proxy() {
        let path = tmp_file("roundtrip");
        let original = b"hdr ineligible mid ineligible_tiers env HTTPS_PROXY https_proxy https_proxy tail".to_vec();
        fs::write(&path, &original).unwrap();

        let insp0 = inspect_binary(&path);
        assert_eq!(insp0.state, "original");
        assert!(!insp0.eligibility_patched);
        assert!(!insp0.proxy_var_patched);

        let res = patch_binary(&path, true, true).unwrap();
        assert_eq!(
            res,
            BinaryPatchOutcome::Repatched {
                field_count: 2,
                proxy_count: 2
            }
        );

        let patched_bytes = fs::read(&path).unwrap();
        assert_eq!(patched_bytes.len(), original.len(), "Same-length binary edits must preserve size");
        assert!(patched_bytes.windows(11).any(|w| w == b"HTTPS_PROXY"), "Uppercase HTTPS_PROXY must remain untouched");
        assert!(!patched_bytes.windows(10).any(|w| w == b"ineligible"));
        assert!(!patched_bytes.windows(11).any(|w| w == b"https_proxy"));
        assert_eq!(inspect_binary(&path).state, "patched");

        assert_eq!(patch_binary(&path, true, true).unwrap(), BinaryPatchOutcome::AlreadyPatched);

        let rev = unpatch_binary(&path).unwrap();
        assert_eq!(rev.reverted_fields, 2);
        assert_eq!(rev.reverted_proxy, 2);
        assert_eq!(fs::read(&path).unwrap(), original, "Unpatch must be byte-exact");
        assert_eq!(inspect_binary(&path).state, "original");

        let _ = fs::remove_file(&path);
    }

    #[test]
    fn binary_patch_returns_signature_missing_without_modifying_file() {
        let path = tmp_file("sig_missing");
        let original = b"completely unrelated binary contents without target fields".to_vec();
        fs::write(&path, &original).unwrap();

        let insp = inspect_binary(&path);
        assert_eq!(insp.state, "signature_missing");
        assert_eq!(patch_binary(&path, true, true).unwrap(), BinaryPatchOutcome::SignatureMissing);
        assert_eq!(fs::read(&path).unwrap(), original);

        let _ = fs::remove_file(&path);
    }

    #[test]
    fn inspect_chunk_boundary_detects_split_signature() {
        let path = tmp_file("boundary");
        // Place signature right across 512 KiB boundary
        let offset = 512 * 1024 - 5;
        let mut buf = vec![b'A'; 512 * 1024 + 64];
        buf[offset..offset + 10].copy_from_slice(FIELD_FROM);
        fs::write(&path, &buf).unwrap();

        let insp = inspect_binary(&path);
        assert_eq!(insp.state, "original");
        assert_eq!(insp.eligibility_orig_hits, 1);

        let _ = fs::remove_file(&path);
    }

    #[test]
    fn strip_unlocker_hosts_preserves_other_entries() {
        let input = "127.0.0.1 localhost\n# AG_UNLOCKER_HOSTS_BEGIN\n1.2.3.4 cloudcode-pa.googleapis.com\n# AG_UNLOCKER_HOSTS_END\n127.0.0.1 daily-cloudcode-pa.googleapis.com\n::1 localhost\n";
        let (cleaned, changed) = strip_unlocker_hosts_block(input);
        assert!(changed);
        assert_eq!(cleaned, "127.0.0.1 localhost\n::1 localhost\n");
    }

    #[test]
    fn check_files_settled_detects_pending_flag() {
        let nanos = std::time::SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("agy_settle_{}_{nanos}", std::process::id()));
        let res = dir.join("resources");
        fs::create_dir_all(&res).unwrap();
        let target = res.join("app.asar");
        fs::write(&target, b"asar-ok").unwrap();

        assert!(check_files_settled(&dir, &[target.clone()], Duration::from_millis(5)));

        let tmp_marker = res.join("app.asar.tmp");
        fs::write(&tmp_marker, b"busy").unwrap();
        assert!(!check_files_settled(&dir, &[target], Duration::from_millis(5)));

        let _ = fs::remove_dir_all(&dir);
    }
}
