import { startLogin, startRegistration } from "../pake-client.ts";
import { decodeBase64Url, deriveAccountKeys, encodeBase64Url, generateSecretKey } from "../vault.ts";
import { kdfProfile, productionIdentity, productionMarker } from "../authority/profile.ts";

type Status = { environment: string; profile: string; salt: string; registered: boolean };
type Exchange = { challenge: string; response: string };
const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const login = element<HTMLFormElement>("login");
const account = element("account");
const replacement = element<HTMLFormElement>("replace");
const status = element("status");
const proxied = location.pathname === "/api/security-v2/portal";
const apiRoot = proxied ? "/api/security-v2/" : "/api/web/";
const from = new URLSearchParams(location.search).get("from");
if (from?.startsWith("/") && !from.startsWith("//") && !/[\\\x00-\x20]/u.test(from)
    && new URL(from, location.origin).origin === location.origin) {
  element<HTMLAnchorElement>("open-app").href = from;
}
let profile: Status;
let recoveryMode = false;
let newRecovery = "";

async function api<T>(path: string, body?: object): Promise<T> {
  const response = await fetch(apiRoot + path, {
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
    ...(body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

const messages: Record<string, string> = {
  "Authentication failed": "Нууц үг болон Secret Key-гээ шалгаад дахин оролдоно уу.",
  "Invalid account credential format": "Secret Key-гээ бүтнээр нь оруулна уу.",
  authentication_failed: "Баталгаажуулж чадсангүй. Оруулсан мэдээллээ шалгаад дахин оролдоно уу.",
  reauthentication_required: "Дахин нэвтэрч баталгаажуулна уу.",
  try_again_later: "Хэт олон оролдлого хийлээ. Түр хүлээгээд дахин оролдоно уу.",
  owner_limit_reached: "Google бүртгэлийн гурван эрх ашиглагдсан байна.",
  authority_unavailable: "Баталгаажуулах үйлчилгээнд түр холбогдох боломжгүй байна.",
  password_confirmation: "Шинэ нууц үгүүд таарахгүй байна.",
  recovery_confirmation: "Шинэ сэргээх кодыг үүсгэж, хадгалснаа батална уу.",
};

async function withAuthentication<T>(password: string, key: string, callback: (authentication: Uint8Array) => Promise<T>) {
  const keys = await deriveAccountKeys(password, key, decodeBase64Url(profile.salt));
  keys.unlock.fill(0);
  try {
    return await callback(keys.authentication);
  } finally {
    keys.authentication.fill(0);
  }
}

async function loginProof(password: string, key: string) {
  return withAuthentication(password, key, async authentication => {
    const attempt = await startLogin(authentication, productionIdentity);
    const pending = await api<Exchange>("login/start", { request: attempt.startLoginRequest });
    return { challenge: pending.challenge, proof: attempt.finish(pending.response) };
  });
}

const approval = element<HTMLDialogElement>("approval");
const confirm = element<HTMLDialogElement>("confirm");
const notice = element("notice");
const landscape = document.querySelector<SVGElement>(".landscape")!;
const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>("nav button"));
let panel = "device-panel";
let busy = false;
let manageTimer: number | undefined;
let freshnessTimer: number | undefined;
let codeHint = "";
let requestWindows = location.hash === "#add-windows" && proxied;
let revoke: (() => Promise<void>) | undefined;

function announce(message = "", error = false) {
  const target = document.querySelector<HTMLElement>("dialog[open] .dialog-status") ?? status;
  target.dataset.error = String(error);
  target.textContent = message;
}

function showError(error: unknown) {
  const code = error instanceof Error ? error.message : "";
  if (code === "reauthentication_required" || (code === "authentication_failed" && !account.hidden)) {
    approval.close();
    confirm.close();
    if (code === "authentication_failed") {
      showLogin();
      announce("Сесс дууслаа. Дахин нэвтэрнэ үү.", true);
    } else if (account.hidden) {
      showLogin(true);
    } else {
      restrict();
      element("reauth").focus();
    }
    return;
  }
  announce(messages[code] || "Үйлдлийг гүйцэтгэж чадсангүй. Холболтоо шалгаад дахин оролдоно уу.", true);
}

async function run(button: HTMLButtonElement, action: () => Promise<void>) {
  if (busy) return;
  busy = button.disabled = true;
  button.setAttribute("aria-busy", "true");
  announce();
  const fields = Array.from(button.form?.querySelectorAll<HTMLInputElement | HTMLSelectElement>("input, select") ?? []);
  try {
    const pending = action();
    for (const field of fields) field.disabled = true;
    await pending;
  } catch (error) { showError(error); }
  finally {
    for (const field of fields) field.disabled = false;
    busy = button.disabled = false;
    button.removeAttribute("aria-busy");
  }
}

function submit(form: HTMLFormElement, handler: (data: FormData) => Promise<void>) {
  form.addEventListener("submit", event => {
    event.preventDefault();
    const button = form.querySelector<HTMLButtonElement>("button:not([type]), button[type=submit]")!;
    void run(button, () => handler(new FormData(form)));
  });
}

function icon(name: string) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("viewBox", "0 0 24 24");
  const use = document.createElementNS(svg.namespaceURI, "use");
  use.setAttribute("href", "#" + name);
  svg.append(use);
  return svg;
}

function node<K extends keyof HTMLElementTagNameMap>(tag: K, text = "", className = "") {
  const item = document.createElement(tag);
  item.textContent = text;
  item.className = className;
  return item;
}

function clearCode(id: string) {
  const output = element(id);
  output.replaceChildren();
  if (output.nextElementSibling?.classList.contains("code-tools")) output.nextElementSibling.remove();
}

function displayCode(id: string, value: string, hint: string) {
  clearCode(id);
  const output = element(id);
  output.textContent = value;
  const tools = node("div", "", "code-tools");
  const copy = node("button", "Хуулах");
  copy.type = "button";
  copy.prepend(icon("copy"));
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(output.textContent!);
      copy.textContent = "Хууллаа";
    } catch {
      copy.textContent = "Гараар хуулна уу";
    }
  });
  tools.append(hint, copy);
  output.after(tools);
}

