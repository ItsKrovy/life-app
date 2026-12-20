import { forgetBrowser, openBrowser, signOutBrowser } from "./device";
import { verifyShadow, type Review } from "../../../security-v2/production/shadow-client.ts";
import { reviewPilotWorkspace } from "../lib/shadow-review";
import { listenVault } from "../lib/vault-realtime";
import { browserDraft } from "./draft";
import { editWorkspace } from "./edits";
import type { Rows, Edit } from "./store";

const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const form = byId<HTMLFormElement>("unlock");
const enter = byId<HTMLButtonElement>("enter");
const save = byId<HTMLButtonElement>("save");
const refresh = byId<HTMLButtonElement>("refresh");
const review = byId<HTMLButtonElement>("review");
const preview = byId<HTMLDialogElement>("preview");
const confirm = byId<HTMLButtonElement>("confirm");
const report = byId("report");
const notice = byId("state");
const error = byId("error");
const expired = "Сесс дууссан байна. Дахин нэвтэрнэ үү.";
const unavailable = "Бүртгэлийг шалгаж чадсангүй. Холболтоо шалгана уу. Хүлээгдэж буй хадгалалтыг портал дээр шалгаж болно.";
const unsaved = "Өөрчлөлт хадгалагдаагүй. Түгжихээс өмнө хадгална уу.";
let generation = 0;
let dispose: (() => void) | undefined;
let dirty = false;
let path = location.pathname === "/workspace" || location.pathname === "/login" ? "/" : location.pathname;
let manual = false;
let renewing = 0;
const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel("life-workspace-lock") : undefined;
const waiting = byId("waiting");

function lock(message = "") {
  generation++;
  clearTimeout(renewing);
  waiting.hidden = true;
  dispose?.();
  dispose = undefined;
  form.reset();
  dirty = false;
  byId("tools").hidden = true;
  byId("gate").hidden = false;
  save.disabled = true;
  enter.disabled = false;
  preview.close();
  report.textContent = "";
  notice.textContent = "";
  error.textContent = message;
}

async function forget(signOut: boolean) {
  manual = true;
  path = "/";
  lock();
  enter.disabled = true;
  channel?.postMessage("lock");
  const cleared = await forgetBrowser().then(() => true, () => false);
  if (!cleared) error.textContent = "Хөтөч дэх түлхүүрийг устгаж чадсангүй. Сайтын өгөгдлийг цэвэрлэнэ үү.";
  try { if (signOut) await signOutBrowser(); }
  catch { error.textContent = "Сессийг хааж чадсангүй. Life Issuer дээрээс гарна уу."; }
  finally { enter.disabled = false; }
}

if (channel) channel.onmessage = event => {
  if (event.data === "lock") { manual = true; path = "/"; lock(); }
};
byId("lock").onclick = () => void forget(false);
byId("logout").onclick = () => void forget(true);
window.addEventListener("pagehide", () => lock());
window.addEventListener("pageshow", event => { if (event.persisted) void resume(); });
document.addEventListener("visibilitychange", () => {
  if (document.hidden) lock();
  else void resume();
});
window.addEventListener("online", () => void resume());
window.addEventListener("beforeunload", event => {
  if (dirty) { event.preventDefault(); event.returnValue = true; }
});

form.onsubmit = event => {
  event.preventDefault();
  void resume({ password: byId<HTMLInputElement>("password").value, secret: byId<HTMLInputElement>("secret").value });
};

