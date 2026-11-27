use crate::{
    model::{Category, Expense},
    schedule::{HeaterSchedule, HeaterStatus},
};
use chrono::DateTime;
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;

#[derive(Clone, Debug, PartialEq)]
pub struct Alert {
    pub title: String,
    pub body: String,
}

#[derive(Default)]
pub struct HeaterTracker {
    previous: Option<HeaterStatus>,
    last_tick: Option<i64>,
}
impl HeaterTracker {
    pub fn reset(&mut self, schedule: Option<&HeaterSchedule>, now: i64) {
        self.previous = schedule.map(|s| s.status(now));
        self.last_tick = Some(now);
    }
    pub fn tick(&mut self, schedule: Option<&HeaterSchedule>, now: i64) -> Option<Alert> {
        let current = schedule.map(|s| s.status(now));
        let alert = match (&self.previous, &current) {
            (Some(previous), Some(current))
                if previous.active && current.active && previous.on != current.on =>
            {
                let resumed = self
                    .last_tick
                    .is_some_and(|last| now < last || now - last > 90_000);
                Some(Alert {
                    title: if resumed {
                        "Халаагуурын хуваарь дахин идэвхжлээ".into()
                    } else if current.on {
                        "Хуваарийн дагуу халаагуур аслаа".into()
                    } else {
                        "Хуваарийн дагуу халаагуур унтарлаа".into()
                    },
                    body: format!(
                        "Хуваарьт төлөв: {}. Халаагуурын бодит төлөвийг хэмждэггүй.",
                        if current.on {
                            "асаалттай"
                        } else {
                            "унтарсан"
                        }
                    ),
                })
            }
            _ => None,
        };
        self.previous = current;
        self.last_tick = Some(now);
        alert
    }
}

const MAX_SEEN_IDS: usize = 10_000;
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ExpenseTracker {
    pub seen: VecDeque<String>,
    pub activated_at: Option<i64>,
}
impl ExpenseTracker {
    pub fn seed(&mut self, expenses: &[Expense], generated_at: i64) {
        // Start silently. Reconnect/restart must not replay historical expenses.
        self.activated_at = Some(generated_at);
        for expense in expenses {
            self.remember(&expense.id);
        }
    }
    fn remember(&mut self, id: &str) -> bool {
        if id.is_empty() || self.seen.iter().any(|s| s == id) {
            return false;
        }
        self.seen.push_back(id.to_owned());
        while self.seen.len() > MAX_SEEN_IDS {
            self.seen.pop_front();
        }
        true
    }
    pub fn accept(
        &mut self,
        expenses: &[Expense],
        currency: &str,
        categories: &[Category],
    ) -> Option<Alert> {
        let mut added = Vec::new();
        for expense in expenses {
            let created = DateTime::parse_from_rfc3339(&expense.created_at)
                .ok()
                .map(|d| d.timestamp_millis());
            if self.remember(&expense.id)
                && expense.amount.is_finite()
                && created
                    .zip(self.activated_at)
                    .is_some_and(|(at, baseline)| at > baseline)
            {
                added.push(expense);
            }
        }
        if added.is_empty() {
            return None;
        }
        let body = if added.len() == 1 {
            let expense = added[0];
            let label = if expense.note.trim().is_empty() {
                categories
                    .iter()
                    .find(|category| category.id == expense.category)
                    .map(|category| &category.label)
                    .unwrap_or(&expense.category)
            } else {
                &expense.note
            };
            let label: String = label
                .chars()
                .filter(|c| !c.is_control())
                .take(100)
                .collect();
            format!(
                "{} {}{}",
                expense.amount,
                currency,
                if label.is_empty() {
                    String::new()
                } else {
                    format!(" · {label}")
                }
            )
        } else {
            format!(
                "{} new entries · Open Life to see the details.",
                added.len()
            )
        };
        Some(Alert {
            title: if added.len() == 1 {
                "Шинэ зарлага".into()
            } else {
                format!("{} шинэ зарлага", added.len())
            },
            body,
        })
    }
}

