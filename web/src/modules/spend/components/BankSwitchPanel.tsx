import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { GOLOMT_SENDERS, type BankSwitchCommand, type GolomtSender } from "../lib/bank-switch";
import { submitBankSwitch } from "../lib/bank-switch.functions";
import { latestRevenue } from "../lib/revenue";
import { spendStore } from "../lib/store";
import type { AppData } from "../types";

const money = (amount: number) => amount.toLocaleString("mn-MN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " ₮";

function Amount({ name, label, value }: { name: string; label: string; value?: number }) {
  return <>
    <label htmlFor={name}>{label} (₮)</label>
    <Input id={name} name={name} defaultValue={value} required inputMode="decimal" pattern="[0-9]+([.][0-9]{1,2})?" maxLength={18} placeholder="0.00" />
  </>;
}

export function BankSwitchPanel({ data, synced }: { data: AppData; synced: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const state = data.bankSwitch;
  const cycleId = latestRevenue(data.revenue)?.id;
  const start = !state || state.status === "reverted";
  const active = state?.status === "pending";
  const correction = state?.correction;
  const transfer = correction?.transfer ?? state?.transfer ?? 0;
  const identity = () => ({ operationId: crypto.randomUUID().replaceAll("-", ""),
    cycleId: state?.status === "pending" ? state.cycleId : cycleId ?? "", switchId: state?.id,
    correctionId: correction?.id });

  async function run(command?: BankSwitchCommand) {
    setBusy(true);
    setError("");
    try {
      if (command) {
        const result = await submitBankSwitch({ data: command });
        if (!result.ok) setError(result.error);
      }
      await spendStore.pull();
    } catch {
      setError("Холболтоо шалгаад төлөвөө шинэчилнэ үү. Дахин мөнгө бүү шилжүүлээрэй.");
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const amount = (name: string) => Number(form.get(name));
    if (form.has("transfer")) {
      void run({ ...identity(), action: "correct", transfer: amount("transfer"),
        receiptMinute: String(form.get("receiptMinute") || "") || undefined,
        sender: (form.get("receiptSender") || state?.sender) as GolomtSender,
        tdbHeld: amount("tdbHeld"), fee: amount("actualFee") });
      return;
    }
    void run(start ? { ...identity(), action: "start", tdb: amount("tdb"), opening: amount("opening"),
      fee: amount("fee"), sender: form.get("sender") as GolomtSender }
      : { ...identity(), action: "confirm", available: amount("available") });
  }

  return <section className="card" aria-labelledby="bank-switch-title">
    <h2 id="bank-switch-title">Банк солих · TDB → Голомт</h2>
    {state?.status === "reverted" && <p role="status">Өмнөх банкны тохиргоо сэргэв. Бодит шилжүүлэг буцахгүй.</p>}
    {start ? <>
      <p className="muted settings-desc">Мөчлөг хэвээр үлдэнэ. Life мөнгө шилжүүлэхгүй. Хоёр банкны боломжит үлдэгдэл, TDB-ийн шимтгэлийг шалгаад нөөц хуулбар үүсгэнэ үү.</p>
      <form className="settings-form" onSubmit={submit}>
        <Amount name="tdb" label="TDB-ийн боломжит үлдэгдэл" />
        <Amount name="opening" label="Голомтын одоогийн үлдэгдэл" />
        <Amount name="fee" label="TDB-ийн шилжүүлгийн шимтгэл" />
        <label htmlFor="switchSender">Утсанд харагдах Голомтын SMS илгээгч</label>
        <select id="switchSender" name="sender" required defaultValue="">
          <option disabled value="">Илгээгч сонгох</option>
          {GOLOMT_SENDERS.map(sender => <option key={sender}>{sender}</option>)}
        </select>
        <Button disabled={!synced || !cycleId || busy} type="submit">Нөөцлөөд эхлүүлэх</Button>
      </form>
    </> : <>
      <p role="status">{active ? "Нөөц хуулбар бэлэн · SMS хүлээж байна" : "Голомт банк руу шилжсэн"} · {state.sender}</p>
      {correction
        ? <><p>Шилжүүлсэн <strong>{money(transfer)}</strong> · Шимтгэл {money(correction.fee)} · TDB-ийн түгжсэн дүн {money(correction.tdbHeld)}</p>
          <p>TDB-ийн анхны боломжит үлдэгдлээс шилжүүлэг, шимтгэлийг хассан дүн {money(state.tdb - transfer - correction.fee)}</p></>
        : <p>TDB {money(state.tdb)} · Шимтгэл {money(state.fee)} · Шилжүүлэх дүн <strong>{money(transfer)}</strong></p>}
      <p>Голомтын өмнөх үлдэгдэл {money(state.opening)} · Хүлээгдэж буй үлдэгдэл {money(state.opening + transfer)}</p>
      <p>TDB SMS {state.outgoing ? `✓ · Шилжүүлсэн ${money(state.outgoing.amount)} · Үлдэгдэл ${money(state.outgoing.balance)}` : "…"}</p>
      <p>Голомтын SMS {state.incoming ? `✓ · Шилжиж ирсэн ${money(state.incoming.amount)} · Үлдэгдэл ${money(state.incoming.balance)}` : "…"}</p>
      {state.incoming && <p>Зөрүү {money(state.incoming.balance - state.opening - transfer)}</p>}
      {active && (!state.incoming || !state.outgoing) && <>
        <p>{correction?.receiptMinute
          ? `SMS хайх хугацаа · ${correction.receiptMinute.replace("T", " ")} цагаас 10 минут (Улаанбаатар)`
          : `SMS хайх хугацаа · ${[state.startedAt, state.expiresAt].map(at => new Date(at).toLocaleString("mn-MN", { timeZone: "Asia/Ulaanbaatar" })).join(" – ")} (Улаанбаатар)`}</p>
        <p className="muted settings-desc">{correction && "Шилжүүлсэн дүнг хадгаллаа. "}Android дээр TDB болон {state.sender}-г зөвшөөрнө үү. SMS дутуу бол Тохиргоо → Банкны SMS → Хоёр SMS шалгах товчийг дарна уу. Шилжүүлсэн бол дахин бүү илгээгээрэй. Батлах хүртлээ өөр гүйлгээ бүү хийгээрэй.</p>
      </>}
      {active && !correction && Date.parse(state.expiresAt) < Date.now() &&
        <p role="alert" className="form-error">Шилжүүлэг хийх хугацаа дууссан. Мөнгө бүү шилжүүлээрэй. Өмнө нь шилжүүлсэн бол хоёр SMS-ээ шалгана уу.</p>}
      {active && <details key={correction?.id ?? state.id}>
        <summary>Шилжүүлсэн дүнг засах</summary>
        <p>Хоёр SMS, TDB-ийн хуулгаа тулгана уу. TDB-д ашиглах боломжтой мөнгө үлдээгүй үед хэрэглэнэ. Төлбөрт түгжсэн дүнг SMS дээр гарснаар оруулна уу. Түгжсэн мөнгөгүй бол 0 оруулна. Төлбөрийг дахин нөөцлөхгүй.</p>
        <form className="settings-form" onSubmit={submit}>
          <Amount name="transfer" label="Хоёр SMS дээрх шилжүүлсэн дүн" value={correction?.transfer} />
          <Amount name="tdbHeld" label="TDB-ийн SMS дээрх түгжсэн дүн" value={correction?.tdbHeld} />
          <Amount name="actualFee" label="TDB-ийн хуулга дээрх шимтгэл" value={correction?.fee} />
          <label htmlFor="receiptSender">Голомтын SMS-ийн бодит илгээгч</label>
          <select name="receiptSender" id="receiptSender" defaultValue={state.sender} disabled={!!state.incoming}>
            {GOLOMT_SENDERS.map(sender => <option key={sender}>{sender}</option>)}
          </select>
          <label htmlFor="receiptMinute">Эхний SMS · Улаанбаатар</label>
          <Input id="receiptMinute" name="receiptMinute" type="datetime-local" defaultValue={correction?.receiptMinute ?? ""}
            aria-describedby="receiptHint" />
          <p id="receiptHint">SMS энэ шилжилтийг эхлүүлэхээс өмнө ирсэн бол эхний SMS-ийн цагийг оруулна уу. Тэр цагаас хойших 10 минутад ирсэн хоёр баримтыг хайна. Бусад үед хоосон үлдээнэ.</p>
          <Button disabled={!synced || busy} type="submit">Дүнг хадгалах</Button>
        </form>
      </details>}
      {active && state.incoming && state.outgoing && <form key={`confirm-${correction?.id ?? state.id}`} className="settings-form" onSubmit={submit}>
        <Amount name="available" label="Шилжүүлсний дараах Голомтын боломжит үлдэгдэл" />
        <label><input type="checkbox" required /> {correction ? "TDB-ийн боломжит үлдэгдэл 0 ₮. Түгжсэн дүн, шимтгэл, Голомтын үлдэгдлийг шалгасан." : "TDB-д 0 ₮ үлдсэн. Дүн, шимтгэл, зөрүүг шалгасан."}</label>
        <Button disabled={!synced || busy} type="submit">Шилжилтийг батлах</Button>
      </form>}
      {state.status === "completed" && <p>Баталсан үлдэгдэл {money(state.available!)} · Төсвөөс тусад нь тооцсон дүн {money(state.budgetOffset!)}. Android жагсаалтаас TDB-г хасна уу.</p>}
      <div className="btn-row">
        <Button type="button" variant="outline" disabled={busy} onClick={() => void run()}>Төлөв шинэчлэх</Button>
        <Button type="button" variant="outline" disabled={!synced || busy} onClick={() => {
          if (window.confirm("Life-ийн өмнөх банкны тохиргоог сэргээх үү? Бодит шилжүүлэг буцахгүй."))
            void run({ ...identity(), action: "undo" });
        }}>Шилжилтийг буцаах</Button>
      </div>
    </>}
    {!synced && <p className="muted">Өгөгдлөө синк хийсний дараа үргэлжлүүлнэ үү.</p>}
    {busy && <p role="status">Шалгаж байна…</p>}
    {error && <p role="alert" className="form-error">{error}</p>}
  </section>;
}
