//! Pure replay/freshness checks, also exercised on Linux without power controls.
use serde::{Deserialize, Serialize};

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct RemoteSettings {
    pub enabled: bool,
    pub device_id: String,
    pub name: String,
    pub server: String,
    pub consumed: Vec<String>,
    pub reports: Vec<Report>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub command_id: String,
    pub action: String,
    pub message: String,
}
impl RemoteSettings {
    pub fn can_claim(&self, id: &str, status: &str, expires: i64, server_now: i64) -> bool {
        self.enabled
            && status == "pending"
            && expires > server_now + 30_000
            && !self.consumed.iter().any(|seen| seen == id)
    }
    pub fn consume(&mut self, id: &str) {
        self.consumed.push(id.into());
        // Server rejects new requests older than one minute. Retain ample IDs on disk.
        if self.consumed.len() > 1000 {
            self.consumed.remove(0);
        }
    }
}
pub fn countdown_is_valid(
    tick_gap_ms: i64,
    fresh: bool,
    same_generation: bool,
    enabled: bool,
    connected: bool,
) -> bool {
    (0..=5_000).contains(&tick_gap_ms) && fresh && same_generation && enabled && connected
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn opt_in_freshness_and_replays_survive_restart() {
        let mut settings = RemoteSettings::default();
        assert!(!settings.can_claim("a", "pending", 60_000, 0));
        settings.enabled = true;
        assert!(!settings.can_claim("a", "pending", 30_000, 0));
        assert!(!settings.can_claim("a", "countdown", 60_000, 0));
        assert!(settings.can_claim("a", "pending", 60_000, 0));
        settings.consume("a");
        let restored: RemoteSettings =
            serde_json::from_str(&serde_json::to_string(&settings).unwrap()).unwrap();
        assert!(!restored.can_claim("a", "pending", 60_000, 0));
    }
    #[test]
    fn sleep_clock_changes_disconnect_and_expiry_cancel_countdowns() {
        assert!(countdown_is_valid(1000, true, true, true, true));
        for gap in [-1, 5001, 60_000] {
            assert!(!countdown_is_valid(gap, true, true, true, true));
        }
        assert!(!countdown_is_valid(1000, false, true, true, true));
        assert!(!countdown_is_valid(1000, true, false, true, true));
        assert!(!countdown_is_valid(1000, true, true, false, true));
        assert!(!countdown_is_valid(1000, true, true, true, false));
    }
}
