import { useLayoutEffect, useRef, type KeyboardEvent } from 'react'
import { Dialog } from './Dialog'

// ↵ is ignored for this long after the dialog opens, so the keypress that opened it doesn't answer it.
const ARMING = 400

/**
 * Yes/no dialog: ↵ confirms, Esc cancels. `careful` adds a red warning under the detail (for what can't be undone
 * across several accounts). `waiting` disables yes while what it is about is still being counted. ↵ is ignored when
 * held down or pressed right after opening.
 */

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
  // Layout effect: focus lands before first paint, so ↵ pressed as the dialog appears reaches yes.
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
