use super::{storage, WorkerConfig};
use crate::device::Device;
use crate::vault::{self, Purpose, PROFILE_MISMATCH};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as BASE64, Engine};
use life_security_pake::{finish_production, start};
use serde_json::{json, Value};
use std::{
    error::Error,
    sync::OnceLock,
    time::{Duration, Instant},
};
use tokio::sync::Mutex;
use url::Url;
use zeroize::Zeroizing;

const REALM: &str = "life-security-v2-production";
const CONFIGURATION: &str = "Life бүртгэл болон аппын серверийн HTTPS хаягийг шалгана уу.";
const APPROVAL_FORMAT: &str = "Tauri-д зориулсан төхөөрөмжийн зөвшөөрөх кодоо шалгана уу.";
const PROOF_REJECTED: &str =
    "Life нууц үг эсвэл нууц түлхүүр тохирохгүй байна. Хоёуланг нь шалгана уу.";
const ENROLL_REQUIRED: &str =
    "Энэ төхөөрөмжийн эрх байхгүй эсвэл хүчингүй болсон. Tauri-д зориулсан шинэ код үүсгэж холбоно уу.";
const INVALID_SESSION: &str = "Life серверийн төхөөрөмжийн эрхийн хариу буруу байна.";

enum RequestFailure {
    Transport(&'static str),
    Http(u16),
    UnknownDevice,
    Response,
}

impl RequestFailure {
    fn message(self, step: &str) -> String {
        let detail = match self {
            Self::Transport(detail) => detail,
            Self::Http(401) if step == "login/finish" => {
                "Tauri-ийн зөвшөөрөх кодыг сервер хүлээж авсангүй. Шинэ код үүсгэж ашиглана уу."
            }
            Self::UnknownDevice => ENROLL_REQUIRED,
            Self::Http(401) if step == "session/refresh" => ENROLL_REQUIRED,
            Self::Http(404) if step == "vault" => "Энэ сервер түлхүүрийн санг дэмжихгүй байна.",
            Self::Http(429) => "Олон удаа оролдсон байна. Түр хүлээгээд дахин оролдоно уу.",
            Self::Http(status) => {
                return format!("Life бүртгэлийн хүсэлт амжилтгүй. [{step}, HTTP {status}]")
            }
            Self::Response => "Life бүртгэлийн серверээс буруу хариу ирлээ.",
        };
        format!("{detail} [{step}]")
    }
}

fn transport_detail(error: &reqwest::Error) -> &'static str {
    if error.is_timeout() {
        return "Life серверийн хариу хүлээх хугацаа дууслаа. Холболтоо шалгаад дахин оролдоно уу.";
    }
    let mut cause = error.source();
    while let Some(next) = cause {
        if matches!(
            next.downcast_ref::<rustls::Error>(),
            Some(rustls::Error::InvalidCertificate(_))
        ) {
            return if isolated() {
                "Life серверийн HTTPS гэрчилгээг баталгаажуулж чадсангүй. Туршилтын профайл болон гэрчилгээг шалгана уу."
            } else {
                "Life серверийн HTTPS гэрчилгээг баталгаажуулж чадсангүй. Серверийн гэрчилгээг шалгана уу."
            };
        }
        cause = next
            .downcast_ref::<std::io::Error>()
            .and_then(std::io::Error::get_ref)
            .map(|inner| inner as &(dyn Error + 'static))
            .or_else(|| next.source());
    }
    "Life серверт холбогдож чадсангүй. Сүлжээ болон сервер ажиллаж байгаа эсэхийг шалгана уу."
}

pub(super) fn hub_connection_error(error: &reqwest::Error) -> String {
    format!("{} [app/snapshot]", transport_detail(error))
}

struct ActiveSession {
    device: String,
    access: Zeroizing<String>,
    until: Instant,
}
static SESSION: OnceLock<Mutex<Option<ActiveSession>>> = OnceLock::new();

fn session() -> &'static Mutex<Option<ActiveSession>> {
    SESSION.get_or_init(|| Mutex::new(None))
}

pub fn enabled() -> bool {
    option_env!("LIFE_TAURI_SECURITY_ISSUER").is_some()
        || option_env!("LIFE_TAURI_SECURITY_HUB").is_some()
}

pub fn encrypted_only() -> bool {
    option_env!("LIFE_TAURI_SECURITY_ENCRYPTED_ONLY") == Some("1")
}

pub fn vault_enabled() -> bool {
    enabled() && (isolated() || encrypted_only())
}

pub fn isolated() -> bool {
    option_env!("LIFE_TAURI_SECURITY_ISOLATED") == Some("1")
}

fn origin(value: Option<&str>) -> Result<Url, String> {
    let url = value
        .and_then(|value| Url::parse(value).ok())
        .ok_or(CONFIGURATION)?;
    if url.scheme() != "https"
        || url.host_str().is_none()
        || url.path() != "/"
        || url.query().is_some()
        || url.fragment().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err(CONFIGURATION.into());
    }
    Ok(url)
}

