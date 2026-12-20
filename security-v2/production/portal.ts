import { browserLogin, clearBrowser, logoutBrowser, renewBrowser, serialized } from "./browser-device.ts";
import type { Shadow } from "../shadow.ts";
import { importWorkspace, verifyShadow, type Review } from "./shadow-client.ts";
// The issuer bundles financial calculations only for vault-enabled environments.
declare const reviewPilotWorkspace: Review;
declare const listenVault: (config: unknown, refresh: () => Promise<void>, lock: () => void) => (() => void) | undefined;
import { startLogin, startRegistration } from "../pake-client.ts";
import { decodeBase64Url, deriveAccountKeys, encodeBase64Url, generateSecretKey, newVaultKey } from "../vault.ts";
import { createVault, openVault, replaceVaultCredential, type VaultRecord } from "./portal-vault.ts";
import { kdfProfile, productionIdentity, productionMarker } from "../authority/profile.ts";

type Status = { environment: string; profile: string; salt: string; registered: boolean; vaultEnabled?: boolean; encryptedOnly?: boolean; importing?: boolean };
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
    signal: AbortSignal.timeout(path.startsWith("vault-import") ? 60_000 : 15_000),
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
  vault_confirmation: "Сангийн сэргээх түлхүүр үүсгээд хадгалсан түлхүүрээ яг хэвээр нь оруулна уу.",
  vault_failed: "Санг нээж чадсангүй. Нууц үг болон Secret Key-гээ шалгана уу.",
  vault_recovery_failed: "Сангийн сэргээх түлхүүрээ шалгана уу. LV1- гэж эхэлсэн түлхүүр хэрэгтэй.",
  shadow_stale: "Хуулбар өөрчлөгдсөн байна. Үр дүнг дахин харна уу.",
  shadow_pending: "Өмнөх хадгалалт баталгаажаагүй байна. «Шифрлэсэн хуулбар шалгах» товчийг дарна уу.",
  shadow_conflict: "Хуулбар өөр төхөөрөмж дээр өөрчлөгдсөн байна. Илгээгүй хувилбар энэ хөтөч дээр хадгалагдсан.",
  shadow_required: "Эхлээд зарлагын өгөгдөлтэй шифрлэсэн хуулбараа шалгана уу.",
  invalid_command: "Команд болон өгөгдлөө шалгана уу. Лавлахыг 99 командаар харна.",
  invalid_shadow: "Хуулбарын бүрэн бүтэн байдлыг баталгаажуулж чадсангүй.",
  vault_changed: "Сангийн төлөв өөрчлөгдсөн байна. Хуудсыг шинэчлээд дахин оролдоно уу.",
  vault_locked: "Түлхүүрийн сан түгжигдлээ.",
  import_busy: "Хуулж байна. Өмнөх оролдлого тасарсан бол гурван минутын дараа хуудсаа шинэчилнэ үү.",
  import_stale: "Эх өгөгдөл эсвэл сан өөрчлөгдсөн байна. Хуудсаа шинэчлээд сангаа шалгана уу.",
  import_unavailable: "Хуулалтыг баталгаажуулж чадсангүй. Хуудсаа шинэчлээд сангийн төлөвийг шалгана уу.",
  import_confirmation: "Шилжүүлэхийн өмнө сэргээх түлхүүрээ хадгалж, зөвшөөрлөө тэмдэглэнэ үү.",
  shadow_too_large: "Баримтын хэмжээ нэг удаагийн шилжүүлгийн хязгаараас их байна. Эх өгөгдөл хэвээр байна.",
};

type Key = Uint8Array<ArrayBuffer>;
async function withKeys<T>(password: string, key: string, callback: (authentication: Key, unlock: Key) => Promise<T>) {
  const keys = await deriveAccountKeys(password, key, decodeBase64Url(profile.salt));
  try {
    return await callback(keys.authentication, keys.unlock);
  } finally {
    keys.authentication.fill(0);
    keys.unlock.fill(0);
  }
}

async function loginProof(authentication: Key) {
  const attempt = await startLogin(authentication, productionIdentity);
  const pending = await api<Exchange>("login/start", { request: attempt.startLoginRequest });
  return { challenge: pending.challenge, proof: attempt.finish(pending.response) };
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
  clearCode("next-secret");
  element("saved-secret").hidden = true;
  clearCode("next-recovery");
}

