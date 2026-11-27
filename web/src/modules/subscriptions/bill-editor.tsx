import { currencies } from "@/lib/fx/types";
import { useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { billAmount } from "./lib/calc";
import { billOriginalAmount, discountEndDate } from "./lib/discount";
import { serviceWindowError, suggestedServiceWindow } from "./lib/period";
import { billCategoryLabels, categories, normalizeBillDiscount, validDate, type Bill, type Category, type ServiceWindow } from "./lib/types";
import { ServicePeriodFields } from "./service-period-fields";

const field =
  "w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring";

export function BillEditor({
  bill,
  isNew,
  onSave,
  onDelete,
  otherElectricityCodes = [],
}: {
  bill: Bill;
  isNew: boolean;
  onSave: (bill: Bill) => void;
  onDelete: () => void;
  otherElectricityCodes?: string[];
}) {
  const [frequency, setFrequency] = useState(bill.frequency);
  const [nextDue, setNextDue] = useState(bill.nextDue);
  const [category, setCategory] = useState(bill.category);
  const [essential, setEssential] = useState(bill.essential === true);
  const [serviceWindow, setServiceWindow] = useState(bill.serviceWindow);
  const [periodTouched, setPeriodTouched] = useState(false);
  const [periodError, setPeriodError] = useState("");
  const [smsError, setSmsError] = useState("");
  const discountId = useId();
  const [discountEnabled, setDiscountEnabled] = useState(!!bill.discount);
  const [discountPercent, setDiscountPercent] = useState(String(bill.discount?.percent ?? 30));
  const [discountStart, setDiscountStart] = useState(bill.discount?.startsOn ?? bill.nextDue);
  const [discountEnd, setDiscountEnd] = useState(bill.discount?.endsOn ?? discountEndDate(bill.nextDue, 1));
  const [discountMonths, setDiscountMonths] = useState(() => {
    if (!bill.discount) return "1";
    const { startsOn, endsOn } = bill.discount;
    const months = (Number(endsOn.slice(0, 4)) - Number(startsOn.slice(0, 4))) * 12
      + Number(endsOn.slice(5, 7)) - Number(startsOn.slice(5, 7));
    return discountEndDate(startsOn, months) === endsOn ? String(months) : "";
  });
  const [discountError, setDiscountError] = useState("");
  const anchorDay = nextDue === bill.nextDue ? bill.anchorDay : Number(nextDue.slice(8));
  function changeWindow(next: ServiceWindow | undefined) {
    setPeriodTouched(true);
    setServiceWindow(next);
    setPeriodError("");
  }
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const error = serviceWindowError(serviceWindow);
    if (error) {
      setPeriodError(error);
      return;
    }
    const values = new FormData(event.currentTarget);
    const name = String(values.get("name")).trim();
    const amount = Number(values.get("amount"));
    if (!name || !Number.isFinite(amount) || amount < 0 || !validDate(nextDue)) return;
    const electricityAccountCode = String(values.get("electricityAccountCode") ?? "").trim();
    const currency = String(values.get("currency"));
    const discount = discountEnabled ? normalizeBillDiscount({
      percent: Number(discountPercent), startsOn: discountStart, endsOn: discountEnd,
    }) : undefined;
    if (discountEnabled && !discount) {
      setDiscountError("0%-ээс дээш, 100% хүртэлх хөнгөлөлтийг оруулж, эхлэх өдрөөс дараах төгсгөлийн өдрийг оруулна уу.");
      return;
    }
    if (electricityAccountCode && (currency !== "MNT" || frequency !== "monthly")) {
      setSmsError("Цахилгаан SMS-д сарын төлбөр MNT-д хэрэгтэй.");
      return;
    }
    if (electricityAccountCode && otherElectricityCodes.includes(electricityAccountCode)) {
      setSmsError("Энэ цахилгааны дансны код аль хэдийн өөр төлбөртэй холбогдсон байна.");
      return;
    }
    const next: Bill = {
      ...bill,
      name,
      amount,
      discount,
      currency,
      conversion: undefined,
      nextDue,
      anchorDay,
      category,
      frequency,
      autopay: values.get("autopay") === "on",
      essential,
      remarks: String(values.get("remarks") ?? "").trim(),
      electricityAccountCode: electricityAccountCode || undefined,
      electricityReading: electricityAccountCode === bill.electricityAccountCode ? bill.electricityReading : undefined,
      notes: String(values.get("notes")).trim(),
      coverFromLeftoverDue: nextDue === bill.nextDue ? bill.coverFromLeftoverDue : undefined,
    };
    if (serviceWindow) next.serviceWindow = serviceWindow;
    else delete next.serviceWindow;
    onSave(next);
  }
  return (
    <form onSubmit={save} className="space-y-4">
      <label className="block space-y-1 text-sm">
        <span>Нэр</span>
        <input autoFocus className={field} name="name" required maxLength={100} defaultValue={bill.name} placeholder="жишээлбэл, цахилгаан" />
      </label>
      <label className="block space-y-1 text-sm">
        <span>Валюта · тооцоо MNT</span>
        <select name="currency" className={field} defaultValue={bill.currency ?? "MNT"}>
          {bill.currency && !currencies.some((currency) => currency === bill.currency) && (
            <option value={bill.currency}>{bill.currency} (бараа байхгүй)</option>
          )}
          {currencies.map((currency) => <option key={currency}>{currency}</option>)}
        </select>
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="space-y-1 text-sm">
          <span>Анхны хэмжээ</span>
          <input className={field} name="amount" type="number" min="0" step="0.01" required defaultValue={bill.amount || ""} />
        </label>
        <label className="space-y-1 text-sm">
          <span>Давтагдана</span>
          <select className={field} name="frequency" value={frequency} onChange={(event) => setFrequency(event.target.value as Bill["frequency"])}>
            <option value="monthly">Сар бүр</option>
            <option value="yearly">Жил бүр</option>
          </select>
        </label>
      </div>
      <fieldset className="space-y-3 rounded-xl border border-border p-3">
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor={discountId}>Түр зуурын хөнгөлөлт</Label>
          <Switch id={discountId} checked={discountEnabled} onCheckedChange={setDiscountEnabled} />
        </div>
        {discountEnabled && <>
          <div className="grid grid-cols-2 gap-3">
            <Label className="block space-y-1">
              <span>Хямрал (%)</span>
              <Input type="number" min="0.01" max="100" step="0.01" required value={discountPercent}
                onChange={(event) => setDiscountPercent(event.target.value)} />
            </Label>
            <Label className="block space-y-1">
              <span>Цаг хугацаа (саяхан)</span>
              <Input type="number" min="1" max="1200" step="1" value={discountMonths} placeholder="Зохион байгуулалт"
                onChange={(event) => {
                  setDiscountMonths(event.target.value);
                  setDiscountEnd(discountEndDate(discountStart, Number(event.target.value)));
                }} />
            </Label>
            <Label className="block space-y-1">
              <span>Хямдрал эхэлнэ</span>
              <Input type="date" min="1900-01-01" max="9998-12-31" required value={discountStart}
                onChange={(event) => {
                  setDiscountStart(event.target.value);
                  if (discountMonths) setDiscountEnd(discountEndDate(event.target.value, Number(discountMonths)));
                }} />
            </Label>
            <Label className="block space-y-1">
              <span>Бүрэн үнэ сэргэж байна</span>
              <Input type="date" min={discountStart} max="9999-12-31" required value={discountEnd}
                onChange={(event) => { setDiscountEnd(event.target.value); setDiscountMonths(""); }} />
            </Label>
          </div>
          <p className="text-xs text-muted-foreground">
            Үүнээс хойш төлөх ёстой төлбөрүүдэд хамаарна {discountStart || "эхлэх өдөр"} хүртэл, гэхдээ үүнээс гадна: {discountEnd || "эцсийн өдөр"}. Анхны хэмжээ хадгалагдаж үлдэж, автоматаар үргэлжлэнэ.
          </p>
          {discountError && <p className="text-xs text-rose-400" role="alert">{discountError}</p>}
        </>}
      </fieldset>
      <label className="block space-y-1 text-sm">
        <span>Дараагийн төлбөргүй хугацаа</span>
        <input className={field} name="nextDue" type="date" required min="1900-01-01" max="9998-12-31" value={nextDue} onChange={(event) => setNextDue(event.target.value)} />
      </label>
      <label className="block space-y-1 text-sm">
        <span>Ангилал</span>
        <select
          className={field}
          name="category"
          value={category}
          onChange={(event) => {
            const next = event.target.value as Category;
            setCategory(next);
            if (isNew && !periodTouched) setServiceWindow(suggestedServiceWindow(next));
          }}
        >
          {categories.map((item) => <option key={item} value={item}>{billCategoryLabels[item]}</option>)}
        </select>
      </label>
      <ServicePeriodFields
        frequency={frequency}
        nextDue={nextDue}
        anchorDay={Number.isInteger(anchorDay) ? anchorDay : bill.anchorDay}
        serviceWindow={serviceWindow}
        onChange={changeWindow}
      />
      {periodError && <p className="text-xs text-rose-400" role="alert">{periodError}</p>}
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-1"
          checked={essential}
          onChange={(event) => setEssential(event.target.checked)}
        />
        <span>
          Нэн шаардлагатай хуулийн төсөл
          <span className="mt-0.5 block text-xs text-muted-foreground">
            Төлбөрийн өдрөө хадгалах шиг тэнцвэрээс нь хадгалдаг. Цалин нь тухайн хөрөнгийг татаж, өдөр тутмын зарцуулалтын хязгаарнаас гадуур үлддэг. Зөрчлийн төлбөрүүд гадуур үлдсэн тул хязгаарт тооцогддог.
          </span>
        </span>
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="autopay" defaultChecked={bill.autopay} />
        Авто төлбөрийг үйлчилгээ үзүүлэгчтэй тохируулна
      </label>
      <label className="block space-y-1 text-sm">
        <span>Санамж бичиг (зөвчлөх боломжгүй)</span>
        <input className={field} name="remarks" maxLength={1000} defaultValue={bill.remarks ?? ""} placeholder="жишээ нь MONPAPOS" />
        <span className="block text-xs text-muted-foreground">
          SMS зардал нь энэ бичгийг тэмдэглэлдээ агуулсан тохиолдолд төлсөн гэж автомат байдлаар тэмдэглэж, үсгийн хэлбэрийг үл тоомсорлоно. Хэрэв хэд хэдэн төлбөр нийцвэл хамгийн ойрын MNT хэмжээ ялна.
        </span>
      </label>
      <label className="block space-y-1 text-sm">
        <span>Цахилгаан эрчим хүчний дансны код (зөвчтэй)</span>
        <input className={field} name="electricityAccountCode" inputMode="numeric" pattern="[0-9]{1,20}" maxLength={20} defaultValue={bill.electricityAccountCode ?? ""} placeholder="e.g. 2162264" aria-describedby="electricity-code-help" />
        <span id="electricity-code-help" className="block text-xs text-muted-foreground">
          137004-ийн хариулт энэ сарын MNT-ийн төлбөрийг шинэчлэв. Үргэлж үлдэгдэл таны тооцоог хадгалахгүй; үлдэгдлийн шалгалт хэзээ ч төлсөн гэж тэмдэглэгддэггүй.
        </span>
      </label>
      {smsError && <p className="text-xs text-rose-400" role="alert">{smsError}</p>}
      <label className="block space-y-1 text-sm">
        <span>Санамж бичиг (зөвчлөх боломжгүй)</span>
        <textarea className={field} name="notes" maxLength={1000} defaultValue={bill.notes} placeholder="Нягтлан бодох бүртгэлийн баримт бичиг эсвэл төлбөрийн даалгавар" />
      </label>
      <div className="flex justify-between gap-2">
        {!isNew && (
          <Button
            type="button"
            variant="destructive"
            onClick={() => {
              if (window.confirm(`Устгах ${bill.name}? Төлбөрийн түүхийг хадгална${bill.coverFromLeftoverDue === bill.nextDue ? " болон үлдсэн захиалгыг нь гаргана" : ""}.`)) onDelete();
            }}
          >
            Төлбөр устгах
          </Button>
        )}
        <Button type="submit" className="ml-auto">Хуулийн төслийг хадгалах</Button>
      </div>
    </form>
  );
}

