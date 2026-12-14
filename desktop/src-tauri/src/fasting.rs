use crate::alerts::Alert;
use chrono::{DateTime, Local, Timelike};
use serde::{Deserialize, Serialize};

const READING_CHECKPOINT_MINUTES: [i64; 8] = [240, 720, 1080, 1440, 2160, 2880, 4320, 7200];

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct FastingSession {
    pub id: String,
    pub started_at: String,
    pub ended_at: Option<String>,
    pub planned_duration_seconds: Option<i64>,
    pub reminders_muted: bool,
}
impl FastingSession {
    pub fn start_ms(&self) -> Option<i64> {
        DateTime::parse_from_rfc3339(&self.started_at)
            .ok()
            .map(|d| d.timestamp_millis())
    }
    pub fn elapsed(&self, now: i64) -> i64 {
        let end = self
            .ended_at
            .as_ref()
            .and_then(|d| DateTime::parse_from_rfc3339(d).ok())
            .map(|d| d.timestamp_millis())
            .unwrap_or(now);
        (end - self.start_ms().unwrap_or(end)).max(0) / 1000
    }
    pub fn end_ms(&self) -> Option<i64> {
        self.start_ms()?
            .checked_add(self.planned_duration_seconds?.checked_mul(1000)?)
    }
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct FastingSettings {
    pub goal_reminder: bool,
    pub milestone_reminders: bool,
    pub check_in_reminders: bool,
    pub quiet_start: String,
    pub quiet_end: String,
    pub lock_screen_details: bool,
}
impl Default for FastingSettings {
    fn default() -> Self {
        Self {
            goal_reminder: true,
            milestone_reminders: false,
            check_in_reminders: false,
            quiet_start: "22:00".into(),
            quiet_end: "08:00".into(),
            lock_screen_details: false,
        }
    }
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct PlannedReminder {
    pub id: String,
    pub at: String,
}
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct FastingSnapshot {
    pub active: Option<FastingSession>,
    pub server_time: String,
    pub settings: FastingSettings,
    pub future_reminder: Option<PlannedReminder>,
}
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct FastingTracker {
    pub delivered: Vec<String>,
    pub signature: String,
    pub observed_at: i64,
}
fn signature(snapshot: &FastingSnapshot) -> String {
    snapshot
        .active
        .as_ref()
        .map(|s| {
            format!(
                "{}:{}:{}",
                s.id,
                s.started_at,
                s.planned_duration_seconds
                    .map(|seconds| seconds.to_string())
                    .unwrap_or_else(|| "marathon".into())
            )
        })
        .unwrap_or_default()
}
impl FastingTracker {
    pub fn reconcile(&mut self, snapshot: Option<&FastingSnapshot>, now: i64) {
        let next = snapshot.map(signature).unwrap_or_default();
        if next != self.signature {
            self.signature = next;
            self.observed_at = now;
        }
    }
    /// Call only after reconciliation; timer ticks do not perform network I/O.
    pub fn tick(&mut self, snapshot: Option<&FastingSnapshot>, now: i64) -> Option<Alert> {
        let snapshot = snapshot?;
        let mut prompts = Vec::new();
        if let Some(s) = snapshot
            .active
            .as_ref()
            .filter(|s| !s.reminders_muted && s.ended_at.is_none())
        {
            if self.signature != signature(snapshot) {
                return None;
            }
            if snapshot.settings.goal_reminder {
                if let Some(at) = s.end_ms() {
                    prompts.push((
                        format!("{}:goal", self.signature),
                        at,
                        "Мацгийн зорилтот цаг боллоо",
                        true,
                    ));
                }
            }
            if snapshot.settings.milestone_reminders {
                if let Some(start) = s.start_ms() {
                    // Only the most recent reading can be relevant after wake.
                    if let Some(minutes) = READING_CHECKPOINT_MINUTES
                        .iter()
                        .rev()
                        .find(|m| start + **m * 60_000 <= now)
                    {
                        prompts.push((
                            format!("{}:reading-{minutes}", self.signature),
                            start + minutes * 60_000,
                            "Мацгийн үе шатны мэдээлэл бэлэн боллоо",
                            false,
                        ));
                    }
                }
            }
            if snapshot.settings.check_in_reminders {
                if let Some(start) = s.start_ms() {
                    let n = s.elapsed(now) / 14400;
                    if n > 0 {
                        prompts.push((
                            format!("{}:check-{n}", self.signature),
                            start + n * 14_400_000,
                            "Явцаа тэмдэглэх цаг",
                            false,
                        ));
                    }
                }
            }
        }
        if let Some(p) = &snapshot.future_reminder {
            if let Ok(at) = DateTime::parse_from_rfc3339(&p.at) {
                prompts.push((
                    format!("planned:{}", p.id),
                    at.timestamp_millis(),
                    "Сануулгын цаг боллоо",
                    false,
                ));
            }
        }
        let local = Local::now();
        let time = format!("{:02}:{:02}", local.hour(), local.minute());
        let p = &snapshot.settings;
        let quiet = if p.quiet_start < p.quiet_end {
            time >= p.quiet_start && time < p.quiet_end
        } else {
            p.quiet_start > p.quiet_end && (time >= p.quiet_start || time < p.quiet_end)
        };
        let mut alert = None;
        for (key, at, title, is_goal) in prompts {
            if at > now || self.delivered.contains(&key) {
                continue;
            }
            let eligible = at >= self.observed_at && (is_goal || now - at < 120_000);
            self.delivered.push(key);
            if eligible && !quiet && alert.is_none() {
                alert = Some(Alert {
                    title: title.into(),
                    body: if p.lock_screen_details {
                        "Дэлгэрэнгүйг мацгийн бүртгэлээс хараарай."
                    } else {
                        "Бэлэн болсон үедээ Life-ийг нээнэ үү."
                    }
                    .into(),
                });
            }
        }
        if self.delivered.len() > 2000 {
            self.delivered.drain(..self.delivered.len() - 2000);
        }
        alert
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn marathon_has_no_goal_alert_and_cancels_a_timed_goal() {
        let mut snapshot: FastingSnapshot = serde_json::from_value(serde_json::json!({
            "active": { "id": "marathon-session", "startedAt": "2026-10-20T00:00:00Z", "plannedDurationSeconds": 3600 },
            "settings": { "quietStart": "00:00", "quietEnd": "00:00" }
        })).unwrap();
        let start = snapshot.active.as_ref().unwrap().start_ms().unwrap();
        let mut tracker = FastingTracker::default();
        tracker.reconcile(Some(&snapshot), start);
        snapshot.active.as_mut().unwrap().planned_duration_seconds = None;
        let encoded = serde_json::to_value(&snapshot).unwrap();
        snapshot = serde_json::from_value(encoded).unwrap();
        tracker.reconcile(Some(&snapshot), start + 1000);
        assert_eq!(snapshot.active.as_ref().unwrap().end_ms(), None);
        assert!(tracker.tick(Some(&snapshot), start + 3_600_000).is_none());
        assert!(tracker.tick(Some(&snapshot), start + 864_000_000).is_none());
        assert_eq!(
            snapshot
                .active
                .as_ref()
                .unwrap()
                .elapsed(start + 864_000_000),
            864_000
        );
        assert!(snapshot.active.as_ref().unwrap().ended_at.is_none());
    }
    #[test]
    fn goal_does_not_end_a_session_and_edit_cancels_old_schedule() {
        let mut s = FastingSnapshot {
            active: Some(FastingSession {
                id: "session1".into(),
                started_at: "2026-10-20T00:00:00Z".into(),
                planned_duration_seconds: Some(3600),
                ..Default::default()
            }),
            settings: FastingSettings {
                quiet_start: "00:00".into(),
                quiet_end: "00:00".into(),
                ..Default::default()
            },
            ..Default::default()
        };
        let start = s.active.as_ref().unwrap().start_ms().unwrap();
        let mut tracker = FastingTracker::default();
        tracker.reconcile(Some(&s), start);
        assert!(tracker.tick(Some(&s), start + 3_600_000).is_some());
        assert!(tracker.tick(Some(&s), start + 3_601_000).is_none());
        assert_eq!(s.active.as_ref().unwrap().elapsed(start + 7_200_000), 7200);
        s.active.as_mut().unwrap().planned_duration_seconds = Some(10800);
        tracker.reconcile(Some(&s), start + 7_200_000);
        assert!(tracker.tick(Some(&s), start + 7_200_000).is_none());
        assert!(tracker.tick(Some(&s), start + 10_800_000).is_some());
        s.active = None;
        tracker.reconcile(Some(&s), start + 10_900_000);
        assert!(tracker.tick(Some(&s), start + 20_000_000).is_none());
    }
}

#[cfg(test)]
mod parity_tests {
    use super::*;
    #[test]
    fn shared_timing_and_catalog_fixtures() {
        let fixtures: serde_json::Value = serde_json::from_str(include_str!(
            "../../../web/src/modules/fasting/data/fixtures.json"
        ))
        .unwrap();
        let catalog: serde_json::Value = serde_json::from_str(include_str!(
            "../../../web/src/modules/fasting/data/catalog.json"
        ))
        .unwrap();
        let checkpoints: Vec<i64> = catalog["timelineIds"]
            .as_array()
            .unwrap()
            .iter()
            .map(|id| {
                catalog["cards"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .find(|card| card["id"] == *id)
                    .unwrap()["deliveryCheckpointMinutes"]
                    .as_i64()
                    .unwrap()
            })
            .filter(|minutes| *minutes > 0)
            .collect();
        assert_eq!(checkpoints, READING_CHECKPOINT_MINUTES);
        for c in fixtures["cases"].as_array().unwrap() {
            let session: FastingSession = serde_json::from_value(c["session"].clone()).unwrap();
            let now = DateTime::parse_from_rfc3339(c["now"].as_str().unwrap())
                .unwrap()
                .timestamp_millis();
            let elapsed = session.elapsed(now);
            assert_eq!(
                elapsed,
                c["expected"]["elapsed"].as_i64().unwrap(),
                "{}",
                c["name"]
            );
            assert_eq!(
                session
                    .planned_duration_seconds
                    .is_some_and(|duration| elapsed >= duration),
                c["expected"]["goalReached"].as_bool().unwrap()
            );
            let guide = catalog["timelineIds"]
                .as_array()
                .unwrap()
                .iter()
                .rev()
                .find(|id| {
                    let card = catalog["cards"]
                        .as_array()
                        .unwrap()
                        .iter()
                        .find(|card| card["id"] == **id)
                        .unwrap();
                    card["deliveryCheckpointMinutes"].as_i64().unwrap() * 60 <= elapsed
                })
                .unwrap();
            assert_eq!(guide, &c["expected"]["guideId"]);
        }
    }
}
