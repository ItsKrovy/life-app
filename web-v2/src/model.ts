// A closed, fictional ledger for exploring the UI. No accounts, API clients or document keys.
export const categories = ['Хоол', 'Хүнс', 'Унаа', 'Худалдан авалт', 'Кофе', 'Үйлчилгээ', 'Бусад'] as const
export type Category = (typeof categories)[number] | 'Орлого' | 'Төлбөр' | 'Хуримтлал' | 'Зээл'
export type Entry = {
  id: string
  title: string
  category: Category
  amount: number
  day: number
  time: string
  target?: string
}
export type Item = { id: string; name: string; amount: number; due: number }
export type Goal = { id: string; name: string; saved: number; target: number }
export type Note = { id: string; text: string; done: boolean }
export type Model = {
  today: string
  limit: number
  entries: Entry[]
  bills: Item[]
  loans: Item[]
  goals: Goal[]
  notes: Note[]
  movies: Note[]
  read: boolean
  dark: boolean
  hidden: boolean
  fastStart: number | null
  fastHours: number
  fastHistory: number[]
  heater: { start: string; end: string; on: boolean }
  reading: number
  speedups: number
}
export const id = () => crypto.randomUUID()
export const money = (amount: number) => amount.toLocaleString('en-US') + ' ₮'
export const isSpending = (entry: Entry) => entry.amount < 0 && entry.category !== 'Хуримтлал'
export const total = (rows: Entry[]) => rows.reduce((sum, entry) => sum + entry.amount, 0)
export const spending = (rows: Entry[]) => Math.abs(total(rows.filter(isSpending)))
export const balance = (model: Model) => opening + total(model.entries)
export const paid = (model: Model, key: string) => -total(model.entries.filter((e) => e.target === key))
export const remaining = (model: Model, item: Item) => item.amount - paid(model, item.id)
export const upcoming = (model: Model) =>
  model.bills.filter((b) => remaining(model, b) > 0).sort((a, b) => a.due - b.due)

const days = ['Ням', 'Даваа', 'Мягмар', 'Лхагва', 'Пүрэв', 'Баасан', 'Бямба']
export function dateAt(today: string, offset = 0) {
  const date = new Date(today + 'T00:00:00Z')
  date.setUTCDate(date.getUTCDate() + offset)
  return date
}
export function dateLabel(today: string, offset = 0, full = false) {
  const date = dateAt(today, offset)
  const day = date.getUTCDate()
  const month = date.getUTCMonth() + 1
  return full
    ? date.getUTCFullYear() + ' оны ' + month + '-р сарын ' + day + ', ' + days[date.getUTCDay()] + ' гараг'
    : month + '-р сарын ' + day
}
export const timeNow = () =>
  new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ulaanbaatar' })
export const timeSpan = (seconds: number) =>
  [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((n) => String(n).padStart(2, '0'))
    .join(':')

const merchants: [string, Category][] = [
  ['Номин супермаркет', 'Хүнс'],
  ['UBCab', 'Унаа'],
  ['Café Bene', 'Кофе'],
  ['Өдрийн хоол', 'Хоол'],
  ['Интерном', 'Худалдан авалт'],
  ['Засвар үйлчилгээ', 'Үйлчилгээ'],
  ['E-Mart', 'Хүнс'],
]
const history = [
  34000, 78000, 44500, 51200, 26500, 63000, 81500, 42500, 31000, 49000, 69000, 24000, 52000, 42000, 98000,
  22500, 66500, 31800, 48900, 90000, 52500, 68800, 115000, 22000, 47200, 65500, 24500, 82000, 37000, 44000,
  65000, 35400, 51000, 78100, 28500, 34000, 52500, 72000, 46700, 22400, 95600, 68000, 35500, 49500, 65000,
  39800, 85200, 71000, 38400, 92500, 54300, 82800, 60000, 24500, 73500, 41800, 96500, 54600, 78200,
]
const ledger: Entry[] = (
  [
    { id: 'cafe', title: 'Tom N Toms', category: 'Кофе', amount: -12500, day: 0, time: '13:20' },
    { id: 'taxi', title: 'UBCab', category: 'Унаа', amount: -8500, day: 0, time: '10:45' },
    { id: 'store', title: 'Номин супермаркет', category: 'Хүнс', amount: -27000, day: 0, time: '09:12' },
    { id: 'salary', title: 'Цалин', category: 'Орлого', amount: 3200000, day: -1, time: '16:00' },
    {
      id: 'studio',
      title: 'Зураг төслийн ажил',
      category: 'Орлого',
      amount: 1250000,
      day: -12,
      time: '18:30',
    },
    ...history.map((amount, i) => {
      const [title, category] = merchants[i % merchants.length]
      return { id: 'm' + i, title, category, amount: -amount, day: i - history.length, time: '12:30' }
    }),
  ] satisfies Entry[]
).sort((a, b) => b.day - a.day || b.time.localeCompare(a.time))
const opening = 4286500 - total(ledger)
export function seed(): Model {
  return {
    today: new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Ulaanbaatar' }),
    limit: 75000,
    entries: ledger,
    bills: [
      { id: 'netflix', name: 'Netflix', amount: 31900, due: 1 },
      { id: 'spotify', name: 'Spotify Premium', amount: 17900, due: 3 },
      { id: 'internet', name: 'Univision', amount: 59900, due: 5 },
      { id: 'phone', name: 'Гар утас', amount: 25000, due: 9 },
      { id: 'wifi', name: 'Цахилгаан', amount: 53200, due: 12 },
    ],
    loans: [{ id: 'laptop', name: 'Зөөврийн компьютер', amount: 870000, due: 15 }],
    goals: [
      { id: 'trip', name: 'Япон руу аялах', saved: 3250000, target: 5000000 },
      { id: 'fund', name: 'Яаралтай үеийн нөөц', saved: 1800000, target: 3000000 },
      { id: 'home', name: 'Шинэ байр', saved: 9200000, target: 25000000 },
    ],
    notes: [
      { id: 'gift', text: 'Төрсөн өдрийн бэлэг авах', done: false },
      { id: 'book', text: 'Номын сан орох', done: false },
      { id: 'gym', text: 'Дасгал хийх', done: true },
    ],
    movies: [
      { id: 'night', text: 'Одтой шөнө', done: false },
      { id: 'summer', text: 'Хөвсгөлийн зун', done: true },
    ],
    hidden: false,
    dark: false,
    read: false,
    fastStart: null,
    fastHours: 16,
    fastHistory: [57600, 49500],
    heater: { start: '18:00', end: '23:00', on: true },
    reading: 1285,
    speedups: 48,
  }
}

export const sessionKey = 'life-web-v2:fictional:1'
export function loadDemo(): Model {
  try {
    const saved = sessionStorage.getItem(sessionKey)
    if (saved) return JSON.parse(saved)
  } catch {
    /* A blocked tab store still allows a temporary preview. */
  }
  return seed()
}
export const weather = (today: string) =>
  [-22, -16, -4, 8, 15, 21, 24, 19, 13, 4, -9, -15][dateAt(today).getUTCMonth()]
