import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import { composingKey } from '../keys'
import { useListKeys } from '../listKeys'

/** Something `find` offers to subscribe to: its address, its title and, muted beside it, `note`. */
export type Choice = { url: string; title: string; note?: string }

// How long typing pauses before `find` looks at what was typed.
const PAUSE = 400

/**
 * The palette-style form that subscribes to something by its address: the field, then what is happening, the error, or
 * `hint`. `subscribe` is given the trimmed address; its error is shown under the field. With `find`, what is typed or
 * pasted is looked at once typing pauses (or on ↵): the only thing it offers is subscribed to straight away, and more
 * are listed for ↵ to subscribe to the one picked.
 */
export function SubscribeForm({
  icon,
  label,
  placeholder,
  fetching,
  hint,
  find,
  subscribe,
  onClose,
}: {
  icon: ReactNode
  label: string
  placeholder: string
  fetching: string
  hint: string
  find?: (url: string) => Promise<Choice[]>
  subscribe: (url: string) => Promise<void>
  onClose: () => void
}) {
  const [url, setUrl] = useState('')
  // How many lookups and subscriptions are under way.
  const [busy, setBusy] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [found, setFound] = useState<{ for: string; choices: Choice[] } | null>(null)
  const [index, setIndex] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const address = url.trim()
  const choices = found?.for === address ? found.choices : null
  const move = useListKeys({ count: choices?.length ?? 0, index, onIndex: setIndex, list })
  // What was typed last, so an answer about older text is dropped.
  const latest = useRef(address)
  latest.current = address
  const offering = useRef<{ for: string; done: Promise<void> } | null>(null)
  const pause = useRef<ReturnType<typeof setTimeout>>(undefined)

  /** Lists what `find` offers for `text`, or subscribes to it when it offers just one; once however often it is asked. */
  function offer(text: string) {
    clearTimeout(pause.current)
    if (offering.current?.for !== text) {
      const done = listOrSubscribe(text)
      offering.current = { for: text, done }
      // A failed lookup is asked again next time.
      done.catch(() => offering.current?.done === done && (offering.current = null))
    }
    return offering.current.done
  }

  async function listOrSubscribe(text: string) {
    const offered = await find!(text)
    if (latest.current !== text) return
    if (offered.length === 1) return subscribe(offered[0].url)
    setFound({ for: text, choices: offered })
    setIndex(0)
  }

  useEffect(() => {
    if (!find || !address || choices) return
    pause.current = setTimeout(() => attempt(() => offer(address)), PAUSE)
    return () => clearTimeout(pause.current)
  }, [address])

  async function attempt(work: () => Promise<unknown>) {
    setBusy((n) => n + 1)
    setError(null)
    try {
      await work()
    } catch (e) {
      if (latest.current === address) setError((e as Error).message)
    } finally {
      setBusy((n) => n - 1)
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    if (!address) return
    if (!find) return void (busy || attempt(() => subscribe(address)))
    if (choices) return void (busy || attempt(() => subscribe(choices[index].url)))
    void attempt(() => offer(address))
  }

  function onKeyDown(e: KeyboardEvent) {
    if (composingKey(e)) return
    if (e.key === 'Escape') onClose()
    else if (!move(e)) return
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <form className="palette" onMouseDown={(e) => e.stopPropagation()} onKeyDown={onKeyDown} onSubmit={submit}>
      <label className="palette-input">
        {icon}
        <input autoFocus aria-label={label} value={url} onChange={(e) => (setUrl(e.target.value), setError(null))} placeholder={placeholder} />
      </label>
      <div className="palette-list" ref={list} role={choices ? 'listbox' : undefined} aria-label={choices ? label : undefined}>
        {busy ? (
          <div className="palette-item muted">
            <span className="spinner inline" /> {fetching}
          </div>
        ) : error ? (
          <div className="palette-item danger" role="alert">
            {error}
          </div>
        ) : choices ? (
          choices.map((choice, i) => (
            <div
              key={choice.url}
              className="palette-item"
              role="option"
              aria-selected={i === index}
              data-selected={i === index || undefined}
              onMouseEnter={() => setIndex(i)}
              onClick={() => busy || attempt(() => subscribe(choice.url))}
            >
              <span>{choice.title}</span>
              <span className="muted small">{[choice.note, shortAddress(choice.url)].filter(Boolean).join(' · ')}</span>
            </div>
          ))
        ) : (
          <div className="palette-item muted">{hint}</div>
        )}
      </div>
    </form>
  )
}

/** An address without its scheme or `www.`, as the list shows it. */
const shortAddress = (url: string) => url.replace(/^[a-z]+:\/\/(www\.)?/i, '')
