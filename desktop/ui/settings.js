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
  $("remote-card").hidden = !!state.encryptedOnly;
  const remote = state.remote ?? { enabled: false, name: "", status: "Алсын хаалтыг зогсоосон.", secondsRemaining: null };
  if (!remoteInitialized) { $("remote-name").value = remote.name || "Миний PC"; remoteInitialized = true; }
  $("remote-status").textContent = remote.secondsRemaining != null ? `${remote.secondsRemaining} секундын дотор зогсоох. Энэ PC-г унтраахаар цуцал.` : remote.status;
  $("enable-remote").textContent = remote.enabled ? "PC нэрийг хадгалах" : "Алсын хаалтыг идэвхжүүлнэ";
  $("disable-remote").hidden = !remote.enabled;
  $("cancel-shutdown").hidden = remote.secondsRemaining == null;
  if (!initialized) { fillPreferences(state.preferences); initialized = true; }
  if (!shortcutInitialized) { $("shortcut").value = state.shortcut?.binding ?? ""; shortcutInitialized = true; }
  $("shortcut-status").textContent = state.shortcut?.error ?? (state.shortcut?.active ? `Идэвхтэй: ${state.shortcut.binding}` : "Товчны хослол тохируулаагүй.");
  $("shortcut-status").classList.toggle("error", !!state.shortcut?.error);
  $("connection-badge").textContent = state.preferences.connected ? "Холбогдсон" : "Холбогдоогүй";
  $("heater-status").textContent = state.heater?.label ?? "Дулааны хуваарийг ачахад холбоно уу";
  $("heater-next").textContent = state.heater?.nextAt ? `${new Date(state.heater.nextAt).toLocaleString("mn-MN", { timeZone: "Asia/Ulaanbaatar" })} дээр ${state.heater.on ? "Scheduled OFF" : "Scheduled ON"} · Улаанбаатар` : "";
  $("sync-status").textContent = state.syncStatus;
  $("realtime-status").textContent = state.realtimeStatus;
  $("last-sync").textContent = state.lastSync ? new Date(state.lastSync).toLocaleString("mn-MN") : "Одоог хүртэл шинэчилсэнгүй";
  $("notification-error").hidden = !state.notificationError;
  $("notification-error").textContent = state.notificationError ?? "";
  $("save").textContent = state.preferences.connected ? "Хадгалж шинэчлэх" : "Мэдээлэл холбох";
  $("disconnect").hidden = !state.preferences.connected;
  $("legacy-credential").hidden = !!state.securityV2;
  $("security-credential").hidden = !state.securityV2;
  $("server").readOnly = !!state.securityV2;
  const vaultAvailable = state.securityV2 && state.preferences.connected && typeof state.vaultUnlocked === "boolean";
  $("vault").hidden = !vaultAvailable;
  $("vault-hint").textContent = state.encryptedOnly
    ? "Нууц үг болон Secret Key-гээ оруулсны дараа энэ компьютерт Life автоматаар нээгдэнэ. «Түгжих» товчоор зогсооно."
    : "Сангаа Life Issuer порталд үүсгэнэ. Өөр цонх руу шилжихэд эсвэл 5 минутын дараа сан түгжигдэнэ.";
  $("vault-heading").textContent = state.encryptedOnly ? "Миний хувийн орон зай" : "Түлхүүрийн сан";
  $("shadow-check").textContent = state.encryptedOnly ? "Шинэчлэх" : "Шифрлэсэн хуулбар шалгах";
  if (state.encryptedOnly) {
    const view = vaultAvailable && state.vaultUnlocked && document.hasFocus() && state.overview;
    if (view) {
      const parts = [`Хувилбар ${view.revision}`];
      if (view.count != null) parts.push(`Энэ мөчлөгийн зарлага · ${view.count}`);
      if (view.lastMnt != null) parts.push(`Сүүлийн зарлага · ${view.lastMnt.toLocaleString("mn-MN")} ₮`);
      $("private-summary").textContent = parts.join("  ·  ");
      $("private-summary").hidden = false;
      if (!state.heater) $("heater-status").textContent = "Халаагуурын хуваарь байхгүй";
    } else clearOverview();
  } else clearSummary();
  $("vault-status").textContent = state.vaultUnlocked ? "Нээлттэй" : "Түгжээтэй";
  $("vault-form").hidden = !!state.vaultUnlocked;
  $("shadow-check").hidden = !state.vaultUnlocked;
  $("vault-lock").hidden = !state.vaultUnlocked;
  if (!vaultAvailable || state.vaultUnlocked) clearVaultFields();
  $("secret-label").textContent = state.preferences.connected ? "Гар утасны нууц (захиалсан нууцыг хадгалахын тулд хоосон байлгана)" : "Гар утасны нууц түлхүүр";
  $("secret").placeholder = state.preferences.connected ? "Аюулгүй хадгалагдсан · хоосон нь одоогийн нууцыг хадгалдаг" : "MOBILE_SECRET-ээ хавсаргана уу";
  $("version").textContent = `v${state.version}`;
  $("update-status").textContent = state.updates.status;
  $("token-form").hidden = !!state.updates.testFeed;
  $("save-token").textContent = state.updates.hasToken ? "Шинэчлэлийн тэмдэгтийг солих" : "Шинэчлэлийг холбох";
  $("forget-token").hidden = !state.updates.hasToken;
  $("install-update").hidden = !state.updates.availableVersion;
  $("install-update").textContent = state.updates.availableVersion ? `${state.updates.availableVersion}-г суулгаж, дахин эхлүүлнэ үү` : "Шинэчлэлийг суулгаж, дахин эхлүүлнэ";
  if (!busy) {
    $("check-updates").disabled = !(state.updates.hasToken || state.updates.testFeed);
    $("refresh").disabled = !state.preferences.connected;
    $("enable-remote").disabled = !state.preferences.connected;
  }
}

