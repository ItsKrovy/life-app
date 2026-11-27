use super::Shared;
use std::sync::Arc;
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

pub fn show_settings(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("settings") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

pub fn open_life_async(app: tauri::AppHandle) {
    // WebView2 creation must run outside a synchronous menu/window event handler.
    tauri::async_runtime::spawn(async move {
        let _ = open_life(&app).await;
    });
}

pub async fn open_life(app: &tauri::AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("life") {
        window.show().map_err(|_| "Life-г нээж чадаагүй.")?;
        let _ = window.unminimize();
        let _ = window.set_focus();
        return Ok(());
    }
    let shared = app.state::<Arc<Shared>>();
    let server = shared.inner.lock().unwrap().preferences.server.clone();
    let url = url::Url::parse(&server).map_err(|_| "Серверийн буруу URL.")?;
    let origin = url.origin();
    WebviewWindowBuilder::new(app, "life", WebviewUrl::External(url))
        .title("Life")
        .inner_size(1280.0, 900.0)
        .min_inner_size(800.0, 600.0)
        .on_navigation(move |target| target.origin() == origin)
        .build()
        .map_err(|_| "Life цонх үүсгэж чадаагүй.")?;
    Ok(())
}

pub fn require_settings(window: &tauri::WebviewWindow) -> Result<(), String> {
    // Every native command also checks its caller: remote web content never receives
    // secrets, network privileges, autostart controls, or update installation access.
    if window.label() != "settings" {
        return Err("Энэ үйлдлийг ашиглахын тулд ширээний тохиргоог нээ.".into());
    }
    let url = window
        .url()
        .map_err(|_| "Тохиргооны цонхыг баталгаажуулж чадаагүй.")?;
    if url.scheme() == "tauri" || matches!(url.host_str(), Some("tauri.localhost")) {
        Ok(())
    } else {
        Err("Тусгай тохиргоо нь зөвхөн орон нутгийн тохиргооны цонх дээр байдаг.".into())
    }
}