function showEntry() {
  lockVault();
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
  lockVault();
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
  for (const id of ["pair", "machine", "show-change"])
    element(id).hidden = !element("restricted").hidden || (id === "machine" && !!profile.encryptedOnly);
}

async function loadPanel() {
  setPanel();
  if (!element("restricted").hidden) return;
  if (panel === "vault-panel") {
    await loadVault();
  } else if (panel === "owner-panel") {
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
  if (location.hash === "#vault" && proxied && profile.vaultEnabled) panel = "vault-panel";
  login.hidden = replacement.hidden = element("entry").hidden = true;
  account.hidden = false;
  element("hero").prepend(landscape);
  element("account-notice").append(notice);
  element("open-app").hidden = !proxied || (!!profile.encryptedOnly && !profile.importing);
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
    if (panel === "vault-panel") lockVault();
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
  if (document.hidden) lockVault(true);
  if (!document.hidden && !account.hidden && panel === "device-panel" && !approval.open && !confirm.open)
    void run(refreshButton, refresh);
});
window.addEventListener("pagehide", () => lockVault());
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
  lockVault();
  if (proxied && profile.encryptedOnly) await logoutBrowser(api);
  else await api("session/logout", {});
  panel = "device-panel";
  showLogin();
  announce("Бүртгэлээс гарлаа.");
});

