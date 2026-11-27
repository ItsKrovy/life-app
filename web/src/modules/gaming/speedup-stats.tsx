import { useMemo, useState } from "react";
import { createPaginatedRowModel, createSortedRowModel, rowPaginationFeature, rowSortingFeature, sortFn_basic, sortFn_text, tableFeatures, useTable, type ColumnDef, type Column, type SortingState } from "@tanstack/react-table";
import { ArrowUpDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { DEFAULT_TIME_ZONE } from "@/lib/timezone";
import { PRIMARY_SPEEDUP_TYPES, SPEEDUP_TYPES, speedupDailyStats, speedupDuration, type SpeedupDay, type SpeedupSnapshot, type SpeedupType } from "./lib/speedups";

function signedDuration(minutes: number) {
  return `${minutes > 0 ? "+" : minutes < 0 ? "−" : ""}${speedupDuration(Math.abs(minutes))}`;
}

function dailyRate(minutes: number | null) {
  return minutes === null ? "—" : `${minutes < 0 ? "−" : ""}${(Math.abs(minutes) / 1440).toLocaleString(undefined, { maximumFractionDigits: 2 })}d / day`;
}

const features = tableFeatures({ rowPaginationFeature, rowSortingFeature,
  paginatedRowModel: createPaginatedRowModel(), sortedRowModel: createSortedRowModel(), sortFns: { basic: sortFn_basic, text: sortFn_text } });
type Features = typeof features;

function SortHeader({ column, children }: { column: Column<Features, SpeedupDay>; children: string }) {
  return <Button variant="ghost" size="sm" className="-ml-2 whitespace-nowrap" onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}>
    {children}<ArrowUpDown className="size-3.5" />
  </Button>;
}

const columns: ColumnDef<Features, SpeedupDay>[] = [
  { accessorKey: "date", sortFn: "text", header: ({ column }) => <SortHeader column={column}>Огноо</SortHeader>, cell: ({ row }) => <div className="whitespace-nowrap">
    <time dateTime={row.original.date}>{row.original.date}</time>
    {row.original.baseline && <p className="mt-1 text-xs text-muted-foreground">Эхлэх өдөр</p>}
  </div> },
  { accessorKey: "stock", sortFn: "basic", header: ({ column }) => <SortHeader column={column}>Сток</SortHeader>, cell: ({ row }) => <div className="whitespace-nowrap tabular-nums">
    {speedupDuration(row.original.stock)}<p className="mt-1 text-xs text-muted-foreground">{row.original.stock.toLocaleString()} мин</p>
  </div> },
  { accessorKey: "change", sortFn: "basic", header: ({ column }) => <SortHeader column={column}>Өдөр тутмын ашиг</SortHeader>, cell: ({ row }) => <div className="whitespace-nowrap tabular-nums">
    {row.original.baseline && !row.original.change ? "—" : signedDuration(row.original.change)}
    {row.original.daysSincePrevious > 1 && <p className="mt-1 text-xs text-muted-foreground">давсан {row.original.daysSincePrevious} өдрүүд</p>}
  </div> },
  { accessorKey: "gained", sortFn: "basic", header: ({ column }) => <SortHeader column={column}>Эхлэлээс хойш</SortHeader>, cell: ({ row }) => <span className="whitespace-nowrap tabular-nums">{signedDuration(row.original.gained)}</span> },
  { accessorKey: "average", sortFn: "basic", header: ({ column }) => <SortHeader column={column}>Өдөрт дунджаар</SortHeader>, cell: ({ row }) => <span className="whitespace-nowrap font-medium tabular-nums">{dailyRate(row.original.average)}</span> },
];