export function PaymentRecorder({
  bill,
  today,
  onConfirm,
}: {
  bill: Bill;
  today: string;
  onConfirm: (amount: number, paidOn: string, serviceWindow: ServiceWindow | null) => void;
}) {
  const [serviceWindow, setServiceWindow] = useState(bill.serviceWindow);
  const [periodError, setPeriodError] = useState("");
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        const error = serviceWindowError(serviceWindow);
        if (error) {
          setPeriodError(error);
          return;
        }
        const values = new FormData(event.currentTarget);
        const amount = Number(values.get("amount"));
        const paidOn = String(values.get("paidOn"));
        if (!Number.isFinite(amount) || amount < 0 || !validDate(paidOn) || paidOn > today) return;
        onConfirm(amount, paidOn, serviceWindow ?? null);
      }}
    >
      {bill.discount && billOriginalAmount(bill) !== bill.amount && (
        <p className="text-sm text-muted-foreground">{bill.discount.percent}Энэ хугацааны хувьд % хөнгөлөлт багтсан.</p>
      )}
      <ServicePeriodFields
        frequency={bill.frequency}
        nextDue={bill.nextDue}
        anchorDay={bill.anchorDay}
        serviceWindow={serviceWindow}
        onChange={(next) => {
          setServiceWindow(next);
          setPeriodError("");
        }}
      />
      {periodError && <p className="text-xs text-rose-400" role="alert">{periodError}</p>}
      <label className="block space-y-1 text-sm">
        <span>Бодит дүн (₮)</span>
        <input
          className={field}
          name="amount"
          type="number"
          min="0"
          step="0.01"
          required
          defaultValue={Number.isFinite(billAmount(bill)) ? billAmount(bill) : ""}
        />
      </label>
      <label className="block space-y-1 text-sm">
        <span>Төлбөр төлсөн</span>
        <input className={field} name="paidOn" type="date" min="1900-01-01" max={today} required defaultValue={today} />
      </label>
      <Button type="submit" className="w-full">Төлбөрийг баталгаажуулах</Button>
    </form>
  );
}