pub fn hub() -> Result<String, String> {
    let hub = origin(option_env!("LIFE_TAURI_SECURITY_HUB"))?.origin();
    if encrypted_only() && hub == issuer()?.origin() {
        return Err(CONFIGURATION.into());
    }
    Ok(hub.ascii_serialization())
}

fn issuer() -> Result<Url, String> {
    origin(option_env!("LIFE_TAURI_SECURITY_ISSUER"))
}

fn credential() -> Result<String, String> {
    Ok(format!(
        "security-v2:{}:{}",
        issuer()?.origin().ascii_serialization(),
        hub()?
    ))
}

fn device_name(name: &str) -> String {
    format!("{name}:signer:v1")
}

fn read_device(name: &str) -> Result<Option<Device>, String> {
    storage::get_secret(&device_name(name))
        .map(Zeroizing::new)
        .map(|key| Device::load(&key))
        .transpose()
}

pub fn has_refresh() -> bool {
    credential().is_ok_and(|name| {
        read_device(&name).is_ok_and(|device| device.is_some())
            || storage::get_secret(&name)
                .map(Zeroizing::new)
                .is_some_and(|value| token(&value))
    })
}

fn token(value: &str) -> bool {
    value.len() == 43 && BASE64.decode(value).is_ok_and(|value| value.len() == 32)
}

async fn request(
    path: &str,
    body: Option<Value>,
    bearer: Option<&str>,
) -> Result<Value, RequestFailure> {
    let mut url = issuer().map_err(|_| RequestFailure::Transport(CONFIGURATION))?;
    url.set_path(&format!("/api/tauri/{path}"));
    let http = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(12))
        .build()
        .map_err(|_| RequestFailure::Transport(CONFIGURATION))?;
    let mut pending = if let Some(body) = body {
        http.post(url).json(&body)
    } else {
        http.get(url)
    };
    if let Some(access) = bearer {
        pending = pending.bearer_auth(access);
    }
    let mut response = pending
        .send()
        .await
        .map_err(|error| RequestFailure::Transport(transport_detail(&error)))?;
    let status = response.status();
    if !status.is_success() && status.as_u16() != 404 {
        return Err(RequestFailure::Http(response.status().as_u16()));
    }
    let mut bytes = Zeroizing::new(Vec::new());
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|error| RequestFailure::Transport(transport_detail(&error)))?
    {
        if bytes.len() + chunk.len() > 8192 {
            return Err(RequestFailure::Response);
        }
        bytes.extend_from_slice(&chunk);
    }
    if status.as_u16() == 404 {
        return Err(match serde_json::from_slice::<Value>(&bytes) {
            Ok(value) if value["error"] == "device_not_trusted" => RequestFailure::UnknownDevice,
            _ => RequestFailure::Http(404),
        });
    }
    serde_json::from_slice(&bytes).map_err(|_| RequestFailure::Response)
}