submit(login, async data => {
  const password = String(data.get("password"));
  const key = String(data.get("key"));
  if (!profile.registered) {
    await withKeys(password, key, async authentication => {
      const attempt = await startRegistration(authentication, productionIdentity);
      const pending = await api<Exchange>("register/start", {
        bootstrap: data.get("bootstrap"), request: attempt.registrationRequest,
      });
      await api("register/finish", { challenge: pending.challenge, record: attempt.finish(pending.response) });
    });
    profile.registered = true;
    showLogin();
  }
  const proof = await withKeys(password, key, loginProof);
  await serialized(() => proxied && profile.encryptedOnly ? browserLogin(api, proof, false) : api<void>("login/finish", proof));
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

const createForm = element<HTMLFormElement>("vault-create");
const unlockForm = element<HTMLFormElement>("vault-unlock");
const restoreForm = element<HTMLFormElement>("vault-restore");
let hasVault: boolean | undefined;
let activeVaultKey: Key | undefined;
let vaultAccount: string | undefined;
let shadowChannel: BroadcastChannel | undefined;
let stopVaultSignals: (() => void) | undefined;
let refreshRequested = false;
let refreshing = false;
const shadowSummary = element("shadow-summary");
function showReport(value?: string) {
  const details = element<HTMLDetailsElement>("shadow-report");
  if (!value) details.open = false;
  details.hidden = !value;
  element("shadow-report-text").textContent = value ?? "";
}
const shadowCommand = element<HTMLInputElement>("shadow-command");
const previewButton = element<HTMLButtonElement>("shadow-preview");
const saveButton = element<HTMLButtonElement>("shadow-save");
let shadowDraft: Shadow | undefined;
function clearShadowDraft() {
  shadowDraft = undefined;
  element("shadow-confirm").hidden = true;
  shadowSummary.textContent = "";
  showReport();
}
shadowCommand.oninput = clearShadowDraft;
element("shadow-cancel").onclick = clearShadowDraft;
const shadowButton = element<HTMLButtonElement>("shadow-check");
const importButton = element<HTMLButtonElement>("import-start");
const importReady = element<HTMLInputElement>("import-ready");
let recoveryCheck: string | undefined;
let vaultGeneration = 0;

function renderVault() {
  const disabled = !element("restricted").hidden || !profile?.vaultEnabled;
  element("vault-state").textContent = disabled ? "Дахин баталгаажуулна уу." : hasVault === undefined ? "Сангийн төлөвийг шалгана уу."
    : !hasVault ? "Сан үүсгээгүй байна." : activeVaultKey ? "Нээлттэй" : "Түгжээтэй";
  element("vault-lock").hidden = !activeVaultKey;
  element("vault-import").hidden = !activeVaultKey || !proxied || !profile.encryptedOnly || !profile.importing;
  if (!activeVaultKey) importReady.checked = false;
  shadowButton.hidden = !activeVaultKey || !proxied || !!profile.importing || (!profile.encryptedOnly && location.origin !== "https://localhost:8791");
  element("shadow-tools").hidden = shadowButton.hidden || typeof reviewPilotWorkspace !== "function";
  createForm.hidden = disabled || hasVault !== false;
  unlockForm.hidden = restoreForm.hidden = disabled || !hasVault || !!activeVaultKey;
}

function clearDraft(keepCheck = false) {
  if (!keepCheck) recoveryCheck = undefined;
  clearCode("vault-generated");
  createForm.reset();
}

function lockVault(keepCheck = false) {
  stopVaultSignals?.();
  stopVaultSignals = undefined;
  shadowChannel?.close();
  shadowChannel = undefined;
  refreshRequested = false;
  clearShadowDraft();
  shadowCommand.value = "";
  vaultGeneration++;
  activeVaultKey?.fill(0);
  activeVaultKey = undefined;
  vaultAccount = undefined;
  clearDraft(keepCheck);
  unlockForm.reset();
  restoreForm.reset();
  renderVault();
}

function checkAccess(generation: number) {
  if (generation !== vaultGeneration || panel !== "vault-panel" || account.hidden || document.hidden
      || !profile.vaultEnabled || !element("restricted").hidden) throw new Error("vault_locked");
}

async function loadVault() {
  const generation = vaultGeneration;
  checkAccess(generation);
  const result = await api<{ vault: VaultRecord | null; salt: string }>("vault");
  checkAccess(generation);
  if (result.salt !== profile.salt || result.vault === undefined) throw new Error("vault_changed");
  hasVault = result.vault !== null;
  renderVault();
  return result.vault;
}

async function refreshShadow() {
  if (shadowButton.hidden || !activeVaultKey || !vaultAccount || typeof reviewPilotWorkspace !== "function") return;
  refreshRequested = true;
  if (refreshing) return;
  refreshing = true;
  try {
    while (refreshRequested && activeVaultKey && vaultAccount) {
      refreshRequested = false;
      const generation = vaultGeneration;
      const check = () => checkAccess(generation);
      try {
        const result = await verifyShadow(vaultAccount, activeVaultKey, check, api, reviewPilotWorkspace, { refreshOnly: true, requirePrivate: profile.encryptedOnly });
        check();
        if (shadowDraft && shadowDraft.revision !== result.revision + 1) clearShadowDraft();
        if (!busy && !shadowDraft) {
          shadowSummary.textContent = result.summary;
          showReport(result.reportSummary);
        }
      } catch (error) {
        if (generation === vaultGeneration) {
          clearShadowDraft();
          if (error instanceof Error && error.message === "authentication_failed") showError(error);
          else if (!busy) announce("Хуулбар шинэчлэгдсэнгүй. Дахин шалгана уу.", true);
        }
      }
    }
  } finally { refreshing = false; }
}

element("vault-lock").onclick = () => lockVault();
importButton.onclick = () => void run(importButton, async () => {
  const generation = vaultGeneration;
  const check = () => checkAccess(generation);
  check();
  if (!profile.importing || !proxied || !profile.encryptedOnly || !vaultAccount || !activeVaultKey ||
      typeof reviewPilotWorkspace !== "function") throw new Error("import_unavailable");
  if (!importReady.checked) throw new Error("import_confirmation");
  importReady.checked = false;
  announce("Баримтуудыг шифрлэж байна. Энэ цонхыг нээлттэй байлгана уу.");
  const count = await importWorkspace(vaultAccount, activeVaultKey, check, api, reviewPilotWorkspace);
  check();
  profile.importing = false;
  element("open-app").hidden = true;
  renderVault();
  announce(`${count} баримтыг шифрлэж, хадгалсан хувилбарыг эхтэй нь тулгаж шалгалаа. Өмнөх хуулбарууд хэвээр байна.`);
  void refreshShadow();
});
shadowButton.onclick = () => void run(shadowButton, async () => {
  const generation = vaultGeneration;
  const check = () => checkAccess(generation);
  check();
  if (!activeVaultKey || !vaultAccount || shadowButton.hidden) throw new Error("vault_locked");
  clearShadowDraft();
  const { revision, summary, independent, reportSummary } = await verifyShadow(vaultAccount, activeVaultKey, check, api,
    typeof reviewPilotWorkspace === "function" ? reviewPilotWorkspace : undefined, { requirePrivate: profile.encryptedOnly });
  check();
  shadowSummary.textContent = summary;
  showReport(reportSummary);
  announce(independent ? `Шифрлэсэн хувилбарыг шалгалаа. Хувилбар ${revision}. Эхээс дахин хуулахгүй.`
    : `Шифрлэсэн хуулбарыг тайлж шалгалаа. Хувилбар ${revision}. Эх өгөгдөл өөрчлөгдөөгүй.`);
});
previewButton.onclick = () => void run(previewButton, async () => {
  const generation = vaultGeneration;
  const check = () => checkAccess(generation);
  check();
  if (!activeVaultKey || !vaultAccount || shadowButton.hidden) throw new Error("vault_locked");
  const command = shadowCommand.value.trim();
  clearShadowDraft();
  shadowCommand.value = "";
  shadowCommand.disabled = true;
  try {
    const result = await verifyShadow(vaultAccount, activeVaultKey, check, api, reviewPilotWorkspace, { command, requirePrivate: profile.encryptedOnly });
    check();
    shadowDraft = result.draft;
    element("shadow-confirm").hidden = !shadowDraft;
    shadowSummary.textContent = "Урьдчилсан дүн · " + result.summary;
    showReport(result.reportSummary);
  } finally { shadowCommand.disabled = false; }
});
saveButton.onclick = () => void run(saveButton, async () => {
  const generation = vaultGeneration;
  const check = () => checkAccess(generation);
  check();
  if (!activeVaultKey || !vaultAccount || shadowButton.hidden || !shadowDraft) throw new Error("vault_locked");
  const draft = shadowDraft;
  clearShadowDraft();
  const result = await verifyShadow(vaultAccount, activeVaultKey, check, api, reviewPilotWorkspace, { draft, requirePrivate: profile.encryptedOnly });
  check();
  announce(`Өөрчлөлтийг шифрлэж хадгаллаа. Хувилбар ${result.revision}.`);
  void refreshShadow();
});
async function confirmationHash(code: string) {
  const bytes = new TextEncoder().encode(code);
  try { return encodeBase64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))); }
  finally { bytes.fill(0); }
}

