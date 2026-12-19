import { Link, useRouterState } from "@tanstack/react-router";
import {
  LayoutGrid,
  ArrowRightLeft,
  ChartSpline,
  Inbox,
  Wallet,
  PiggyBank,
  Landmark,
  ReceiptText,
  NotebookPen,
  Clapperboard,
  Timer,
  CloudSun,
  Gamepad2,
  Settings,
  Sparkles,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

export const spaceGroupLabels = { finance: "Санхүү", personal: "Хувийн", utilities: "Хэрэгслүүд" } as const;
export type SpaceGroup = keyof typeof spaceGroupLabels;

export const spaceDestinations: {
  id: string;
  title: string;
  description: string;
  group: SpaceGroup;
  icon: LucideIcon;
}[] = [
  {
    id: "finance",
    title: "Зарлага",
    description: "Төсөв, гүйлгээ, дүн шинжилгээ",
    group: "finance",
    icon: Wallet,
  },
  {
    id: "savings",
    title: "Хадгаламж",
    description: "Хадгаламж, хүү, хуримтлалын зорилго",
    group: "finance",
    icon: PiggyBank,
  },
  {
    id: "loans",
    title: "Зээл",
    description: "Үлдэгдэл, төлөх хугацаа, төлөлтийн түүх",
    group: "finance",
    icon: Landmark,
  },
  {
    id: "subscriptions",
    title: "Төлбөрүүд",
    description: "Захиалга, удахгүй төлөх төлбөр",
    group: "finance",
    icon: ReceiptText,
  },
  {
    id: "notes",
    title: "Тэмдэглэл",
    description: "Хувийн тэмдэглэл, хийх ажлын жагсаалт",
    group: "personal",
    icon: NotebookPen,
  },
  {
    id: "movies",
    title: "Үзэх жагсаалт",
    description: "Үзэх кино, цувралын жагсаалт",
    group: "personal",
    icon: Clapperboard,
  },
  {
    id: "fasting",
    title: "Мацаг",
    description: "Мацгийн хугацаа, зорилго, түүх",
    group: "personal",
    icon: Timer,
  },
  {
    id: "ai",
    title: "AI",
    description: "Хадгаламжийн санал, санхүүгийн тойм",
    group: "utilities",
    icon: Sparkles,
  },
  {
    id: "status",
    title: "Хэрэгслүүд",
    description: "Цаг агаар, халаагуурын хуваарь",
    group: "utilities",
    icon: CloudSun,
  },
  {
    id: "electricity",
    title: "Цахилгааны хэрэглээ",
    description: "Тоолуурын заалт, өдрийн дундаж, сарын хэрэглээ",
    group: "utilities",
    icon: Zap,
  },
  {
    id: "life-inbox",
    title: "Life Inbox",
    description: "Мэдэгдэл, шуурхай командын лавлах ба түүх",
    group: "utilities",
    icon: Inbox,
  },
  {
    id: "gaming",
    title: "Тоглоом",
    description: "Rise of Kingdoms-ийн жанжин, хэрэгсэл, хурдасгуур",
    group: "utilities",
    icon: Gamepad2,
  },
];

export function SpaceNavigation({
  collapsed = false,
  onNavigate,
}: {
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [, current, segment] = pathname.split("/");
  const spendingLink = (path: string, title: string, Icon: LucideIcon) => {
    const active = current === "spend" && segment === path;
    return (
      <Link
        to="/$module/$"
        params={{ module: "spend", _splat: path }}
        onClick={onNavigate}
        title={collapsed ? title : undefined}
        aria-label={title}
        className={cn("v2-nav-link", active && "active", path === "settings" && "space-settings")}
        aria-current={active ? "page" : undefined}
      >
        <Icon size={19} />
        <span className="space-nav-label">{title}</span>
      </Link>
    );
  };
  return (
    <nav aria-label="Таны хэсгүүд" className="space-navigation">
      <Link
        to="/"
        className={cn("v2-nav-link", pathname === "/" && "active")}
        aria-current={pathname === "/" ? "page" : undefined}
        aria-label="Тойм"
        title={collapsed ? "Тойм" : undefined}
        onClick={onNavigate}
      >
        <LayoutGrid size={19} />
        <span className="space-nav-label">Тойм</span>
      </Link>
      {(["finance", "personal", "utilities"] as const).map((group) => (
        <div className="space-nav-group" key={group}>
          <p className="v2-nav-label">{spaceGroupLabels[group]}</p>
          {spaceDestinations
            .filter((item) => item.group === group)
            .map((item) => {
              const active =
                current === item.id ||
                (item.id === "finance" &&
                  current === "spend" &&
                  !["transactions", "analytics", "settings"].includes(segment));
              return (
                <Link
                  key={item.id}
                  to="/$module"
                  params={{ module: item.id }}
                  onClick={onNavigate}
                  aria-label={item.title}
                  title={collapsed ? item.title : undefined}
                  className={cn("v2-nav-link", active && "active")}
                  aria-current={active ? "page" : undefined}
                >
                  <item.icon size={19} />
                  <span className="space-nav-label">{item.title}</span>
                </Link>
              );
            })}
          {group === "finance" && (
            <>
              {spendingLink("transactions", "Гүйлгээ", ArrowRightLeft)}
              {spendingLink("analytics", "Тайлан", ChartSpline)}
            </>
          )}
        </div>
      ))}
      {spendingLink("settings", "Тохиргоо", Settings)}
    </nav>
  );
}