async fn accept(grant: Value) -> Result<ActiveSession, String> {
    let access = grant["access"]
        .as_str()
        .filter(|value| token(value))
        .ok_or(INVALID_SESSION)?;
    let checked = Instant::now();
    let active = request("me", None, Some(access))
        .await
        .map_err(|error| error.message("me"))?;
    if active["environment"] != REALM
        || active["platform"] != "tauri"
        || !active["device"]
            .as_str()
            .and_then(|id| uuid::Uuid::parse_str(id).ok())
            .is_some_and(|id| !id.is_nil())
    {
        return Err(INVALID_SESSION.into());
    }
    let datetime = |field: &str| -> Result<chrono::DateTime<chrono::FixedOffset>, String> {
        chrono::DateTime::parse_from_rfc3339(active[field].as_str().ok_or(INVALID_SESSION)?)
            .map_err(|_| INVALID_SESSION.into())
    };
    let seconds = (datetime("expiresAt")? - datetime("serverTime")?).num_seconds();
    if !(1..=900).contains(&seconds) {
        return Err(INVALID_SESSION.into());
    }
    Ok(ActiveSession {
        access: Zeroizing::new(access.to_owned()),
        device: active["device"].as_str().ok_or(INVALID_SESSION)?.to_owned(),
        until: checked + Duration::from_secs(seconds as u64),
    })
}

async fn device_proof(device: &Device, action: &str) -> Result<Value, RequestFailure> {
    let start = request(
        &format!("device/{action}/start"),
        Some(json!({ "publicKey": device.public_key() })),
        None,
    )
    .await?;
    let challenge = start["challenge"]
        .as_str()
        .filter(|value| token(value))
        .ok_or(RequestFailure::Response)?;
    let signature = device
        .sign(action, challenge)
        .map_err(|_| RequestFailure::Response)?;
    request(
        &format!("device/{action}/finish"),
        Some(json!({ "challenge": challenge, "signature": signature })),
        None,
    )
    .await
}

fn save_refresh(name: &str, grant: &Value) -> Result<(), String> {
    let refresh = grant["refresh"]
        .as_str()
        .filter(|value| token(value))
        .ok_or(INVALID_SESSION)?;
    storage::set_secret(name, refresh)
}

async fn restore_trust(name: &str) -> Result<Option<ActiveSession>, String> {
    let refresh = storage::get_secret(name)
        .map(Zeroizing::new)
        .filter(|value| token(value));
    let existing = read_device(name)?;
    if let Some(device) = &existing {
        match device_proof(device, "resume").await {
            Ok(grant) => {
                let active = accept(grant).await?;
                storage::forget_secret(name)?;
                return Ok(Some(active));
            }
            Err(RequestFailure::UnknownDevice) if refresh.is_some() => {}
            Err(RequestFailure::UnknownDevice) => {
                forget_vault()?;
                storage::forget_secret(&device_name(name))?;
                return Err(ENROLL_REQUIRED.into());
            }
            Err(RequestFailure::Http(404)) if refresh.is_some() => return Ok(None),
            Err(error) => return Err(error.message("device/resume")),
        }
    }
    let Some(refresh) = refresh else {
        return Ok(None);
    };
    let device = match existing {
        Some(device) => device,
        None => {
            // Persist before enrollment. A lost HTTP reply must never orphan
            // the device once the issuer retires the old refresh family.
            storage::set_secret(&device_name(name), &Device::generate()?)?;
            read_device(name)?.ok_or(INVALID_SESSION)?
        }
    };
    let trust = json!({ "refresh": refresh.as_str(), "publicKey": device.public_key(),
        "signature": device.sign("trust", &refresh)? });
    match request("device/trust", Some(trust), None).await {
        Ok(_) => {}
        Err(RequestFailure::Http(404)) => return Ok(None),
        Err(RequestFailure::Http(401)) => {
            forget_vault()?;
            storage::forget_secret(&device_name(name))?;
            storage::forget_secret(name)?;
            return Err(ENROLL_REQUIRED.into());
        }
        Err(error) => return Err(error.message("device/trust")),
    }
    let grant = device_proof(&device, "resume")
        .await
        .map_err(|error| error.message("device/resume"))?;
    let active = accept(grant).await?;
    storage::forget_secret(name)?;
    Ok(Some(active))
}

