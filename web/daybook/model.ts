import { BookOpen, Clapperboard, Clock3, CloudSun, Gamepad2, LayoutGrid, NotebookPen, PiggyBank, ReceiptText, Settings2, Sunrise, Wallet } from 'lucide-react'

export const spaces = [
  { id: 'today', name: 'Today', icon: Sunrise, label: 'Daily briefing', href: '/' },
  { id: 'money', name: 'Money', icon: Wallet, label: 'Cash flow, cycles and daily allowance', href: '/finance · /spend' },
  { id: 'fasting', name: 'Fasting', icon: Clock3, label: 'Active timer and session history', href: '/fasting' },
  { id: 'cinema', name: 'Cinema', icon: Clapperboard, label: 'Movies and television watchlist', href: '/movies' },
  { id: 'transactions', name: 'Transactions', icon: ReceiptText, label: 'Income, expenses and transfers', href: '/spend/transactions' },
  { id: 'bills', name: 'Bills', icon: ReceiptText, label: 'Due dates and recurring payments', href: '/subscriptions' },
  { id: 'savings', name: 'Savings', icon: PiggyBank, label: 'Deposits, targets and compound growth', href: '/savings' },
  { id: 'korean', name: 'Korean', icon: BookOpen, label: 'Sentence practice and weekly grades', href: '/korean' },
  { id: 'notes', name: 'Notes', icon: NotebookPen, label: 'Quick capture and personal notes', href: '/notes' },
  { id: 'utilities', name: 'Utilities', icon: CloudSun, label: 'Weather, sensed heater status and schedule estimates', href: '/status' },
  { id: 'gaming', name: 'Gaming', icon: Gamepad2, label: 'Rise of Kingdoms commanders, gear and speedups', href: '/gaming' },
  { id: 'settings', name: 'Settings', icon: Settings2, label: 'Appearance, privacy, sync and storage', href: '/status' },
  { id: 'index', name: 'Index', icon: LayoutGrid, label: 'All workspaces', href: '' },
] as const

export type Space = typeof spaces[number]['id']
export const primarySpaces = spaces.filter(space => ['today', 'money', 'fasting', 'cinema', 'index'].includes(space.id))
export const plannedSpaces = ['savings', 'korean', 'utilities', 'gaming'] as const
export type PlannedSpace = typeof plannedSpaces[number]
export const isPlanned = (space: Space): space is PlannedSpace => plannedSpaces.some(id => id === space)

export const categoryNames = ['Food & drink', 'Transport', 'Groceries', 'Home', 'Other'] as const
export type Transaction = { id: string; title: string; category: string; amount: number; kind: 'Expense' | 'Income' | 'Transfer'; day: number; minute: number }
export const initialTransactions: Transaction[] = [
  { id: '1', title: 'Morning coffee', category: 'Food & drink', amount: 6500, kind: 'Expense', day: 21, minute: 555 },
  { id: '2', title: 'Neighborhood market', category: 'Groceries', amount: 17000, kind: 'Expense', day: 21, minute: 505 },
  { id: '3', title: 'Bus card top-up', category: 'Transport', amount: 10000, kind: 'Expense', day: 20, minute: 1060 },
  { id: '4', title: 'Lunch at the canteen', category: 'Food & drink', amount: 15000, kind: 'Expense', day: 20, minute: 765 },
  { id: '5', title: 'Transit pass', category: 'Transport', amount: 48000, kind: 'Expense', day: 19, minute: 820 },
  { id: '6', title: 'Camera repair', category: 'Other', amount: 62000, kind: 'Expense', day: 18, minute: 775 },
  { id: '7', title: 'Weekend groceries', category: 'Groceries', amount: 71500, kind: 'Expense', day: 17, minute: 670 },
  { id: '8', title: 'Freelance invoice', category: 'Work', amount: 420000, kind: 'Income', day: 17, minute: 552 },
  { id: '9', title: 'Dinner at home', category: 'Groceries', amount: 32000, kind: 'Expense', day: 16, minute: 1160 },
  { id: '10', title: 'Savings allocation', category: 'Savings', amount: 200000, kind: 'Transfer', day: 16, minute: 910 },
  { id: '11', title: 'Corner store', category: 'Groceries', amount: 18400, kind: 'Expense', day: 15, minute: 480 },
]