for (const button of Array.from(document.querySelectorAll<HTMLButtonElement>(".reveal"))) {
  const input = button.previousElementSibling as HTMLInputElement;
  button.onclick = () => {
    const reveal = input.type === "password";
    input.type = reveal ? "text" : "password";
    button.setAttribute("aria-pressed", String(reveal));
  };
}

function resetCredentials() {
  login.reset();
  replacement.reset();
  for (const button of Array.from(document.querySelectorAll<HTMLButtonElement>(".reveal[aria-pressed=true]"))) button.click();
  newRecovery = "";
  clearCode("generated");
  clearCode("next-recovery");
}

function showEntry() {
  clearTimeout(manageTimer);
  clearTimeout(freshnessTimer);
  element("entry").hidden = false;
  element("cover").prepend(landscape);
  document.querySelector(".credentials")!.prepend(notice);
  account.hidden = true;
  for (const id of ["devices", "expired-devices", "owners", "machines"]) element(id).replaceChildren();
  for (const id of ["device-code", "machine-code", "pair-code"]) clearCode(id);
  for (const form of Array.from(account.querySelectorAll("form"))) form.reset();
  resetCredentials();
  announce();
}

function showLogin(reauth = false) {
  showEntry();
  login.hidden = false;
  replacement.hidden = true;
  element("registration").hidden = profile.registered;
  (login.elements.namedItem("bootstrap") as HTMLInputElement).required = !profile.registered;
  element("show-recovery").hidden = !profile.registered || reauth;
  element("back").hidden = !reauth;
  element("login-title").textContent = !profile.registered ? "Бүртгэл үүсгэх" : reauth ? "Дахин баталгаажуулах" : "Life-д нэвтрэх";
  element("login-hint").textContent = reauth ? "Төхөөрөмж болон бүртгэлийн эрхийг 5 минутын турш удирдах боломжтой болно."
    : profile.registered ? "Нууц үг болон Secret Key-гээ оруулна уу." : "Нууц үгээ сонгож, Secret Key үүсгэнэ үү.";
  element("submit").querySelector("span")!.textContent = !profile.registered ? "Бүртгэл үүсгэх" : reauth ? "Баталгаажуулах" : "Нэвтрэх";
  if (reauth) element("password").focus();
}

