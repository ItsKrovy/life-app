import { money, reportCategoryLabel } from "./calculate";
import { resolveClaim } from "./ai";
import { shiftDate, type DateRange } from "./periods";
import { assessmentLabels, type AiOverview, type OverviewClaim, type RenderedReport, type ReportFacts, type Totals } from "./types";
import { renderDesignedEmail } from "./email-design";

export { escapeHtml } from "./email-design";
const rangeLabel = (r: DateRange) => `${r.start} – ${shiftDate(r.endExclusive, -1)}`;
const labels: Partial<Record<keyof Totals, string>> = {
  spending: "Худалдан авалтын зарлага", essentialBills: "Нэн шаардлагатай төлбөр / бие даасан төлбөрийн хүлээн бичиг", discretionary: "Эрх чөлөөтэй худалдан авалт (худалдан авалт + зугаа цэнгэл)",
  savingsTransfers: "Зарлагаас хадгаламж руу хийсэн шилжүүлэг", selfTax: "Өмнөх хувийн хуримтлалын шилжүүлэг", loanPayments: "Зээлийн төлөлт", refunds: "Буцаан авсан мөнгө",
  recoveryIncome: "Төсвийг нөхөхөд тооцсон орлого", betting: "Тоглоомын хувь хэмжээ (бүх үр дүн)", bankInflows: "Банкны бүртгэсэн орлого", bankOutflows: "Банкны бүртгэсэн зарлага",
  bankOnlyOutflows: "Ангилалгүй банкны гадаад урсгал (хардалтад нэмэгдээгүй)", deposits: "Зохицуулагч цэвэр хадгаламжийг бүртгэсэн", creditedInterest: "Зохицуулагч баталгаажуулсан хүүгийн зээл",
  budget: "Худалдан авах боломжтой түүхэн худалдан авалтын төсөв", dailyAverage: "Худалдан авалтын өдрийн дундаж",
};

