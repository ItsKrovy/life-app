import { createContext, useContext } from 'react'
import type { Entry, Goal, Item, Model, Note } from './model'

export type Modal =
  | { kind: 'search' | 'budget' | 'inbox' | 'reset' | 'menu' | 'goal' | 'bill' | 'loan' }
  | { kind: 'entry'; entry?: Entry }
  | { kind: 'pay'; item: Item; loan: boolean }
  | { kind: 'save'; goal: Goal }
  | { kind: 'note'; note?: Note; movie: boolean }

type Demo = {
  data: Model
  update: (patch: Partial<Model>, feedback?: string) => void
  open: (modal: Modal | null) => void
}
export const Context = createContext<Demo | null>(null)
export function useDemo() {
  const ctx = useContext(Context)
  if (!ctx) throw new Error('Missing preview context')
  return ctx
}
