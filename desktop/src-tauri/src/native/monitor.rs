use super::{security, storage, Cache, Inner, Shared, WorkerConfig};
use crate::{
    alerts::{document_label, Alert},
    model::{Expense, Snapshot},
};
use chrono::{DateTime, Utc};
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, VecDeque},
    path::Path,
    sync::Arc,
    time::Duration,
};
use tokio::{
    sync::{mpsc, watch},
    time::{Instant, MissedTickBehavior},
};
use tokio_tungstenite::{connect_async, tungstenite::Message};

pub async fn fetch_snapshot(config: &WorkerConfig) -> Result<Snapshot, String> {
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|_| "Холбоог эхлүүлж чадаагүй.")?;
    let path = if security::encrypted_only() {
        "/api/security-v2/vault-state"
    } else {
        "/api/kotlin"
    };
    let pending = client
        .get(format!("{}{path}", config.preferences.server))
        .header("x-timezone", "Asia/Ulaanbaatar");
    let response = security::authorize(config, pending)
        .await?
        .send()
        .await
        .map_err(|error| {
            if security::enabled() {
                security::hub_connection_error(&error)
            } else {
                "Серверт холбогдож чадсангүй. Хадгалсан халаагуурын хуваарь ажиллаж байна.".into()
            }
        })?;
    match response.status().as_u16() {
        200 => (),
        401 | 403 => {
            security::lock_vault();
            return Err("Холбох эрхгүй байна. Тохиргооноос дахин холбогдоно уу.".into());
        }
        503 => return Err("Гар утас, компьютерын синкийг сервер дээр тохируулаагүй байна.".into()),
        300..=399 => {
            return Err(
                "Сервер хүсэлтийг дахин чиглүүллээ. Серверийн эцсийн HTTPS хаягийг оруулна уу."
                    .into(),
            )
        }
        _ => return Err("Life-ийн өгөгдлийг ачаалж чадсангүй. Дараа дахин оролдоно уу.".into()),
    }
    if security::encrypted_only() {
        let mut response = response;
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|_| crate::shadow::INVALID)? {
            if bytes.len() + chunk.len() > 4096 {
                return Err(crate::shadow::INVALID.into());
            }
            bytes.extend_from_slice(&chunk);
        }
        return crate::model::vault_snapshot(&bytes, Utc::now().to_rfc3339());
    }
    // Keep secrets out of error strings and limit unexpected responses.
    if response
        .content_length()
        .is_some_and(|n| n > 20 * 1024 * 1024)
    {
        return Err("Серверийн зураг хэт том байна.".into());
    }
    let snapshot: Snapshot = response
        .json()
        .await
        .map_err(|_| "Сервер хүчин төгөлдөр бус Life зургийг буцаасан.")?;
    if snapshot.version != 1 || DateTime::parse_from_rfc3339(&snapshot.generated_at).is_err() {
        return Err("Сервер дэмжигдэхгүй Life snapshot буцаасан.".into());
    }
    Ok(snapshot)
}

pub fn apply_snapshot(inner: &mut Inner, snapshot: Snapshot, directory: &Path) -> Option<Alert> {
    if security::encrypted_only() {
        inner.realtime = snapshot.realtime;
        inner.last_sync = Some(Utc::now().timestamp_millis());
        inner.sync_status = "Холбогдсон".into();
        return None;
    }
    let generated = DateTime::parse_from_rfc3339(&snapshot.generated_at)
        .ok()?
        .timestamp_millis();
    if inner
        .cache
        .generated_at
        .is_some_and(|previous| generated < previous)
    {
        return None;
    }
    let alert = if inner.seeded {
        inner.cache.expenses.accept(
            &snapshot.spend.expenses,
            &snapshot.currency,
            &snapshot.spend.categories,
        )
    } else {
        inner
            .cache
            .expenses
            .seed(&snapshot.spend.expenses, generated);
        inner.seeded = true;
        None
    };
    if inner.cache.heater != snapshot.heater {
        inner
            .heater_tracker
            .reset(snapshot.heater.as_ref(), Utc::now().timestamp_millis());
    }
    let fasting_time = snapshot
        .fasting
        .as_ref()
        .and_then(|s| DateTime::parse_from_rfc3339(&s.server_time).ok())
        .map(|d| d.timestamp_millis())
        .unwrap_or(generated);
    inner.fasting_anchor = Some((fasting_time, std::time::Instant::now()));
    inner
        .cache
        .fasting_tracker
        .reconcile(snapshot.fasting.as_ref(), fasting_time);
    inner.cache.fasting = snapshot.fasting;
    inner.cache.heater = snapshot.heater;
    inner.cache.generated_at = Some(generated);
    inner.realtime = snapshot.realtime;
    inner.last_sync = Some(Utc::now().timestamp_millis());
    inner.sync_status = "Холбогдсон".into();
    if storage::write(&directory.join("cache.json"), &inner.cache).is_err() {
        inner.sync_status =
            "Холбогдсон · офлайн халаагчийн кешийг хадгалах боломжгүй болсон".into();
    }
    alert
}