pub async fn sign_in(password: String, key: String, code: String) -> Result<(), String> {
    lock_vault();
    let password = Zeroizing::new(password);
    let key = Zeroizing::new(key);
    if !token(&code) {
        return Err(APPROVAL_FORMAT.into());
    }
    let mut current = session().lock().await;
    let status = request("status", None, None)
        .await
        .map_err(|error| error.message("status"))?;
    if status["environment"] != REALM
        || status["profile"] != "life-pbkdf2-hkdf-v1"
        || status["registered"] != true
    {
        return Err(PROFILE_MISMATCH.into());
    }
    let salt = status["salt"].as_str().ok_or(PROFILE_MISMATCH)?.to_owned();
    let (authentication, message, password, key) = tokio::task::spawn_blocking(move || {
        let authentication = vault::derive(&password, &key, &salt, Purpose::Authentication)?;
        let message = start(authentication.as_ref())
            .map_err(|_| "Life баталгаажуулалтыг эхлүүлж чадсангүй.")?;
        Ok::<_, String>((authentication, message, password, key))
    })
    .await
    .map_err(|_| "Life баталгаажуулалтыг эхлүүлж чадсангүй.")??;
    let (wire, state) = message
        .split_once('\n')
        .ok_or("Life баталгаажуулалтыг эхлүүлж чадсангүй.")?;
    let pending = request("login/start", Some(json!({"request": wire})), None)
        .await
        .map_err(|error| error.message("login/start"))?;
    let invalid = || RequestFailure::Response.message("login/start");
    let challenge = pending["challenge"]
        .as_str()
        .filter(|value| token(value))
        .ok_or_else(invalid)?;
    let response = pending["response"].as_str().ok_or_else(invalid)?.to_owned();
    let state = Zeroizing::new(state.to_owned());
    let proof = tokio::task::spawn_blocking(move || {
        finish_production(
            authentication.as_ref(),
            state.as_bytes(),
            response.as_bytes(),
        )
    })
    .await
    .map_err(|_| "Life баталгаажуулалтыг дуусгаж чадсангүй.")?
    .map_err(|_| PROOF_REJECTED)?;
    let grant = request(
        "login/finish",
        Some(json!({"challenge": challenge, "proof": proof, "deviceGrant": code})),
        None,
    )
    .await
    .map_err(|error| error.message("login/finish"))?;
    let name = credential()?;
    storage::forget_secret(&device_name(&name))?;
    save_refresh(&name, &grant)?;
    *current = None;
    let active = current.insert(match restore_trust(&name).await? {
        Some(active) => active,
        None => accept(grant).await?,
    });
    if encrypted_only() {
        forget_vault()?;
        let ticket = vault_slot().lock();
        let response = request("vault", None, Some(&active.access))
            .await
            .map_err(|error| error.message("vault"))?;
        if !response["vault"].is_null() {
            let name = vault_name()?;
            let binding = vault::device_binding(&name, &active.device, &response);
            let opened =
                tokio::task::spawn_blocking(move || vault::open(&response, &password, &key, ""))
                    .await
                    .map_err(|_| vault::LOCKED)??;
            let slot = vault_slot();
            if slot.current(ticket) && active.until > Instant::now() {
                storage::set_secret(&name, &vault::device_record(&binding, &opened))?;
            }
        }
    }
    Ok(())
}

pub async fn authorize(
    config: &WorkerConfig,
    request: reqwest::RequestBuilder,
) -> Result<reqwest::RequestBuilder, String> {
    if !enabled() {
        let secret = config
            .secret
            .as_deref()
            .ok_or("Life бүртгэлийг баталгаажуулж чадсангүй.")?;
        return Ok(request.header("x-mobile-secret", secret));
    }
    if config.preferences.server != hub()? || !config.preferences.connected {
        return Err(CONFIGURATION.into());
    }
    let mut current = session().lock().await;
    let active = active_session(&mut current).await?;
    Ok(request.bearer_auth(active.access.as_str()))
}

async fn active_session(current: &mut Option<ActiveSession>) -> Result<&ActiveSession, String> {
    if current
        .as_ref()
        .is_some_and(|active| active.until > Instant::now() + Duration::from_secs(10))
    {
        return current.as_ref().ok_or_else(|| INVALID_SESSION.into());
    }
    if vault_unlocked() {
        lock_vault();
    }
    let name = credential()?;
    if let Some(active) = restore_trust(&name).await? {
        return Ok(current.insert(active));
    }
    let refresh = Zeroizing::new(
        storage::get_secret(&name)
            .filter(|value| token(value))
            .ok_or(ENROLL_REQUIRED)?,
    );
    let grant = match self::request(
        "session/refresh",
        Some(json!({"refresh": refresh.as_str()})),
        None,
    )
    .await
    {
        Ok(grant) => grant,
        Err(error) => {
            *current = None;
            if matches!(error, RequestFailure::Http(401)) {
                forget_vault()?;
                storage::forget_secret(&name)?;
                storage::forget_secret(&device_name(&name))?;
            }
            return Err(error.message("session/refresh"));
        }
    };
    save_refresh(&name, &grant)?;
    let next = accept(grant).await?;
    Ok(current.insert(next))
}

