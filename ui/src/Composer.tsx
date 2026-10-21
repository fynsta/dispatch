import { Paperclip, X } from 'lucide-react'
import { useEffect, useRef, useState, type ChangeEvent, type DragEvent, type KeyboardEvent } from 'react'
import type { Account, Attachment, Draft } from './api'

type Props = { draft: Draft; accounts: Account[]; onSend: (draft: Draft) => Promise<void>; onClose: () => void }

export function Composer({ draft: initial, accounts, onSend, onClose }: Props) {
  const [draft, setDraft] = useState(initial)
  const [copies, setCopies] = useState(Boolean(initial.cc || initial.bcc))
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const body = useRef<HTMLTextAreaElement>(null)
  const files = useRef<HTMLInputElement>(null)

  // A reply starts at the top of the body, above the quote.
  useEffect(() => {
    if (!initial.to) return
    body.current?.focus()
    body.current?.setSelectionRange(0, 0)
  }, [])

  const set = (field: keyof Draft) => (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    setDraft((d) => ({ ...d, [field]: e.target.value }))

  async function send() {
    setSending(true)
    setError('')
    try {
      await onSend(draft)
    } catch (e) {
      setError((e as Error).message)
      setSending(false)
    }
  }

  function close() {
    if (JSON.stringify(draft) !== JSON.stringify(initial) && !confirm('Discard this draft?')) return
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
          <button className="icon" onClick={close} title="Discard  Esc">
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
          <input value={draft.to} onChange={set('to')} autoFocus={!initial.to} />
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
              <input value={draft.cc} onChange={set('cc')} />
            </label>
            <label className="field">
              <span>Bcc</span>
              <input value={draft.bcc} onChange={set('bcc')} />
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
          <button className="primary" onClick={send} disabled={sending}>
            {sending ? 'Sending…' : 'Send'} <kbd>⌘↵</kbd>
          </button>
          <button className="ghost" onClick={() => files.current?.click()}>
            <Paperclip size={15} /> Attach
          </button>
          <input ref={files} type="file" multiple hidden onChange={(e) => attach(e.target.files)} />
          <span className="spacer" />
          <button className="ghost" onClick={close}>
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