async fn synchronize(app: &tauri::AppHandle, shared: &Shared, config: &WorkerConfig) {
    if !config.authorized_configuration() {
        return;
    }
    {
        let mut inner = shared.inner.lock().unwrap();
        if inner.generation != config.generation {
            return;
        }
        inner.sync_status = "Шинэчилж байна…".into();
    }
    match fetch_snapshot(config).await {
        Ok(snapshot) => {
            let alert = {
                let mut inner = shared.inner.lock().unwrap();
                if inner.generation != config.generation {
                    return;
                }
                apply_snapshot(&mut inner, snapshot, &shared.directory)
            };
            if config.preferences.expense_alerts {
                if let Some(alert) = alert {
                    super::notify(app, shared, alert);
                }
            }
        }
        Err(message) => {
            {
                let mut inner = shared.inner.lock().unwrap();
                if inner.generation != config.generation {
                    return;
                }
                inner.sync_status = message;
                if security::enabled() {
                    inner.cache = Cache::default();
                    inner.realtime = Default::default();
                    inner.heater_tracker = Default::default();
                    inner.fasting_anchor = None;
                    inner.last_sync = None;
                }
            }
            if security::enabled() {
                super::remote::suspend(shared);
                return;
            }
        }
    }
    if !security::encrypted_only() && shared.inner.lock().unwrap().generation == config.generation {
        super::remote::synchronize(app, shared, config).await;
    }
}

enum SocketEvent {
    Status(&'static str),
    Payload(Value),
}

const SUBSCRIBED_STATUS: &str = "Шууд";

async fn authorize_socket(
    config: &WorkerConfig,
    socket_id: &str,
    channel: Option<&str>,
) -> Option<Value> {
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(12))
        .build()
        .ok()?;
    let mut body = json!({ "socket_id": socket_id });
    if let Some(channel) = channel {
        body["channel_name"] = json!(channel);
    }
    let pending = client
        .post(format!(
            "{}/api/realtime/authorize",
            config.preferences.server
        ))
        .json(&body);
    let request = security::authorize(config, pending).await.ok()?;
    let response = request.send().await.ok()?;
    if !response.status().is_success() {
        if matches!(response.status().as_u16(), 401 | 403) {
            security::lock_vault();
        }
        return None;
    }
    let data = response.json::<Value>().await.ok()?;
    let auth = data["auth"]
        .as_str()
        .filter(|value| !value.is_empty() && value.len() <= 160)?;
    match channel {
        Some(channel) => Some(json!({ "channel": channel, "auth": auth })),
        None => {
            let user = data["user_data"]
                .as_str()
                .filter(|value| !value.is_empty() && value.len() <= 128)?;
            Some(json!({ "auth": auth, "user_data": user }))
        }
    }
}

