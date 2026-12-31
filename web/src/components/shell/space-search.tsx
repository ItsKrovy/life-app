import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Link } from "@tanstack/react-router";
import {
  ArrowUpRight,
  ChartSpline,
  Settings,
  CircleDollarSign,
  CloudSun,
  Flame,
  Gift,
  PiggyBank,
  ReceiptText,
  Search,
  Wallet,
} from "lucide-react";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import {
  describeTransaction,
  TransactionSummary,
  transactionLabel,
  useLedgerRows,
} from "@/modules/finance/transaction-details";
import { spaceDestinations, spaceGroupLabels } from "./space-navigation";

type SearchDestination = (typeof spaceDestinations)[number] & {
  segment?: string;
  keywords?: string;
};

const destinations: SearchDestination[] = [
  ...spaceDestinations,
  {
    id: "spend",
    segment: "analytics",
    title: "Тайлан",
    description: "Зарлага · Дүн шинжилгээ",
    group: "finance",
    keywords: "reports chart график",
    icon: ChartSpline,
  },
  {
    id: "spend",
    segment: "settings",
    title: "Тохиргоо",
    description: "Зарлага · Өдрийн хязгаар, тохиргоо",
    group: "finance",
    icon: Settings,
  },
  {
    id: "spend",
    segment: "transactions",
    title: "Гүйлгээ",
    description: "Зарлага · Банкны гүйлгээ, зарлага",
    group: "finance",
    keywords: "баримт төлбөр гүйлгээний түүх receipts payments history",
    icon: ReceiptText,
  },
  {
    id: "spend",
    segment: "wishlist",
    title: "Авах жагсаалт",
    description: "Зарлага · Steam-ийн хямдрал, хуримтлалын зорилго",
    group: "finance",
    keywords: "тоглоомын хөнгөлөлтийн сануулга",
    icon: Gift,
  },
  {
    id: "spend",
    segment: "salary-logs",
    title: "Цалингийн бүртгэл",
    description: "Зарлага · Цалингийн тооцоо, орлого",
    group: "finance",
    keywords: "цалин буух өдөр орлого хөлс salary payday income",
    icon: CircleDollarSign,
  },
  {
    id: "ai",
    segment: "savings",
    title: "Сарын хадгаламжийн төлөвлөгөө",
    description: "AI · Цалингаа хэрхэн хуваарилахаа төлөвлөх",
    group: "utilities",
    keywords: "хадгаламжийн хуваарилалт · цалин payday",
    icon: PiggyBank,
  },
  {
    id: "ai",
    segment: "finance-overview",
    title: "Санхүүгийн тойм",
    description: "AI · Хадгалсан тойм, имэйл тайлан",
    group: "utilities",
    keywords: "имэйлийн шинжилгээний зардал",
    icon: Wallet,
  },
  {
    id: "status",
    segment: "electric-heater-schedule",
    title: "Халаагуурын хуваарь",
    description: "Хэрэгслүүд · Асаах, унтраах хуваарь харах",
    group: "utilities",
    keywords: "халаалт дулаан таймер heater heating timer",
    icon: Flame,
  },
  {
    id: "status",
    segment: "weather",
    title: "Цаг агаар",
    description: "Хэрэгслүүд · Улаанбаатарын цаг агаар",
    group: "utilities",
    keywords: "температур хэм temperature",
    icon: CloudSun,
  },
];

