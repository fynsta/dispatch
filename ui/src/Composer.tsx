import { BellRing, Clock, Paperclip, Quote, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type ChangeEvent, type DragEvent, type KeyboardEvent } from 'react'
import { AddressInput } from './AddressInput'
import { api, type Account, type Attachment, type Draft, type Saved, type Snippet } from './api'
import { signatureBlock, swapSignature } from './drafts'
import { continueList, link, toggleLines, wrap, type Edit } from './markdown'
import { MailFrame } from './Reader'
import { When } from './When'
import { describe, remindChoices, sendChoices } from './times'

type Props = {
  draft: Draft
  accounts: Account[]
  signatures: Record<string, string>
  snippets: Snippet[]
  error?: string
  /** Sending is the app's: it waits a few seconds, in which it can be undone. */
  onSend: (draft: Draft) => void
  /** Sending later is the app's too. */
  onSendLater: (draft: Draft, at: Date) => void
  /** Closed with the draft saved where `saved` says, or discarded with nothing saved. */
  onClose: (saved?: Saved) => void
}

/** A `;` and the start of a snippet's name, typed in the body from `start` to the caret at `end`. */
type Typing = { start: number; end: number; name: string }

const contentOf = (d: Draft) => JSON.stringify({ ...d, saved: undefined })

