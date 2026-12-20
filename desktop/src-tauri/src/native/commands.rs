use super::{monitor, security, storage, windows, Cache, Shared, View, WorkerConfig};
use crate::{
    alerts::{Alert, HeaterTracker},
    model::{normalize_server, Preferences},
};
use chrono::Utc;
use std::sync::Arc;
use tauri::{Manager, State, WebviewWindow};
use tauri_plugin_autostart::ManagerExt;

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Enrollment {
    password: String,
    secret_key: String,
    device_code: String,
}

#[tauri::command]
pub fn get_state(
    app: tauri::AppHandle,
    window: WebviewWindow,
    state: State<'_, Arc<Shared>>,
) -> Result<View, String> {
    windows::require_settings(&window)?;
    let inner = state.inner.lock().unwrap();
    let mut preferences = inner.preferences.clone();
    preferences.start_with_windows = app.autolaunch().is_enabled().unwrap_or(false);
    let overview = if security::encrypted_only()
        && preferences.connected
        && window.is_focused().unwrap_or(false)
    {
        security::overview()
    } else {
        None
    };
    let schedule = if security::encrypted_only() {
        overview.as_ref().and_then(|v| v.heater.as_ref())
    } else {
        inner.cache.heater.as_ref()
    };
    Ok(View {
        preferences,
        heater: schedule.map(|s| s.status(Utc::now().timestamp_millis())),
        overview,
        sync_status: inner.sync_status.clone(),
        realtime_status: inner.realtime_status.clone(),
        last_sync: inner.last_sync,
        notification_error: inner.notification_error.clone(),
        version: app.package_info().version.to_string(),
        updates: state.updates.view(),
        shortcut: state.shortcuts.lock().unwrap().view(),
        remote: state.remote.lock().unwrap().view(),
        security_v2: security::enabled(),
        encrypted_only: security::encrypted_only(),
        vault_unlocked: (security::vault_enabled() && inner.preferences.connected)
            .then(security::vault_unlocked),
    })
}

#[tauri::command]
pub async fn unlock_vault(
    window: WebviewWindow,
    state: State<'_, Arc<Shared>>,
    password: String,
    secret_key: String,
    recovery: String,
) -> Result<(), String> {
    windows::require_settings(&window)?;
    let _guard = state
        .config_lock
        .try_lock()
        .map_err(|_| crate::vault::LOCKED)?;
    if !state.inner.lock().unwrap().preferences.connected {
        return Err("Эхлээд төхөөрөмжөө холбоно уу.".into());
    }
    security::unlock_vault(&window, password, secret_key, recovery).await?;
    if security::encrypted_only() {
        security::verify_shadow(&state.directory, true).await?;
    }
    Ok(())
}

#[tauri::command]
pub async fn verify_shadow(
    window: WebviewWindow,
    state: State<'_, Arc<Shared>>,
) -> Result<i32, String> {
    windows::require_settings(&window)?;
    let _guard = state
        .config_lock
        .try_lock()
        .map_err(|_| crate::vault::LOCKED)?;
    if !window.is_focused().unwrap_or(false) || !state.inner.lock().unwrap().preferences.connected {
        return Err(crate::vault::LOCKED.into());
    }
    security::verify_shadow(&state.directory, security::encrypted_only()).await
}

#[tauri::command]
pub fn lock_vault(window: WebviewWindow) -> Result<(), String> {
    windows::require_settings(&window)?;
    security::forget_vault()
}

#[tauri::command]
pub async fn resume_vault(
    window: WebviewWindow,
    state: State<'_, Arc<Shared>>,
) -> Result<(), String> {
    windows::require_settings(&window)?;
    let _guard = state.config_lock.lock().await;
    if !state.inner.lock().unwrap().preferences.connected {
        return Ok(());
    }
    if security::resume_vault(&window).await? {
        security::verify_shadow(&state.directory, true).await?;
    }
    Ok(())
}

