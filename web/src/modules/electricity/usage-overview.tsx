import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { ElectricityData } from "./lib/types";
import { calculateUsage } from "./lib/usage";

const usageFormat = new Intl.NumberFormat("mn-MN", { maximumFractionDigits: 3 });
function formatUsage(kwh: number) {
  const formatted = usageFormat.format(kwh);
  return kwh > 0 && formatted === "0" ? "<0.001" : formatted;
}

export function UsageOverview({ data, today }: { data: ElectricityData; today: string }) {
  const { latest, average, monthly, highest, year } = calculateUsage(data, today);
  return (
    <section className="life-surface space-y-5 p-4 sm:p-6" aria-labelledby="electricity-usage">
      <h2 id="electricity-usage" className="text-xl font-semibold">Хэрэглээний тойм</h2>
      {latest && average ? (
        <dl className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-lg border p-3">
            <dt className="text-sm text-muted-foreground">Сүүлийн хэмжилтийн хооронд</dt>
            <dd className="wrap-anywhere text-xl font-semibold tabular-nums">{formatUsage(latest.kwh)} кВт·ц</dd>
            <dd className="text-sm text-muted-foreground">{latest.from} – {latest.to} · {latest.days} хоног</dd>
          </div>
          <div className="rounded-lg border p-3">
            <dt className="text-sm text-muted-foreground">Өдрийн дундаж хэрэглээ</dt>
            <dd className="wrap-anywhere text-xl font-semibold tabular-nums">{formatUsage(average.kwhPerDay)} кВт·ц/хоног</dd>
            <dd className="text-sm text-muted-foreground">{average.from} – {average.to} · Хамрагдсан {average.days} хоног</dd>
          </div>
          <div className="rounded-lg border p-3">
            <dt className="text-sm text-muted-foreground">Хамгийн их хэрэглээтэй бүтэн сар</dt>
            <dd className="wrap-anywhere text-xl font-semibold tabular-nums">{highest ? `${formatUsage(highest.kwh)} кВт·ц` : "—"}</dd>
            <dd className="text-sm text-muted-foreground">{highest ? `${highest.month}${highest.estimated ? " · Тооцоолсон" : ""}` : "Бүтэн сар хамрагдаагүй"}</dd>
          </div>
          <div className="rounded-lg border p-3">
            <dt className="text-sm text-muted-foreground">Сүүлийн 12 дууссан сарын нийт хэрэглээ</dt>
            <dd className="wrap-anywhere text-xl font-semibold tabular-nums">{year.kwh === undefined ? "—" : `${formatUsage(year.kwh)} кВт·ц`}</dd>
            <dd className="text-sm text-muted-foreground">
              {year.from} – {year.to} · {year.kwh === undefined ? `${year.coveredMonths}/12 сар бүрэн хамрагдсан` : year.estimated ? "Тооцоолсон" : "Бүрэн хамрагдсан"}
            </dd>
          </div>
        </dl>
      ) : (
        <p className="text-sm text-muted-foreground">Нэг цуваанд хоёр өөр өдрийн заалт бүртгэхэд хэрэглээ гарна.</p>
      )}
      {!!monthly.length && (
        <div className="space-y-2">
          <h3 className="font-semibold" id="electricity-monthly">Сарын хэрэглээ</h3>
          <p className="text-sm text-muted-foreground">
            Сар дамнасан хэрэглээг хамрагдсан хоногоор нь хуваарилж тооцоолов. Хамрагдаагүй хоногийг тооцоонд оруулаагүй.
          </p>
          <Table aria-labelledby="electricity-monthly" className="table-fixed">
            <TableHeader>
              <TableRow>
                <TableHead scope="col">Сар</TableHead>
                <TableHead scope="col" className="whitespace-normal">Хэрэглээ (кВт·ц)</TableHead>
                <TableHead scope="col" className="whitespace-normal">Хамрагдсан хоног</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {monthly.map(month => (
                <TableRow key={month.month}>
                  <TableCell className="font-medium tabular-nums">{month.month}</TableCell>
                  <TableCell className="whitespace-normal wrap-anywhere tabular-nums">
                    {month.coveredDays ? formatUsage(month.kwh) : "—"}
                    {month.estimated && <span className="block text-xs text-muted-foreground">Тооцоолсон</span>}
                  </TableCell>
                  <TableCell className="whitespace-normal tabular-nums">
                    {month.coveredDays}/{month.days}
                    {month.coveredDays < month.days && (
                      <span className="block text-xs text-muted-foreground">{month.coveredDays ? "Хэсэгчлэн" : "Хамрагдаагүй"}</span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </section>
  );
}
