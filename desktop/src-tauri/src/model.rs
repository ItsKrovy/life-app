use crate::schedule::HeaterSchedule;
use serde::{Deserialize, Serialize};
use url::Url;

pub const PRODUCTION_SERVER: &str = "https://glpzghoo.vercel.app";

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Preferences {
    pub server: String,
    pub heater_alerts: bool,
    pub fasting_alerts: bool,
    pub expense_alerts: bool,
    pub change_alerts: bool,
    pub start_with_windows: bool,
    pub connected: bool,
}
impl Default for Preferences {
    fn default() -> Self {
        Self {
            server: PRODUCTION_SERVER.into(),
            heater_alerts: true,
            fasting_alerts: true,
            expense_alerts: true,
            change_alerts: true,
            start_with_windows: false,
            connected: false,
        }
    }
}

pub fn normalize_server(input: &str) -> Result<String, String> {
    let url = Url::parse(input.trim()).map_err(|_| "Enter a valid server URL.")?;
    let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
    if url.scheme() != "https" && !(local && url.scheme() == "http") {
        return Err("Use HTTPS, or HTTP for localhost development.".into());
    }
    if url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || url.path() != "/"
    {
        return Err(
            "Use the server origin only, without credentials, paths, or query parameters.".into(),
        );
    }
    Ok(url.as_str().trim_end_matches('/').to_owned())
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Realtime {
    pub enabled: bool,
    pub key: Option<String>,
    pub cluster: Option<String>,
    pub channel: String,
    pub event: String,
}
impl Realtime {
    pub fn socket_url(&self) -> Option<String> {
        let (key, cluster) = (self.key.as_deref()?, self.cluster.as_deref()?);
        let safe = |s: &str| {
            !s.is_empty()
                && s.len() < 128
                && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        };
        if !self.enabled
            || !safe(key)
            || !safe(cluster)
            || !matches!(self.channel.as_str(), "spend" | "presence-life-documents")
            || self.event != "expense-added"
        {
            return None;
        }
        Some(format!("wss://ws-{cluster}.pusher.com/app/{key}?protocol=7&client=life-desktop&version=1.0&flash=false"))
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Expense {
    pub id: String,
    pub amount: f64,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub category: String,
    #[serde(default)]
    pub created_at: String,
}

#[derive(Clone, Debug, Default, Deserialize)]
pub struct Category {
    pub id: String,
    pub label: String,
}

#[derive(Clone, Debug, Default, Deserialize)]
pub struct Spend {
    #[serde(default)]
    pub expenses: Vec<Expense>,
    #[serde(default)]
    pub categories: Vec<Category>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub version: u32,
    pub generated_at: String,
    #[serde(default)]
    pub heater: Option<HeaterSchedule>,
    #[serde(default)]
    pub fasting: Option<crate::fasting::FastingSnapshot>,
    #[serde(default)]
    pub realtime: Realtime,
    #[serde(default)]
    pub currency: String,
    #[serde(default)]
    pub spend: Spend,
}

#[cfg(any(test, target_os = "windows"))]
pub fn vault_snapshot(bytes: &[u8], now: String) -> Result<Snapshot, String> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase", deny_unknown_fields)]
    struct State {
        private_only: bool,
        realtime: Option<Realtime>,
    }
    let state: State = serde_json::from_slice(bytes).map_err(|_| crate::shadow::INVALID)?;
    if !state.private_only
        || state
            .realtime
            .as_ref()
            .is_some_and(|r| r.channel != "presence-life-documents")
    {
        return Err(crate::shadow::INVALID.into());
    }
    Ok(Snapshot {
        version: 1,
        generated_at: now,
        heater: None,
        fasting: None,
        realtime: state.realtime.unwrap_or_default(),
        currency: String::new(),
        spend: Spend::default(),
    })
}

#[cfg(test)]
mod tests {
    #[test]
    fn encrypted_workspace_accepts_only_private_metadata() {
        let read = |s: &str| super::vault_snapshot(s.as_bytes(), String::new());
        assert!(read(r#"{"privateOnly":true,"realtime":null}"#).is_ok());
        assert!(
            read(r#"{"privateOnly":true,"realtime":{"channel":"presence-life-documents"}}"#)
                .is_ok()
        );
        assert!(read(r#"{"privateOnly":false,"realtime":null}"#).is_err());
        assert!(read(r#"{"privateOnly":true,"spend":{}}"#).is_err());
        assert!(read(r#"{"privateOnly":true,"realtime":{"channel":"spend"}}"#).is_err());
    }

    use super::*;
    #[test]
    fn restrict_server_credentials_and_origins() {
        assert_eq!(
            normalize_server(" https://example.com/ ").unwrap(),
            "https://example.com"
        );
        assert!(normalize_server("http://localhost:3002").is_ok());
        assert!(normalize_server("http://[::1]:3002").is_ok());
        for invalid in [
            "http://example.com",
            "https://user:secret@example.com",
            "https://example.com/api",
            "https://example.com?key=secret",
            "file:///tmp",
        ] {
            assert!(normalize_server(invalid).is_err(), "{invalid}");
        }
    }
    #[test]
    fn realtime_cannot_select_an_arbitrary_host() {
        let mut config = Realtime {
            enabled: true,
            key: Some("abc123".into()),
            cluster: Some("ap1".into()),
            channel: "spend".into(),
            event: "expense-added".into(),
        };
        assert!(config
            .socket_url()
            .unwrap()
            .starts_with("wss://ws-ap1.pusher.com/"));
        config.cluster = Some("evil.test/path".into());
        assert!(config.socket_url().is_none());
    }
}
