import { useEffect, useState } from 'react'

export function usePersistedValue<T extends string>(
  key: string,
  fallback: T,
  allowed: readonly T[],
) {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key)
      if (raw && (allowed as readonly string[]).includes(raw)) {
        return raw as T
      }
    } catch {
      // ignore quota / private-mode failures
    }
    return fallback
  })

  useEffect(() => {
    try {
      localStorage.setItem(key, value)
    } catch {
      // ignore quota / private-mode failures
    }
  }, [key, value])

  return [value, setValue] as const
}
