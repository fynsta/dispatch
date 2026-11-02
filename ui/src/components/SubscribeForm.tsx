import { useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import { composingKey } from '../keys'

/**
 * The palette-style form that subscribes to something by its address: the field, then what is happening, the error, or
 * `hint`. `subscribe` is given the trimmed address; its error is shown under the field.
 */
export function SubscribeForm({
  icon,
  label,
  placeholder,
  fetching,
  hint,
  subscribe,
  onClose,
}: {
  icon: ReactNode
  label: string
  placeholder: string
  fetching: string
  hint: string
  subscribe: (url: string) => Promise<void>
  onClose: () => void
}) {
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!url.trim() || busy) return
    setBusy(true)
    setError(null)
    try {
      await subscribe(url.trim())
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key !== 'Escape' || composingKey(e)) return
    e.preventDefault()
    e.stopPropagation()
    onClose()
  }

  return (
    <form className="palette" onMouseDown={(e) => e.stopPropagation()} onKeyDown={onKeyDown} onSubmit={submit}>
      <label className="palette-input">
        {icon}
        <input autoFocus aria-label={label} value={url} onChange={(e) => (setUrl(e.target.value), setError(null))} placeholder={placeholder} disabled={busy} />
      </label>
      <div className="palette-list">
        {busy ? (
          <div className="palette-item muted">
            <span className="spinner inline" /> {fetching}
          </div>
        ) : error ? (
          <div className="palette-item danger" role="alert">
            {error}
          </div>
        ) : (
          <div className="palette-item muted">{hint}</div>
        )}
      </div>
    </form>
  )
}