const timeFormat = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Ulaanbaatar", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
});
function dateTime(iso: string) { return timeFormat.format(new Date(iso)).replaceAll("-", "."); }

type Device = {
  id: string; current: boolean; platform: string; enrolled_at: string; trusted: boolean;
  state: "active" | "idle" | "verify" | "expired";
  server_time: string; manage_until: string | null; access_until: string | null;
};
const platforms: Record<string, string> = { windows: "Windows", android: "Android", tauri: "Tauri", web: "Веб хөтөч" };
const states = { active: "Идэвхтэй", idle: "Сэргээх боломжтой", verify: "Google хаягаа баталгаажуулна уу", expired: "Хугацаа дууссан" };

function restrict() {
  element("restricted").hidden = false;
  for (const id of ["owners", "machines"]) element(id).replaceChildren();
  for (const id of ["device-code", "pair-code", "machine-code"]) clearCode(id);
  if (approval.open) approval.close();
  if (confirm.open) confirm.close();
  setPanel();
}

function canManage() {
  if (element("restricted").hidden) return true;
  showLogin(true);
  return false;
}

function identity(symbol: string, title: string, detail: string) {
  const info = node("div", "", "identity");
  const label = node("div");
  label.append(node("strong", title), node("small", detail));
  info.append(icon(symbol), label);
  return info;
}

function revokeButton(target: string, effect: string, path: string, body: object, expired = false) {
  const button = node("button", expired ? "Хасах" : "Эрх цуцлах", "remove");
  button.setAttribute("aria-label", button.textContent + " · " + target);
  button.onclick = () => {
    if (busy || !canManage()) return;
    element("confirm-title").textContent = expired ? "Бүртгэлийг хасах уу?" : "Эрх цуцлах уу?";
    element("target").textContent = target;
    element("effect").textContent = effect;
    element("proceed").textContent = expired ? "Хасах" : "Эрх цуцлах";
    revoke = async () => {
      await api(path, body);
      if (path === "machine/revoke") clearCode("machine-code");
      if (path === "owner/revoke") clearCode("pair-code");
      confirm.close();
      const result = expired ? "Хугацаа дууссан бүртгэлийг хаслаа." : "Эрхийг цуцаллаа.";
      try {
        await refresh();
        announce(result);
      } catch (error) {
        if (error instanceof Error && ["authentication_failed", "reauthentication_required"].includes(error.message)) throw error;
        announce(result + " Жагсаалтыг дахин шинэчилнэ үү.");
      }
    };
    confirm.showModal();
    announce();
  };
  return button;
}

function deviceRow(device: Device) {
  const row = node("li");
  const name = platforms[device.platform] ?? "Бусад";
  const id = device.id.slice(0, 8).toUpperCase();
  const symbol = device.platform === "android" ? "phone" : device.platform === "web" ? "browser" : "display";
  const enrolled = node("div", "Бүртгүүлсэн", "time");
  const time = node("time", dateTime(device.enrolled_at));
  time.dateTime = device.enrolled_at;
  enrolled.append(time);
  const action = node("div", "", "row-end");
  if (device.current) action.append(node("span", "Энэ хөтөч", "current"));
  else {
    const effect = device.state === "expired" ? "Хугацаа дууссан энэ бүртгэлийг жагсаалтаас устгана."
      : device.platform === "web" ? "Энэ хөтчийн сесс хаагдана. Life-д дахин нэвтрэх шаардлагатай."
      : "Энэ төхөөрөмжийн сесс болон итгэмжлэл хүчингүй болно. Дахин нэвтрэхэд шинэ зөвшөөрөх код шаардлагатай.";
    action.append(revokeButton(name + " · " + id + " · " + time.textContent, effect,
      "device/revoke", { device: device.id }, device.state === "expired"));
  }
  row.append(identity(symbol, name, id + (device.trusted ? " · Итгэмжлэгдсэн" : "")),
    enrolled, node("span", states[device.state] ?? "Тодорхойгүй", "badge " + device.state), action);
  return row;
}

