use super::{storage, windows, Shared};
use serde::Serialize;
use std::sync::Arc;
use tauri::{Manager, State, WebviewWindow};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutEvent, ShortcutState};

#[derive(Default)]
pub struct Shortcuts {
    binding: Option<String>,
    active: Option<Shortcut>,
    error: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShortcutView {
    binding: Option<String>,
    active: bool,
    error: Option<String>,
}

impl Shortcuts {
    pub fn view(&self) -> ShortcutView {
        ShortcutView {
            binding: self.binding.clone(),
            active: self.active.is_some(),
            error: self.error.clone(),
        }
    }
}

fn parse(binding: &str) -> Result<Option<Shortcut>, String> {
    if binding.trim().is_empty() {
        return Ok(None);
    }
    binding.trim().parse().map(Some).map_err(|_| {
        "Enter one key with optional Ctrl, Alt, Shift or Super modifiers, such as Ctrl+Alt+L or F16."
            .into()
    })
}

pub fn handle(app: &tauri::AppHandle, shortcut: &Shortcut, event: ShortcutEvent) {
    if event.state != ShortcutState::Pressed {
        return;
    }
    if let Some(shared) = app.try_state::<Arc<Shared>>() {
        let active = shared.shortcuts.lock().unwrap().active == Some(*shortcut);
        if active {
            windows::open_life_async(app.clone());
        }
    }
}

pub fn restore(app: &tauri::AppHandle, shared: &Shared) {
    let binding: Option<String> = storage::read(&shared.directory.join("shortcut.json"));
    let mut shortcuts = Shortcuts {
        binding,
        ..Default::default()
    };
    if let Some(binding) = &shortcuts.binding {
        match parse(binding).and_then(|shortcut| {
            if let Some(shortcut) = shortcut {
                app.global_shortcut().register(shortcut).map_err(|_| {
                    "Windows could not activate your saved shortcut. Choose another combination or save it again in Desktop settings.".to_owned()
                })?;
            }
            Ok(shortcut)
        }) {
            Ok(active) => shortcuts.active = active,
            Err(error) => shortcuts.error = Some(error),
        }
    }
    *shared.shortcuts.lock().unwrap() = shortcuts;
}

#[tauri::command]
pub async fn save_shortcut(
    app: tauri::AppHandle,
    window: WebviewWindow,
    state: State<'_, Arc<Shared>>,
    binding: String,
) -> Result<(), String> {
    windows::require_settings(&window)?;
    let _guard = state.config_lock.lock().await;
    let next = parse(&binding)?;
    let previous = state.shortcuts.lock().unwrap().active;
    let saved = next.map(|shortcut| shortcut.to_string());
    if previous != next {
        // Register the replacement first so a conflict preserves the working shortcut.
        if let Some(shortcut) = next {
            app.global_shortcut().register(shortcut).map_err(|_| {
                "Windows could not register this shortcut. It may be reserved or in use by another app. Your previous shortcut is unchanged.".to_owned()
            })?;
        }
        if let Some(shortcut) = previous {
            if app.global_shortcut().unregister(shortcut).is_err() {
                if let Some(next) = next {
                    let _ = app.global_shortcut().unregister(next);
                }
                return Err(
                    "Could not release the previous shortcut. Restart Life and try again.".into(),
                );
            }
        }
    }
    if let Err(error) = storage::write(&state.directory.join("shortcut.json"), &saved) {
        if previous != next {
            if let Some(next) = next {
                let _ = app.global_shortcut().unregister(next);
            }
            if let Some(previous) = previous {
                if app.global_shortcut().register(previous).is_err() {
                    let mut shortcuts = state.shortcuts.lock().unwrap();
                    shortcuts.active = None;
                    shortcuts.error = Some(
                        "Could not restore your shortcut. Save it again or restart Life.".into(),
                    );
                }
            }
        }
        return Err(error);
    }
    *state.shortcuts.lock().unwrap() = Shortcuts {
        binding: saved,
        active: next,
        error: None,
    };
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_function_keys_and_combinations() {
        for number in 1..=24 {
            assert!(parse(&format!("F{number}")).unwrap().is_some());
            assert!(parse(&format!("Ctrl+Alt+Shift+F{number}"))
                .unwrap()
                .is_some());
        }
        for key in [
            "KeyL",
            "Digit1",
            "Space",
            "Tab",
            "Escape",
            "ArrowUp",
            "NumpadAdd",
            "Semicolon",
        ] {
            assert!(parse(&format!("Super+{key}")).unwrap().is_some());
        }
    }

    #[test]
    fn empty_disables_and_invalid_combinations_are_rejected() {
        assert_eq!(parse("  ").unwrap(), None);
        for binding in ["Ctrl", "Ctrl+", "Ctrl+A+B", "F25", "Fn+L"] {
            assert!(parse(binding).is_err());
        }
        assert_eq!(
            parse(" Ctrl+Alt+L ").unwrap(),
            parse("control+alt+KeyL").unwrap()
        );
    }
}
