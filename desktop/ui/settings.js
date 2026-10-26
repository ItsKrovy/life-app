const invoke = window.__TAURI__?.core.invoke;
const $ = (id) => document.getElementById(id);
let current;
let initialized = false;
let busy = false;
let shortcutInitialized = false;
let recording = false;
let remoteInitialized = false;

function fillPreferences(preferences) {
  $("server").value = preferences.server;
  for (const key of ["heaterAlerts", "fastingAlerts", "expenseAlerts", "changeAlerts", "startWithWindows"]) $(key).checked = preferences[key];
}

function render(state) {
  current = state;
  const remote = state.remote ?? { enabled: false, name: "", status: "Remote shutdown disabled.", secondsRemaining: null };
  if (!remoteInitialized) { $("remote-name").value = remote.name || "My PC"; remoteInitialized = true; }
  $("remote-status").textContent = remote.secondsRemaining != null ? `Shutdown in ${remote.secondsRemaining} seconds. Cancel to keep this PC on.` : remote.status;
  $("enable-remote").textContent = remote.enabled ? "Save PC name" : "Enable remote shutdown";
  $("disable-remote").hidden = !remote.enabled;
  $("cancel-shutdown").hidden = remote.secondsRemaining == null;
  if (!initialized) { fillPreferences(state.preferences); initialized = true; }
  if (!shortcutInitialized) { $("shortcut").value = state.shortcut?.binding ?? ""; shortcutInitialized = true; }
  $("shortcut-status").textContent = state.shortcut?.error ?? (state.shortcut?.active ? `Active: ${state.shortcut.binding}` : "No active shortcut.");
  $("shortcut-status").classList.toggle("error", !!state.shortcut?.error);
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
    $("enable-remote").disabled = !state.preferences.connected;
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

function stopRecording() {
  recording = false;
  $("record-shortcut").textContent = "Record shortcut";
  $("record-shortcut").setAttribute("aria-pressed", "false");
}

$("record-shortcut").addEventListener("click", () => {
  if (recording) { stopRecording(); $("recording-status").textContent = "Recording canceled."; return; }
  recording = true;
  $("record-shortcut").textContent = "Cancel recording";
  $("record-shortcut").setAttribute("aria-pressed", "true");
  $("recording-status").textContent = "Press your key combination. Click Cancel recording to stop.";
});
document.addEventListener("keydown", (event) => {
  if (!recording) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (event.repeat || event.isComposing || ["Control", "Alt", "Shift", "Meta", "AltGraph", "Fn", "FnLock"].includes(event.key)) return;
  const key = event.code && event.code !== "Unidentified" ? event.code : event.key;
  if (!key || key === "Unidentified") { $("recording-status").textContent = "This key could not be read. Type the combination instead."; return; }
  const modifiers = [event.ctrlKey && "Ctrl", event.altKey && "Alt", event.shiftKey && "Shift", event.metaKey && "Super"].filter(Boolean);
  $("shortcut").value = [...modifiers, key].join("+");
  stopRecording();
  $("recording-status").textContent = "Shortcut recorded. Choose Save shortcut to activate it.";
}, true);
window.addEventListener("blur", () => { if (recording) { stopRecording(); $("recording-status").textContent = "Recording canceled when the window lost focus."; } });
$("shortcut-form").addEventListener("submit", (event) => {
  event.preventDefault();
  stopRecording();
  action(async () => {
    await invoke("save_shortcut", { binding: $("shortcut").value });
    shortcutInitialized = false;
    $("recording-status").textContent = "";
  }, "Desktop shortcut saved.");
});
$("clear-shortcut").addEventListener("click", () => {
  stopRecording();
  action(async () => {
    await invoke("save_shortcut", { binding: "" });
    shortcutInitialized = false;
    $("recording-status").textContent = "";
  }, "Desktop shortcut disabled.");
});

$("settings-form").addEventListener("submit", (event) => {
  event.preventDefault();
  action(async () => {
    const preferences = { server: $("server").value, connected: true };
    for (const key of ["heaterAlerts", "fastingAlerts", "expenseAlerts", "changeAlerts", "startWithWindows"]) preferences[key] = $(key).checked;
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
$("remote-form").addEventListener("submit", (event) => {
  event.preventDefault();
  action(async () => { await invoke("save_remote_settings", { enabled: true, name: $("remote-name").value }); remoteInitialized = false; }, "Remote shutdown enabled. Open Settings on your phone and refresh PCs.");
});
$("disable-remote").addEventListener("click", () => action(() => invoke("save_remote_settings", { enabled: false, name: $("remote-name").value || "My PC" }), "Remote shutdown disabled on this PC."));
$("cancel-shutdown").addEventListener("click", () => action(() => invoke("cancel_remote_shutdown"), "Shutdown canceled on this PC."));

if (invoke) {
  refreshState().catch(() => { $("message").textContent = "Could not load desktop settings. Restart Life and try again."; });
  setInterval(() => { if (!busy) refreshState().catch(() => {}); }, 1000);
} else { $("message").textContent = "This settings page is available inside Life for Windows."; }
