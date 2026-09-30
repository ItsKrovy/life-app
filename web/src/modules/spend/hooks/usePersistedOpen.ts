import { useEffect, useState } from 'react'

export function usePersistedOpen(key: string, defaultOpen = true) {
  const [open, setOpen] = useState(() => {
    try {
      const raw = localStorage.getItem(key)
      if (raw === '0') return false
      if (raw === '1') return true
    } catch {
      // ignore quota / private-mode failures
    }
    return defaultOpen
  })

  useEffect(() => {
    try {
      localStorage.setItem(key, open ? '1' : '0')
    } catch {
      // ignore quota / private-mode failures
    }
  }, [key, open])

  return [open, setOpen] as const
}
