//! Offline & live Accounts + Smart Network Engine management for Ave Maria Patcher.
//! Shares exact on-disk schemas with `agyAccounts.js`, `agyWinUserIsolation.js`, and `wallpaperEngine.js`:
//!   - `<appData>/agy_accounts.json` (+ `.bak`, 0o600 on Unix)
//!   - `<appData>/Antigravity/agy_network.json` (0o600 on Unix)
//!   - `<appData>/Antigravity/agy_appearance.json` (`accountStartupMode`, `primaryAccountId`)

use crate::asar;
use crate::binary_patch::{self, ExternalUnlockerConflict};
use crate::ls_log::{self, NetworkTelemetryDto};
use crate::patcher;
use crate::system;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::fs;
use std::io::Write;
use std::net::{Ipv4Addr, Ipv6Addr};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{SystemTime, UNIX_EPOCH};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

const ACCOUNTS_DATA_ROOT_WIN: &str = r"C:\ProgramData\AntigravityAccounts";
const ALLOWED_PROXY_PROTOCOLS: &[&str] = &[
    "http", "https", "socks", "socks5", "socks5h", "socks4", "socks4a",
];

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AccountSummary {
    pub id: String,
    pub custom_label: String,
    pub display_name: String,
    pub email: String,
    pub tier: String,
    pub isolation_mode: String,
    pub isolated: bool,
    pub win_user: String,
    pub gemini_dir: String,
    pub isolation_ready: bool,
    pub proxy_mode: String,
    pub proxy_redacted_url: String,
    pub has_proxy_url: bool,
    pub has_proxy_auth: bool,
    pub created_at: u64,
    pub last_used_at: u64,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AccountsOverview {
    pub accounts: Vec<AccountSummary>,
    pub startup_mode: String,
    pub primary_account_id: String,
    pub platform: String,
    pub running_antigravity: bool,
}

fn default_true() -> bool {
    true
}

fn default_false() -> bool {
    false
}

fn default_provider_order() -> Vec<String> {
    vec!["dns-ai.ru".to_string(), "custom".to_string()]
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct NetworkConfigDto {
    pub enabled: bool,
    pub mode: String,
    pub custom_proxy_url: String,
    pub custom_proxy_redacted: String,
    pub has_custom_proxy_auth: bool,
    pub has_custom_proxy: bool,
    #[serde(default = "default_true")]
    pub bypass400: bool,
    #[serde(default = "default_true")]
    pub login_unlock: bool,
    #[serde(default = "default_false")]
    pub dns_ai_enabled: bool,
    #[serde(default = "default_false")]
    pub dns_rotation: bool,
    #[serde(default)]
    pub custom_dns_servers: Vec<String>,
    #[serde(default = "default_provider_order")]
    pub dns_provider_order: Vec<String>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct DetectedRouteDto {
    pub kind: String,
    pub label: String,
    pub proxy_url: String,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct DnsAiCacheDto {
    pub serial: u64,
    pub endpoints_count: usize,
    pub updated_at: u64,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct NetworkOverview {
    pub config: NetworkConfigDto,
    pub detected_route: DetectedRouteDto,
    pub service_state: String, // "active" | "bypass_off" | "conflict" | "stopped"
    pub external_conflict: ExternalUnlockerConflict,
    pub telemetry: NetworkTelemetryDto,
    pub dns_ai_cache: DnsAiCacheDto,
    pub platform: String,
}

#[derive(Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct SaveNetworkRequest {
    pub enabled: Option<bool>,
    pub mode: Option<String>,
    pub custom_proxy_url: Option<String>,
    pub keep_existing_proxy: Option<bool>,
    pub bypass400: Option<bool>,
    pub login_unlock: Option<bool>,
    pub dns_ai_enabled: Option<bool>,
    pub dns_rotation: Option<bool>,
    pub custom_dns_servers: Option<Vec<String>>,
    pub dns_provider_order: Option<Vec<String>>,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AccountProxyDraft {
    pub proxy_mode: String,
    pub proxy_url: Option<String>,
    pub keep_existing_url: Option<bool>,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct TestNetworkRequest {
    pub account_id: Option<String>,
    pub network_config: Option<SaveNetworkRequest>,
    pub account_proxy: Option<AccountProxyDraft>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct NetworkTestResult {
    pub ok: bool,
    #[serde(default)]
    pub reachable: bool,
    #[serde(default)]
    pub blocked: bool,
    #[serde(default)]
    pub latency_ms: u64,
    #[serde(default)]
    pub status_code: u16,
    #[serde(default)]
    pub route_kind: String,
    #[serde(default)]
    pub route_label: String,
    #[serde(default)]
    pub resolved_proxy: String,
    #[serde(default)]
    pub error: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ParsedProxy {
    pub canonical_url: String,
    pub redacted_url: String,
    pub has_auth: bool,
    pub protocol: String,
    pub host_port: String,
}

fn current_platform() -> &'static str {
    #[cfg(windows)]
    {
        "win32"
    }
    #[cfg(target_os = "macos")]
    {
        "darwin"
    }
    #[cfg(target_os = "linux")]
    {
        "linux"
    }
    #[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
    {
        "other"
    }
}

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn get_app_data_root() -> Result<PathBuf, String> {
    let cfg_dir = system::get_antigravity_config_dir()
        .ok_or_else(|| "Не удалось определить каталог настроек пользователя.".to_string())?;
    cfg_dir
        .parent()
        .map(Path::to_path_buf)
        .ok_or_else(|| "Не удалось определить корневой каталог AppData.".to_string())
}

fn get_shared_app_dir() -> Result<PathBuf, String> {
    system::get_antigravity_config_dir()
        .ok_or_else(|| "Не удалось определить каталог настроек Antigravity.".to_string())
}

fn accounts_file_in(app_data: &Path) -> PathBuf {
    app_data.join("agy_accounts.json")
}

fn network_file_in(shared_dir: &Path) -> PathBuf {
    shared_dir.join("agy_network.json")
}

fn appearance_file_in(shared_dir: &Path) -> PathBuf {
    shared_dir.join("agy_appearance.json")
}

pub fn sanitize_id(raw: &str) -> String {
    let s: String = raw
        .trim()
        .to_lowercase()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
        .collect();
    if s.is_empty() {
        "default".to_string()
    } else {
        s
    }
}

pub fn normalize_requested_id(raw: &str) -> Option<String> {
    let id = raw.trim().to_lowercase();
    if id.is_empty() {
        return None;
    }
    if id
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    {
        Some(id)
    } else {
        None
    }
}

fn has_forbidden_url_chars(s: &str) -> bool {
    s.chars().any(|c| {
        matches!(
            c,
            '\r' | '\n' | '\t' | ' ' | '"' | '\'' | '`' | '\\' | '<' | '>' | '|' | ';' | '&'
        )
    })
}

fn is_valid_hostname_or_ip(host: &str) -> bool {
    let clean = host.trim().trim_start_matches('[').trim_end_matches(']');
    if clean.is_empty() || clean.len() > 253 || has_forbidden_url_chars(clean) {
        return false;
    }
    if clean.parse::<Ipv4Addr>().is_ok() || clean.parse::<Ipv6Addr>().is_ok() {
        return true;
    }
    let bytes = clean.as_bytes();
    if !bytes.first().map(|b| b.is_ascii_alphanumeric()).unwrap_or(false)
        || !bytes.last().map(|b| b.is_ascii_alphanumeric()).unwrap_or(false)
    {
        return false;
    }
    clean
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
}

/// Validates and parses HTTP/HTTPS/SOCKS5/SOCKS4 proxy URLs identically to `agyWinUserIsolation.parseProxyUrl`.
pub fn parse_proxy_url(raw: &str) -> Option<ParsedProxy> {
    let s = raw.trim();
    if s.is_empty() || s.len() > 512 || has_forbidden_url_chars(s) {
        return None;
    }

    let (proto_raw, rest) = if let Some(idx) = s.find("://") {
        let scheme = s[..idx].to_lowercase();
        if !ALLOWED_PROXY_PROTOCOLS.contains(&scheme.as_str()) {
            return None;
        }
        (scheme, &s[idx + 3..])
    } else {
        // Bare syntax requires explicit `:port`
        let colon = s.rfind(':')?;
        let port_part = &s[colon + 1..];
        if port_part.is_empty() || !port_part.chars().all(|c| c.is_ascii_digit()) {
            return None;
        }
        ("http".to_string(), s)
    };

    // Strip any path/query/fragment after authority
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    if authority.is_empty() {
        return None;
    }

    let (userinfo, hostport) = match authority.rfind('@') {
        Some(idx) => (Some(&authority[..idx]), &authority[idx + 1..]),
        None => (None, authority),
    };
    if hostport.is_empty() {
        return None;
    }

    let (host, port_opt) = if hostport.starts_with('[') {
        let end = hostport.find(']')?;
        let h = &hostport[1..end];
        let after = &hostport[end + 1..];
        let p = if after.is_empty() {
            None
        } else if let Some(ps) = after.strip_prefix(':') {
            Some(ps.parse::<u16>().ok()?)
        } else {
            return None;
        };
        (h.to_string(), p)
    } else if let Some(colon) = hostport.rfind(':') {
        let h = &hostport[..colon];
        let ps = &hostport[colon + 1..];
        let p = ps.parse::<u16>().ok()?;
        (h.to_string(), Some(p))
    } else {
        (hostport.to_string(), None)
    };

    if !is_valid_hostname_or_ip(&host) {
        return None;
    }

    let proto = if proto_raw == "socks" {
        "socks5".to_string()
    } else {
        proto_raw
    };
    let default_port: u16 = if proto == "https" {
        443
    } else if proto.starts_with("socks") {
        1080
    } else {
        80
    };
    let port = port_opt.unwrap_or(default_port);
    if port == 0 {
        return None;
    }

    let clean_host = host.trim().to_lowercase();
    let formatted_hp = if clean_host.contains(':') {
        format!("[{clean_host}]:{port}")
    } else {
        format!("{clean_host}:{port}")
    };

    let has_auth = userinfo.map(|u| !u.is_empty()).unwrap_or(false);
    let canonical_url = if let Some(u) = userinfo.filter(|u| !u.is_empty()) {
        format!("{proto}://{u}@{formatted_hp}")
    } else {
        format!("{proto}://{formatted_hp}")
    };
    let redacted_url = if has_auth {
        format!("{proto}://***@{formatted_hp}")
    } else {
        format!("{proto}://{formatted_hp}")
    };

    Some(ParsedProxy {
        canonical_url,
        redacted_url,
        has_auth,
        protocol: proto,
        host_port: formatted_hp,
    })
}

fn default_account_object() -> Map<String, Value> {
    let now = now_millis();
    let mut m = Map::new();
    m.insert("id".into(), Value::String("default".into()));
    m.insert("customLabel".into(), Value::String(String::new()));
    m.insert("displayName".into(), Value::String(String::new()));
    m.insert("email".into(), Value::String(String::new()));
    m.insert("avatar".into(), Value::String(String::new()));
    m.insert("isolationMode".into(), Value::String("native".into()));
    m.insert("winUser".into(), Value::String(String::new()));
    m.insert("geminiDir".into(), Value::String(String::new()));
    m.insert("proxyMode".into(), Value::String("inherit".into()));
    m.insert("proxyUrl".into(), Value::String(String::new()));
    m.insert("tier".into(), Value::Null);
    m.insert("quotas".into(), Value::Array(Vec::new()));
    m.insert("quotaUpdatedAt".into(), json!(0));
    m.insert("createdAt".into(), json!(now));
    m.insert("lastUsedAt".into(), json!(now));
    m
}

fn read_accounts_raw_from(app_data: &Path) -> Vec<Map<String, Value>> {
    let primary = accounts_file_in(app_data);
    let backup = PathBuf::from(format!("{}.bak", primary.display()));
    let mut parsed_list: Option<Vec<Map<String, Value>>> = None;

    for candidate in [&primary, &backup] {
        if !candidate.exists() {
            continue;
        }
        if let Ok(raw) = fs::read_to_string(candidate) {
            if let Ok(Value::Array(arr)) = serde_json::from_str::<Value>(&raw) {
                let items: Vec<Map<String, Value>> = arr
                    .into_iter()
                    .filter_map(|v| match v {
                        Value::Object(m) if m.get("id").and_then(Value::as_str).is_some() => {
                            Some(m)
                        }
                        _ => None,
                    })
                    .collect();
                parsed_list = Some(items);
                break;
            }
        }
    }

    let mut list = parsed_list.unwrap_or_default();
    if !list
        .iter()
        .any(|m| m.get("id").and_then(Value::as_str) == Some("default"))
    {
        list.insert(0, default_account_object());
    }
    list
}

fn write_accounts_raw_to(app_data: &Path, list: &[Map<String, Value>]) -> Result<(), String> {
    let primary = accounts_file_in(app_data);
    let backup = PathBuf::from(format!("{}.bak", primary.display()));
    if primary.exists() {
        if let Ok(prev) = fs::read(&primary) {
            let _ = asar::atomic_write_bytes_with_mode(&backup, &prev, 0o600);
            system::chown_if_sudo(&backup);
        }
    }
    let val = Value::Array(list.iter().cloned().map(Value::Object).collect());
    let bytes = serde_json::to_vec_pretty(&val)
        .map_err(|e| format!("Ошибка сериализации agy_accounts.json: {e}"))?;
    asar::atomic_write_bytes_with_mode(&primary, &bytes, 0o600)?;
    system::chown_if_sudo(&primary);
    Ok(())
}

fn is_account_isolated_map(m: &Map<String, Value>) -> bool {
    let id = m.get("id").and_then(Value::as_str).unwrap_or("default");
    if id != "default" {
        return true;
    }
    let mode = m
        .get("isolationMode")
        .and_then(Value::as_str)
        .unwrap_or("native")
        .trim()
        .to_lowercase();
    mode != "native"
}

fn check_isolation_ready(shared_dir: &Path, id: &str, isolated: bool, mode: &str, win_user: &str) -> bool {
    if !isolated {
        return true;
    }
    #[cfg(windows)]
    {
        if mode == "winuser" {
            if win_user.trim().is_empty() {
                return false;
            }
            let cred = shared_dir
                .join("agy_winuser_creds")
                .join(format!("{}.dpapi", sanitize_id(id)));
            let gdir = PathBuf::from(ACCOUNTS_DATA_ROOT_WIN)
                .join(sanitize_id(id))
                .join(".gemini");
            return cred.exists() && gdir.exists();
        }
        true
    }
    #[cfg(not(windows))]
    {
        let _ = (shared_dir, id, mode, win_user);
        true
    }
}

fn summarize_account(shared_dir: &Path, m: &Map<String, Value>) -> AccountSummary {
    let id = sanitize_id(m.get("id").and_then(Value::as_str).unwrap_or("default"));
    let isolated = is_account_isolated_map(m);
    let raw_mode = m
        .get("isolationMode")
        .and_then(Value::as_str)
        .unwrap_or(if id == "default" { "native" } else { "winuser" })
        .trim()
        .to_lowercase();
    let isolation_mode = if !isolated {
        "native".to_string()
    } else if raw_mode.is_empty() {
        #[cfg(windows)]
        {
            "winuser".to_string()
        }
        #[cfg(not(windows))]
        {
            "profile".to_string()
        }
    } else {
        raw_mode
    };
    let win_user = m
        .get("winUser")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    let gemini_dir = m
        .get("geminiDir")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    let isolation_ready =
        check_isolation_ready(shared_dir, &id, isolated, &isolation_mode, &win_user);

    let raw_proxy_mode = m
        .get("proxyMode")
        .and_then(Value::as_str)
        .unwrap_or("inherit")
        .trim()
        .to_lowercase();
    let proxy_mode = match raw_proxy_mode.as_str() {
        "direct" | "custom" => raw_proxy_mode,
        _ => "inherit".to_string(),
    };
    let raw_proxy_url = m
        .get("proxyUrl")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    let parsed_proxy = if raw_proxy_url.is_empty() {
        None
    } else {
        parse_proxy_url(raw_proxy_url)
    };
    let has_proxy_url = parsed_proxy.is_some();
    let has_proxy_auth = parsed_proxy.as_ref().map(|p| p.has_auth).unwrap_or(false);
    let proxy_redacted_url = parsed_proxy
        .map(|p| p.redacted_url)
        .unwrap_or_default();

    let tier = match m.get("tier") {
        Some(Value::String(s)) => s.trim().to_string(),
        Some(Value::Object(obj)) => obj
            .get("name")
            .or_else(|| obj.get("label"))
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_string(),
        _ => String::new(),
    };

    AccountSummary {
        id,
        custom_label: m
            .get("customLabel")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_string(),
        display_name: m
            .get("displayName")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_string(),
        email: m
            .get("email")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_string(),
        tier,
        isolation_mode,
        isolated,
        win_user,
        gemini_dir,
        isolation_ready,
        proxy_mode,
        proxy_redacted_url,
        has_proxy_url,
        has_proxy_auth,
        created_at: m.get("createdAt").and_then(Value::as_u64).unwrap_or(0),
        last_used_at: m.get("lastUsedAt").and_then(Value::as_u64).unwrap_or(0),
    }
}

fn read_appearance_startup(shared_dir: &Path) -> (String, String) {
    let path = appearance_file_in(shared_dir);
    let mut mode = "picker".to_string();
    let mut primary = "default".to_string();
    if let Ok(raw) = fs::read_to_string(&path) {
        if let Ok(Value::Object(map)) = serde_json::from_str::<Value>(&raw) {
            if let Some(m) = map.get("accountStartupMode").and_then(Value::as_str) {
                if matches!(m, "picker" | "primary" | "last") {
                    mode = m.to_string();
                }
            }
            if let Some(p) = map.get("primaryAccountId").and_then(Value::as_str) {
                let norm = sanitize_id(p);
                if !norm.is_empty() {
                    primary = norm;
                }
            }
        }
    }
    (mode, primary)
}

pub fn get_accounts_overview() -> Result<AccountsOverview, String> {
    let app_data = get_app_data_root()?;
    let shared_dir = get_shared_app_dir()?;
    let list = read_accounts_raw_from(&app_data);
    let accounts: Vec<AccountSummary> = list
        .iter()
        .map(|m| summarize_account(&shared_dir, m))
        .collect();
    let (startup_mode, primary_account_id) = read_appearance_startup(&shared_dir);
    let running_antigravity = !system::get_running_processes().is_empty();
    Ok(AccountsOverview {
        accounts,
        startup_mode,
        primary_account_id,
        platform: current_platform().to_string(),
        running_antigravity,
    })
}

pub fn set_startup_mode(mode: &str, primary_account_id: Option<&str>) -> Result<AccountsOverview, String> {
    let clean_mode = mode.trim().to_lowercase();
    if !matches!(clean_mode.as_str(), "picker" | "primary" | "last") {
        return Err("invalid_startup_mode".to_string());
    }
    let shared_dir = get_shared_app_dir()?;
    let path = appearance_file_in(&shared_dir);
    let mut obj = if path.exists() {
        fs::read_to_string(&path)
            .ok()
            .and_then(|s| serde_json::from_str::<Map<String, Value>>(&s).ok())
            .unwrap_or_default()
    } else {
        Map::new()
    };
    obj.insert("accountStartupMode".into(), Value::String(clean_mode));
    if let Some(pid) = primary_account_id {
        if let Some(norm) = normalize_requested_id(pid) {
            obj.insert("primaryAccountId".into(), Value::String(norm));
        }
    }
    let bytes = serde_json::to_vec_pretty(&Value::Object(obj))
        .map_err(|e| format!("Ошибка сериализации agy_appearance.json: {e}"))?;
    asar::atomic_write_bytes(&path, &bytes)?;
    system::chown_if_sudo(&path);
    get_accounts_overview()
}

pub fn rename_account(id: &str, label: &str) -> Result<AccountsOverview, String> {
    let target_id = normalize_requested_id(id).ok_or_else(|| "invalid_account_id".to_string())?;
    let clean_label: String = label.trim().chars().take(48).collect();
    let app_data = get_app_data_root()?;
    let mut list = read_accounts_raw_from(&app_data);
    let mut found = false;
    for item in &mut list {
        if item.get("id").and_then(Value::as_str) == Some(target_id.as_str()) {
            item.insert("customLabel".into(), Value::String(clean_label.clone()));
            found = true;
            break;
        }
    }
    if !found {
        return Err("not_found".to_string());
    }
    write_accounts_raw_to(&app_data, &list)?;
    get_accounts_overview()
}

pub fn set_account_proxy(
    id: &str,
    proxy_mode: &str,
    proxy_url: &str,
    keep_existing_url: bool,
) -> Result<AccountsOverview, String> {
    let target_id = normalize_requested_id(id).ok_or_else(|| "invalid_account_id".to_string())?;
    let raw_mode = proxy_mode.trim().to_lowercase();
    if !matches!(raw_mode.as_str(), "inherit" | "direct" | "custom") {
        return Err("invalid_proxy_mode".to_string());
    }
    let app_data = get_app_data_root()?;
    let mut list = read_accounts_raw_from(&app_data);
    let idx = list
        .iter()
        .position(|m| m.get("id").and_then(Value::as_str) == Some(target_id.as_str()))
        .ok_or_else(|| "not_found".to_string())?;

    let existing_url = list[idx]
        .get("proxyUrl")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    let trimmed_input = proxy_url.trim();

    let next_url = if raw_mode == "custom" {
        if trimmed_input.is_empty() && keep_existing_url && !existing_url.is_empty() {
            parse_proxy_url(&existing_url)
                .ok_or_else(|| "invalid_proxy_url".to_string())?
                .canonical_url
        } else {
            parse_proxy_url(trimmed_input)
                .ok_or_else(|| "invalid_proxy_url".to_string())?
                .canonical_url
        }
    } else if keep_existing_url && trimmed_input.is_empty() {
        existing_url
    } else if !trimmed_input.is_empty() {
        parse_proxy_url(trimmed_input)
            .map(|p| p.canonical_url)
            .unwrap_or_default()
    } else {
        String::new()
    };

    list[idx].insert("proxyMode".into(), Value::String(raw_mode));
    list[idx].insert("proxyUrl".into(), Value::String(next_url));
    write_accounts_raw_to(&app_data, &list)?;
    get_accounts_overview()
}

// ===== Network Config (`agy_network.json`) =====

pub fn parse_custom_dns_token(raw: &str) -> Option<String> {
    let s = raw.trim();
    if s.is_empty() || s.len() > 512 || has_forbidden_url_chars(s) {
        return None;
    }
    let low = s.to_ascii_lowercase();
    if let Some(rest) = low.strip_prefix("https://") {
        let (authority, path_part) = match rest.find('/') {
            Some(idx) => (&rest[..idx], &s[8 + idx..]),
            None => (rest, "/dns-query"),
        };
        if authority.is_empty() || authority.contains('@') {
            return None;
        }
        let (host, port_opt) = if authority.starts_with('[') {
            let end = authority.find(']')?;
            let h = &authority[1..end];
            let after = &authority[end + 1..];
            let p = if after.is_empty() {
                None
            } else {
                Some(after.strip_prefix(':')?.parse::<u16>().ok()?)
            };
            (h, p)
        } else if let Some(colon) = authority.rfind(':') {
            (&authority[..colon], Some(authority[colon + 1..].parse::<u16>().ok()?))
        } else {
            (authority, None)
        };
        if port_opt == Some(0) || !is_valid_hostname_or_ip(host) {
            return None;
        }
        let clean_path = if path_part.is_empty() || path_part == "/" {
            "/dns-query"
        } else {
            path_part
        };
        return match port_opt {
            Some(p) if p != 443 => Some(format!("https://{host}:{p}{clean_path}")),
            _ => Some(format!("https://{host}{clean_path}")),
        };
    }

    if let Some(rest) = low.strip_prefix("tls://") {
        if rest.is_empty() || rest.contains('/') || rest.contains('@') {
            return None;
        }
        let (host, port_opt) = if rest.starts_with('[') {
            let end = rest.find(']')?;
            let h = &rest[1..end];
            let after = &rest[end + 1..];
            let p = if after.is_empty() {
                None
            } else {
                Some(after.strip_prefix(':')?.parse::<u16>().ok()?)
            };
            (h, p)
        } else if let Some(colon) = rest.rfind(':') {
            (&rest[..colon], Some(rest[colon + 1..].parse::<u16>().ok()?))
        } else {
            (rest, None)
        };
        if port_opt == Some(0) || !is_valid_hostname_or_ip(host) {
            return None;
        }
        return match port_opt {
            Some(p) if p != 853 => Some(format!("tls://{host}:{p}")),
            _ => Some(format!("tls://{host}")),
        };
    }

    // Bare IPv4 or IPv4:port
    if let Some(colon) = s.rfind(':') {
        let host = &s[..colon];
        let port: u16 = s[colon + 1..].parse().ok()?;
        if port == 0 || host.parse::<Ipv4Addr>().is_err() {
            return None;
        }
        return Some(if port == 53 {
            host.to_string()
        } else {
            format!("{host}:{port}")
        });
    }
    if s.parse::<Ipv4Addr>().is_ok() {
        return Some(s.to_string());
    }
    None
}

pub fn parse_custom_dns_list(items: &[String]) -> Result<Vec<String>, String> {
    let mut out = Vec::new();
    for entry in items {
        for tok in entry.split(|c: char| c.is_whitespace() || c == ',') {
            let t = tok.trim();
            if t.is_empty() {
                continue;
            }
            let norm = parse_custom_dns_token(t).ok_or_else(|| "invalid_custom_dns".to_string())?;
            if !out.contains(&norm) {
                out.push(norm);
            }
        }
    }
    Ok(out)
}

#[derive(Clone, Debug)]
struct RawNetworkConfig {
    enabled: bool,
    mode: String,
    custom_proxy_url: String,
    bypass400: bool,
    login_unlock: bool,
    dns_ai_enabled: bool,
    dns_rotation: bool,
    custom_dns_servers: Vec<String>,
    dns_provider_order: Vec<String>,
}

impl Default for RawNetworkConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            mode: "auto".to_string(),
            custom_proxy_url: String::new(),
            bypass400: true,
            login_unlock: true,
            dns_ai_enabled: false,
            dns_rotation: false,
            custom_dns_servers: Vec::new(),
            dns_provider_order: default_provider_order(),
        }
    }
}

fn sanitize_provider_order(raw: Option<&Vec<String>>) -> Vec<String> {
    let mut out = Vec::new();
    if let Some(items) = raw {
        for item in items {
            let n = item.trim().to_ascii_lowercase();
            if (n == "dns-ai.ru" || n == "custom") && !out.contains(&n) {
                out.push(n);
            }
        }
    }
    for def in ["dns-ai.ru", "custom"] {
        if !out.iter().any(|x| x == def) {
            out.push(def.to_string());
        }
    }
    out
}

fn read_network_raw_from(shared_dir: &Path) -> RawNetworkConfig {
    let path = network_file_in(shared_dir);
    let mut cfg = RawNetworkConfig::default();
    if let Ok(raw) = fs::read_to_string(&path) {
        if let Ok(Value::Object(m)) = serde_json::from_str::<Value>(&raw) {
            if let Some(en) = m.get("enabled").and_then(Value::as_bool) {
                cfg.enabled = en;
            }
            if let Some(mode) = m.get("mode").and_then(Value::as_str) {
                let lm = mode.trim().to_lowercase();
                if matches!(lm.as_str(), "auto" | "dns_ai" | "direct" | "custom") {
                    cfg.mode = lm;
                }
            }
            if let Some(px) = m.get("customProxyUrl").and_then(Value::as_str) {
                if let Some(p) = parse_proxy_url(px) {
                    cfg.custom_proxy_url = p.canonical_url;
                }
            }
            if let Some(v) = m.get("bypass400").and_then(Value::as_bool) {
                cfg.bypass400 = v;
            }
            if let Some(v) = m.get("loginUnlock").and_then(Value::as_bool) {
                cfg.login_unlock = v;
            }
            if let Some(v) = m.get("dnsAiEnabled").and_then(Value::as_bool) {
                cfg.dns_ai_enabled = v;
            }
            if let Some(v) = m.get("dnsRotation").and_then(Value::as_bool) {
                cfg.dns_rotation = v;
            }
            if let Some(arr) = m.get("customDnsServers").and_then(Value::as_array) {
                let strs: Vec<String> = arr
                    .iter()
                    .filter_map(|v| v.as_str().map(|s| s.to_string()))
                    .collect();
                if let Ok(parsed) = parse_custom_dns_list(&strs) {
                    cfg.custom_dns_servers = parsed;
                }
            }
            if let Some(arr) = m.get("dnsProviderOrder").and_then(Value::as_array) {
                let strs: Vec<String> = arr
                    .iter()
                    .filter_map(|v| v.as_str().map(|s| s.to_string()))
                    .collect();
                cfg.dns_provider_order = sanitize_provider_order(Some(&strs));
            }
        }
    }
    cfg
}

fn redact_network_dto(cfg: &RawNetworkConfig) -> NetworkConfigDto {
    let parsed = if cfg.custom_proxy_url.is_empty() {
        None
    } else {
        parse_proxy_url(&cfg.custom_proxy_url)
    };
    let has_auth = parsed.as_ref().map(|p| p.has_auth).unwrap_or(false);
    let redacted = parsed.as_ref().map(|p| p.redacted_url.clone()).unwrap_or_default();
    NetworkConfigDto {
        enabled: cfg.enabled,
        mode: cfg.mode.clone(),
        custom_proxy_url: if has_auth {
            String::new()
        } else {
            cfg.custom_proxy_url.clone()
        },
        custom_proxy_redacted: redacted,
        has_custom_proxy_auth: has_auth,
        has_custom_proxy: parsed.is_some(),
        bypass400: cfg.bypass400,
        login_unlock: cfg.login_unlock,
        dns_ai_enabled: cfg.dns_ai_enabled,
        dns_rotation: cfg.dns_rotation,
        custom_dns_servers: cfg.custom_dns_servers.clone(),
        dns_provider_order: cfg.dns_provider_order.clone(),
    }
}

fn read_dns_ai_cache_info(shared_dir: &Path) -> DnsAiCacheDto {
    let p = shared_dir.join("agy_dns_ai_endpoints.json");
    if let Ok(raw) = fs::read_to_string(&p) {
        if let Ok(v) = serde_json::from_str::<Value>(&raw) {
            let serial = v.get("serial").and_then(Value::as_u64).unwrap_or(0);
            let updated_at = v.get("fetchedAt").and_then(Value::as_u64).unwrap_or(0);
            let endpoints_count = v
                .get("addrs")
                .and_then(Value::as_array)
                .map(|a| a.len())
                .unwrap_or(0);
            return DnsAiCacheDto {
                serial,
                endpoints_count,
                updated_at,
            };
        }
    }
    DnsAiCacheDto::default()
}

fn quick_detect_route(cfg: &RawNetworkConfig) -> DetectedRouteDto {
    if cfg.enabled {
        match cfg.mode.as_str() {
            "direct" => {
                return DetectedRouteDto {
                    kind: "direct".into(),
                    label: "Direct / VPN".into(),
                    proxy_url: String::new(),
                };
            }
            "custom" => {
                if let Some(p) = parse_proxy_url(&cfg.custom_proxy_url) {
                    return DetectedRouteDto {
                        kind: "proxy".into(),
                        label: format!("Custom {} ({})", p.protocol.to_uppercase(), p.host_port),
                        proxy_url: p.redacted_url,
                    };
                }
            }
            "dns_ai" => {
                let lbl = if !cfg.custom_dns_servers.is_empty() && cfg.dns_ai_enabled {
                    "DNS-AI + Custom DNS"
                } else if !cfg.custom_dns_servers.is_empty() {
                    "Custom DNS (DoH/DoT)"
                } else {
                    "DNS-AI (DoH)"
                };
                return DetectedRouteDto {
                    kind: "dns_ai".into(),
                    label: lbl.into(),
                    proxy_url: String::new(),
                };
            }
            _ => {}
        }
    }

    // Auto / Disabled: check env AG_LS_PROXY / HTTPS_PROXY, Windows HKCU & AGUnlocker port file
    for key in ["AG_LS_PROXY", "HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "ALL_PROXY"] {
        if let Ok(val) = std::env::var(key) {
            if let Some(p) = parse_proxy_url(&val) {
                let prefix = if key == "AG_LS_PROXY" { "External Unlocker" } else { "Env Proxy" };
                return DetectedRouteDto {
                    kind: "proxy".into(),
                    label: format!("{prefix} ({})", p.host_port),
                    proxy_url: p.redacted_url,
                };
            }
        }
    }

    #[cfg(windows)]
    {
        use winreg::enums::HKEY_CURRENT_USER;
        use winreg::RegKey;
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        if let Ok(inet) = hkcu.open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Internet Settings") {
            let enabled: u32 = inet.get_value("ProxyEnable").unwrap_or(0);
            if enabled == 1 {
                if let Ok(server) = inet.get_value::<String, _>("ProxyServer") {
                    let chosen = server
                        .split(';')
                        .find_map(|part| {
                            let p = part.trim();
                            if let Some(rest) = p.strip_prefix("https=").or_else(|| p.strip_prefix("http=")) {
                                parse_proxy_url(rest)
                            } else if let Some(rest) = p.strip_prefix("socks=") {
                                parse_proxy_url(&format!("socks5://{rest}"))
                            } else if !p.contains('=') {
                                parse_proxy_url(p)
                            } else {
                                None
                            }
                        });
                    if let Some(p) = chosen {
                        return DetectedRouteDto {
                            kind: "proxy".into(),
                            label: format!("System {} ({})", p.protocol.to_uppercase(), p.host_port),
                            proxy_url: p.redacted_url,
                        };
                    }
                }
            }
        }
    }

    if cfg.enabled && cfg.bypass400 && (cfg.dns_ai_enabled || !cfg.custom_dns_servers.is_empty()) {
        let lbl = if !cfg.custom_dns_servers.is_empty() && cfg.dns_ai_enabled {
            "DNS-AI + Custom DNS"
        } else if !cfg.custom_dns_servers.is_empty() {
            "Custom DNS (Smart Route)"
        } else {
            "DNS-AI (DoH) + Smart Route"
        };
        return DetectedRouteDto {
            kind: "dns_ai".into(),
            label: lbl.into(),
            proxy_url: String::new(),
        };
    }

    DetectedRouteDto {
        kind: "direct".into(),
        label: "Direct / VPN".into(),
        proxy_url: String::new(),
    }
}

pub fn get_network_overview() -> Result<NetworkOverview, String> {
    let shared_dir = get_shared_app_dir()?;
    let raw = read_network_raw_from(&shared_dir);
    let detected = quick_detect_route(&raw);
    let conflict = binary_patch::detect_external_unlocker();
    let telemetry = ls_log::read_network_telemetry(&shared_dir);
    let dns_ai_cache = read_dns_ai_cache_info(&shared_dir);
    let service_state = if !raw.enabled || (!raw.bypass400 && !raw.login_unlock) {
        "bypass_off".to_string()
    } else if conflict.found {
        "conflict".to_string()
    } else {
        "active".to_string()
    };
    Ok(NetworkOverview {
        config: redact_network_dto(&raw),
        detected_route: detected,
        service_state,
        external_conflict: conflict,
        telemetry,
        dns_ai_cache,
        platform: current_platform().to_string(),
    })
}

pub fn save_network_settings(req: &SaveNetworkRequest) -> Result<NetworkOverview, String> {
    let shared_dir = get_shared_app_dir()?;
    save_network_settings_in(&shared_dir, req)?;
    get_network_overview()
}

fn save_network_settings_in(shared_dir: &Path, req: &SaveNetworkRequest) -> Result<RawNetworkConfig, String> {
    let current = read_network_raw_from(shared_dir);
    let mut next = current.clone();

    if let Some(en) = req.enabled {
        next.enabled = en;
    }
    if let Some(v) = req.bypass400 {
        next.bypass400 = v;
    }
    if let Some(v) = req.login_unlock {
        next.login_unlock = v;
    }
    if let Some(v) = req.dns_ai_enabled {
        next.dns_ai_enabled = v;
    }
    if let Some(v) = req.dns_rotation {
        next.dns_rotation = v;
    }
    if let Some(ref servers) = req.custom_dns_servers {
        next.custom_dns_servers = parse_custom_dns_list(servers)?;
    }
    if let Some(ref order) = req.dns_provider_order {
        next.dns_provider_order = sanitize_provider_order(Some(order));
    }
    if let Some(ref mode) = req.mode {
        let lm = mode.trim().to_lowercase();
        if matches!(lm.as_str(), "auto" | "dns_ai" | "direct" | "custom") {
            next.mode = lm;
        }
    }
    if next.mode == "dns_ai" && req.dns_ai_enabled.is_none() && next.custom_dns_servers.is_empty() {
        next.dns_ai_enabled = true;
    }
    if let Some(ref raw_px) = req.custom_proxy_url {
        let trimmed = raw_px.trim();
        if trimmed.is_empty() {
            if req.keep_existing_proxy == Some(true) && !current.custom_proxy_url.is_empty() {
                next.custom_proxy_url = current.custom_proxy_url.clone();
            } else {
                next.custom_proxy_url = String::new();
            }
        } else {
            let parsed = parse_proxy_url(trimmed).ok_or_else(|| "invalid_proxy_url".to_string())?;
            next.custom_proxy_url = parsed.canonical_url;
        }
    }
    if next.mode == "custom" && next.custom_proxy_url.is_empty() {
        return Err("invalid_proxy_url".to_string());
    }

    let payload = json!({
        "enabled": next.enabled,
        "mode": next.mode,
        "customProxyUrl": next.custom_proxy_url,
        "bypass400": next.bypass400,
        "loginUnlock": next.login_unlock,
        "dnsAiEnabled": next.dns_ai_enabled,
        "dnsRotation": next.dns_rotation,
        "customDnsServers": next.custom_dns_servers,
        "dnsProviderOrder": next.dns_provider_order,
    });
    let bytes = serde_json::to_vec_pretty(&payload)
        .map_err(|e| format!("Ошибка сериализации agy_network.json: {e}"))?;
    let path = network_file_in(shared_dir);
    asar::atomic_write_bytes_with_mode(&path, &bytes, 0o600)?;
    system::chown_if_sudo(&path);
    Ok(next)
}

// ===== Shared Node Bridge (`ELECTRON_RUN_AS_NODE=1` via Antigravity.exe or system `node`) =====

fn resolve_node_runner(ag_dir: &str) -> (PathBuf, bool) {
    let base = Path::new(ag_dir.trim());
    if !ag_dir.trim().is_empty() {
        #[cfg(windows)]
        {
            let exe = base.join("Antigravity.exe");
            if exe.is_file() {
                return (exe, true);
            }
        }
        #[cfg(target_os = "linux")]
        {
            for cand in [base.join("antigravity"), base.join("Antigravity")] {
                if cand.is_file() {
                    return (cand, true);
                }
            }
        }
        #[cfg(target_os = "macos")]
        {
            let mac = base.join("Contents").join("MacOS").join("Electron");
            if mac.is_file() {
                return (mac, true);
            }
        }
    }
    (PathBuf::from("node"), false)
}

const NODE_BRIDGE_SCRIPT: &str = r#"
const fs = require("fs");
const iso = require(process.env.AGY_WINISO_PATH);
const emit = (obj) => { process.stdout.write("\n__AGY_RESULT__:" + JSON.stringify(obj) + "\n"); };
let raw = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (c) => { raw += c; });
process.stdin.on("end", async () => {
  try {
    const req = JSON.parse(raw || "{}");
    if (req.op === "provision") {
      const r = await iso.provisionIsolatedAccount(req.accountId, req.existingWinUser || "");
      emit(r);
    } else if (req.op === "remove") {
      const r = await iso.removeIsolatedAccount(req.accountId, req.winUser || "");
      emit(r);
    } else if (req.op === "grant_folder") {
      const r = await iso.grantWorkspaceAccess(req.accountId, req.winUser || "", req.folder || "");
      emit(r);
    } else if (req.op === "test_network") {
      const opts = {
        accountId: req.accountId || "default",
        timeoutMs: 7000,
        recordRoute: false,
        recordTelemetry: req.recordTelemetry !== false,
        probeDnsAi: req.probeDnsAi !== false,
        ignoreExternalUnlocker: Boolean(req.ignoreExternalUnlocker),
      };
      if (req.targetHost) opts.targetHost = req.targetHost;
      if (req.networkConfig) opts.networkConfig = req.networkConfig;
      if (req.accountProxy) {
        const m = String(req.accountProxy.mode || "inherit");
        if (m === "direct") opts.accountProxy = { mode: "direct", proxy: null };
        else if (m === "custom") {
          const p = iso.parseProxyUrl(req.accountProxy.proxyUrl || "", "account");
          if (!p) { emit({ ok: false, error: "invalid_proxy_url" }); return; }
          opts.accountProxy = { mode: "custom", proxy: p };
        } else {
          opts.accountProxy = { mode: "inherit", proxy: null };
        }
      }
      const r = await iso.testNetworkConnection(opts);
      emit(r);
    } else {
      emit({ ok: false, error: "unknown_op" });
    }
  } catch (err) {
    emit({ ok: false, error: String(err && (err.code || err.message) || err) });
  }
});
"#;

fn run_winiso_bridge(ag_dir: &str, payload: &Value) -> Result<Value, String> {
    let cust = patcher::locate_customization_dir()
        .ok_or_else(|| "Каталог customization/ не найден.".to_string())?;
    let winiso_path = cust.join("modules").join("agyWinUserIsolation.js");
    if !winiso_path.is_file() {
        return Err("Модуль agyWinUserIsolation.js не найден.".to_string());
    }
    let (runner, is_electron) = resolve_node_runner(ag_dir);
    let mut cmd = Command::new(&runner);
    cmd.arg("-e")
        .arg(NODE_BRIDGE_SCRIPT)
        .env("AGY_WINISO_PATH", &winiso_path)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if is_electron {
        cmd.env("ELECTRON_RUN_AS_NODE", "1");
    }
    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Не удалось запустить встроенный движок Node ({}): {e}", runner.display()))?;
    if let Some(mut stdin) = child.stdin.take() {
        let body = serde_json::to_vec(payload)
            .map_err(|e| format!("Ошибка сериализации команды: {e}"))?;
        let _ = stdin.write_all(&body);
    }
    let out = child
        .wait_with_output()
        .map_err(|e| format!("Ошибка ожидания Node-движка: {e}"))?;
    let stdout = String::from_utf8_lossy(&out.stdout);
    for line in stdout.lines().rev() {
        if let Some(json_str) = line.strip_prefix("__AGY_RESULT__:") {
            return serde_json::from_str::<Value>(json_str)
                .map_err(|e| format!("Некорректный ответ движка: {e}"));
        }
    }
    let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
    Err(if stderr.is_empty() {
        "Движок не вернул результат.".to_string()
    } else {
        stderr
    })
}

fn generate_account_id() -> String {
    let now = now_millis();
    let pid = std::process::id();
    let suffix = format!("{:x}", (now ^ ((pid as u64) << 16)) & 0xffff_ffff);
    format!("acc_{now:x}_{}", &suffix[..suffix.len().min(6)])
}

fn purge_profile_dirs(app_data: &Path, shared_dir: &Path, id: &str) {
    let norm = sanitize_id(id);
    // Partition data
    let part_dir = shared_dir.join("Partitions").join(format!("agy_{norm}"));
    let _ = fs::remove_dir_all(&part_dir);
    // Avatar cache
    let av_dir = shared_dir.join("avatar_cache");
    let _ = fs::remove_file(av_dir.join(format!("{norm}.bin")));
    let _ = fs::remove_file(av_dir.join(format!("{norm}.meta.json")));
    // Legacy ~/.gemini-profiles/<id>
    #[cfg(unix)]
    if let Some(home) = system::unix_user_home() {
        let _ = fs::remove_dir_all(home.join(".gemini-profiles").join(&norm));
    }
    #[cfg(windows)]
    {
        if let Ok(profile) = std::env::var("USERPROFILE") {
            let _ = fs::remove_dir_all(PathBuf::from(profile).join(".gemini-profiles").join(&norm));
        }
        let _ = fs::remove_dir_all(PathBuf::from(ACCOUNTS_DATA_ROOT_WIN).join(&norm));
        let _ = fs::remove_file(shared_dir.join("agy_winuser_creds").join(format!("{norm}.dpapi")));
    }
    if norm.starts_with("acc_") {
        let _ = fs::remove_dir_all(app_data.join(format!("Antigravity-profile-{norm}")));
    }
}

pub fn add_account(ag_dir: &str, label: &str) -> Result<AccountsOverview, String> {
    let app_data = get_app_data_root()?;
    let shared_dir = get_shared_app_dir()?;
    let id = generate_account_id();
    let clean_label: String = label.trim().chars().take(48).collect();
    let now = now_millis();

    let (isolation_mode, win_user, gemini_dir) = {
        #[cfg(windows)]
        {
            let prov = run_winiso_bridge(
                ag_dir,
                &json!({ "op": "provision", "accountId": id, "existingWinUser": "" }),
            )?;
            if prov.get("ok").and_then(Value::as_bool) != Some(true) {
                let err = prov
                    .get("message")
                    .or_else(|| prov.get("error"))
                    .and_then(Value::as_str)
                    .unwrap_or("Не удалось создать изолированного пользователя Windows");
                return Err(err.to_string());
            }
            let wu = prov
                .get("winUser")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let gd = prov
                .get("geminiDir")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            ("winuser".to_string(), wu, gd)
        }
        #[cfg(not(windows))]
        {
            let _ = ag_dir;
            let home = system::unix_user_home()
                .ok_or_else(|| "Не удалось определить домашний каталог.".to_string())?;
            let gdir = home.join(".gemini-profiles").join(&id);
            fs::create_dir_all(&gdir)
                .map_err(|e| format!("Не удалось создать каталог профиля: {e}"))?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let _ = fs::set_permissions(&gdir, fs::Permissions::from_mode(0o700));
            }
            (
                "profile".to_string(),
                String::new(),
                gdir.to_string_lossy().to_string(),
            )
        }
    };

    let mut list = read_accounts_raw_from(&app_data);
    let mut item = default_account_object();
    item.insert("id".into(), Value::String(id));
    item.insert("customLabel".into(), Value::String(clean_label));
    item.insert("isolationMode".into(), Value::String(isolation_mode));
    item.insert("winUser".into(), Value::String(win_user));
    item.insert("geminiDir".into(), Value::String(gemini_dir));
    item.insert("createdAt".into(), json!(now));
    item.insert("lastUsedAt".into(), json!(now));
    list.push(item);

    write_accounts_raw_to(&app_data, &list)?;
    let _ = shared_dir;
    get_accounts_overview()
}

pub fn delete_account(ag_dir: &str, id: &str, purge_data: bool) -> Result<AccountsOverview, String> {
    let target_id = normalize_requested_id(id).ok_or_else(|| "invalid_account_id".to_string())?;
    if target_id == "default" {
        return Err("cannot_delete_default".to_string());
    }
    let app_data = get_app_data_root()?;
    let shared_dir = get_shared_app_dir()?;
    let mut list = read_accounts_raw_from(&app_data);
    let target_win_user = list
        .iter()
        .find(|m| m.get("id").and_then(Value::as_str) == Some(target_id.as_str()))
        .and_then(|m| m.get("winUser").and_then(Value::as_str))
        .unwrap_or("")
        .to_string();

    #[cfg(windows)]
    if purge_data && !target_win_user.is_empty() {
        let rem = run_winiso_bridge(
            ag_dir,
            &json!({ "op": "remove", "accountId": target_id, "winUser": target_win_user }),
        )?;
        if rem.get("ok").and_then(Value::as_bool) != Some(true) {
            let err_code = rem.get("error").and_then(Value::as_str).unwrap_or("");
            if matches!(err_code, "uac_cancelled" | "uac_failed" | "uac_action_failed") {
                let msg = rem
                    .get("message")
                    .and_then(Value::as_str)
                    .unwrap_or("Удаление отменено (UAC)");
                return Err(msg.to_string());
            }
        }
    }
    #[cfg(not(windows))]
    let _ = (ag_dir, target_win_user);

    list.retain(|m| m.get("id").and_then(Value::as_str) != Some(target_id.as_str()));
    write_accounts_raw_to(&app_data, &list)?;
    if purge_data {
        purge_profile_dirs(&app_data, &shared_dir, &target_id);
    }
    get_accounts_overview()
}

pub fn repair_account_isolation(ag_dir: &str, id: &str) -> Result<AccountsOverview, String> {
    let target_id = normalize_requested_id(id).ok_or_else(|| "invalid_account_id".to_string())?;
    #[cfg(not(windows))]
    {
        let _ = (ag_dir, target_id);
        return Err("Изоляция Windows-пользователя доступна только на Windows.".to_string());
    }
    #[cfg(windows)]
    {
        let app_data = get_app_data_root()?;
        let mut list = read_accounts_raw_from(&app_data);
        let idx = list
            .iter()
            .position(|m| m.get("id").and_then(Value::as_str) == Some(target_id.as_str()))
            .ok_or_else(|| "not_found".to_string())?;
        let existing_wu = list[idx]
            .get("winUser")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let prov = run_winiso_bridge(
            ag_dir,
            &json!({ "op": "provision", "accountId": target_id, "existingWinUser": existing_wu }),
        )?;
        if prov.get("ok").and_then(Value::as_bool) != Some(true) {
            let msg = prov
                .get("message")
                .or_else(|| prov.get("error"))
                .and_then(Value::as_str)
                .unwrap_or("Не удалось восстановить изоляцию");
            return Err(msg.to_string());
        }
        let wu = prov.get("winUser").and_then(Value::as_str).unwrap_or("").to_string();
        let gd = prov.get("geminiDir").and_then(Value::as_str).unwrap_or("").to_string();
        list[idx].insert("isolationMode".into(), Value::String("winuser".into()));
        list[idx].insert("winUser".into(), Value::String(wu));
        list[idx].insert("geminiDir".into(), Value::String(gd));
        write_accounts_raw_to(&app_data, &list)?;
        get_accounts_overview()
    }
}

pub fn set_default_isolation(
    ag_dir: &str,
    enabled: bool,
    purge_data: bool,
) -> Result<AccountsOverview, String> {
    let app_data = get_app_data_root()?;
    let shared_dir = get_shared_app_dir()?;
    let mut list = read_accounts_raw_from(&app_data);
    let idx = list
        .iter()
        .position(|m| m.get("id").and_then(Value::as_str) == Some("default"))
        .unwrap_or(0);
    let existing_wu = list[idx]
        .get("winUser")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();

    if enabled {
        let (next_mode, win_user, gemini_dir) = {
            #[cfg(windows)]
            {
                let prov = run_winiso_bridge(
                    ag_dir,
                    &json!({ "op": "provision", "accountId": "default", "existingWinUser": existing_wu }),
                )?;
                if prov.get("ok").and_then(Value::as_bool) != Some(true) {
                    let msg = prov
                        .get("message")
                        .or_else(|| prov.get("error"))
                        .and_then(Value::as_str)
                        .unwrap_or("Не удалось включить изоляцию основного профиля");
                    return Err(msg.to_string());
                }
                (
                    "winuser".to_string(),
                    prov.get("winUser").and_then(Value::as_str).unwrap_or("").to_string(),
                    prov.get("geminiDir").and_then(Value::as_str).unwrap_or("").to_string(),
                )
            }
            #[cfg(not(windows))]
            {
                let _ = (ag_dir, existing_wu);
                let home = system::unix_user_home()
                    .ok_or_else(|| "Не удалось определить домашний каталог.".to_string())?;
                let gdir = home.join(".gemini-profiles").join("default");
                fs::create_dir_all(&gdir)
                    .map_err(|e| format!("Не удалось создать каталог профиля: {e}"))?;
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    let _ = fs::set_permissions(&gdir, fs::Permissions::from_mode(0o700));
                }
                (
                    "profile".to_string(),
                    String::new(),
                    gdir.to_string_lossy().to_string(),
                )
            }
        };

        let was_isolated = is_account_isolated_map(&list[idx]);
        list[idx].insert("isolationMode".into(), Value::String(next_mode));
        list[idx].insert("winUser".into(), Value::String(win_user));
        list[idx].insert("geminiDir".into(), Value::String(gemini_dir));
        if !was_isolated {
            list[idx].insert("displayName".into(), Value::String(String::new()));
            list[idx].insert("email".into(), Value::String(String::new()));
            list[idx].insert("avatar".into(), Value::String(String::new()));
            list[idx].insert("tier".into(), Value::Null);
            list[idx].insert("quotas".into(), Value::Array(Vec::new()));
            list[idx].insert("quotaUpdatedAt".into(), json!(0));
        }
        write_accounts_raw_to(&app_data, &list)?;
    } else {
        #[cfg(windows)]
        if purge_data && !existing_wu.is_empty() {
            let rem = run_winiso_bridge(
                ag_dir,
                &json!({ "op": "remove", "accountId": "default", "winUser": existing_wu }),
            )?;
            if rem.get("ok").and_then(Value::as_bool) != Some(true) {
                let err_code = rem.get("error").and_then(Value::as_str).unwrap_or("");
                if matches!(err_code, "uac_cancelled" | "uac_failed" | "uac_action_failed") {
                    let msg = rem
                        .get("message")
                        .and_then(Value::as_str)
                        .unwrap_or("Отключение изоляции отменено (UAC)");
                    return Err(msg.to_string());
                }
            }
        }
        #[cfg(not(windows))]
        let _ = (ag_dir, existing_wu);

        list[idx].insert("isolationMode".into(), Value::String("native".into()));
        list[idx].insert("winUser".into(), Value::String(String::new()));
        list[idx].insert("geminiDir".into(), Value::String(String::new()));
        list[idx].insert("displayName".into(), Value::String(String::new()));
        list[idx].insert("email".into(), Value::String(String::new()));
        list[idx].insert("avatar".into(), Value::String(String::new()));
        list[idx].insert("tier".into(), Value::Null);
        list[idx].insert("quotas".into(), Value::Array(Vec::new()));
        list[idx].insert("quotaUpdatedAt".into(), json!(0));
        write_accounts_raw_to(&app_data, &list)?;
        if purge_data {
            purge_profile_dirs(&app_data, &shared_dir, "default");
        }
    }

    get_accounts_overview()
}

