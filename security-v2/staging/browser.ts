import { startLogin, startRegistration } from "../pake-client.ts";
import { decodeBase64Url, deriveAccountKeys, generateSecretKey } from "../vault.ts";
import { kdfProfile, stagingIdentity, stagingMarker } from "./profile.ts";

type Status = { environment: string; profile: string; salt: string; registered: boolean; googleClientId: string | null };
type Exchange = { challenge: string; response: string };
const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const login = element<HTMLFormElement>("login");
const account = element("account");
const pairing = element<HTMLFormElement>("pair");
const status = element("status");
let application: Status;

async function api<T>(path: string, body?: object): Promise<T> {
  const response = await fetch(`/api/web/${path}`, {
    cache: "no-store",
    ...(body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

const errors: Record<string, string> = {
  reauthentication_required: "Дахин нэвтэрч баталгаажуулна уу.",
  try_again_later: "Хэт олон оролдлого хийлээ. Түр хүлээгээд дахин оролдоно уу.",
  google_not_configured: "Туршилтын Google тохиргоо бэлэн болоогүй байна.",
  invalid_enrollment: "Хаяг болон таних нэрийг шалгана уу.",
  staging_unavailable: "Туршилтын сервертэй холбогдох боломжгүй байна.",
};

function showError(error: unknown) {
  status.textContent = (error instanceof Error && errors[error.message])
    || "Үйлдлийг гүйцэтгэж чадсангүй. Туршилтын холболт, нууц үг, түлхүүрээ шалгана уу.";
}

function actionRow(container: HTMLElement, label: string, action?: () => Promise<void>) {
  const row = document.createElement("li");
  row.append(document.createTextNode(label));
  if (action) {
    const revoke = document.createElement("button");
    revoke.type = "button";
    revoke.textContent = "Эрх цуцлах";
    revoke.addEventListener("click", () => void action().catch(showError));
    row.append(revoke);
  }
  container.append(row);
}

async function deviceList() {
  const rows = await api<{ id: string; platform: string; current: boolean }[]>("devices");
  const devices = element("devices");
  devices.replaceChildren();
  for (const row of rows) {
    actionRow(devices, row.current ? `${row.platform} (одоогийн)` : row.platform, row.current ? undefined : async () => {
      await api("device/revoke", { device: row.id });
      await deviceList();
    });
  }
}

async function ownerList() {
  const owners = element("owners");
  owners.replaceChildren();
  if (!application.googleClientId) return;
  const rows = await api<{ subject: string; label: string }[]>("owners");
  for (const row of rows) {
    actionRow(owners, row.label, async () => {
      await api("owner/revoke", { subject: row.subject });
      await Promise.all([deviceList(), ownerList()]);
    });
  }
}

async function showAccount() {
  login.hidden = true;
  account.hidden = false;
  pairing.hidden = !application.googleClientId;
  status.textContent = "";
  await deviceList();
  await ownerList().catch(showError);
}

function showLogin() {
  login.hidden = false;
  account.hidden = true;
  element("registration").hidden = application.registered;
  element("submit").textContent = application.registered ? "Нэвтрэх" : "Туршилтын эрх үүсгэх";
}

element("generate").addEventListener("click", () => {
  const key = generateSecretKey();
  (login.elements.namedItem("key") as HTMLInputElement).value = key;
  element("generated").textContent = key;
});

login.addEventListener("submit", event => {
  event.preventDefault();
  const submit = element<HTMLButtonElement>("submit");
  submit.disabled = true;
  void (async () => {
    const data = new FormData(login);
    const { authentication, unlock } = await deriveAccountKeys(
      String(data.get("password")), String(data.get("key")), decodeBase64Url(application.salt));
    unlock.fill(0);
    try {
      if (!application.registered) {
        const registration = await startRegistration(authentication, stagingIdentity);
        const start = await api<Exchange>("register/start", {
          bootstrap: data.get("bootstrap"), request: registration.registrationRequest,
        });
        await api("register/finish", { challenge: start.challenge, record: registration.finish(start.response) });
        application.registered = true;
        showLogin();
      }
      const attempt = await startLogin(authentication, stagingIdentity);
      const start = await api<Exchange>("login/start", { request: attempt.startLoginRequest });
      await api("login/finish", { challenge: start.challenge, proof: attempt.finish(start.response) });
      login.reset();
      element("generated").replaceChildren();
      await showAccount();
    } finally {
      authentication.fill(0);
    }
  })().catch(showError).finally(() => { submit.disabled = false; });
});

pairing.addEventListener("submit", event => {
  event.preventDefault();
  void (async () => {
    const data = new FormData(pairing);
    const { pairingCode } = await api<{ pairingCode: string }>("owner/pair", {
      email: String(data.get("email")).trim(), label: String(data.get("label")).trim(),
    });
    pairing.reset();
    element("pairing").textContent = pairingCode;
    status.textContent = "Код таван минут хүчинтэй. Туршилтын Android апп дээр оруулна уу.";
  })().catch(showError);
});

element("logout").addEventListener("click", () => {
  void api("session/logout", {}).then(() => {
    element("pairing").replaceChildren();
    status.textContent = "";
    showLogin();
  }).catch(showError);
});

void (async () => {
  application = await api<Status>("status");
  if (application.environment !== stagingMarker || application.profile !== kdfProfile) throw new Error("staging_unavailable");
  try {
    await api("me");
  } catch {
    try { await api("session/refresh", {}); }
    catch { showLogin(); return; }
  }
  await showAccount();
})().catch(showError);
