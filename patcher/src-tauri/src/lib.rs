mod accounts_net;
mod asar;
mod binary_patch;
mod ls_log;
mod patcher;
mod system;

use accounts_net::{
    AccountsOverview, NetworkOverview, NetworkTestResult, SaveNetworkRequest,
    StandaloneVerifyResult, TestNetworkRequest,
};
use patcher::{AutoPatchResult, DiagnosticsResult, ModuleOptions, PatcherStatus, ProgressEvent};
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
    {
        let mut guard = state
            .antigravity_dir
            .lock()
            .map_err(|_| "State lock poisoned".to_string())?;
        if state.op_in_progress.load(Ordering::SeqCst) {
            return Err("Нельзя менять каталог Antigravity во время выполнения операции.".to_string());
        }
        *guard = trimmed.clone();
    }
    tauri::async_runtime::spawn_blocking(move || patcher::get_status(&trimmed))
        .await
        .map_err(|e| format!("Task error: {e}"))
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

    tauri::async_runtime::spawn_blocking(move || {
        let _guard = op_guard;
        patcher::apply_patch(&options, |stage, percent, level| {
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
async fn get_accounts_overview() -> Result<AccountsOverview, String> {
    tauri::async_runtime::spawn_blocking(accounts_net::get_accounts_overview)
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn set_startup_mode(
    mode: String,
    primary_account_id: Option<String>,
) -> Result<AccountsOverview, String> {
    tauri::async_runtime::spawn_blocking(move || {
        accounts_net::set_startup_mode(&mode, primary_account_id.as_deref())
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn rename_account(id: String, label: String) -> Result<AccountsOverview, String> {
    tauri::async_runtime::spawn_blocking(move || accounts_net::rename_account(&id, &label))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn set_account_proxy(
    id: String,
    proxy_mode: String,
    proxy_url: String,
    keep_existing_url: bool,
) -> Result<AccountsOverview, String> {
    tauri::async_runtime::spawn_blocking(move || {
        accounts_net::set_account_proxy(&id, &proxy_mode, &proxy_url, keep_existing_url)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn add_account(
    label: String,
    state: State<'_, AppState>,
) -> Result<AccountsOverview, String> {
    let op_guard = OpGuard::try_acquire(&state.op_in_progress)?;
    let dir = state
        .antigravity_dir
        .lock()
        .map_err(|_| "State lock poisoned".to_string())?
        .clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = op_guard;
        accounts_net::add_account(&dir, &label)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn delete_account(
    id: String,
    purge_data: bool,
    state: State<'_, AppState>,
) -> Result<AccountsOverview, String> {
    let op_guard = OpGuard::try_acquire(&state.op_in_progress)?;
    let dir = state
        .antigravity_dir
        .lock()
        .map_err(|_| "State lock poisoned".to_string())?
        .clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = op_guard;
        accounts_net::delete_account(&dir, &id, purge_data)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn repair_account_isolation(
    id: String,
    state: State<'_, AppState>,
) -> Result<AccountsOverview, String> {
    let op_guard = OpGuard::try_acquire(&state.op_in_progress)?;
    let dir = state
        .antigravity_dir
        .lock()
        .map_err(|_| "State lock poisoned".to_string())?
        .clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = op_guard;
        accounts_net::repair_account_isolation(&dir, &id)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn set_default_isolation(
    enabled: bool,
    purge_data: bool,
    state: State<'_, AppState>,
) -> Result<AccountsOverview, String> {
    let op_guard = OpGuard::try_acquire(&state.op_in_progress)?;
    let dir = state
        .antigravity_dir
        .lock()
        .map_err(|_| "State lock poisoned".to_string())?
        .clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = op_guard;
        accounts_net::set_default_isolation(&dir, enabled, purge_data)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn grant_account_folder(
    id: String,
    folder: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let op_guard = OpGuard::try_acquire(&state.op_in_progress)?;
    let dir = state
        .antigravity_dir
        .lock()
        .map_err(|_| "State lock poisoned".to_string())?
        .clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = op_guard;
        accounts_net::grant_account_folder(&dir, &id, &folder)
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn get_network_overview() -> Result<NetworkOverview, String> {
    tauri::async_runtime::spawn_blocking(accounts_net::get_network_overview)
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn save_network_settings(req: SaveNetworkRequest) -> Result<NetworkOverview, String> {
    tauri::async_runtime::spawn_blocking(move || accounts_net::save_network_settings(&req))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn test_network_route(
    req: TestNetworkRequest,
    state: State<'_, AppState>,
) -> Result<NetworkTestResult, String> {
    let dir = state
        .antigravity_dir
        .lock()
        .map_err(|_| "State lock poisoned".to_string())?
        .clone();
    tauri::async_runtime::spawn_blocking(move || accounts_net::test_network_route(&dir, &req))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn verify_standalone_bypass(
    network_config: Option<SaveNetworkRequest>,
    state: State<'_, AppState>,
) -> Result<StandaloneVerifyResult, String> {
    let dir = state
        .antigravity_dir
        .lock()
        .map_err(|_| "State lock poisoned".to_string())?
        .clone();
    tauri::async_runtime::spawn_blocking(move || {
        accounts_net::verify_standalone_bypass(&dir, network_config.as_ref())
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn set_auto_patch(
    enabled: bool,
    state: State<'_, AppState>,
) -> Result<PatcherStatus, String> {
    let dir = state
        .antigravity_dir
        .lock()
        .map_err(|_| "State lock poisoned".to_string())?
        .clone();
    tauri::async_runtime::spawn_blocking(move || patcher::set_auto_patch_enabled(&dir, enabled))
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn run_auto_patch_now(
    window: Window,
    state: State<'_, AppState>,
) -> Result<AutoPatchResult, String> {
    let op_guard = OpGuard::try_acquire(&state.op_in_progress)?;
    let dir = state
        .antigravity_dir
        .lock()
        .map_err(|_| "State lock poisoned".to_string())?
        .clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = op_guard;
        patcher::check_and_run_auto_patch(&dir, std::time::Duration::from_millis(800), false, |stage, percent, level| {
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
async fn patch_integration_binary(
    binary_path: String,
    enable: bool,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let _op_guard = OpGuard::try_acquire(&state.op_in_progress)?;
    tauri::async_runtime::spawn_blocking(move || {
        let p = Path::new(binary_path.trim());
        if enable {
            match binary_patch::patch_binary(p, true, true)? {
                binary_patch::BinaryPatchOutcome::Repatched { field_count, proxy_count } => {
                    Ok(format!("patched:{field_count}:{proxy_count}"))
                }
                binary_patch::BinaryPatchOutcome::AlreadyPatched => Ok("already_patched".to_string()),
                binary_patch::BinaryPatchOutcome::SignatureMissing => {
                    Err("Сигнатура обхода не найдена в выбранном бинарнике.".to_string())
                }
            }
        } else {
            let rev = binary_patch::unpatch_binary(p)?;
            Ok(format!("unpatched:{}:{}", rev.reverted_fields, rev.reverted_proxy))
        }
    })
    .await
    .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn cleanup_unlocker_conflict() -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(binary_patch::cleanup_external_unlocker)
        .await
        .map_err(|e| format!("Task error: {e}"))?
}

#[tauri::command]
async fn full_deactivate(
    revert_asar: bool,
    clean_external: bool,
    window: Window,
    state: State<'_, AppState>,
) -> Result<Vec<String>, String> {
    let op_guard = OpGuard::try_acquire(&state.op_in_progress)?;
    let dir = state
        .antigravity_dir
        .lock()
        .map_err(|_| "State lock poisoned".to_string())?
        .clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = op_guard;
        accounts_net::full_deactivate(&dir, revert_asar, clean_external, |stage, percent, level| {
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let detected = system::find_antigravity_dir();

    if std::env::args().any(|a| a == "--auto-patch") {
        let dir = if !detected.is_empty() {
            detected
        } else {
            patcher::read_patch_state().antigravity_path
        };
        if !dir.is_empty() {
            let _ = patcher::check_and_run_auto_patch(
                &dir,
                std::time::Duration::from_millis(1500),
                true,
                |_, _, _| {},
            );
        }
        return;
    }

    let op_flag = Arc::new(AtomicBool::new(false));
    let watcher_flag = Arc::clone(&op_flag);

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState {
            antigravity_dir: Mutex::new(detected),
            op_in_progress: op_flag,
        })
        .setup(move |app| {
            let handle = app.handle().clone();
            std::thread::spawn(move || loop {
                std::thread::sleep(std::time::Duration::from_secs(18));
                if watcher_flag
                    .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
                    .is_ok()
                {
                    let dir = handle
                        .state::<AppState>()
                        .antigravity_dir
                        .lock()
                        .map(|g| g.clone())
                        .unwrap_or_default();
                    let res = patcher::check_and_run_auto_patch(
                        &dir,
                        std::time::Duration::from_millis(1500),
                        true,
                        |stage, percent, level| {
                            let _ = handle.emit(
                                "patch-progress",
                                ProgressEvent {
                                    stage: stage.to_string(),
                                    percent,
                                    level: level.to_string(),
                                },
                            );
                        },
                    );
                    watcher_flag.store(false, Ordering::SeqCst);
                    if let Ok(auto_res) = res {
                        if auto_res.ran && !auto_res.message.is_empty() {
                            let _ = handle.emit("auto-patch-event", auto_res);
                        }
                    }
                }
            });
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
            get_accounts_overview,
            set_startup_mode,
            rename_account,
            set_account_proxy,
            add_account,
            delete_account,
            repair_account_isolation,
            set_default_isolation,
            grant_account_folder,
            get_network_overview,
            save_network_settings,
            test_network_route,
            verify_standalone_bypass,
            set_auto_patch,
            run_auto_patch_now,
            patch_integration_binary,
            cleanup_unlocker_conflict,
            full_deactivate,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Ave Maria Patcher");
}
