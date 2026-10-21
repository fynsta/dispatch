import { BellRing, Clock, Paperclip, Quote, ShieldCheck, ShieldOff, Sparkles, TextCursorInput, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type ChangeEvent, type DragEvent, type KeyboardEvent } from 'react'
import { AddressInput } from './AddressInput'
import { WriteBar, type WriteMode } from './Ai'
import { api, apiStream, type Account, type Attachment, type Draft, type Identity, type Saved, type Snippet } from './api'
import { useDarkScheme } from './appearance'
import { signatureBlock, signatureOf, swapSignature } from './drafts'
import { mentionsAttachment } from './forgotten'
import { continueList, link, toggleLines, wrap, type Edit } from './markdown'
import { MailFrame } from './Reader'
import { When } from './When'
import { describe, remindChoices, sendChoices } from './times'

/** A forward's files, named at once and on their way: sending, sending later and closing wait for them. */
export type Attaching = { names: string[]; files: Promise<Attachment[] | Error> }

type Props = {
  draft: Draft
  attaching?: Attaching
  accounts: Account[]
  /** What each account can send from, by account ID; until they are known, each account's own address. */
  identities?: Record<string, Identity[]>
  signatures: Record<string, string>
  snippets: Snippet[]
  /** Whether Write with AI can be asked, on ⌘J: Settings → AI has it on and ready. */
  ai?: boolean
  error?: string
  /** Sending is the app's: it waits a few seconds, in which it can be undone. */
  onSend: (draft: Draft) => void
  /** Sending later is the app's too. */
  onSendLater: (draft: Draft, at: Date) => void
  /** Closed with the draft saved where `saved` says, or discarded with nothing saved. */
  onClose: (saved?: Saved) => void
}

/** What was asked for while a forward's files were on their way, to do once they are in. */
type Queued = { then: 'send' | 'close' } | { then: 'later'; at: Date }

/** What to ask about before a message goes, and whether it was to go now or at a time still to be picked. */
type Asking = { about: 'attachment' | 'subject'; then: 'send' | 'later' }

/** What Write with AI is asked to do, and the part of the text, from `start` to `end`, that what it writes takes the place of. */
type Writing = { mode: WriteMode; start: number; end: number }

/** A `;` and the start of a snippet's name, typed in the body from `start` to the caret at `end`. */
type Typing = { start: number; end: number; name: string }

const contentOf = (d: Draft) => JSON.stringify({ ...d, saved: undefined })