const generateRecovery = element<HTMLButtonElement>("vault-generate");
generateRecovery.onclick = () => void run(generateRecovery, async () => {
  const generation = vaultGeneration;
  checkAccess(generation);
  if (createForm.hidden) return;
  clearDraft();
  const bytes = newVaultKey();
  const code = "LV1-" + encodeBase64Url(bytes);
  bytes.fill(0);
  // The owner may switch to a password manager. Only the confirmation
  // hash survives that tab change. Re-entry supplies the actual AES key.
  const check = await confirmationHash(code);
  checkAccess(generation);
  recoveryCheck = check;
  displayCode("vault-generated", code, "Зөвхөн одоо харуулна.");
});

submit(createForm, async data => {
  const generation = vaultGeneration;
  checkAccess(generation);
  const confirmation = String(data.get("confirmation"));
  const check = await confirmationHash(confirmation);
  checkAccess(generation);
  if (check !== recoveryCheck) throw new Error("vault_confirmation");
  const recovery = decodeBase64Url(confirmation.slice(4));
  clearDraft(true);
  try {
    const body = await withKeys(String(data.get("password")), String(data.get("key")), async (auth, unlock) => {
      const proof = await loginProof(auth);
      checkAccess(generation);
      return { ...proof, ...await createVault(unlock, recovery) };
    });
    checkAccess(generation);
    await api("vault/create", body);
    clearDraft();
    checkAccess(generation);
    await loadVault();
    announce("Сан үүслээ. Хадгалсан сэргээх түлхүүрээрээ нээж шалгана уу.");
  } finally { recovery.fill(0); }
});

async function unlockVault(data: FormData) {
  const generation = vaultGeneration;
  unlockForm.reset();
  restoreForm.reset();
  const record = await loadVault();
  if (!record) throw new Error("vault_changed");
  const key = data.has("recovery") ? await openVault(record, String(data.get("recovery")))
    : await withKeys(String(data.get("password")), String(data.get("key")), (_, unlock) => openVault(record, unlock));
  try {
    checkAccess(generation);
    activeVaultKey = key;
    vaultAccount = record.accountId;
    renderVault();
    element("vault-lock").focus();
    if (!shadowButton.hidden && typeof reviewPilotWorkspace === "function") {
      if (profile.encryptedOnly && typeof listenVault === "function") {
        void api<{ privateOnly: boolean; realtime: unknown }>("vault-state").then(state => {
          checkAccess(generation);
          if (state.privateOnly !== true) { lockVault(); return; }
          stopVaultSignals = listenVault(state.realtime, refreshShadow, () => {
            if (generation === vaultGeneration) lockVault();
          });
        }).catch(error => {
          if (generation === vaultGeneration && error instanceof Error && error.message === "authentication_failed") lockVault();
        });
      } else if (typeof BroadcastChannel !== "undefined") {
        shadowChannel = new BroadcastChannel("life-shadow-v1");
        shadowChannel.onmessage = event => { if (event.data === "refresh") void refreshShadow(); };
      }
      void refreshShadow();
    }
  } finally { if (activeVaultKey !== key) key.fill(0); }
}
submit(unlockForm, unlockVault);
submit(restoreForm, unlockVault);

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
  element("vault-recovery-field").hidden = !recover || !profile.vaultEnabled;
  element("next-secret-field").hidden = recover || !profile.vaultEnabled;
  element("replace-key").hidden = !profile.vaultEnabled;
  element("next-recovery-field").hidden = !recover;
  (replacement.elements.namedItem("recovery") as HTMLInputElement).required = recover;
  (replacement.elements.namedItem("current") as HTMLInputElement).required = !recover;
}