#[tauri::command]
pub async fn save_settings(
    app: tauri::AppHandle,
    window: WebviewWindow,
    state: State<'_, Arc<Shared>>,
    mut preferences: Preferences,
    secret: String,
    enrollment: Option<Enrollment>,
) -> Result<(), String> {
    windows::require_settings(&window)?;
    let _guard = state.config_lock.lock().await;
    preferences.server = if security::enabled() {
        security::hub()?
    } else {
        normalize_server(&preferences.server)?
    };
    let previous = state.config_tx.borrow().clone();
    let changed_server = previous.preferences.server != preferences.server;
    let secret = if security::enabled() {
        if let Some(input) = enrollment {
            if !input.password.is_empty()
                || !input.secret_key.is_empty()
                || !input.device_code.is_empty()
            {
                security::sign_in(input.password, input.secret_key, input.device_code).await?;
            }
        }
        None
    } else {
        let credential = if secret.trim().is_empty() && !changed_server {
            previous.secret.clone()
        } else {
            let input = secret.trim();
            (!input.is_empty()).then(|| input.to_owned())
        };
        Some(credential.ok_or("Мэдээлэл холбохын тулд гар утасны нууцыг оруулна уу.")?)
    };
    preferences.connected = true;
    let next = WorkerConfig {
        generation: previous.generation + 1,
        preferences: preferences.clone(),
        secret,
    };
    let snapshot = monitor::fetch_snapshot(&next).await?;
    if let Some(secret) = &next.secret {
        storage::set_secret(&storage::mobile_account(&preferences.server), secret)?;
    }
    if changed_server {
        super::remote::suspend(&state);
    }
    let old_startup = app.autolaunch().is_enabled().unwrap_or(false);
    if preferences.start_with_windows {
        app.autolaunch().enable()
    } else {
        app.autolaunch().disable()
    }
    .map_err(|_| "Windows эхлүүлэх тохиргоог өөрчилж чадаагүй.")?;
    if let Err(error) = storage::write(&state.directory.join("preferences.json"), &preferences) {
        let _ = if old_startup {
            app.autolaunch().enable()
        } else {
            app.autolaunch().disable()
        };
        return Err(error);
    }
    {
        let mut inner = state.inner.lock().unwrap();
        if changed_server || !previous.preferences.connected {
            inner.cache = Cache::default();
            inner.seeded = false;
            inner.heater_tracker = HeaterTracker::default();
        }
        inner.preferences = preferences.clone();
        inner.generation = previous.generation + 1;
        monitor::apply_snapshot(&mut inner, snapshot, &state.directory);
    }
    state.config_tx.send_replace(next);
    if changed_server {
        if let Some(life) = app.get_webview_window("life") {
            let _ = life.destroy();
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn disconnect(
    window: WebviewWindow,
    state: State<'_, Arc<Shared>>,
) -> Result<(), String> {
    windows::require_settings(&window)?;
    let _guard = state.config_lock.lock().await;
    let generation = state.config_tx.borrow().generation + 1;
    super::remote::suspend(&state);
    let mut preferences = state.inner.lock().unwrap().preferences.clone();
    if security::enabled() {
        security::sign_out().await?;
    } else {
        storage::forget_secret(&storage::mobile_account(&preferences.server))?;
    }
    preferences.connected = false;
    storage::write(&state.directory.join("preferences.json"), &preferences)?;
    {
        let mut inner = state.inner.lock().unwrap();
        inner.preferences = preferences.clone();
        inner.generation = generation;
        inner.cache = Cache::default();
        inner.seeded = false;
        inner.heater_tracker = HeaterTracker::default();
        inner.last_sync = None;
        inner.sync_status = "Мэдээлэл холбоогүй болсон".into();
        inner.realtime_status = "Холболт тасарсан".into();
        if !security::enabled() {
            storage::write(&state.directory.join("cache.json"), &inner.cache)?;
        }
    }
    state.config_tx.send_replace(WorkerConfig {
        generation,
        preferences,
        secret: None,
    });
    Ok(())
}

#[tauri::command]
pub async fn open_life(app: tauri::AppHandle, window: WebviewWindow) -> Result<(), String> {
    windows::require_settings(&window)?;
    windows::open_life(&app).await
}
#[tauri::command]
pub fn refresh(window: WebviewWindow, state: State<'_, Arc<Shared>>) -> Result<(), String> {
    windows::require_settings(&window)?;
    state.refresh.notify_one();
    Ok(())
}
#[tauri::command]
pub fn test_notification(
    app: tauri::AppHandle,
    window: WebviewWindow,
    state: State<'_, Arc<Shared>>,
) -> Result<(), String> {
    windows::require_settings(&window)?;
    state.inner.lock().unwrap().notification_error = None;
    super::notify(
        &app,
        &state,
        Alert {
            title: "Life мэдэгдэл бэлэн байна".into(),
            body: "Life нь таны системний хавтан дээр байх үед дулааны болон өөрчлөлтийн сэрэмжлүүлэг гарч болно."
                .into(),
        },
    );
    Ok(())
}
