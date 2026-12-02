//! Offline Profiles, Shared Vault Synchronization, and Portable `.agy-bundle.zip` Manager.
//!
//! Enforces strict anti-Zip-Slip / symlink / zip-bomb bounds, SHA-256 verification via
//! `bundle_manifest.json`, complete exclusion of machine/profile identity & session caches,
//! and secret placeholder scrubbing on `mcp_config.json`.

use crate::asar;
use crate::patcher;
use crate::system::{self, RunningProcess};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::fs::{self, File, OpenOptions};
use std::io::{BufWriter, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

pub const BUNDLE_SCHEMA: &str = "ave-maria-agy-bundle-v1";
pub const VAULT_MANIFEST_SCHEMA: &str = "ave-maria-agy-vault-v1";
pub const THEME_BUNDLE_SCHEMA: &str = "ave-maria-agy-theme-v1";
pub const MCP_SECRET_PLACEHOLDER: &str = "__PLACEHOLDER_SET_LOCALLY__";

pub const MAX_BUNDLE_FILE_BYTES: u64 = 64 * 1024 * 1024;
pub const MAX_BUNDLE_ENTRIES: usize = 2000;
pub const MAX_ENTRY_UNCOMPRESSED_BYTES: u64 = 16 * 1024 * 1024;
pub const MAX_TOTAL_UNCOMPRESSED_BYTES: u64 = 128 * 1024 * 1024;

const FORBIDDEN_EXACT_NAMES: &[&str] = &[
    "installation_id",
    "installation_uuid",
    "antigravity_state.pbtxt",
    "conversation_summaries.db",
    "agy_accounts.json",
    "agy_accounts.json.bak",
    "agy_active_profile.json",
    "agy_open_tabs.json",
    "agy_open_tabs.json.bak",
    "agy_accounts_meta.json",
    "agy_accounts_meta.json.bak",
    "agy_usage_stats.json",
    "agy_usage_stats.json.bak",
    "agy_vault_manifest.json",
    "agy_vault_manifest.json.bak",
];

const FORBIDDEN_DIRS: &[&str] = &[
    "partitions",
    "plugin_data",
    "conversations",
    "brain",
    "agy_winuser_creds",
    "avatar_cache",
    "oauth",
];

const BLOCKED_JSON_KEYS: &[&str] = &[
    "installation_id",
    "installationid",
    "installation_uuid",
    "installationuuid",
    "remotecontrolhostname",
    "remote_control_hostname",
    "machineid",
    "machine_id",
    "deviceid",
    "device_id",
    "telemetrymachineid",
];

const SECRET_JSON_KEY_SUBSTRINGS: &[&str] = &[
    "key",
    "token",
    "secret",
    "password",
    "passphrase",
    "auth",
    "cookie",
    "credential",
    "bearer",
];

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct VaultPresetEntry {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub skills: Vec<String>,
    #[serde(default)]
    pub plugins: Vec<String>,
    #[serde(default)]
    pub rules: Vec<String>,
    #[serde(default)]
    pub hooks: Vec<String>,
    #[serde(default)]
    pub projects: Vec<String>,
    #[serde(default)]
    pub updated_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ProfileSummary {
    pub id: String,
    pub label: String,
    pub isolation_mode: String,
    pub gemini_dir: String,
    pub project_count: usize,
    pub r#override: bool,
    pub last_sync_at: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SharedVaultCounts {
    pub skills: usize,
    pub rules: usize,
    pub plugins: usize,
    pub hooks: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfilesOverview {
    pub shared_vault_dir: String,
    pub running_processes: Vec<RunningProcess>,
    pub profiles: Vec<ProfileSummary>,
    pub presets: Vec<VaultPresetEntry>,
    pub shared_counts: SharedVaultCounts,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BundleExportOptions {
    #[serde(default = "default_true")]
    pub include_skills: bool,
    #[serde(default = "default_true")]
    pub include_rules: bool,
    #[serde(default = "default_true")]
    pub include_plugins: bool,
    #[serde(default = "default_true")]
    pub include_hooks: bool,
    #[serde(default = "default_true")]
    pub include_projects: bool,
    #[serde(default = "default_true")]
    pub include_mcp: bool,
    #[serde(default = "default_true")]
    pub include_theme: bool,
    #[serde(default)]
    pub source_profile_id: Option<String>,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BundleManifestFileEntry {
    pub path: String,
    pub sha256: String,
    pub bytes: u64,
    pub category: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BundleManifest {
    pub schema: String,
    pub created_at: String,
    pub app_version: String,
    #[serde(default)]
    pub presets: Vec<VaultPresetEntry>,
    #[serde(default)]
    pub mcp_secret_placeholders: usize,
    #[serde(default)]
    pub files: Vec<BundleManifestFileEntry>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BundleProjectWarning {
    pub manifest_path: String,
    pub project_id: String,
    pub name: String,
    pub original_path: String,
    pub missing_locally: bool,
    pub has_userprofile_path: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BundleInspectReport {
    pub source_path: String,
    pub schema: String,
    pub created_at: String,
    pub app_version: String,
    pub sha256_verified: bool,
    pub sha256_errors: Vec<String>,
    pub file_count: usize,
    pub has_theme: bool,
    pub presets: Vec<VaultPresetEntry>,
    pub conflicts: Vec<String>,
    pub mcp_secret_placeholders: usize,
    pub hardcoded_user_paths: Vec<String>,
    pub project_templates: Vec<BundleProjectWarning>,
    pub files: Vec<BundleManifestFileEntry>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BundleImportOptions {
    pub source_path: String,
    #[serde(default = "default_target_shared")]
    pub target: String, // "shared" | profile id
    #[serde(default = "default_conflict_skip")]
    pub conflict_strategy: String, // "skip" | "overwrite" | "copy"
    #[serde(default = "default_true")]
    pub import_theme: bool,
    #[serde(default = "default_true")]
    pub preserve_existing_mcp_secrets: bool,
    #[serde(default)]
    pub project_rebinds: BTreeMap<String, String>,
}

fn default_target_shared() -> String {
    "shared".to_string()
}

fn default_conflict_skip() -> String {
    "skip".to_string()
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BundleImportResult {
    pub imported_files: usize,
    pub skipped_files: usize,
    pub overwritten_files: usize,
    pub renamed_copies: usize,
    pub skipped_unbound_projects: Vec<String>,
    pub mcp_placeholders_warning: bool,
    pub theme_imported: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncOfflineResult {
    pub synced_profiles: Vec<String>,
    pub skipped_override_profiles: Vec<String>,
}

pub fn is_forbidden_artifact_relpath(raw_rel: &str) -> bool {
    let norm = raw_rel.trim().replace('\\', "/").to_ascii_lowercase();
    if norm.is_empty() || norm.contains('\0') {
        return true;
    }
    let parts: Vec<&str> = norm.split('/').filter(|s| !s.is_empty()).collect();
    if parts.is_empty() {
        return true;
    }
    for (idx, seg) in parts.iter().enumerate() {
        if *seg == "." || *seg == ".." {
            return true;
        }
        if FORBIDDEN_DIRS.contains(seg) {
            return true;
        }
        if idx + 1 == parts.len() {
            if FORBIDDEN_EXACT_NAMES.contains(seg) {
                return true;
            }
            if seg.ends_with(".dpapi")
                || seg.contains("installation_id")
                || seg.contains("installation_uuid")
                || seg.contains("oauth")
            {
                return true;
            }
        }
    }
    false
}

pub fn validate_zip_entry_path(raw: &str) -> Result<PathBuf, String> {
    if raw.is_empty()
        || raw.contains('\\')
        || raw.contains('\0')
        || raw.starts_with('/')
        || raw.as_bytes().get(1) == Some(&b':')
    {
        return Err(format!("Unsafe archive entry path: {raw}"));
    }
    let rel = Path::new(raw);
    let mut clean = PathBuf::new();
    for comp in rel.components() {
        match comp {
            Component::Normal(s) => {
                if let Some(st) = s.to_str() {
                    if st.is_empty() || st == "." || st == ".." {
                        return Err(format!("Path traversal segment in entry: {raw}"));
                    }
                    clean.push(st);
                } else {
                    return Err("Invalid UTF-8 path in archive".to_string());
                }
            }
            _ => return Err(format!("Disallowed path component in archive: {raw}")),
        }
    }
    if clean.as_os_str().is_empty() {
        return Err("Empty archive entry path".to_string());
    }
    Ok(clean)
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
}

fn sanitize_id(raw: &str) -> String {
    raw.trim()
        .to_ascii_lowercase()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
        .collect()
}

pub fn resolve_shared_vault_dir() -> PathBuf {
    if let Ok(ov) = std::env::var("AGY_SHARED_VAULT_DIR") {
        let t = ov.trim();
        if !t.is_empty() {
            return PathBuf::from(t);
        }
    }
    #[cfg(windows)]
    {
        let prog = std::env::var("PROGRAMDATA")
            .or_else(|_| std::env::var("ProgramData"))
            .ok()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| {
                let sd = std::env::var("SystemDrive").unwrap_or_else(|_| "C:".to_string());
                format!("{}\\ProgramData", sd.trim_end_matches(['\\', '/']))
            });
        return PathBuf::from(prog).join("AntigravityAccounts").join("shared");
    }
    #[cfg(not(windows))]
    {
        #[cfg(unix)]
        if let Some(h) = system::unix_user_home() {
            return h.join(".gemini-shared");
        }
        std::env::var("HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|_| PathBuf::from("."))
            .join(".gemini-shared")
    }
}

fn user_home_dir_fallback() -> PathBuf {
    #[cfg(windows)]
    if let Ok(up) = std::env::var("USERPROFILE") {
        if !up.trim().is_empty() {
            return PathBuf::from(up.trim());
        }
    }
    #[cfg(unix)]
    if let Some(h) = system::unix_user_home() {
        return h;
    }
    std::env::var("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from("."))
}

fn resolve_accounts_file() -> Option<PathBuf> {
    if let Some(ag_cfg) = system::get_antigravity_config_dir() {
        if let Some(parent) = ag_cfg.parent() {
            let candidate = parent.join("agy_accounts.json");
            if candidate.is_file() {
                return Some(candidate);
            }
        }
        let fallback = ag_cfg.join("agy_accounts.json");
        if fallback.is_file() {
            return Some(fallback);
        }
        if let Some(parent) = ag_cfg.parent() {
            return Some(parent.join("agy_accounts.json"));
        }
        return Some(fallback);
    }
    None
}

fn read_accounts_list_from_file(acc_file: Option<&Path>) -> Vec<Value> {
    if let Some(fp) = acc_file {
        for cand in [fp.to_path_buf(), PathBuf::from(format!("{}.bak", fp.display()))] {
            if let Ok(raw) = fs::read_to_string(&cand) {
                if let Ok(Value::Array(arr)) = serde_json::from_str::<Value>(&raw) {
                    if !arr.is_empty() {
                        return arr;
                    }
                }
            }
        }
    }
    vec![json!({ "id": "default", "displayName": "Default", "isolationMode": "native" })]
}

fn resolve_accounts_data_root() -> PathBuf {
    #[cfg(windows)]
    {
        let prog = std::env::var("PROGRAMDATA")
            .or_else(|_| std::env::var("ProgramData"))
            .ok()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| {
                let sd = std::env::var("SystemDrive").unwrap_or_else(|_| "C:".to_string());
                format!("{}\\ProgramData", sd.trim_end_matches(['\\', '/']))
            });
        return PathBuf::from(prog).join("AntigravityAccounts");
    }
    #[cfg(not(windows))]
    {
        user_home_dir_fallback().join(".gemini-profiles")
    }
}

fn is_safe_profile_gemini_dir(p: &Path) -> bool {
    if !p.is_absolute() {
        return false;
    }
    if p.components().any(|c| matches!(c, Component::ParentDir)) {
        return false;
    }
    p.components().count() > 2
}

fn has_symlink_component(root: &Path, dst: &Path) -> bool {
    if let Ok(meta) = fs::symlink_metadata(root) {
        if meta.file_type().is_symlink() {
            return true;
        }
    }
    let Ok(rel) = dst.strip_prefix(root) else {
        return fs::symlink_metadata(dst).map(|m| m.file_type().is_symlink()).unwrap_or(false);
    };
    let mut cur = root.to_path_buf();
    for comp in rel.components() {
        cur.push(comp);
        if let Ok(meta) = fs::symlink_metadata(&cur) {
            if meta.file_type().is_symlink() {
                return true;
            }
        }
    }
    false
}

fn resolve_profile_gemini_dir(acc: &Value, id: &str) -> PathBuf {
    if let Some(gd) = acc.get("geminiDir").and_then(|v| v.as_str()) {
        let t = gd.trim();
        if !t.is_empty() {
            let candidate = PathBuf::from(t);
            if is_safe_profile_gemini_dir(&candidate) {
                return candidate;
            }
        }
    }
    let iso_mode = acc.get("isolationMode").and_then(|v| v.as_str()).unwrap_or("");
    #[cfg(windows)]
    {
        if iso_mode != "legacy" && (id != "default" || iso_mode == "winuser" || iso_mode == "profile") {
            return resolve_accounts_data_root().join(id).join(".gemini");
        }
    }
    let home = user_home_dir_fallback();
    if id == "default" {
        home.join(".gemini")
    } else {
        home.join(".gemini-profiles").join(id)
    }
}

fn count_files_in_dir(dir: &Path) -> usize {
    if !dir.is_dir() {
        return 0;
    }
    let mut total = 0usize;
    let mut stack = vec![dir.to_path_buf()];
    while let Some(cur) = stack.pop() {
        if let Ok(rd) = fs::read_dir(&cur) {
            for ent in rd.flatten() {
                let p = ent.path();
                if let Ok(meta) = fs::symlink_metadata(&p) {
                    if meta.file_type().is_symlink() {
                        continue;
                    }
                    if meta.is_dir() {
                        stack.push(p);
                    } else if meta.is_file() {
                        total += 1;
                    }
                }
            }
        }
    }
    total
}

fn collect_relative_files(root: &Path, sub: &str) -> Vec<(String, PathBuf)> {
    let base = root.join(sub);
    if !base.is_dir() {
        return Vec::new();
    }
    let mut out = Vec::new();
    let mut stack = vec![(base, sub.to_string())];
    while let Some((cur, prefix)) = stack.pop() {
        if let Ok(rd) = fs::read_dir(&cur) {
            let mut ents: Vec<_> = rd.flatten().collect();
            ents.sort_by_key(|e| e.file_name());
            for ent in ents {
                let name = ent.file_name().to_string_lossy().to_string();
                let rel = if prefix.is_empty() {
                    name.clone()
                } else {
                    format!("{prefix}/{name}")
                };
                if is_forbidden_artifact_relpath(&rel) {
                    continue;
                }
                let p = ent.path();
                if let Ok(meta) = fs::symlink_metadata(&p) {
                    if meta.file_type().is_symlink() {
                        continue;
                    }
                    if meta.is_dir() {
                        stack.push((p, rel));
                    } else if meta.is_file() && meta.len() <= MAX_ENTRY_UNCOMPRESSED_BYTES {
                        out.push((rel, p));
                    }
                }
            }
        }
    }
    out
}

fn read_vault_manifest_value(vault_dir: &Path) -> Value {
    let primary = vault_dir.join("agy_vault_manifest.json");
    let bak = vault_dir.join("agy_vault_manifest.json.bak");
    for fp in [primary, bak] {
        if let Ok(raw) = fs::read_to_string(&fp) {
            if let Ok(v) = serde_json::from_str::<Value>(&raw) {
                if v.is_object() {
                    return v;
                }
            }
        }
    }
    json!({ "schema": VAULT_MANIFEST_SCHEMA, "profiles": {}, "presets": {} })
}

fn parse_presets_from_manifest(manifest: &Value) -> Vec<VaultPresetEntry> {
    let mut list = Vec::new();
    if let Some(obj) = manifest.get("presets").and_then(|v| v.as_object()) {
        for (_k, v) in obj {
            if let Ok(pr) = serde_json::from_value::<VaultPresetEntry>(v.clone()) {
                if !pr.id.trim().is_empty() {
                    list.push(pr);
                }
            }
        }
    }
    list
}

fn ensure_antigravity_stopped(antigravity_dir: &str) -> Result<(), String> {
    let running = system::get_running_processes_for_dir(antigravity_dir);
    if !running.is_empty() {
        return Err("Закройте Antigravity перед изменением профилей и общих настроек.".to_string());
    }
    Ok(())
}

pub fn get_profiles_overview(antigravity_dir: &str) -> ProfilesOverview {
    let vault_dir = resolve_shared_vault_dir();
    let acc_file = resolve_accounts_file();
    get_profiles_overview_in_dirs(antigravity_dir, &vault_dir, acc_file.as_deref())
}

pub fn get_profiles_overview_in_dirs(
    antigravity_dir: &str,
    vault_dir: &Path,
    accounts_file: Option<&Path>,
) -> ProfilesOverview {
    let manifest = read_vault_manifest_value(vault_dir);
    let raw_accounts = read_accounts_list_from_file(accounts_file);
    let profiles_meta = manifest.get("profiles").and_then(|v| v.as_object());

    let profiles = raw_accounts
        .iter()
        .filter_map(|acc| {
            let id = sanitize_id(acc.get("id").and_then(|v| v.as_str()).unwrap_or(""));
            if id.is_empty() {
                return None;
            }
            let label = acc
                .get("customLabel")
                .or_else(|| acc.get("displayName"))
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| id.clone());
            let iso = acc
                .get("isolationMode")
                .and_then(|v| v.as_str())
                .unwrap_or(if id == "default" { "native" } else { "winuser" })
                .to_string();
            let g_dir = resolve_profile_gemini_dir(acc, &id);
            let proj_count = count_files_in_dir(&g_dir.join("config").join("projects"));
            let m_entry = profiles_meta.and_then(|m| m.get(&id)).and_then(|v| v.as_object());
            Some(ProfileSummary {
                id,
                label,
                isolation_mode: iso,
                gemini_dir: g_dir.to_string_lossy().to_string(),
                project_count: proj_count,
                r#override: m_entry.and_then(|o| o.get("override")).and_then(|v| v.as_bool()).unwrap_or(false),
                last_sync_at: m_entry.and_then(|o| o.get("lastSyncAt")).and_then(|v| v.as_u64()).unwrap_or(0),
            })
        })
        .collect();

    ProfilesOverview {
        shared_vault_dir: vault_dir.to_string_lossy().to_string(),
        running_processes: system::get_running_processes_for_dir(antigravity_dir),
        profiles,
        presets: parse_presets_from_manifest(&manifest),
        shared_counts: SharedVaultCounts {
            skills: collect_relative_files(vault_dir, "skills").len(),
            rules: collect_relative_files(vault_dir, "rules").len(),
            plugins: collect_relative_files(vault_dir, "plugins").len(),
            hooks: collect_relative_files(vault_dir, "hooks").len(),
        },
    }
}

fn strip_identity_keys_json(val: Value) -> Value {
    match val {
        Value::Object(map) => {
            let mut clean = Map::new();
            for (k, v) in map {
                if BLOCKED_JSON_KEYS.contains(&k.to_ascii_lowercase().as_str()) {
                    continue;
                }
                clean.insert(k, strip_identity_keys_json(v));
            }
            Value::Object(clean)
        }
        Value::Array(arr) => Value::Array(arr.into_iter().map(strip_identity_keys_json).collect()),
        other => other,
    }
}

pub fn sanitize_mcp_config_bytes(raw: &[u8]) -> (Vec<u8>, usize) {
    let Ok(val) = serde_json::from_slice::<Value>(raw) else {
        return (raw.to_vec(), 0);
    };
    let mut redacted = 0usize;
    fn scrub(v: Value, key_hint: &str, count: &mut usize) -> Value {
        match v {
            Value::Object(map) => {
                let mut out = Map::new();
                for (k, child) in map {
                    out.insert(k.clone(), scrub(child, &k, count));
                }
                Value::Object(out)
            }
            Value::Array(arr) => Value::Array(arr.into_iter().map(|c| scrub(c, key_hint, count)).collect()),
            Value::String(s) => {
                let low_k = key_hint.to_ascii_lowercase();
                let trimmed = s.trim();
                let is_secret_key = !low_k.is_empty()
                    && SECRET_JSON_KEY_SUBSTRINGS.iter().any(|sub| low_k.contains(sub));
                let looks_secret_val = trimmed.starts_with("AIza")
                    || trimmed.starts_with("sk-")
                    || trimmed.starts_with("ghp_")
                    || trimmed.starts_with("xox");
                if (is_secret_key || looks_secret_val) && !trimmed.is_empty() && trimmed != MCP_SECRET_PLACEHOLDER {
                    *count += 1;
                    Value::String(MCP_SECRET_PLACEHOLDER.to_string())
                } else {
                    Value::String(s)
                }
            }
            other => other,
        }
    }
    let clean = scrub(strip_identity_keys_json(val), "", &mut redacted);
    let bytes = serde_json::to_vec_pretty(&clean).unwrap_or_else(|_| raw.to_vec());
    (bytes, redacted)
}

fn merge_preserving_mcp_secrets(existing_raw: &[u8], incoming_raw: &[u8]) -> Vec<u8> {
    let Ok(existing) = serde_json::from_slice::<Value>(existing_raw) else {
        return incoming_raw.to_vec();
    };
    let Ok(incoming) = serde_json::from_slice::<Value>(incoming_raw) else {
        return incoming_raw.to_vec();
    };
    fn restore(inc: Value, ex: Option<&Value>) -> Value {
        match inc {
            Value::Object(map) => {
                let ex_map = ex.and_then(|v| v.as_object());
                let mut out = Map::new();
                for (k, v) in map {
                    out.insert(k.clone(), restore(v, ex_map.and_then(|m| m.get(&k))));
                }
                Value::Object(out)
            }
            Value::String(s) if s == MCP_SECRET_PLACEHOLDER => ex
                .and_then(|v| v.as_str())
                .filter(|prev| !prev.is_empty() && *prev != MCP_SECRET_PLACEHOLDER)
                .map(|prev| Value::String(prev.to_string()))
                .unwrap_or_else(|| Value::String(s)),
            other => other,
        }
    }
    let merged = restore(incoming, Some(&existing));
    serde_json::to_vec_pretty(&merged).unwrap_or_else(|_| incoming_raw.to_vec())
}

fn find_hardcoded_user_paths(text: &str) -> Vec<String> {
    let mut found = BTreeSet::new();
    let lower = text.to_ascii_lowercase();
    if lower.contains("%userprofile%") {
        found.insert("%USERPROFILE%".to_string());
    }
    for tok in text.split(['"', '\'', ' ', '\n', '\r']) {
        let lt = tok.to_ascii_lowercase();
        if lt.contains(":\\users\\") || lt.contains(":\\\\users\\\\") || lt.starts_with("/home/") || lt.starts_with("/users/") {
            found.insert(tok.chars().take(120).collect());
        }
    }
    found.into_iter().take(12).collect()
}

pub fn sync_shared_vault_offline(
    antigravity_dir: &str,
    target_profile_ids: Vec<String>,
    force: bool,
) -> Result<SyncOfflineResult, String> {
    ensure_antigravity_stopped(antigravity_dir)?;
    let vault_dir = resolve_shared_vault_dir();
    let acc_file = resolve_accounts_file();
    sync_shared_vault_in_dirs(&vault_dir, acc_file.as_deref(), &target_profile_ids, force)
}

pub fn sync_shared_vault_in_dirs(
    vault_dir: &Path,
    accounts_file: Option<&Path>,
    target_profile_ids: &[String],
    force: bool,
) -> Result<SyncOfflineResult, String> {
    let mut manifest = read_vault_manifest_value(vault_dir);
    let raw_accounts = read_accounts_list_from_file(accounts_file);
    let filter_set: BTreeSet<String> = target_profile_ids.iter().map(|s| sanitize_id(s)).filter(|s| !s.is_empty()).collect();

    let skills = collect_relative_files(vault_dir, "skills");
    let plugins = collect_relative_files(vault_dir, "plugins");
    let hooks = collect_relative_files(vault_dir, "hooks");
    let rules = collect_relative_files(vault_dir, "rules");

    let mut synced_profiles = Vec::new();
    let mut skipped_override_profiles = Vec::new();

    for acc in &raw_accounts {
        let id = sanitize_id(acc.get("id").and_then(|v| v.as_str()).unwrap_or(""));
        if id.is_empty() || (!filter_set.is_empty() && !filter_set.contains(&id)) {
            continue;
        }
        let is_over = manifest
            .get("profiles")
            .and_then(|p| p.get(&id))
            .and_then(|o| o.get("override"))
            .and_then(|b| b.as_bool())
            .unwrap_or(false);
        if is_over && !force {
            skipped_override_profiles.push(id);
            continue;
        }
        let target_gdir = resolve_profile_gemini_dir(acc, &id);
        let cfg_dir = target_gdir.join("config");
        let _ = fs::create_dir_all(&cfg_dir);

        let write_vault_dst = |dst: &Path, data: &[u8]| -> Result<(), String> {
            if has_symlink_component(&target_gdir, dst) {
                return Ok(());
            }
            asar::atomic_write_bytes_with_mode(dst, data, 0o600)
        };

        for (rel, src) in skills.iter().chain(plugins.iter()).chain(hooks.iter()) {
            let Ok(clean_rel) = validate_zip_entry_path(rel) else { continue; };
            if is_forbidden_artifact_relpath(rel) {
                continue;
            }
            if let Ok(raw) = fs::read(src) {
                let final_bytes = if rel.to_ascii_lowercase().ends_with(".json") {
                    serde_json::from_slice::<Value>(&raw)
                        .map(|v| serde_json::to_vec_pretty(&strip_identity_keys_json(v)).unwrap_or(raw.clone()))
                        .unwrap_or(raw)
                } else {
                    raw
                };
                write_vault_dst(&target_gdir.join(&clean_rel), &final_bytes)?;
                write_vault_dst(&cfg_dir.join(&clean_rel), &final_bytes)?;
            }
        }
        for (rel, src) in &rules {
            if let Some(fname) = src.file_name() {
                if !is_forbidden_artifact_relpath(rel) {
                    if let Ok(raw) = fs::read(src) {
                        write_vault_dst(&cfg_dir.join(fname), &raw)?;
                        if fname.to_string_lossy().eq_ignore_ascii_case("GEMINI.md") {
                            write_vault_dst(&target_gdir.join("GEMINI.md"), &raw)?;
                        }
                    }
                }
            }
        }
        let now_ms = Utc::now().timestamp_millis().max(0) as u64;
        let skill_rels: Vec<String> = skills.iter().map(|(r, _)| r.clone()).collect();
        let plugin_rels: Vec<String> = plugins.iter().map(|(r, _)| r.clone()).collect();
        let skills_json = json!({ "schema": "ave-maria-agy-skills-v1", "syncedAt": now_ms, "skills": skill_rels });
        let plugins_json = json!({ "schema": "ave-maria-agy-plugins-v1", "syncedAt": now_ms, "plugins": plugin_rels });
        let skills_bytes = serde_json::to_vec_pretty(&skills_json).unwrap_or_default();
        let plugins_bytes = serde_json::to_vec_pretty(&plugins_json).unwrap_or_default();
        write_vault_dst(&target_gdir.join("skills.json"), &skills_bytes)?;
        write_vault_dst(&cfg_dir.join("skills.json"), &skills_bytes)?;
        write_vault_dst(&target_gdir.join("plugins.json"), &plugins_bytes)?;
        write_vault_dst(&cfg_dir.join("plugins.json"), &plugins_bytes)?;

        if manifest.get("profiles").and_then(|v| v.as_object()).is_none() {
            manifest["profiles"] = json!({});
        }
        if let Some(pm) = manifest["profiles"].as_object_mut() {
            let entry = pm.entry(id.clone()).or_insert_with(|| json!({}));
            if let Some(eo) = entry.as_object_mut() {
                eo.insert("lastSyncAt".to_string(), json!(now_ms));
            }
        }
        synced_profiles.push(id);
    }

    let m_bytes = serde_json::to_vec_pretty(&manifest).map_err(|e| format!("Manifest JSON error: {e}"))?;
    asar::atomic_write_bytes_with_mode(&vault_dir.join("agy_vault_manifest.json"), &m_bytes, 0o600)?;
    Ok(SyncOfflineResult { synced_profiles, skipped_override_profiles })
}

pub fn export_agy_bundle(target_path: &Path, opts: BundleExportOptions) -> Result<String, String> {
    let vault_dir = resolve_shared_vault_dir();
    let cfg_dir = patcher::resolve_active_config_dir()?;
    let acc_file = resolve_accounts_file();
    let source_gemini_dir = opts.source_profile_id.as_deref().and_then(|pid| {
        let clean = sanitize_id(pid);
        read_accounts_list_from_file(acc_file.as_deref())
            .into_iter()
            .find(|a| sanitize_id(a.get("id").and_then(|v| v.as_str()).unwrap_or("")) == clean)
            .map(|a| resolve_profile_gemini_dir(&a, &clean))
    });
    export_agy_bundle_in_dirs(&vault_dir, &cfg_dir, source_gemini_dir.as_deref(), target_path, &opts)
}

pub fn export_agy_bundle_in_dirs(
    vault_dir: &Path,
    cfg_dir: &Path,
    source_gemini_dir: Option<&Path>,
    target_path: &Path,
    opts: &BundleExportOptions,
) -> Result<String, String> {
    let mut staged: BTreeMap<String, (Vec<u8>, String)> = BTreeMap::new();
    let mut mcp_redactions = 0usize;

    let mut stage_pair = |archive_rel: String, raw: Vec<u8>, cat: &str| {
        if is_forbidden_artifact_relpath(&archive_rel) || raw.len() as u64 > MAX_ENTRY_UNCOMPRESSED_BYTES {
            return;
        }
        let lower = archive_rel.to_ascii_lowercase();
        let data = if lower.ends_with("mcp_config.json") {
            let (scrubbed, cnt) = sanitize_mcp_config_bytes(&raw);
            mcp_redactions += cnt;
            scrubbed
        } else if lower.ends_with(".json") {
            serde_json::from_slice::<Value>(&raw)
                .map(|v| serde_json::to_vec_pretty(&strip_identity_keys_json(v)).unwrap_or(raw.clone()))
                .unwrap_or(raw)
        } else {
            raw
        };
        staged.insert(archive_rel, (data, cat.to_string()));
    };

    if opts.include_skills {
        for (rel, fp) in collect_relative_files(vault_dir, "skills") {
            if let Ok(b) = fs::read(fp) { stage_pair(rel, b, "skills"); }
        }
        if let Some(gdir) = source_gemini_dir {
            for (rel, fp) in collect_relative_files(gdir, "skills") {
                if let Ok(b) = fs::read(fp) { stage_pair(rel, b, "skills"); }
            }
        }
    }
    if opts.include_rules {
        for (rel, fp) in collect_relative_files(vault_dir, "rules") {
            if let Ok(b) = fs::read(fp) { stage_pair(rel, b, "rules"); }
        }
        if let Some(gdir) = source_gemini_dir {
            for rname in ["GEMINI.md", "AGENTS.md"] {
                let p1 = gdir.join(rname);
                let p2 = gdir.join("config").join(rname);
                if p1.is_file() { if let Ok(b) = fs::read(&p1) { stage_pair(format!("rules/{rname}"), b, "rules"); } }
                else if p2.is_file() { if let Ok(b) = fs::read(&p2) { stage_pair(format!("rules/{rname}"), b, "rules"); } }
            }
        }
    }
    if opts.include_plugins {
        for (rel, fp) in collect_relative_files(vault_dir, "plugins") {
            if let Ok(b) = fs::read(fp) { stage_pair(rel, b, "plugins"); }
        }
    }
    if opts.include_hooks {
        for (rel, fp) in collect_relative_files(vault_dir, "hooks") {
            if let Ok(b) = fs::read(fp) { stage_pair(rel, b, "hooks"); }
        }
    }
    if opts.include_projects {
        for (rel, fp) in collect_relative_files(vault_dir, "projects") {
            if let Ok(b) = fs::read(fp) { stage_pair(rel, b, "projects"); }
        }
        if let Some(gdir) = source_gemini_dir {
            let proj_dir = gdir.join("config").join("projects");
            if proj_dir.is_dir() {
                if let Ok(rd) = fs::read_dir(&proj_dir) {
                    for ent in rd.flatten() {
                        let fp = ent.path();
                        let fname = ent.file_name().to_string_lossy().to_string();
                        if fp.is_file() && fname.to_ascii_lowercase().ends_with(".json") {
                            if let Ok(raw) = fs::read(&fp) {
                                stage_pair(format!("projects/{fname}"), raw, "projects");
                            }
                        }
                    }
                }
            }
        }
    }
    if opts.include_mcp {
        if let Some(gdir) = source_gemini_dir {
            for mcp in [gdir.join("mcp_config.json"), gdir.join("config").join("mcp_config.json")] {
                if mcp.is_file() {
                    if let Ok(b) = fs::read(mcp) {
                        stage_pair("mcp/mcp_config.json".to_string(), b, "mcp");
                        break;
                    }
                }
            }
        }
        let vault_mcp = vault_dir.join("mcp_config.json");
        if vault_mcp.is_file() {
            if let Ok(b) = fs::read(vault_mcp) { stage_pair("mcp/mcp_config.json".to_string(), b, "mcp"); }
        }
    }
    if opts.include_theme {
        let app_raw = patcher::read_json_map_or_empty(&cfg_dir.join("agy_appearance.json"));
        let theme_app = patcher::sanitize_appearance_map(&app_raw, true);
        let theme_bundle = json!({
            "schema": THEME_BUNDLE_SCHEMA,
            "exportedAt": Utc::now().to_rfc3339(),
            "appVersion": env!("CARGO_PKG_VERSION"),
            "appearance": Value::Object(theme_app),
        });
        let theme_bytes = serde_json::to_vec_pretty(&theme_bundle).unwrap_or_default();
        staged.insert("theme/theme.agy-theme.json".to_string(), (theme_bytes, "theme".to_string()));
    }

    let manifest_files: Vec<BundleManifestFileEntry> = staged
        .iter()
        .map(|(path, (data, cat))| BundleManifestFileEntry {
            path: path.clone(),
            sha256: sha256_hex(data),
            bytes: data.len() as u64,
            category: cat.clone(),
        })
        .collect();
    let vault_manifest = read_vault_manifest_value(vault_dir);
    let manifest = BundleManifest {
        schema: BUNDLE_SCHEMA.to_string(),
        created_at: Utc::now().to_rfc3339(),
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        presets: parse_presets_from_manifest(&vault_manifest),
        mcp_secret_placeholders: mcp_redactions,
        files: manifest_files,
    };
    let manifest_bytes = serde_json::to_vec_pretty(&manifest).map_err(|e| format!("Manifest JSON error: {e}"))?;

    if let Some(parent) = target_path.parent() {
        let _ = system::create_dir_all_for_sudo(parent);
    }
    struct BundleTmpGuard(PathBuf, bool);
    impl Drop for BundleTmpGuard {
        fn drop(&mut self) {
            if self.1 {
                let _ = fs::remove_file(&self.0);
            }
        }
    }
    let nanos = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let parent_dir = target_path.parent().unwrap_or_else(|| Path::new("."));
    let fname = target_path.file_name().and_then(|s| s.to_str()).unwrap_or("bundle");
    let tmp_path = parent_dir.join(format!(".{fname}.{}.{nanos}.tmp", std::process::id()));
    let mut tmp_guard = BundleTmpGuard(tmp_path.clone(), true);
    {
        let mut oo = OpenOptions::new();
        oo.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            oo.mode(0o600);
        }
        let file = oo.open(&tmp_path).map_err(|e| format!("Не удалось создать архив: {e}"))?;
        let mut zip = ZipWriter::new(BufWriter::new(file));
        let zip_opts = SimpleFileOptions::default()
            .compression_method(CompressionMethod::Deflated)
            .unix_permissions(0o600);
        zip.start_file("bundle_manifest.json", zip_opts)
            .map_err(|e| format!("ZIP write error: {e}"))?;
        zip.write_all(&manifest_bytes).map_err(|e| format!("ZIP write error: {e}"))?;
        for (rel, (data, _)) in &staged {
            validate_zip_entry_path(rel)?;
            zip.start_file(rel, zip_opts).map_err(|e| format!("ZIP write error: {e}"))?;
            zip.write_all(data).map_err(|e| format!("ZIP write error: {e}"))?;
        }
        zip.finish().map_err(|e| format!("ZIP finish error: {e}"))?;
    }
    asar::atomic_replace_with_retry(&tmp_path, target_path)?;
    tmp_guard.1 = false;
    Ok(target_path.to_string_lossy().to_string())
}

fn read_archive_entries_safe(source_path: &Path) -> Result<(BundleManifest, BTreeMap<String, Vec<u8>>), String> {
    let meta = fs::symlink_metadata(source_path).map_err(|e| format!("Не удалось открыть архив: {e}"))?;
    if meta.file_type().is_symlink() || !meta.is_file() {
        return Err("Указанный путь не является обычным файлом.".to_string());
    }
    if meta.len() > MAX_BUNDLE_FILE_BYTES {
        return Err("Размер архива превышает лимит 64 МБ.".to_string());
    }
    let file = File::open(source_path).map_err(|e| format!("Ошибка чтения архива: {e}"))?;
    let mut archive = ZipArchive::new(file).map_err(|e| format!("Некорректный ZIP-архив: {e}"))?;
    if archive.len() > MAX_BUNDLE_ENTRIES {
        return Err("В архиве слишком много записей (макс. 2000).".to_string());
    }

    let mut files_map: BTreeMap<String, Vec<u8>> = BTreeMap::new();
    let mut total_uncompressed = 0u64;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| format!("Ошибка чтения записи архива: {e}"))?;
        if entry.is_dir() {
            continue;
        }
        if entry.unix_mode().map(|m| (m >> 12) == 0o12).unwrap_or(false) {
            return Err(format!("Симлинк в архиве запрещён: {}", entry.name()));
        }
        let clean_rel = validate_zip_entry_path(entry.name())?;
        let rel_str = clean_rel.to_string_lossy().replace('\\', "/");
        if entry.size() > MAX_ENTRY_UNCOMPRESSED_BYTES {
            return Err(format!("Файл в архиве слишком велик: {rel_str}"));
        }
        let mut buf = Vec::new();
        let mut limited = (&mut entry).take(MAX_ENTRY_UNCOMPRESSED_BYTES + 1);
        limited.read_to_end(&mut buf).map_err(|e| format!("Ошибка распаковки {rel_str}: {e}"))?;
        if buf.len() as u64 > MAX_ENTRY_UNCOMPRESSED_BYTES {
            return Err(format!("Файл в архиве слишком велик после распаковки: {rel_str}"));
        }
        total_uncompressed = total_uncompressed
            .checked_add(buf.len() as u64)
            .ok_or_else(|| "Переполнение объёма распаковки".to_string())?;
        if total_uncompressed > MAX_TOTAL_UNCOMPRESSED_BYTES {
            return Err("Превышен суммарный лимит распаковки архива (128 МБ).".to_string());
        }
        if rel_str != "bundle_manifest.json" && is_forbidden_artifact_relpath(&rel_str) {
            continue;
        }
        files_map.insert(rel_str, buf);
    }

    let manifest_raw = files_map
        .get("bundle_manifest.json")
        .ok_or_else(|| "В архиве отсутствует bundle_manifest.json.".to_string())?;
    let manifest: BundleManifest = serde_json::from_slice(manifest_raw)
        .map_err(|e| format!("Некорректный bundle_manifest.json: {e}"))?;
    if manifest.schema != BUNDLE_SCHEMA {
        return Err(format!("Неподдерживаемый формат архива: {}", manifest.schema));
    }
    Ok((manifest, files_map))
}

fn percent_decode_uri_path(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0usize;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex_str) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex_str, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

fn folder_uri_to_local_path(uri: &str) -> String {
    let trimmed = uri.trim();
    if let Some(rest) = trimmed.strip_prefix("file:///") {
        let decoded = percent_decode_uri_path(rest);
        let bytes = decoded.as_bytes();
        if bytes.get(1) == Some(&b':') {
            decoded
        } else {
            format!("/{decoded}")
        }
    } else {
        percent_decode_uri_path(trimmed)
    }
}

fn extract_project_folder_uri(pv: &Value) -> String {
    if let Some(uri) = pv.get("folderUri").and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty()) {
        return uri.to_string();
    }
    if let Some(fp) = pv.get("folderPath").and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty()) {
        return format!("file:///{}", fp.replace('\\', "/").trim_start_matches('/'));
    }
    if let Some(resources) = pv
        .get("projectResources")
        .and_then(|pr| pr.get("resources"))
        .and_then(|r| r.as_array())
    {
        for item in resources {
            let candidates = [
                item.get("gitFolder").and_then(|x| x.get("folderUri")),
                item.get("workspaceFolder").and_then(|x| x.get("folderUri")),
                item.get("folder").and_then(|x| x.get("folderUri")),
                item.get("folderUri"),
                item.get("uri"),
            ];
            for cand in candidates.into_iter().flatten() {
                if let Some(s) = cand.as_str().map(str::trim).filter(|s| !s.is_empty()) {
                    return s.to_string();
                }
            }
        }
    }
    String::new()
}

fn resolve_bundle_import_dst(target_dir: &Path, target_kind: &str, category: &str, clean_rel: &Path) -> PathBuf {
    if category == "mcp" {
        if target_kind != "shared" {
            let cfg_mcp = target_dir.join("config").join("mcp_config.json");
            if cfg_mcp.is_file() {
                return cfg_mcp;
            }
        }
        return target_dir.join("mcp_config.json");
    }
    if target_kind != "shared" && category == "projects" {
        let fname = clean_rel.file_name().unwrap_or_default();
        return target_dir.join("config").join("projects").join(fname);
    }
    if target_kind != "shared" && category == "rules" {
        let fname = clean_rel.file_name().unwrap_or_default();
        return target_dir.join("config").join(fname);
    }
    target_dir.join(clean_rel)
}

pub fn is_allowed_bundle_manifest_entry(category: &str, rel_path: &str) -> bool {
    if is_forbidden_artifact_relpath(rel_path) || validate_zip_entry_path(rel_path).is_err() {
        return false;
    }
    match category {
        "skills" => rel_path.starts_with("skills/") && rel_path.len() > "skills/".len(),
        "rules" => rel_path.starts_with("rules/") && rel_path.len() > "rules/".len(),
        "plugins" => rel_path.starts_with("plugins/") && rel_path.len() > "plugins/".len(),
        "hooks" => rel_path.starts_with("hooks/") && rel_path.len() > "hooks/".len(),
        "projects" => {
            rel_path.starts_with("projects/")
                && rel_path.len() > "projects/".len()
                && !rel_path["projects/".len()..].contains('/')
                && rel_path.to_ascii_lowercase().ends_with(".json")
        }
        "mcp" => rel_path == "mcp/mcp_config.json",
        "theme" => rel_path == "theme/theme.agy-theme.json",
        _ => false,
    }
}

fn validate_bundle_theme_bytes(raw: &[u8]) -> Result<(), String> {
    let parsed: Value = serde_json::from_slice(raw)
        .map_err(|e| format!("Некорректный JSON темы в архиве: {e}"))?;
    let Some(obj) = parsed.as_object() else {
        return Err("Тема в архиве должна быть JSON-объектом.".to_string());
    };
    if obj.get("schema").and_then(|v| v.as_str()) != Some(THEME_BUNDLE_SCHEMA) {
        return Err("Недопустимая схема темы в архиве (ожидается ave-maria-agy-theme-v1).".to_string());
    }
    if obj.contains_key("modules") || obj.contains_key("extras") {
        return Err("Слот темы в архиве не может содержать секции modules или extras.".to_string());
    }
    Ok(())
}

fn read_and_verify_bundle_archive(
    source_path: &Path,
) -> Result<(BundleManifest, BTreeMap<String, Vec<u8>>, Vec<String>), String> {
    let (manifest, files_map) = read_archive_entries_safe(source_path)?;
    let mut sha256_errors = Vec::new();

    for f in &manifest.files {
        if !is_allowed_bundle_manifest_entry(&f.category, &f.path) {
            return Err(format!(
                "Недопустимый путь или категория в манифесте архива: {} ({})",
                f.path, f.category
            ));
        }
        let Some(bytes) = files_map.get(&f.path) else {
            sha256_errors.push(format!("Missing payload file: {}", f.path));
            continue;
        };
        if sha256_hex(bytes) != f.sha256 {
            sha256_errors.push(format!("SHA-256 mismatch: {}", f.path));
        }
        if f.path == "theme/theme.agy-theme.json" {
            validate_bundle_theme_bytes(bytes)?;
        }
    }

    Ok((manifest, files_map, sha256_errors))
}

pub fn inspect_agy_bundle(source_path: &Path) -> Result<BundleInspectReport, String> {
    let vault_dir = resolve_shared_vault_dir();
    inspect_agy_bundle_in_dir(source_path, &vault_dir)
}

pub fn inspect_agy_bundle_in_dir(source_path: &Path, existing_target_dir: &Path) -> Result<BundleInspectReport, String> {
    let (manifest, files_map, sha256_errors) = read_and_verify_bundle_archive(source_path)?;
    let mut conflicts = Vec::new();
    let mut hardcoded_paths = BTreeSet::new();
    let mut project_templates = Vec::new();

    for f in &manifest.files {
        let Some(bytes) = files_map.get(&f.path) else {
            continue;
        };
        if let Ok(rel) = validate_zip_entry_path(&f.path) {
            let dst = resolve_bundle_import_dst(existing_target_dir, "shared", &f.category, &rel);
            if dst.exists() {
                conflicts.push(f.path.clone());
            }
        }
        if let Ok(txt) = std::str::from_utf8(bytes) {
            for hp in find_hardcoded_user_paths(txt) {
                hardcoded_paths.insert(hp);
            }
            if f.category == "projects" {
                if let Ok(pv) = serde_json::from_str::<Value>(txt) {
                    let uri = extract_project_folder_uri(&pv);
                    let name = pv.get("name").and_then(|v| v.as_str()).unwrap_or(&f.path).to_string();
                    let id = pv.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
                    let local_path = folder_uri_to_local_path(&uri);
                    let exists = !local_path.is_empty() && Path::new(&local_path).is_dir();
                    project_templates.push(BundleProjectWarning {
                        manifest_path: f.path.clone(),
                        project_id: id,
                        name,
                        original_path: local_path,
                        missing_locally: !exists,
                        has_userprofile_path: !find_hardcoded_user_paths(&uri).is_empty(),
                    });
                }
            }
        }
    }

    let has_valid_theme = manifest
        .files
        .iter()
        .any(|f| f.category == "theme" && f.path == "theme/theme.agy-theme.json")
        && files_map.contains_key("theme/theme.agy-theme.json");

    Ok(BundleInspectReport {
        source_path: source_path.to_string_lossy().to_string(),
        schema: manifest.schema,
        created_at: manifest.created_at,
        app_version: manifest.app_version,
        sha256_verified: sha256_errors.is_empty(),
        sha256_errors,
        file_count: manifest.files.len(),
        has_theme: has_valid_theme,
        presets: manifest.presets,
        conflicts,
        mcp_secret_placeholders: manifest.mcp_secret_placeholders,
        hardcoded_user_paths: hardcoded_paths.into_iter().collect(),
        project_templates,
        files: manifest.files,
    })
}

pub fn import_agy_bundle(antigravity_dir: &str, opts: BundleImportOptions) -> Result<BundleImportResult, String> {
    ensure_antigravity_stopped(antigravity_dir)?;
    let vault_dir = resolve_shared_vault_dir();
    let cfg_dir = patcher::resolve_active_config_dir()?;
    let acc_file = resolve_accounts_file();
    let target_dir = if opts.target == "shared" || opts.target.trim().is_empty() {
        vault_dir.clone()
    } else {
        let tid = sanitize_id(&opts.target);
        read_accounts_list_from_file(acc_file.as_deref())
            .into_iter()
            .find(|a| sanitize_id(a.get("id").and_then(|v| v.as_str()).unwrap_or("")) == tid)
            .map(|a| resolve_profile_gemini_dir(&a, &tid))
            .ok_or_else(|| format!("Профиль '{}' не найден", opts.target))?
    };
    import_agy_bundle_in_dirs(&target_dir, &vault_dir, &cfg_dir, &opts)
}

pub fn import_agy_bundle_in_dirs(
    target_dir: &Path,
    vault_dir: &Path,
    cfg_dir: &Path,
    opts: &BundleImportOptions,
) -> Result<BundleImportResult, String> {
    let (manifest, files_map, sha256_errors) = read_and_verify_bundle_archive(Path::new(&opts.source_path))?;
    if !sha256_errors.is_empty() {
        return Err(format!(
            "Проверка целостности архива не пройдена: {}",
            sha256_errors.join("; ")
        ));
    }

    let mut imported_files = 0usize;
    let mut skipped_files = 0usize;
    let mut overwritten_files = 0usize;
    let mut renamed_copies = 0usize;
    let mut skipped_unbound_projects = Vec::new();
    let mut theme_imported = false;

    for f in &manifest.files {
        let Some(raw) = files_map.get(&f.path) else { continue; };
        if !is_allowed_bundle_manifest_entry(&f.category, &f.path) {
            return Err(format!("Недопустимый файл в архиве: {}", f.path));
        }
        if f.path == "theme/theme.agy-theme.json" {
            if opts.import_theme {
                validate_bundle_theme_bytes(raw)?;
                let tmp_theme = cfg_dir.join(".bundle_theme_import.agy-theme.json");
                asar::atomic_write_bytes_with_mode(&tmp_theme, raw, 0o600)?;
                let res = patcher::import_settings_bundle_in_dir(cfg_dir, &tmp_theme);
                let _ = fs::remove_file(&tmp_theme);
                res?;
                theme_imported = true;
            }
            continue;
        }

        let clean_rel = validate_zip_entry_path(&f.path)?;
        let mut bytes_to_write = raw.clone();

        if f.category == "projects" {
            if let Ok(mut pv) = serde_json::from_slice::<Value>(raw) {
                let rebound = opts.project_rebinds.get(&f.path).map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
                if let Some(new_folder) = rebound {
                    let uri = format!("file:///{}", new_folder.replace('\\', "/").trim_start_matches('/'));
                    if let Some(obj) = pv.as_object_mut() {
                        obj.insert("folderUri".to_string(), json!(uri));
                    }
                    bytes_to_write = serde_json::to_vec_pretty(&strip_identity_keys_json(pv)).unwrap_or(raw.clone());
                } else {
                    let uri = extract_project_folder_uri(&pv);
                    let local = folder_uri_to_local_path(&uri);
                    if local.is_empty() || !Path::new(&local).is_dir() {
                        skipped_unbound_projects.push(f.path.clone());
                        skipped_files += 1;
                        continue;
                    }
                }
            }
        }

        let mut dst = resolve_bundle_import_dst(target_dir, &opts.target, &f.category, &clean_rel);

        if f.path.to_ascii_lowercase().ends_with("mcp_config.json") {
            let (scrubbed, _) = sanitize_mcp_config_bytes(&bytes_to_write);
            bytes_to_write = if opts.preserve_existing_mcp_secrets && dst.is_file() {
                if let Ok(existing) = fs::read(&dst) {
                    merge_preserving_mcp_secrets(&existing, &scrubbed)
                } else {
                    scrubbed
                }
            } else {
                scrubbed
            };
        }

        if dst.exists() {
            match opts.conflict_strategy.as_str() {
                "overwrite" => {
                    overwritten_files += 1;
                }
                "copy" => {
                    let stem = dst.file_stem().and_then(|s| s.to_str()).unwrap_or("item");
                    let ext = dst.extension().and_then(|s| s.to_str()).unwrap_or("");
                    let parent = dst.parent().unwrap_or(target_dir);
                    let mut candidate = if ext.is_empty() {
                        parent.join(format!("{stem}_copy"))
                    } else {
                        parent.join(format!("{stem}_copy.{ext}"))
                    };
                    let mut idx = 2usize;
                    while candidate.exists() {
                        candidate = if ext.is_empty() {
                            parent.join(format!("{stem}_copy_{idx}"))
                        } else {
                            parent.join(format!("{stem}_copy_{idx}.{ext}"))
                        };
                        idx += 1;
                    }
                    dst = candidate;
                    renamed_copies += 1;
                }
                _ => {
                    skipped_files += 1;
                    continue;
                }
            }
        }

        asar::atomic_write_bytes_with_mode(&dst, &bytes_to_write, 0o600)?;
        imported_files += 1;
    }

    if !manifest.presets.is_empty() {
        let mut vm = read_vault_manifest_value(vault_dir);
        if vm.get("presets").and_then(|v| v.as_object()).is_none() {
            vm["presets"] = json!({});
        }
        if let Some(po) = vm["presets"].as_object_mut() {
            for pr in &manifest.presets {
                let id = sanitize_id(&pr.id);
                if id.is_empty() { continue; }
                if !po.contains_key(&id) || opts.conflict_strategy == "overwrite" {
                    po.insert(id, serde_json::to_value(pr).unwrap_or(json!({})));
                }
            }
        }
        let vm_bytes = serde_json::to_vec_pretty(&vm).unwrap_or_default();
        asar::atomic_write_bytes_with_mode(&vault_dir.join("agy_vault_manifest.json"), &vm_bytes, 0o600)?;
    }

    Ok(BundleImportResult {
        imported_files,
        skipped_files,
        overwritten_files,
        renamed_copies,
        skipped_unbound_projects,
        mcp_placeholders_warning: manifest.mcp_secret_placeholders > 0,
        theme_imported,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_tmp(tag: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!("agy_bundles_test_{tag}_{}", std::process::id()));
        let _ = fs::remove_dir_all(&p);
        fs::create_dir_all(&p).unwrap();
        p
    }

    #[test]
    fn zip_slip_symlink_and_zip_bomb_limits_are_blocked() {
        assert!(validate_zip_entry_path("../evil.txt").is_err());
        assert!(validate_zip_entry_path("a\\b.txt").is_err());
        assert!(validate_zip_entry_path("/etc/passwd").is_err());
        assert!(validate_zip_entry_path("C:/secret.txt").is_err());

        let tmp = make_tmp("sec");
        let zip_fp = tmp.join("evil.agy-bundle.zip");
        {
            let file = File::create(&zip_fp).unwrap();
            let mut zw = ZipWriter::new(file);
            let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
            zw.start_file("../escape.txt", opts).unwrap();
            zw.write_all(b"pwn").unwrap();
            zw.finish().unwrap();
        }
        assert!(inspect_agy_bundle_in_dir(&zip_fp, &tmp).is_err(), "Zip Slip entry must be rejected");

        // Oversized uncompressed entry > 16MB triggers OOM/zip-bomb guard
        let bomb_fp = tmp.join("bomb.agy-bundle.zip");
        {
            let file = File::create(&bomb_fp).unwrap();
            let mut zw = ZipWriter::new(file);
            let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
            zw.start_file("bundle_manifest.json", opts).unwrap();
            zw.write_all(br#"{"schema":"ave-maria-agy-bundle-v1","createdAt":"2026-01-01","appVersion":"2.36.0","files":[]}"#).unwrap();
            zw.start_file("rules/big.md", opts).unwrap();
            zw.write_all(&vec![b'A'; (MAX_ENTRY_UNCOMPRESSED_BYTES as usize) + 128]).unwrap();
            zw.finish().unwrap();
        }
        assert!(inspect_agy_bundle_in_dir(&bomb_fp, &tmp).is_err(), "Oversized entry must be rejected");

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn export_excludes_identity_artifacts_masks_secrets_and_verifies_sha256_roundtrip() {
        let tmp = make_tmp("roundtrip");
        let vault = tmp.join("vault");
        let cfg = tmp.join("cfg");
        let prof = tmp.join("prof_src");
        let dst_vault = tmp.join("dst_vault");
        let dst_cfg = tmp.join("dst_cfg");
        fs::create_dir_all(vault.join("rules")).unwrap();
        fs::create_dir_all(&cfg).unwrap();
        fs::create_dir_all(prof.join("conversations")).unwrap();
        fs::create_dir_all(&dst_vault).unwrap();
        fs::create_dir_all(&dst_cfg).unwrap();

        fs::write(vault.join("rules/GEMINI.md"), "# Keep it clean\n").unwrap();
        fs::write(
            vault.join("agy_vault_manifest.json"),
            r#"{"schema":"ave-maria-agy-vault-v1","profiles":{},"presets":{"starter":{"id":"starter","name":"Starter","rules":["rules/GEMINI.md"]}}}"#,
        )
        .unwrap();
        fs::write(cfg.join("agy_appearance.json"), r#"{"themeMode":"light","bgMode":"shader","privacyMode":true}"#).unwrap();

        // Forbidden artifacts & MCP secret must NOT leak cleanly into bundle
        fs::write(prof.join("installation_id"), "machine-secret-id").unwrap();
        fs::write(prof.join("antigravity_state.pbtxt"), "token_blob").unwrap();
        fs::write(prof.join("conversations/chat1.json"), "private").unwrap();
        fs::write(prof.join("agy_usage_stats.json"), "stats").unwrap();
        fs::write(prof.join("test.dpapi"), "dpapi").unwrap();
        fs::write(
            prof.join("mcp_config.json"),
            r#"{"mcpServers":{"x":{"env":{"OPENAI_API_KEY":"sk-live-secret-token-value"}}}}"#,
        )
        .unwrap();

        let bundle_path = tmp.join("out.agy-bundle.zip");
        export_agy_bundle_in_dirs(&vault, &cfg, Some(&prof), &bundle_path, &BundleExportOptions {
            include_skills: true,
            include_rules: true,
            include_plugins: true,
            include_hooks: true,
            include_projects: true,
            include_mcp: true,
            include_theme: true,
            source_profile_id: Some("default".to_string()),
        })
        .unwrap();

        let rep = inspect_agy_bundle_in_dir(&bundle_path, &dst_vault).unwrap();
        assert!(rep.sha256_verified, "SHA-256 verification must pass");
        assert!(rep.has_theme, "Theme preset must be bundled");
        assert_eq!(rep.presets.len(), 1);
        assert_eq!(rep.presets[0].id, "starter");
        assert!(rep.mcp_secret_placeholders >= 1);
        assert!(!rep.files.iter().any(|f| {
            f.path.contains("installation_id")
                || f.path.contains("antigravity_state")
                || f.path.contains("conversations")
                || f.path.contains("agy_usage_stats")
                || f.path.ends_with(".dpapi")
        }));

        let res = import_agy_bundle_in_dirs(&dst_vault, &dst_vault, &dst_cfg, &BundleImportOptions {
            source_path: bundle_path.to_string_lossy().to_string(),
            target: "shared".to_string(),
            conflict_strategy: "overwrite".to_string(),
            import_theme: true,
            preserve_existing_mcp_secrets: true,
            project_rebinds: BTreeMap::new(),
        })
        .unwrap();
        assert!(res.theme_imported);
        assert!(res.mcp_placeholders_warning);
        let dst_mcp = fs::read_to_string(dst_vault.join("mcp_config.json")).unwrap();
        assert!(dst_mcp.contains(MCP_SECRET_PLACEHOLDER) && !dst_mcp.contains("sk-live-secret-token-value"));
        let dst_app: Value = serde_json::from_str(&fs::read_to_string(dst_cfg.join("agy_appearance.json")).unwrap()).unwrap();
        assert_eq!(dst_app["bgMode"], "shader");
        assert_eq!(dst_app["themeMode"], "light");

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn tamper_with_file_inside_bundle_fails_sha256_verification() {
        let tmp = make_tmp("tamper");
        let zip_fp = tmp.join("bad.agy-bundle.zip");
        {
            let file = File::create(&zip_fp).unwrap();
            let mut zw = ZipWriter::new(file);
            let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
            let manifest = BundleManifest {
                schema: BUNDLE_SCHEMA.to_string(),
                created_at: "2026-01-01".to_string(),
                app_version: "2.36.0".to_string(),
                presets: vec![],
                mcp_secret_placeholders: 0,
                files: vec![BundleManifestFileEntry {
                    path: "rules/GEMINI.md".to_string(),
                    sha256: "0".repeat(64),
                    bytes: 4,
                    category: "rules".to_string(),
                }],
            };
            zw.start_file("bundle_manifest.json", opts).unwrap();
            zw.write_all(&serde_json::to_vec(&manifest).unwrap()).unwrap();
            zw.start_file("rules/GEMINI.md", opts).unwrap();
            zw.write_all(b"evil").unwrap();
            zw.finish().unwrap();
        }
        let rep = inspect_agy_bundle_in_dir(&zip_fp, &tmp).unwrap();
        assert!(!rep.sha256_verified, "Tampered SHA-256 must fail verification");
        assert!(import_agy_bundle_in_dirs(&tmp, &tmp, &tmp, &BundleImportOptions {
            source_path: zip_fp.to_string_lossy().to_string(),
            target: "shared".to_string(),
            conflict_strategy: "skip".to_string(),
            import_theme: false,
            preserve_existing_mcp_secrets: true,
            project_rebinds: BTreeMap::new(),
        }).is_err());

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn rejects_theme_schema_confusion_and_non_allowlisted_bundle_paths() {
        assert!(!is_allowed_bundle_manifest_entry("rules", "agy_vault_manifest.json"));
        assert!(!is_allowed_bundle_manifest_entry("skills", "antigravity/evil.json"));
        assert!(!is_allowed_bundle_manifest_entry("theme", "theme/other.json"));
        assert!(is_allowed_bundle_manifest_entry("theme", "theme/theme.agy-theme.json"));

        let tmp = make_tmp("schema_confusion");
        let zip_fp = tmp.join("bad_theme.agy-bundle.zip");
        let theme_payload = br#"{"schema":"ave-maria-agy-settings-v1","modules":{"accounts":false},"appearance":{"themeMode":"dark"}}"#;
        {
            let file = File::create(&zip_fp).unwrap();
            let mut zw = ZipWriter::new(file);
            let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
            let manifest = BundleManifest {
                schema: BUNDLE_SCHEMA.to_string(),
                created_at: "2026-01-01".to_string(),
                app_version: "2.36.0".to_string(),
                presets: vec![],
                mcp_secret_placeholders: 0,
                files: vec![BundleManifestFileEntry {
                    path: "theme/theme.agy-theme.json".to_string(),
                    sha256: sha256_hex(theme_payload),
                    bytes: theme_payload.len() as u64,
                    category: "theme".to_string(),
                }],
            };
            zw.start_file("bundle_manifest.json", opts).unwrap();
            zw.write_all(&serde_json::to_vec(&manifest).unwrap()).unwrap();
            zw.start_file("theme/theme.agy-theme.json", opts).unwrap();
            zw.write_all(theme_payload).unwrap();
            zw.finish().unwrap();
        }
        assert!(inspect_agy_bundle_in_dir(&zip_fp, &tmp).is_err());
        assert!(import_agy_bundle_in_dirs(&tmp, &tmp, &tmp, &BundleImportOptions {
            source_path: zip_fp.to_string_lossy().to_string(),
            target: "shared".to_string(),
            conflict_strategy: "overwrite".to_string(),
            import_theme: true,
            preserve_existing_mcp_secrets: true,
            project_rebinds: BTreeMap::new(),
        }).is_err());

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn profile_mcp_import_preserves_secrets_uri_decode_project_resources_and_copy_suffix() {
        let tmp = make_tmp("profile_mcp_proj_copy");
        let src_vault = tmp.join("src_vault");
        let src_prof = tmp.join("src_prof");
        let dst_prof = tmp.join("dst_prof");
        let dst_vault = tmp.join("dst_vault");
        let cfg_dir = tmp.join("cfg");
        let proj_dir = tmp.join("My Project");
        fs::create_dir_all(src_vault.join("rules")).unwrap();
        fs::create_dir_all(&src_prof).unwrap();
        fs::create_dir_all(dst_prof.join("config")).unwrap();
        fs::create_dir_all(&dst_vault).unwrap();
        fs::create_dir_all(&cfg_dir).unwrap();
        fs::create_dir_all(&proj_dir).unwrap();

        fs::write(
            src_prof.join("mcp_config.json"),
            r#"{"mcpServers":{"srv":{"env":{"API_KEY":"new-bundle-secret"}}}}"#,
        )
        .unwrap();
        fs::write(
            dst_prof.join("mcp_config.json"),
            r#"{"mcpServers":{"srv":{"env":{"API_KEY":"existing-local-secret"}}}}"#,
        )
        .unwrap();

        let encoded_uri = format!(
            "file:///{}",
            proj_dir.to_string_lossy().replace('\\', "/").trim_start_matches('/').replace(' ', "%20")
        );
        let proj_json = serde_json::json!({
            "id": "p_res",
            "name": "Encoded Space Project",
            "projectResources": {
                "resources": [{ "workspaceFolder": { "folderUri": encoded_uri } }]
            }
        });
        fs::create_dir_all(src_vault.join("projects")).unwrap();
        fs::write(src_vault.join("projects/p_res.json"), serde_json::to_vec(&proj_json).unwrap()).unwrap();
        fs::write(src_vault.join("rules/GEMINI.md"), b"# Rule\n").unwrap();

        let bundle_fp = tmp.join("prof.agy-bundle.zip");
        export_agy_bundle_in_dirs(
            &src_vault,
            &cfg_dir,
            Some(src_prof.as_path()),
            &bundle_fp,
            &BundleExportOptions {
                include_skills: false,
                include_rules: true,
                include_plugins: false,
                include_hooks: false,
                include_projects: true,
                include_mcp: true,
                include_theme: false,
                source_profile_id: None,
            },
        )
        .unwrap();

        let rep = inspect_agy_bundle_in_dir(&bundle_fp, &dst_vault).unwrap();
        assert_eq!(rep.project_templates.len(), 1);
        assert!(!rep.project_templates[0].missing_locally, "Percent-encoded projectResources folderUri must resolve to existing local dir");

        let imp_res = import_agy_bundle_in_dirs(
            &dst_prof,
            &dst_vault,
            &cfg_dir,
            &BundleImportOptions {
                source_path: bundle_fp.to_string_lossy().to_string(),
                target: "acc_test".to_string(),
                conflict_strategy: "overwrite".to_string(),
                import_theme: false,
                preserve_existing_mcp_secrets: true,
                project_rebinds: BTreeMap::new(),
            },
        )
        .unwrap();
        assert!(imp_res.skipped_unbound_projects.is_empty(), "projectResources project must import cleanly");
        assert!(dst_prof.join("config/projects/p_res.json").is_file());
        let merged_mcp = fs::read_to_string(dst_prof.join("mcp_config.json")).unwrap();
        assert!(merged_mcp.contains("existing-local-secret"), "preserve_existing_mcp_secrets must keep live key at <profile>/mcp_config.json");
        assert!(!dst_prof.join("mcp/mcp_config.json").exists(), "Must NOT write into wrong mcp/mcp_config.json subdir");

        // Repeated copy imports must create _copy and _copy_2 without overwriting
        import_agy_bundle_in_dirs(
            &dst_prof,
            &dst_vault,
            &cfg_dir,
            &BundleImportOptions {
                source_path: bundle_fp.to_string_lossy().to_string(),
                target: "acc_test".to_string(),
                conflict_strategy: "copy".to_string(),
                import_theme: false,
                preserve_existing_mcp_secrets: false,
                project_rebinds: BTreeMap::new(),
            },
        )
        .unwrap();
        import_agy_bundle_in_dirs(
            &dst_prof,
            &dst_vault,
            &cfg_dir,
            &BundleImportOptions {
                source_path: bundle_fp.to_string_lossy().to_string(),
                target: "acc_test".to_string(),
                conflict_strategy: "copy".to_string(),
                import_theme: false,
                preserve_existing_mcp_secrets: false,
                project_rebinds: BTreeMap::new(),
            },
        )
        .unwrap();
        assert!(dst_prof.join("config/GEMINI_copy.md").is_file());
        assert!(dst_prof.join("config/GEMINI_copy_2.md").is_file());

        let _ = fs::remove_dir_all(&tmp);
    }
}
