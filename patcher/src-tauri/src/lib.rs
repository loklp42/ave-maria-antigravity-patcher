mod asar;
mod bundles;
mod patcher;
mod system;

use patcher::{DiagnosticsResult, ModuleOptions, PatcherStatus, ProgressEvent};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{Emitter, Manager, State, Window};

struct AppState {
    antigravity_dir: Mutex<String>,
    op_in_progress: Arc<AtomicBool>,
}

struct OpGuard(Arc<AtomicBool>);

impl OpGuard {
    fn try_acquire(flag: &Arc<AtomicBool>) -> Result<Self, String> {
        flag.compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .map(|_| Self(Arc::clone(flag)))
            .map_err(|_| "Операция патчинга/отката уже выполняется.".to_string())
    }
}

impl Drop for OpGuard {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

#[tauri::command]
async fn get_status(state: State<'_, AppState>) -> Result<PatcherStatus, String> {
    let dir = state
        .antigravity_dir
        .lock()
        .map_err(|_| "State lock poisoned".to_string())?
        .clone();
    tauri::async_runtime::spawn_blocking(move || patcher::get_status(&dir))
        .await
        .map_err(|e| format!("Task error: {e}"))
}

#[tauri::command]
async fn set_antigravity_dir(
    dir: String,
    state: State<'_, AppState>,
) -> Result<PatcherStatus, String> {
    if state.op_in_progress.load(Ordering::SeqCst) {
        return Err("Нельзя менять каталог Antigravity во время выполнения операции.".to_string());
    }
    let trimmed = dir.trim().to_string();
    if trimmed.is_empty() {
        return Err("Не указан каталог Antigravity.".to_string());
    }
    let trimmed_for_status = trimmed.clone();
    let status = tauri::async_runtime::spawn_blocking(move || patcher::get_status(&trimmed_for_status))
        .await
        .map_err(|e| format!("Task error: {e}"))?;
    if status.state != "not_found" {
        let mut guard = state
            .antigravity_dir
            .lock()
            .map_err(|_| "State lock poisoned".to_string())?;
        if state.op_in_progress.load(Ordering::SeqCst) {
            return Err("Нельзя менять каталог Antigravity во время выполнения операции.".to_string());
        }
        *guard = trimmed;
    }
    Ok(status)
}

#[tauri::command]
async fn count_wallpapers(dir: String) -> usize {
    let trimmed = dir.trim().to_string();
    if trimmed.is_empty() {
        return 0;
    }
    tauri::async_runtime::spawn_blocking(move || system::count_workshop_items(Path::new(&trimmed)))
        .await
        .unwrap_or(0)
}

#[tauri::command]
async fn run_diagnostics(state: State<'_, AppState>) -> Result<DiagnosticsResult, String> {
    let dir = state
        .antigravity_dir
        .lock()
        .map_err(|_| "State lock poisoned".to_string())?
        .clone();
    tauri::async_runtime::spawn_blocking(move || patcher::dry_run(&dir))
        .await
        .map_err(|e| format!("Task error: {e}"))
}

#[tauri::command]
async fn apply_patch(
    options: ModuleOptions,
    window: Window,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let op_guard = OpGuard::try_acquire(&state.op_in_progress)?;
    let trimmed_path = options.antigravity_path.trim().to_string();
    if trimmed_path.is_empty() {
        return Err("Не указан каталог Antigravity.".to_string());
    }
    if let Ok(mut guard) = state.antigravity_dir.lock() {
        *guard = trimmed_path;
    }

    let display_cap = window
        .primary_monitor()
        .ok()
        .flatten()
        .or_else(|| window.current_monitor().ok().flatten())
        .map(|m| {
            let sz = m.size();
            (sz.width.clamp(1280, 3840), sz.height.clamp(720, 2160))
        });

    tauri::async_runtime::spawn_blocking(move || {
        let _guard = op_guard;
        patcher::apply_patch_with_display_cap(&options, display_cap, |stage, percent, level| {
            let _ = window.emit(
                "patch-progress",
                ProgressEvent {
                    stage: stage.to_string(),
                    percent,
                    level: level.to_string(),
                },
            );
        })
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn restore_original(window: Window, state: State<'_, AppState>) -> Result<(), String> {
    let op_guard = OpGuard::try_acquire(&state.op_in_progress)?;
    let dir = state
        .antigravity_dir
        .lock()
        .map_err(|_| "State lock poisoned".to_string())?
        .clone();

    tauri::async_runtime::spawn_blocking(move || {
        let _guard = op_guard;
        patcher::restore_original(&dir, |stage, percent, level| {
            let _ = window.emit(
                "patch-progress",
                ProgressEvent {
                    stage: stage.to_string(),
                    percent,
                    level: level.to_string(),
                },
            );
        })
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn launch_antigravity(state: State<'_, AppState>) -> Result<(), String> {
    let dir = state
        .antigravity_dir
        .lock()
        .map_err(|_| "State lock poisoned".to_string())?
        .clone();
    tauri::async_runtime::spawn_blocking(move || system::launch_antigravity(&dir))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn open_custom_wallpapers() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let cust = patcher::locate_customization_dir()
            .ok_or_else(|| "Каталог customization/ не найден.".to_string())?;
        let custom_dir = patcher::resolve_custom_wallpapers_dir(&cust);
        system::create_dir_all_for_sudo(&custom_dir)
            .map_err(|e| format!("Не удалось создать папку custom_wallpapers: {e}"))?;
        system::open_folder_in_file_manager(&custom_dir)?;
        Ok(custom_dir.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn get_theme_hint(workshop_dir: Option<String>) -> system::ThemeHint {
    let ws = workshop_dir.unwrap_or_default();
    tauri::async_runtime::spawn_blocking(move || system::read_theme_hint(&ws))
        .await
        .unwrap_or_default()
}

#[tauri::command]
async fn relaunch_as_admin(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let _op_guard = OpGuard::try_acquire(&state.op_in_progress)?;
    let dir = state
        .antigravity_dir
        .lock()
        .map_err(|_| "State lock poisoned".to_string())?
        .clone();
    tauri::async_runtime::spawn_blocking(move || system::relaunch_as_admin(&dir))
        .await
        .map_err(|e| format!("Task error: {e}"))??;
    app.exit(0);
    Ok(())
}

#[tauri::command]
async fn load_patcher_ui_settings() -> patcher::PatcherUiSettings {
    tauri::async_runtime::spawn_blocking(patcher::load_patcher_ui_settings)
        .await
        .unwrap_or_default()
}

#[tauri::command]
async fn save_patcher_ui_settings(
    settings: patcher::PatcherUiSettings,
) -> Result<patcher::PatcherUiSettings, String> {
    tauri::async_runtime::spawn_blocking(move || patcher::save_patcher_ui_settings(settings))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn get_presets_dir() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(|| {
        patcher::resolve_presets_dir().map(|p| p.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn export_settings_bundle(target_path: String, kind: Option<String>) -> Result<String, String> {
    let trimmed = target_path.trim().to_string();
    if trimmed.is_empty() {
        return Err("Не указан путь сохранения настроек.".to_string());
    }
    let is_theme = matches!(kind.as_deref(), Some("theme"));
    tauri::async_runtime::spawn_blocking(move || {
        if is_theme {
            patcher::export_theme_bundle(Path::new(&trimmed))
        } else {
            patcher::export_settings_bundle(Path::new(&trimmed))
        }
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn import_settings_bundle(source_path: String) -> Result<String, String> {
    let trimmed = source_path.trim().to_string();
    if trimmed.is_empty() {
        return Err("Не указан путь файла настроек.".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || patcher::import_settings_bundle(Path::new(&trimmed)))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn check_for_updates() -> patcher::UpdateCheckResult {
    tauri::async_runtime::spawn_blocking(patcher::check_github_latest_release)
        .await
        .unwrap_or_else(|e| patcher::UpdateCheckResult {
            status: "offline".to_string(),
            current_version: env!("CARGO_PKG_VERSION").to_string(),
            latest_version: None,
            has_update: false,
            release_url: patcher::GITHUB_RELEASES_PAGE_URL.to_string(),
            download_url: None,
            asset_name: None,
            release_notes: None,
            checked_at: chrono::Utc::now().to_rfc3339(),
            error: Some(format!("Task error: {e}")),
        })
}

#[tauri::command]
async fn install_patcher_update(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    download_url: String,
) -> Result<String, String> {
    let _guard = OpGuard::try_acquire(&state.op_in_progress)?;
    let url = download_url.trim().to_string();
    let res = tauri::async_runtime::spawn_blocking(move || patcher::install_patcher_update(&url))
        .await
        .map_err(|e| format!("Task error: {e}"))??;
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(120));
        app.exit(0);
    });
    Ok(res)
}

#[tauri::command]
async fn open_release_url(url: String) -> Result<(), String> {
    let clean = patcher::sanitize_release_url(Some(&url));
    tauri::async_runtime::spawn_blocking(move || system::open_external_https_url(&clean))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn get_profiles_overview(state: State<'_, AppState>) -> Result<bundles::ProfilesOverview, String> {
    let dir = state
        .antigravity_dir
        .lock()
        .map_err(|_| "State lock poisoned".to_string())?
        .clone();
    tauri::async_runtime::spawn_blocking(move || bundles::get_profiles_overview(&dir))
        .await
        .map_err(|e| format!("Task error: {e}"))
}

#[tauri::command]
async fn sync_shared_vault_offline(
    state: State<'_, AppState>,
    target_profile_ids: Vec<String>,
    force: Option<bool>,
) -> Result<bundles::SyncOfflineResult, String> {
    let _guard = OpGuard::try_acquire(&state.op_in_progress)?;
    let dir = state
        .antigravity_dir
        .lock()
        .map_err(|_| "State lock poisoned".to_string())?
        .clone();
    let force_sync = force.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        bundles::sync_shared_vault_offline(&dir, target_profile_ids, force_sync)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn export_agy_bundle(
    state: State<'_, AppState>,
    target_path: String,
    options: bundles::BundleExportOptions,
) -> Result<String, String> {
    let _guard = OpGuard::try_acquire(&state.op_in_progress)?;
    let trimmed = target_path.trim().to_string();
    if trimmed.is_empty() {
        return Err("Не указан путь сохранения архива настроек.".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || {
        bundles::export_agy_bundle(Path::new(&trimmed), options)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn inspect_agy_bundle(source_path: String) -> Result<bundles::BundleInspectReport, String> {
    let trimmed = source_path.trim().to_string();
    if trimmed.is_empty() {
        return Err("Не указан путь к архиву настроек.".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || {
        bundles::inspect_agy_bundle(Path::new(&trimmed))
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn import_agy_bundle(
    state: State<'_, AppState>,
    options: bundles::BundleImportOptions,
) -> Result<bundles::BundleImportResult, String> {
    let _guard = OpGuard::try_acquire(&state.op_in_progress)?;
    let dir = state
        .antigravity_dir
        .lock()
        .map_err(|_| "State lock poisoned".to_string())?
        .clone();
    tauri::async_runtime::spawn_blocking(move || bundles::import_agy_bundle(&dir, options))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn open_user_config_dir() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let dir = patcher::resolve_active_config_dir()?;
        system::create_dir_all_for_sudo(&dir)
            .map_err(|e| format!("Не удалось открыть папку user_config: {e}"))?;
        system::open_folder_in_file_manager(&dir)?;
        Ok(dir.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn open_dev_dumps_dir() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let dir = patcher::resolve_dev_dumps_dir()?;
        system::open_folder_in_file_manager(&dir)?;
        Ok(dir.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn collect_ai_dev_report(
    ui_logs: Vec<String>,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let dir = state
        .antigravity_dir
        .lock()
        .map_err(|_| "State lock poisoned".to_string())?
        .clone();
    tauri::async_runtime::spawn_blocking(move || patcher::collect_ai_dev_report(&dir, &ui_logs))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

fn parse_cli_ag_dir() -> Option<String> {
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        if let Some(rest) = arg.strip_prefix("--ag-dir=") {
            let trimmed = rest.trim().trim_matches('"');
            if !trimmed.is_empty() && system::is_valid_antigravity_dir(Path::new(trimmed)) {
                return Some(trimmed.to_string());
            }
        } else if arg == "--ag-dir" {
            if let Some(next_val) = args.next() {
                let trimmed = next_val.trim().trim_matches('"');
                if !trimmed.is_empty() && system::is_valid_antigravity_dir(Path::new(trimmed)) {
                    return Some(trimmed.to_string());
                }
            }
        }
    }
    None
}

fn parse_cli_ag_config_dir() -> Option<std::path::PathBuf> {
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        let raw = if let Some(rest) = arg.strip_prefix("--ag-config-dir=") {
            Some(rest.to_string())
        } else if arg == "--ag-config-dir" {
            args.next()
        } else {
            None
        };
        if let Some(val) = raw {
            let trimmed = val.trim().trim_matches('"');
            if !trimmed.is_empty() {
                let p = std::path::PathBuf::from(trimmed);
                if p.is_absolute()
                    && p.file_name()
                        .and_then(|n| n.to_str())
                        .map(|n| n.eq_ignore_ascii_case("antigravity"))
                        .unwrap_or(false)
                {
                    return Some(p);
                }
            }
        }
    }
    None
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    if let Some(cfg_dir) = parse_cli_ag_config_dir() {
        system::set_antigravity_config_dir_override(cfg_dir);
    }
    let detected = parse_cli_ag_dir().unwrap_or_else(system::find_antigravity_dir);

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState {
            antigravity_dir: Mutex::new(detected),
            op_in_progress: Arc::new(AtomicBool::new(false)),
        })
        .setup(|app| {
            if let Some(win) = app.get_webview_window("main") {
                if let Ok(Some(mon)) = win.current_monitor() {
                    let scale = mon.scale_factor();
                    let wa = mon.work_area();
                    let wa_w = (wa.size.width as f64) / scale;
                    let wa_h = (wa.size.height as f64) / scale;
                    if let Ok(cur) = win.outer_size() {
                        let cur_w = (cur.width as f64) / scale;
                        let cur_h = (cur.height as f64) / scale;
                        let target_w = cur_w.min((wa_w - 32.0).max(480.0));
                        let target_h = cur_h.min((wa_h - 32.0).max(460.0));
                        if (target_w - cur_w).abs() > 1.0 || (target_h - cur_h).abs() > 1.0 {
                            let _ = win.set_size(tauri::LogicalSize::new(target_w, target_h));
                            let _ = win.center();
                        }
                    }
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let state = window.state::<AppState>();
                if state.op_in_progress.load(Ordering::SeqCst) {
                    api.prevent_close();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_status,
            set_antigravity_dir,
            count_wallpapers,
            run_diagnostics,
            apply_patch,
            restore_original,
            launch_antigravity,
            open_custom_wallpapers,
            get_theme_hint,
            relaunch_as_admin,
            load_patcher_ui_settings,
            save_patcher_ui_settings,
            get_presets_dir,
            export_settings_bundle,
            import_settings_bundle,
            open_user_config_dir,
            open_dev_dumps_dir,
            collect_ai_dev_report,
            check_for_updates,
            install_patcher_update,
            open_release_url,
            get_profiles_overview,
            sync_shared_vault_offline,
            export_agy_bundle,
            inspect_agy_bundle,
            import_agy_bundle,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Ave Maria Patcher");
}