pub fn document_label(path: &str) -> Option<&'static str> {
    match path {
        "status/data.json" => Some("Халаагуурын хуваарь"),
        "state/planner.json" => Some("Хадгаламж"),
        "subscriptions/data.json" => Some("Төлбөрүүд"),
        "movies/data.json" => Some("Кино"),
        "notes/data.json" => Some("Тэмдэглэл"),
        "korean/data.json" => Some("Солонгос хэлний суралцах"),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn repeating() -> HeaterSchedule {
        HeaterSchedule {
            mode: "repeat".into(),
            starts_at: Some("1970-01-01T00:00:00Z".into()),
            ..Default::default()
        }
    }
    #[test]
    fn notify_once_per_transition_without_startup_toast() {
        let s = repeating();
        let mut t = HeaterTracker::default();
        assert!(t.tick(Some(&s), 1_799_000).is_none());
        assert_eq!(
            t.tick(Some(&s), 1_800_000).unwrap().title,
            "Хуваарийн дагуу халаагуур унтарлаа"
        );
        assert!(t.tick(Some(&s), 1_805_000).is_none());
    }
    #[test]
    fn resume_collapses_missed_changes() {
        let s = repeating();
        let mut t = HeaterTracker::default();
        t.reset(Some(&s), 0);
        assert_eq!(
            t.tick(Some(&s), 6 * 10_800_000 + 1_800_000).unwrap().title,
            "Халаагуурын хуваарь дахин идэвхжлээ"
        );
        assert!(t.tick(Some(&s), 6 * 10_800_000 + 1_805_000).is_none());
    }
    #[test]
    fn edits_pauses_and_disconnect_do_not_fabricate_transitions() {
        let mut s = repeating();
        let mut t = HeaterTracker::default();
        t.reset(Some(&s), 0);
        s.enabled = false;
        t.reset(Some(&s), 1_800_000);
        assert!(t.tick(Some(&s), 1_805_000).is_none());
        t.reset(None, 1_805_000);
        assert!(t.tick(None, 1_810_000).is_none());
    }
    fn expense(id: &str, at: &str) -> Expense {
        Expense {
            id: id.into(),
            created_at: at.into(),
            amount: 1200.0,
            note: "Кофе".into(),
            category: "food".into(),
        }
    }
    #[test]
    fn full_snapshots_and_replayed_events_deduplicate() {
        let old = expense("old", "1970-01-01T00:00:00Z");
        let new = expense("new", "1970-01-01T00:01:00Z");
        let mut t = ExpenseTracker::default();
        t.seed(std::slice::from_ref(&old), 1);
        assert!(t.accept(std::slice::from_ref(&old), "MNT", &[]).is_none());
        assert_eq!(
            t.accept(&[old, new.clone()], "MNT", &[]).unwrap().title,
            "Шинэ зарлага"
        );
        assert!(t.accept(&[new], "MNT", &[]).is_none());
        assert!(t
            .accept(&[expense("late-old", "1970-01-01T00:00:00Z")], "MNT", &[])
            .is_none());
    }
    #[test]
    fn disabled_notifications_still_advance_ids_and_restart_is_silent() {
        let mut t = ExpenseTracker::default();
        t.seed(&[], 0);
        let e = expense("new", "1970-01-01T00:01:00Z");
        let _ignored = t.accept(std::slice::from_ref(&e), "MNT", &[]);
        assert!(t.accept(std::slice::from_ref(&e), "MNT", &[]).is_none());
        t.seed(&[], 120_000);
        assert!(t
            .accept(&[expense("missed", "1970-01-01T00:01:30Z")], "MNT", &[])
            .is_none());
    }

    #[test]
    fn custom_category_labels_describe_expenses_without_notes() {
        let categories = vec![Category {
            id: "category-123".into(),
            label: "Groceries".into(),
        }];
        let mut tracker = ExpenseTracker::default();
        tracker.seed(&[], 0);
        let mut entry = expense("new", "1970-01-01T00:01:00Z");
        entry.category = "category-123".into();
        entry.note.clear();
        let alert = tracker
            .accept(std::slice::from_ref(&entry), "MNT", &categories)
            .unwrap();
        assert_eq!(alert.body, "1200 MNT · Groceries");
        assert!(tracker.accept(&[entry], "MNT", &categories).is_none());
    }
}
