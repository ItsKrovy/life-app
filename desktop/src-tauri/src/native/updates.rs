use super::{storage, windows, Shared};
use crate::{
    alerts::Alert,
    releases::{canonical_release_asset, latest_manifest, RELEASE_API},
};
use serde::Serialize;
use serde_json::Value;
use std::{
    sync::{Arc, Mutex},
    time::Duration,
};
use tauri::{State, WebviewWindow};
use tauri_plugin_updater::{Update, UpdaterExt};

// Keep the original Credential Manager account across GitHub transfers.
const TOKEN_ACCOUNT: &str = "github-updates:adiyakhuu67/life-app";
const TEST_MANIFEST: &str = "https://localhost:8793/tauri/latest.json";
const TEST_INSTALLER: &str = "https://localhost:8793/tauri/update.exe";

fn update_test() -> bool {
    super::security::isolated() && option_env!("LIFE_TAURI_SECURITY_UPDATE_TEST") == Some("1")
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateView {
    pub status: String,
    pub available_version: Option<String>,
    pub has_token: bool,
    pub test_feed: bool,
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
        let token = if super::security::isolated() {
            None
        } else {
            storage::get_secret(TOKEN_ACCOUNT)
        };
        Self {
            inner: Mutex::new(UpdateState {
                view: UpdateView {
                    status: if update_test() {
                        "Туршилтын шинэчлэлийг шалгахыг хүлээж байна"
                    } else if super::security::isolated() {
                        "Туршилтын хувилбарын автомат шинэчлэлт идэвхгүй."
                    } else if token.is_some() {
                        "Шинэчлэлийг шалгахыг хүлээж байна"
                    } else {
                        "Хувийн хувилбарын шинэчлэлтийг идэвхжүүлэхийн тулд GitHub токен нэмнэ үү"
                    }
                    .into(),
                    available_version: None,
                    has_token: token.is_some(),
                    test_feed: update_test(),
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
        .map_err(|_| "Шинэчлэлийн шалгалтыг эхлүүлж чадаагүй.")?
        .get(format!("{RELEASE_API}?per_page=100"))
        .header("User-Agent", "life-desktop")
        .header("Accept", "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28")
        .bearer_auth(token)
        .send()
        .await
        .map_err(|_| "GitHub хүрч чадахгүй байна. Дараа нь дахин туршаарай.")?;
    match response.status().as_u16() {
        200 => (),
        401 | 403 | 404 => return Err("GitHub токеноор хувилбаруудыг уншиж чадсангүй. its-adiya/life-app репозиторид Contents: Read-only эрх олгосон эсэхийг шалгана уу.".into()),
        _ => return Err("GitHub ширээний хувилбаруудыг шалгаж чадаагүй. Дараа нь дахин туршаарай.".into()),
    }
    let releases: Vec<Value> = response
        .json()
        .await
        .map_err(|_| "GitHub хүчин төгөлдөр бус хувилбарын мэдээллийг буцаасан.")?;
    Ok(latest_manifest(&releases).map(|(_, asset)| asset))
}

async fn check(app: &tauri::AppHandle, shared: &Shared) -> Result<(), String> {
    let _guard = shared.updates.lock.lock().await;
    shared.updates.status("Шинэчлэлийг шалгаж байна…");
    let result: Result<(), String> = async {
        let builder = app.updater_builder().timeout(Duration::from_secs(120));
        let builder = if update_test() {
            builder.no_proxy()
                .pubkey(option_env!("LIFE_TAURI_SECURITY_UPDATE_PUBLIC_KEY").unwrap_or_default())
                .endpoints(vec![TEST_MANIFEST.parse().unwrap()])
                .map_err(|_| "Шинэчлүүлэгчийг тохируулж чадаагүй.")?
        } else {
            let token = shared.updates.inner.lock().unwrap().token.clone()
                .ok_or("Хувийн шинэчлэлтийг идэвхжүүлэхийн тулд GitHub токен нэмнэ үү.")?;
            let Some(asset) = discover(&token).await? else {
                shared.updates.status("Ажлын байрны хувилбар хэвлэгдээгүй байна");
                return Ok(());
            };
            let endpoint = url::Url::parse(&format!("{RELEASE_API}/assets/{asset}"))
                .map_err(|_| "Санамсаргүй шинэчлэлийн төгсгөлийн цэг.")?;
            builder.endpoints(vec![endpoint])
                .map_err(|_| "Шинэчлүүлэгчийг тохируулж чадаагүй.")?
                .header("Authorization", format!("Bearer {token}"))
                .map_err(|_| "GitHub токен буруу байна.")?
                .header("Accept", "application/octet-stream")
                .map_err(|_| "Шинэчлэлийн хүсэлтүүдийг тохируулж чадаагүй.")?
        };
        let updater = builder
            .build()
            .map_err(|_| "Бүртгэгдсэн шинэчлүүлэгчийг эхлүүлж чадаагүй.")?;
        let mut pending = updater
            .check()
            .await
            .map_err(|_| "Гэрээ байгуулсан шинэчлэлийн манифестийг уншиж чадаагүй. Дараа нь дахин туршаарай.")?;
        if let Some(update) = &mut pending {
            if update_test() {
                if update.download_url.as_str() != TEST_INSTALLER {
                    return Err("Туршилтын суулгагчийн хаяг буруу байна.".into());
                }
            } else {
                update.download_url = canonical_release_asset(&update.download_url)
                    .ok_or("Суулгагчийн хаяг Life репозиторийн release asset API-д хамаарахгүй байна.")?;
            }
        }
        let announce = {
            let mut inner = shared.updates.inner.lock().unwrap();
            inner.view.available_version = pending.as_ref().map(|update| update.version.clone());
            inner.view.status = if let Some(update) = &pending {
                format!("Life {} суулгахад бэлэн байна", update.version)
            } else {
                "Life шинэчлэгдсэн".into()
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
                    title: "Life шинэчлэл бэлэн байна".into(),
                    body: format!(
                        "{version} хувилбар бэлэн байна. Ажлын байрны тохиргоог нээх → шинэчлэлийг суулгах."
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
    if super::security::isolated() {
        return Err("Туршилтын хувилбарын автомат шинэчлэлт идэвхгүй.".into());
    }
    let token = token.trim().to_owned();
    if token.is_empty() {
        return Err(
            "its-adiya/life-app репозиторид Contents: Read-only эрхтэй GitHub токен оруулна уу."
                .into(),
        );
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
    if super::security::isolated() {
        return Err("Туршилтын хувилбарын автомат шинэчлэлт идэвхгүй.".into());
    }
    let _guard = state.updates.lock.lock().await;
    storage::forget_secret(TOKEN_ACCOUNT)?;
    let mut inner = state.updates.inner.lock().unwrap();
    inner.token = None;
    inner.pending = None;
    inner.view.has_token = false;
    inner.view.available_version = None;
    inner.view.status = "Хувийн хувилбарын шинэчлэл холбоогүй болсон".into();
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
        .ok_or("Эхлээд шинэчлэлийг шалгана уу.")?;
    state.updates.status(
        "Шинэчлэлийг татаж авах, баталгаажуулах... Life суулгасны дараа дахин эхлэх болно.",
    );
    pending
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(|_| {
            state.updates.status(
                "Шинэчлэлт бүтэлгүйтсэн. Life одоо ч ажиллаж байна; холболтээ шалгаж, дахин туршаарай.",
            );
            "Гэрээ байгуулсан шинэчлэлийг суулгаж чадаагүй. Дараа нь дахин туршаарай.".into()
        })
}

pub async fn periodic(app: tauri::AppHandle, shared: Arc<Shared>) {
    if super::security::isolated() {
        return;
    }
    tokio::time::sleep(Duration::from_secs(30)).await;
    loop {
        if shared.updates.view().has_token {
            let _ = check(&app, &shared).await;
        }
        tokio::time::sleep(Duration::from_secs(6 * 3600)).await;
    }
}
