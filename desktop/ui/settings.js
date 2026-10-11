const invoke = window.__TAURI__?.core.invoke;
const $ = (id) => document.getElementById(id);
let current;
let initialized = false;
let busy = false;

function fillPreferences(preferences) {
  $("server").value = preferences.server;
  for (const key of ["heaterAlerts", "expenseAlerts", "changeAlerts", "startWithWindows"]) $(key).checked = preferences[key];
}

function render(state) {
  current = state;
  if (!initialized) { fillPreferences(state.preferences); initialized = true; }
  $("connection-badge").textContent = state.preferences.connected ? "Connected" : "Not connected";
  $("heater-status").textContent = state.heater?.label ?? "Connect to load your heater schedule";
  $("heater-next").textContent = state.heater?.nextAt ? `${state.heater.on ? "Scheduled OFF" : "Scheduled ON"} at ${new Date(state.heater.nextAt).toLocaleString(undefined, { timeZone: "Asia/Ulaanbaatar" })} · Ulaanbaatar` : "";
  $("sync-status").textContent = state.syncStatus;
  $("realtime-status").textContent = state.realtimeStatus;
  $("last-sync").textContent = state.lastSync ? new Date(state.lastSync).toLocaleString() : "Not refreshed yet";
  $("notification-error").hidden = !state.notificationError;
  $("notification-error").textContent = state.notificationError ?? "";
  $("save").textContent = state.preferences.connected ? "Save & refresh" : "Connect notifications";
  $("disconnect").hidden = !state.preferences.connected;
  $("secret-label").textContent = state.preferences.connected ? "Mobile secret (leave blank to keep saved secret)" : "Mobile secret";
  $("secret").placeholder = state.preferences.connected ? "Saved securely · blank keeps the current secret" : "Paste your MOBILE_SECRET";
  $("version").textContent = `v${state.version}`;
  $("update-status").textContent = state.updates.status;
  $("save-token").textContent = state.updates.hasToken ? "Replace update token" : "Connect updates";
  $("forget-token").hidden = !state.updates.hasToken;
  $("install-update").hidden = !state.updates.availableVersion;
  $("install-update").textContent = state.updates.availableVersion ? `Install ${state.updates.availableVersion} & restart` : "Install update & restart";
  if (!busy) {
    $("check-updates").disabled = !state.updates.hasToken;
    $("refresh").disabled = !state.preferences.connected;
  }
}

async function refreshState() { if (invoke) render(await invoke("get_state")); }

async function action(callback, success) {
  if (busy || !invoke) return;
  busy = true;
  document.querySelectorAll("button").forEach((button) => { button.disabled = true; });
  $("message").classList.remove("error");
  $("message").textContent = "Working…";
  try { await callback(); $("message").textContent = success; }
  catch (error) { $("message").textContent = String(error); $("message").classList.add("error"); }
  finally {
    busy = false;
    document.querySelectorAll("button").forEach((button) => { button.disabled = false; });
    await refreshState().catch(() => {});
  }
}

$("settings-form").addEventListener("submit", (event) => {
  event.preventDefault();
  action(async () => {
    const preferences = { server: $("server").value, connected: true };
    for (const key of ["heaterAlerts", "expenseAlerts", "changeAlerts", "startWithWindows"]) preferences[key] = $(key).checked;
    await invoke("save_settings", { preferences, secret: $("secret").value });
    $("secret").value = "";
    initialized = false;
  }, "Notifications connected. Life will keep listening in the tray.");
});
$("disconnect").addEventListener("click", () => action(async () => { await invoke("disconnect"); $("secret").value = ""; }, "Notifications disconnected and cached heater schedule removed."));
$("open-life").addEventListener("click", () => action(() => invoke("open_life"), "Life is open."));
$("refresh").addEventListener("click", () => action(() => invoke("refresh"), "Refresh requested."));
$("test-notification").addEventListener("click", () => action(() => invoke("test_notification"), "Test sent. If no banner appears, check Windows notification settings."));
$("token-form").addEventListener("submit", (event) => {
  event.preventDefault();
  action(async () => { await invoke("save_update_token", { token: $("update-token").value }); $("update-token").value = ""; }, "Private desktop updates connected.");
});
$("forget-token").addEventListener("click", () => action(async () => { await invoke("forget_update_token"); $("update-token").value = ""; }, "Update token removed."));
$("check-updates").addEventListener("click", () => action(() => invoke("check_updates"), "Update check finished."));
$("install-update").addEventListener("click", () => action(() => invoke("install_update"), "Installing update…"));

if (invoke) {
  refreshState().catch(() => { $("message").textContent = "Could not load desktop settings. Restart Life and try again."; });
  setInterval(() => { if (!busy) refreshState().catch(() => {}); }, 5000);
} else { $("message").textContent = "This settings page is available inside Life for Windows."; }
