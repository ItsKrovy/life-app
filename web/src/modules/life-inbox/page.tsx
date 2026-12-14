import { Link } from "@tanstack/react-router";
import { Check, ClipboardCopy, Inbox, RefreshCw, Terminal } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { getQuickCommandCatalog } from "@/lib/quick-command/functions";
import { LIFE_INBOX_DATA_PATH, QUICK_COMMAND_DATA_PATH } from "@/lib/storage-protocol";
import { registerDocumentRefresh } from "@/lib/sync-registry";
import { DEFAULT_TIME_ZONE } from "@/lib/timezone";
import type { ModulePageProps } from "@/modules/types";
import { getLifeInbox, updateLifeInbox } from "./lib/functions";
import {
  SYSTEM_MESSAGE_DESTINATIONS, SYSTEM_MESSAGE_SEVERITIES, TRACKING_REMINDER_MAX_HOURS, TRACKING_REMINDER_MIN_HOURS,
  type LifeInboxMutation, type LifeInboxPage as InboxPage, type SystemMessage, type SystemMessageSeverity,
} from "./lib/types";

type Catalog = Awaited<ReturnType<typeof getQuickCommandCatalog>>;

const moduleLabels: Record<string, string> = {
  spend: "Зарлага",
  electricity: "Цахилгаан",
  subscriptions: "Төлбөр",
  savings: "Хадгаламж",
  status: "Төлөв",
  fasting: "Мацаг",
  notes: "Тэмдэглэл",
  movies: "Үзэх жагсаалт",
  finance: "Санхүү",
  gaming: "Тоглоом",
  ai: "AI",
  system: "Life App",
};
const severityLabels = {
  info: "Мэдээлэл", success: "Амжилттай", warning: "Анхааруулга", critical: "Яаралтай",
};
const severityStyles = {
  info: "text-muted-foreground",
  success: "text-emerald-700 dark:text-emerald-300",
  warning: "text-amber-700 dark:text-amber-300",
  critical: "text-destructive",
};
const statusLabels: Record<string, string> = {
  pending: "Хүлээгдэж байна", sending: "Илгээж байна", completed: "Гүйцэтгэсэн",
  failed: "Амжилтгүй", rejected: "Татгалзсан",
};
const sourceLabels: Record<string, string> = {
  "android-notification": "Android мэдэгдэл",
  "android-inbox": "Android Inbox",
  "web-inbox": "Вэб Inbox",
};
const dateFormat = new Intl.DateTimeFormat("mn-MN", {
  dateStyle: "medium", timeStyle: "short", timeZone: DEFAULT_TIME_ZONE,
});

function stamp(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? dateFormat.format(date) : value;
}

function CopyCommand({ value }: { value: string }) {
  const [feedback, setFeedback] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setFeedback("Хуулсан");
    } catch {
      setFeedback("Текстээ сонгоод гараар хуулна уу.");
    }
  }
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <code className="break-all rounded bg-muted px-2 py-1 text-sm">{value}</code>
      <Button type="button" variant="outline" size="icon" aria-label={`${value} командыг хуулах`} onClick={() => void copy()}>
        {feedback === "Хуулсан" ? <Check /> : <ClipboardCopy />}
      </Button>
      <span role="status" className="text-xs text-muted-foreground">{feedback}</span>
    </div>
  );
}

