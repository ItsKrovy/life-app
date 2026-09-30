import clsx from 'clsx'
import { ChevronDown } from 'lucide-react'
import { useId, type ReactNode } from 'react'
import { usePersistedOpen } from '../hooks/usePersistedOpen'

interface CollapsibleProps {
  storageKey: string
  className?: string
  header: ReactNode
  children?: ReactNode
  defaultOpen?: boolean
}

export function Collapsible({
  storageKey,
  className,
  header,
  children,
  defaultOpen = true,
}: CollapsibleProps) {
  const [open, setOpen] = usePersistedOpen(storageKey, defaultOpen)
  const bodyId = useId()
  const hasBody = children != null && children !== false

  return (
    <div className={clsx(className, !open && 'collapsed')}>
      <button
        type="button"
        className="collapse-toggle"
        aria-expanded={open}
        aria-controls={hasBody ? bodyId : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        {header}
        {hasBody && (
          <ChevronDown className="collapse-chevron" size={18} aria-hidden />
        )}
      </button>
      {hasBody && (
        <div
          id={bodyId}
          className="collapse-body"
          inert={!open || undefined}
          aria-hidden={!open}
        >
          <div className="collapse-body-inner">{children}</div>
        </div>
      )}
    </div>
  )
}
