mod commands;
mod monitor;
mod remote;
mod security;
mod shortcuts;
mod storage;
mod updates;
mod windows;

use crate::{
    alerts::{Alert, ExpenseTracker, HeaterTracker},
    model::{Preferences, Realtime},
    schedule::{HeaterSchedule, HeaterStatus},
};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
};
use tauri::{
    menu::{Menu, MenuItem, Submenu},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Manager,
};
use tauri_plugin_notification::NotificationExt;
use tokio::sync::{watch, Notify};

#[derive(Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Cache {
    pub heater: Option<HeaterSchedule>,
    pub fasting: Option<crate::fasting::FastingSnapshot>,
    pub fasting_tracker: crate::fasting::FastingTracker,
    pub expenses: ExpenseTracker,
    pub generated_at: Option<i64>,
}

pub struct Inner {
    pub generation: u64,
    pub preferences: Preferences,
    pub cache: Cache,
    pub heater_tracker: HeaterTracker,
    pub seeded: bool,
    pub sync_status: String,
    pub realtime_status: String,
    pub realtime: Realtime,
    pub last_sync: Option<i64>,
    pub fasting_anchor: Option<(i64, std::time::Instant)>,
    pub notification_error: Option<String>,
}

#[derive(Clone)]
pub struct WorkerConfig {
    pub generation: u64,
    pub preferences: Preferences,
    pub secret: Option<String>,
}

impl WorkerConfig {
    fn authorized_configuration(&self) -> bool {
        self.preferences.connected && (self.secret.is_some() || security::enabled())
    }
}