export type Bill = { id: string; name: string; detail: string; amount: number; day: number; time: number }
export const bills: Bill[] = [
  { id: 'storage', name: 'Cloud storage', detail: 'Subscription · monthly', amount: 11900, day: 19, time: 720 },
  { id: 'heat', name: 'October electricity', detail: 'Household · monthly', amount: 48200, day: 21, time: 1020 },
  { id: 'mobile', name: 'Mobile plan', detail: 'Phone · monthly', amount: 29000, day: 22, time: 720 },
  { id: 'internet', name: 'Home internet', detail: 'Household · monthly', amount: 42500, day: 27, time: 720 },
]

export type Film = { id: string; title: string; format: 'Film' | 'Series'; year: string; length: string; origin: string; genre: string; description: string }
export const films: Film[] = [
  { id: 'distance', title: 'The Distance Between', format: 'Film', year: '2025', length: '1h 48m', origin: 'South Korea', genre: 'Drama', description: 'Two old friends cross paths on a rainy night in Seoul. With one train left to catch, they take the long way to the station.' },
  { id: 'meridian', title: 'Meridian Station', format: 'Series', year: '2026', length: '6 episodes', origin: 'Canada', genre: 'Science fiction', description: 'A surveyor arrives at an abandoned observatory where the instruments are still tracking a signal beneath the desert.' },
  { id: 'coast', title: 'The Blue Coast', format: 'Film', year: '2024', length: '1h 36m', origin: 'Japan', genre: 'Drama', description: 'On a railway along the Seto Inland Sea, a young cartographer returns to the island she has spent years trying to map from memory.' },
]

export const initialFilmStates: Record<string, 'queue' | 'watched' | 'unsaved'> = { distance: 'queue', meridian: 'queue', coast: 'watched' }
export type FilmStates = typeof initialFilmStates
export type Fast = { start: number; goal: number }
export type FastEntry = { id: string; date: string; seconds: number; goal: number }
export const fastHistory: FastEntry[] = [
  { id: 'f1', date: '20 October', seconds: 16.2 * 3600, goal: 16 },
  { id: 'f2', date: '19 October', seconds: 15.5 * 3600, goal: 16 },
  { id: 'f3', date: '17 October', seconds: 16.75 * 3600, goal: 16 },
]

export const initialClock = 9 * 60 + 42
export const initialFast: Fast = { start: -(13 * 3600 + 27 * 60), goal: 16 }
export const mnt = (amount: number) => `₮${new Intl.NumberFormat('en-MN', { maximumFractionDigits: 2 }).format(amount)}`
export const time = (minute: number) => {
  const local = ((Math.floor(minute) % 1440) + 1440) % 1440
  return `${String(Math.floor(local / 60)).padStart(2, '0')}:${String(local % 60).padStart(2, '0')}`
}
export const duration = (seconds: number) => `${Math.floor(seconds / 3600)}h ${String(Math.floor(seconds / 60) % 60).padStart(2, '0')}m`
export const clockMinute = (elapsed: number) => initialClock + Math.floor(elapsed / 60)
export const fastEnd = (fast: Fast) => initialClock + Math.floor((fast.start + fast.goal * 3600) / 60)
export const todaySpent = (transactions: Transaction[]) => transactions.filter(tx => tx.day === 21 && tx.kind === 'Expense').reduce((sum, tx) => sum + tx.amount, 0)
export const allowance = 85000
export const balance = (transactions: Transaction[]) => 684500 - (todaySpent(transactions) - todaySpent(initialTransactions))
