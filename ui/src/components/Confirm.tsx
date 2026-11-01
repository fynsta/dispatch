import { useLayoutEffect, useRef, type KeyboardEvent } from 'react'
import { Dialog } from './Dialog'

/**
 * A question with two answers, asked in a dialog of its own: ↵ answers yes, Esc no. `careful`, for what can't be taken
 * back across several accounts, is a warning in red under the detail, the title red too. `waiting`, while what it is about
 * is still being counted, holds yes back. Yes takes no ↵ held down or pressed in its first moment, which was meant for
 * what opened it.
 */
// How long after it opens yes takes no ↵.
const ARMING = 400

export function Confirm({
  title,
  detail,
  confirm,
  cancel,
  danger,
  careful,
  waiting = false,
  onConfirm,
  onClose,
}: {
  title: string
  detail: string
  confirm: string
  cancel: string
  danger?: boolean
  careful?: string
  waiting?: boolean
  onConfirm: () => void
  onClose: () => void
}) {
  const yes = useRef<HTMLButtonElement>(null)
  const opened = useRef(Date.now())
  // Before it shows, so that ↵ pressed as it does answers it.
  useLayoutEffect(() => yes.current?.focus(), [waiting])

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Enter' && (e.repeat || Date.now() - opened.current < ARMING)) return e.preventDefault()
    if (e.key !== 'Escape') return
    e.preventDefault()
    e.stopPropagation()
    onClose()
  }

  return (
    <Dialog high alert className={careful ? 'sheet confirm careful' : 'sheet confirm'} label={title} onClose={onClose} onKeyDown={onKeyDown}>
      <h2>{title}</h2>
      <p className="muted">{detail}</p>
      {careful && <p className="warning">{careful}</p>}
      <div className="confirm-actions">
        <button className="ghost" onClick={onClose}>
          {cancel} <kbd>Esc</kbd>
        </button>
        <button
          ref={yes}
          className={danger ? 'ghost danger' : 'primary'}
          disabled={waiting}
          onClick={() => {
            onClose()
            onConfirm()
          }}
        >
          {confirm} <kbd>↵</kbd>
        </button>
      </div>
    </Dialog>
  )
}