pub struct Shared {
    pub inner: Mutex<Inner>,
    pub directory: PathBuf,
    pub config_tx: watch::Sender<WorkerConfig>,
    pub refresh: Notify,
    pub config_lock: tokio::sync::Mutex<()>,
    pub updates: updates::Updates,
    pub shortcuts: Mutex<shortcuts::Shortcuts>,
    pub remote: Mutex<remote::Remote>,
    pub remote_work: tokio::sync::Mutex<()>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct View {
    pub preferences: Preferences,
    pub heater: Option<HeaterStatus>,
    pub sync_status: String,
    pub realtime_status: String,
    pub last_sync: Option<i64>,
    pub notification_error: Option<String>,
    pub version: String,
    pub updates: updates::UpdateView,
    pub shortcut: shortcuts::ShortcutView,
    pub remote: remote::RemoteView,
    pub security_v2: bool,
    pub encrypted_only: bool,
    pub vault_unlocked: Option<bool>,
    pub overview: Option<crate::vault::Overview>,
}

pub fn notify(app: &tauri::AppHandle, shared: &Shared, alert: Alert) {
    if app
        .notification()
        .builder()
        .title(alert.title)
        .body(alert.body)
        .show()
        .is_err()
    {
        shared.inner.lock().unwrap().notification_error = Some("Windows мэдэгдэл үзүүлж чадаагүй. Life-г суулгаж, Windows тохиргоодоо мэдэгдлийг идэвхжүүлнэ үү.".into());
    }
}

pub fn run() {
    let context = tauri::generate_context!();
    if security::isolated() {
        assert_eq!(
            context.config().identifier,
            "life.desktop.security.pilot",
            "The isolated pilot requires its own bundle identifier."
        );
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            windows::open_life_async(app.clone())
        }))
        .plugin(tauri_plugin_notification::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(shortcuts::handle)
                .build(),
        )
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--background"]),
        ))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            commands::get_state,
            commands::unlock_vault,
            commands::resume_vault,
            commands::lock_vault,
            commands::verify_shadow,
            commands::save_settings,
            commands::disconnect,
            commands::open_life,
            shortcuts::save_shortcut,
            commands::refresh,
            commands::test_notification,
            updates::save_update_token,
            updates::forget_update_token,
            updates::check_updates,
            updates::install_update,
            remote::save_remote_settings,
            remote::cancel_remote_shutdown
        ])
        .setup(|app| {
            let mut directory = app.path().app_local_data_dir()?;
            if security::encrypted_only() {
                directory.push("encrypted-v1");
            }
            std::fs::create_dir_all(&directory)?;
            let mut preferences: Preferences = storage::read(&directory.join("preferences.json"));
            preferences.server = crate::model::normalize_server(&preferences.server)
                .unwrap_or_else(|_| crate::model::PRODUCTION_SERVER.into());
            if security::enabled() {
                preferences.server = security::hub().unwrap_or_default();
                preferences.connected = !preferences.server.is_empty() && security::has_refresh();
            }
            let secret = if !security::enabled() && preferences.connected {
                storage::get_secret(&storage::mobile_account(&preferences.server))
            } else {
                None
            };
            if !security::enabled() && secret.is_none() {
                preferences.connected = false;
            }
            let cache: Cache = if security::enabled() || !preferences.connected {
                Cache::default()
            } else {
                storage::read(&directory.join("cache.json"))
            };
            let mut heater_tracker = HeaterTracker::default();
            heater_tracker.reset(cache.heater.as_ref(), Utc::now().timestamp_millis());
            let (config_tx, config_rx) = watch::channel(WorkerConfig {
                generation: 0,
                preferences: preferences.clone(),
                secret,
            });
            let shared = Arc::new(Shared {
                inner: Mutex::new(Inner {
                    generation: 0,
                    preferences,
                    cache,
                    heater_tracker,
                    seeded: false,
                    sync_status: "Холбохыг хүлээж байна".into(),
                    realtime_status: "Холболт тасарсан".into(),
                    realtime: Realtime::default(),
                    last_sync: None,
                    fasting_anchor: None,
                    notification_error: None,
                }),
                directory: directory.clone(),
                config_tx,
                refresh: Notify::new(),
                config_lock: tokio::sync::Mutex::new(()),
                updates: updates::Updates::default(),
                shortcuts: Mutex::new(shortcuts::Shortcuts::default()),
                remote: Mutex::new(remote::Remote::new(storage::read(
                    &directory.join("remote.json"),
                ))),
                remote_work: tokio::sync::Mutex::new(()),
            });
            app.manage(shared.clone());
            shortcuts::restore(app.handle(), &shared);
            let show = MenuItem::with_id(app, "show", "Life-ийг нээх", true, None::<&str>)?;
            let settings =
                MenuItem::with_id(app, "settings", "Аппын тохиргоо…", true, None::<&str>)?;
            let refresh = MenuItem::with_id(app, "refresh", "Одоо шинэчлэх", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Life-ийг хаах", true, None::<&str>)?;
            let cancel = MenuItem::with_id(
                app,
                "cancel-shutdown",
                "Алсын хаалтыг цуцлах",
                true,
                None::<&str>,
            )?;
            let menu = Menu::with_items(app, &[&show, &settings, &refresh, &cancel, &quit])?;
            let submenu = Submenu::with_items(
                app,
                "Life",
                true,
                &[&show, &settings, &refresh, &cancel, &quit],
            )?;
            app.set_menu(Menu::with_items(app, &[&submenu])?)?;
            TrayIconBuilder::with_id("life")
                .icon(app.default_window_icon().unwrap().clone())
                .tooltip("Life · Бяцгийн мэдэгдэл")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_tray_icon_event(|tray, event| {
                    if matches!(
                        event,
                        TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        }
                    ) {
                        windows::open_life_async(tray.app_handle().clone());
                    }
                })
                .build(app)?;
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(monitor::run(handle.clone(), shared.clone(), config_rx));
            tauri::async_runtime::spawn(updates::periodic(handle.clone(), shared.clone()));
            if !security::encrypted_only() {
                tauri::async_runtime::spawn(remote::run(shared.clone()));
            }
            if !std::env::args().any(|arg| arg == "--background") {
                if shared.inner.lock().unwrap().preferences.connected {
                    windows::open_life_async(handle);
                } else {
                    windows::show_settings(&handle);
                }
            }
            Ok(())
        })
        .on_menu_event(|app, event| match event.id().as_ref() {
            "show" => windows::open_life_async(app.clone()),
            "settings" => windows::show_settings(app),
            "refresh" => app.state::<Arc<Shared>>().refresh.notify_one(),
            "cancel-shutdown" => remote::cancel(&app.state::<Arc<Shared>>()),
            "quit" => app.exit(0),
            _ => (),
        })
        .on_window_event(|window, event| {
            if window.label() == "settings"
                && matches!(
                    event,
                    tauri::WindowEvent::Focused(false)
                        | tauri::WindowEvent::CloseRequested { .. }
                        | tauri::WindowEvent::Destroyed
                )
            {
                security::lock_vault();
            }
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .run(context)
        .expect("Life ширээг эхлүүлэхгүй байна");
}
