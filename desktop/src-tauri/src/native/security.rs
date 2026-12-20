use super::{storage, WorkerConfig};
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
    Response,
}

impl RequestFailure {
    fn message(self, step: &str) -> String {
        let detail = match self {
            Self::Transport(detail) => detail,
            Self::Http(401) if step == "login/finish" => {
                "Tauri-ийн зөвшөөрөх кодыг сервер хүлээж авсангүй. Шинэ код үүсгэж ашиглана уу."
            }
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
    Ok(origin(option_env!("LIFE_TAURI_SECURITY_HUB"))?
        .origin()
        .ascii_serialization())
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

pub fn has_refresh() -> bool {
    credential()
        .ok()
        .and_then(|name| storage::get_secret(&name))
        .is_some_and(|value| token(&value))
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
    if !response.status().is_success() {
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
    serde_json::from_slice(&bytes).map_err(|_| RequestFailure::Response)
}

async fn accept(grant: Value) -> Result<ActiveSession, String> {
    let access = grant["access"]
        .as_str()
        .filter(|value| token(value))
        .ok_or(INVALID_SESSION)?;
    let refresh = grant["refresh"]
        .as_str()
        .filter(|value| token(value))
        .ok_or(INVALID_SESSION)?;
    storage::set_secret(&credential()?, refresh)?;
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
        until: Instant::now() + Duration::from_secs(seconds as u64),
    })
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
    let (authentication, message) = tokio::task::spawn_blocking(move || {
        let authentication = vault::derive(&password, &key, &salt, Purpose::Authentication)?;
        let message = start(authentication.as_ref())
            .map_err(|_| "Life баталгаажуулалтыг эхлүүлж чадсангүй.")?;
        Ok::<_, String>((authentication, message))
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
    *current = Some(accept(grant).await?);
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
                storage::forget_secret(&name)?;
            }
            return Err(error.message("session/refresh"));
        }
    };
    let next = accept(grant).await?;
    Ok(current.insert(next))
}

pub async fn sign_out() -> Result<(), String> {
    lock_vault();
    let mut current = session().lock().await;
    let name = credential()?;
    let body =
        storage::get_secret(&name).map_or_else(|| json!({}), |refresh| json!({"refresh": refresh}));
    let access = current.as_ref().map(|entry| entry.access.as_str());
    request("session/logout", Some(body), access)
        .await
        .map_err(|error| error.message("session/logout"))?;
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

pub fn vault_unlocked() -> bool {
    vault_slot().unlocked(Instant::now())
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
    if !isolated() || !enabled() {
        return Err(CONFIGURATION.into());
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
    let key =
        tokio::task::spawn_blocking(move || vault::open(&response, &password, &secret, &recovery))
            .await
            .map_err(|_| vault::LOCKED)??;
    let until = active.until.min(Instant::now() + Duration::from_secs(300));
    vault_slot().install(ticket, until, key)?;
    tokio::spawn(async move {
        tokio::time::sleep_until(until.into()).await;
        // A newer unlock may have a later deadline.
        vault_unlocked();
    });
    Ok(())
}
