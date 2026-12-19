import {
  SquaresFourIcon,
  ArrowsLeftRightIcon,
  PiggyBankIcon,
  ReceiptIcon,
  BankIcon,
  ChartLineUpIcon,
  TimerIcon,
  NotePencilIcon,
  FilmSlateIcon,
  ToolboxIcon,
  GearSixIcon,
} from '@phosphor-icons/react'

export const pages = {
  home: { title: 'Тойм', icon: SquaresFourIcon },
  ledger: { title: 'Гүйлгээ', icon: ArrowsLeftRightIcon },
  savings: { title: 'Хуримтлал', icon: PiggyBankIcon },
  bills: { title: 'Төлбөрүүд', icon: ReceiptIcon },
  loans: { title: 'Зээл', icon: BankIcon },
  report: { title: 'Тайлан', icon: ChartLineUpIcon },
  notes: { title: 'Тэмдэглэл', icon: NotePencilIcon },
  fasting: { title: 'Мацаг', icon: TimerIcon },
  movies: { title: 'Үзэх жагсаалт', icon: FilmSlateIcon },
  tools: { title: 'Хэрэгслүүд', icon: ToolboxIcon },
  settings: { title: 'Тохиргоо', icon: GearSixIcon },
}
export type Page = keyof typeof pages
export const allPages = Object.keys(pages) as Page[]
export const navigate = (page: Page) => {
  location.hash = page
}
export const activePage = () => allPages.find((page) => location.hash === '#' + page) ?? 'home'