function renderDevices(devices: Device[]) {
  const current = devices.find(row => row.current);
  if (!current) throw new Error("authentication_failed");
  const active = devices.filter(row => row.state === "active");
  const expired = devices.filter(row => row.state === "expired");
  const idle = devices.filter(row => row.state !== "active" && row.state !== "expired");
  element("devices").replaceChildren(...[...active, ...idle].map(deviceRow));
  element("expired-devices").replaceChildren(...expired.map(deviceRow));
  element("expired").hidden = !expired.length;
  element("expired").querySelector("summary")!.textContent = "Хугацаа дууссан бүртгэл (" + expired.length + ")";
  element("active-count").textContent = String(active.length);
  element("trusted-count").textContent = String(devices.filter(row => row.trusted).length);
  element("total-count").textContent = String(devices.length);
  const checked = Date.parse(current.server_time);
  const updated = element("updated");
  updated.textContent = "Шинэчилсэн · " + dateTime(current.server_time) + " · УБ";
  // A grant may have rotated elsewhere. Mark this snapshot stale instead of
  // inferring an offline device or continuously polling the authority.
  const nextExpiry = Math.min(...active.map(row => Date.parse(row.access_until ?? "")));
  if (Number.isFinite(nextExpiry)) {
    freshnessTimer = window.setTimeout(() => {
      updated.textContent += " · Төлөв өөрчлөгдсөн байж болно. Жагсаалтыг шинэчилнэ үү.";
    }, nextExpiry - checked);
  }
  clearTimeout(manageTimer);
  const remaining = Date.parse(current.manage_until ?? "") - checked;
  if (remaining > 0) {
    element("restricted").hidden = true;
    codeHint = "УБ-ын цагаар " + dateTime(current.manage_until!).slice(-5) + " хүртэл энэ хөтчөөс гаралгүй ашиглана уу.";
    manageTimer = window.setTimeout(restrict, remaining);
  } else restrict();
}

function setPanel() {
  for (const button of buttons) {
    const id = button.getAttribute("aria-controls")!;
    button.setAttribute("aria-pressed", String(id === panel));
    element(id).hidden = id !== panel;
  }
  for (const id of ["pair", "machine", "show-change"]) element(id).hidden = !element("restricted").hidden;
}

async function loadPanel() {
  setPanel();
  if (!element("restricted").hidden) return;
  if (panel === "owner-panel") {
    const owners = await api<{ subject: string; label: string; enrolled_at: string }[]>("owners");
    if (!element("restricted").hidden) return;
    const rows = owners.map(owner => {
      const row = node("li");
      row.append(identity("person", owner.label, dateTime(owner.enrolled_at) + " бүртгүүлсэн"),
        revokeButton(owner.label, "Энэ Google хаягтай холбоотой бүх Android төхөөрөмжийн эрх цуцлагдана.",
          "owner/revoke", { subject: owner.subject }));
      return row;
    });
    element("owners").replaceChildren(...(rows.length ? rows : [node("li", "Холбосон Google хаяг алга.")]));
  } else if (panel === "machine-panel") {
    const machines = await api<{ id: string; label: string; expires_at: string }[]>("machines");
    if (!element("restricted").hidden) return;
    const rows = machines.map(machine => {
      const row = node("li");
      const expiry = dateTime(machine.expires_at);
      row.append(identity("message", machine.label, "Дуусах хугацаа · " + expiry),
        revokeButton(machine.label + " · " + expiry, "Энэ түлхүүрээр SMS илгээх боломжгүй болно.",
          "machine/revoke", { id: machine.id }));
      return row;
    });
    element("machines").replaceChildren(...(rows.length ? rows : [node("li", "Бүртгэлтэй дамжуулагч алга.")]));
  }
}