pub async fn sign_out() -> Result<(), String> {
    forget_vault()?;
    let mut current = session().lock().await;
    let name = credential()?;
    let refresh = storage::get_secret(&name).map(Zeroizing::new);
    if let Some(device) = read_device(&name)? {
        match device_proof(&device, "forget").await {
            Ok(_) | Err(RequestFailure::UnknownDevice) => {}
            Err(RequestFailure::Http(404)) if refresh.is_some() => {}
            Err(error) => return Err(error.message("device/forget")),
        }
    }
    if let Some(refresh) = refresh {
        let access = current.as_ref().map(|entry| entry.access.as_str());
        request(
            "session/logout",
            Some(json!({"refresh": refresh.as_str()})),
            access,
        )
        .await
        .map_err(|error| error.message("session/logout"))?;
    }
    storage::forget_secret(&device_name(&name))?;
    storage::forget_secret(&name)?;
    *current = None;
    Ok(())
}

pub async fn access_expired() -> bool {
    enabled()
        && session()
            .lock()
            .await
            .as_ref()
            .is_some_and(|entry| entry.until <= Instant::now())
}

fn vault_slot() -> std::sync::MutexGuard<'static, vault::Slot> {
    static SLOT: OnceLock<std::sync::Mutex<vault::Slot>> = OnceLock::new();
    SLOT.get_or_init(Default::default).lock().unwrap()
}

pub fn lock_vault() {
    vault_slot().lock();
}

fn vault_name() -> Result<String, String> {
    Ok(format!("{}:vault:v1", credential()?))
}

pub fn forget_vault() -> Result<(), String> {
    let mut slot = vault_slot();
    slot.lock();
    if encrypted_only() {
        storage::forget_secret(&vault_name()?)?;
    }
    Ok(())
}

pub async fn resume_vault(window: &tauri::WebviewWindow) -> Result<bool, String> {
    if !encrypted_only() || !window.is_focused().unwrap_or(false) {
        return Ok(false);
    }
    let name = vault_name()?;
    let Some(value) = storage::get_secret(&name).map(Zeroizing::new) else {
        return Ok(false);
    };
    let mut current = session().lock().await;
    let active = active_session(&mut current).await?;
    if vault_unlocked() {
        return Ok(false);
    }
    let ticket = vault_slot().lock();
    let response = request("vault", None, Some(&active.access))
        .await
        .map_err(|error| error.message("vault"))?;
    let binding = vault::device_binding(&name, &active.device, &response);
    let key = vault::device_open(&binding, &value)?;
    let account = response["vault"]["accountId"]
        .as_str()
        .ok_or(vault::LOCKED)?
        .to_owned();
    if !window.is_focused().unwrap_or(false) {
        return Ok(false);
    }
    let mut slot = vault_slot();
    if storage::get_secret(&name).map(Zeroizing::new).as_ref() != Some(&value) {
        return Ok(false);
    }
    install(&mut slot, ticket, active.until, key, account)?;
    Ok(true)
}

fn install(
    slot: &mut vault::Slot,
    ticket: u64,
    until: Instant,
    key: vault::Key,
    account: String,
) -> Result<(), String> {
    let until = until.min(Instant::now() + Duration::from_secs(300));
    slot.install(ticket, until, key, account)?;
    tokio::spawn(async move {
        tokio::time::sleep_until(until.into()).await;
        vault_unlocked();
    });
    Ok(())
}

pub fn vault_unlocked() -> bool {
    vault_slot().unlocked(Instant::now())
}

pub fn overview() -> Option<vault::Overview> {
    vault_slot().overview()
}

