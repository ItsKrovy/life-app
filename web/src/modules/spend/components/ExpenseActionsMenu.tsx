import { MoreHorizontal } from 'lucide-react'
import { useEffect, useId, useRef, type ReactNode } from 'react'

export function ExpenseActionsMenu({ label, open, onOpenChange, children }: {
  label: string
  open: boolean
  onOpenChange: (open: boolean) => void
  children: ReactNode
}) {
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const id = useId()

  useEffect(() => {
    if (!open) return
    const dismiss = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) onOpenChange(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      onOpenChange(false)
      trigger.current?.focus()
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('keydown', escape)
    }
  }, [open, onOpenChange])

  return (
    <div className="expense-actions" ref={root} onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) onOpenChange(false)
    }}>
      <button ref={trigger} type="button" className="icon-btn expense-menu-trigger"
        aria-label={`Дэлгэрэнгүй арга хэмжээ: ${label}`} aria-expanded={open} aria-controls={open ? id : undefined}
        onClick={() => onOpenChange(!open)}>
        <MoreHorizontal size={20} />
      </button>
      {open && (
        <div className="expense-action-menu" id={id} role="group" aria-label={`Үйл ажиллагаа: ${label}`}
          onClick={(event) => {
            if ((event.target as Element).closest('button:not(:disabled)')) {
              onOpenChange(false)
              trigger.current?.focus()
            }
          }}>
          {children}
        </div>
      )}
    </div>
  )
}
