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
    ...(body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

const messages: Record<string, string> = {
  reauthentication_required: "Дахин нэвтэрч баталгаажуулна уу.",
  try_again_later: "Хэт олон оролдлого хийлээ. Түр хүлээгээд дахин оролдоно уу.",
  owner_limit_reached: "Google бүртгэлийн гурван эрх ашиглагдсан байна.",
  authority_unavailable: "Баталгаажуулах үйлчилгээнд түр холбогдох боломжгүй байна.",
  password_confirmation: "Шинэ нууц үгүүд таарахгүй байна.",
  recovery_confirmation: "Шинэ сэргээх кодыг үүсгэж, хадгалснаа батална уу.",
};

function showError(error: unknown) {
  status.textContent = (error instanceof Error && messages[error.message])
    || "Үйлдлийг гүйцэтгэж чадсангүй. Холболт болон оруулсан мэдээллээ шалгана уу.";
}

function submit(form: HTMLFormElement, handler: (data: FormData) => Promise<void>) {
  form.addEventListener("submit", event => {
    event.preventDefault();
    const button = form.querySelector("button:not([type]), button[type=submit]") as HTMLButtonElement;
    if (button.disabled) return;
    button.disabled = true;
    status.textContent = "";
    void handler(new FormData(form)).catch(showError).finally(() => { button.disabled = false; });
  });
}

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

function showLogin() {
  login.hidden = false;
  account.hidden = true;
  replacement.hidden = true;
  replacement.reset();
  newRecovery = "";
  element("next-recovery").textContent = "";
  element("registration").hidden = profile.registered;
  element("show-recovery").hidden = !profile.registered;
  element("submit").textContent = profile.registered ? "Нэвтрэх" : "Бүртгэл үүсгэх";
}

function list(id: string, entries: { label: string; revoke?: () => Promise<void> }[]) {
  const container = element(id);
  container.replaceChildren();
  for (const entry of entries) {
    const row = document.createElement("li");
    row.textContent = entry.label;
    if (entry.revoke) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = "Эрх цуцлах";
      button.addEventListener("click", () => { void entry.revoke!().catch(showError); });
      row.append(button);
    }
    container.append(row);
  }
}

async function showAccount() {
  login.reset();
  login.hidden = true;
  replacement.hidden = true;
  account.hidden = false;
  element("open-app").hidden = !proxied;
  element("generated").textContent = "";
  element("device-code").textContent = "";
  element("pair-code").textContent = "";
  element("machine-code").textContent = "";
  const devices = await api<{ id: string; platform: string; current: boolean }[]>("devices");
  list("devices", devices.map(row => ({
    label: row.current ? `${row.platform} (одоогийн)` : row.platform,
    revoke: row.current ? undefined : async () => {
      await api("device/revoke", { device: row.id });
      await showAccount();
    },
  })));
  const owners = await api<{ subject: string; label: string }[]>("owners");
  list("owners", owners.map(row => ({
    label: row.label,
    revoke: async () => {
      await api("owner/revoke", { subject: row.subject });
      await showAccount();
    },
  })));
  const machines = await api<{ id: string; label: string; expires_at: string }[]>("machines");
  list("machines", machines.map(row => ({
    label: `${row.label} · ${new Date(row.expires_at).toLocaleDateString("mn-MN", { timeZone: "Asia/Ulaanbaatar" })}`,
    revoke: async () => {
      await api("machine/revoke", { id: row.id });
      await showAccount();
    },
  })));
}

element("generate").addEventListener("click", () => {
  const key = generateSecretKey();
  (login.elements.namedItem("key") as HTMLInputElement).value = key;
  element("generated").textContent = key;
});
element("reauth").addEventListener("click", showLogin);
element("logout").addEventListener("click", () => {
  void api("session/logout", {}).then(showLogin).catch(showError);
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
  element("device-code").textContent = deviceGrant;
});
submit(element<HTMLFormElement>("pair"), async data => {
  const { pairingCode } = await api<{ pairingCode: string }>("owner/pair", {
    email: String(data.get("email")).trim(), label: String(data.get("label")).trim(),
  });
  element("pair-code").textContent = pairingCode;
});
submit(element<HTMLFormElement>("machine"), async data => {
  const { credential } = await api<{ credential: string }>("machine/issue", { label: String(data.get("label")).trim() });
  await showAccount();
  element("machine-code").textContent = credential;
});

function showReplacement(recover: boolean) {
  recoveryMode = recover;
  replacement.reset();
  replacement.hidden = false;
  login.hidden = true;
  account.hidden = true;
  element("replace-title").textContent = recover ? "Бүртгэлийн эрх сэргээх" : "Нууц үг солих";
  element("current-password").hidden = recover;
  element("recovery-field").hidden = !recover;
  element("next-recovery-field").hidden = !recover;
  element("next-recovery").textContent = "";
  newRecovery = "";
}

element("show-change").addEventListener("click", () => showReplacement(false));
element("show-recovery").addEventListener("click", () => showReplacement(true));
element("cancel").addEventListener("click", showLogin);
element("make-recovery").addEventListener("click", () => {
  newRecovery = encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  element("next-recovery").textContent = newRecovery;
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
})().catch(showError);