pub async fn unlock_vault(
    window: &tauri::WebviewWindow,
    password: String,
    secret_key: String,
    recovery: String,
) -> Result<(), String> {
    let password = Zeroizing::new(password);
    let secret = Zeroizing::new(secret_key);
    let recovery = Zeroizing::new(recovery);
    if !vault_enabled() {
        return Err(CONFIGURATION.into());
    }
    if !recovery.is_empty() {
        forget_vault()?;
    }
    let ticket = vault_slot().lock();
    let mut current = session().lock().await;
    let active = active_session(&mut current).await?;
    if !window.is_focused().unwrap_or(false) {
        return Err(vault::LOCKED.into());
    }
    let response = request("vault", None, Some(&active.access))
        .await
        .map_err(|error| error.message("vault"))?;
    let account = response["vault"]["accountId"]
        .as_str()
        .unwrap_or_default()
        .to_owned();
    let remember = encrypted_only() && recovery.is_empty();
    let name = vault_name()?;
    let binding = vault::device_binding(&name, &active.device, &response);
    let key =
        tokio::task::spawn_blocking(move || vault::open(&response, &password, &secret, &recovery))
            .await
            .map_err(|_| vault::LOCKED)??;
    if !window.is_focused().unwrap_or(false) {
        return Err(vault::LOCKED.into());
    }
    let mut slot = vault_slot();
    install(&mut slot, ticket, active.until, key, account)?;
    if remember {
        slot.with_key(ticket, |key| {
            storage::set_secret(&name, &vault::device_record(&binding, key))
        })?;
    }
    Ok(())
}

use crate::shadow::{validate, Shadow, INVALID as SHADOW_ERROR};

struct VaultHistory<'a> {
    http: reqwest::Client,
    bearer: &'a str,
    account: String,
    ticket: u64,
}

impl VaultHistory<'_> {
    async fn request(
        &self,
        path: &str,
        body: Option<&Shadow>,
    ) -> Result<Zeroizing<Vec<u8>>, String> {
        vault_slot().with_key(self.ticket, |_| Ok(()))?;
        if encrypted_only() && path == "shadow-source" {
            return Err(SHADOW_ERROR.into());
        }
        let url = format!("{}/api/security-v2/{path}", hub()?);
        let request = match body {
            Some(entry) => self.http.post(url).json(entry),
            None => self.http.get(url),
        };
        let mut response = request
            .bearer_auth(self.bearer)
            .send()
            .await
            .map_err(|_| SHADOW_ERROR)?;
        if response.status().as_u16() == 401 {
            lock_vault();
        }
        if !response.status().is_success() {
            return Err(SHADOW_ERROR.into());
        }
        let mut bytes = Zeroizing::new(Vec::new());
        while let Some(chunk) = response.chunk().await.map_err(|_| SHADOW_ERROR)? {
            if bytes.len() + chunk.len() > 6 * 1024 * 1024 {
                return Err(SHADOW_ERROR.into());
            }
            bytes.extend_from_slice(&chunk);
        }
        vault_slot().with_key(self.ticket, |_| Ok(()))?;
        Ok(bytes)
    }

    fn verify(&self, entry: &Shadow) -> Result<Zeroizing<Vec<u8>>, String> {
        if encrypted_only() && !entry.is_private() {
            return Err(SHADOW_ERROR.into());
        }
        let bytes = vault_slot().with_key(self.ticket, |key| entry.open(key, &self.account))?;
        validate(&bytes)?;
        Ok(bytes)
    }

    async fn fetch(&self, revision: Option<i32>) -> Result<Option<Shadow>, String> {
        let path =
            revision.map_or_else(|| "shadow".to_owned(), |id| format!("shadow?revision={id}"));
        let result = self.request(&path, None).await?;
        #[derive(serde::Deserialize)]
        struct Reply {
            #[serde(deserialize_with = "serde::Deserialize::deserialize")]
            head: Option<Shadow>,
            #[serde(default, rename = "privateOnly")]
            private_only: bool,
        }
        let reply: Reply = serde_json::from_slice(&result).map_err(|_| SHADOW_ERROR)?;
        if (encrypted_only() && !reply.private_only)
            || (reply.private_only && !reply.head.as_ref().is_some_and(Shadow::is_private))
        {
            return Err(SHADOW_ERROR.into());
        }
        if let Some(head) = &reply.head {
            self.verify(head)?;
        }
        if revision.is_some() && reply.head.as_ref().map(|h| h.revision) != revision {
            return Err(SHADOW_ERROR.into());
        }
        Ok(reply.head)
    }

    async fn commit(
        &self,
        entry: &Shadow,
        cache: &std::path::Path,
        pending: &std::path::Path,
    ) -> Result<(), String> {
        self.verify(entry)?;
        let reply: Value = serde_json::from_slice(&self.request("shadow", Some(entry)).await?)
            .map_err(|_| SHADOW_ERROR)?;
        if reply["digest"] != entry.digest()
            || reply["revision"] != entry.revision
            || self
                .fetch(Some(entry.revision))
                .await?
                .ok_or(SHADOW_ERROR)?
                .digest()
                != entry.digest()
        {
            return Err(SHADOW_ERROR.into());
        }
        storage::write(cache, entry)?;
        std::fs::remove_file(pending).map_err(|_| SHADOW_ERROR.to_string())
    }
}

