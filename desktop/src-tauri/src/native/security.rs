use super::{storage, WorkerConfig};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as BASE64, Engine};
use hkdf::Hkdf;
use life_security_pake::{finish_production, start};
use serde_json::{json, Value};
use sha2::Sha256;
use std::{
    sync::OnceLock,
    time::{Duration, Instant},
};
use tokio::sync::Mutex;
use url::Url;
use zeroize::Zeroizing;

const REALM: &str = "life-security-v2-production";
const UNAVAILABLE: &str = "Life бүртгэлийг баталгаажуулж чадсангүй.";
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
        .ok_or(UNAVAILABLE)?;
    if url.scheme() != "https"
        || url.host_str().is_none()
        || url.path() != "/"
        || url.query().is_some()
        || url.fragment().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err(UNAVAILABLE.into());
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
    let salt = BASE64.decode(salt).map_err(|_| UNAVAILABLE)?;
    if salt.len() != 16
        || password.is_empty()
        || password.len() > 1024
        || key.len() != 51
        || !key.starts_with("LA1-")
    {
        return Err(UNAVAILABLE.into());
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
        return Err(UNAVAILABLE.into());
    }
    let encoded = Zeroizing::new(groups.concat());
    let mut secret = Zeroizing::new([0_u8; 20]);
    for (index, byte) in secret.iter_mut().enumerate() {
        *byte =
            u8::from_str_radix(&encoded[2 * index..2 * index + 2], 16).map_err(|_| UNAVAILABLE)?;
    }
    let mut stretched = Zeroizing::new([0_u8; 32]);
    pbkdf2::pbkdf2_hmac::<Sha256>(password.as_bytes(), &salt, 600_000, stretched.as_mut());
    let mut output = Zeroizing::new([0_u8; 32]);
    Hkdf::<Sha256>::new(Some(secret.as_ref()), stretched.as_ref())
        .expand(b"life-security-v2/auth/v1", output.as_mut())
        .map_err(|_| UNAVAILABLE)?;
    Ok(output)
}

async fn request(path: &str, body: Option<Value>, bearer: Option<&str>) -> Result<Value, u16> {
    let authority = issuer().map_err(|_| 503_u16)?;
    let mut url = authority.join("/api/tauri/").map_err(|_| 503_u16)?;
    url.set_path(&format!("/api/tauri/{path}"));
    let http = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(12))
        .build()
        .map_err(|_| 503_u16)?;
    let mut pending = if let Some(body) = body {
        http.post(url).json(&body)
    } else {
        http.get(url)
    };
    if let Some(access) = bearer {
        pending = pending.bearer_auth(access);
    }
    let mut response = pending.send().await.map_err(|_| 503_u16)?;
    if !response.status().is_success() {
        return Err(response.status().as_u16());
    }
    let mut bytes = Zeroizing::new(Vec::new());
    while let Some(chunk) = response.chunk().await.map_err(|_| 503_u16)? {
        if bytes.len() + chunk.len() > 8192 {
            return Err(503);
        }
        bytes.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&bytes).map_err(|_| 503)
}

async fn accept(grant: Value) -> Result<ActiveSession, String> {
    let access = grant["access"]
        .as_str()
        .filter(|value| token(value))
        .ok_or(UNAVAILABLE)?;
    let refresh = grant["refresh"]
        .as_str()
        .filter(|value| token(value))
        .ok_or(UNAVAILABLE)?;
    storage::set_secret(&credential()?, refresh)?;
    let active = request("me", None, Some(access))
        .await
        .map_err(|_| UNAVAILABLE)?;
    if active["environment"] != REALM || active["platform"] != "tauri" {
        return Err(UNAVAILABLE.into());
    }
    let datetime = |field: &str| -> Result<chrono::DateTime<chrono::FixedOffset>, String> {
        chrono::DateTime::parse_from_rfc3339(active[field].as_str().ok_or(UNAVAILABLE)?)
            .map_err(|_| UNAVAILABLE.into())
    };
    let seconds = (datetime("expiresAt")? - datetime("serverTime")?).num_seconds();
    if !(1..=900).contains(&seconds) {
        return Err(UNAVAILABLE.into());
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
        return Err("Төхөөрөмж зөвшөөрөх кодоо шалгана уу.".into());
    }
    let mut current = session().lock().await;
    let status = request("status", None, None)
        .await
        .map_err(|_| UNAVAILABLE)?;
    if status["environment"] != REALM
        || status["profile"] != "life-pbkdf2-hkdf-v1"
        || status["registered"] != true
    {
        return Err(UNAVAILABLE.into());
    }
    let salt = status["salt"].as_str().ok_or(UNAVAILABLE)?.to_owned();
    let (authentication, message) = tokio::task::spawn_blocking(move || {
        let authentication = derive(&password, &key, &salt)?;
        let message = start(authentication.as_ref()).map_err(|_| UNAVAILABLE.to_owned())?;
        Ok::<_, String>((authentication, message))
    })
    .await
    .map_err(|_| UNAVAILABLE)??;
    let (wire, state) = message.split_once('\n').ok_or(UNAVAILABLE)?;
    let pending = request("login/start", Some(json!({"request": wire})), None)
        .await
        .map_err(|_| UNAVAILABLE)?;
    let response = pending["response"].as_str().ok_or(UNAVAILABLE)?.to_owned();
    let state = Zeroizing::new(state.to_owned());
    let proof = tokio::task::spawn_blocking(move || {
        finish_production(
            authentication.as_ref(),
            state.as_bytes(),
            response.as_bytes(),
        )
    })
    .await
    .map_err(|_| UNAVAILABLE)?
    .map_err(|_| UNAVAILABLE)?;
    let grant = request(
        "login/finish",
        Some(json!({"challenge": pending["challenge"], "proof": proof, "deviceGrant": code})),
        None,
    )
    .await
    .map_err(|_| UNAVAILABLE)?;
    *current = Some(accept(grant).await?);
    Ok(())
}

pub async fn authorize(
    config: &WorkerConfig,
    request: reqwest::RequestBuilder,
) -> Result<reqwest::RequestBuilder, String> {
    if !enabled() {
        let secret = config.secret.as_deref().ok_or(UNAVAILABLE)?;
        return Ok(request.header("x-mobile-secret", secret));
    }
    if config.preferences.server != hub()? || !config.preferences.connected {
        return Err(UNAVAILABLE.into());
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
            .ok_or(UNAVAILABLE)?,
    );
    let grant = match self::request(
        "session/refresh",
        Some(json!({"refresh": refresh.as_str()})),
        None,
    )
    .await
    {
        Ok(grant) => grant,
        Err(status) => {
            *current = None;
            if status == 401 {
                storage::forget_secret(&name)?;
            }
            return Err(UNAVAILABLE.into());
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
        .map_err(|_| UNAVAILABLE)?;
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