export function Composer({ draft: initial, attaching, accounts, identities = {}, signatures, snippets, ai = false, error: initialError = '', onSend, onSendLater, onClose }: Props) {
  const [draft, setDraft] = useState(initial)
  const [arriving, setArriving] = useState(attaching?.names ?? [])
  const [queued, setQueued] = useState<Queued | null>(null)
  const [copies, setCopies] = useState(Boolean(initial.cc || initial.bcc))
  const [error, setError] = useState(initialError)
  const [status, setStatus] = useState(initial.saved ? 'Saved' : '')
  // Which time is being picked: when to send, or when the message comes back if nobody answers.
  const [picking, setPicking] = useState<'later' | 'remind' | null>(null)
  const [typing, setTyping] = useState<Typing | null>(null)
  const [choice, setChoice] = useState(0)
  const [asking, setAsking] = useState<Asking | null>(null)
  const [writing, setWriting] = useState<Writing | null>(null)
  const [running, setRunning] = useState(false)
  const [writeError, setWriteError] = useState<string | null>(null)
  const stopper = useRef<AbortController | null>(null)
  // What the text was before AI last wrote in it, which ⌘Z puts back while the text is still as AI left it.
  const unwrite = useRef<{ before: string; after: string } | null>(null)
  // What was asked about and sent anyway is not asked again.
  const waived = useRef(new Set<Asking['about']>())
  const subject = useRef<HTMLInputElement>(null)
  const body = useRef<HTMLTextAreaElement>(null)
  const files = useRef<HTMLInputElement>(null)
  const caret = useRef<[number, number] | null>(null)
  const [showQuote, setShowQuote] = useState(false)
  const dark = useDarkScheme()
  // A new message's body starts above its signature, not below it, wherever focus comes from.
  const placed = useRef(Boolean(initial.saved))
  // The draft is saved to the account's Drafts folder two seconds after each change, one save at a time.
  const saved = useRef(initial.saved)
  const lastSaved = useRef(contentOf(initial))
  const saving = useRef(Promise.resolve())
  const done = useRef(false)
  const latest = useRef(draft)
  latest.current = draft

  // A reply starts at the top of the body, above the quote.
  useEffect(() => {
    if (!initial.to) return
    placed.current = true
    body.current?.focus()
    body.current?.setSelectionRange(0, 0)
  }, [])

  useEffect(() => {
    let closed = false
    attaching?.files.then((files) => {
      if (closed) return
      setArriving([])
      // What was asked for meanwhile is dropped: nothing goes without its files unless asked for again.
      if (files instanceof Error) {
        setQueued(null)
        return setError(`The attachments could not be added: ${files.message}`)
      }
      // A forward nobody has touched is still as it started once its files are in, with nothing new to save.
      const untouched = !saved.current && contentOf(latest.current) === lastSaved.current
      if (untouched) lastSaved.current = contentOf({ ...latest.current, attachments: [...files, ...latest.current.attachments] })
      setDraft((d) => ({ ...d, attachments: [...files, ...d.attachments] }))
    })
    return () => {
      closed = true
    }
  }, [])

  useEffect(() => {
    if (arriving.length || !queued) return
    setQueued(null)
    if (queued.then === 'send') send()
    else if (queued.then === 'later') sendLater(queued.at)
    else close()
  }, [arriving, queued])

  // After a snippet or formatting goes in, the caret goes where it says.
  useLayoutEffect(() => {
    if (caret.current === null) return
    body.current?.setSelectionRange(...caret.current)
    caret.current = null
  }, [draft.text])

  // Closing the composer stops what AI is writing.
  useEffect(() => () => stopper.current?.abort(), [])

  /** Where what the user wrote ends: before the signature, if the text still has it. */
  function ownEnd(text: string) {
    const signature = signatureBlock(signatureOf(signatures, draft.accountId, draft.from))
    const at = signature ? text.lastIndexOf(signature) : -1
    return at < 0 ? text.length : at
  }

  /** ⌘J: what is selected in the text is rewritten, else what is written, else a message or a reply is written. */
  function openWriting() {
    if (!ai || writing) return
    const end = ownEnd(draft.text)
    const { selectionStart = 0, selectionEnd = 0 } = body.current ?? {}
    setWriteError(null)
    if (selectionEnd > selectionStart && selectionEnd <= end) return setWriting({ mode: 'selection', start: selectionStart, end: selectionEnd })
    setWriting({ mode: draft.text.slice(0, end).trim() ? 'rewrite' : draft.inReplyTo ? 'reply' : 'new', start: 0, end })
  }

  /** Asks AI to write as `instruction` says, showing its text in the draft as it comes. */
  async function write(instruction: string) {
    if (!writing) return
    const { mode, start, end } = writing
    const before = draft.text
    const own = before.slice(0, ownEnd(before)).trimEnd()
    const stop = (stopper.current = new AbortController())
    const placed = (written: string) => before.slice(0, start) + (mode === 'selection' ? written : written.trim()) + before.slice(end)
    let written = ''
    let failed = false
    setRunning(true)
    setWriteError(null)
    try {
      const { accountId, from, to, cc, subject, quote, inReplyTo } = draft
      const asked = { accountId, from, to, cc, subject, quote, replying: Boolean(inReplyTo), instruction, text: mode === 'rewrite' || mode === 'selection' ? own : '', selected: mode === 'selection' ? before.slice(start, end) : '' }
      await apiStream('ai/write', asked, stop.signal, (text) => {
        if (!text) return
        written += text
        setDraft((d) => ({ ...d, text: placed(written) }))
      })
    } catch (e) {
      failed = !stop.signal.aborted
      if (failed) setWriteError((e as Error).message)
    }
    setRunning(false)
    if (written) unwrite.current = { before, after: placed(written) }
    // What failed keeps the line open, saying why; what came before it stays in the text.
    if (stop.signal.aborted || failed || !written) return
    const caretAt = start + (mode === 'selection' ? written : written.trim()).length
    caret.current = [caretAt, caretAt]
    setWriting(null)
    body.current?.focus()
  }

  /** Esc: stops what AI is writing, keeping what came, and closes the line. */
  function closeWriting() {
    stopper.current?.abort()
    setRunning(false)
    setWriting(null)
    setWriteError(null)
    body.current?.focus()
  }

  /** Nothing written yet: no recipients, subject or files, and no text but the signature. */
  const isEmpty = (d: Draft) =>
    !d.to && !d.cc && !d.bcc && !d.subject && !d.attachments.length && d.text.trim() === signatureBlock(signatureOf(signatures, d.accountId, d.from)).trim()

  // A change to the message answers what was asked about it.
  useEffect(() => setAsking(null), [draft.text, draft.subject, draft.attachments])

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
  // The From line lists every account's identities; picking one sets the account and the address it goes from.
  const senders = accounts.flatMap((a) => (identities[a.id]?.length ? identities[a.id] : [{ name: a.name, email: a.email }]).map((i) => ({ account: a, ...i })))
  const senderKey = (accountId: string, email?: string) => (email && email !== accounts.find((a) => a.id === accountId)?.email ? `${accountId} ${email}` : accountId)
  const setSender = (e: ChangeEvent<HTMLSelectElement>) => {
    const { account, email } = senders.find((s) => senderKey(s.account.id, s.email) === e.target.value)!
    const from = email === account.email ? undefined : email
    setDraft(({ from: before, ...d }) => ({
      ...d,
      accountId: account.id,
      ...(from && { from }),
      text: swapSignature(d.text, signatureOf(signatures, d.accountId, before), signatureOf(signatures, account.id, from)),
    }))
  }

  // Mail from an address the account's certificate is for goes signed, unless the account's settings or the user say not.
  const smime = accounts.find((a) => a.id === draft.accountId)?.smime
  const fromAddress = (draft.from ?? accounts.find((a) => a.id === draft.accountId)?.email ?? '').toLowerCase()
  const canSign = Boolean(smime?.addresses.includes(fromAddress))
  const signing = canSign && (draft.sign ?? smime!.sign)
  const toggleSign = () => canSign && setDraft((d) => ({ ...d, sign: !signing }))

  function addressed() {
    if ([draft.to, draft.cc, draft.bcc].some((field) => field.includes('@'))) return true
    setError('Add at least one recipient.')
    return false
  }

  /** A file the text speaks of with none attached, then a missing subject: what to ask about before sending, if anything. */
  function concern(): Asking['about'] | undefined {
    const attached = draft.attachments.some((a) => !a.cid) || arriving.length > 0
    if (!waived.current.has('attachment') && !attached && mentionsAttachment(draft.text)) return 'attachment'
    if (!waived.current.has('subject') && !draft.subject.trim()) return 'subject'
  }

  /** Checked like sending, then the time to send at is picked. */
  function later() {
    if (!addressed()) return
    const about = concern()
    if (about) return setAsking({ about, then: 'later' })
    setPicking('later')
  }

  /** Goes on as if what was asked about were fine, asking about the next thing if there is one. */
  function anyway() {
    if (!asking) return
    waived.current.add(asking.about)
    setAsking(null)
    if (asking.then === 'send') send()
    else later()
  }

  /** Back to writing, where what was asked about can be put right. */
  function backTo(where: 'body' | 'subject' | 'files') {
    setAsking(null)
    // Keys go on working in the composer once the file picker closes.
    const field = where === 'subject' ? subject : body
    field.current?.focus()
    if (where === 'files') files.current?.click()
  }

  async function send() {
    if (!addressed()) return
    const about = concern()
    if (about) return setAsking({ about, then: 'send' })
    if (arriving.length) return setQueued({ then: 'send' })
    await save(draft)
    done.current = true
    onSend({ ...draft, ...(canSign && { sign: signing }), saved: saved.current })
  }

  async function sendLater(at: Date) {
    if (arriving.length) return setQueued({ then: 'later', at })
    await save(draft)
    done.current = true
    onSendLater({ ...draft, ...(canSign && { sign: signing }), saved: saved.current }, at)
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
    // ⌘Z right after AI wrote puts back what was there.
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && unwrite.current?.after === draft.text) {
      e.preventDefault()
      e.stopPropagation()
      const { before } = unwrite.current
      unwrite.current = null
      return setDraft((d) => ({ ...d, text: before }))
    }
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
    if (arriving.length) return setQueued({ then: 'close' })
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
    // While asking, ↵ presses the button it is on, ⌘↵ sends anyway, as it would have sent, and Esc goes back to writing.
    if (asking && e.key === 'Enter' && (e.metaKey || e.ctrlKey)) anyway()
    else if (asking && e.key === 'Escape') backTo('body')
    else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && e.shiftKey) later()
    else if (e.key.toLowerCase() === 'h' && (e.metaKey || e.ctrlKey) && e.shiftKey) setPicking('remind')
    else if (ai && e.key.toLowerCase() === 'j' && (e.metaKey || e.ctrlKey) && !e.shiftKey) openWriting()
    else if (e.key.toLowerCase() === 's' && (e.metaKey || e.ctrlKey) && e.shiftKey && canSign) toggleSign()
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
        {senders.length > 1 && (
          <label className="field">
            <span>From</span>
            <select value={senderKey(draft.accountId, draft.from)} onChange={setSender}>
              {senders.map((s) => (
                <option key={senderKey(s.account.id, s.email)} value={senderKey(s.account.id, s.email)}>
                  {s.name ? `${s.name} <${s.email}>` : s.email}
                </option>
              ))}
              {/* A draft from an address no longer listed keeps it until another is picked. */}
              {draft.from && !senders.some((s) => s.account.id === draft.accountId && s.email === draft.from) && (
                <option value={senderKey(draft.accountId, draft.from)}>{draft.from}</option>
              )}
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
          <input ref={subject} value={draft.subject} onChange={set('subject')} />
        </label>
        {writing && <WriteBar mode={writing.mode} running={running} error={writeError} onAsk={write} onClose={closeWriting} />}
        <textarea
          ref={body}
          value={draft.text}
          readOnly={running}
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
          placeholder={['Write your message…', snippets.length && 'Type ; for a snippet.', ai && '⌘J writes it with AI.'].filter(Boolean).join(' ')}
        />
        {draft.quote && (
          <div className="quoted">
            <button className="ghost small" onClick={() => setShowQuote((shown) => !shown)} aria-expanded={showQuote}>
              <Quote size={14} /> {showQuote ? 'Hide the quoted message' : 'Quoted message'}
            </button>
            <button className="icon small" aria-label="Leave out the quoted message" title="Leave out the quoted message" onClick={() => setDraft(({ quote, ...d }) => d)}>
              <X size={12} />
            </button>
            {showQuote && <MailFrame html={draft.quote} remote={false} dark={dark} />}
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
        {(draft.attachments.some((a) => !a.cid) || arriving.length > 0) && (
          <div className="files">
            {arriving.map((name, i) => (
              <span key={`arriving ${i}`} className="file arriving" title="Attaching…">
                <span className="spinner inline" /> {name}
              </span>
            ))}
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
        {asking && (
          <div
            key={asking.about}
            className="ask"
            role="alertdialog"
            aria-label={asking.about === 'attachment' ? 'No attachment' : 'No subject'}
          >
            {asking.about === 'attachment' ? <Paperclip size={15} /> : <TextCursorInput size={15} />}
            <span>{asking.about === 'attachment' ? 'The message mentions an attachment, but nothing is attached.' : 'The message has no subject.'}</span>
            <span className="ask-actions">
              <span className="muted small">
                <kbd>Esc</kbd> to keep writing
              </span>
              {asking.about === 'attachment' ? (
                <button className="ghost" onClick={() => backTo('files')}>
                  <Paperclip size={15} /> Add attachment
                </button>
              ) : (
                <button className="ghost" onClick={() => backTo('subject')}>
                  Add subject
                </button>
              )}
              <button className="primary" autoFocus onClick={anyway}>
                {asking.then === 'send' ? 'Send anyway' : 'Send later anyway'} <kbd>↵</kbd>
              </button>
            </span>
          </div>
        )}
        <div className="composer-foot">
          <button className="primary" onClick={send}>
            Send <kbd>⌘↵</kbd>
          </button>
          <button className="ghost" onClick={later} title="Send later  ⌘⇧↵">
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
          {ai && (
            <button className="ghost" onMouseDown={(e) => e.preventDefault()} onClick={openWriting} title="Write with AI  ⌘J">
              <Sparkles size={15} /> Write with AI
            </button>
          )}
          {canSign && (
            <button className="ghost" aria-pressed={signing} onClick={toggleSign} title={signing ? 'Send it unsigned  ⌘⇧S' : 'Sign it with your certificate  ⌘⇧S'}>
              {signing ? <ShieldCheck size={15} /> : <ShieldOff size={15} />} {signing ? 'Signed' : 'Unsigned'}
            </button>
          )}
          <span className="spacer" />
          {(queued || status) && <span className="muted small">{queued ? 'Waiting for the attachments…' : status}</span>}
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