async function resume(credentials?: { password: string; secret: string }) {
  if (enter.disabled || document.hidden || dispose || (manual && !credentials)) return;
  const ticket = ++generation;
  let deadline = performance.now() + 90_000;
  enter.disabled = true;
  form.reset();
  byId("gate").hidden = true;
  waiting.hidden = false;
  const check = () => {
    if (ticket === generation && performance.now() >= deadline) lock(expired);
    if (ticket !== generation || document.hidden) throw new Error("vault_locked");
  };
  async function api<T>(path: string, body?: object): Promise<T> {
    check();
    if (body && path !== "shadow") throw new Error("invalid_request");
    const response = await fetch("/api/security-v2/" + path, {
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15_000),
      ...(body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
    check();
    if (response.status === 401 || response.status === 403) lock(expired);
    if (!response.ok || response.headers.has("X-Life-Vault-Import")) throw new Error("vault_unavailable");
    return response.json();
  }
  try {
    const opened = await openBrowser(check, credentials);
    if (generation !== ticket || document.hidden) { opened?.key.fill(0); return; }
    if (!opened) { lock(); return; }
    manual = false;
    deadline = opened.deadline;
    const renew = opened.renew;
    const plan = () => {
      const remaining = deadline - performance.now();
      const rotate = remaining > 32_000 && !!navigator.locks;
      renewing = window.setTimeout(async () => {
        if (ticket !== generation) return;
        if (!rotate) { lock(expired); return; }
        const guard = window.setTimeout(() => { if (ticket === generation) lock(expired); },
          Math.max(0, deadline - performance.now()));
        try {
          deadline = await renew();
          check();
          plan();
        } catch { if (ticket === generation) lock(expired); }
        finally { clearTimeout(guard); }
      }, Math.max(0, remaining - (rotate ? 25_000 : 0)));
    };
    plan();
    byId("temporary").hidden = opened.remembered;
    openWorkspace(opened.account, opened.key, opened.realtime, ticket, check, api);
  } catch (cause) {
    if (ticket !== generation) return;
    const invalid = cause instanceof Error && /vault_failed|Invalid account|Authentication failed|authentication_failed/u.test(cause.message);
    lock(!credentials && (invalid || cause instanceof DOMException) ? "" :
      invalid ? "Нууц үг болон Secret Key-гээ шалгана уу." : unavailable);
  }
}

void resume();

function openWorkspace(account: string, key: Uint8Array<ArrayBuffer>, realtime: unknown, ticket: number,
  check: () => void, api: <T>(path: string, body?: object) => Promise<T>) {
  const draft = browserDraft(account, key);
  const frame = document.createElement("iframe");
  frame.title = "Миний хувийн орон зай";
  frame.sandbox.add("allow-scripts", "allow-forms");
  frame.referrerPolicy = "no-referrer";
  const { port1: port, port2 } = new MessageChannel();
  let version = 0;
  let rows: Rows | undefined;
  let revision = 0;
  let reading = false;
  let queued = false;
  let saving = false;
  let ready = false;
  let stop: (() => void) | undefined;
  const timeout = window.setTimeout(() => lock(unavailable), 35_000);
  dispose = () => {
    clearTimeout(timeout);
    key.fill(0);
    stop?.();
    port.close();
    port2.close();
    frame.remove();
    rows = undefined;
    save.onclick = refresh.onclick = review.onclick = confirm.onclick = preview.onclose = null;
  };
  const status = () => {
    save.disabled = !dirty || reading || saving;
    refresh.disabled = reading || saving;
    review.disabled = dirty || reading || saving;
    frame.inert = saving;
  };
  const synced = () => "Шифрлэсэн · " + revision;
  async function read() {
    if (generation !== ticket) return;
    if (reading || saving || preview.open) { queued = true; return; }
    if (dirty) { notice.textContent = unsaved; return; }
    reading = true;
    status();
    const started = version;
    try {
      let incoming: Rows | undefined;
      const inspect: Review = verified => {
        incoming = verified;
        return null;
      };
      const result = await verifyShadow(account, key, check, api, inspect, { requirePrivate: true, refreshOnly: true });
      check();
      if (!incoming || !result.independent) throw new Error("missing_shadow");
      if (started !== version || dirty) return;
      notice.textContent = "Шифрлэсэн · " + result.revision;
      if (revision !== result.revision) {
        let restored: Edit[] = [];
        if (!ready) {
          try { restored = await draft.restore(result.revision); }
          catch { notice.textContent = "Өмнөх засварын хувилбар зөрсөн тул нэгтгэсэнгүй."; }
        }
        check();
        if (started !== version || dirty) return;
        revision = result.revision;
        rows = incoming;
        if (restored.length) {
          dirty = true;
          notice.textContent = "Энэ цонхны хадгалаагүй засварыг сэргээв.";
        }
        port.postMessage({ rows, version, path, draft: restored });
      }
    } catch {
      if (generation !== ticket) return;
      if (!ready) lock(unavailable);
      else notice.textContent = "Шинэчилж чадсангүй. Сүүлд шалгасан мэдээллийг харуулж байна.";
    } finally {
      if (ticket === generation) {
        reading = false;
        status();
        if (queued) { queued = false; void read(); }
      }
    }
  }

  async function persist(edits: Edit[], requested: number) {
    try {
      if (!rows || requested !== version || !dirty) throw new Error("stale");
      // Compare the exact base before sealing. The immutable pending envelope
      // and operation ID are managed by the same client as the portal.
      const original = rows;
      let next: Rows | undefined;
      const change: Review = (base, now) => {
        if (JSON.stringify(base) !== JSON.stringify(original)) throw new Error("stale");
        next = editWorkspace(base, edits, now.toISOString());
        return { rows: next, evidence: "", payload: "", summary: "" };
      };
      const latest = await verifyShadow(account, key, check, api, undefined, { requirePrivate: true, refreshOnly: true });
      if (latest.revision !== revision || !latest.independent) throw new Error("stale");
      const preview = await verifyShadow(account, key, check, api, change, { requirePrivate: true, command: "" });
      check();
      if (!next || !preview.draft || preview.revision !== revision || version !== requested) throw new Error("stale");
      const saved = await verifyShadow(account, key, check, api, change, { requirePrivate: true, draft: preview.draft });
      check();
      revision = saved.revision;
      rows = next;
      if (version === requested) {
        dirty = false;
        draft.clear();
        port.postMessage({ rows, version, path });
      }
      notice.textContent = dirty ? unsaved : "Хадгаллаа · " + revision;
    } catch {
      if (ticket === generation) notice.textContent = "Хадгалалтыг баталгаажуулж чадсангүй. Засвар хэвээр байна. Давтан оруулахаас өмнө хувилбараа шалгана уу.";
    } finally {
      if (ticket === generation) {
        saving = false;
        status();
        if (queued) { queued = false; void read(); }
      }
    }
  }
  port.onmessage = ({ data }) => {
    if (generation !== ticket) return;
    if (typeof data.path === "string" && /^\/[a-z0-9/-]*$/u.test(data.path)) path = data.path;
    if (data.connected) { void read(); return; }
    if (data.failed) { lock(unavailable); return; }
    if (data.ready && !ready) {
      clearTimeout(timeout);
      ready = true;
      waiting.hidden = byId("gate").hidden = true;
      byId("tools").hidden = frame.hidden = false;
      error.textContent = "";
      stop = listenVault(realtime, read, () => { if (ticket === generation) lock(expired); });
    }
    if (Array.isArray(data.changes) && data.version > version) {
      version = data.version;
      dirty = data.changes.length > 0;
      notice.textContent = dirty ? unsaved : synced();
      if (dirty) void draft.write(revision, data.changes, check).catch(() => {
        if (ticket === generation && version === data.version && dirty)
          notice.textContent = "Засвар зөвхөн санах ойд байна. Түгжихээс өмнө хадгална уу.";
      });
      else draft.clear();
      status();
    }
    if (saving && Array.isArray(data.edits)) void persist(data.edits, data.version);
  };
  save.onclick = () => {
    if (!dirty || saving || reading) return;
    saving = true;
    status();
    notice.textContent = "Шифрлэж хадгалж байна…";
    port.postMessage({ request: "edits" });
  };
  // Reuse the portal's receipt verification, reconciliation rules and exact
  // encrypted preview. Reading the dashboard never accepts an SMS or report.
  byId("cancel").onclick = () => preview.close();
  preview.onclose = () => {
    confirm.onclick = null;
    report.textContent = "";
    if (queued && !saving) { queued = false; void read(); }
  };
  review.onclick = async () => {
    if (dirty || reading || saving) return;
    saving = true;
    status();
    notice.textContent = "SMS болон тайланг шалгаж байна…";
    try {
      const result = await verifyShadow(account, key, check, api, reviewPilotWorkspace, { requirePrivate: true, command: "" });
      check();
      const candidate = result.draft;
      if (!candidate || result.revision !== revision || dirty) throw new Error("shadow_stale");
      notice.textContent = synced();
      report.textContent = [result.summary, result.reportSummary].filter(Boolean).join("\n\n");
      confirm.onclick = async () => {
        if (saving || dirty || document.hidden) return;
        saving = true;
        status();
        preview.close();
        try {
          await verifyShadow(account, key, check, api, reviewPilotWorkspace, { requirePrivate: true, draft: candidate });
          check();
          queued = true;
        } catch {
          if (generation === ticket) notice.textContent = "Хадгалалтыг баталгаажуулж чадсангүй. Портал дээр шалгана уу.";
        } finally {
          if (generation === ticket) {
            saving = false;
            status();
            if (queued) { queued = false; void read(); }
          }
        }
      };
      preview.showModal();
    } catch {
      if (generation === ticket) notice.textContent = "SMS болон тайланг шалгаж чадсангүй. Мэдээллээ шинэчилнэ үү.";
    } finally {
      if (generation === ticket) {
        saving = false;
        status();
        if (!preview.open && queued) { queued = false; void read(); }
      }
    }
  };
  refresh.onclick = () => void read();
  frame.hidden = true;
  frame.addEventListener("load", () => {
    if (generation === ticket) frame.contentWindow?.postMessage("life-private", "*", [port2]);
  }, { once: true });
  frame.src = "/life-private/frame.html";
  document.body.append(frame);
}
