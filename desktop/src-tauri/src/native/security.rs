use super::{storage, WorkerConfig};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as BASE64, Engine};
use hkdf::Hkdf;
use life_security_pake::{finish_production, start};
use serde_json::{json, Value};
use sha2::Sha256;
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
const PASSWORD_FORMAT: &str = "Life нууц үгээ шалгана уу.";
const KEY_FORMAT: &str = "Life нууц түлхүүрийг LA1-ээр эхэлсэн бүтэн хэлбэрээр оруулна уу.";
const APPROVAL_FORMAT: &str = "Tauri-д зориулсан төхөөрөмжийн зөвшөөрөх кодоо шалгана уу.";
const PROOF_REJECTED: &str =
    "Life нууц үг эсвэл нууц түлхүүр тохирохгүй байна. Хоёуланг нь шалгана уу.";
const ENROLL_REQUIRED: &str =
    "Энэ төхөөрөмжийн эрх байхгүй эсвэл хүчингүй болсон. Tauri-д зориулсан шинэ код үүсгэж холбоно уу.";
const PROFILE_MISMATCH: &str =
    "Life бүртгэлийн серверийн хэлбэр эсвэл бүртгэлийн төлөв тохирохгүй байна.";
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

fn derive(password: &str, key: &str, salt: &str) -> Result<Zeroizing<[u8; 32]>, String> {
    let salt = BASE64.decode(salt).map_err(|_| PROFILE_MISMATCH)?;
    if salt.len() != 16 {
        return Err(PROFILE_MISMATCH.into());
    }
    if password.is_empty() || password.len() > 1024 {
        return Err(PASSWORD_FORMAT.into());
    }
    if key.len() != 51 || !key.starts_with("LA1-") {
        return Err(KEY_FORMAT.into());
    }
    let groups: Vec<_> = key[4..].split('-').collect();
    if groups.len() != 8
        || groups.iter().any(|group| {
            group.len() != 5
                || !group
                    .bytes()
                    .all(|byte| byte.is_ascii_digit() || (b'A'..=b'F').contains(&byte))
        })
    {
        return Err(KEY_FORMAT.into());
    }
    let encoded = Zeroizing::new(groups.concat());
    let mut secret = Zeroizing::new([0_u8; 20]);
    for (index, byte) in secret.iter_mut().enumerate() {
        *byte =
            u8::from_str_radix(&encoded[2 * index..2 * index + 2], 16).map_err(|_| KEY_FORMAT)?;
    }
    let mut stretched = Zeroizing::new([0_u8; 32]);
    pbkdf2::pbkdf2_hmac::<Sha256>(password.as_bytes(), &salt, 600_000, stretched.as_mut());
    let mut output = Zeroizing::new([0_u8; 32]);
    Hkdf::<Sha256>::new(Some(secret.as_ref()), stretched.as_ref())
        .expand(b"life-security-v2/auth/v1", output.as_mut())
        .map_err(|_| PROFILE_MISMATCH)?;
    Ok(output)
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
        let authentication = derive(&password, &key, &salt)?;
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
    if let Some(active) = current.as_ref() {
        if active.until > Instant::now() + Duration::from_secs(10) {
            return Ok(request.bearer_auth(active.access.as_str()));
        }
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
    let authorized = request.bearer_auth(next.access.as_str());
    *current = Some(next);
    Ok(authorized)
}

pub async fn sign_out() -> Result<(), String> {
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
