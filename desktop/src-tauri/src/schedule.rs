use chrono::{DateTime, FixedOffset, Timelike};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct HeaterSchedule {
    pub mode: String,
    pub periods: Vec<Period>,
    pub updated_at: String,
    pub enabled: bool,
    pub starts_at: Option<String>,
    pub interval_minutes: i64,
    pub on_minutes: i64,
}
impl Default for HeaterSchedule {
    fn default() -> Self {
        Self {
            mode: "daily".into(),
            periods: vec![],
            updated_at: String::new(),
            enabled: true,
            starts_at: None,
            interval_minutes: 180,
            on_minutes: 30,
        }
    }
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Period {
    pub start: String,
    pub end: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HeaterStatus {
    pub on: bool,
    pub next_at: Option<i64>,
    pub label: String,
    pub active: bool,
}

fn minute_of(time: &str) -> Option<u32> {
    let b = time.as_bytes();
    if b.len() != 5 || b[2] != b':' || ![b[0], b[1], b[3], b[4]].iter().all(u8::is_ascii_digit) {
        return None;
    }
    let (h, m) = (
        time[..2].parse::<u32>().ok()?,
        time[3..].parse::<u32>().ok()?,
    );
    (h < 24 && m < 60).then_some(h * 60 + m)
}
impl HeaterSchedule {
    pub fn status(&self, now: i64) -> HeaterStatus {
        let inactive = |label: &str| HeaterStatus {
            on: false,
            next_at: None,
            label: label.into(),
            active: false,
        };
        if !self.enabled {
            return inactive("Heater schedule paused");
        }
        let (on, next_at) = if self.mode == "daily" {
            let periods: Vec<_> = self
                .periods
                .iter()
                .filter_map(|p| {
                    let (s, e) = (minute_of(&p.start)?, minute_of(&p.end)?);
                    (s != e).then_some((s, e))
                })
                .collect();
            if periods.is_empty() {
                return inactive("Set heater time ranges in Life");
            }
            let Some(utc) = DateTime::from_timestamp_millis(now) else {
                return inactive("Heater schedule unavailable");
            };
            // Matches the web's Asia/Ulaanbaatar schedule (UTC+8, no DST).
            let local = utc.with_timezone(&FixedOffset::east_opt(8 * 3600).unwrap());
            let current = local.hour() * 60 + local.minute();
            let is_on = |at: u32| {
                periods.iter().any(|&(s, e)| {
                    if s < e {
                        at >= s && at < e
                    } else {
                        at >= s || at < e
                    }
                })
            };
            let on = is_on(current);
            let next = (1..=1440)
                .find(|m| is_on((current + m) % 1440) != on)
                .map(|m| now.div_euclid(60_000) * 60_000 + i64::from(m) * 60_000);
            (on, next)
        } else if self.mode == "repeat" {
            if !(2..=10080).contains(&self.interval_minutes)
                || !(1..self.interval_minutes).contains(&self.on_minutes)
            {
                return inactive("Heater schedule unavailable");
            }
            let Some(start) = self
                .starts_at
                .as_deref()
                .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
                .map(|d| d.timestamp_millis())
            else {
                return inactive("Set heater start time in Life");
            };
            let interval = self.interval_minutes * 60_000;
            let duration = self.on_minutes * 60_000;
            let elapsed = now - start;
            if elapsed < 0 {
                (false, Some(start))
            } else {
                let phase = elapsed % interval;
                let on = phase < duration;
                (
                    on,
                    Some(
                        now + if on {
                            duration - phase
                        } else {
                            interval - phase
                        },
                    ),
                )
            }
        } else {
            return inactive("Heater schedule unavailable");
        };
        HeaterStatus {
            on,
            next_at,
            active: true,
            label: if on {
                "Heater scheduled ON".into()
            } else {
                next_at
                    .map(|at| {
                        format!(
                            "Heater scheduled OFF · ON in {} min",
                            (at - now + 59_999) / 60_000
                        )
                    })
                    .unwrap_or_else(|| "Heater scheduled OFF".into())
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn at(s: &str) -> i64 {
        DateTime::parse_from_rfc3339(s).unwrap().timestamp_millis()
    }
    #[test]
    fn repeating_edges_and_future_start() {
        let s = HeaterSchedule {
            mode: "repeat".into(),
            starts_at: Some("2026-10-12T00:00:00Z".into()),
            ..Default::default()
        };
        let start = at(s.starts_at.as_ref().unwrap());
        assert!(!s.status(start - 1).on);
        assert_eq!(s.status(start - 1).next_at, Some(start));
        assert!(s.status(start).on);
        assert!(s.status(start + 1_800_000 - 1).on);
        assert!(!s.status(start + 1_800_000).on);
        assert_eq!(
            s.status(start + 1_800_000).next_at,
            Some(start + 10_800_000)
        );
        assert!(s.status(start + 10_800_000).on);
    }
    #[test]
    fn daily_overnight_overlap_and_device_timezone() {
        let s = HeaterSchedule {
            periods: vec![
                Period {
                    start: "23:30".into(),
                    end: "00:30".into(),
                },
                Period {
                    start: "00:15".into(),
                    end: "00:45".into(),
                },
            ],
            ..Default::default()
        };
        assert!(s.status(at("2026-10-11T16:30:00Z")).on);
        assert_eq!(
            s.status(at("2026-10-11T16:30:27Z")).next_at,
            Some(at("2026-10-11T16:45:00Z"))
        );
        assert!(!s.status(at("2026-10-11T16:45:00Z")).on);
    }
    #[test]
    fn full_day_and_invalid_schedules() {
        let mut s = HeaterSchedule {
            periods: vec![
                Period {
                    start: "00:00".into(),
                    end: "12:00".into(),
                },
                Period {
                    start: "12:00".into(),
                    end: "00:00".into(),
                },
            ],
            ..Default::default()
        };
        assert_eq!(s.status(at("2026-10-12T00:00:00Z")).next_at, None);
        s.enabled = false;
        assert!(!s.status(0).active);
        s.enabled = true;
        s.mode = "repeat".into();
        s.interval_minutes = 0;
        assert!(!s.status(0).active);
        assert_eq!(minute_of("24:00"), None);
        assert_eq!(minute_of("é:00"), None);
    }
}
