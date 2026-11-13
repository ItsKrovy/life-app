import { useMemo, useState } from "react";
import { createPaginatedRowModel, createSortedRowModel, rowPaginationFeature, rowSortingFeature, sortFn_basic, sortFn_text, tableFeatures, useTable, type ColumnDef, type Column, type SortingState } from "@tanstack/react-table";
import { ArrowUpDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { DEFAULT_TIME_ZONE } from "@/lib/timezone";
import { SPEEDUP_TYPES, speedupDailyStats, speedupDuration, type SpeedupDay, type SpeedupSnapshot, type SpeedupStatType } from "./lib/speedups";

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
  { accessorKey: "date", sortFn: "text", header: ({ column }) => <SortHeader column={column}>Date</SortHeader>, cell: ({ row }) => <div className="whitespace-nowrap">
    <time dateTime={row.original.date}>{row.original.date}</time>
    {row.original.baseline && <p className="mt-1 text-xs text-muted-foreground">Starting day</p>}
  </div> },
  { accessorKey: "stock", sortFn: "basic", header: ({ column }) => <SortHeader column={column}>Stock</SortHeader>, cell: ({ row }) => <div className="whitespace-nowrap tabular-nums">
    {speedupDuration(row.original.stock)}<p className="mt-1 text-xs text-muted-foreground">{row.original.stock.toLocaleString()} min</p>
  </div> },
  { accessorKey: "change", sortFn: "basic", header: ({ column }) => <SortHeader column={column}>Change</SortHeader>, cell: ({ row }) => <div className="whitespace-nowrap tabular-nums">
    {row.original.baseline && !row.original.change ? "—" : signedDuration(row.original.change)}
    {row.original.daysSincePrevious > 1 && <p className="mt-1 text-xs text-muted-foreground">over {row.original.daysSincePrevious} days</p>}
  </div> },
  { accessorKey: "gained", sortFn: "basic", header: ({ column }) => <SortHeader column={column}>Since start</SortHeader>, cell: ({ row }) => <span className="whitespace-nowrap tabular-nums">{signedDuration(row.original.gained)}</span> },
  { accessorKey: "average", sortFn: "basic", header: ({ column }) => <SortHeader column={column}>Average / day</SortHeader>, cell: ({ row }) => <span className="whitespace-nowrap font-medium tabular-nums">{dailyRate(row.original.average)}</span> },
];

function DailyTable({ days }: { days: SpeedupDay[] }) {
  const [sorting, setSorting] = useState<SortingState>([{ id: "date", desc: true }]);
  const table = useTable({ features, data: days, columns, state: { sorting }, onSortingChange: setSorting,
    initialState: { pagination: { pageSize: 10, pageIndex: 0 } } });
  return <div className="min-w-0 space-y-3">
    <div className="overflow-hidden rounded-lg border border-border">
      <Table aria-label="Daily speedup statistics">
        <TableCaption className="sr-only">Speedup stock, net change and daily average by date</TableCaption>
        <TableHeader>{table.getHeaderGroups().map(group => <TableRow key={group.id}>
          {group.headers.map(header => <TableHead key={header.id} aria-sort={header.column.getIsSorted() === "asc" ? "ascending" : header.column.getIsSorted() === "desc" ? "descending" : "none"}>
            {header.isPlaceholder ? null : <table.FlexRender header={header} />}
          </TableHead>)}
        </TableRow>)}</TableHeader>
        <TableBody>{table.getRowModel().rows.length ? table.getRowModel().rows.map(row => <TableRow key={row.id}>
          {row.getAllCells().map(cell => <TableCell key={cell.id}><table.FlexRender cell={cell} /></TableCell>)}
        </TableRow>) : <TableRow><TableCell colSpan={columns.length} className="h-24 text-center text-muted-foreground">Save your first snapshot to establish a starting point.</TableCell></TableRow>}</TableBody>
      </Table>
    </div>
    {days.length > 0 && <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
      <p>{days.length} recorded {days.length === 1 ? "day" : "days"} · Page {table.state.pagination.pageIndex + 1} of {table.getPageCount()}</p>
      <div className="flex gap-2">
        <Button variant="outline" size="sm" onClick={() => table.previousPage()} disabled={!table.getCanPreviousPage()}>Previous</Button>
        <Button variant="outline" size="sm" onClick={() => table.nextPage()} disabled={!table.getCanNextPage()}>Next</Button>
      </div>
    </div>}
  </div>;
}

export function SpeedupStats({ snapshots }: { snapshots: SpeedupSnapshot[] }) {
  const [category, setCategory] = useState<SpeedupStatType>("all");
  const days = useMemo(() => speedupDailyStats(snapshots, category), [snapshots, category]);
  const first = snapshots.at(-1);
  const startingStock = first ? category === "all" ? SPEEDUP_TYPES.reduce((sum, { id }) => sum + first.minutes[id], 0) : first.minutes[category] : null;
  const latest = days[0];
  return <Card className="min-w-0 gap-4 p-5 sm:p-6">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div><h2 className="text-lg font-semibold">Daily speedup stats</h2><p className="mt-1 text-xs text-muted-foreground">Starting stock is excluded from gains and averages.</p></div>
      <div className="space-y-1.5">
        <Label htmlFor="speedup-stat-type">Speedup type</Label>
        <Select value={category} onValueChange={value => setCategory(value as SpeedupStatType)}>
          <SelectTrigger id="speedup-stat-type" className="w-44"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">All speedups</SelectItem>{SPEEDUP_TYPES.map(({ id, label }) => <SelectItem key={id} value={id}>{label}</SelectItem>)}</SelectContent>
        </Select>
      </div>
    </div>
    <dl className="grid gap-3 rounded-lg bg-muted/50 p-4 sm:grid-cols-3">
      <div><dt className="text-xs text-muted-foreground">Starting stock</dt><dd className="mt-1 text-lg font-semibold tabular-nums">{startingStock === null ? "—" : speedupDuration(startingStock)}</dd></div>
      <div><dt className="text-xs text-muted-foreground">Net gain since start</dt><dd className="mt-1 text-lg font-semibold tabular-nums">{latest ? signedDuration(latest.gained) : "—"}</dd></div>
      <div><dt className="text-xs text-muted-foreground">Average per day</dt><dd className="mt-1 text-lg font-semibold tabular-nums">{dailyRate(latest?.average ?? null)}</dd></div>
    </dl>
    <DailyTable key={category} days={days} />
    <p className="text-xs leading-relaxed text-muted-foreground">Dates use {DEFAULT_TIME_ZONE}. The first snapshot is your baseline; each date shows its last snapshot. Average = (stock − starting stock) ÷ calendar days since the start. Changes are net: using speedups reduces them. Missing dates are not estimated.</p>
  </Card>;
}
