import * as Dialog from '@radix-ui/react-dialog'
import { ArrowRight, X } from 'lucide-react'
import { useRef, type ReactNode } from 'react'
import type { Space } from './model'

export function TextLink({ to, children }: { to: Space; children: ReactNode }) {
  return <a className="text-link" href={`#${to}`}>{children}<ArrowRight size={15} aria-hidden="true" /></a>
}

export function PageTitle({ number, label, title, description, action }: { number: string; label: string; title: string; description: string; action?: ReactNode }) {
  return <header className="workspace-title">
    <div><p className="eyebrow"><span>{number}</span><i />{label}</p><h1>{title}<em>.</em></h1><p>{description}</p></div>
    {action}
  </header>
}

export function Modal({ title, description, close, children, restoreFocus }: { title: string; description: string; close: () => void; children: ReactNode; restoreFocus?: () => void }) {
  const content = useRef<HTMLDivElement>(null)
  return <Dialog.Root open onOpenChange={open => { if (!open) close() }}>
    <Dialog.Portal><Dialog.Overlay className="modal-overlay" />
      <Dialog.Content ref={content} className="modal-content" onOpenAutoFocus={event => {
        const field = content.current?.querySelector<HTMLElement>('[data-initial-focus]')
        if (field) { event.preventDefault(); field.focus() }
      }} onCloseAutoFocus={event => { if (restoreFocus && !document.querySelector('.modal-content')) { event.preventDefault(); restoreFocus() } }}>
        <Dialog.Close asChild><button className="icon-button modal-close" aria-label="Close dialog"><X size={20} /></button></Dialog.Close>
        <Dialog.Title className="modal-title">{title}</Dialog.Title><Dialog.Description className="modal-description">{description}</Dialog.Description>
        {children}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <p className="empty-state">{children}</p>
}

export function ProgressStrip({ value, segments = 25 }: { value: number; segments?: number }) {
  return <div className="progress-strip" role="progressbar" aria-label="Cycle progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value)}>
    {Array.from({ length: segments }, (_, index) => <span key={index} data-on={index < Math.round(value / 100 * segments)} />)}
  </div>
}
