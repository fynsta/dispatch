import { useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { Dialog } from './Dialog'

// ↵ is ignored for this long after the dialog opens, so the keypress that opened it doesn't answer it.
const ARMING = 400

/**
 * One answer to an `Ask`. `main` marks the one that starts focused, so ↵ gives it (else the last, and with no answers the
 * primary button among its children); `key` is a letter
 * that gives it from anywhere in the dialog; `run` is left out for an answer that only closes.
 */
export type Answer = { label: string; key?: string; danger?: boolean; main?: boolean; run?: () => void }

/**
 * A question in a dialog, with its answers as buttons. Esc, or `cancel` where it is named, closes it with no answer and
 * calls `onCancel`; an answer closes it, then runs. `careful` adds a red warning under the detail (for what can't be
 * undone across several accounts). `waiting` disables the main answer while what it is about is still being counted.
 * ↵ is ignored when held down or pressed right after opening.
 */
export function Ask({
  title,
  icon,
  detail,
  children,
  answers,
  cancel,
  careful,
  waiting = false,
  className = '',
  onCancel,
  onClose,
}: {
  title: string
  icon?: ReactNode
  detail?: string
  children?: ReactNode
  answers: Answer[]
  cancel?: string
  careful?: string
  waiting?: boolean
  className?: string
  onCancel?: () => void
  onClose: () => void
}) {
  const main = answers.find((a) => a.main) ?? answers.at(-1)
  const focused = useRef<HTMLButtonElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const opened = useRef(Date.now())
  // Layout effect: focus lands before first paint, so ↵ pressed as the dialog appears reaches the main answer.
  useLayoutEffect(() => (focused.current ?? heading.current?.parentElement?.querySelector<HTMLButtonElement>('button.primary'))?.focus(), [waiting])

  const dismiss = () => (onCancel?.(), onClose())
  const give = (answer: Answer) => (onClose(), answer.run?.())

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Enter' && (e.repeat || Date.now() - opened.current < ARMING)) return e.preventDefault()
    const keyed = !e.metaKey && !e.ctrlKey && !e.altKey && answers.find((a) => a.key?.toLowerCase() === e.key.toLowerCase())
    if (e.key === 'Escape') dismiss()
    else if (keyed) give(keyed)
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <Dialog high alert className={['sheet confirm', careful && 'confirm-careful', className].filter(Boolean).join(' ')} label={title} onClose={dismiss} onKeyDown={onKeyDown}>
      <h2 ref={heading}>
        {icon}
        {icon && ' '}
        {title}
      </h2>
      {detail && <p className="muted">{detail}</p>}
      {children}
      {careful && <p className="warning">{careful}</p>}
      <div className="confirm-actions">
        {cancel && (
          <button className="ghost" onClick={dismiss}>
            {cancel} <kbd>Esc</kbd>
          </button>
        )}
        {answers.map((answer) => (
          <button
            key={answer.label}
            ref={answer === main ? focused : undefined}
            className={answer.danger ? 'ghost danger' : answer === main ? 'primary' : 'ghost'}
            disabled={answer === main && waiting}
            onClick={() => give(answer)}
          >
            {answer.label}
            {(answer.key || answer === main) && (
              <>
                {' '}
                <kbd>{answer.key ?? '↵'}</kbd>
              </>
            )}
          </button>
        ))}
      </div>
    </Dialog>
  )
}

/** A yes/no `Ask`: ↵ confirms, Esc cancels. */
export function Confirm({
  confirm,
  danger,
  onConfirm,
  ...ask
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
  return <Ask {...ask} answers={[{ label: confirm, danger, run: onConfirm }]} />
}
