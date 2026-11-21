import { useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DataBoundary } from "@/components/ui/data-loading";
import { resolveTimeZone } from "@/lib/timezone";
import { aiStore } from "./lib/store";

export function LatestOverview() {
  return (
    <DataBoundary source={aiStore} label="Loading your latest overview…" layout="list">
      <OverviewCard />
    </DataBoundary>
  );
}

function OverviewCard() {
  const { overview } = useSyncExternalStore(aiStore.subscribe, aiStore.get, aiStore.getServer);
  const storage = useSyncExternalStore(aiStore.subscribeStorage, aiStore.getStorage, aiStore.getServerStorage);
  if (!overview) {
    return <p className="text-sm text-muted-foreground">No saved finance overview yet.</p>;
  }

  const start = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" })
    .format(new Date(`${overview.start}T00:00:00Z`));
  const cutoff = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: resolveTimeZone(overview.timezone) })
    .format(new Date(overview.cutoff));
  const hasAnalysis = overview.sections.length > 0;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Latest saved overview</CardTitle>
        <p className="text-sm text-muted-foreground">
          <time dateTime={overview.start}>{start}</time> through <time dateTime={overview.cutoff}>{cutoff}</time>
        </p>
        {storage.error && storage.status !== "loading" && (
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground" role="status">
            Couldn’t refresh the saved overview.
            <Button variant="outline" size="sm" onClick={() => void aiStore.refresh()}>Try again</Button>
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
          <summary className="cursor-pointer font-medium">Full report</summary>
          <p className="mt-3 whitespace-pre-wrap break-words leading-relaxed text-muted-foreground">{overview.reportText}</p>
        </details>
      </CardContent>
    </Card>
  );
}
