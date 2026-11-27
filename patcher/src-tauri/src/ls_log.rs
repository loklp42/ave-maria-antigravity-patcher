//! Language Server log watcher & runtime network telemetry reader.
//! Merges live bridge telemetry (`agy_net_telemetry.json`) with tailing of Antigravity
//! glog files (`language_server.log`, `ls-main.log`, `cli-*.log`) to track last model
//! answer, geo-refusal 400/403 sightings, 401/429/503 diagnostics, and event journal.

use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

const TAIL_BYTES: u64 = 192 * 1024;
const RECENT_WINDOW_SECS: u64 = 10 * 60;
const HORIZON_SECS: u64 = 12 * 3600;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct NetEventEntry {
    pub ts: u64,
    pub level: String, // "info" | "success" | "warn" | "error"
    pub text: String,
    #[serde(default)]
    pub route: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct NetworkTelemetryDto {
    pub last_model_answer_at: u64,
    pub last_model_answer_route: String,
    pub last_test_at: u64,
    pub last_test_ok: Option<bool>,
    pub last_test_latency_ms: u64,
    pub last_test_route: String,
    pub last_refusal_400_at: u64,
    pub refusal_count_10m: usize,
    pub status_hint: String, // "ok" | "refused_400" | "unauthorized_401" | "quota_429" | "overload_503" | "idle"
    pub status_model: String,
    pub events: Vec<NetEventEntry>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct DiskTelemetryFile {
    #[serde(default)]
    last_model_answer_at: u64,
    #[serde(default)]
    last_model_answer_route: String,
    #[serde(default)]
    last_test_at: u64,
    #[serde(default)]
    last_test_ok: Option<bool>,
    #[serde(default)]
    last_test_latency_ms: u64,
    #[serde(default)]
    last_test_route: String,
    #[serde(default)]
    last_refusal_400_at: u64,
    #[serde(default)]
    status_hint: String,
    #[serde(default)]
    status_model: String,
    #[serde(default)]
    events: Vec<NetEventEntry>,
}

pub fn telemetry_file_in(shared_dir: &Path) -> PathBuf {
    shared_dir.join("agy_net_telemetry.json")
}

fn now_unix_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

pub fn redact_log_text(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(pos) = rest.find("://") {
        let prefix = &rest[..pos + 3];
        out.push_str(prefix);
        let after = &rest[pos + 3..];
        let auth_end = after.find(['/', ' ', '\t', '\r', '\n', '"', '\'']).unwrap_or(after.len());
        let auth_slice = &after[..auth_end];
        if let Some(at) = auth_slice.rfind('@') {
            out.push_str("***@");
            out.push_str(&auth_slice[at + 1..]);
        } else {
            out.push_str(auth_slice);
        }
        rest = &after[auth_end..];
    }
    out.push_str(rest);
    out
}

fn tail_file(path: &Path, max_bytes: u64) -> Option<String> {
    let mut f = File::open(path).ok()?;
    let len = f.metadata().ok()?.len();
    if len > max_bytes {
        let _ = f.seek(SeekFrom::End(-(max_bytes as i64)));
    }
    let mut buf = Vec::new();
    f.read_to_end(&mut buf).ok()?;
    Some(String::from_utf8_lossy(&buf).into_owned())
}

pub fn parse_glog_timestamp_to_approx_unix(line: &str, now_secs: u64) -> Option<u64> {
    // Format example: I1127 23:10:05.123456 or E1127 23:10:05...
    let bytes = line.as_bytes();
    if bytes.len() < 15 {
        return None;
    }
    let start = if matches!(bytes[0], b'I' | b'W' | b'E' | b'F') && bytes[1..5].iter().all(|b| b.is_ascii_digit()) {
        0
    } else if let Some(idx) = line.find(" I").or_else(|| line.find(" E")).or_else(|| line.find(" W")) {
        idx + 1
    } else {
        return None;
    };
    let seg = line.get(start..)?;
    if seg.len() < 15 {
        return None;
    }
    let month: i32 = seg.get(1..3)?.parse().ok()?;
    let day: i32 = seg.get(3..5)?.parse().ok()?;
    let hour: u64 = seg.get(6..8)?.parse().ok()?;
    let min: u64 = seg.get(9..11)?.parse().ok()?;
    let sec: u64 = seg.get(12..14)?.parse().ok()?;
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) || hour > 23 || min > 59 || sec > 59 {
        return None;
    }

    let now_dt = chrono::Local::now();
    let now_naive = now_dt.naive_local();
    let year = chrono::Datelike::year(&now_naive);
    let mut target = chrono::NaiveDate::from_ymd_opt(year, month as u32, day as u32)?
        .and_hms_opt(hour as u32, min as u32, sec as u32)?;
    if target > now_naive + chrono::TimeDelta::hours(12) {
        target = chrono::NaiveDate::from_ymd_opt(year - 1, month as u32, day as u32)?
            .and_hms_opt(hour as u32, min as u32, sec as u32)?;
    }
    let diff = now_naive.signed_duration_since(target).num_seconds();
    if diff < 0 {
        Some(now_secs)
    } else {
        Some(now_secs.saturating_sub(diff as u64))
    }
}

pub fn analyze_ls_log_text(text: &str, fallback_ts: u64, now_secs: u64) -> NetworkTelemetryDto {
    let mut dto = NetworkTelemetryDto {
        status_hint: "idle".to_string(),
        ..Default::default()
    };
    let mut latest_401: u64 = 0;
    let mut unauth_count = 0usize;
    let mut latest_429: u64 = 0;
    let mut model_429 = String::new();
    let mut latest_503: u64 = 0;
    let mut model_503 = String::new();

    for line in text.lines() {
        let low = line.to_ascii_lowercase();
        let line_ts = parse_glog_timestamp_to_approx_unix(line, now_secs).unwrap_or(fallback_ts);
        let age = now_secs.saturating_sub(line_ts);
        if age > HORIZON_SECS {
            continue;
        }

        if low.contains("streamgeneratecontent") && low.contains("responseid:") {
            if line_ts >= dto.last_model_answer_at {
                dto.last_model_answer_at = line_ts;
            }
        } else if low.contains("user location is not supported")
            || low.contains("\"reason\": \"unsupported_location\"")
            || low.contains("\"reason\":\"unsupported_location\"")
            || (low.contains("onboarduser") && low.contains("403"))
        {
            if line_ts >= dto.last_refusal_400_at {
                dto.last_refusal_400_at = line_ts;
            }
            if age <= RECENT_WINDOW_SECS {
                dto.refusal_count_10m += 1;
            }
        } else if age <= RECENT_WINDOW_SECS {
            if low.contains("401") && (low.contains("unauthorized") || low.contains("unauthenticated")) {
                unauth_count += 1;
                latest_401 = latest_401.max(line_ts);
            } else if low.contains("429")
                && (low.contains("resource_exhausted") || low.contains("quota") || low.contains("exhausted"))
            {
                latest_429 = latest_429.max(line_ts);
                if let Some(m) = extract_model_from_line(line) {
                    model_429 = m;
                }
            } else if low.contains("503")
                && (low.contains("no capacity") || low.contains("unavailable") || low.contains("overloaded"))
            {
                latest_503 = latest_503.max(line_ts);
                if let Some(m) = extract_model_from_line(line) {
                    model_503 = m;
                }
            }
        }
    }

    if dto.last_refusal_400_at > 0 && dto.last_refusal_400_at > dto.last_model_answer_at && now_secs.saturating_sub(dto.last_refusal_400_at) <= RECENT_WINDOW_SECS {
        dto.status_hint = "refused_400".to_string();
    } else if unauth_count >= 2 && latest_401 > dto.last_model_answer_at {
        dto.status_hint = "unauthorized_401".to_string();
    } else if latest_429 > dto.last_model_answer_at {
        dto.status_hint = "quota_429".to_string();
        dto.status_model = model_429;
    } else if latest_503 > dto.last_model_answer_at {
        dto.status_hint = "overload_503".to_string();
        dto.status_model = model_503;
    } else if dto.last_model_answer_at > 0 {
        dto.status_hint = "ok".to_string();
    }

    dto
}

fn extract_model_from_line(line: &str) -> Option<String> {
    for key in ["\"model\":\"", "\"model\": \"", "model="] {
        if let Some(idx) = line.find(key) {
            let tail = &line[idx + key.len()..];
            let end = tail
                .find(|c: char| !c.is_ascii_alphanumeric() && c != '-' && c != '_' && c != '.')
                .unwrap_or(tail.len());
            let name = tail[..end].trim();
            if !name.is_empty() && name.len() <= 64 {
                return Some(name.to_string());
            }
        }
    }
    None
}

fn candidate_log_paths(shared_dir: &Path) -> Vec<PathBuf> {
    let mut out = Vec::new();
    let logs = shared_dir.join("logs");
    let main_log = logs.join("language_server.log");
    if main_log.is_file() {
        out.push(main_log);
    }
    if let Ok(rd) = fs::read_dir(&logs) {
        let mut dirs: Vec<(SystemTime, PathBuf)> = rd
            .flatten()
            .filter(|e| e.path().is_dir())
            .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path())))
            .collect();
        dirs.sort_by(|a, b| b.0.cmp(&a.0));
        for (_, session_dir) in dirs.into_iter().take(2) {
            let ls_main = session_dir.join("ls-main.log");
            if ls_main.is_file() {
                out.push(ls_main);
            }
        }
    }
    out
}

