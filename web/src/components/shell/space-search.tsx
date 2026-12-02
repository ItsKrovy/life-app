import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowUpRight, CircleDollarSign, CloudSun, Dice5, Flame, Gift, GraduationCap, PiggyBank, ReceiptText, Search, Wallet } from "lucide-react";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { spaceDestinations, spaceGroupLabels } from "./space-navigation";

type SearchDestination = (typeof spaceDestinations)[number] & {
  segment?: string;
  keywords?: string;
};

const destinations: SearchDestination[] = [
  ...spaceDestinations,
  {
    id: "spend", segment: "transactions", title: "Гүйлгээ",
    description: "Зарлага · Банкны гүйлгээ, зарлага", group: "finance",
    keywords: "баримт төлбөр гүйлгээний түүх receipts payments history", icon: ReceiptText,
  },
  {
    id: "spend", segment: "betting", title: "Бооцоо",
    description: "Зарлага · Бооцооны үр дүн, татан авалт", group: "finance",
    keywords: "бет мөрий бооцооны түүх bets betting gambling",
    icon: Dice5,
  },
  {
    id: "spend", segment: "wishlist", title: "Авах жагсаалт",
    description: "Зарлага · Steam-ийн хямдрал, хуримтлалын зорилго", group: "finance",
    keywords: "тоглоомын хөнгөлөлтийн сануулга", icon: Gift,
  },
  {
    id: "spend", segment: "salary-logs", title: "Цалингийн бүртгэл",
    description: "Зарлага · Цалингийн тооцоо, орлого", group: "finance",
    keywords: "цалин буух өдөр орлого хөлс salary payday income", icon: CircleDollarSign,
  },
  {
    id: "ai", segment: "savings", title: "Сарын хадгаламжийн төлөвлөгөө",
    description: "AI · Цалингаа хэрхэн хуваарилахаа төлөвлөх", group: "utilities",
    keywords: "хадгаламжийн хуваарилалт · цалин payday", icon: PiggyBank,
  },
  {
    id: "ai", segment: "finance-overview", title: "Санхүүгийн тойм",
    description: "AI · Хадгалсан тойм, имэйл тайлан", group: "utilities",
    keywords: "имэйлийн шинжилгээний зардал", icon: Wallet,
  },
  {
    id: "korean", segment: "grades", title: "Солонгос хэлний дүн",
    description: "Солонгос хэл · Долоо хоногийн дүн бүртгэх, харах", group: "personal",
    keywords: "хичээлийн үр дүнгийн оноо", icon: GraduationCap,
  },
  {
    id: "status", segment: "electric-heater-schedule", title: "Халаагуурын хуваарь",
    description: "Хэрэгслүүд · Асаах, унтраах хуваарь харах", group: "utilities",
    keywords: "халаалт дулаан таймер heater heating timer", icon: Flame,
  },
  {
    id: "status", segment: "weather", title: "Цаг агаар",
    description: "Хэрэгслүүд · Улаанбаатарын цаг агаар", group: "utilities",
    keywords: "температур хэм temperature", icon: CloudSun,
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
        <button type="button" className="space-search-trigger" aria-label="Хэсгүүдээс хайх" aria-keyshortcuts="Control+K Meta+K">
          <Search size={16} aria-hidden="true" />
          <span>Хуудас хайх…</span>
          <kbd>Ctrl / ⌘ K</kbd>
        </button>
      </DialogTrigger>
      <DialogContent className="space-command" onOpenAutoFocus={(event) => {
        event.preventDefault();
        inputRef.current?.focus();
      }}>
        <DialogTitle>Хуудас хайх</DialogTitle>
        <DialogDescription>Сумтай товчоор үр дүнг сонгож, Enter дарж нээнэ.</DialogDescription>
        <Command label="Очих хуудас хайх" filter={rankDestination} vimBindings={false} onKeyDown={openSelectedPage} className="space-search-command">
          <div className="space-search-input">
            <Search size={18} aria-hidden="true" />
            <CommandInput ref={inputRef} placeholder="Гүйлгээ, цалин, халаагуур гэж хайгаарай…" />
          </div>
          <CommandList label="Тохирох хуудсууд" className="space-search-results">
            <CommandEmpty className="space-search-empty">
              <span role="status">Хуудас олдсонгүй.</span>
            </CommandEmpty>
            {destinations.map(({ id, segment, icon: Icon, title, description, keywords, group }) => (
              <CommandItem key={title} value={title} keywords={[`${id} ${segment ?? ""} ${keywords ?? ""}`, `${description} ${spaceGroupLabels[group]}`]} asChild>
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