function ReminderSettings({ value, save, pending }: {
  value: InboxPage["reminder"];
  save: (enabled: boolean, hours: number) => Promise<boolean>;
  pending: boolean;
}) {
  const [enabledDraft, setEnabledDraft] = useState<boolean>();
  const [hoursDraft, setHoursDraft] = useState<string>();
  const enabled = enabledDraft ?? value.enabled;
  const hours = hoursDraft ?? String(value.hours);
  const dirty = enabled !== value.enabled || hours !== String(value.hours);
  return (
    <Card>
      <CardHeader><CardTitle>Бүртгэл унтраалттай үеийн сануулга</CardTitle></CardHeader>
      <CardContent>
        <form className="space-y-3" onSubmit={async event => {
          event.preventDefault();
          if (await save(enabled, Number(hours))) {
            setEnabledDraft(undefined);
            setHoursDraft(undefined);
          }
        }}>
          <p className="text-sm text-muted-foreground">Зарлагын бүртгэл сонгосон хугацаанд унтраалттай байвал Life Inbox-д сануулна.</p>
          <div className="flex items-center gap-2">
            <Switch id="tracking-reminder" checked={enabled} onCheckedChange={setEnabledDraft} disabled={pending} />
            <Label htmlFor="tracking-reminder">Сануулах</Label>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="tracking-hours">Хугацаа, цагаар</Label>
              <Input id="tracking-hours" type="number" min={TRACKING_REMINDER_MIN_HOURS} max={TRACKING_REMINDER_MAX_HOURS} required value={hours}
                onChange={event => setHoursDraft(event.target.value)} disabled={pending} className="w-28" />
            </div>
            <Button type="submit" disabled={pending || !dirty}>Хадгалах</Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function MessageCard({ message, pending, update }: {
  message: SystemMessage;
  pending: boolean;
  update: (data: LifeInboxMutation) => Promise<boolean>;
}) {
  const actionOperation = useRef<string | null>(null);
  return (
    <Card>
      <CardHeader className="gap-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          <span className={severityStyles[message.severity]}>{severityLabels[message.severity]}</span>
          <span className="text-muted-foreground">{moduleLabels[message.module] ?? message.module}</span>
          <time className="text-muted-foreground" dateTime={message.createdAt}>{stamp(message.createdAt)}</time>
          {message.readAt === null && <span className="font-medium text-primary">Шинэ</span>}
        </div>
        <CardTitle className="break-words text-lg">{message.title}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="whitespace-pre-wrap break-words text-sm">{message.body}</p>
        {message.source && <p className="text-xs text-muted-foreground">{sourceLabels[message.source] ?? message.source}</p>}
        <div className="flex flex-wrap gap-2">
          {(message.actions ?? []).map(action => {
            if (action.id === "open-module" && SYSTEM_MESSAGE_DESTINATIONS.includes(action.module)) {
              return <Button key={action.id} variant="outline" size="sm" asChild>
                <Link to="/$module" params={{ module: action.module }}>{action.label}</Link>
              </Button>;
            }
            if (action.id === "enable-tracking") {
              return <Button key={action.id} variant="outline" size="sm" disabled={pending}
                onClick={() => {
                  actionOperation.current ??= crypto.randomUUID().replaceAll("-", "");
                  void update({ version: 1, kind: "action", messageId: message.id, action: action.id, operationId: actionOperation.current });
                }}>
                {action.label}
              </Button>;
            }
            return null;
          })}
          <Button variant="ghost" size="sm" disabled={pending}
            onClick={() => void update({ version: 1, kind: "read", messageId: message.id, read: message.readAt === null })}>
            {message.readAt === null ? "Уншсанаар тэмдэглэх" : "Уншаагүй болгох"}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function Filter({ label, value, options, onChange, disabled }: {
  label: string;
  value: string;
  options: Record<string, string>;
  onChange: (value: string) => void;
  disabled: boolean;
}) {
  return <Select value={value} onValueChange={onChange} disabled={disabled}>
    <SelectTrigger aria-label={label}><SelectValue /></SelectTrigger>
    <SelectContent>
      <SelectItem value="all">{label}</SelectItem>
      {Object.entries(options).map(([id, title]) => <SelectItem value={id} key={id}>{title}</SelectItem>)}
    </SelectContent>
  </Select>;
}

function InboxView() {
  const [messageModule, setModule] = useState("all");
  const [severity, setSeverity] = useState<SystemMessageSeverity | "all">("all");
  const [data, setData] = useState<InboxPage>();
  const [reminder, setReminder] = useState<InboxPage["reminder"]>();
  const [modules, setModules] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const request = useRef(0);
  const busyRef = useRef(false);
  const pageCount = useRef(1);

  const load = useCallback(async (cursor?: string) => {
    const id = ++request.current;
    setLoading(true);
    setError("");
    try {
      const fetchPage = (after?: string) => getLifeInbox({ data: {
        messageModule: messageModule === "all" ? undefined : messageModule,
        severity: severity === "all" ? undefined : severity,
        cursor: after,
      } });
      const fresh = await fetchPage(cursor);
      const messages = new Map(fresh.messages.map(message => [message.id, message]));
      let nextCursor = fresh.nextCursor;
      if (!cursor) {
        for (let i = 1; i < pageCount.current && nextCursor && id === request.current; i++) {
          const page = await fetchPage(nextCursor);
          for (const message of page.messages) messages.set(message.id, message);
          nextCursor = page.nextCursor;
        }
      }
      if (id !== request.current) return;
      setReminder(fresh.reminder);
      setModules(fresh.modules);
      if (cursor) pageCount.current++;
      setData(current => {
        if (!cursor || !current) return { ...fresh, messages: [...messages.values()], nextCursor };
        const combined = new Map(current.messages.map(message => [message.id, message]));
        for (const [messageId, message] of messages) combined.set(messageId, message);
        return { ...fresh, messages: [...combined.values()], nextCursor };
      });
    } catch {
      if (id === request.current) setError("Life Inbox-г шинэчилж чадсангүй. Дахин оролдоно уу.");
    } finally {
      if (id === request.current) setLoading(false);
    }
  }, [messageModule, severity]);

  useEffect(() => {
    void load();
    const unregister = registerDocumentRefresh(LIFE_INBOX_DATA_PATH, () => load());
    return () => {
      unregister();
      request.current++;
    };
  }, [load]);

  async function update(input: LifeInboxMutation): Promise<boolean> {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(true);
    setFeedback("");
    setError("");
    try {
      const result = await updateLifeInbox({ data: input });
      if (!result.ok) {
        setError(result.message ?? "Үйлдлийг хийж чадсангүй.");
        return false;
      }
      if (result.message) setFeedback(result.message);
      await load();
      return true;
    } catch {
      setError("Үйлдлийг хийж чадсангүй. Дахин оролдоно уу.");
      return false;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  function resetPages() {
    request.current++;
    pageCount.current = 1;
    setData(undefined);
  }

  return <div className="space-y-5">
    <div className="flex flex-wrap items-center gap-2">
      <Filter label="Бүх хэсэг" value={messageModule} disabled={busy}
        options={Object.fromEntries([...new Set([...modules, ...(messageModule === "all" ? [] : [messageModule])])]
          .map(id => [id, moduleLabels[id] ?? id]))}
        onChange={value => { resetPages(); setModule(value); }} />
      <Filter label="Бүх түвшин" value={severity} options={severityLabels} disabled={busy}
        onChange={value => {
          resetPages();
          setSeverity(SYSTEM_MESSAGE_SEVERITIES.find(option => option === value) ?? "all");
        }} />
      {data && <p className="text-sm text-muted-foreground">{data.unreadCount} уншаагүй</p>}
      <Button type="button" variant="outline" size="sm" className="ml-auto" disabled={loading} onClick={() => void load()}>
        <RefreshCw /> Шинэчлэх
      </Button>
    </div>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {feedback && <p role="status" className="text-sm">{feedback}</p>}
    {loading && !data && <p role="status" className="text-sm text-muted-foreground">Уншиж байна…</p>}
    {data && <>
      {data.messages.length === 0 && <p className="rounded-lg border border-dashed p-5 text-sm text-muted-foreground">Харуулах мэдэгдэл алга.</p>}
      <ul aria-label="Life Inbox мэдэгдлүүд" className="space-y-3">
        {data.messages.map(message => <li key={message.id}><MessageCard message={message} pending={busy} update={update} /></li>)}
      </ul>
      {data.nextCursor && <Button type="button" variant="outline" disabled={loading}
        onClick={() => void load(data.nextCursor ?? undefined)}>Өмнөх мэдэгдлүүд</Button>}
    </>}
    {reminder && <ReminderSettings value={reminder} pending={busy}
      save={(enabled, hours) => update({ version: 1, kind: "reminder", enabled, hours })} />}
  </div>;
}

function CommandView() {
  const [data, setData] = useState<Catalog>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const request = useRef(0);
  const load = useCallback(async () => {
    const id = ++request.current;
    setLoading(true);
    setError("");
    try {
      const fresh = await getQuickCommandCatalog();
      if (id === request.current) setData(fresh);
    } catch {
      if (id === request.current) setError("Командын мэдээллийг уншиж чадсангүй.");
    } finally {
      if (id === request.current) setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load();
    const unregister = registerDocumentRefresh(QUICK_COMMAND_DATA_PATH, load);
    return () => { unregister(); request.current++; };
  }, [load]);
  return <div className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-semibold">Командын лавлах</h2>
      <Button type="button" variant="outline" size="sm" disabled={loading} onClick={() => void load()}><RefreshCw /> Шинэчлэх</Button>
    </div>
    {loading && !data && <p role="status" className="text-sm text-muted-foreground">Уншиж байна…</p>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {data && <>
      <ul className="grid gap-3 md:grid-cols-2">
        {data.commands.map(command => <li key={command.code}>
          <Card className="h-full">
            <CardHeader>
              <CardTitle><code>{command.code}</code> · {command.name}</CardTitle>
              <p className="text-xs text-muted-foreground">{command.available ? "Ашиглах боломжтой" : "Одоогоор боломжгүй"}</p>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <p>{command.description}</p>
              <p className="text-muted-foreground">{command.aliases.join(", ")}</p>
              <code className="block break-words">{command.usage}</code>
              {command.examples.map(value => <CopyCommand key={value} value={value} />)}
            </CardContent>
          </Card>
        </li>)}
      </ul>
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Командын түүх</h2>
        <p className="text-sm text-muted-foreground">Бүрэн оруулсан текстийг тухайн Android төхөөрөмжийн түүхээс харна.</p>
        {data.history.length === 0 && <p className="text-sm text-muted-foreground">Команд бүртгэгдээгүй байна.</p>}
        <ul className="divide-y rounded-lg border">
          {data.history.map(entry => <li key={entry.operationId} className="space-y-1 p-3 text-sm">
            <code className="block break-words">{entry.command}</code>
            <p className="text-muted-foreground">
              {statusLabels[entry.status] ?? entry.status} · {stamp(entry.submittedAt)} · {sourceLabels[entry.source] ?? entry.source}
            </p>
            {entry.executedAt && <p className="text-muted-foreground">Гүйцэтгэсэн {stamp(entry.executedAt)}</p>}
            {entry.message && <p>{entry.message}</p>}
            <code className="break-all text-xs text-muted-foreground">{entry.operationId}</code>
          </li>)}
        </ul>
      </section>
    </>}
  </div>;
}

export function LifeInboxPage({ segments }: ModulePageProps) {
  const isCommands = segments[0] === "commands";
  return (
    <div className="mx-auto w-full max-w-4xl space-y-5 p-4 sm:p-6">
      <h1 className="text-2xl font-semibold tracking-tight">Life Inbox</h1>
      <nav aria-label="Life Inbox хэсгүүд" className="flex flex-wrap gap-2">
        <Button variant={isCommands ? "ghost" : "secondary"} asChild>
          <Link to="/$module" params={{ module: "life-inbox" }} aria-current={isCommands ? undefined : "page"}>
            <Inbox /> Мэдэгдэл
          </Link>
        </Button>
        <Button variant={isCommands ? "secondary" : "ghost"} asChild>
          <Link to="/$module/$" params={{ module: "life-inbox", _splat: "commands" }} aria-current={isCommands ? "page" : undefined}>
            <Terminal /> Шуурхай команд
          </Link>
        </Button>
      </nav>
      {isCommands ? <CommandView /> : <InboxView />}
    </div>
  );
}
