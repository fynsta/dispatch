import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useListKeys } from '../listKeys'
import { useWork } from '../useWork'
import { PaletteFrame } from './PaletteFrame'
import { shownAddress } from '../../../server/net/hosts.ts'

export type Choice = { url: string; title: string; note?: string }

const PAUSE = 400

export function SubscribeForm({
  icon,
  label,
  placeholder,
  fetching,
  hint,
  typed = '',
  find,
  subscribe,
  onClose,
}: {
  icon: ReactNode
  label: string
  placeholder: string
  fetching: string
  hint: string
  typed?: string
  find?: (url: string) => Promise<Choice[]>
  subscribe: (url: string) => Promise<void>
  onClose: () => void
}) {
  const [url, setUrl] = useState(typed)
  const { busy, error, setError, run } = useWork()
  const [found, setFound] = useState<{ for: string; choices: Choice[] } | null>(null)
  const [index, setIndex] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const address = url.trim()
  const choices = found?.for === address ? found.choices : null
  const move = useListKeys({ count: choices?.length ?? 0, index, onIndex: setIndex, list })
  const latest = useRef(address)
  latest.current = address
  const offering = useRef<{ for: string; done: Promise<void> } | null>(null)
  const pause = useRef<ReturnType<typeof setTimeout>>(undefined)

  function offer(text: string) {
    clearTimeout(pause.current)
    if (offering.current?.for !== text) {
      const done = listOrSubscribe(text)
      offering.current = { for: text, done }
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

  function attempt(work: () => Promise<unknown>) {
    return run(() => work().catch((e) => {
      if (latest.current === address) throw e
    }))
  }

  const subscribeTo = (chosen: string) => void (busy || attempt(() => subscribe(chosen)))

  function submit(e: FormEvent) {
    e.preventDefault()
    if (!address) return
    const chosen = find ? choices?.[index]?.url : address
    if (chosen) subscribeTo(chosen)
    else void attempt(() => offer(address))
  }

  return (
    <PaletteFrame label={label} icon={icon} field={{ value: url, onChange: (e) => (setUrl(e.target.value), setError(null)), placeholder }} move={move} onClose={onClose} onSubmit={submit}>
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
              onMouseMove={() => setIndex(i)}
              onClick={() => subscribeTo(choice.url)}
            >
              <span>{choice.title}</span>
              <span className="muted small">{[choice.note, shownAddress(choice.url)].filter(Boolean).join(' · ')}</span>
            </div>
          ))
        ) : (
          <div className="palette-item muted">{hint}</div>
        )}
      </div>
    </PaletteFrame>
  )
}