function clearSummary() {
  $("private-summary").textContent = "";
  $("private-summary").hidden = true;
}

function clearOverview() {
  clearSummary();
  if (!current?.encryptedOnly) return;
  $("heater-status").textContent = "Хуваариа харахын тулд сангаа нээнэ үү.";
  $("heater-next").textContent = "";
  current.overview = current.heater = null;
}

function clearVaultFields() {
  for (const id of ["vault-password", "vault-secret", "vault-recovery"]) $(id).value = "";
}

$("vault-recover").addEventListener("change", () => {
  clearVaultFields();
  $("vault-error").textContent = "";
  const recovering = $("vault-recover").checked;
  $("vault-account").hidden = $("vault-password").disabled = $("vault-secret").disabled = recovering;
  $("vault-recovery-field").hidden = $("vault-recovery").disabled = !recovering;
});
window.addEventListener("blur", () => { clearVaultFields(); clearOverview(); });
$("vault-form").addEventListener("submit", event => {
  event.preventDefault();
  action(async () => {
    const payload = { password: $("vault-password").value, secretKey: $("vault-secret").value, recovery: $("vault-recovery").value };
    clearVaultFields();
    $("vault-error").textContent = "";
    try { await invoke("unlock_vault", payload); }
    catch (error) { $("vault-error").textContent = String(error); throw error; }
  }, "");
});
$("shadow-check").addEventListener("click", () => action(() => invoke("verify_shadow"),
  "Шифрлэсэн хуулбарыг тайлж шалгалаа. Эх өгөгдөл өөрчлөгдөөгүй."));
$("vault-lock").addEventListener("click", async () => {
  if (!invoke) return;
  try {
    clearOverview();
    await invoke("lock_vault");
    render(await invoke("get_state"));
  } catch {
    $("vault-error").textContent = "Сангийн төлөвийг шалгаж чадсангүй.";
  }
});

let resuming = false;
async function refreshState(focused = false) {
  if (!invoke || resuming) return;
  const state = await invoke("get_state");
  const changed = !current?.preferences.connected || current?.vaultUnlocked;
  if (!busy && !resuming && state.encryptedOnly && state.preferences.connected &&
      !state.vaultUnlocked && document.hasFocus() && (focused || changed)) {
    resuming = true;
    try {
      await invoke("resume_vault");
    } catch {
      $("vault-error").textContent = "Автоматаар нээж чадсангүй. Холболтоо шалгаад дахин нээнэ үү.";
    } finally { resuming = false; }
    render(await invoke("get_state"));
  } else render(state);
}
window.addEventListener("focus", () => { refreshState(true).catch(() => {}); });

async function action(callback, success) {
  if (busy || !invoke) return;
  busy = true;
  document.querySelectorAll("button").forEach((button) => { button.disabled = button.id !== "vault-lock"; });
  $("message").classList.remove("error");
  $("message").textContent = "Ажиллах…";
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
  $("record-shortcut").textContent = "Бүртгэлийн товч зам";
  $("record-shortcut").setAttribute("aria-pressed", "false");
}