export function renderReport(facts: ReportFacts, ai: AiOverview | null, options: { delayed?: boolean; revision?: number } = {}): RenderedReport {
  const p = facts.period, fmt = (n: number | null) => n === null ? "Мэдээлэлгүй" : money(n, facts.currency);
  const cutoff = new Intl.DateTimeFormat("mn-MN", { timeZone: p.timezone, dateStyle: "medium", timeStyle: "short" }).format(new Date(p.cutoff));
  const subject = `${options.revision && options.revision > 1 ? "Засварласан · " : ""}${options.delayed ? "Хоцорсон · " : ""}Life · ${p.kind === "manual" ? "Санхүүгийн тойм" : "Долоо хоногийн санхүүгийн тайлан"} · ${rangeLabel(p)} · ${p.kind === "manual" ? `${cutoff} хүртэл` : assessmentLabels[facts.assessment]}`;
  const sections: { title: string; paragraphs?: string[]; rows?: string[][]; headers?: string[] }[] = [];
  const claims = (values: OverviewClaim[]) => values.map(c => resolveClaim(c, facts));
  sections.push({ title: "Хиймэл оюун ухааны ерөнхий мэдээлэл", paragraphs: ai ? claims(ai.overview) : ["AI-ийн ерөнхий мэдээ байхгүй байна. Энэ бодит тайлан нь хадгалагдсан тооцооллыг агуулдаг; AI сэргээн засварлагдахад автоматаар дахин илгээгдэхгүй."] });
  if (ai?.wins.length) sections.push({ title: "Сайн үр дүн", paragraphs: claims(ai.wins) });
  if (ai?.concerns.length) sections.push({ title: "Анхаарах зүйл", paragraphs: claims(ai.concerns) });
  sections.push({ title: "Төгссөн өдрийн харьцуулалт", headers: ["Цаг хугацаа", "Саналууд", "Худалдан авах", "Өөрчлөлт"], rows: [
    ["тайлан дууссан өдрүүд", rangeLabel(p.completed), fmt(facts.completed.spending), "—"],
    ...(["previous", "month"] as const).map(key => {
      const c = facts.comparisons[key];
      return [key === "previous" ? "Өмнөх бүтэн өдрүүд" : "Өмнөх сар (жилийн дарааллын өдөртэй нийцсэн)", c.range ? rangeLabel(c.range) : "Мэдээлэлгүй",
        c.available ? fmt(c.totals!.spending) : "Өгөгдөл хүрэлцэхгүй",
        c.available ? `${fmt(c.change)}${c.percent !== null ? ` (${c.percent > 0 ? "+" : ""}${c.percent}%)` : c.baseline === "new_spending" ? " · шинэ зардал" : " · no change"}` : c.reason!];
    }),
  ] });
  sections.push({ title: "Хүссэн бүх хүрээний санхүүгийн дэлгэрэнгүй мэдээлэл", headers: ["Метрик", "Бүртгэгдсэн хэмжээ"], rows: Object.entries(labels).filter(([key]) => key !== "selfTax" || facts.totals.selfTax > 0).map(([key, label]) => [label!, fmt(facts.totals[key as keyof Totals] as number | null)]) });
  if (facts.today) sections.push({ title: `Үргэлжлэх өдөр (${p.completed.endExclusive}) · Таслах цаг хүртэлх дүн`, headers: ["Метрик", "Өнөөг хүртэлх хэмжээ"], rows: [
    ["Худалдан авалтын зарлага", fmt(facts.today.spending)], ["Гол төлбөрүүд", fmt(facts.today.essentialBills)], ["Байгуулсан орж ирэх урсгал", fmt(facts.today.bankInflows)], ["Байгуулсан гадагш урсгал", fmt(facts.today.bankOutflows)],
  ], paragraphs: ["Хэлсэн хүсэлтийн өдрийн үйл ажиллагааг дээр дурдсан бөгөөд дууссан өдрийн өөрчлөлтийн хувь болон үнэлгээнээс хасагдсан."] });
  sections.push({ title: "Зардлын ангиллууд", headers: ["Ангилал", "Худалдан авах хэмжээ"], rows: Object.entries(facts.totals.categories).sort((a, b) => b[1] - a[1]).map(([c, v]) => [reportCategoryLabel(facts, c), fmt(v)]) });
  sections.push({ title: "Хамгийн том бүртгэгдсэн төлбөрүүд", headers: ["Огноо", "Анги / төрөл", "Дүн"], rows: facts.largest.map(e => [e.date, reportCategoryLabel(facts, e.category), fmt(e.amount)]) });
  const boundary = (b: ReportFacts["balance"]["opening"]) => b ? `${fmt(b.amount)} · бүртгэсэн ${b.observedOn}` : "Мэдээлэлгүй";
  sections.push({ title: "Мөнгөн мөнгө, хадгаламж", rows: [
    ["Эхний бүртгэсэн банкны үлдэгдэл", boundary(facts.balance.opening)], ["Эцсийн бүртгэсэн банкны үлдэгдэл", boundary(facts.balance.closing)], ["Бүртгэсэн үлдэгдлийн өөрчлөлт", fmt(facts.balance.change)],
    ["Нээлтийн хэмнэлтийн үндсэн төлбөрийг дахин бүтээн байгуулав", fmt(facts.savings.opening)], ["Хаалтын хэмнэлтийн үндсэн төлбөрийг дахин бүтээн байгуулав", fmt(facts.savings.closing)], ["Ойролцоогоор нийт ногдох хүү", fmt(facts.savings.estimatedGrossInterest)],
  ], paragraphs: ["Банкны урсгал нь ажиглагдсан дансыг тодорхойлж, ангилагдсан төлбөрүүдтэй давхардаг. Тэдгээрийг зардлаар нэмэхгүй эсвэл нэгдсэн орлого гэж үзэхгүй. Хадгаламжийн хадгаламж болон Зардлын шилжүүлэлт нь ижил шилжүүлэлтийг тодорхойлж болно; тэдгээрийг нэгтгэж болохгүй."] });
  sections.push({ title: `Одоогийн үүрэг хүлээлт ба нисэх онгоцны буудал · өнөөгийн байдлаар ${facts.current.asOf}`, rows: [
    ["Хамгийн сүүлд ажиглагдсан банкны үлдэгдэл", boundary(facts.current.bankBalance)], ["Бүртгэгдсэн төлбөрийн дараа гүйлтийн замын тооцоо", facts.current.runwayDays === null ? "Мэдээлэлгүй" : `${facts.current.runwayDays} хоног`],
  ], paragraphs: ["Runway нь долоо хоногт дууссан худалдан авалтын дундажаа ашигладаг; бүртгэлдээгүй үүрэг, хуучирсан үлдэгдэл, ирээдүйн орлогог эс тооцдог."] });
  sections.push({ title: "Ойрын долоон өдрийн төлбөр болон хугацаа нь дууссан үүрэг", headers: ["Төлөх хугацаа", "Төлбөр", "Төлөв / тооцоо"], rows: facts.current.bills?.map(b => [b.due, b.estimated ? `${b.name} · Нөхөлтийн тооцоо` : b.name, `${fmt(b.amount)}${b.rate ? ` · ${b.original} · rate ${b.rate}` : b.amount === null ? ` · ${b.original} (үйлчлүүлэлт байхгүй)` : ""}`]) ?? [], paragraphs: facts.current.bills === null ? ["Биллийн эх үүсвэр олдохгүй байна."] : facts.current.bills.length ? [] : ["Энэ хүрээнд төлбөргүй үүрэг хүлээлт бүртгэгдээгүй."] });
  sections.push({ title: "Зээлийн сануулга хүлээгдэж байна", headers: ["Төлөх хугацаа", "Дүн"], rows: facts.current.loans.map(l => [l.due, fmt(l.amount)]), paragraphs: ["Эдгээр сануулга нь нийт үлдсэн өрийг тогтоодоггүй."] });
  sections.push({ title: "Үнэлгээ", paragraphs: [assessmentLabels[facts.assessment], ...facts.signals] });
  sections.push({ title: "Ирэх долоо хоногийн гурван арга хэмжээ", paragraphs: ai ? claims(ai.actions) : [
    "Өөрчлөлтийг үнэлэхээсээ өмнө банкны SMS дамжуулалт болон бүртгэгдсэн худалдан авалтын түүх нь тохирсон эсэхийг шалгаарай.",
    "Хамгийн сүүлд ажиглагдсан банкны үлдэгдэлтэй харьцуулахад жагсаалтад дурдсан хугацаа нь дууссан болон ирээдүйн үүргээ шалгаарай.",
    "Хадгаламжийн шилжүүлэлтийг баталгаажсан төлөвлөнгийн хадгаламжтай уялдуулах, буцаан төлбөрийг бэлэн мөнгө хүлээн авсны өдрөөр нь хадгалах.",
  ] });
  sections.push({ title: "Мэдээллийн чанар", paragraphs: [
    `Хүссэн хүрээ: ${rangeLabel(p)}. Cutoff: ${cutoff} (${p.timezone}). Бүтээсэн: ${facts.generatedAt}.`,
    `Санал хувилбарын бодлого: өмнөх календарь сарын ажлын өдрийн дарааллын эхлэлтэй нийцүүлнэ. Бүртгэгдсэн түүх эхэлнэ ${facts.coverageStart ?? "at an unknown date"}.`,
    ...facts.sources.map(s => `${s.pathname}: ${s.status}; сүүлчийн хадгалагдсан ${s.updatedAt ?? "unavailable"}; эх сурвалжийн гарын үсэр ${s.version.slice(0, 12)}.`),
    ...Object.values(facts.comparisons).flatMap(c => c.reason ? [c.reason] : []), ...facts.warnings,
  ] });
  const heading = `${p.kind === "manual" ? "Санхүүгийн тойм" : "Долоо хоногийн санхүү"} · ${rangeLabel(p)}`;
  const intro = `Хязгаарлалт: ${cutoff} (${p.timezone}). ${p.kind === "manual" ? "Өнөөдрийн хэсэгчилсэн үйл ажиллагааг багтаасан." : "Баасан гараг-Бямба гаригийн хооронд дууссан."}${options.delayed ? " Илгээлт хойшилсон." : ""}`;
  const html = renderDesignedEmail(facts, ai, options.delayed);
  const text = [heading, intro, ...sections.flatMap(s => ["", s.title, ...(s.paragraphs ?? []), ...(s.headers ? [s.headers.join(" | ")] : []), ...(s.rows?.map(r => r.join(" | ")) ?? [])])].join("\n");
  return { subject, html, text };
}