pub fn read_network_telemetry(shared_dir: &Path) -> NetworkTelemetryDto {
    let now_secs = now_unix_secs();
    let mut merged = NetworkTelemetryDto {
        status_hint: "idle".to_string(),
        ..Default::default()
    };

    if let Ok(raw) = fs::read_to_string(telemetry_file_in(shared_dir)) {
        if let Ok(disk) = serde_json::from_str::<DiskTelemetryFile>(&raw) {
            merged.last_model_answer_at = disk.last_model_answer_at;
            merged.last_model_answer_route = redact_log_text(&disk.last_model_answer_route);
            merged.last_test_at = disk.last_test_at;
            merged.last_test_ok = disk.last_test_ok;
            merged.last_test_latency_ms = disk.last_test_latency_ms;
            merged.last_test_route = redact_log_text(&disk.last_test_route);
            merged.last_refusal_400_at = disk.last_refusal_400_at;
            if !disk.status_hint.trim().is_empty() {
                merged.status_hint = disk.status_hint;
            }
            merged.status_model = disk.status_model;
            merged.events = disk
                .events
                .into_iter()
                .rev()
                .take(40)
                .map(|mut e| {
                    e.text = redact_log_text(&e.text);
                    e.route = redact_log_text(&e.route);
                    e
                })
                .collect();
            merged.events.reverse();
        }
    }

    for path in candidate_log_paths(shared_dir) {
        let fallback_ts = fs::metadata(&path)
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_secs())
            .unwrap_or(now_secs);
        let Some(txt) = tail_file(&path, TAIL_BYTES) else {
            continue;
        };
        let parsed = analyze_ls_log_text(&txt, fallback_ts, now_secs);
        if parsed.last_model_answer_at > merged.last_model_answer_at {
            merged.last_model_answer_at = parsed.last_model_answer_at;
        }
        if parsed.last_refusal_400_at > merged.last_refusal_400_at {
            merged.last_refusal_400_at = parsed.last_refusal_400_at;
        }
        merged.refusal_count_10m += parsed.refusal_count_10m;
        if merged.status_hint == "idle" && parsed.status_hint != "idle" {
            merged.status_hint = parsed.status_hint;
            merged.status_model = parsed.status_model;
        }
    }

    if merged.status_hint == "idle" && merged.last_model_answer_at > 0 {
        merged.status_hint = "ok".to_string();
    }

    merged
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn analyzes_model_answer_refusal_and_overload() {
        let now = 1_700_000_000;
        let sample = concat!(
            "line 1 User location is not supported\n",
            "line 2 streamGenerateContent ResponseID: resp_123\n",
        );
        let dto = analyze_ls_log_text(sample, now, now);
        assert_eq!(dto.last_model_answer_at, now);
        assert_eq!(dto.last_refusal_400_at, now);
        assert_eq!(dto.refusal_count_10m, 1);
        assert_eq!(dto.status_hint, "ok");

        let only_429 = "429 RESOURCE_EXHAUSTED \"model\": \"gemini-2.5-pro\"";
        let dto2 = analyze_ls_log_text(only_429, now, now);
        assert_eq!(dto2.status_hint, "quota_429");
        assert_eq!(dto2.status_model, "gemini-2.5-pro");
    }

    #[test]
    fn redacts_proxy_passwords_from_log_text() {
        let s = "Failover from socks5://alice:topSecret99@10.0.0.1:10808 to direct";
        assert_eq!(
            redact_log_text(s),
            "Failover from socks5://***@10.0.0.1:10808 to direct"
        );
    }
}
