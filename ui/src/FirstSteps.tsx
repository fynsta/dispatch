import { X } from 'lucide-react'

type Props = {
  /** A shortcut's first key, as it is set; undefined if it has none. */
  keyOf: (id: string) => string | undefined
  /** Whether macOS opens mail links in another app, which Dispatch then offers to take over. */
  otherMailApp: boolean
  onMakeDefault: () => void
  onClose: () => void
}

const STEPS: [ids: string[], label: string][] = [
  [['next', 'previous'], 'Down and up the list'],
  [['open'], 'Open a conversation, and U back'],
  [['done'], 'Done: out of the inbox, kept in Done'],
  [['compose'], 'Write a message'],
  [['palette'], 'Anything else, by its name'],
  [['shortcuts'], 'Every shortcut'],
]

/**
 * Over the first inbox, once the first account is added: the few keys to get around with, and an offer to open mail
 * links in Dispatch. It shows that once; × or Got it puts it away.
 */
export function FirstSteps({ keyOf, otherMailApp, onMakeDefault, onClose }: Props) {
  const steps = STEPS.map(([ids, label]) => [ids.map(keyOf).filter((key) => key !== undefined), label] as const).filter(([keys]) => keys.length)
  return (
    <section className="first-steps" aria-label="Getting around">
      <button className="icon close" title="Close" onClick={onClose}>
        <X size={15} />
      </button>
      <h3>Getting around</h3>
      <p className="muted">Everything in Dispatch works from the keyboard. These few keys go a long way:</p>
      <ul>
        {steps.map(([keys, label]) => (
          <li key={label}>
            <span className="keys">
              {keys.map((key) => (
                <kbd key={key}>{key}</kbd>
              ))}
            </span>
            {label}
          </li>
        ))}
      </ul>
      <div className="actions">
        <button className="primary" onClick={onClose}>
          Got it
        </button>
        {otherMailApp && (
          <button className="ghost" onClick={onMakeDefault}>
            Open mail links in Dispatch
          </button>
        )}
      </div>
    </section>
  )
}