$("record-shortcut").addEventListener("click", () => {
  if (recording) { stopRecording(); $("recording-status").textContent = "Бичлэгийг цуцалсан."; return; }
  recording = true;
  $("record-shortcut").textContent = "Бичлэгийг цуцлах";
  $("record-shortcut").setAttribute("aria-pressed", "true");
  $("recording-status").textContent = "Таны түлхэгийн хослолыг дарна уу. Зураг авалтыг зогсоохын тулд Cancel дээр дарна уу.";
});
document.addEventListener("keydown", (event) => {
  if (!recording) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (event.repeat || event.isComposing || ["Control", "Alt", "Shift", "Meta", "AltGraph", "Fn", "FnLock"].includes(event.key)) return;
  const key = event.code && event.code !== "Unidentified" ? event.code : event.key;
  if (!key || key === "Unidentified") { $("recording-status").textContent = "Энэ түлхүүр уншиж чадаагүй. Үүний оронд хослолыг бичээрэй."; return; }
  const modifiers = [event.ctrlKey && "Ctrl", event.altKey && "Alt", event.shiftKey && "Shift", event.metaKey && "Super"].filter(Boolean);
  $("shortcut").value = [...modifiers, key].join("+");
  stopRecording();
  $("recording-status").textContent = "Санах товч бичлэг. Ашиглахын тулд Санах товч бичгийг сонгоно уу.";
}, true);
window.addEventListener("blur", () => { if (recording) { stopRecording(); $("recording-status").textContent = "Цонх фокусыг алдсаны дараа бичлэг цуцалсан."; } });
$("shortcut-form").addEventListener("submit", (event) => {
  event.preventDefault();
  stopRecording();
  action(async () => {
    await invoke("save_shortcut", { binding: $("shortcut").value });
    shortcutInitialized = false;
    $("recording-status").textContent = "";
  }, "Ажлын байрны товч зам хадгалагдсан.");
});
$("clear-shortcut").addEventListener("click", () => {
  stopRecording();
  action(async () => {
    await invoke("save_shortcut", { binding: "" });
    shortcutInitialized = false;
    $("recording-status").textContent = "";
  }, "Ажлын байрны товчлуурыг идэвхгүй болгосон.");
});

$("settings-form").addEventListener("submit", (event) => {
  event.preventDefault();
  action(async () => {
    const preferences = { server: $("server").value, connected: true };
    for (const key of ["heaterAlerts", "fastingAlerts", "expenseAlerts", "changeAlerts", "startWithWindows"]) preferences[key] = $(key).checked;
    const input = { preferences, secret: $("secret").value, enrollment: { password: $("security-password").value,
      secretKey: $("security-key").value, deviceCode: $("security-device").value.trim() } };
    for (const id of ["security-password", "security-key", "security-device"]) $(id).value = "";
    await invoke("save_settings", input);
    if (current?.encryptedOnly && input.enrollment.password) await invoke("resume_vault");
    $("secret").value = "";
    initialized = false;
  }, "Мэдээлэл холбогдсон. Life нь хавтан дээр сонсож байх болно.");
});
$("disconnect").addEventListener("click", () => action(async () => { await invoke("disconnect"); $("secret").value = ""; }, "Мэдээлэлүүдийг тасалдуулж, хадгалагдсан халаалтны хуваарийг устгасан."));
$("open-life").addEventListener("click", () => action(() => invoke("open_life"), "Life нээлттэй байна."));
$("refresh").addEventListener("click", () => action(() =>
  invoke(current?.encryptedOnly && current?.vaultUnlocked ? "verify_shadow" : "refresh"), "Шинэчлэх хүсэлт."));
$("test-notification").addEventListener("click", () => action(() => invoke("test_notification"), "Туршилтыг илгээв. Хэрэв баннер гарч ирэхгүй бол Windows мэдэгдлийн тохиргоог шалгана уу."));
$("token-form").addEventListener("submit", (event) => {
  event.preventDefault();
  action(async () => { await invoke("save_update_token", { token: $("update-token").value }); $("update-token").value = ""; }, "Хувийн ширээний шинэчлэл холбогдсон.");
});
$("forget-token").addEventListener("click", () => action(async () => { await invoke("forget_update_token"); $("update-token").value = ""; }, "Шинэчлэлийн тэмдэгтийг устгасан."));
$("check-updates").addEventListener("click", () => action(() => invoke("check_updates"), "Шинэчлэлийн шалгалт дууссан."));
$("install-update").addEventListener("click", () => action(() => invoke("install_update"), "Шинэчлэлийг суулгах…"));
$("remote-form").addEventListener("submit", (event) => {
  event.preventDefault();
  action(async () => { await invoke("save_remote_settings", { enabled: true, name: $("remote-name").value }); remoteInitialized = false; }, "Алсын хаалтыг идэвхжүүлсэн. Утасныхаа тохируулгыг нээж, PC-ийг шинэчлээрэй.");
});
$("disable-remote").addEventListener("click", () => action(() => invoke("save_remote_settings", { enabled: false, name: $("remote-name").value || "Миний PC" }), "Энэ PC дээр алсын хаалтыг зогсоосон."));
$("cancel-shutdown").addEventListener("click", () => action(() => invoke("cancel_remote_shutdown"), "Энэ PC дээр зогсоолыг цуцалсан."));

if (invoke) {
  refreshState().catch(() => { $("message").textContent = "Ажлын байрны тохиргоог ачаалаж чадаагүй. Life-г дахин эхлүүлж, дахин туршаарай."; });
  setInterval(() => { if (!busy) refreshState().catch(() => {}); }, 1000);
} else { $("message").textContent = "Энэхүү тохируулгын хуудас нь Life-ийн Windows-ийн дотор байдаг."; }