function clearRoster() {
  clearTimeout(freshnessTimer);
  for (const id of ["active-count", "trusted-count", "total-count"]) element(id).textContent = "–";
  for (const id of ["devices", "owners", "machines", "expired-devices"]) element(id).replaceChildren();
  element("expired").hidden = true;
  element("updated").textContent = "Жагсаалтыг ачаалж байна…";
}

async function refresh() {
  clearRoster();
  try { renderDevices(await api<Device[]>("devices")); }
  catch (error) {
    element("updated").textContent = "Жагсаалтыг авч чадсангүй. Дахин шинэчилнэ үү.";
    throw error;
  }
  await loadPanel();
}

function addDevice() {
  if (!canManage()) return;
  clearCode("device-code");
  approval.showModal();
  announce();
}

async function showAccount() {
  resetCredentials();
  login.hidden = replacement.hidden = element("entry").hidden = true;
  account.hidden = false;
  element("hero").prepend(landscape);
  element("account-notice").append(notice);
  element("open-app").hidden = !proxied;
  announce();
  setPanel();
  await refresh();
  if (requestWindows) {
    (element<HTMLFormElement>("device-approval").elements.namedItem("platform") as HTMLSelectElement).value = "windows";
    requestWindows = !element("restricted").hidden;
    addDevice();
  }
}

for (const button of buttons) {
  button.onclick = () => void run(button, async () => {
    panel = button.getAttribute("aria-controls")!;
    await loadPanel();
  });
}
for (const dialog of [confirm, approval]) {
  dialog.querySelector<HTMLButtonElement>(".dismiss")!.onclick = () => { if (!busy) dialog.close(); };
  dialog.oncancel = event => { if (busy) event.preventDefault(); };
  dialog.onclose = () => {
    if (dialog === confirm) revoke = undefined;
    else clearCode("device-code");
  };
}
element<HTMLButtonElement>("proceed").onclick = event => {
  if (revoke) void run(event.currentTarget as HTMLButtonElement, revoke);
};
element("add").onclick = () => { if (!busy) addDevice(); };
const refreshButton = element<HTMLButtonElement>("refresh");
refreshButton.onclick = () => void run(refreshButton, refresh);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && !account.hidden && panel === "device-panel" && !approval.open && !confirm.open)
    void run(refreshButton, refresh);
});
element("back").onclick = event => {
  requestWindows = false;
  void run(event.currentTarget as HTMLButtonElement, showAccount);
};
element("retry").onclick = () => location.reload();
element("device-approval").onchange = () => clearCode("device-code");
element("pair").oninput = () => clearCode("pair-code");
element("machine").oninput = () => clearCode("machine-code");

element("generate").addEventListener("click", () => {
  if (busy) return;
  const key = generateSecretKey();
  (login.elements.namedItem("key") as HTMLInputElement).value = key;
  displayCode("generated", key, "Шинэ Secret Key");
});
element("reauth").onclick = () => { if (!busy) showLogin(true); };
element("logout").onclick = event => void run(event.currentTarget as HTMLButtonElement, async () => {
  await api("session/logout", {});
  panel = "device-panel";
  showLogin();
  announce("Бүртгэлээс гарлаа.");
});

submit(login, async data => {
  const password = String(data.get("password"));
  const key = String(data.get("key"));
  if (!profile.registered) {
    await withAuthentication(password, key, async authentication => {
      const attempt = await startRegistration(authentication, productionIdentity);
      const pending = await api<Exchange>("register/start", {
        bootstrap: data.get("bootstrap"), request: attempt.registrationRequest,
      });
      await api("register/finish", { challenge: pending.challenge, record: attempt.finish(pending.response) });
    });
    profile.registered = true;
    showLogin();
  }
  const proof = await loginProof(password, key);
  if (navigator.locks) await navigator.locks.request("life-v2-session", () => api("login/finish", proof));
  else await api("login/finish", proof);
  await showAccount();
});