pub fn grant_account_folder(ag_dir: &str, id: &str, folder: &str) -> Result<(), String> {
    let target_id = normalize_requested_id(id).ok_or_else(|| "invalid_account_id".to_string())?;
    if folder.trim().is_empty() {
        return Err("Не выбрана папка проекта.".to_string());
    }
    #[cfg(not(windows))]
    {
        let _ = (ag_dir, target_id, folder);
        return Err("Выдача ACL-доступа требуется только для изолированных пользователей Windows.".to_string());
    }
    #[cfg(windows)]
    {
        let app_data = get_app_data_root()?;
        let list = read_accounts_raw_from(&app_data);
        let win_user = list
            .iter()
            .find(|m| m.get("id").and_then(Value::as_str) == Some(target_id.as_str()))
            .and_then(|m| m.get("winUser").and_then(Value::as_str))
            .unwrap_or("")
            .trim()
            .to_string();
        if win_user.is_empty() {
            return Err("У этого профиля нет изолированного пользователя Windows.".to_string());
        }
        let res = run_winiso_bridge(
            ag_dir,
            &json!({
                "op": "grant_folder",
                "accountId": target_id,
                "winUser": win_user,
                "folder": folder.trim(),
            }),
        )?;
        if res.get("ok").and_then(Value::as_bool) != Some(true) {
            let msg = res
                .get("message")
                .or_else(|| res.get("error"))
                .and_then(Value::as_str)
                .unwrap_or("Не удалось выдать доступ к папке");
            return Err(msg.to_string());
        }
        Ok(())
    }
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct StandaloneVerifyResult {
    pub asar_patched: bool,
    pub binary_patched: bool,
    pub binary_state: String,
    pub oauth_ok: bool,
    pub oauth_detail: String,
    pub api_ok: bool,
    pub api_blocked400: bool,
    pub api_status_code: u16,
    pub api_latency_ms: u64,
    pub api_route: String,
    pub api_error: String,
    pub dns_ai_suggestion_ok: Option<bool>,
    pub hosts_conflict: bool,
    pub external_conflict: ExternalUnlockerConflict,
    pub ready_to_disable_old_unlocker: bool,
}

fn build_network_config_json(
    shared_dir: &Path,
    net_req: &SaveNetworkRequest,
) -> Result<Value, String> {
    let stored = read_network_raw_from(shared_dir);
    let mode = net_req
        .mode
        .as_deref()
        .unwrap_or(&stored.mode)
        .trim()
        .to_lowercase();
    let mut custom_url = net_req
        .custom_proxy_url
        .as_deref()
        .unwrap_or("")
        .trim()
        .to_string();
    if mode == "custom" {
        if custom_url.is_empty() && net_req.keep_existing_proxy == Some(true) {
            custom_url = stored.custom_proxy_url.clone();
        }
        let parsed = parse_proxy_url(&custom_url).ok_or_else(|| "invalid_proxy_url".to_string())?;
        custom_url = parsed.canonical_url;
    }
    let custom_dns = match &net_req.custom_dns_servers {
        Some(list) => parse_custom_dns_list(list)?,
        None => stored.custom_dns_servers.clone(),
    };
    let provider_order = sanitize_provider_order(
        net_req
            .dns_provider_order
            .as_ref()
            .or(Some(&stored.dns_provider_order)),
    );
    let dns_ai_enabled = match net_req.dns_ai_enabled {
        Some(v) => v,
        None => {
            if mode == "dns_ai" && custom_dns.is_empty() {
                true
            } else {
                stored.dns_ai_enabled
            }
        }
    };
    Ok(json!({
        "enabled": net_req.enabled.unwrap_or(stored.enabled),
        "mode": mode,
        "customProxyUrl": custom_url,
        "bypass400": net_req.bypass400.unwrap_or(stored.bypass400),
        "loginUnlock": net_req.login_unlock.unwrap_or(stored.login_unlock),
        "dnsAiEnabled": dns_ai_enabled,
        "dnsRotation": net_req.dns_rotation.unwrap_or(stored.dns_rotation),
        "customDnsServers": custom_dns,
        "dnsProviderOrder": provider_order,
    }))
}

pub fn test_network_route(ag_dir: &str, req: &TestNetworkRequest) -> Result<NetworkTestResult, String> {
    let shared_dir = get_shared_app_dir()?;
    let app_data = get_app_data_root()?;
    let account_id = req
        .account_id
        .as_deref()
        .map(sanitize_id)
        .unwrap_or_else(|| "default".to_string());

    let mut payload = Map::new();
    payload.insert("op".into(), Value::String("test_network".into()));
    payload.insert("accountId".into(), Value::String(account_id.clone()));

    if let Some(ref net_req) = req.network_config {
        payload.insert(
            "networkConfig".into(),
            build_network_config_json(&shared_dir, net_req)?,
        );
        // Isolate global Network tab test from default account's per-account override
        if req.account_proxy.is_none() {
            payload.insert(
                "accountProxy".into(),
                json!({ "mode": "inherit", "proxyUrl": "" }),
            );
        }
    }

    if let Some(ref ap) = req.account_proxy {
        let mode = ap.proxy_mode.trim().to_lowercase();
        let mut raw_url = ap.proxy_url.as_deref().unwrap_or("").trim().to_string();
        if mode == "custom" {
            if raw_url.is_empty() && ap.keep_existing_url == Some(true) {
                let list = read_accounts_raw_from(&app_data);
                if let Some(acc) = list
                    .iter()
                    .find(|m| m.get("id").and_then(Value::as_str) == Some(account_id.as_str()))
                {
                    raw_url = acc
                        .get("proxyUrl")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .trim()
                        .to_string();
                }
            }
            let parsed = parse_proxy_url(&raw_url).ok_or_else(|| "invalid_proxy_url".to_string())?;
            raw_url = parsed.canonical_url;
        }
        payload.insert(
            "accountProxy".into(),
            json!({ "mode": mode, "proxyUrl": raw_url }),
        );
    }

    let raw_res = run_winiso_bridge(ag_dir, &Value::Object(payload))?;
    let parsed_res = serde_json::from_value::<NetworkTestResult>(raw_res)
        .map_err(|e| format!("Ошибка разбора ответа теста сети: {e}"))?;

    // Best-effort update telemetry file if JS helper didn't already write to shared_dir
    let tele_path = ls_log::telemetry_file_in(&shared_dir);
    let now_s = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    if !tele_path.exists() {
        let initial = json!({
            "lastTestAt": now_s,
            "lastTestOk": parsed_res.ok,
            "lastTestLatencyMs": parsed_res.latency_ms,
            "lastTestRoute": ls_log::redact_log_text(&parsed_res.route_label),
            "events": [{
                "ts": now_s,
                "level": if parsed_res.ok { "success" } else { "error" },
                "text": if parsed_res.ok { "Проверка связи: успешно" } else { "Проверка связи: ошибка" },
                "route": ls_log::redact_log_text(&parsed_res.route_label),
            }]
        });
        if let Ok(bytes) = serde_json::to_vec_pretty(&initial) {
            let _ = asar::atomic_write_bytes_with_mode(&tele_path, &bytes, 0o600);
        }
    }
    Ok(parsed_res)
}

pub fn verify_standalone_bypass(
    ag_dir: &str,
    network_config: Option<&SaveNetworkRequest>,
) -> Result<StandaloneVerifyResult, String> {
    let shared_dir = get_shared_app_dir()?;
    let st = patcher::get_status(ag_dir);
    let asar_patched = st.state == "patched";
    let binary_patched = st.binary_state == "patched";
    let external_conflict = binary_patch::detect_external_unlocker();
    let hosts_conflict = external_conflict.details.iter().any(|d| d == "hosts_pin");

    let cfg_json = match network_config {
        Some(nr) => build_network_config_json(&shared_dir, nr)?,
        None => build_network_config_json(&shared_dir, &SaveNetworkRequest::default())?,
    };

    let run_probe = |host: &str, net_json: Value| -> Result<NetworkTestResult, String> {
        let payload = json!({
            "op": "test_network",
            "accountId": "default",
            "targetHost": host,
            "networkConfig": net_json,
            "accountProxy": { "mode": "inherit", "proxyUrl": "" },
            "ignoreExternalUnlocker": true,
            "recordTelemetry": false,
            "probeDnsAi": true,
        });
        let raw = run_winiso_bridge(ag_dir, &payload)?;
        serde_json::from_value::<NetworkTestResult>(raw)
            .map_err(|e| format!("Ошибка разбора ответа проверки: {e}"))
    };

    let (oauth_ok, oauth_detail) = match run_probe("accounts.google.com", cfg_json.clone()) {
        Ok(r) if r.ok => (true, format!("HTTP {} · {} ms ({})", r.status_code, r.latency_ms, r.route_label)),
        Ok(r) => (false, if r.error.is_empty() { format!("HTTP {}", r.status_code) } else { r.error }),
        Err(e) => (false, e),
    };

    let api_res = run_probe("daily-cloudcode-pa.googleapis.com", cfg_json.clone());
    let (api_ok, api_blocked400, api_status_code, api_latency_ms, api_route, api_error) = match api_res {
        Ok(r) => (
            r.ok,
            r.blocked && (r.error.contains("400") || r.status_code == 400),
            r.status_code,
            r.latency_ms,
            r.route_label,
            r.error,
        ),
        Err(e) => (false, false, 0, 0, String::new(), e),
    };

    let dns_ai_active_already = cfg_json
        .get("dnsAiEnabled")
        .and_then(Value::as_bool)
        .unwrap_or(false)
        || cfg_json.get("mode").and_then(Value::as_str) == Some("dns_ai");
    let dns_ai_suggestion_ok = if !api_ok && api_blocked400 && !dns_ai_active_already {
        let probe_cfg = json!({
            "enabled": true,
            "mode": "dns_ai",
            "customProxyUrl": "",
            "bypass400": true,
            "loginUnlock": true,
            "dnsAiEnabled": true,
            "dnsRotation": false,
            "customDnsServers": [],
            "dnsProviderOrder": ["dns-ai.ru", "custom"],
        });
        Some(run_probe("daily-cloudcode-pa.googleapis.com", probe_cfg).map(|r| r.ok).unwrap_or(false))
    } else {
        None
    };

    let ready_to_disable_old_unlocker = asar_patched && binary_patched && oauth_ok && api_ok;

    Ok(StandaloneVerifyResult {
        asar_patched,
        binary_patched,
        binary_state: st.binary_state,
        oauth_ok,
        oauth_detail,
        api_ok,
        api_blocked400,
        api_status_code,
        api_latency_ms,
        api_route,
        api_error,
        dns_ai_suggestion_ok,
        hosts_conflict,
        external_conflict,
        ready_to_disable_old_unlocker,
    })
}

/// Полная деактивация обхода:
/// 1) Остановка процессов Antigravity
/// 2) Отключение bypass400/loginUnlock/enabled в agy_network.json и очистка временных маркеров/телеметрии
/// 3) Очистка внешних конфликтов AGUnlocker / AG_LS_PROXY / NRPT / hosts (если clean_external)
/// 4) Откат бинарного патча language_server*
/// 5) Опциональный откат app.asar из app.asar.orig (с фиксацией patchDeclined = true)
pub fn full_deactivate<F>(
    ag_dir: &str,
    revert_asar: bool,
    clean_external: bool,
    emit: F,
) -> Result<Vec<String>, String>
where
    F: Fn(&str, u8, &str),
{
    let mut actions = Vec::new();
    emit("Остановка процессов Antigravity...", 15, "info");
    if !system::terminate_antigravity_processes() {
        return Err("Не удалось завершить процессы Antigravity. Закройте приложение вручную.".to_string());
    }
    actions.push("stopped_antigravity".to_string());

    emit("Отключение сетевого моста и обхода...", 35, "info");
    let shared_dir = get_shared_app_dir()?;
    let _ = save_network_settings_in(
        &shared_dir,
        &SaveNetworkRequest {
            enabled: Some(false),
            bypass400: Some(false),
            login_unlock: Some(false),
            dns_ai_enabled: Some(false),
            ..Default::default()
        },
    );
    actions.push("network_bypass_disabled".to_string());

    for relic in ["agy_net_telemetry.json", "agy_dns_ai_endpoints.json"] {
        let p = shared_dir.join(relic);
        if p.is_file() && fs::remove_file(&p).is_ok() {
            actions.push(format!("removed:{relic}"));
        }
    }

    let scripts_dir = shared_dir.join("agy-scripts");
    if let Ok(rd) = fs::read_dir(&scripts_dir) {
        for entry in rd.flatten() {
            let p = entry.path();
            if p.extension().and_then(|e| e.to_str()) == Some("proxy") && fs::remove_file(&p).is_ok() {
                actions.push("cleared_proxy_marker".to_string());
            }
        }
    }

    if clean_external {
        emit("Очистка системных переменных и правил обхода...", 55, "info");
        if let Ok(cleaned) = binary_patch::cleanup_external_unlocker() {
            actions.extend(cleaned);
        }
    }

    let ag_trimmed = ag_dir.trim();
    if !ag_trimmed.is_empty() {
        let ag_path = Path::new(ag_trimmed);
        emit("Откат бинарного патча Language Server...", 75, "info");
        for bin in binary_patch::primary_binary_targets(ag_path) {
            if let Ok(rev) = binary_patch::unpatch_binary(&bin) {
                if rev.reverted_fields > 0 || rev.reverted_proxy > 0 {
                    actions.push(format!(
                        "unpatched_bin:{}:{}",
                        rev.reverted_fields, rev.reverted_proxy
                    ));
                }
            }
        }

        if revert_asar {
            emit("Восстановление оригинального app.asar...", 88, "info");
            patcher::restore_original(ag_trimmed, &emit)?;
            actions.push("restored_asar".to_string());
        } else {
            let mut st = patcher::read_patch_state();
            st.patch_declined = true;
            st.auto_patch = false;
            if let Some(ref mut opts) = st.last_options {
                opts.bypass400 = false;
                opts.login_unlock = false;
                opts.auto_patch = false;
            }
            let _ = patcher::save_patch_state(&st);
            actions.push("marked_patch_declined".to_string());
        }
    }

    emit("Полная деактивация завершена.", 100, "success");
    Ok(actions)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_tmp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "agy_acc_net_test_{}_{}_{}",
            name,
            std::process::id(),
            now_millis()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn parse_and_redact_proxy_urls() {
        let p = parse_proxy_url("socks5://alice:s3cr3t@10.0.0.5:10808").unwrap();
        assert_eq!(p.protocol, "socks5");
        assert!(p.has_auth);
        assert_eq!(p.redacted_url, "socks5://***@10.0.0.5:10808");
        assert_eq!(p.canonical_url, "socks5://alice:s3cr3t@10.0.0.5:10808");

        let bare = parse_proxy_url("127.0.0.1:7890").unwrap();
        assert_eq!(bare.protocol, "http");
        assert!(!bare.has_auth);
        assert_eq!(bare.canonical_url, "http://127.0.0.1:7890");

        let v6 = parse_proxy_url("socks5h://[::1]:2080").unwrap();
        assert_eq!(v6.host_port, "[::1]:2080");

        assert!(parse_proxy_url("not-a-proxy").is_none(), "Bare host without port must fail");
        assert!(parse_proxy_url("javascript:alert(1)").is_none());
        assert!(parse_proxy_url("http://127.0.0.1:80\r\nX-Evil: 1").is_none());
    }

    #[test]
    fn legacy_geodns_mode_normalizes_to_auto() {
        let dir = make_tmp("legacy_geodns");
        fs::write(
            network_file_in(&dir),
            r#"{"enabled":true,"mode":"geodns","geoDnsServer":"1.1.1.1"}"#,
        )
        .unwrap();
        let cfg = read_network_raw_from(&dir);
        assert_eq!(cfg.mode, "auto");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn network_settings_redaction_and_keep_existing() {
        let dir = make_tmp("net_keep");
        let saved = save_network_settings_in(
            &dir,
            &SaveNetworkRequest {
                enabled: Some(true),
                mode: Some("custom".into()),
                custom_proxy_url: Some("http://user:pw99@proxy.example.com:8080".into()),
                keep_existing_proxy: Some(false),
                ..Default::default()
            },
        )
        .unwrap();
        let dto = redact_network_dto(&saved);
        assert!(dto.has_custom_proxy_auth);
        assert_eq!(dto.custom_proxy_url, "", "Auth proxy URL must never leak to UI");
        assert_eq!(dto.custom_proxy_redacted, "http://***@proxy.example.com:8080");

        // Switching custom -> auto with keepExistingProxy=true preserves password on disk
        let kept = save_network_settings_in(
            &dir,
            &SaveNetworkRequest {
                enabled: Some(true),
                mode: Some("auto".into()),
                custom_proxy_url: Some(String::new()),
                keep_existing_proxy: Some(true),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(kept.mode, "auto");
        assert_eq!(kept.custom_proxy_url, "http://user:pw99@proxy.example.com:8080");

        // Empty custom URL without keepExistingProxy in mode=custom fails
        let bad = save_network_settings_in(
            &dir,
            &SaveNetworkRequest {
                enabled: Some(true),
                mode: Some("custom".into()),
                custom_proxy_url: Some(String::new()),
                keep_existing_proxy: Some(false),
                ..Default::default()
            },
        );
        assert_eq!(bad.unwrap_err(), "invalid_proxy_url");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn custom_dns_parser_accepts_ipv4_doh_dot_and_rejects_junk() {
        let parsed = parse_custom_dns_list(&[
            "77.88.8.8 https://dns.example.com/dns-query tls://dot.example.com:8853".to_string(),
            "77.88.8.8".to_string(),
        ])
        .unwrap();
        assert_eq!(
            parsed,
            vec![
                "77.88.8.8",
                "https://dns.example.com/dns-query",
                "tls://dot.example.com:8853"
            ]
        );
        assert_eq!(parse_custom_dns_token("8.8.8.8:53").as_deref(), Some("8.8.8.8"));
        assert_eq!(parse_custom_dns_token("tls://dns.example.com:853").as_deref(), Some("tls://dns.example.com"));
        assert!(parse_custom_dns_token("ftp://bad.host").is_none());
        assert!(parse_custom_dns_token("not-an-ip").is_none());
        assert!(parse_custom_dns_list(&["https://dns.example.com bad_entry".to_string()]).is_err());

        let dir = make_tmp("custom_dns_save");
        let saved = save_network_settings_in(
            &dir,
            &SaveNetworkRequest {
                mode: Some("dns_ai".into()),
                bypass400: Some(true),
                login_unlock: Some(true),
                dns_ai_enabled: Some(true),
                dns_rotation: Some(false),
                custom_dns_servers: Some(vec!["9.9.9.9 https://doh.example.org".into()]),
                dns_provider_order: Some(vec!["custom".into(), "dns-ai.ru".into()]),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(saved.mode, "dns_ai");
        assert!(!saved.dns_rotation);
        assert_eq!(saved.custom_dns_servers, vec!["9.9.9.9", "https://doh.example.org/dns-query"]);
        assert_eq!(saved.dns_provider_order, vec!["custom", "dns-ai.ru"]);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn accounts_roundtrip_preserves_unknown_fields_and_bak_fallback() {
        let dir = make_tmp("acc_bak");
        let mut def = default_account_object();
        def.insert("email".into(), Value::String("user@example.com".into()));
        def.insert("proxyMode".into(), Value::String("custom".into()));
        def.insert("proxyUrl".into(), Value::String("socks5://u:p@1.2.3.4:1080".into()));
        def.insert("quotas".into(), json!([{ "model": "gemini-pro", "remaining": 90 }]));
        write_accounts_raw_to(&dir, &[def]).unwrap();

        // Corrupt primary, verify .bak fallback
        let primary = accounts_file_in(&dir);
        // Write a second time so .bak is populated
        let list1 = read_accounts_raw_from(&dir);
        write_accounts_raw_to(&dir, &list1).unwrap();
        fs::write(&primary, "{corrupted-json").unwrap();
        let recovered = read_accounts_raw_from(&dir);
        assert_eq!(recovered.len(), 1);
        assert_eq!(recovered[0].get("email").and_then(Value::as_str), Some("user@example.com"));
        assert!(recovered[0].get("quotas").and_then(Value::as_array).unwrap().len() == 1);

        let sum = summarize_account(&dir, &recovered[0]);
        assert!(sum.has_proxy_auth);
        assert_eq!(sum.proxy_redacted_url, "socks5://***@1.2.3.4:1080");

        let _ = fs::remove_dir_all(&dir);
    }
}
