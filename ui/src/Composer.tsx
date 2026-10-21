import { Paperclip, X } from 'lucide-react'
import { useEffect, useRef, useState, type ChangeEvent, type DragEvent, type KeyboardEvent } from 'react'
import { AddressInput } from './AddressInput'
import { api, type Account, type Attachment, type Draft, type Saved } from './api'

type Props = {
  draft: Draft
  accounts: Account[]
  error?: string
  /** Sending is the app's: it waits a few seconds, in which it can be undone. */
  onSend: (draft: Draft) => void
  /** Closed with the draft saved where `saved` says, or discarded with nothing saved. */
  onClose: (saved?: Saved) => void
}

const contentOf = (d: Draft) => JSON.stringify({ ...d, saved: undefined })
const isEmpty = (d: Draft) => !d.to && !d.cc && !d.bcc && !d.subject && !d.text.trim() && !d.attachments.length

export function Composer({ draft: initial, accounts, error: initialError = '', onSend, onClose }: Props) {
  const [draft, setDraft] = useState(initial)
  const [copies, setCopies] = useState(Boolean(initial.cc || initial.bcc))
  const [error, setError] = useState(initialError)
  const [status, setStatus] = useState(initial.saved ? 'Saved' : '')
  const body = useRef<HTMLTextAreaElement>(null)
  const files = useRef<HTMLInputElement>(null)
  // The draft is saved to the account's Drafts folder two seconds after each change, one save at a time.
  const saved = useRef(initial.saved)
  const lastSaved = useRef(contentOf(initial))
  const saving = useRef(Promise.resolve())
  const done = useRef(false)

  // A reply starts at the top of the body, above the quote.
  useEffect(() => {
    if (!initial.to) return
    body.current?.focus()
    body.current?.setSelectionRange(0, 0)
  }, [])

  useEffect(() => {
    const timer = setTimeout(() => save(draft), 2000)
    return () => clearTimeout(timer)
  }, [draft])

  function save(d: Draft) {
    saving.current = saving.current.then(async () => {
      const content = contentOf(d)
      if (done.current || content === lastSaved.current || (isEmpty(d) && !saved.current)) return
      setStatus('Saving…')
      try {
        saved.current = await api<Saved>('drafts', { ...d, saved: saved.current })
        lastSaved.current = content
        setStatus('Saved')
      } catch (e) {
        setStatus(`Not saved: ${(e as Error).message}`)
      }
    })
    return saving.current
  }

  const set = (field: keyof Draft) => (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    setDraft((d) => ({ ...d, [field]: e.target.value }))
  const setAddress = (field: 'to' | 'cc' | 'bcc') => (value: string) => setDraft((d) => ({ ...d, [field]: value }))

  async function send() {
    if (![draft.to, draft.cc, draft.bcc].some((field) => field.includes('@'))) return setError('Add at least one recipient.')
    await save(draft)
    done.current = true
    onSend({ ...draft, saved: saved.current })
  }

  /** Closing keeps the draft in Drafts. */
  async function close() {
    await save(draft)
    done.current = true
    onClose(saved.current)
  }

  async function discard() {
    if (!isEmpty(draft) && !confirm('Discard this draft?')) return
    done.current = true
    await saving.current
    if (saved.current) api('drafts/discard', saved.current).catch(() => {})
    onClose()
  }

  async function attach(list: FileList | null) {
    const added = await Promise.all([...(list ?? [])].map(read))
    setDraft((d) => ({ ...d, attachments: [...d.attachments, ...added] }))
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send()
    else if (e.key === 'Escape') close()
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    attach(e.dataTransfer.files)
  }

  return (
    <div className="scrim">
      <div className="composer" onKeyDown={onKeyDown} onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
        <div className="composer-head">
          <span>{draft.subject || 'New message'}</span>
          <button className="icon" onClick={close} title="Close and keep the draft  Esc">
            <X size={16} />
          </button>
        </div>
        {accounts.length > 1 && (
          <label className="field">
            <span>From</span>
            <select value={draft.accountId} onChange={set('accountId')}>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name ? `${a.name} <${a.email}>` : a.email}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="field">
          <span>To</span>
          <AddressInput value={draft.to} onChange={setAddress('to')} autoFocus={!initial.to} />
          {!copies && (
            <button className="link" onClick={() => setCopies(true)}>
              Cc Bcc
            </button>
          )}
        </label>
        {copies && (
          <>
            <label className="field">
              <span>Cc</span>
              <AddressInput value={draft.cc} onChange={setAddress('cc')} />
            </label>
            <label className="field">
              <span>Bcc</span>
              <AddressInput value={draft.bcc} onChange={setAddress('bcc')} />
            </label>
          </>
        )}
        <label className="field">
          <span>Subject</span>
          <input value={draft.subject} onChange={set('subject')} />
        </label>
        <textarea ref={body} value={draft.text} onChange={set('text')} placeholder="Write your message…" />
        {draft.attachments.length > 0 && (
          <div className="files">
            {draft.attachments.map((a, i) => (
              <span key={i} className="file">
                <Paperclip size={14} /> {a.filename}
                <button className="icon small" onClick={() => setDraft((d) => ({ ...d, attachments: d.attachments.filter((_, j) => j !== i) }))}>
                  <X size={12} />
                </button>
              </span>
            ))}
          </div>
        )}
        {error && <div className="error">{error}</div>}
        <div className="composer-foot">
          <button className="primary" onClick={send}>
            Send <kbd>⌘↵</kbd>
          </button>
          <button className="ghost" onClick={() => files.current?.click()}>
            <Paperclip size={15} /> Attach
          </button>
          <input ref={files} type="file" multiple hidden onChange={(e) => attach(e.target.files)} />
          <span className="spacer" />
          {status && <span className="muted small">{status}</span>}
          <button className="ghost" onClick={discard}>
            Discard
          </button>
        </div>
      </div>
    </div>
  )
}

function read(file: File): Promise<Attachment> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () =>
      resolve({ filename: file.name, contentType: file.type || 'application/octet-stream', size: file.size, content: String(reader.result).split(',')[1] })
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}