pub async fn verify_shadow(directory: &std::path::Path, refresh_only: bool) -> Result<i32, String> {
    if !vault_enabled() || (isolated() && hub()? != "https://localhost:8791") {
        return Err(CONFIGURATION.into());
    }
    let current = session().lock().await;
    let active = current.as_ref().ok_or(vault::LOCKED)?;
    let (ticket, account) = vault_slot().ticket()?;
    let cache = directory.join(format!("shadow-{account}.snapshot"));
    let pending = directory.join(format!("shadow-{account}.pending"));
    let client = VaultHistory {
        ticket,
        account,
        bearer: &active.access,
        http: reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(15))
            .build()
            .map_err(|_| SHADOW_ERROR)?,
    };
    let read = |path: &std::path::Path| -> Result<Option<Shadow>, String> {
        match std::fs::read(path) {
            Ok(bytes) => {
                let entry: Shadow = serde_json::from_slice(&bytes).map_err(|_| SHADOW_ERROR)?;
                client.verify(&entry)?;
                Ok(Some(entry))
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(_) => Err(SHADOW_ERROR.into()),
        }
    };
    let mut pinned = read(&cache)?;
    if let Some(retry) = if refresh_only { None } else { read(&pending)? } {
        if pinned.as_ref().is_some_and(Shadow::is_private) && !retry.is_private() {
            return Err(SHADOW_ERROR.into());
        }
        let digest = pinned.as_ref().map(Shadow::digest);
        if digest.as_deref() != Some(&retry.digest())
            && (retry.previous != digest
                || retry.revision.checked_sub(1) != Some(pinned.as_ref().map_or(0, |p| p.revision)))
        {
            return Err(SHADOW_ERROR.into());
        }
        client.commit(&retry, &cache, &pending).await?;
        pinned = Some(retry);
    }
    let remote = client.fetch(None).await?;
    if let Some(pin) = &pinned {
        let mut cursor = remote.as_ref().ok_or(SHADOW_ERROR)?.clone();
        while cursor.revision > pin.revision {
            let prior = if cursor.revision - 1 == pin.revision {
                pin.clone()
            } else {
                client
                    .fetch(Some(cursor.revision - 1))
                    .await?
                    .ok_or(SHADOW_ERROR)?
            };
            if cursor.previous != Some(prior.digest())
                || (prior.is_private() && !cursor.is_private())
            {
                return Err(SHADOW_ERROR.into());
            }
            cursor = prior;
        }
        if cursor.digest() != pin.digest() {
            return Err(SHADOW_ERROR.into());
        }
    }
    if let Some(head) = &remote {
        if !refresh_only || !pending.try_exists().map_err(|_| SHADOW_ERROR)? {
            storage::write(&cache, head)?;
        }
        if encrypted_only() {
            let verified = client.verify(head)?;
            vault_slot().present(ticket, head.revision, &verified)?;
        }
    }
    if refresh_only || remote.as_ref().is_some_and(Shadow::is_private) {
        return Ok(remote.as_ref().map_or(0, |head| head.revision));
    }
    let source = client.request("shadow-source", None).await?;
    validate(&source)?;
    if let Some(head) = &remote {
        if client.verify(head)? == source {
            return Ok(head.revision);
        }
    }
    let next = vault_slot().with_key(ticket, |key| {
        Shadow::seal(key, &client.account, &source, remote.as_ref())
    })?;
    if client.verify(&next)? != source {
        return Err(SHADOW_ERROR.into());
    }
    storage::write(&pending, &next)?;
    client.commit(&next, &cache, &pending).await?;
    Ok(next.revision)
}
