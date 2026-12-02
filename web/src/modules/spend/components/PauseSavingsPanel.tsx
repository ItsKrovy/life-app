import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { refreshCloudSync } from "@/modules/savings/lib/planner-store";
import { formatMoney } from "../lib/format";
import { pauseSavingsReply, type PauseSavingsAction, type PauseSavingsState } from "../lib/pause-savings";
import { getPauseSavings, savePauseSavings } from "../lib/pause-savings.functions";
import { spendStore } from "../lib/store";

const settingsKey = "life:bet-pause-savings-v1";

function validAmount(amount: number) {
  return Number.isSafeInteger(amount) && amount > 0 && amount <= 1_000_000_000_000;
}

function loadPreset(): { accountId: string; amount: string } {
  try {
    const raw = JSON.parse(localStorage.getItem(settingsKey) ?? "null");
    if (typeof raw?.accountId === "string" && typeof raw?.amount === "string") return raw;
  } catch {
    // The earmark can still be managed without browser storage.
  }
  return { accountId: "", amount: "" };
}

export function PauseSavingsPanel({ onDone, setupOnly = false }: { onDone?: () => void; setupOnly?: boolean }) {
  const [data, setData] = useState<PauseSavingsState | null>(null);
  const [preset, setPreset] = useState(loadPreset);
  const [draft, setDraft] = useState(preset);
  const [configure, setConfigure] = useState(setupOnly);
  const formId = useId();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const activeRequest = useRef(false);
  const reserveId = useRef<string | null>(null);
  const spend = useSyncExternalStore(spendStore.subscribe, spendStore.get, spendStore.getServer);
  const updatedAt = spend.updatedAt;

  useEffect(() => {
    let current = true;
    getPauseSavings().then((result) => {
      if (current) setData(result);
    }).catch(() => {
      if (current) setMessage("Хадгаламжийн мэдээлэл ачаалагдсангүй. Холболтоо шалгаад дахин оролдоорой.");
    });
    return () => { current = false; };
  }, [retry, updatedAt]);

  const accounts = data?.accounts ?? [];
  const account = accounts.find(({ id }) => id === preset.accountId);
  const draftAccount = accounts.find(({ id }) => id === draft.accountId) ?? accounts[0];
  const hold = data?.hold;
  const amount = Number(preset.amount);
  const usablePreset = validAmount(amount);
  const available = data?.available ?? null;
  const suggested = available !== null && usablePreset ? Math.min(amount, Math.floor(available)) : 0;
  const money = (value: number) => formatMoney(value, "MNT");

  function storePreset(accountId: string) {
    const next = { ...draft, accountId };
    try { localStorage.setItem(settingsKey, JSON.stringify(next)); }
    catch { return false; }
    setPreset(next);
    setConfigure(setupOnly);
    reserveId.current = null;
    return true;
  }

  async function run(action: PauseSavingsAction) {
    if (activeRequest.current) return;
    activeRequest.current = true;
    setBusy(true);
    setMessage("");
    try {
      const result = await savePauseSavings({ data: action });
      if (result.ok) {
        reserveId.current = null;
        if (action.action === "reserve") setMessage("Дүнг хадгаламжид зориулж нөөцөллөө.");
        if (action.action === "cancel") setMessage("Нөөцөлсөн дүнг чөлөөллөө.");
        if (action.action === "confirm") setMessage(pauseSavingsReply.recorded);
        void spendStore.refresh().catch(() => {});
        if (action.action === "confirm") void refreshCloudSync().catch(() => {});
      } else {
        setMessage(result.error);
      }
    } catch {
      setMessage(pauseSavingsReply.retry);
    } finally {
      setRetry((count) => count + 1);
      activeRequest.current = false;
      setBusy(false);
    }
  }

  if (!data) return <div className="grid gap-2">
    <p role="status">{message || "Хадгаламжийн мэдээлэл ачаалж байна…"}</p>
    {message && <Button variant="outline" onClick={() => { setMessage(""); setRetry(retry + 1); }}>Дахин ачаалах</Button>}
  </div>;

  const holdAccount = accounts.find(({ id }) => id === hold?.accountId);
  const receipts = hold && data.receipts.map((row) => (
    <Button key={row.id} variant="outline" className="h-auto min-h-9 whitespace-normal py-2" disabled={busy || !holdAccount}
      onClick={() => void run({ action: "confirm", id: hold.id, receiptId: row.id })}>
      {row.date} · {row.note || "Банкны шилжүүлэг"} · Тулгаж бүртгэх
    </Button>
  ));
  return <div className="grid gap-3">
    {hold && !setupOnly ? <>
      <div className="grid gap-1">
        <p className="font-medium">Нөөцөлсөн дүн · {money(hold.amount)}{holdAccount ? ` · ${holdAccount.name}` : ""}</p>
        <p className="text-sm text-muted-foreground">
          {hold.status === "recording"
            ? "Шилжүүлгийн бүртгэлийг үргэлжлүүлж болно."
            : "Хэрэв шилжүүлэхээр шийдвэл банкны апп дээрээ шилжүүлээд энд бүртгээрэй."}
        </p>
        {!holdAccount && hold.status === "pending" && <p className="text-sm">Энэ хадгаламжийн зорилго идэвхгүй байна.</p>}
      </div>
      {data.receipts.length > 0 ? receipts : (
        <Button variant="outline" disabled={busy || (hold.status === "pending" && !holdAccount)}
          onClick={() => void run({ action: "confirm", id: hold.id })}>
          {hold.status === "recording" ? "Бүртгэлийг үргэлжлүүлэх" : "Банкнаасаа шилжүүлснээ бүртгэх"}
        </Button>
      )}
      {hold.status === "pending" && <Button variant="ghost" disabled={busy}
        onClick={() => void run({ action: "cancel", id: hold.id })}>Нөөцийг цуцлах</Button>}
    </> : accounts.length === 0 ? (
      <p className="text-muted-foreground">Эхлээд Хадгаламж хэсэгт идэвхтэй зорилго үүсгээрэй.</p>
    ) : configure ? <>
      <Label htmlFor={`${formId}-account`}>Хадгаламжийн зорилго</Label>
      <select id={`${formId}-account`} className="h-9 rounded-md border bg-background px-2 text-sm"
        value={draftAccount?.id ?? ""} onChange={(event) => setDraft({ ...draft, accountId: event.target.value })}>
        {accounts.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
      <Label htmlFor={`${formId}-amount`}>Нөөцлөхөөр төлөвлөсөн дүн (₮)</Label>
      <Input id={`${formId}-amount`} type="number" inputMode="numeric" min={1} step={1} max={1_000_000_000_000}
        value={draft.amount} onChange={(event) => setDraft({ ...draft, amount: event.target.value })} />
      <Button variant="outline" disabled={!draftAccount || !validAmount(Number(draft.amount))}
        onClick={() => {
          if (draftAccount) setMessage(storePreset(draftAccount.id) ? "Энэ хөтөч дээр хадгаллаа." : "Тохиргоог хадгалж чадсангүй.");
        }}>Хадгалах</Button>
    </> : <>
      <p className="text-sm text-muted-foreground">
        {!account || !usablePreset ? "Нөөцлөх бол зорилго болон тухтай санагдах дүнгээ урьдчилан сонгоорой."
          : available === null ? "Төлбөрийн дараах боломжит дүн одоогоор тодорхойгүй байна."
          : available <= 0 ? "Төлбөрийн дараа нөөцлөх дүн алга."
          : `${account.name} · Төлбөрийн дараа ${money(available)} ашиглах боломжтой.`}
      </p>
      {suggested > 0 && account && <Button disabled={busy} onClick={() => {
        const id = reserveId.current ??= crypto.randomUUID();
        void run({ action: "reserve", id, accountId: account.id, amount: suggested });
      }}>{money(suggested)} нөөцлөх</Button>}
      <Button variant="outline" disabled={busy} onClick={() => { setDraft(preset); setConfigure(true); }}>
        Хадгаламжийн сонголт тохируулах
      </Button>
    </>}
    {message && <p role="status" className="text-sm">{message}</p>}
    {!setupOnly && onDone && <Button variant="ghost" disabled={busy} onClick={onDone}>Үргэлжлүүлэх</Button>}
  </div>;
}
