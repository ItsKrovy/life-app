import { CATEGORIES, getSpendCategories, type AppData, type AppSettings, type Category, type Expense } from '../types'

export function canEditExpenseCategory(expense: Expense): boolean {
  return typeof expense.category === "string" && expense.category.length > 0
    && (!expense.kind || expense.kind === "spend") && !expense.bet && !expense.billId
    && !expense.billOccurrenceId && expense.category !== "savings" && expense.category !== "self_tax";
}

export function normalizeRemark(value: string): string {
  return value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase()
}

const validId = (id: string) => /^[a-z][a-z0-9_-]{0,79}$/.test(id) && id !== 'savings' && id !== 'self_tax'

/** Ignore malformed imported settings without losing the default catalog. */
export function normalizeCategories(raw: unknown): Category[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const categories = new Map<string, Category>()
  for (const value of raw) {
    if (!value || typeof value !== 'object') continue
    const item = value as Partial<Category>
    if (typeof item.id !== 'string' || !validId(item.id) || categories.has(item.id) ||
      typeof item.label !== 'string' || !item.label.trim()) continue
    const quickCommandAliases = [...new Set((Array.isArray(item.quickCommandAliases) ? item.quickCommandAliases : [])
      .filter((alias): alias is string => typeof alias === 'string')
      .map((alias) => normalizeRemark(alias).slice(0, 60)).filter(Boolean))].slice(0, 20)
    categories.set(item.id, {
      id: item.id,
      label: item.label.trim().slice(0, 60),
      emoji: typeof item.emoji === 'string' && item.emoji.trim() ? item.emoji.trim().slice(0, 16) : '📦',
      color: typeof item.color === 'string' && /^#[0-9a-f]{6}$/i.test(item.color) ? item.color : '#64748b',
      smsRemarks: [...new Set((Array.isArray(item.smsRemarks) ? item.smsRemarks : [])
        .filter((remark): remark is string => typeof remark === 'string')
        .map((remark) => normalizeRemark(remark).slice(0, 120)).filter(Boolean))].slice(0, 100),
      ...(quickCommandAliases.length ? { quickCommandAliases } : {}),
    })
  }
  return [...categories.values()]
}

/** Longest literal fragment wins; ties use the stable category ID. */
export function categoryForSmsRemarks(settings: AppSettings, remarks: string): string {
  const text = normalizeRemark(remarks)
  let best = { id: 'other', length: 0 }
  for (const category of getSpendCategories(settings)) {
    for (const raw of category.smsRemarks ?? []) {
      const fragment = normalizeRemark(raw)
      if (fragment && text.includes(fragment) &&
        (fragment.length > best.length || (fragment.length === best.length && category.id < best.id))) {
        best = { id: category.id, length: fragment.length }
      }
    }
  }
  return best.id
}

export function saveCategory(data: AppData, input: Category): AppData {
  if (!validId(input.id)) throw new Error('Энэ ангилалыг засварлах боломжгүй.')
  if (!input.label.trim() || input.label.trim().length > 60) throw new Error('60 хүртэлх тэмдэгт бүхий ангиллын нэрийг оруулна уу.')
  if (!input.emoji.trim() || input.emoji.trim().length > 16) throw new Error('16 хүртэлх тэмдэгт бүхий дүрсийг оруулна уу.')
  if (!/^#[0-9a-f]{6}$/i.test(input.color)) throw new Error('Зөв ангилалын өнгийг сонгоно уу.')
  const remarks = input.smsRemarks ?? []
  if (remarks.length > 100 || remarks.some((remark) => remark.length > 120)) throw new Error('100 хүртэл тэмдэглэл, тус бүр нь 120 хүртэл тэмдэгт ашиглана.')
  const aliases = input.quickCommandAliases ?? []
  if (aliases.length > 20 || aliases.some((alias) => alias.length > 60)) throw new Error('20 хүртэл товч нэр оруулна уу. Тус бүр 60 хүртэл тэмдэгттэй байна.')
  const category = normalizeCategories([input])![0]!
  const current = getSpendCategories(data.settings)
  for (const other of current) {
    if (other.id === category.id) continue
    if (normalizeRemark(other.label) === normalizeRemark(category.label)) throw new Error('Энэ нэртэй ангиллын аль хэдийн байдаг.')
    if (other.smsRemarks?.some((remark) => category.smsRemarks?.includes(normalizeRemark(remark)))) {
      throw new Error(`Санамж бичгийг аль хэдийн оноосон ${other.label}. Эхлээд тэндээс хасах.`)
    }
    const otherNames = [other.id, other.label, ...(other.quickCommandAliases ?? [])].map(normalizeRemark)
    const label = normalizeRemark(category.label)
    if (other.quickCommandAliases?.includes(label) || category.quickCommandAliases?.some((alias) => otherNames.includes(alias))) {
      throw new Error(`Товч командын нэр ${other.label} ангилалтай давхцаж байна.`)
    }
  }
  const categories = current.some((item) => item.id === category.id)
    ? current.map((item) => item.id === category.id ? category : item)
    : [...current, category]
  return { ...data, settings: { ...data.settings, categories } }
}

export function deleteCategory(data: AppData, id: string): AppData {
  if (CATEGORIES.some((category) => category.id === id)) throw new Error('Урьдчилсан ангиллыг өөрчилж болно, гэхдээ устгах боломжгүй.')
  if (data.bankCategoryLabels?.some((label) => label.category === id))
    throw new Error('Энэ ангиллаар банкны гүйлгээг тэмдэглэдэг. Нэрээ өөрчлөх эсвэл эхлээд эдгээр тэмдэглэлийг өөрчлөх.')
  if ([...data.expenses, ...data.archives.flatMap((archive) => archive.expenses)].some((expense) => expense.category === id)) {
    throw new Error('Энэ ангилалд одоогийн эсвэл өнгөрсөн циклүүдийн зардал байдаг. Үүний оронд нэрийг нь өөрчлөх эсвэл SMS тэмдэглэлийг устгах.')
  }
  return { ...data, settings: { ...data.settings, categories: getSpendCategories(data.settings).filter((category) => category.id !== id) } }
}