export function Composer({ draft: initial, accounts, signatures, snippets, error: initialError = '', onSend, onSendLater, onClose }: Props) {
  const [draft, setDraft] = useState(initial)
  const [copies, setCopies] = useState(Boolean(initial.cc || initial.bcc))
  const [error, setError] = useState(initialError)
  const [status, setStatus] = useState(initial.saved ? 'Saved' : '')
  // Which time is being picked: when to send, or when the message comes back if nobody answers.
  const [picking, setPicking] = useState<'later' | 'remind' | null>(null)
  const [typing, setTyping] = useState<Typing | null>(null)
  const [choice, setChoice] = useState(0)
  const body = useRef<HTMLTextAreaElement>(null)
  const files = useRef<HTMLInputElement>(null)
  const caret = useRef<[number, number] | null>(null)
  const [showQuote, setShowQuote] = useState(false)
  // A new message's body starts above its signature, not below it, wherever focus comes from.
  const placed = useRef(Boolean(initial.saved))
  // The draft is saved to the account's Drafts folder two seconds after each change, one save at a time.
  const saved = useRef(initial.saved)
  const lastSaved = useRef(contentOf(initial))
  const saving = useRef(Promise.resolve())
  const done = useRef(false)

  // A reply starts at the top of the body, above the quote.
  useEffect(() => {
    if (!initial.to) return
    placed.current = true
    body.current?.focus()
    body.current?.setSelectionRange(0, 0)
  }, [])

  // After a snippet or formatting goes in, the caret goes where it says.
  useLayoutEffect(() => {
    if (caret.current === null) return
    body.current?.setSelectionRange(...caret.current)
    caret.current = null
  }, [draft.text])

  /** Nothing written yet: no recipients, subject or files, and no text but the signature. */
  const isEmpty = (d: Draft) =>
    !d.to && !d.cc && !d.bcc && !d.subject && !d.attachments.length && d.text.trim() === signatureBlock(signatures[d.accountId]).trim()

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
  const setAccount = (e: ChangeEvent<HTMLSelectElement>) => {
    const accountId = e.target.value
    setDraft((d) => ({ ...d, accountId, text: swapSignature(d.text, signatures[d.accountId], signatures[accountId]) }))
  }

  function addressed() {
    if ([draft.to, draft.cc, draft.bcc].some((field) => field.includes('@'))) return true
    setError('Add at least one recipient.')
    return false
  }

  async function send() {
    if (!addressed()) return
    await save(draft)
    done.current = true
    onSend({ ...draft, saved: saved.current })
  }

  async function sendLater(at: Date) {
    await save(draft)
    done.current = true
    onSendLater({ ...draft, saved: saved.current }, at)
  }

  // Snippets: `;` and the start of a name, at the start of a word, offers the snippets with that name.
  const offered = typing ? snippets.filter((s) => s.name.toLowerCase().startsWith(typing.name.toLowerCase())).slice(0, 6) : []

  function notice(area: HTMLTextAreaElement) {
    const at = area.selectionStart
    const typed = at === area.selectionEnd && snippets.length ? area.value.slice(0, at).match(/(?:^|\s);([\p{L}\p{N}_-]*)$/u) : null
    setTyping(typed ? { start: at - typed[1].length - 1, end: at, name: typed[1] } : null)
    if (typed?.[1] !== typing?.name) setChoice(0)
  }

  function insert(snippet: Snippet) {
    if (!typing) return
    const text = snippet.text.replace(/\{first_name\}/g, firstName(draft.to))
    setDraft((d) => ({ ...d, text: d.text.slice(0, typing.start) + text + d.text.slice(typing.end) }))
    caret.current = [typing.start + text.length, typing.start + text.length]
    setTyping(null)
  }

  /** Makes an edit as typing would, so ⌘Z takes it back; where the browser cannot, it changes the text itself. */
  function apply({ from, to, insert, select }: Edit) {
    const area = body.current
    if (!area) return
    caret.current = select
    area.focus()
    area.setSelectionRange(from, to)
    if (!document.execCommand?.('insertText', false, insert)) setDraft((d) => ({ ...d, text: d.text.slice(0, from) + insert + d.text.slice(to) }))
  }

  /** The formatting shortcuts, which write Markdown: ⌘B, ⌘I, ⌘K, and ⌘⇧7, 8 and 9 for lists and quotes, as in Gmail. */
  function format(e: KeyboardEvent<HTMLTextAreaElement>) {
    const { value, selectionStart: start, selectionEnd: end } = e.currentTarget
    const command = e.metaKey || e.ctrlKey
    const key = e.key.toLowerCase()
    if (command && !e.shiftKey && !e.altKey && key === 'b') return wrap(value, start, end, '**')
    if (command && !e.shiftKey && !e.altKey && key === 'i') return wrap(value, start, end, '*')
    if (command && !e.shiftKey && !e.altKey && key === 'k') return link(value, start, end)
    if (command && e.shiftKey && e.code === 'Digit7') return toggleLines(value, start, end, 'numbers')
    if (command && e.shiftKey && e.code === 'Digit8') return toggleLines(value, start, end, 'bullets')
    if (command && e.shiftKey && e.code === 'Digit9') return toggleLines(value, start, end, 'quote')
    if (e.key === 'Enter' && !command && !e.shiftKey && !e.altKey && start === end) return continueList(value, start)
  }

  function onBodyKey(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (!offered.length || e.metaKey || e.ctrlKey) {
      const edit = format(e)
      if (!edit) return
      e.preventDefault()
      e.stopPropagation()
      return apply(edit)
    }
    if (e.key === 'ArrowDown') setChoice((i) => (i + 1) % offered.length)
    else if (e.key === 'ArrowUp') setChoice((i) => (i - 1 + offered.length) % offered.length)
    else if (e.key === 'Enter' || e.key === 'Tab') insert(offered[choice] ?? offered[0])
    else if (e.key === 'Escape') setTyping(null)
    else return
    e.preventDefault()
    e.stopPropagation()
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

  async function attach(list: FileList | File[] | null) {
    const added = await Promise.all([...(list ?? [])].map(read))
    setDraft((d) => ({ ...d, attachments: [...d.attachments, ...added] }))
  }

  /** Images pasted or dropped into the text go where the caret is, as Markdown that shows them; other files are attached. */
  async function putIn(list: FileList, area: HTMLTextAreaElement) {
    const all = [...list]
    const images = all.filter((f) => f.type.startsWith('image/'))
    if (all.length > images.length) attach(all.filter((f) => !images.includes(f)))
    if (!images.length) return
    const { selectionStart: from, selectionEnd: to } = area
    const added = await Promise.all(images.map(async (f) => ({ ...(await read(f)), cid: `${crypto.randomUUID()}@dispatch` })))
    setDraft((d) => ({ ...d, attachments: [...d.attachments, ...added] }))
    const insert = added.map((a) => `![${a.filename.replace(/[[\]]/g, '')}](cid:${a.cid})`).join('\n')
    apply({ from, to, insert, select: [from + insert.length, from + insert.length] })
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && e.shiftKey) addressed() && setPicking('later')
    else if (e.key.toLowerCase() === 'h' && (e.metaKey || e.ctrlKey) && e.shiftKey) setPicking('remind')
    else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send()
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
            <select value={draft.accountId} onChange={setAccount}>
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
        <textarea
          ref={body}
          value={draft.text}
          onChange={(e) => (set('text')(e), notice(e.target))}
          onSelect={(e) => notice(e.currentTarget)}
          onKeyDown={onBodyKey}
          onPaste={(e) => {
            if (![...e.clipboardData.files].some((f) => f.type.startsWith('image/'))) return
            e.preventDefault()
            putIn(e.clipboardData.files, e.currentTarget)
          }}
          onDrop={(e) => {
            if (!e.dataTransfer.files.length) return
            e.preventDefault()
            e.stopPropagation()
            putIn(e.dataTransfer.files, e.currentTarget)
          }}
          onBlur={() => setTyping(null)}
          onMouseDown={(e) => {
            if (placed.current) return
            // The first click lands above the signature too, wherever in the body it was.
            e.preventDefault()
            e.currentTarget.focus()
          }}
          onFocus={(e) => {
            if (placed.current) return
            placed.current = true
            e.currentTarget.setSelectionRange(0, 0)
          }}
          placeholder={snippets.length ? 'Write your message… Type ; for a snippet.' : 'Write your message…'}
        />
        {draft.quote && (
          <div className="quoted">
            <button className="ghost small" onClick={() => setShowQuote((shown) => !shown)} aria-expanded={showQuote}>
              <Quote size={14} /> {showQuote ? 'Hide the quoted message' : 'Quoted message'}
            </button>
            <button className="icon small" aria-label="Leave out the quoted message" title="Leave out the quoted message" onClick={() => setDraft(({ quote, ...d }) => d)}>
              <X size={12} />
            </button>
            {showQuote && <MailFrame html={draft.quote} remote={false} />}
          </div>
        )}
        {offered.length > 0 && (
          <div className="snippets" role="listbox">
            {offered.map((s, i) => (
              <div
                key={s.name}
                role="option"
                aria-selected={i === choice}
                className="snippet-choice"
                data-selected={i === choice || undefined}
                onMouseDown={(e) => (e.preventDefault(), insert(s))}
                onMouseEnter={() => setChoice(i)}
              >
                <strong>;{s.name}</strong>
                <span className="muted">{s.text.replace(/\s+/g, ' ')}</span>
              </div>
            ))}
          </div>
        )}
        {draft.attachments.some((a) => !a.cid) && (
          <div className="files">
            {draft.attachments.map((a, i) => !a.cid && (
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
          <button className="ghost" onClick={() => addressed() && setPicking('later')} title="Send later  ⌘⇧↵">
            <Clock size={15} /> Later
          </button>
          {draft.remind ? (
            <span className="reminder">
              <button className="ghost" onClick={() => setPicking('remind')} title="Back in the inbox then, if nobody answers  ⌘⇧H">
                <BellRing size={15} /> {describe(new Date(draft.remind))}
              </button>
              <button className="icon small" aria-label="No reminder" title="No reminder" onClick={() => setDraft(({ remind, ...d }) => d)}>
                <X size={12} />
              </button>
            </span>
          ) : (
            <button className="ghost" onClick={() => setPicking('remind')} title="Remind me if nobody answers  ⌘⇧H">
              <BellRing size={15} /> Remind
            </button>
          )}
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
      {picking && (
        <When
          title={picking === 'later' ? 'Send later' : 'Remind me if nobody answers by'}
          choices={picking === 'later' ? sendChoices() : remindChoices()}
          onPick={picking === 'later' ? sendLater : (at) => setDraft((d) => ({ ...d, remind: at.toISOString() }))}
          onClose={() => (setPicking(null), body.current?.focus())}
        />
      )}
    </div>
  )
}

/** The first recipient's first name, from their name or else their address, for a snippet's {first_name}. */
function firstName(to: string) {
  const first = to.split(',')[0].trim()
  const name = first.match(/^"?([^"<]+?)"?\s*</)?.[1] ?? first.split('@')[0].split(/[._-]/)[0]
  const word = name.trim().split(/\s+/)[0] ?? ''
  return word && word[0].toUpperCase() + word.slice(1)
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