function words(text: string) {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

function rankDestination(title: string, query: string, [keywords = "", details = ""]: string[] = []) {
  const terms = words(query);
  if (!terms.length || words(title).join(" ") === terms.join(" ")) return 1;

  const matches = (text: string) => {
    const candidates = words(text);
    return terms.every((term) => candidates.some((word) => word.startsWith(term)));
  };
  if (matches(title)) return 0.75;
  if (matches(`${title} ${keywords}`)) return 0.5;
  return matches(`${title} ${keywords} ${details}`) ? 0.25 : 0;
}

function TransactionResults({ query, select }: { query: string; select: (id: string) => void }) {
  const { rows, settings, refunds } = useLedgerRows();
  const results = [];
  for (const row of rows) {
    const { title, category } = transactionLabel(row, settings, refunds);
    const keywords = [title, [category, row.bank?.amount ?? row.amount, row.date].join(" ")];
    if (!rankDestination(title, query, keywords)) continue;
    const { amount } = describeTransaction(row, settings, refunds);
    results.push(
      <CommandItem key={row.id} value={"#" + results.length} keywords={keywords} asChild>
        <button type="button" className="space-search-result" tabIndex={-1} onClick={() => select(row.id)}>
          <ReceiptText size={20} aria-hidden="true" />
          <span>
            <strong>{title}</strong>
            <small>
              {category} · {row.date}
            </small>
          </span>
          <b>{amount}</b>
        </button>
      </CommandItem>,
    );
    if (results.length === 8) break;
  }
  return results;
}

export function SpaceSearch() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [transaction, setTransaction] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    function onShortcut(event: globalThis.KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k" && !event.isComposing) {
        event.preventDefault();
        if (event.repeat) return;
        setTransaction(null);
        setQuery("");
        setOpen((value) => !value);
      }
    }

    window.addEventListener("keydown", onShortcut);
    return () => window.removeEventListener("keydown", onShortcut);
  }, []);

  function openSelectedPage(event: KeyboardEvent<HTMLDivElement>) {
    if (
      event.key !== "Enter" ||
      event.defaultPrevented ||
      event.nativeEvent.isComposing ||
      event.keyCode === 229
    )
      return;
    event.preventDefault();
    // Use the same handler for keyboard, pointer and touch selections.
    const results = event.currentTarget.querySelectorAll<HTMLElement>('[role="option"]');
    const selected = Array.from(results).find((result) => result.getAttribute("aria-selected") === "true");
    (selected ?? results[0])?.click();
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setQuery("");
        setTransaction(null);
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <button
          type="button"
          className="space-search-trigger"
          aria-label="Хэсгүүдээс хайх"
          aria-keyshortcuts="Control+K Meta+K"
        >
          <Search size={16} aria-hidden="true" />
          <span>Хайх</span>
          <kbd>Ctrl K</kbd>
        </button>
      </DialogTrigger>
      <DialogContent
        className="space-command"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          inputRef.current?.focus();
        }}
      >
        {transaction ? (
          <TransactionSummary id={transaction} onClose={() => setOpen(false)} />
        ) : (
          <>
            <DialogTitle>Хуудас хайх</DialogTitle>
            <DialogDescription>Сумтай товчоор үр дүнг сонгож, Enter дарж нээнэ.</DialogDescription>
            <Command
              label="Очих хуудас хайх"
              filter={rankDestination}
              vimBindings={false}
              onKeyDown={openSelectedPage}
              className="space-search-command"
            >
              <div className="space-search-input">
                <Search size={18} aria-hidden="true" />
                <CommandInput
                  ref={inputRef}
                  value={query}
                  onValueChange={setQuery}
                  placeholder="Гүйлгээ, цалин, халаагуур гэж хайгаарай…"
                />
              </div>
              <CommandList label="Тохирох хуудсууд" className="space-search-results">
                <CommandEmpty className="space-search-empty">
                  <span role="status">Хуудас олдсонгүй.</span>
                </CommandEmpty>
                {destinations.map(({ id, segment, icon: Icon, title, description, keywords, group }) => (
                  <CommandItem
                    key={title}
                    value={title}
                    keywords={[
                      `${id} ${segment ?? ""} ${keywords ?? ""}`,
                      `${description} ${spaceGroupLabels[group]}`,
                    ]}
                    asChild
                  >
                    <Link
                      {...(segment
                        ? ({ to: "/$module/$", params: { module: id, _splat: segment } } as const)
                        : ({ to: "/$module", params: { module: id } } as const))}
                      onClick={() => setOpen(false)}
                      className="space-search-result"
                      tabIndex={-1}
                    >
                      <Icon size={20} aria-hidden="true" />
                      <span>
                        <strong>{title}</strong>
                        <small>{description}</small>
                      </span>
                      <ArrowUpRight size={16} aria-hidden="true" />
                    </Link>
                  </CommandItem>
                ))}
                {open && query.trim().length >= 2 && words(query).length > 0 && (
                  <TransactionResults query={query} select={setTransaction} />
                )}
              </CommandList>
            </Command>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