function DailyTable({ days }: { days: SpeedupDay[] }) {
  const [sorting, setSorting] = useState<SortingState>([{ id: "date", desc: true }]);
  const table = useTable({ features, data: days, columns, state: { sorting }, onSortingChange: setSorting,
    initialState: { pagination: { pageSize: 10, pageIndex: 0 } } });
  return <div className="min-w-0 space-y-3">
    <div className="overflow-hidden rounded-lg border border-border">
      <Table aria-label="Өдөр тутмын хурдасгах статистик">
        <TableCaption className="sr-only">Хэрэглээний хяналтын цэгүүдийг эс тооцвол хурдасгах нөөц, өдөр тутмын ашиг, өдөр тутмын дундаж</TableCaption>
        <TableHeader>{table.getHeaderGroups().map(group => <TableRow key={group.id}>
          {group.headers.map(header => <TableHead key={header.id} aria-sort={header.column.getIsSorted() === "asc" ? "ascending" : header.column.getIsSorted() === "desc" ? "descending" : "none"}>
            {header.isPlaceholder ? null : <table.FlexRender header={header} />}
          </TableHead>)}
        </TableRow>)}</TableHeader>
        <TableBody>{table.getRowModel().rows.length ? table.getRowModel().rows.map(row => <TableRow key={row.id}>
          {row.getAllCells().map(cell => <TableCell key={cell.id}><table.FlexRender cell={cell} /></TableCell>)}
        </TableRow>) : <TableRow><TableCell colSpan={columns.length} className="h-24 text-center text-muted-foreground">Эхлэлийн цэг тогтоохын тулд анхны зургийг хадгална уу.</TableCell></TableRow>}</TableBody>
      </Table>
    </div>
    {days.length > 0 && <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
      <p>{days.length} бүртгэгдсэн {days.length === 1 ? "өдөр" : "өдрүүд"} · Хуудас {table.state.pagination.pageIndex + 1} нь {table.getPageCount()}</p>
      <div className="flex gap-2">
        <Button variant="outline" size="sm" onClick={() => table.previousPage()} disabled={!table.getCanPreviousPage()}>Өмнөх</Button>
        <Button variant="outline" size="sm" onClick={() => table.nextPage()} disabled={!table.getCanNextPage()}>Дараах</Button>
      </div>
    </div>}
  </div>;
}

export function SpeedupStats({ snapshots }: { snapshots: SpeedupSnapshot[] }) {
  const [category, setCategory] = useState<SpeedupType>("training");
  const stats = useMemo(() => SPEEDUP_TYPES.map(type => ({ ...type, days: speedupDailyStats(snapshots, type.id) })), [snapshots]);
  const selected = stats.find(type => type.id === category)!;
  const first = snapshots.at(-1);
  return <Card className="min-w-0 gap-4 p-5 sm:p-6">
    <div><h2 className="text-lg font-semibold">Өдөр тутмын хурдасгах статистик</h2><p className="mt-1 text-xs text-muted-foreground">Нэмэлт болон дундаж хэмжээ нь төрөл бүрийн хувьд тусдаа байдаг. Эхний нөөц болон зардал гэж тэмдэглэгдсэн өөрчлөлтийг эс тооцдог.</p></div>
    <div className="grid gap-3 sm:grid-cols-3">
      {PRIMARY_SPEEDUP_TYPES.map(({ id, label }) => {
        const latest = stats.find(type => type.id === id)!.days[0];
        return <section key={id} aria-labelledby={`speedup-summary-${id}`} className="min-w-0 space-y-3 rounded-xl border border-primary/20 bg-primary/5 p-4">
          <h3 id={`speedup-summary-${id}`} className="font-semibold">{label}</h3>
          <dl className="space-y-3">
            <div><dt className="text-xs text-muted-foreground">Эхлэлээс хойш цэвэр ашиг</dt><dd className="mt-1 text-xl font-semibold tabular-nums">{latest ? signedDuration(latest.gained) : "—"}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Өдөрт дунджаар</dt><dd className="mt-1 font-medium tabular-nums">{dailyRate(latest?.average ?? null)}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Эхний нөөц</dt><dd className="mt-1 text-sm tabular-nums">{first ? speedupDuration(first.minutes[id]) : "—"}</dd></div>
          </dl>
        </section>;
      })}
    </div>
    <div className="flex flex-wrap items-end justify-between gap-3">
      <h3 className="font-semibold">{selected.label} түүх</h3>
      <div className="space-y-1.5">
        <Label htmlFor="speedup-stat-type">Хурдасгах төрөл</Label>
        <Select value={category} onValueChange={value => setCategory(value as SpeedupType)}>
          <SelectTrigger id="speedup-stat-type" className="w-44"><SelectValue /></SelectTrigger>
          <SelectContent>{SPEEDUP_TYPES.map(({ id, label }) => <SelectItem key={id} value={id}>{label}</SelectItem>)}</SelectContent>
        </Select>
      </div>
    </div>
    <DailyTable key={category} days={selected.days} />
    <p className="text-xs leading-relaxed text-muted-foreground">Өдрийн хэрэглээ {DEFAULT_TIME_ZONE}. Өнгөрсөн өдөр бүртгэгдсэн өмнөх өдрөөс хойшхи хамгийн сүүлийн хувьцаа, ашиг орлогыг үзүүлнэ. Зардлын хяналтын цэгүүд ашгийг нэмэх, хасдаггүйгээр хувьцааг шинэчлэнэ; дараагийн дүрс нь эдгээр хэмжээгээс тоологддог. Дундаж = Шударга ашиг ÷ эхлэснээс хойшх календарны өдрүүд. Тэмдэггүй зардал нь ашгийг багасгах хэвээр байна. Санах өдрүүдийг тооцоолдоггүй.</p>
  </Card>;
}