element("show-change").addEventListener("click", () => showReplacement(false));
element("show-recovery").addEventListener("click", () => showReplacement(true));
element("make-secret").onclick = () => {
  if (busy) return;
  const key = generateSecretKey();
  const input = replacement.elements.namedItem(recoveryMode ? "key" : "nextKey") as HTMLInputElement;
  input.value = key;
  displayCode("next-secret", key, "Шинэ Secret Key");
  element("saved-secret").hidden = false;
  (replacement.elements.namedItem("savedSecret") as HTMLInputElement).checked = false;
};
replacement.oninput = event => {
  if (event.target === replacement.elements.namedItem(recoveryMode ? "key" : "nextKey")) {
    clearCode("next-secret");
    element("saved-secret").hidden = true;
  }
};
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
  if (!element("saved-secret").hidden && !data.has("savedSecret")) {
    announce("Шинэ Secret Key-гээ хадгалснаа батална уу.", true);
    return;
  }
  const key = String(data.get("key"));
  const password = String(data.get("password"));
  if (password !== data.get("confirm")) throw new Error("password_confirmation");
  if (recoveryMode && (!newRecovery || !data.has("saved"))) throw new Error("recovery_confirmation");
  const nextKey = !recoveryMode && profile.vaultEnabled && data.get("nextKey") ? String(data.get("nextKey")) : key;
  const replace = async (authorization: object, source: Key | string) => {
    const body = await withKeys(password, nextKey, async (authentication, unlock) => {
      const attempt = await startRegistration(authentication, productionIdentity);
      const pending = await api<Exchange & { vault?: VaultRecord | null }>("credential/start", {
        ...authorization, request: attempt.registrationRequest,
      });
      if (profile.vaultEnabled && pending.vault === undefined) throw new Error("vault_changed");
      return {
        challenge: pending.challenge, record: attempt.finish(pending.response),
        ...(pending.vault && await replaceVaultCredential(pending.vault, source, unlock)),
        ...(recoveryMode && { nextRecovery: newRecovery }),
      };
    });
    await serialized(async () => {
      await api("credential/finish", body);
      // The issuer already revoked all devices. Clear any locally retained
      // workspace too, even when changing credentials from a different tab.
      if (proxied && profile.encryptedOnly) await clearBrowser().catch(() => {});
    });
  };
  if (recoveryMode) await replace({ recovery: data.get("recovery") }, String(data.get("vaultRecovery")));
  else await withKeys(String(data.get("current")), key, async (auth, unlock) => replace(await loginProof(auth), unlock));
  showLogin();
  status.textContent = "Бүртгэлийн мэдээлэл шинэчлэгдлээ. Дахин нэвтэрнэ үү.";
});

void (async () => {
  profile = await api<Status>("status");
  if (profile.environment !== productionMarker || profile.profile !== kdfProfile) throw new Error("authority_unavailable");
  element("vault-tab").hidden = profile.vaultEnabled !== true;
  if (profile.encryptedOnly) {
    element("machine").hidden = true;
    element("machine-description").textContent = "Бүртгэлтэй Android төхөөрөмж л шифрлэсэн SMS илгээнэ. Хуучин дамжуулагчийн эрхийг эндээс цуцалж болно.";
  }
  if (!profile.registered) { showLogin(); return; }
  const session = async () => {
    try {
      await api("me");
    } catch (error) {
      if (!(error instanceof Error) || error.message !== "authentication_failed") throw error;
      if (proxied && profile.encryptedOnly) await renewBrowser(api);
      else await api("session/refresh", {});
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