submit(element<HTMLFormElement>("device-approval"), async data => {
  const { deviceGrant } = await api<{ deviceGrant: string }>("device/approve", { platform: data.get("platform") });
  if (approval.open) displayCode("device-code", deviceGrant, codeHint);
});
submit(element<HTMLFormElement>("pair"), async data => {
  const { pairingCode } = await api<{ pairingCode: string }>("owner/pair", {
    email: String(data.get("email")).trim(), label: String(data.get("label")).trim(),
  });
  if (element("restricted").hidden) displayCode("pair-code", pairingCode, codeHint);
});
submit(element<HTMLFormElement>("machine"), async data => {
  const { credential } = await api<{ credential: string }>("machine/issue", { label: String(data.get("label")).trim() });
  if (!element("restricted").hidden) {
    announce("Түлхүүр үүссэн ч баталгаажуулах хугацаа дууслаа. Дахин нэвтэрч ашиглаагүй түлхүүрийн эрхийг цуцална уу.", true);
    return;
  }
  displayCode("machine-code", credential, "Түлхүүрийг дахин харах боломжгүй. Одоо хадгална уу.");
  await loadPanel();
});

function showReplacement(recover: boolean) {
  if (busy) return;
  showEntry();
  recoveryMode = recover;
  replacement.hidden = false;
  login.hidden = true;
  account.hidden = true;
  element("replace-title").textContent = recover ? "Бүртгэлийн эрх сэргээх" : "Нууц үг солих";
  element("current-password").hidden = recover;
  element("recovery-field").hidden = !recover;
  element("next-recovery-field").hidden = !recover;
  (replacement.elements.namedItem("recovery") as HTMLInputElement).required = recover;
  (replacement.elements.namedItem("current") as HTMLInputElement).required = !recover;
}

element("show-change").addEventListener("click", () => showReplacement(false));
element("show-recovery").addEventListener("click", () => showReplacement(true));
element("cancel").onclick = event => {
  if (busy) return;
  if (recoveryMode) showLogin();
  else void run(event.currentTarget as HTMLButtonElement, showAccount);
};
element("make-recovery").addEventListener("click", () => {
  if (busy) return;
  newRecovery = encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  displayCode("next-recovery", newRecovery, "Шинэ сэргээх код");
  (replacement.elements.namedItem("saved") as HTMLInputElement).checked = false;
});

submit(replacement, async data => {
  const key = String(data.get("key"));
  const password = String(data.get("password"));
  if (password !== data.get("confirm")) throw new Error("password_confirmation");
  if (recoveryMode && (!newRecovery || !data.has("saved"))) throw new Error("recovery_confirmation");
  const authorization = recoveryMode ? { recovery: data.get("recovery") } : await loginProof(String(data.get("current")), key);
  await withAuthentication(password, key, async authentication => {
    const attempt = await startRegistration(authentication, productionIdentity);
    const pending = await api<Exchange>("credential/start", { ...authorization, request: attempt.registrationRequest });
    await api("credential/finish", {
      challenge: pending.challenge, record: attempt.finish(pending.response),
      ...(recoveryMode && { nextRecovery: newRecovery }),
    });
  });
  showLogin();
  status.textContent = "Бүртгэлийн мэдээлэл шинэчлэгдлээ. Дахин нэвтэрнэ үү.";
});

void (async () => {
  profile = await api<Status>("status");
  if (profile.environment !== productionMarker || profile.profile !== kdfProfile) throw new Error("authority_unavailable");
  if (!profile.registered) { showLogin(); return; }
  const session = async () => {
    try {
      await api("me");
    } catch (error) {
      if (!(error instanceof Error) || error.message !== "authentication_failed") throw error;
      await api("session/refresh", {});
    }
  };
  try {
    if (navigator.locks) await navigator.locks.request("life-v2-session", session);
    else await api("me");
  } catch (error) {
    if (!(error instanceof Error) || error.message !== "authentication_failed") throw error;
    showLogin();
    return;
  }
  await showAccount();
})().catch(error => {
  showError(error);
  element("retry").hidden = !account.hidden || !login.hidden;
});
