import { useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { Coins, Gem, Gift, Plus, Trash2, TreePine, Wheat } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DEFAULT_TIME_ZONE } from "@/lib/timezone";
import { FORT_REWARDS, FORT_REWARD_SAMPLE_SIZE, type FortRally } from "./lib/fort-rewards";
import { addFortRally, gamingStore, removeFortRally } from "./lib/store";

const numberFormat = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });
const rallyTime = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short", timeZone: DEFAULT_TIME_ZONE });
const resourceStyles = {
  wood: { Icon: TreePine, color: "bg-orange-500/10 text-orange-700 dark:text-orange-300" },
  stone: { Icon: Gem, color: "bg-slate-500/10 text-slate-700 dark:text-slate-300" },
  food: { Icon: Wheat, color: "bg-lime-500/10 text-lime-700 dark:text-lime-300" },
  gold: { Icon: Coins, color: "bg-amber-500/10 text-amber-700 dark:text-amber-300" },
};

function LogFortRally() {
  const [chests, setChests] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const input = useRef<HTMLInputElement>(null);

  function submit(event: FormEvent) {
    event.preventDefault();
    const failure = addFortRally(chests);
    setError(failure ?? "");
    setMessage(failure ? "" : "Rally added.");
    input.current?.focus();
    if (!failure) setChests("");
  }

  return <Card className="gap-4 p-5 sm:p-6">
    <h2 className="flex items-center gap-2 text-lg font-semibold"><Gift className="size-5 text-amber-700 dark:text-amber-300" />Log a fort rally</h2>
    <form onSubmit={submit} noValidate className="space-y-2">
      <Label htmlFor="fort-chests">Chests earned</Label>
      <div className="flex flex-wrap items-center gap-2">
        <Input ref={input} id="fort-chests" value={chests} onChange={event => {
          setChests(event.target.value);
          setError("");
          setMessage("");
        }} inputMode="numeric" placeholder="e.g. 70" autoComplete="off" required
          aria-invalid={Boolean(error)} aria-describedby={error ? "fort-chest-error" : undefined}
          className="h-10 min-w-24 flex-1" />
        <Button type="submit" className="h-10"><Plus />Log rally</Button>
      </div>
      {error && <p id="fort-chest-error" role="alert" className="text-sm text-destructive">{error}</p>}
      <p role="status" className="text-sm text-muted-foreground empty:sr-only">{message}</p>
    </form>
  </Card>;
}

function DeleteRally({ rally }: { rally: FortRally }) {
  const date = rallyTime.format(rally.recordedAt);
  return <Dialog>
    <DialogTrigger asChild>
      <Button variant="ghost" size="icon" aria-label={`Remove rally from ${date}`}><Trash2 /></Button>
    </DialogTrigger>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>Remove this fort rally?</DialogTitle>
        <DialogDescription>The rally from {date} will be removed from your reward totals.</DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <DialogClose asChild><Button variant="outline">Cancel</Button></DialogClose>
        <DialogClose asChild><Button variant="destructive" onClick={() => removeFortRally(rally.id)}>Remove rally</Button></DialogClose>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

export function FortRewardsPage() {
  const data = useSyncExternalStore(gamingStore.subscribe, gamingStore.get, gamingStore.getServer);
  const rallies = data.fortRallies ?? [];
  const totalChests = rallies.reduce((sum, rally) => sum + rally.chests, 0);
  const metrics = [
    { label: "Rallies", value: numberFormat.format(rallies.length) },
    { label: "Chests", value: numberFormat.format(totalChests) },
    { label: "Chests per rally", value: rallies.length ? numberFormat.format(totalChests / rallies.length) : "—" },
  ];

  return <div className="space-y-5">
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.65fr)]">
      <LogFortRally />
      <Card className="gap-4 p-5 sm:p-6">
        <h2 className="text-lg font-semibold">All-time fort rewards</h2>
        <dl aria-label="Farming totals" className="grid grid-cols-3 gap-2 rounded-xl border border-border bg-muted/40 p-3 sm:gap-3 sm:p-4">
          {metrics.map(({ label, value }) => <div key={label} className="min-w-0 space-y-1">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="break-words text-lg font-semibold tabular-nums sm:text-xl">{value}</dd>
          </div>)}
        </dl>
        <dl aria-label="Estimated resources" className="grid grid-cols-2 gap-2 sm:gap-3">
          {FORT_REWARDS.map(({ id, label, payout, sampleDrops }) => {
            const { Icon, color } = resourceStyles[id];
            const estimate = totalChests * (payout * sampleDrops / FORT_REWARD_SAMPLE_SIZE);
            return <div key={id} className="min-w-0 rounded-xl border border-border p-3 sm:p-4">
              <dt className="flex items-center gap-2 text-xs font-medium text-muted-foreground sm:text-sm">
                <span className={`grid size-7 shrink-0 place-items-center rounded-md ${color}`}><Icon className="size-4" /></span>
                {label}
              </dt>
              <dd className="mt-2 break-words text-lg font-semibold tabular-nums sm:text-2xl">{numberFormat.format(estimate)}</dd>
            </div>;
          })}
        </dl>
        <p className="text-xs text-muted-foreground">Resource totals are estimated from a {FORT_REWARD_SAMPLE_SIZE}-chest sample. Actual drops vary.</p>
      </Card>
    </div>
    <Card className="gap-3 p-5 sm:p-6">
      <h2 className="text-lg font-semibold">Rally history</h2>
      {rallies.length ? <ul aria-label="Fort rally history" className="divide-y divide-border">
        {rallies.map(rally => <li key={rally.id} className="flex items-center gap-3 py-2">
          <div className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
            <time dateTime={new Date(rally.recordedAt).toISOString()} className="text-sm text-muted-foreground">{rallyTime.format(rally.recordedAt)}</time>
            <span className="break-all text-sm font-medium tabular-nums">{numberFormat.format(rally.chests)} {rally.chests === 1 ? "chest" : "chests"}</span>
          </div>
          <DeleteRally rally={rally} />
        </li>)}
      </ul> : <p className="text-sm text-muted-foreground">No rallies logged yet.</p>}
    </Card>
  </div>;
}
