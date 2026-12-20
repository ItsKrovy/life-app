use super::{storage, windows, Shared, WorkerConfig};
use crate::remote::{RemoteSettings, Report};
use chrono::Utc;
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    sync::Arc,
    time::{Duration, Instant},
};
use tauri::{State, WebviewWindow};
use uuid::Uuid;

struct Countdown {
    id: String,
    due: Instant,
    valid_until: Instant,
    generation: u64,
    config: WorkerConfig,
    token: String,
}
pub struct Remote {
    pub settings: RemoteSettings,
    countdown: Option<Countdown>,
    status: String,
    epoch: u64,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteView {
    enabled: bool,
    name: String,
    status: String,
    seconds_remaining: Option<u64>,
}
impl Remote {
    pub fn new(settings: RemoteSettings) -> Self {
        let status = if settings.enabled {
            "бэлэн · холболт хүлээж байна."
        } else {
            "Энэ PC-ийг холбохын тулд алсын хаалтыг идэвхжүүлээрэй."
        }
        .into();
        Self {
            settings,
            countdown: None,
            status,
            epoch: 0,
        }
    }
    pub fn view(&self) -> RemoteView {
        RemoteView {
            enabled: self.settings.enabled,
            name: self.settings.name.clone(),
            status: self.status.clone(),
            seconds_remaining: self
                .countdown
                .as_ref()
                .map(|c| c.due.saturating_duration_since(Instant::now()).as_secs() + 1),
        }
    }
    fn cancel(&mut self, message: &str) {
        self.epoch += 1;
        if let Some(c) = self.countdown.take() {
            self.settings.reports.push(Report {
                command_id: c.id,
                action: "cancel".into(),
                message: message.into(),
            });
        }
        self.status = message.into();
    }
}
fn account(server: &str, id: &str) -> String {
    format!("remote:{server}:{id}")
}
fn persist(shared: &Shared, settings: &RemoteSettings) -> Result<(), String> {
    storage::write(&shared.directory.join("remote.json"), settings)
}
async fn request(config: &WorkerConfig, token: &str, body: Value) -> Result<Value, String> {
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|_| "Алсын хяналтыг холбож чадаагүй.")?;
    let pending = client
        .post(format!(
            "{}/api/kotlin?module=desktop",
            config.preferences.server
        ))
        .header("x-desktop-token", token)
        .json(&body);
    let response = super::security::authorize(config, pending)
        .await?
        .send()
        .await
        .map_err(|_| "Алсын хяналт ашиглагдахгүй байна. Дахин туршихын тулд сэргээх.")?;
    let status = response.status();
    if matches!(status.as_u16(), 401 | 403) {
        super::security::lock_vault();
    }
    let value: Value = response
        .json()
        .await
        .map_err(|_| "Алсын хаалтыг идэвхжүүлэхийн тулд Life бэкендийг шинэчлээрэй.")?;
    if !status.is_success() || value["ok"] != true {
        return Err(value["error"]
            .as_str()
            .unwrap_or("Алсын хяналтын хүсэлт бүтэлгүйтсэн.")
            .to_owned());
    }
    Ok(value)
}
#[tauri::command]
pub async fn save_remote_settings(
    window: WebviewWindow,
    state: State<'_, Arc<Shared>>,
    enabled: bool,
    name: String,
) -> Result<(), String> {
    windows::require_settings(&window)?;
    if super::security::encrypted_only() {
        return Err("Шифрлэсэн горимд алсаас унтраах боломжгүй.".into());
    }
    // Stop local work before waiting for any network/configuration lock.
    if !enabled {
        let mut remote = state.remote.lock().unwrap();
        remote.cancel("Энэ PC дээр алсын хаалтыг зогсоосон.");
        remote.settings.enabled = false;
        persist(&state, &remote.settings)?;
    }
    let _guard = state.config_lock.lock().await;
    let _remote_guard = state.remote_work.lock().await;
    let config = state.config_tx.borrow().clone();
    {
        let mut remote = state.remote.lock().unwrap();
        remote.cancel("Алсын тохиргоо өөрчлөгдсөн. Ямар ч тоолуулалтыг цуцалсан.");
        persist(&state, &remote.settings)?;
    }
    if !config.authorized_configuration() {
        return if enabled {
            Err("Анх мэдэгдлийг холбоно уу.".into())
        } else {
            Ok(())
        };
    }
    let mut settings = state.remote.lock().unwrap().settings.clone();
    if name.trim().is_empty() || name.len() > 80 {
        return Err("PC нэрийг оруул (80 хүртэлх тэмдэгт).".into());
    }
    if settings.device_id.is_empty() || settings.server != config.preferences.server {
        settings = RemoteSettings {
            device_id: Uuid::new_v4().to_string(),
            server: config.preferences.server.clone(),
            ..RemoteSettings::default()
        };
    }
    let credential_account = account(&settings.server, &settings.device_id);
    let token = match storage::get_secret(&credential_account) {
        Some(value) => value,
        None => {
            let value = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
            storage::set_secret(&credential_account, &value)?;
            value
        }
    };
    settings.name = name.trim().into();
    // Persist identity before registration, but never enable until it is acknowledged.
    persist(&state, &settings)?;
    state.remote.lock().unwrap().settings = settings.clone();
    request(&config, &token, json!({"action":"register", "deviceId":settings.device_id, "token":token, "name":settings.name, "enabled":enabled})).await?;
    settings.enabled = enabled;
    persist(&state, &settings)?;
    let mut remote = state.remote.lock().unwrap();
    remote.settings = settings;
    remote.status = if enabled {
        "бэлэн · таны утсаас хүсэлтийг сонсох."
    } else {
        "Энэ PC дээр алсын хаалтыг зогсоосон."
    }
    .into();
    drop(remote);
    state.refresh.notify_one();
    Ok(())
}
#[tauri::command]
pub fn cancel_remote_shutdown(
    window: WebviewWindow,
    state: State<'_, Arc<Shared>>,
) -> Result<(), String> {
    windows::require_settings(&window)?;
    cancel(&state);
    Ok(())
}
pub fn cancel(shared: &Shared) {
    let mut remote = shared.remote.lock().unwrap();
    remote.cancel("Энэ PC дээр зогсоолыг цуцалсан.");
    let _ = persist(shared, &remote.settings);
    shared.refresh.notify_one();
}
pub fn suspend(shared: &Shared) {
    let mut remote = shared.remote.lock().unwrap();
    remote.cancel("Алсын хаалтыг зогсоосон. Мэдээлэл холбосны дараа дахин идэвхжүүлнэ.");
    remote.settings.enabled = false;
    let _ = persist(shared, &remote.settings);
}
pub async fn synchronize(app: &tauri::AppHandle, shared: &Shared, config: &WorkerConfig) {
    let _guard = shared.remote_work.lock().await;
    let settings = shared.remote.lock().unwrap().settings.clone();
    if settings.device_id.is_empty() || settings.server != config.preferences.server {
        return;
    }
    let Some(token) = storage::get_secret(&account(&settings.server, &settings.device_id)) else {
        return;
    };
    let work = async {
        for report in &settings.reports {
            request(config, &token, json!({"action":report.action, "deviceId":settings.device_id, "commandId":report.command_id, "message":report.message})).await?;
            let mut remote = shared.remote.lock().unwrap();
            remote.settings.reports.retain(|r| r.command_id != report.command_id || r.action != report.action);
            persist(shared, &remote.settings)?;
        }
        if !settings.enabled {
            request(config, &token, json!({"action":"register", "deviceId":settings.device_id, "token":token, "name":settings.name, "enabled":false})).await?;
            return Ok::<(), String>(());
        }
        let started = Instant::now();
        let result = request(config, &token, json!({"action":"sync", "deviceId":settings.device_id})).await?;
        let commands = result["devices"][0]["commands"].as_array().ok_or("Алсын хяналтын хариу хүчингүй болсон.")?;
        {
            let mut remote = shared.remote.lock().unwrap();
            if !remote.settings.enabled { return Ok(()); }
            if result["devices"][0]["enabled"] != true {
                remote.cancel("Алсын хаалтыг зогсоосон.");
                return Ok(());
            }
            if let Some(c) = &remote.countdown {
                if !commands.iter().any(|v| v["id"] == c.id && v["status"] == "countdown") {
                    remote.cancel("Тасалбарыг цуцалсан эсвэл хугацаа нь дууссан.");
                }
            }
        }
        for command in commands {
            let (Some(id), Some(status), Some(expires), Some(now)) = (command["id"].as_str(), command["status"].as_str(), command["expiresAt"].as_i64(), result["serverTime"].as_i64()) else { continue; };
            if !settings.can_claim(id, status, expires, now) { continue; }
            let claimed = request(config, &token, json!({"action":"claim", "deviceId":settings.device_id, "commandId":id})).await?;
            if claimed["command"]["status"] != "countdown" { continue; }
            let mut remote = shared.remote.lock().unwrap();
            if !remote.settings.enabled || remote.settings.server != config.preferences.server || remote.countdown.is_some() || remote.settings.consumed.iter().any(|s| s == id) { continue; }
            remote.settings.consume(id);
            persist(shared, &remote.settings)?; // Fail closed before any power action.
            let budget = expires.saturating_sub(now).max(0) as u64;
            remote.countdown = Some(Countdown { id:id.into(), due:Instant::now() + Duration::from_secs(30), valid_until:started + Duration::from_millis(budget), generation:config.generation, config:config.clone(), token:token.clone() });
            remote.status = "Гар утаснаас хаахыг хүслээ. Энд эсвэл савнаас цуцал.".into();
            drop(remote);
            windows::show_settings(app);
            super::notify(app, shared, crate::alerts::Alert { title:"PC 30 секундын дотор хаагдана".into(), body:"Гар утаснаас хүсэлт. Desktop тохиргоог нээж эсвэл тасалбарт Life-г баруун дараарай. Санахгүй ажил нь хаахаас сэргийлж болно.".into() });
            break;
        }
        Ok(())
    }.await;
    if let Err(error) = work {
        shared.remote.lock().unwrap().status = error;
    }
}
pub async fn run(shared: Arc<Shared>) {
    let mut timer = tokio::time::interval(Duration::from_secs(1));
    timer.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    let mut previous = Utc::now().timestamp_millis();
    loop {
        timer.tick().await;
        let now = Utc::now().timestamp_millis();
        let config = shared.config_tx.borrow().clone();
        let ready = {
            let mut remote = shared.remote.lock().unwrap();
            if remote.countdown.as_ref().is_some_and(|c| {
                !crate::remote::countdown_is_valid(
                    now - previous,
                    c.valid_until > Instant::now(),
                    c.generation == config.generation,
                    remote.settings.enabled,
                    config.preferences.connected,
                )
            }) {
                remote.cancel(
                    "Нойр, холбооны өөрчлөлт эсвэл хугацаа дууссаны дараа зогсоолыг цуцалсан.",
                );
                let _ = persist(&shared, &remote.settings);
                shared.refresh.notify_one();
            }
            remote
                .countdown
                .as_ref()
                .filter(|c| c.due <= Instant::now())
                .map(|c| {
                    (
                        c.id.clone(),
                        c.config.clone(),
                        c.token.clone(),
                        remote.settings.device_id.clone(),
                        remote.epoch,
                    )
                })
        };
        previous = now;
        let Some((id, config, token, device, epoch)) = ready else {
            continue;
        };
        let result = request(
            &config,
            &token,
            json!({"action":"begin", "deviceId":device, "commandId":id}),
        )
        .await;
        let outcome = {
            let mut remote = shared.remote.lock().unwrap();
            if remote.epoch != epoch || remote.countdown.as_ref().is_none_or(|c| c.id != id) {
                if remote.settings.device_id == device
                    && remote.settings.server == config.preferences.server
                {
                    remote.settings.reports.push(Report {
                        command_id: id.clone(),
                        action: "failed".into(),
                        message: "Тушаал олгох явцад орон нутагт зогсоолыг цуцалсан.".into(),
                    });
                    let _ = persist(&shared, &remote.settings);
                    shared.refresh.notify_one();
                }
                continue;
            }
            let valid = remote
                .countdown
                .as_ref()
                .is_some_and(|c| Instant::now() < c.valid_until)
                && (0..5_000).contains(&(Utc::now().timestamp_millis() - now))
                && shared.config_tx.borrow().generation == config.generation;
            let outcome = match result {
                Ok(v) if v["execute"] == true && valid => shutdown_windows(),
                _ => Err("Тасалбарыг цуцалсан: зөвшөөрөл бүтэлгүйтсэн, хүсэлтийн хугацаа дууссан эсвэл холбогдол тасалсан.".into()),
            };
            remote.countdown = None;
            let (action, message) = match &outcome {
                Ok(()) => (
                    "accepted",
                    "Windows зогсоолыг хүлээн авсан. Санахгүй ажилтай програмууд үүнийг хааж магадгүй юм."
                        .to_owned(),
                ),
                Err(error) => ("failed", error.clone()),
            };
            remote.status = message.clone();
            remote.settings.reports.push(Report {
                command_id: id.clone(),
                action: action.into(),
                message,
            });
            let _ = persist(&shared, &remote.settings);
            outcome
        };
        let _ = outcome;
        shared.refresh.notify_one();
    }
}
fn shutdown_windows() -> Result<(), String> {
    use windows_sys::Win32::{
        Foundation::{CloseHandle, GetLastError, ERROR_NOT_ALL_ASSIGNED, LUID},
        Security::{
            AdjustTokenPrivileges, LookupPrivilegeValueW, LUID_AND_ATTRIBUTES,
            SE_PRIVILEGE_ENABLED, TOKEN_ADJUST_PRIVILEGES, TOKEN_PRIVILEGES, TOKEN_QUERY,
        },
        System::{
            Shutdown::{
                InitiateSystemShutdownExW, SHTDN_REASON_FLAG_PLANNED,
                SHTDN_REASON_MAJOR_APPLICATION,
            },
            Threading::{GetCurrentProcess, OpenProcessToken},
        },
    };
    // Enable only the current user's local shutdown right. No remote Windows ports or shell.
    unsafe {
        let mut token = std::ptr::null_mut();
        if OpenProcessToken(
            GetCurrentProcess(),
            TOKEN_ADJUST_PRIVILEGES | TOKEN_QUERY,
            &mut token,
        ) == 0
        {
            return Err("Windows нь хаах эрх авахыг хориглосон.".into());
        }
        let result = (|| {
            let name: Vec<u16> = "SeShutdownPrivilege\0".encode_utf16().collect();
            let mut luid: LUID = std::mem::zeroed();
            if LookupPrivilegeValueW(std::ptr::null(), name.as_ptr(), &mut luid) == 0 {
                return Err("Windows хаах эрх олдохгүй байна.".into());
            }
            let privileges = TOKEN_PRIVILEGES {
                PrivilegeCount: 1,
                Privileges: [LUID_AND_ATTRIBUTES {
                    Luid: luid,
                    Attributes: SE_PRIVILEGE_ENABLED,
                }],
            };
            let mut previous: TOKEN_PRIVILEGES = std::mem::zeroed();
            let mut length = 0;
            if AdjustTokenPrivileges(
                token,
                0,
                &privileges,
                std::mem::size_of::<TOKEN_PRIVILEGES>() as u32,
                &mut previous,
                &mut length,
            ) == 0
                || GetLastError() == ERROR_NOT_ALL_ASSIGNED
            {
                return Err("Таны Windows дансыг энэ PC-г хаах зөвшөөрөлгүй.".into());
            }
            let accepted = InitiateSystemShutdownExW(
                std::ptr::null(),
                std::ptr::null(),
                0,
                0,
                0,
                SHTDN_REASON_FLAG_PLANNED | SHTDN_REASON_MAJOR_APPLICATION,
            );
            let error = GetLastError();
            AdjustTokenPrivileges(
                token,
                0,
                &previous,
                0,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            );
            if accepted == 0 {
                Err(format!("Windows зогсоолыг татгалзсан ({error} алдаа)."))
            } else {
                Ok(())
            }
        })();
        CloseHandle(token);
        result
    }
}
