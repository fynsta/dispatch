import { useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { classes } from '../classes'
import { Dialog } from './Dialog'

const ARMING = 400

export const heldEnter = (e: KeyboardEvent) => e.key === 'Enter' && e.repeat

export type Answer = { label: string; key?: string; danger?: boolean; main?: boolean; run?: () => void }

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
  useLayoutEffect(() => void (focused.current ?? heading.current?.parentElement?.querySelector<HTMLButtonElement>('button.primary'))?.focus(), [waiting])

  const dismiss = () => (onCancel?.(), onClose())
  const give = (answer: Answer) => (onClose(), answer.run?.())

  function onKeyDown(e: KeyboardEvent) {
    if (heldEnter(e) || (e.key === 'Enter' && Date.now() - opened.current < ARMING)) return e.preventDefault()
    const keyed = !e.metaKey && !e.ctrlKey && !e.altKey && answers.find((a) => a.key?.toLowerCase() === e.key.toLowerCase())
    if (e.key === 'Escape') dismiss()
    else if (keyed) give(keyed)
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <Dialog high alert className={classes('sheet confirm', careful && 'confirm-careful', className)} label={title} onClose={dismiss} onKeyDown={onKeyDown}>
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
