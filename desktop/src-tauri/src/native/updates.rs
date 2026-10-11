use super::{storage, windows, Shared};
use crate::{
    alerts::Alert,
    releases::{is_release_asset, latest_manifest, RELEASE_API},
};
use serde::Serialize;
use serde_json::Value;
use std::{
    sync::{Arc, Mutex},
    time::Duration,
};
use tauri::{State, WebviewWindow};
use tauri_plugin_updater::{Update, UpdaterExt};

const TOKEN_ACCOUNT: &str = "github-updates:adiyakhuu67/life-app";

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateView {
    pub status: String,
    pub available_version: Option<String>,
    pub has_token: bool,
}
struct UpdateState {
    view: UpdateView,
    token: Option<String>,
    pending: Option<Update>,
    announced: Option<String>,
}
pub struct Updates {
    inner: Mutex<UpdateState>,
    lock: tokio::sync::Mutex<()>,
}
impl Default for Updates {
    fn default() -> Self {
        let token = storage::get_secret(TOKEN_ACCOUNT);
        Self {
            inner: Mutex::new(UpdateState {
                view: UpdateView {
                    status: if token.is_some() {
                        "Waiting to check for updates"
                    } else {
                        "Add a GitHub token to enable private release updates"
                    }
                    .into(),
                    available_version: None,
                    has_token: token.is_some(),
                },
                token,
                pending: None,
                announced: None,
            }),
            lock: tokio::sync::Mutex::new(()),
        }
    }
}
impl Updates {
    pub fn view(&self) -> UpdateView {
        self.inner.lock().unwrap().view.clone()
    }
    fn status(&self, status: &str) {
        self.inner.lock().unwrap().view.status = status.into();
    }
}

async fn discover(token: &str) -> Result<Option<u64>, String> {
    let response = reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|_| "Could not initialize update checking.")?
        .get(format!("{RELEASE_API}?per_page=100"))
        .header("User-Agent", "life-desktop")
        .header("Accept", "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28")
        .bearer_auth(token)
        .send()
        .await
        .map_err(|_| "GitHub is unreachable. Try again later.")?;
    match response.status().as_u16() {
        200 => (),
        401 | 403 | 404 => return Err("GitHub token cannot read releases. Grant Contents: read access to adiyakhuu67/life-app.".into()),
        _ => return Err("GitHub could not check desktop releases. Try again later.".into()),
    }
    let releases: Vec<Value> = response
        .json()
        .await
        .map_err(|_| "GitHub returned invalid release information.")?;
    Ok(latest_manifest(&releases).map(|(_, asset)| asset))
}

async fn check(app: &tauri::AppHandle, shared: &Shared) -> Result<(), String> {
    let _guard = shared.updates.lock.lock().await;
    let token = shared
        .updates
        .inner
        .lock()
        .unwrap()
        .token
        .clone()
        .ok_or("Add a GitHub token to enable private updates.")?;
    shared.updates.status("Checking for updates…");
    let result: Result<(), String> = async {
        let Some(asset) = discover(&token).await? else {
            shared.updates.status("No desktop release published yet");
            return Ok(());
        };
        let endpoint = url::Url::parse(&format!("{RELEASE_API}/assets/{asset}"))
            .map_err(|_| "Invalid update endpoint.")?;
        let updater = app
            .updater_builder()
            .endpoints(vec![endpoint])
            .map_err(|_| "Could not configure the updater.")?
            .header("Authorization", format!("Bearer {token}"))
            .map_err(|_| "Invalid GitHub token.")?
            .header("Accept", "application/octet-stream")
            .map_err(|_| "Could not configure update requests.")?
            .timeout(Duration::from_secs(120))
            .build()
            .map_err(|_| "Could not initialize the signed updater.")?;
        let pending = updater
            .check()
            .await
            .map_err(|_| "Could not read the signed update manifest. Try again later.")?;
        if pending
            .as_ref()
            .is_some_and(|update| !is_release_asset(&update.download_url))
        {
            return Err(
                "Update rejected: the installer is not a release asset from this repository."
                    .into(),
            );
        }
        let announce = {
            let mut inner = shared.updates.inner.lock().unwrap();
            inner.view.available_version = pending.as_ref().map(|update| update.version.clone());
            inner.view.status = if let Some(update) = &pending {
                format!("Life {} is ready to install", update.version)
            } else {
                "Life is up to date".into()
            };
            let announce = pending
                .as_ref()
                .filter(|update| inner.announced.as_ref() != Some(&update.version))
                .map(|update| update.version.clone());
            if let Some(version) = &announce {
                inner.announced = Some(version.clone());
            }
            inner.pending = pending;
            announce
        };
        if let Some(version) = announce {
            super::notify(
                app,
                shared,
                Alert {
                    title: "Life update available".into(),
                    body: format!(
                        "Version {version} is ready. Open Desktop settings → Install update."
                    ),
                },
            );
        }
        Ok(())
    }
    .await;
    if let Err(error) = &result {
        shared.updates.status(error);
    }
    result
}

#[tauri::command]
pub async fn save_update_token(
    app: tauri::AppHandle,
    window: WebviewWindow,
    state: State<'_, Arc<Shared>>,
    token: String,
) -> Result<(), String> {
    windows::require_settings(&window)?;
    let token = token.trim().to_owned();
    if token.is_empty() {
        return Err("Enter a GitHub token with Contents: read access to this repository.".into());
    }
    {
        let _guard = state.updates.lock.lock().await;
        discover(&token).await?;
        storage::set_secret(TOKEN_ACCOUNT, &token)?;
        let mut inner = state.updates.inner.lock().unwrap();
        inner.token = Some(token);
        inner.view.has_token = true;
        inner.pending = None;
        inner.view.available_version = None;
    }
    check(&app, &state).await
}

#[tauri::command]
pub async fn forget_update_token(
    window: WebviewWindow,
    state: State<'_, Arc<Shared>>,
) -> Result<(), String> {
    windows::require_settings(&window)?;
    let _guard = state.updates.lock.lock().await;
    storage::forget_secret(TOKEN_ACCOUNT)?;
    let mut inner = state.updates.inner.lock().unwrap();
    inner.token = None;
    inner.pending = None;
    inner.view.has_token = false;
    inner.view.available_version = None;
    inner.view.status = "Private release updates disconnected".into();
    Ok(())
}
#[tauri::command]
pub async fn check_updates(
    app: tauri::AppHandle,
    window: WebviewWindow,
    state: State<'_, Arc<Shared>>,
) -> Result<(), String> {
    windows::require_settings(&window)?;
    check(&app, &state).await
}
#[tauri::command]
pub async fn install_update(
    window: WebviewWindow,
    state: State<'_, Arc<Shared>>,
) -> Result<(), String> {
    windows::require_settings(&window)?;
    let _guard = state.updates.lock.lock().await;
    let pending = state
        .updates
        .inner
        .lock()
        .unwrap()
        .pending
        .clone()
        .ok_or("Check for updates first.")?;
    state
        .updates
        .status("Downloading and verifying update… Life will restart after installation.");
    pending
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(|_| {
            state.updates.status(
                "Update failed. Life is still running; check your connection and try again.",
            );
            "Could not install the signed update. Try again later.".into()
        })
}

pub async fn periodic(app: tauri::AppHandle, shared: Arc<Shared>) {
    tokio::time::sleep(Duration::from_secs(30)).await;
    loop {
        if shared.updates.view().has_token {
            let _ = check(&app, &shared).await;
        }
        tokio::time::sleep(Duration::from_secs(6 * 3600)).await;
    }
}
