import { useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DataBoundary } from "@/components/ui/data-loading";
import { resolveTimeZone } from "@/lib/timezone";
import { aiStore } from "./lib/store";

export function LatestOverview() {
  return (
    <DataBoundary source={aiStore} label="Таны хамгийн сүүлийн үеийн товч танилцуулгыг татаж байна…" layout="list">
      <OverviewCard />
    </DataBoundary>
  );
}

function OverviewCard() {
  const { overview } = useSyncExternalStore(aiStore.subscribe, aiStore.get, aiStore.getServer);
  const storage = useSyncExternalStore(aiStore.subscribeStorage, aiStore.getStorage, aiStore.getServerStorage);
  if (!overview) {
    return <p className="text-sm text-muted-foreground">Санхүүгийн ерөнхий үзэл баримтлал хадгалагдаагүй байна.</p>;
  }

  const start = new Intl.DateTimeFormat("mn-MN", { dateStyle: "medium", timeZone: "UTC" })
    .format(new Date(`${overview.start}T00:00:00Z`));
  const cutoff = new Intl.DateTimeFormat("mn-MN", { dateStyle: "medium", timeStyle: "short", timeZone: resolveTimeZone(overview.timezone) })
    .format(new Date(overview.cutoff));
  const hasAnalysis = overview.sections.length > 0;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Хамгийн сүүлд хадгалагдсан ерөнхий мэдээ</CardTitle>
        <p className="text-sm text-muted-foreground">
          <time dateTime={overview.start}>{start}</time> дамжуулан <time dateTime={overview.cutoff}>{cutoff}</time>
        </p>
        {storage.error && storage.status !== "loading" && (
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground" role="status">
            Хадгалсан тоймыг шинэчилж чадсангүй.
            <Button variant="outline" size="sm" onClick={() => void aiStore.refresh()}>Дахин оролдох</Button>
          </div>
        )}
      </CardHeader>
      <CardContent className="space-y-5 text-sm">
        {overview.sections.map(({ title, paragraphs }) => (
          <section key={title} className="space-y-2">
            <h3 className="font-semibold">{title}</h3>
            {paragraphs.map((paragraph, index) => <p key={index} className="break-words leading-relaxed text-muted-foreground">{paragraph}</p>)}
          </section>
        ))}
        <details open={!hasAnalysis}>
          <summary className="cursor-pointer font-medium">Бүрэн тайлан</summary>
          <p className="mt-3 whitespace-pre-wrap break-words leading-relaxed text-muted-foreground">{overview.reportText}</p>
        </details>
      </CardContent>
    </Card>
  );
}