async fn socket_loop(
    url: String,
    channel: String,
    config: WorkerConfig,
    sender: mpsc::Sender<SocketEvent>,
) {
    let mut delay = 1;
    loop {
        let _ = sender.send(SocketEvent::Status("Холбогдож байна…")).await;
        let connected = tokio::time::timeout(Duration::from_secs(20), connect_async(&url)).await;
        if let Ok(Ok((mut socket, _))) = connected {
            let mut subscribed = false;
            let mut signing_socket = None;
            let mut event_channel = channel.clone();
            let mut keepalive = tokio::time::interval(Duration::from_secs(30));
            keepalive.set_missed_tick_behavior(MissedTickBehavior::Skip);
            let mut last_message = Instant::now();
            loop {
                tokio::select! {
                    _ = sender.closed() => return,
                    _ = keepalive.tick() => {
                        if last_message.elapsed() > Duration::from_secs(90) { break; }
                        if socket.send(Message::Text(json!({"event":"pusher:ping","data":{}}).to_string().into())).await.is_err() { break; }
                    }
                    message = socket.next() => {
                        let Some(Ok(message)) = message else { break; };
                        last_message = Instant::now();
                        match message {
                            Message::Text(text) => {
                                if text.len() > 64 * 1024 { continue; }
                                let Ok(payload) = serde_json::from_str::<Value>(&text) else { continue; };
                                match payload["event"].as_str().unwrap_or_default() {
                                    "pusher:connection_established" => {
                                        let (event, data) = if channel == "presence-life-documents" {
                                            let Some(id) = event_data(&payload).and_then(|data| data["socket_id"].as_str().map(str::to_owned)) else { break; };
                                            let Some(data) = authorize_socket(&config, &id, None).await else { break; };
                                            let Some(user) = data["user_data"].as_str().and_then(|raw| serde_json::from_str::<Value>(raw).ok()) else { break; };
                                            let Some(principal) = user["id"].as_str().filter(|value| value.len() == 36 && value.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-')) else { break; };
                                            event_channel = format!("{channel}-{principal}");
                                            signing_socket = Some(id);
                                            ("pusher:signin", data)
                                        } else { ("pusher:subscribe", json!({ "channel": channel })) };
                                        if socket.send(Message::Text(json!({"event":event,"data":data}).to_string().into())).await.is_err() { break; }
                                    }
                                    "pusher:signin_success" => {
                                        let Some(id) = signing_socket.take() else { continue; };
                                        let Some(data) = authorize_socket(&config, &id, Some(&event_channel)).await else { break; };
                                        if socket.send(Message::Text(json!({"event":"pusher:subscribe","data":data}).to_string().into())).await.is_err() { break; }
                                    }
                                    "pusher_internal:subscription_succeeded" if payload["channel"] == event_channel => {
                                        subscribed = true;
                                        delay = 1;
                                        if sender.send(SocketEvent::Status(SUBSCRIBED_STATUS)).await.is_err() { return; }
                                    }
                                    "pusher:ping" => {
                                        if socket.send(Message::Text(json!({"event":"pusher:pong","data":{}}).to_string().into())).await.is_err() { break; }
                                    }
                                    "pusher:error" => break,
                                    _ if subscribed && payload["channel"] == event_channel => {
                                        let delivery = sender.send(SocketEvent::Payload(payload)).await;
                                        if delivery.is_err() { return; }
                                    }
                                    _ => (),
                                }
                            }
                            Message::Ping(bytes) => if socket.send(Message::Pong(bytes)).await.is_err() { break; },
                            Message::Close(_) => break,
                            _ => (),
                        }
                    }
                }
            }
        }
        if sender
            .send(SocketEvent::Status(
                "Дахин холбох · хадгалагдсан өгөгдлийг ашиглах боломжтой",
            ))
            .await
            .is_err()
        {
            return;
        }
        tokio::select! { _ = sender.closed() => return, _ = tokio::time::sleep(Duration::from_secs(delay)) => () }
        delay = (delay * 2).min(60);
    }
}

fn event_data(payload: &Value) -> Option<Value> {
    match &payload["data"] {
        Value::String(text) => serde_json::from_str(text).ok(),
        value => Some(value.clone()),
    }
}

async fn session(app: &tauri::AppHandle, shared: &Shared, config: &WorkerConfig) {
    synchronize(app, shared, config).await;
    let (sender, mut receiver) = mpsc::channel(32);
    let mut socket_task: Option<tokio::task::JoinHandle<()>> = None;
    let mut socket_target = None;
    let mut interval = tokio::time::interval(Duration::from_secs(1));
    interval.set_missed_tick_behavior(MissedTickBehavior::Skip);
    let mut previous_tick = Utc::now().timestamp_millis();
    let mut seen_operations = VecDeque::new();
    let mut last_change_alert = HashMap::<String, i64>::new();
    let mut document_refresh_at = None;
    let mut remote_refresh_at = None;
    let mut shadow_refresh_at = None;
    let mut last_document_sync = 0;
    let mut fasting_reconciled = shared.inner.lock().unwrap().sync_status == "Connected";
    // RAII abort ensures configuration changes cannot leave old authenticated sockets running.
    struct AbortOnDrop(Option<tokio::task::AbortHandle>);
    impl Drop for AbortOnDrop {
        fn drop(&mut self) {
            if let Some(handle) = &self.0 {
                handle.abort();
            }
        }
    }
    let mut abort = AbortOnDrop(None);
    loop {
        if shared.inner.lock().unwrap().generation != config.generation {
            return;
        }
        let wanted = {
            let inner = shared.inner.lock().unwrap();
            inner
                .realtime
                .socket_url()
                .map(|url| (url, inner.realtime.channel.clone()))
        };
        if wanted != socket_target {
            if let Some(task) = socket_task.take() {
                task.abort();
            }
            if let Some((url, channel)) = &wanted {
                let task = tokio::spawn(socket_loop(
                    url.clone(),
                    channel.clone(),
                    config.clone(),
                    sender.clone(),
                ));
                abort.0 = Some(task.abort_handle());
                socket_task = Some(task);
            } else {
                shared.inner.lock().unwrap().realtime_status =
                    "Байнгын үйл явдлууд байхгүй · синхронжуулахад шинэчлэх".into();
            }
            socket_target = wanted;
        }
        tokio::select! {
            _ = shared.refresh.notified() => { synchronize(app, shared, config).await; fasting_reconciled = shared.inner.lock().unwrap().sync_status == "Connected"; },
            _ = interval.tick() => {
                let has_snapshot = shared.inner.lock().unwrap().last_sync.is_some();
                if has_snapshot && security::access_expired().await {
                    synchronize(app, shared, config).await;
                }
                let now = Utc::now().timestamp_millis();
                let resumed = now < previous_tick || now - previous_tick > 90_000;
                previous_tick = now;
                if shadow_refresh_at.is_some_and(|at| now >= at) || resumed {
                    shadow_refresh_at = None;
                    if security::vault_unlocked() {
                        let _ = security::verify_shadow(&shared.directory, true).await;
                    }
                }
                let document_due = document_refresh_at.is_some_and(|at| now >= at);
                if remote_refresh_at.is_some_and(|at| now >= at) {
                    remote_refresh_at = None;
                    super::remote::synchronize(app, shared, config).await;
                }
                if resumed || document_due {
                    document_refresh_at = None;
                    synchronize(app, shared, config).await;
                    if document_due { last_document_sync = now; }
                    fasting_reconciled = shared.inner.lock().unwrap().sync_status == "Connected";
                }
                if fasting_reconciled && config.preferences.fasting_alerts {
                    let alert = {
                        let mut inner = shared.inner.lock().unwrap();
                        let snapshot = inner.cache.fasting.clone();
                        let before = inner.cache.fasting_tracker.delivered.len();
                        let anchored = inner.fasting_anchor.map(|(at, clock)| at + clock.elapsed().as_millis() as i64).unwrap_or(now);
                        let alert = inner.cache.fasting_tracker.tick(snapshot.as_ref(), anchored);
                        if inner.cache.fasting_tracker.delivered.len() != before { let _ = storage::write(&shared.directory.join("cache.json"), &inner.cache); }
                        alert
                    };
                    if let Some(alert) = alert { super::notify(app, shared, alert); }
                }
            }
            Some(event) = receiver.recv() => {
                if shared.inner.lock().unwrap().generation != config.generation { return; }
                match event {
                SocketEvent::Status(status) => {
                    shared.inner.lock().unwrap().realtime_status = status.into();
                    fasting_reconciled = false;
                    // Re-subscribe catch-up replaces periodic storage polling.
                    if status == SUBSCRIBED_STATUS && security::vault_unlocked() {
                        shadow_refresh_at = Some(Utc::now().timestamp_millis() + 300);
                    }
                    if status == SUBSCRIBED_STATUS && document_refresh_at.is_none() {
                        document_refresh_at = Some(Utc::now().timestamp_millis() + 300);
                    }
                },
                SocketEvent::Payload(payload) => {
                    let Some((_, channel)) = &socket_target else { continue; };
                    if payload["channel"] != *channel { continue; }
                    let Some(data) = event_data(&payload) else { continue; };
                    if security::encrypted_only() &&
                        (payload["event"] != "document-changed" || data["pathname"] != "vault/shadow.json") { continue; }
                    match payload["event"].as_str().unwrap_or_default() {
                        "expense-added" => {
                            let Ok(expenses) = serde_json::from_value::<Vec<Expense>>(data["addedExpenses"].clone()) else { continue; };
                            let categories = serde_json::from_value::<Vec<crate::model::Category>>(data["spend"]["categories"].clone()).unwrap_or_default();
                            let alert = {
                                let mut inner = shared.inner.lock().unwrap();
                                let alert = inner.cache.expenses.accept(&expenses, data["currency"].as_str().unwrap_or("MNT"), &categories);
                                let _ = storage::write(&shared.directory.join("cache.json"), &inner.cache);
                                alert
                            };
                            if config.preferences.expense_alerts { if let Some(alert) = alert { super::notify(app, shared, alert); } }
                        }
                        "document-changed" => {
                            let (Some(path), Some(operation)) = (data["pathname"].as_str(), data["operationId"].as_str()) else { continue; };
                            if path == "vault/shadow.json" {
                                if security::vault_unlocked() && !operation.is_empty() && operation.len() <= 100
                                    && !seen_operations.iter().any(|id| id == operation) {
                                    seen_operations.push_back(operation.to_owned());
                                    while seen_operations.len() > 1000 { seen_operations.pop_front(); }
                                    shadow_refresh_at.get_or_insert(Utc::now().timestamp_millis() + 300);
                                }
                                continue;
                            }
                            if path == "desktop/data.json" {
                                if !operation.is_empty() && operation.len() <= 256 && !seen_operations.iter().any(|id| id == operation) {
                                    seen_operations.push_back(operation.to_owned());
                                    while seen_operations.len() > 1000 { seen_operations.pop_front(); }
                                    if remote_refresh_at.is_none() { remote_refresh_at = Some(Utc::now().timestamp_millis() + 300); }
                                }
                                continue;
                            }
                            let label = document_label(path);
                            let snapshot_changed = matches!(path, "spend/data.json" | "state/planner.json" |
                                "spend/logs.json" | "subscriptions/data.json" | "status/data.json" | "fasting/data.json");
                            if !snapshot_changed && label.is_none() { continue; }
                            if operation.is_empty() || operation.len() > 256 || seen_operations.iter().any(|id| id == operation) { continue; }
                            seen_operations.push_back(operation.to_owned());
                            while seen_operations.len() > 1000 { seen_operations.pop_front(); }
                            let now = Utc::now().timestamp_millis();
                            if path == "fasting/data.json" { fasting_reconciled = false; }
                            if snapshot_changed && document_refresh_at.is_none() {
                                document_refresh_at = Some((now + 300).max(last_document_sync + 2000));
                            }
                            if let Some(label) = label {
                                if config.preferences.change_alerts && last_change_alert.get(path).is_none_or(|last| now - last > 60_000) {
                                    last_change_alert.insert(path.to_owned(), now);
                                    super::notify(app, shared, Alert { title: format!("{label} updated"), body: "Life-аас хадгалагдсан өөрчлөлт ирсэн. Үүнийг харахын тулд програмыг нээ.".into() });
                                }
                            }
                        }
                        _ => (),
                    }
                }
                }
            }
        }
    }
}

pub async fn run(
    app: tauri::AppHandle,
    shared: Arc<Shared>,
    mut config_rx: watch::Receiver<WorkerConfig>,
) {
    // Heater timing lives independently of HTTP and the webview.
    let timer_app = app.clone();
    let timer_shared = shared.clone();
    tokio::spawn(async move {
        let mut timer = tokio::time::interval(Duration::from_secs(1));
        timer.set_missed_tick_behavior(MissedTickBehavior::Skip);
        loop {
            timer.tick().await;
            let (alert, enabled, tooltip) = {
                let mut inner = timer_shared.inner.lock().unwrap();
                let schedule = inner.cache.heater.clone();
                let now = Utc::now().timestamp_millis();
                let alert = inner.heater_tracker.tick(schedule.as_ref(), now);
                let tooltip = schedule
                    .map(|s| format!("Life · {}", s.status(now).label))
                    .unwrap_or_else(|| {
                        "Life · Ажлын байрны тохиргоо дахь мэдэгдлийг холбоно".into()
                    });
                (
                    alert,
                    inner.preferences.heater_alerts && inner.preferences.connected,
                    tooltip,
                )
            };
            if let Some(tray) = timer_app.tray_by_id("life") {
                let _ = tray.set_tooltip(Some(tooltip));
            }
            if enabled {
                if let Some(alert) = alert {
                    super::notify(&timer_app, &timer_shared, alert);
                }
            }
        }
    });
    loop {
        let config = config_rx.borrow_and_update().clone();
        if config.authorized_configuration() {
            tokio::select! { _ = session(&app, &shared, &config) => (), changed = config_rx.changed() => if changed.is_err() { return; } }
        } else if config_rx.changed().await.is_err() {
            return;
        }
    }
}
