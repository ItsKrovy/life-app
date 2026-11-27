use super::{monitor, storage, windows, Cache, Shared, View, WorkerConfig};
use crate::{
    alerts::{Alert, HeaterTracker},
    model::{normalize_server, Preferences},
};
use chrono::Utc;
use std::sync::Arc;
use tauri::{Manager, State, WebviewWindow};
use tauri_plugin_autostart::ManagerExt;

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
    Ok(View {
        preferences,
        heater: inner
            .cache
            .heater
            .as_ref()
            .map(|s| s.status(Utc::now().timestamp_millis())),
        sync_status: inner.sync_status.clone(),
        realtime_status: inner.realtime_status.clone(),
        last_sync: inner.last_sync,
        notification_error: inner.notification_error.clone(),
        version: app.package_info().version.to_string(),
        updates: state.updates.view(),
        shortcut: state.shortcuts.lock().unwrap().view(),
        remote: state.remote.lock().unwrap().view(),
    })
}

#[tauri::command]
pub async fn save_settings(
    app: tauri::AppHandle,
    window: WebviewWindow,
    state: State<'_, Arc<Shared>>,
    mut preferences: Preferences,
    secret: String,
) -> Result<(), String> {
    windows::require_settings(&window)?;
    let _guard = state.config_lock.lock().await;
    preferences.server = normalize_server(&preferences.server)?;
    let previous = state.config_tx.borrow().clone();
    let changed_server = previous.preferences.server != preferences.server;
    let secret = if secret.trim().is_empty() && !changed_server {
        previous
            .secret
            .clone()
            .ok_or("Мэдээлэл холбохын тулд гар утасны нууцыг оруулна уу.")?
    } else {
        secret.trim().to_owned()
    };
    if secret.is_empty() {
        return Err("Мэдээлэл холбохын тулд гар утасны нууцыг оруулна уу.".into());
    }
    // Validate first. Wrong secrets and failed servers never replace working settings.
    let snapshot = monitor::fetch_snapshot(&preferences.server, &secret).await?;
    storage::set_secret(&storage::mobile_account(&preferences.server), &secret)?;
    if changed_server {
        super::remote::suspend(&state);
    }
    preferences.connected = true;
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
    state.config_tx.send_replace(WorkerConfig {
        generation: previous.generation + 1,
        preferences,
        secret: Some(secret),
    });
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
    storage::forget_secret(&storage::mobile_account(&preferences.server))?;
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
        storage::write(&state.directory.join("cache.json"), &inner.cache)?;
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
