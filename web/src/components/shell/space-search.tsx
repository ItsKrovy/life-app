import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowUpRight, CircleDollarSign, CloudSun, Flame, Gift, GraduationCap, PiggyBank, ReceiptText, Search, Wallet } from "lucide-react";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { spaceDestinations } from "./space-navigation";

type SearchDestination = (typeof spaceDestinations)[number] & {
  segment?: string;
  keywords?: string;
};

const destinations: SearchDestination[] = [
  ...spaceDestinations,
  {
    id: "spend", segment: "transactions", title: "Transactions",
    description: "Spending · Bank activity and expenses", group: "Finance",
    keywords: "receipts payments history", icon: ReceiptText,
  },
  {
    id: "spend", segment: "wishlist", title: "Wishlist",
    description: "Spending · Steam sales and savings goals", group: "Finance",
    keywords: "games discounts reminders", icon: Gift,
  },
  {
    id: "spend", segment: "salary-logs", title: "Salary Logs",
    description: "Spending · Salary estimates and deposits", group: "Finance",
    keywords: "payday paychecks income wages", icon: CircleDollarSign,
  },
  {
    id: "ai", segment: "savings", title: "Monthly savings plan",
    description: "AI · Plan how to split each payday", group: "Utilities",
    keywords: "contributions allocations", icon: PiggyBank,
  },
  {
    id: "ai", segment: "finance-overview", title: "Finance Overview",
    description: "AI · Saved overview and email reports", group: "Utilities",
    keywords: "email analysis spending", icon: Wallet,
  },
  {
    id: "korean", segment: "grades", title: "Korean grades",
    description: "Korean · Record and review weekly scores", group: "Personal",
    keywords: "lessons results marks", icon: GraduationCap,
  },
  {
    id: "status", segment: "electric-heater-schedule", title: "Heater schedule",
    description: "Utilities · Check scheduled on and off times", group: "Utilities",
    keywords: "heating timer", icon: Flame,
  },
  {
    id: "status", segment: "weather", title: "Weather",
    description: "Utilities · Ulaanbaatar forecast", group: "Utilities",
    keywords: "temperature", icon: CloudSun,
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

export function SpaceSearch() {
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    function onShortcut(event: globalThis.KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k" && !event.isComposing) {
        event.preventDefault();
        if (event.repeat) return;
        setOpen((value) => !value);
      }
    }

    window.addEventListener("keydown", onShortcut);
    return () => window.removeEventListener("keydown", onShortcut);
  }, []);

  function openSelectedPage(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Enter" || event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    // cmdk moves the active option. Activate its TanStack link through the same
    // route used for clicks and taps.
    const results = event.currentTarget.querySelectorAll<HTMLAnchorElement>('a[role="option"]');
    const selected = Array.from(results).find((result) => result.getAttribute("aria-selected") === "true");
    (selected ?? results[0])?.click();
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button type="button" className="space-search-trigger" aria-label="Search your spaces" aria-keyshortcuts="Control+K Meta+K">
          <Search size={16} aria-hidden="true" />
          <span>Jump to a page…</span>
          <kbd>Ctrl / ⌘ K</kbd>
        </button>
      </DialogTrigger>
      <DialogContent className="space-command" onOpenAutoFocus={(event) => {
        event.preventDefault();
        inputRef.current?.focus();
      }}>
        <DialogTitle>Jump to a page</DialogTitle>
        <DialogDescription>Use the arrow keys to browse results and Enter to open a page.</DialogDescription>
        <Command label="Search destinations" filter={rankDestination} vimBindings={false} onKeyDown={openSelectedPage} className="space-search-command">
          <div className="space-search-input">
            <Search size={18} aria-hidden="true" />
            <CommandInput ref={inputRef} placeholder="Try transactions, salary, or heater…" />
          </div>
          <CommandList label="Matching pages" className="space-search-results">
            <CommandEmpty className="space-search-empty">
              <span role="status">No pages found.</span>
            </CommandEmpty>
            {destinations.map(({ id, segment, icon: Icon, title, description, keywords, group }) => (
              <CommandItem key={title} value={title} keywords={[keywords ?? "", `${description} ${group}`]} asChild>
                <Link
                  {...(segment
                    ? { to: "/$module/$", params: { module: id, _splat: segment } } as const
                    : { to: "/$module", params: { module: id } } as const)}
                  onClick={() => setOpen(false)}
                  className="space-search-result"
                  tabIndex={-1}
                >
                  <Icon size={20} aria-hidden="true" />
                  <span><strong>{title}</strong><small>{description}</small></span>
                  <ArrowUpRight size={16} aria-hidden="true" />
                </Link>
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
